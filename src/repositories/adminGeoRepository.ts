import { Capacitor } from '@capacitor/core';
import { platformKeyProvider } from '../db/platformKeyProvider';
import { sqliteClient } from '../db/sqliteClient';
import type {
  Facility,
  FacilityConfig,
  FacilityHealthMetrics,
  FacilityStatus,
  LgaRecord,
  StateRecord,
} from '../types/caresync';
import { generatePatientUuid } from '../utils/patientIdentity';
import { insertAuditLogTx } from './auditRepository';
import { enqueueOutboxMutation } from './outboxRepository';

const MAKSET_WEB_DEVICE_BINDING_KEY = 'makset_web_device_binding_v1';

export interface WebDeviceBindingSnapshot {
  facilityConfig: FacilityConfig;
  facility?: Facility;
  state?: StateRecord;
  lga?: LgaRecord;
  updatedAt: string;
}

export function readWebDeviceBindingMirror(): WebDeviceBindingSnapshot | null {
  if (Capacitor.isNativePlatform() || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MAKSET_WEB_DEVICE_BINDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WebDeviceBindingSnapshot;
    if (!parsed?.facilityConfig?.configured || !parsed.facilityConfig.name) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeWebDeviceBindingMirror(
  snapshot: WebDeviceBindingSnapshot | null
): void {
  if (Capacitor.isNativePlatform() || typeof window === 'undefined') return;
  try {
    if (!snapshot) {
      window.localStorage.removeItem(MAKSET_WEB_DEVICE_BINDING_KEY);
    } else {
      window.localStorage.setItem(MAKSET_WEB_DEVICE_BINDING_KEY, JSON.stringify(snapshot));
    }
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function mapFacilityRow(row: Record<string, unknown>): Facility {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    type: row.type as Facility['type'],
    customTypeLabel: row.custom_type_label ? String(row.custom_type_label) : undefined,
    stateId: String(row.state_id),
    stateName: String(row.state_name),
    lgaId: String(row.lga_id),
    lga: String(row.lga_name),
    ward: String(row.ward),
    address: String(row.address),
    status: row.status as FacilityStatus,
    isSample: Number(row.is_sample) === 1,
    adminName: row.admin_name ? String(row.admin_name) : undefined,
    adminEmail: row.admin_email ? String(row.admin_email) : undefined,
  };
}

export const adminGeoRepository = {
  async listStates(): Promise<StateRecord[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT id, name, code, zone FROM states ORDER BY name ASC;`
    );
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      code: String(r.code),
      zone: String(r.zone),
    }));
  },

  async listLgas(stateId?: string): Promise<LgaRecord[]> {
    const rows = stateId
      ? await sqliteClient.query<Record<string, unknown>>(
          `SELECT id, state_id, name, code FROM lgas WHERE state_id = ? ORDER BY name ASC;`,
          [stateId]
        )
      : await sqliteClient.query<Record<string, unknown>>(
          `SELECT id, state_id, name, code FROM lgas ORDER BY name ASC;`
        );
    return rows.map((r) => ({
      id: String(r.id),
      stateId: String(r.state_id),
      name: String(r.name),
      code: String(r.code),
    }));
  },

  async seedGeographyIfEmpty(
    states: StateRecord[],
    lgas: LgaRecord[],
    facilities: Facility[]
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.withTransaction(async (tx) => {
      const existingStateRows = await tx.query<{ id: string; code: string; name: string }>(
        `SELECT id, code, name FROM states;`
      );
      const stateIdSet = new Set(existingStateRows.map((r) => String(r.id)));
      const stateCodeSet = new Set(existingStateRows.map((r) => String(r.code).toUpperCase()));
      const stateNameSet = new Set(existingStateRows.map((r) => String(r.name).toLowerCase()));

      for (const s of states) {
        if (stateIdSet.has(s.id)) continue;
        if (stateCodeSet.has(s.code.toUpperCase()) || stateNameSet.has(s.name.toLowerCase())) {
          continue;
        }
        await tx.run(
          `INSERT OR IGNORE INTO states (id, name, code, zone, created_at)
           VALUES (?, ?, ?, ?, ?);`,
          [s.id, s.name, s.code, s.zone, now]
        );
        stateIdSet.add(s.id);
        stateCodeSet.add(s.code.toUpperCase());
        stateNameSet.add(s.name.toLowerCase());
      }

      const existingLgaRows = await tx.query<{ id: string; code: string }>(
        `SELECT id, code FROM lgas;`
      );
      const lgaIdSet = new Set(existingLgaRows.map((r) => String(r.id)));
      const lgaCodeSet = new Set(existingLgaRows.map((r) => String(r.code).toUpperCase()));

      for (const l of lgas) {
        if (!stateIdSet.has(l.stateId) || lgaIdSet.has(l.id)) continue;
        let safeCode = l.code;
        if (lgaCodeSet.has(safeCode.toUpperCase())) {
          safeCode = `${l.code}-${l.id.slice(-4).toUpperCase()}`;
          let suffix = 2;
          while (lgaCodeSet.has(safeCode.toUpperCase())) {
            safeCode = `${l.code}-${suffix}`;
            suffix += 1;
          }
        }
        await tx.run(
          `INSERT OR IGNORE INTO lgas (id, state_id, name, code, created_at)
           VALUES (?, ?, ?, ?, ?);`,
          [l.id, l.stateId, l.name, safeCode, now]
        );
        lgaIdSet.add(l.id);
        lgaCodeSet.add(safeCode.toUpperCase());
      }

      for (const f of facilities) {
        const lgaRows = await tx.query<{ id: string }>(
          `SELECT id FROM lgas WHERE id = ? LIMIT 1;`,
          [f.lgaId]
        );
        const stateRows = await tx.query<{ id: string }>(
          `SELECT id FROM states WHERE id = ? LIMIT 1;`,
          [f.stateId]
        );
        if (stateRows.length === 0 || lgaRows.length === 0) continue;

        await tx.run(
          `INSERT INTO facilities (
            id, code, name, type, custom_type_label, state_id, state_name, lga_id, lga_name,
            ward, address, status, admin_name, admin_email, is_sample, client_updated_at, sync_version
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            type = excluded.type,
            custom_type_label = excluded.custom_type_label,
            state_id = excluded.state_id,
            state_name = excluded.state_name,
            lga_id = excluded.lga_id,
            lga_name = excluded.lga_name,
            ward = excluded.ward,
            address = excluded.address,
            status = excluded.status,
            admin_name = COALESCE(excluded.admin_name, facilities.admin_name),
            admin_email = COALESCE(excluded.admin_email, facilities.admin_email),
            client_updated_at = excluded.client_updated_at;`,
          [
            f.id,
            f.code,
            f.name,
            f.type,
            f.customTypeLabel || null,
            f.stateId,
            f.stateName,
            f.lgaId,
            f.lga,
            f.ward,
            f.address,
            f.status,
            f.adminName || null,
            f.adminEmail || null,
            f.isSample ? 1 : 0,
            now,
          ]
        );
      }
    });
  },

  async listFacilities(filters?: { stateId?: string; lgaId?: string }): Promise<Facility[]> {
    const clauses = ['deleted_at IS NULL'];
    const params: unknown[] = [];

    if (filters?.stateId) {
      clauses.push('state_id = ?');
      params.push(filters.stateId);
    }
    if (filters?.lgaId) {
      clauses.push('lga_id = ?');
      params.push(filters.lgaId);
    }

    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM facilities WHERE ${clauses.join(' AND ')} ORDER BY name ASC;`,
      params
    );
    return rows.map(mapFacilityRow);
  },

  async createFacility(
    payload: Omit<Facility, 'id'> & { id?: string },
    actor: { actorId?: string; actorName: string }
  ): Promise<Facility> {
    const id = payload.id || generatePatientUuid();
    const now = new Date().toISOString();

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO facilities (
          id, code, name, type, custom_type_label, state_id, state_name,
          lga_id, lga_name, ward, address, status, admin_name, admin_email,
          is_sample, client_updated_at, sync_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1);`,
        [
          id,
          payload.code,
          payload.name,
          payload.type,
          payload.customTypeLabel || null,
          payload.stateId,
          payload.stateName,
          payload.lgaId,
          payload.lga,
          payload.ward,
          payload.address,
          payload.status || 'Active',
          payload.adminName || null,
          payload.adminEmail || null,
          payload.isSample ? 1 : 0,
          now,
        ]
      );

      await enqueueOutboxMutation(tx, {
        idempotencyKey: id,
        entityTable: 'facilities',
        entityId: id,
        operation: 'upsert',
        payload: {
          id,
          code: payload.code,
          name: payload.name,
          type: payload.type,
          custom_type_label: payload.customTypeLabel || null,
          state_id: payload.stateId,
          lga_id: payload.lgaId,
          ward: payload.ward,
          address: payload.address,
          status: payload.status || 'Active',
          client_updated_at: now,
        },
        baseSyncVersion: 0,
        dependencyTier: 1,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: id,
          actionType: 'CREATE_FACILITY',
          entityTable: 'facilities',
          entityId: id,
          summary: `${actor.actorName} registered facility ${payload.name} (${payload.code})`,
        },
        true
      );
    });

    return { ...payload, id };
  },

  async updateFacility(
    facilityId: string,
    updates: Partial<Facility>,
    actor: { actorId?: string; actorName: string }
  ): Promise<void> {
    const now = new Date().toISOString();

    await sqliteClient.withTransaction(async (tx) => {
      const existing = await tx.query<Record<string, unknown>>(
        `SELECT * FROM facilities WHERE id = ? LIMIT 1;`,
        [facilityId]
      );
      if (existing.length === 0) {
        throw new Error(`Facility not found: ${facilityId}`);
      }
      const cur = existing[0];
      const nextVersion = Number(cur.sync_version ?? 1) + 1;

      await tx.run(
        `UPDATE facilities
           SET code = ?,
               name = ?,
               type = ?,
               custom_type_label = ?,
               state_id = ?,
               state_name = ?,
               lga_id = ?,
               lga_name = ?,
               ward = ?,
               address = ?,
               status = ?,
               admin_name = ?,
               admin_email = ?,
               client_updated_at = ?,
               sync_version = ?
         WHERE id = ?;`,
        [
          updates.code ?? String(cur.code),
          updates.name ?? String(cur.name),
          updates.type ?? String(cur.type),
          updates.customTypeLabel !== undefined ? updates.customTypeLabel : cur.custom_type_label,
          updates.stateId ?? String(cur.state_id),
          updates.stateName ?? String(cur.state_name),
          updates.lgaId ?? String(cur.lga_id),
          updates.lga ?? String(cur.lga_name),
          updates.ward ?? String(cur.ward),
          updates.address ?? String(cur.address),
          updates.status ?? String(cur.status),
          updates.adminName !== undefined ? updates.adminName : cur.admin_name,
          updates.adminEmail !== undefined ? updates.adminEmail : cur.admin_email,
          now,
          nextVersion,
          facilityId,
        ]
      );

      if (updates.name && updates.name !== String(cur.name)) {
        await tx.run(
          `UPDATE user_accounts_cache
              SET facility_name = ?,
                  client_updated_at = ?
            WHERE assigned_facility_id = ?;`,
          [updates.name, now, facilityId]
        );
      }

      if (updates.status) {
        const nextPct = updates.status === 'Active' ? 100 : 0;
        await tx.run(
          `UPDATE facility_health_metrics
              SET reporting_performance_pct = ?,
                  updated_at = ?
            WHERE facility_id = ?;`,
          [nextPct, now, facilityId]
        );
      }

      await enqueueOutboxMutation(tx, {
        entityTable: 'facilities',
        entityId: facilityId,
        operation: 'upsert',
        payload: {
          id: facilityId,
          ...updates,
          client_updated_at: now,
        },
        baseSyncVersion: Number(cur.sync_version ?? 1),
        dependencyTier: 1,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId,
          actionType: 'UPDATE_FACILITY',
          entityTable: 'facilities',
          entityId: facilityId,
          summary: `${actor.actorName} updated facility ${updates.name ?? String(cur.name)}`,
        },
        true
      );
    });
  },

  async changeFacilityStatus(
    facilityId: string,
    status: FacilityStatus,
    actor: { actorId?: string; actorName: string }
  ): Promise<void> {
    await this.updateFacility(facilityId, { status }, actor);
  },

  async softDeleteFacility(
    facilityId: string,
    actor: { actorId?: string; actorName: string },
    options?: { enqueueSync?: boolean }
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.withTransaction(async (tx) => {
      const existing = await tx.query<Record<string, unknown>>(
        `SELECT id, name, sync_version FROM facilities WHERE id = ? LIMIT 1;`,
        [facilityId]
      );
      if (existing.length === 0) return;
      const cur = existing[0];

      await tx.run(
        `UPDATE facilities
            SET deleted_at = ?,
                client_updated_at = ?,
                sync_version = ?
          WHERE id = ?;`,
        [now, now, Number(cur.sync_version ?? 1) + 1, facilityId]
      );

      await tx.run(
        `DELETE FROM local_sync_outbox
          WHERE entity_table = 'facilities' AND entity_id = ?;`,
        [facilityId]
      );

      if (options?.enqueueSync !== false) {
        await enqueueOutboxMutation(tx, {
          entityTable: 'facilities',
          entityId: facilityId,
          operation: 'delete',
          payload: {
            id: facilityId,
            deleted_at: now,
            client_updated_at: now,
          },
          baseSyncVersion: Number(cur.sync_version ?? 1),
          dependencyTier: 1,
        });
      }

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId,
          actionType: 'ARCHIVE_FACILITY',
          entityTable: 'facilities',
          entityId: facilityId,
          summary: `${actor.actorName} archived facility ${String(cur.name)}`,
        },
        true
      );
    });
  },

  async getDeviceConfig(): Promise<FacilityConfig | null> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM device_config WHERE id = 'primary' LIMIT 1;`
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      configured: Number(r.configured) === 1,
      facilityId: r.facility_id ? String(r.facility_id) : undefined,
      code: r.code ? String(r.code) : undefined,
      name: String(r.name ?? ''),
      type: (r.type as FacilityConfig['type']) || 'PHC',
      lgaId: r.lga_id ? String(r.lga_id) : undefined,
      lga: String(r.lga_name ?? ''),
      stateId: r.state_id ? String(r.state_id) : undefined,
      stateName: String(r.state_name ?? ''),
      ward: String(r.ward ?? ''),
      address: r.address ? String(r.address) : undefined,
    };
  },

  async saveDeviceConfig(
    config: FacilityConfig,
    actor?: { actorId?: string; actorName: string },
    facilityMeta?: {
      facility?: Facility;
      state?: StateRecord;
      lga?: LgaRecord;
      enqueueSync?: boolean;
    }
  ): Promise<void> {
    const now = new Date().toISOString();
    const deviceFingerprint = await platformKeyProvider.getOrCreateDeviceFingerprint();
    let mirroredFacility: Facility | undefined = facilityMeta?.facility;
    let mirroredState: StateRecord | undefined = facilityMeta?.state;
    let mirroredLga: LgaRecord | undefined = facilityMeta?.lga;

    await sqliteClient.withTransaction(async (tx) => {
      let verifiedFacilityId: string | null = config.facilityId || null;
      if (verifiedFacilityId) {
        const facRows = await tx.query<Record<string, unknown>>(
          `SELECT * FROM facilities WHERE id = ? LIMIT 1;`,
          [verifiedFacilityId]
        );
        if (facRows.length === 0) {
          verifiedFacilityId = null;
        } else if (!mirroredFacility) {
          mirroredFacility = mapFacilityRow(facRows[0]);
        }
      }

      if (!mirroredState && config.stateId) {
        const stRows = await tx.query<Record<string, unknown>>(
          `SELECT id, name, code, zone FROM states WHERE id = ? LIMIT 1;`,
          [config.stateId]
        );
        if (stRows.length > 0) {
          mirroredState = {
            id: String(stRows[0].id),
            name: String(stRows[0].name),
            code: String(stRows[0].code),
            zone: String(stRows[0].zone),
          };
        }
      }

      if (!mirroredLga && config.lgaId) {
        const lgaRows = await tx.query<Record<string, unknown>>(
          `SELECT id, state_id, name, code FROM lgas WHERE id = ? LIMIT 1;`,
          [config.lgaId]
        );
        if (lgaRows.length > 0) {
          mirroredLga = {
            id: String(lgaRows[0].id),
            stateId: String(lgaRows[0].state_id),
            name: String(lgaRows[0].name),
            code: String(lgaRows[0].code),
          };
        }
      }

      await tx.run(
        `INSERT INTO device_config (
          id, device_fingerprint, configured, facility_id, code, name, type,
          lga_id, lga_name, state_id, state_name, ward, address, onboarded_at, updated_at
        ) VALUES ('primary', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          device_fingerprint = excluded.device_fingerprint,
          configured = excluded.configured,
          facility_id = excluded.facility_id,
          code = excluded.code,
          name = excluded.name,
          type = excluded.type,
          lga_id = excluded.lga_id,
          lga_name = excluded.lga_name,
          state_id = excluded.state_id,
          state_name = excluded.state_name,
          ward = excluded.ward,
          address = excluded.address,
          updated_at = excluded.updated_at;`,
        [
          deviceFingerprint,
          config.configured ? 1 : 0,
          verifiedFacilityId,
          config.code || null,
          config.name,
          config.type,
          config.lgaId || null,
          config.lga,
          config.stateId || null,
          config.stateName,
          config.ward,
          config.address || null,
          config.configured ? now : null,
          now,
        ]
      );

      if (facilityMeta?.enqueueSync !== false) {
        await tx.run(
          `DELETE FROM local_sync_outbox WHERE entity_table = 'device_config' AND entity_id = 'primary' AND status = 'pending';`
        );
        await enqueueOutboxMutation(tx, {
          entityTable: 'device_config',
          entityId: 'primary',
          operation: 'upsert',
          payload: {
            deviceFingerprint,
            facilityId: verifiedFacilityId,
            configured: Boolean(config.configured),
            updatedAt: now,
          },
          dependencyTier: 2,
        });
      }

      if (actor) {
        await insertAuditLogTx(
          tx,
          {
            actorId: actor.actorId,
            actorName: actor.actorName,
            facilityId: verifiedFacilityId || undefined,
            actionType: 'UPDATE_DEVICE_FACILITY_CONFIG',
            entityTable: 'device_config',
            entityId: verifiedFacilityId || 'primary',
            summary: `${actor.actorName} bound device to facility ${config.name}`,
          },
          true
        );
      }
    });

    if (config.configured && config.name) {
      writeWebDeviceBindingMirror({
        facilityConfig: config,
        facility: mirroredFacility,
        state: mirroredState,
        lga: mirroredLga,
        updatedAt: now,
      });
    } else {
      writeWebDeviceBindingMirror(null);
    }
  },

  async clearDeviceConfig(actor: { actorId?: string; actorName: string }): Promise<void> {
    writeWebDeviceBindingMirror(null);
    await this.saveDeviceConfig(
      {
        configured: false,
        name: '',
        type: 'PHC',
        lga: '',
        stateName: '',
        ward: '',
      },
      actor
    );
  },

  async getSetting<T = unknown>(key: string): Promise<T | null> {
    const rows = await sqliteClient.query<{ value_json: string }>(
      `SELECT value_json FROM system_settings WHERE key = ? LIMIT 1;`,
      [key]
    );
    if (rows.length === 0) return null;
    return JSON.parse(String(rows[0].value_json)) as T;
  },

  async setSetting(key: string, value: unknown): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.run(
      `INSERT INTO system_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at;`,
      [key, JSON.stringify(value), now]
    );
  },

  async setGlobalSetting(
    key: string,
    value: unknown,
    options?: { enqueueSync?: boolean }
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO system_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at;`,
        [key, JSON.stringify(value), now]
      );

      if (options?.enqueueSync !== false) {
        await enqueueOutboxMutation(tx, {
          entityTable: 'system_settings',
          entityId: key,
          operation: 'upsert',
          payload: {
            key,
            value_json: value,
            updated_at: now,
          },
          dependencyTier: 1,
        });
      }
    });
  },

  async getFacilityMetrics(facilityId?: string): Promise<FacilityHealthMetrics[]> {
    const rows = facilityId
      ? await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM facility_health_metrics WHERE facility_id = ?;`,
          [facilityId]
        )
      : await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM facility_health_metrics;`
        );

    return rows.map((r) => ({
      facilityId: String(r.facility_id),
      isSampleData: Number(r.is_sample_data) === 1,
      periodLabel: String(r.period_label),
      patientsRegistered: Number(r.patients_registered),
      clinicalEncounters: Number(r.clinical_encounters),
      opdVisits: Number(r.opd_visits),
      ancVisits: Number(r.anc_visits),
      immunizations: Number(r.immunizations),
      maternalHealthVisits: Number(r.maternal_health_visits),
      childHealthVisits: Number(r.child_health_visits),
      deliveries: Number(r.deliveries),
      referralsOut: Number(r.referrals_out),
      referralsIn: Number(r.referrals_in),
      labTests: Number(r.lab_tests),
      pharmacyDispensed: Number(r.pharmacy_dispensed),
      reportingPerformancePct: Number(r.reporting_performance_pct),
      monthlyTrend: JSON.parse(String(r.monthly_trend_json || '[]')) as FacilityHealthMetrics['monthlyTrend'],
    }));
  },

  async upsertFacilityMetrics(metrics: FacilityHealthMetrics): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.run(
      `INSERT INTO facility_health_metrics (
        facility_id, is_sample_data, period_label, patients_registered, clinical_encounters,
        opd_visits, anc_visits, immunizations, maternal_health_visits, child_health_visits,
        deliveries, referrals_out, referrals_in, lab_tests, pharmacy_dispensed,
        reporting_performance_pct, monthly_trend_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(facility_id) DO UPDATE SET
        is_sample_data = excluded.is_sample_data,
        period_label = excluded.period_label,
        patients_registered = excluded.patients_registered,
        clinical_encounters = excluded.clinical_encounters,
        opd_visits = excluded.opd_visits,
        anc_visits = excluded.anc_visits,
        immunizations = excluded.immunizations,
        maternal_health_visits = excluded.maternal_health_visits,
        child_health_visits = excluded.child_health_visits,
        deliveries = excluded.deliveries,
        referrals_out = excluded.referrals_out,
        referrals_in = excluded.referrals_in,
        lab_tests = excluded.lab_tests,
        pharmacy_dispensed = excluded.pharmacy_dispensed,
        reporting_performance_pct = excluded.reporting_performance_pct,
        monthly_trend_json = excluded.monthly_trend_json,
        updated_at = excluded.updated_at;`,
      [
        metrics.facilityId,
        metrics.isSampleData ? 1 : 0,
        metrics.periodLabel,
        metrics.patientsRegistered,
        metrics.clinicalEncounters,
        metrics.opdVisits,
        metrics.ancVisits,
        metrics.immunizations,
        metrics.maternalHealthVisits,
        metrics.childHealthVisits,
        metrics.deliveries,
        metrics.referralsOut,
        metrics.referralsIn,
        metrics.labTests,
        metrics.pharmacyDispensed,
        metrics.reportingPerformancePct,
        JSON.stringify(metrics.monthlyTrend || []),
        now,
      ]
    );
  },
};
