import { platformKeyProvider } from '../db/platformKeyProvider';
import { sqliteClient, type SqliteDbExecutor } from '../db/sqliteClient';
import type { Patient } from '../types/caresync';
import { generatePatientUuid, isValidNin, maskNin, normalizeNin } from '../utils/patientIdentity';
import { insertAuditLogTx } from './auditRepository';
import { enqueueOutboxMutation } from './outboxRepository';
import type { DigitalHealthIdAllocation } from './types';

export const PILOT_DIGITAL_HEALTH_ID_CEILING = 100000;

function mapPatientRow(row: Record<string, unknown>): Patient {
  return {
    id: String(row.id),
    uuid: String(row.id),
    shortId: String(row.short_id),
    shortIdStatus: row.short_id_status as Patient['shortIdStatus'],
    linkedMotherId: row.linked_mother_id ? String(row.linked_mother_id) : undefined,
    facilityId: row.origin_facility_id ? String(row.origin_facility_id) : undefined,
    name: String(row.full_name),
    sex: String(row.sex),
    age: String(row.age_label),
    dob: row.dob ? String(row.dob) : undefined,
    phone: row.phone ? String(row.phone) : undefined,
    ward: row.ward ? String(row.ward) : undefined,
    address: row.address ? String(row.address) : undefined,
    allergies: String(row.allergies ?? ''),
    bloodGroup: String(row.blood_group ?? 'Unknown'),
    nin: row.nin_local_encrypted
      ? String(row.nin_local_encrypted)
      : row.nin_masked
        ? String(row.nin_masked)
        : undefined,
    ninUpdatedAt: row.nin_updated_at ? String(row.nin_updated_at) : undefined,
    ninUpdatedBy: row.nin_updated_by ? String(row.nin_updated_by) : undefined,
    idVerified: row.id_verified ? (String(row.id_verified) as Patient['idVerified']) : undefined,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : undefined,
  };
}

/**
 * Allocates a Digital Health ID honoring the 100,000-ID 5-digit pilot ceiling ('00000'-'99999').
 * If all 100,000 5-digit IDs are occupied locally, expands automatically to 6 digits ('100000'-'999999')
 * while keeping the patient's UUID primary key immutable.
 */
export async function allocateDigitalHealthIdTx(
  tx: SqliteDbExecutor
): Promise<DigitalHealthIdAllocation> {
  const existingRows = await tx.query<{ short_id: string }>(
    `SELECT short_id FROM patients WHERE deleted_at IS NULL;`
  );
  const used = new Set(existingRows.map((r) => String(r.short_id)));

  const randomFiveDigit = (): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return String(10000 + (buf[0] % 90000));
    }
    return String(10000 + Math.floor(Math.random() * 90000));
  };

  for (let attempt = 0; attempt < 500; attempt += 1) {
    const candidate = randomFiveDigit();
    if (!used.has(candidate)) {
      return {
        shortId: candidate,
        shortIdStatus: 'local-provisional',
        poolTier: '5-digit-pilot',
      };
    }
  }

  for (let n = 10000; n <= 99999; n += 1) {
    const candidate = String(n);
    if (!used.has(candidate)) {
      return {
        shortId: candidate,
        shortIdStatus: 'local-provisional',
        poolTier: '5-digit-pilot',
      };
    }
  }

  for (let n = 0; n <= 9999; n += 1) {
    const candidate = String(n).padStart(5, '0');
    if (!used.has(candidate)) {
      return {
        shortId: candidate,
        shortIdStatus: 'local-provisional',
        poolTier: '5-digit-pilot',
      };
    }
  }

  // 100,000-ID 5-digit pilot ceiling reached -> overflow safely to 6 digits
  for (let n = 100000; n <= 999999; n += 1) {
    const candidate = String(n);
    if (!used.has(candidate)) {
      return {
        shortId: candidate,
        shortIdStatus: 'local-provisional',
        poolTier: '6-digit-overflow',
      };
    }
  }

  throw new Error('Unable to allocate Digital Health ID');
}

export async function insertPatientTx(
  tx: SqliteDbExecutor,
  input: {
    id?: string;
    legacyPatientCode?: string;
    shortId?: string;
    shortIdStatus?: 'local-provisional' | 'confirmed';
    originFacilityId?: string;
    linkedMotherId?: string;
    name: string;
    sex: string;
    age: string;
    dob?: string;
    phone?: string;
    ward?: string;
    address?: string;
    allergies?: string;
    bloodGroup?: string;
    nin?: string;
    pin?: string;
    avatarUrl?: string;
    actorId?: string;
    actorName?: string;
  },
  enqueueSync = true
): Promise<Patient> {
  const id = input.id || generatePatientUuid();
  const allocated = input.shortId
    ? {
        shortId: input.shortId,
        shortIdStatus: input.shortIdStatus || ('local-provisional' as const),
      }
    : await allocateDigitalHealthIdTx(tx);

  const now = new Date().toISOString();
  const originDeviceId = await platformKeyProvider.getOrCreateDeviceFingerprint();
  const cleanNin = normalizeNin(input.nin);

  await tx.run(
    `INSERT INTO patients (
      id, legacy_patient_code, short_id, short_id_status, origin_facility_id,
      linked_mother_id, full_name, sex, age_label, dob, phone, ward, address,
      allergies, blood_group, avatar_url, created_by_id, created_at, client_updated_at,
      sync_version, origin_device_id, idempotency_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?);`,
    [
      id,
      input.legacyPatientCode || null,
      allocated.shortId,
      allocated.shortIdStatus,
      input.originFacilityId || null,
      input.linkedMotherId || null,
      input.name,
      input.sex,
      input.age,
      input.dob || null,
      input.phone || null,
      input.ward || null,
      input.address || null,
      input.allergies || '',
      input.bloodGroup || 'Unknown',
      input.avatarUrl || null,
      input.actorId || null,
      now,
      now,
      originDeviceId,
      id,
    ]
  );

  let ninMasked: string | undefined;
  if (isValidNin(cleanNin) || input.pin) {
    ninMasked = isValidNin(cleanNin) ? maskNin(cleanNin) : undefined;
    const pinHash = input.pin ? await platformKeyProvider.deriveVerifierHash(input.pin) : null;
    const ninHash = isValidNin(cleanNin)
      ? await platformKeyProvider.deriveVerifierHash(cleanNin, '6d616b7365745f6e696e5f73616c74')
      : null;

    await tx.run(
      `INSERT INTO patient_sensitive_local (
        patient_id, nin_masked, nin_local_encrypted, nin_blind_hash, pin_hash,
        nin_updated_at, nin_updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        id,
        ninMasked || null,
        isValidNin(cleanNin) ? cleanNin : null,
        ninHash,
        pinHash,
        isValidNin(cleanNin) ? now : null,
        isValidNin(cleanNin) ? input.actorName || null : null,
        now,
      ]
    );
  }

  if (enqueueSync) {
    await enqueueOutboxMutation(tx, {
      idempotencyKey: id,
      entityTable: 'patients',
      entityId: id,
      operation: 'upsert',
      payload: {
        id,
        short_id: allocated.shortId,
        short_id_status: allocated.shortIdStatus,
        origin_facility_id: input.originFacilityId || null,
        linked_mother_id: input.linkedMotherId || null,
        full_name: input.name,
        sex: input.sex,
        age_label: input.age,
        dob: input.dob || null,
        phone: input.phone || null,
        ward: input.ward || null,
        address: input.address || null,
        allergies: input.allergies || '',
        blood_group: input.bloodGroup || 'Unknown',
        avatar_url: input.avatarUrl || null,
        nin_present: isValidNin(cleanNin),
        client_updated_at: now,
        origin_device_id: originDeviceId,
      },
      baseSyncVersion: 0,
      dependencyTier: 2,
    });
  }

  if (input.actorName) {
    await insertAuditLogTx(
      tx,
      {
        actorId: input.actorId,
        actorName: input.actorName,
        facilityId: input.originFacilityId,
        actionType: 'REGISTER_PATIENT',
        entityTable: 'patients',
        entityId: id,
        summary: `${input.actorName} registered ${input.name} (ID ${allocated.shortId})${
          ninMasked ? ` · NIN ${ninMasked}` : ''
        }`,
      },
      enqueueSync
    );
  }

  return {
    id,
    uuid: id,
    shortId: allocated.shortId,
    shortIdStatus: allocated.shortIdStatus,
    linkedMotherId: input.linkedMotherId,
    facilityId: input.originFacilityId,
    name: input.name,
    sex: input.sex,
    age: input.age,
    dob: input.dob,
    phone: input.phone,
    ward: input.ward,
    address: input.address,
    allergies: input.allergies || '',
    bloodGroup: input.bloodGroup || 'Unknown',
    nin: isValidNin(cleanNin) ? cleanNin : ninMasked,
    ninUpdatedAt: ninMasked ? now : undefined,
    ninUpdatedBy: ninMasked ? input.actorName : undefined,
    createdAt: now,
    avatarUrl: input.avatarUrl || undefined,
  };
}

export const patientRepository = {
  async listAll(): Promise<Patient[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT p.*, s.nin_masked, s.nin_local_encrypted, s.nin_updated_at, s.nin_updated_by
       FROM patients p
       LEFT JOIN patient_sensitive_local s ON s.patient_id = p.id
       WHERE p.deleted_at IS NULL
       ORDER BY p.created_at ASC;`
    );
    return rows.map(mapPatientRow);
  },

  async findById(id: string): Promise<Patient | null> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT p.*, s.nin_masked, s.nin_local_encrypted, s.nin_updated_at, s.nin_updated_by
       FROM patients p
       LEFT JOIN patient_sensitive_local s ON s.patient_id = p.id
       WHERE (p.id = ? OR p.legacy_patient_code = ?) AND p.deleted_at IS NULL
       LIMIT 1;`,
      [id, id]
    );
    return rows.length > 0 ? mapPatientRow(rows[0]) : null;
  },

  async searchLongitudinal(query: string): Promise<Patient[]> {
    const trimmed = query.trim();
    if (!trimmed) {
      return this.listAll();
    }
    const like = `%${trimmed}%`;
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT p.*, s.nin_masked, s.nin_local_encrypted, s.nin_updated_at, s.nin_updated_by
       FROM patients p
       LEFT JOIN patient_sensitive_local s ON s.patient_id = p.id
       WHERE p.deleted_at IS NULL
         AND (
           p.short_id LIKE ?
           OR p.id LIKE ?
           OR IFNULL(p.legacy_patient_code, '') LIKE ?
           OR p.full_name LIKE ?
           OR IFNULL(p.phone, '') LIKE ?
         )
       ORDER BY
         CASE WHEN p.short_id = ? THEN 0 ELSE 1 END,
         p.full_name ASC;`,
      [like, like, like, like, like, trimmed]
    );
    return rows.map(mapPatientRow);
  },

  async registerPatient(
    input: Parameters<typeof insertPatientTx>[1]
  ): Promise<Patient> {
    return sqliteClient.withTransaction((tx) => insertPatientTx(tx, input, true));
  },

  async updatePatientAvatar(
    patientId: string,
    avatarUrl: string | null,
    actor: { actorId?: string; actorName: string; facilityId?: string }
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `UPDATE patients
            SET avatar_url = ?,
                client_updated_at = ?,
                sync_version = sync_version + 1
          WHERE id = ?;`,
        [avatarUrl || null, now, patientId]
      );
      await enqueueOutboxMutation(tx, {
        entityTable: 'patients',
        entityId: patientId,
        operation: 'upsert',
        payload: {
          id: patientId,
          avatar_url: avatarUrl || null,
          client_updated_at: now,
        },
        dependencyTier: 2,
      });
      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: actor.facilityId,
          actionType: avatarUrl ? 'UPDATE_PATIENT_AVATAR' : 'REMOVE_PATIENT_AVATAR',
          entityTable: 'patients',
          entityId: patientId,
          summary: `${actor.actorName} ${avatarUrl ? 'updated' : 'removed'} profile photo for patient ${patientId}`,
        },
        true
      );
    });
  },

  async updatePatientNin(
    patientId: string,
    rawNin: string,
    actor: { actorId?: string; actorName: string; facilityId?: string }
  ): Promise<{ ok: true; maskedNin: string } | { ok: false; error: string }> {
    const cleanNin = normalizeNin(rawNin);
    if (!isValidNin(cleanNin)) {
      return { ok: false, error: 'Enter a valid 11-digit NIN.' };
    }

    const ninHash = await platformKeyProvider.deriveVerifierHash(
      cleanNin,
      '6d616b7365745f6e696e5f73616c74'
    );
    const maskedNin = maskNin(cleanNin);

    return sqliteClient.withTransaction(async (tx) => {
      const conflict = await tx.query<{ patient_id: string }>(
        `SELECT patient_id FROM patient_sensitive_local
         WHERE nin_blind_hash = ? AND patient_id != ? LIMIT 1;`,
        [ninHash, patientId]
      );
      if (conflict.length > 0) {
        return {
          ok: false,
          error: 'This NIN is already associated with another patient record.',
        };
      }

      const now = new Date().toISOString();
      await tx.run(
        `INSERT INTO patient_sensitive_local (
          patient_id, nin_masked, nin_local_encrypted, nin_blind_hash,
          nin_updated_at, nin_updated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(patient_id) DO UPDATE SET
          nin_masked = excluded.nin_masked,
          nin_local_encrypted = excluded.nin_local_encrypted,
          nin_blind_hash = excluded.nin_blind_hash,
          nin_updated_at = excluded.nin_updated_at,
          nin_updated_by = excluded.nin_updated_by,
          updated_at = excluded.updated_at;`,
        [patientId, maskedNin, cleanNin, ninHash, now, actor.actorName, now]
      );

      await enqueueOutboxMutation(tx, {
        entityTable: 'patient_sensitive_identifiers',
        entityId: patientId,
        operation: 'upsert',
        payload: {
          patient_id: patientId,
          nin_masked: maskedNin,
          nin_updated_at: now,
          nin_updated_by: actor.actorName,
        },
        dependencyTier: 2,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: actor.facilityId,
          actionType: 'UPDATE_PATIENT_NIN',
          entityTable: 'patients',
          entityId: patientId,
          summary: `${actor.actorName} updated NIN (${maskedNin}) for patient ${patientId}`,
        },
        true
      );

      return { ok: true, maskedNin };
    });
  },

  async markLocalNinVaulted(patientId: string, ninMasked?: string | null): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.run(
      `UPDATE patient_sensitive_local
          SET nin_local_encrypted = NULL,
              nin_masked = COALESCE(?, nin_masked),
              updated_at = ?
        WHERE patient_id = ?;`,
      [ninMasked || null, now, patientId]
    );
  },

  async reconcileShortIdFromServer(
    patientId: string,
    confirmedShortId: string
  ): Promise<void> {
    await sqliteClient.withTransaction(async (tx) => {
      const existing = await tx.query<{ short_id: string; origin_device_id: string | null }>(
        `SELECT short_id, origin_device_id FROM patients WHERE id = ? LIMIT 1;`,
        [patientId]
      );
      if (existing.length === 0) return;
      const previousShortId = String(existing[0].short_id);
      const now = new Date().toISOString();

      if (previousShortId !== confirmedShortId) {
        await tx.run(
          `INSERT INTO patient_id_reconciliations (
            id, patient_id, provisional_short_id, confirmed_short_id, origin_device_id, reconciled_at
          ) VALUES (?, ?, ?, ?, ?, ?);`,
          [
            generatePatientUuid(),
            patientId,
            previousShortId,
            confirmedShortId,
            existing[0].origin_device_id,
            now,
          ]
        );
      }

      await tx.run(
        `UPDATE patients
           SET short_id = ?,
               short_id_status = 'confirmed',
               server_updated_at = ?
         WHERE id = ?;`,
        [confirmedShortId, now, patientId]
      );
    });
  },

  async recordVerificationEvent(input: {
    patientId: string;
    facilityId?: string;
    staffId?: string;
    staffName: string;
    method: string;
    emergencyReason?: string;
  }): Promise<void> {
    const id = generatePatientUuid();
    const now = new Date().toISOString();
    const deviceId = await platformKeyProvider.getOrCreateDeviceFingerprint();

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO patient_verification_events (
          id, patient_id, facility_id, staff_id, method, emergency_reason,
          verified, verified_at, origin_device_id, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?);`,
        [
          id,
          input.patientId,
          input.facilityId || null,
          input.staffId || null,
          input.method,
          input.emergencyReason || null,
          now,
          deviceId,
          id,
        ]
      );

      await enqueueOutboxMutation(tx, {
        idempotencyKey: id,
        entityTable: 'patient_verification_events',
        entityId: id,
        operation: 'upsert',
        payload: {
          id,
          patient_id: input.patientId,
          facility_id: input.facilityId || null,
          staff_id: input.staffId || null,
          method: input.method,
          emergency_reason: input.emergencyReason || null,
          verified_at: now,
          origin_device_id: deviceId,
        },
        dependencyTier: 3,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: input.staffId,
          actorName: input.staffName,
          facilityId: input.facilityId,
          actionType: input.emergencyReason ? 'EMERGENCY_PATIENT_OVERRIDE' : 'VERIFY_PATIENT',
          entityTable: 'patients',
          entityId: input.patientId,
          summary: `${input.staffName} verified patient ${input.patientId} via ${input.method}${
            input.emergencyReason ? ` (${input.emergencyReason})` : ''
          }`,
        },
        true
      );
    });
  },

  async findLocalNinConflict(
    rawNin: string,
    excludePatientId?: string
  ): Promise<{
    id: string;
    shortId: string;
    shortIdStatus: Patient['shortIdStatus'];
    fullName: string;
    sex: string;
    ageLabel: string;
    originFacilityId: string | null;
    originFacilityName: string;
    ninMasked: string | null;
  } | null> {
    const cleanNin = normalizeNin(rawNin);
    if (!isValidNin(cleanNin)) return null;

    const ninHash = await platformKeyProvider.deriveVerifierHash(
      cleanNin,
      '6d616b7365745f6e696e5f73616c74'
    );

    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT p.id, p.short_id, p.short_id_status, p.full_name, p.sex, p.age_label,
              p.origin_facility_id, f.name AS origin_facility_name, s.nin_masked
         FROM patient_sensitive_local s
         JOIN patients p ON p.id = s.patient_id
         LEFT JOIN facilities f ON f.id = p.origin_facility_id
        WHERE s.nin_blind_hash = ?
          AND p.deleted_at IS NULL
          AND (? IS NULL OR p.id != ?)
        LIMIT 1;`,
      [ninHash, excludePatientId || null, excludePatientId || null]
    );

    if (rows.length === 0) return null;
    const row = rows[0];
    return {
      id: String(row.id),
      shortId: String(row.short_id),
      shortIdStatus: (row.short_id_status || 'confirmed') as Patient['shortIdStatus'],
      fullName: String(row.full_name),
      sex: String(row.sex),
      ageLabel: String(row.age_label),
      originFacilityId: row.origin_facility_id ? String(row.origin_facility_id) : null,
      originFacilityName: row.origin_facility_name
        ? String(row.origin_facility_name)
        : 'Current MaKSET Device',
      ninMasked: row.nin_masked ? String(row.nin_masked) : null,
    };
  },

  async clearPatientNin(
    patientId: string,
    actor: { actorId?: string; actorName: string; facilityId?: string }
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(`DELETE FROM patient_sensitive_local WHERE patient_id = ?;`, [patientId]);
      await tx.run(
        `UPDATE patients
            SET id_verified = NULL,
                nin_verification_status = 'unverified',
                client_updated_at = ?
          WHERE id = ?;`,
        [now, patientId]
      );
      await tx.run(
        `DELETE FROM local_sync_outbox
          WHERE entity_table = 'patient_sensitive_identifiers'
            AND entity_id = ?;`,
        [patientId]
      );
      await tx.run(
        `UPDATE local_sync_outbox
            SET status = 'pending',
                retry_count = 0,
                next_retry_at = NULL,
                last_error = NULL,
                updated_at = ?
          WHERE entity_table = 'patients'
            AND entity_id = ?
            AND status = 'conflict';`,
        [now, patientId]
      );
      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: actor.facilityId,
          actionType: 'CLEAR_CONFLICTED_PATIENT_NIN',
          entityTable: 'patients',
          entityId: patientId,
          summary: `${actor.actorName} cleared duplicate NIN from patient ${patientId}`,
        },
        true
      );
    });
  },
};
