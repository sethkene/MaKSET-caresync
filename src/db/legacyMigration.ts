import {
  ALL_VACCINES,
  createInitialState,
  defaultPermissionsForRole,
  IMMUNIZATION_SCHEDULE,
} from '../data/initialData';
import type {
  AccessPermissions,
  CareSyncState,
  Facility,
  FacilityConfig,
  MedicationOrder,
  Patient,
  StaffStatus,
} from '../types/caresync';
import {
  isValidNin,
  maskNin,
  normalizeNin,
  resolveCanonicalPatientUuid,
} from '../utils/patientIdentity';
import { readNativeStorage, writeNativeStorage } from '../utils/mobile';
import { hydrateCareSyncState } from '../utils/sessionFlow';
import { platformKeyProvider } from './platformKeyProvider';
import { sqliteClient, type SqliteDbExecutor } from './sqliteClient';

export const LEGACY_STATE_STORAGE_KEY = 'makset_phc_state_v2';
export const LEGACY_STATE_BACKUP_KEY = 'makset_phc_state_v2_backup_pre_sqlite';
export const MIGRATION_STATUS_META_KEY = 'legacy_makset_phc_state_v2_status';
export const MIGRATION_REPORT_META_KEY = 'legacy_makset_phc_state_v2_report';

export interface LegacyBackupRecord {
  backedUpAt: string;
  source: 'localStorage' | 'capacitorPreferences' | 'both' | 'seed';
  localStorageRaw: string | null;
  nativePreferencesRaw: string | null;
}

export interface MigrationCountComparison {
  entity: string;
  sourceCount: number;
  migratedCount: number;
  matched: boolean;
}

export interface MigrationVerificationReport {
  status: 'completed' | 'already_completed' | 'failed';
  sourceType: 'legacy_storage' | 'initial_seed';
  backupCreated: boolean;
  migratedAt: string;
  foreignKeyViolations: number;
  patientIdMappings: Record<string, string>;
  counts: MigrationCountComparison[];
  warnings: string[];
}

export interface MigrationStorageBridge {
  getLocalRaw: (key: string) => string | null;
  setLocalRaw: (key: string, value: string) => void;
  getNativeRaw: (key: string) => Promise<string | null>;
  setNativeRaw: (key: string, value: string) => Promise<void>;
}

const defaultStorageBridge: MigrationStorageBridge = {
  getLocalRaw: (key) => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  },
  setLocalRaw: (key, value) => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // Ignore browser quota errors on backup write
    }
  },
  getNativeRaw: (key) => readNativeStorage(key),
  setNativeRaw: (key, value) => writeNativeStorage(key, value),
};

function findVaccineAgeStage(vaccineName: string): string | null {
  for (const [stage, vaccines] of IMMUNIZATION_SCHEDULE) {
    if (vaccines.includes(vaccineName)) return stage;
  }
  return null;
}

function stableShortHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function mapLegacyAdminOrStaffRole(role: string): string {
  if (role === 'creator') return 'facility_admin';
  const valid = new Set([
    'supreme_admin',
    'ncdc_admin',
    'fmoh_admin',
    'state_admin',
    'lga_admin',
    'facility_admin',
    'oc',
    'nurse',
    'lab',
    'pharm',
    'asst',
  ]);
  return valid.has(role) ? role : 'nurse';
}

function safePermissions(p?: Partial<AccessPermissions>): AccessPermissions {
  return {
    patients: Boolean(p?.patients),
    clinicalEncounters: Boolean(p?.clinicalEncounters),
    laboratory: Boolean(p?.laboratory),
    pharmacy: Boolean(p?.pharmacy),
    referrals: Boolean(p?.referrals),
    reportsDashboards: Boolean(p?.reportsDashboards),
    manageStaff: Boolean(p?.manageStaff),
  };
}

/**
 * Ensures an immutable pre-migration backup copy of `makset_phc_state_v2` is stored in both
 * localStorage and Capacitor Preferences before SQLite migration touches anything.
 * Existing backups are never overwritten on retry.
 */
export async function backupLegacyStorageIfNeeded(
  bridge: MigrationStorageBridge = defaultStorageBridge
): Promise<{
  rawToMigrate: string | null;
  sourceType: 'legacy_storage' | 'initial_seed';
  backupCreated: boolean;
}> {
  const localRaw = bridge.getLocalRaw(LEGACY_STATE_STORAGE_KEY);
  const nativeRaw = await bridge.getNativeRaw(LEGACY_STATE_STORAGE_KEY);

  let chosenRaw: string | null = null;
  let source: LegacyBackupRecord['source'] = 'seed';

  const tryCount = (raw: string | null): number => {
    if (!raw) return -1;
    try {
      const parsed = JSON.parse(raw) as Partial<CareSyncState>;
      return (parsed.patients?.length || 0) + (parsed.encounters?.length || 0) * 10;
    } catch {
      return -1;
    }
  };

  const localScore = tryCount(localRaw);
  const nativeScore = tryCount(nativeRaw);

  if (localScore >= 0 && nativeScore >= 0) {
    chosenRaw = nativeScore > localScore ? nativeRaw : localRaw;
    source = 'both';
  } else if (nativeScore >= 0) {
    chosenRaw = nativeRaw;
    source = 'capacitorPreferences';
  } else if (localScore >= 0) {
    chosenRaw = localRaw;
    source = 'localStorage';
  }

  if (!chosenRaw) {
    return { rawToMigrate: null, sourceType: 'initial_seed', backupCreated: false };
  }

  const existingLocalBackup = bridge.getLocalRaw(LEGACY_STATE_BACKUP_KEY);
  const existingNativeBackup = await bridge.getNativeRaw(LEGACY_STATE_BACKUP_KEY);

  let backupCreated = false;
  if (!existingLocalBackup || !existingNativeBackup) {
    const backupPayload: LegacyBackupRecord = {
      backedUpAt: new Date().toISOString(),
      source,
      localStorageRaw: localRaw,
      nativePreferencesRaw: nativeRaw,
    };
    const serializedBackup = JSON.stringify(backupPayload);
    if (!existingLocalBackup) {
      bridge.setLocalRaw(LEGACY_STATE_BACKUP_KEY, serializedBackup);
      backupCreated = true;
    }
    if (!existingNativeBackup) {
      await bridge.setNativeRaw(LEGACY_STATE_BACKUP_KEY, serializedBackup);
      backupCreated = true;
    }
  }

  return { rawToMigrate: chosenRaw, sourceType: 'legacy_storage', backupCreated };
}

interface PreparedAccount {
  id: string;
  staffCode: string;
  username: string;
  fullName: string;
  contactEmail: string | null;
  role: string;
  status: StaffStatus;
  assignedStateId: string | null;
  assignedLgaId: string | null;
  assignedFacilityId: string | null;
  facilityName: string;
  permissions: AccessPermissions;
  verifierHash: string | null;
  createdAt: string;
}

interface PreparedPatient {
  sourcePatient: Patient;
  canonicalUuid: string;
  legacyPatientCode: string | null;
  shortId: string;
  shortIdStatus: 'local-provisional' | 'confirmed';
  originFacilityId: string | null;
  linkedMotherLegacyOrUuid: string | undefined;
  cleanNin: string;
  ninMasked: string | null;
  ninHash: string | null;
  pinHash: string | null;
}

/**
 * Migrates a hydrated CareSyncState into the SQLite executor idempotently, preserves all foreign-key
 * relationships and legacy patient ID -> immutable UUID mappings, and verifies integrity & counts
 * before committing `legacy_makset_phc_state_v2_status = 'completed'`.
 */
export async function migrateCareSyncStateIntoExecutor(
  runInTx: <T>(fn: (tx: SqliteDbExecutor) => Promise<T>) => Promise<T>,
  sourceState: CareSyncState,
  options: {
    sourceType: 'legacy_storage' | 'initial_seed';
    backupCreated: boolean;
    deviceFingerprint?: string;
    force?: boolean;
  }
): Promise<MigrationVerificationReport> {
  const now = new Date().toISOString();
  const deviceId =
    options.deviceFingerprint || (await platformKeyProvider.getOrCreateDeviceFingerprint());
  const warnings: string[] = [];

  // Check if already verified & completed
  if (!options.force) {
    const existingStatus = await runInTx(async (tx) => {
      const rows = await tx.query<{ value: string }>(
        `SELECT value FROM migration_meta WHERE key = ? LIMIT 1;`,
        [MIGRATION_STATUS_META_KEY]
      );
      if (rows.length > 0 && rows[0].value === 'completed') {
        const repRows = await tx.query<{ value: string }>(
          `SELECT value FROM migration_meta WHERE key = ? LIMIT 1;`,
          [MIGRATION_REPORT_META_KEY]
        );
        if (repRows.length > 0) {
          try {
            const parsed = JSON.parse(repRows[0].value) as MigrationVerificationReport;
            return { ...parsed, status: 'already_completed' as const };
          } catch {
            // Fall through to re-verify
          }
        }
      }
      return null;
    });
    if (existingStatus) {
      return existingStatus;
    }
  }

  // Build valid geography & facility lookup maps
  const validStateIds = new Set(sourceState.states.map((s) => s.id));
  const validLgaIds = new Set(sourceState.lgas.map((l) => l.id));
  const validFacilityIds = new Set(sourceState.facilities.map((f) => f.id));
  const facilityByName = new Map<string, Facility>();
  for (const f of sourceState.facilities) {
    facilityByName.set(f.name.trim().toLowerCase(), f);
  }
  const fallbackFacilityId =
    (sourceState.facilityConfig.facilityId &&
    validFacilityIds.has(sourceState.facilityConfig.facilityId)
      ? sourceState.facilityConfig.facilityId
      : sourceState.facilities[0]?.id) || '';

  const resolveFacilityId = (
    candidateId?: string | null,
    candidateName?: string | null
  ): string => {
    if (candidateId && validFacilityIds.has(candidateId)) return candidateId;
    if (candidateName) {
      const byName = facilityByName.get(candidateName.trim().toLowerCase());
      if (byName) return byName.id;
    }
    return fallbackFacilityId;
  };

  // Precompute patient UUIDs, 5/6-digit short IDs, and crypto hashes outside the SQLite transaction
  const patientIdMap = new Map<string, string>();
  const usedShortIds = new Set<string>();
  const usedConfirmedShortIds = new Set<string>();
  const preparedPatients: PreparedPatient[] = [];

  for (const p of sourceState.patients) {
    const canonicalUuid = resolveCanonicalPatientUuid(p);
    patientIdMap.set(p.id, canonicalUuid);
    patientIdMap.set(canonicalUuid, canonicalUuid);
    if (p.shortId) {
      patientIdMap.set(p.shortId, canonicalUuid);
    }
  }

  const allocateMigrationShortId = (): string => {
    for (let n = 10000; n <= 99999; n += 1) {
      const cand = String(n);
      if (!usedShortIds.has(cand)) return cand;
    }
    for (let n = 0; n <= 9999; n += 1) {
      const cand = String(n).padStart(5, '0');
      if (!usedShortIds.has(cand)) return cand;
    }
    for (let n = 100000; n <= 999999; n += 1) {
      const cand = String(n);
      if (!usedShortIds.has(cand)) return cand;
    }
    throw new Error('Exhausted Digital Health ID pool during migration');
  };

  for (const p of sourceState.patients) {
    const canonicalUuid = patientIdMap.get(p.id)!;
    const legacyPatientCode = p.id !== canonicalUuid ? p.id : null;

    let shortId = p.shortId && /^\d{5,6}$/.test(p.shortId) ? p.shortId : '';
    if (!shortId) {
      const match = p.id.match(/(\d{5})$/);
      if (match && !usedShortIds.has(match[1])) {
        shortId = match[1];
      } else {
        shortId = allocateMigrationShortId();
      }
    }

    let shortIdStatus: 'local-provisional' | 'confirmed' =
      p.shortIdStatus === 'confirmed' ? 'confirmed' : 'local-provisional';

    if (shortIdStatus === 'confirmed' && usedConfirmedShortIds.has(shortId)) {
      warnings.push(
        `Duplicate confirmed short_id ${shortId} on legacy patient ${p.id}; downgraded duplicate to local-provisional.`
      );
      shortId = allocateMigrationShortId();
      shortIdStatus = 'local-provisional';
    }
    usedShortIds.add(shortId);
    if (shortIdStatus === 'confirmed') {
      usedConfirmedShortIds.add(shortId);
    }

    const cleanNin = normalizeNin(p.nin);
    const hasNin = isValidNin(cleanNin);
    const ninHash = hasNin
      ? await platformKeyProvider.deriveVerifierHash(cleanNin, '6d616b7365745f6e696e5f73616c74')
      : null;
    const pinHash = p.pin ? await platformKeyProvider.deriveVerifierHash(p.pin) : null;

    preparedPatients.push({
      sourcePatient: p,
      canonicalUuid,
      legacyPatientCode,
      shortId,
      shortIdStatus,
      originFacilityId: resolveFacilityId(p.facilityId, null),
      linkedMotherLegacyOrUuid: p.linkedMotherId,
      cleanNin: hasNin ? cleanNin : '',
      ninMasked: hasNin ? maskNin(cleanNin) : null,
      ninHash,
      pinHash,
    });
  }

  // Precompute user accounts (admin + staff) & PBKDF2 offline verifier hashes
  const seenAccountIds = new Set<string>();
  const seenUsernames = new Set<string>();
  const preparedAccounts: PreparedAccount[] = [];

  for (const admin of sourceState.adminAccounts) {
    if (seenAccountIds.has(admin.id)) continue;
    seenAccountIds.add(admin.id);
    let username = admin.username.trim();
    if (seenUsernames.has(username.toLowerCase())) {
      username = `${username}_${admin.id.toLowerCase()}`;
    }
    seenUsernames.add(username.toLowerCase());

    const mappedRole = mapLegacyAdminOrStaffRole(admin.role);
    const verifierHash =
      admin.password && admin.password.trim()
        ? await platformKeyProvider.deriveVerifierHash(admin.password.trim())
        : null;

    preparedAccounts.push({
      id: admin.id,
      staffCode: admin.id,
      username,
      fullName: admin.name,
      contactEmail: admin.email || null,
      role: mappedRole,
      status: admin.status || 'Active',
      assignedStateId:
        admin.assignedStateId && validStateIds.has(admin.assignedStateId)
          ? admin.assignedStateId
          : null,
      assignedLgaId:
        admin.assignedLgaId && validLgaIds.has(admin.assignedLgaId)
          ? admin.assignedLgaId
          : null,
      assignedFacilityId:
        admin.assignedFacilityId && validFacilityIds.has(admin.assignedFacilityId)
          ? admin.assignedFacilityId
          : null,
      facilityName:
        (admin.assignedFacilityId &&
          sourceState.facilities.find((f) => f.id === admin.assignedFacilityId)?.name) ||
        '',
      permissions: defaultPermissionsForRole(admin.role),
      verifierHash,
      createdAt: admin.createdAt || now,
    });
  }

  for (const staff of sourceState.staffList) {
    if (seenAccountIds.has(staff.id)) continue;
    seenAccountIds.add(staff.id);
    let username = staff.username.trim();
    if (seenUsernames.has(username.toLowerCase())) {
      username = `${username}_${staff.id.toLowerCase()}`;
    }
    seenUsernames.add(username.toLowerCase());

    const resolvedFacId = resolveFacilityId(staff.facilityId, staff.fac);
    const verifierHash =
      staff.password && staff.password.trim()
        ? await platformKeyProvider.deriveVerifierHash(staff.password.trim())
        : null;

    preparedAccounts.push({
      id: staff.id,
      staffCode: staff.id,
      username,
      fullName: staff.name,
      contactEmail: staff.email || null,
      role: mapLegacyAdminOrStaffRole(staff.role),
      status: staff.status || 'Active',
      assignedStateId: null,
      assignedLgaId: null,
      assignedFacilityId: resolvedFacId || null,
      facilityName:
        staff.fac ||
        sourceState.facilities.find((f) => f.id === resolvedFacId)?.name ||
        '',
      permissions: safePermissions(staff.permissions),
      verifierHash,
      createdAt: now,
    });
  }

  // Execute full idempotent migration + validation inside ONE atomic transaction
  const report = await runInTx(async (tx) => {
    await tx.run(
      `INSERT INTO migration_meta (key, value, updated_at)
       VALUES (?, 'in_progress', ?)
       ON CONFLICT(key) DO UPDATE SET value = 'in_progress', updated_at = excluded.updated_at;`,
      [MIGRATION_STATUS_META_KEY, now]
    );

    // 1. States
    for (const st of sourceState.states) {
      await tx.run(
        `INSERT OR IGNORE INTO states (id, name, code, zone, created_at)
         VALUES (?, ?, ?, ?, ?);`,
        [st.id, st.name, st.code, st.zone, now]
      );
    }

    // 2. LGAs
    for (const lga of sourceState.lgas) {
      await tx.run(
        `INSERT OR IGNORE INTO lgas (id, state_id, name, code, created_at)
         VALUES (?, ?, ?, ?, ?);`,
        [lga.id, lga.stateId, lga.name, lga.code, now]
      );
    }

    // 3. Facilities
    for (const f of sourceState.facilities) {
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
          admin_email = COALESCE(excluded.admin_email, facilities.admin_email);`,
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

    // 4. Device config
    const cfg: FacilityConfig = sourceState.facilityConfig;
    const cfgFacId = cfg.configured ? resolveFacilityId(cfg.facilityId, cfg.name) : null;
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
        deviceId,
        cfg.configured ? 1 : 0,
        cfgFacId,
        cfg.code || null,
        cfg.name || '',
        cfg.type || 'PHC',
        cfg.lgaId || null,
        cfg.lga || '',
        cfg.stateId || null,
        cfg.stateName || '',
        cfg.ward || '',
        cfg.address || null,
        cfg.configured ? now : null,
        now,
      ]
    );

    // 5. System settings & legacy session counters
    const remappedVerified: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(sourceState.verifiedPatients || {})) {
      const mapped = patientIdMap.get(k) || k;
      remappedVerified[mapped] = Boolean(v);
    }
    const remappedOverrides: Record<string, string> = {};
    for (const [k, v] of Object.entries(sourceState.emergencyOverrides || {})) {
      const mapped = patientIdMap.get(k) || k;
      remappedOverrides[mapped] = v;
    }

    const settingsEntries: [string, unknown][] = [
      ['muteSound', Boolean(sourceState.muteSound)],
      ['ninGateEnabled', Boolean(sourceState.ninGateEnabled)],
      ['pendingCount', Number(sourceState.pendingCount ?? 0)],
      ['syncedCount', Number(sourceState.syncedCount ?? 0)],
      ['lastSyncedLabel', String(sourceState.lastSyncedLabel || 'Never')],
      ['verifiedPatients', remappedVerified],
      ['emergencyOverrides', remappedOverrides],
    ];
    for (const [key, val] of settingsEntries) {
      await tx.run(
        `INSERT INTO system_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at;`,
        [key, JSON.stringify(val), now]
      );
    }

    // 6. Facility metrics
    for (const metrics of Object.values(sourceState.facilityMetrics || {})) {
      if (!validFacilityIds.has(metrics.facilityId)) continue;
      await tx.run(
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
    }

    // 7. User Accounts Cache (zero plaintext passwords)
    for (const acc of preparedAccounts) {
      await tx.run(
        `INSERT INTO user_accounts_cache (
          id, staff_code, username, full_name, contact_email, role, status,
          assigned_state_id, assigned_lga_id, assigned_facility_id, facility_name,
          perm_patients, perm_clinical_encounters, perm_laboratory, perm_pharmacy,
          perm_referrals, perm_reports_dashboards, perm_manage_staff,
          offline_verifier_hash, created_at, client_updated_at, sync_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(id) DO UPDATE SET
          username = excluded.username,
          full_name = excluded.full_name,
          contact_email = excluded.contact_email,
          role = excluded.role,
          status = excluded.status,
          assigned_state_id = excluded.assigned_state_id,
          assigned_lga_id = excluded.assigned_lga_id,
          assigned_facility_id = excluded.assigned_facility_id,
          facility_name = excluded.facility_name,
          perm_patients = excluded.perm_patients,
          perm_clinical_encounters = excluded.perm_clinical_encounters,
          perm_laboratory = excluded.perm_laboratory,
          perm_pharmacy = excluded.perm_pharmacy,
          perm_referrals = excluded.perm_referrals,
          perm_reports_dashboards = excluded.perm_reports_dashboards,
          perm_manage_staff = excluded.perm_manage_staff,
          offline_verifier_hash = COALESCE(excluded.offline_verifier_hash, user_accounts_cache.offline_verifier_hash),
          client_updated_at = excluded.client_updated_at;`,
        [
          acc.id,
          acc.staffCode,
          acc.username,
          acc.fullName,
          acc.contactEmail,
          acc.role,
          acc.status,
          acc.assignedStateId,
          acc.assignedLgaId,
          acc.assignedFacilityId,
          acc.facilityName,
          acc.permissions.patients ? 1 : 0,
          acc.permissions.clinicalEncounters ? 1 : 0,
          acc.permissions.laboratory ? 1 : 0,
          acc.permissions.pharmacy ? 1 : 0,
          acc.permissions.referrals ? 1 : 0,
          acc.permissions.reportsDashboards ? 1 : 0,
          acc.permissions.manageStaff ? 1 : 0,
          acc.verifierHash,
          acc.createdAt,
          now,
        ]
      );
    }

    // 8. Patients (Pass 1 without linked_mother_id, Pass 2 links mothers so order never breaks FKs)
    const seenNinHashes = new Set<string>();
    const existingNinRows = await tx.query<{ patient_id: string; nin_blind_hash: string | null }>(
      `SELECT patient_id, nin_blind_hash FROM patient_sensitive_local WHERE nin_blind_hash IS NOT NULL;`
    );
    const existingNinOwner = new Map<string, string>();
    for (const r of existingNinRows) {
      if (r.nin_blind_hash) {
        existingNinOwner.set(String(r.nin_blind_hash), String(r.patient_id));
      }
    }

    for (let idx = 0; idx < preparedPatients.length; idx += 1) {
      const pp = preparedPatients[idx];
      const p = pp.sourcePatient;
      const createdStamp = new Date(Date.parse(now) + idx).toISOString();

      await tx.run(
        `INSERT INTO patients (
          id, legacy_patient_code, short_id, short_id_status, origin_facility_id,
          linked_mother_id, full_name, sex, age_label, dob, phone, ward, address,
          allergies, blood_group, id_verified, created_at, client_updated_at,
          sync_version, origin_device_id, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          legacy_patient_code = COALESCE(excluded.legacy_patient_code, patients.legacy_patient_code),
          short_id = excluded.short_id,
          short_id_status = excluded.short_id_status,
          origin_facility_id = COALESCE(excluded.origin_facility_id, patients.origin_facility_id),
          full_name = excluded.full_name,
          sex = excluded.sex,
          age_label = excluded.age_label,
          dob = excluded.dob,
          phone = excluded.phone,
          ward = excluded.ward,
          address = excluded.address,
          allergies = excluded.allergies,
          blood_group = excluded.blood_group,
          id_verified = excluded.id_verified,
          client_updated_at = excluded.client_updated_at;`,
        [
          pp.canonicalUuid,
          pp.legacyPatientCode,
          pp.shortId,
          pp.shortIdStatus,
          pp.originFacilityId,
          p.name,
          p.sex,
          p.age,
          p.dob || null,
          p.phone || null,
          p.ward || null,
          p.address || null,
          p.allergies || '',
          p.bloodGroup || 'Unknown',
          p.idVerified || null,
          createdStamp,
          now,
          deviceId,
          pp.canonicalUuid,
        ]
      );

      if (pp.cleanNin || pp.pinHash) {
        let safeNinHash = pp.ninHash;
        if (safeNinHash) {
          const ownerInDb = existingNinOwner.get(safeNinHash);
          if (
            seenNinHashes.has(safeNinHash) ||
            (ownerInDb && ownerInDb !== pp.canonicalUuid)
          ) {
            warnings.push(
              `Duplicate NIN hash detected on legacy patient ${p.id}; preserved masked NIN without blind index collision.`
            );
            safeNinHash = null;
          } else {
            seenNinHashes.add(safeNinHash);
            existingNinOwner.set(safeNinHash, pp.canonicalUuid);
          }
        }

        await tx.run(
          `INSERT INTO patient_sensitive_local (
            patient_id, nin_masked, nin_local_encrypted, nin_blind_hash, pin_hash,
            nin_updated_at, nin_updated_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(patient_id) DO UPDATE SET
            nin_masked = COALESCE(excluded.nin_masked, patient_sensitive_local.nin_masked),
            nin_local_encrypted = COALESCE(excluded.nin_local_encrypted, patient_sensitive_local.nin_local_encrypted),
            nin_blind_hash = COALESCE(excluded.nin_blind_hash, patient_sensitive_local.nin_blind_hash),
            pin_hash = COALESCE(excluded.pin_hash, patient_sensitive_local.pin_hash),
            nin_updated_at = COALESCE(excluded.nin_updated_at, patient_sensitive_local.nin_updated_at),
            nin_updated_by = COALESCE(excluded.nin_updated_by, patient_sensitive_local.nin_updated_by),
            updated_at = excluded.updated_at;`,
          [
            pp.canonicalUuid,
            pp.ninMasked,
            pp.cleanNin || null,
            safeNinHash,
            pp.pinHash,
            p.ninUpdatedAt || (pp.cleanNin ? now : null),
            p.ninUpdatedBy || null,
            now,
          ]
        );
      }
    }

    for (const pp of preparedPatients) {
      if (pp.linkedMotherLegacyOrUuid) {
        const motherUuid = patientIdMap.get(pp.linkedMotherLegacyOrUuid);
        if (motherUuid && motherUuid !== pp.canonicalUuid) {
          await tx.run(`UPDATE patients SET linked_mother_id = ? WHERE id = ?;`, [
            motherUuid,
            pp.canonicalUuid,
          ]);
        }
      }
    }

    // 9. Clinical Encounters & Immunizations
    const migratedEncounterIds = new Set<string>();
    for (let idx = 0; idx < sourceState.encounters.length; idx += 1) {
      const enc = sourceState.encounters[idx];
      const mappedPatientId = patientIdMap.get(enc.patientId);
      if (!mappedPatientId) {
        warnings.push(`Encounter ${enc.uid} referenced missing patient ${enc.patientId}; skipped.`);
        continue;
      }
      const encFacId = resolveFacilityId(enc.facilityId, null);
      const occurredAt = new Date(Date.parse(now) + idx).toISOString();
      const workflowStatus = enc.status === 'open' ? 'open' : 'completed';

      await tx.run(
        `INSERT INTO encounters (
          id, legacy_uid, patient_id, facility_id, encounter_type, occurred_at, display_time,
          recorded_by_name, complaint, labs_json, results_json, diagnosis, diagnosis_method,
          rx_json, newborn_rx_json, rx_status_summary, outcome, notes, workflow_status,
          stage, bypass_reason, clinical_details_json, synced, client_updated_at,
          sync_version, origin_device_id, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          patient_id = excluded.patient_id,
          facility_id = excluded.facility_id,
          complaint = excluded.complaint,
          labs_json = excluded.labs_json,
          results_json = excluded.results_json,
          diagnosis = excluded.diagnosis,
          diagnosis_method = excluded.diagnosis_method,
          rx_json = excluded.rx_json,
          newborn_rx_json = excluded.newborn_rx_json,
          rx_status_summary = excluded.rx_status_summary,
          outcome = excluded.outcome,
          notes = excluded.notes,
          workflow_status = excluded.workflow_status,
          stage = excluded.stage,
          bypass_reason = excluded.bypass_reason,
          clinical_details_json = excluded.clinical_details_json,
          synced = excluded.synced,
          client_updated_at = excluded.client_updated_at;`,
        [
          enc.uid,
          enc.uid,
          mappedPatientId,
          encFacId,
          enc.type,
          occurredAt,
          enc.time,
          enc.recordedBy || 'Staff',
          enc.complaint || '',
          JSON.stringify(enc.labs || []),
          JSON.stringify(enc.results || []),
          enc.diagnosis || '',
          enc.diagnosisMethod || 'Confirmed by laboratory',
          JSON.stringify(enc.rx || []),
          JSON.stringify(enc.newbornRx || []),
          enc.rxStatus || '',
          enc.outcome || '',
          enc.notes || '',
          workflowStatus,
          enc.stage ?? 2,
          enc.bypassReason || null,
          JSON.stringify(enc.extra || {}),
          enc.synced ? 1 : 0,
          now,
          deviceId,
          enc.uid,
        ]
      );
      migratedEncounterIds.add(enc.uid);

      if (enc.type === 'Immunization' && enc.extra) {
        const adminDate = occurredAt.slice(0, 10);
        for (const vaccine of ALL_VACCINES) {
          const val = enc.extra[vaccine];
          if (val === 'Received' || val === 'Not received') {
            await tx.run(
              `INSERT INTO encounter_immunizations (
                id, encounter_id, patient_id, facility_id, vaccine_name, age_stage, status, administered_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(encounter_id, vaccine_name) DO UPDATE SET
                status = excluded.status,
                administered_at = excluded.administered_at;`,
              [
                `${enc.uid}::imm::${stableShortHash(vaccine)}`,
                enc.uid,
                mappedPatientId,
                encFacId,
                vaccine,
                findVaccineAgeStage(vaccine),
                val,
                adminDate,
              ]
            );
          }
        }
      }
    }

    // 10. Pending Lab Queue
    for (let idx = 0; idx < sourceState.labQueue.length; idx += 1) {
      const task = sourceState.labQueue[idx];
      const mappedPatientId = patientIdMap.get(task.patientId);
      if (!mappedPatientId) continue;
      const encId =
        task.encounterUid && migratedEncounterIds.has(task.encounterUid)
          ? task.encounterUid
          : null;
      const orderedAt = new Date(Date.parse(now) + idx).toISOString();

      await tx.run(
        `INSERT INTO lab_orders (
          id, legacy_uid, encounter_id, patient_id, patient_name, facility_id,
          tests_summary, status, ordered_at, display_created_at, client_updated_at,
          sync_version, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, 1, ?)
        ON CONFLICT(id) DO UPDATE SET
          patient_id = excluded.patient_id,
          tests_summary = excluded.tests_summary,
          status = 'Pending',
          client_updated_at = excluded.client_updated_at;`,
        [
          task.uid,
          task.uid,
          encId,
          mappedPatientId,
          task.patientName,
          fallbackFacilityId,
          task.tests,
          orderedAt,
          task.createdAt,
          now,
          task.uid,
        ]
      );

      for (let iIdx = 0; iIdx < task.items.length; iIdx += 1) {
        const testName = task.items[iIdx];
        await tx.run(
          `INSERT OR IGNORE INTO lab_order_items (id, lab_order_id, test_name) VALUES (?, ?, ?);`,
          [`${task.uid}::item::${iIdx}`, task.uid, testName]
        );
      }
    }

    // 11. Pending Pharmacy Queue
    for (let idx = 0; idx < sourceState.pharmQueue.length; idx += 1) {
      const task = sourceState.pharmQueue[idx];
      const mappedPatientId = patientIdMap.get(task.patientId);
      if (!mappedPatientId) continue;
      const encId =
        task.encounterUid && migratedEncounterIds.has(task.encounterUid)
          ? task.encounterUid
          : null;
      const orderedAt = new Date(Date.parse(now) + idx).toISOString();

      const meds: MedicationOrder[] =
        task.medicationOrders && task.medicationOrders.length > 0
          ? task.medicationOrders
          : task.items.map((label, mIdx) => ({
              id: `${task.uid}::med::${mIdx}`,
              source: 'catalogue',
              drugName: label,
              recipient: task.patientName.includes('(Newborn)') ? 'newborn' : 'patient',
              displayLabel: label,
            }));

      const targetRecipient = meds.some((m) => m.recipient === 'newborn')
        ? 'newborn'
        : 'patient';

      await tx.run(
        `INSERT INTO pharmacy_orders (
          id, legacy_uid, encounter_id, patient_id, patient_name, facility_id,
          target_recipient, meds_summary, status, ordered_at, display_created_at,
          client_updated_at, sync_version, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, 1, ?)
        ON CONFLICT(id) DO UPDATE SET
          patient_id = excluded.patient_id,
          meds_summary = excluded.meds_summary,
          status = 'Pending',
          client_updated_at = excluded.client_updated_at;`,
        [
          task.uid,
          task.uid,
          encId,
          mappedPatientId,
          task.patientName,
          fallbackFacilityId,
          targetRecipient,
          task.meds,
          orderedAt,
          task.createdAt,
          now,
          task.uid,
        ]
      );

      for (let mIdx = 0; mIdx < meds.length; mIdx += 1) {
        const med = meds[mIdx];
        await tx.run(
          `INSERT OR IGNORE INTO encounter_medication_orders (
            id, pharmacy_order_id, encounter_id, source, recipient, drug_name,
            strength, dose, route, frequency, duration, quantity, instructions, display_label
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            med.id || `${task.uid}::med::${mIdx}`,
            task.uid,
            encId,
            med.source || 'catalogue',
            med.recipient || targetRecipient,
            med.drugName,
            med.strength || null,
            med.dose || null,
            med.route || null,
            med.frequency || null,
            med.duration || null,
            med.quantity || null,
            med.instructions || null,
            med.displayLabel,
          ]
        );
      }
    }

    // 12. Referrals & Clinical Snapshots
    for (let idx = 0; idx < sourceState.referrals.length; idx += 1) {
      const ref = sourceState.referrals[idx];
      const mappedPatientId = patientIdMap.get(ref.patientId);
      if (!mappedPatientId) continue;
      const patientObj = sourceState.patients.find((p) => p.id === ref.patientId);
      const fromFacId = resolveFacilityId(ref.fromFacilityId, ref.from);
      const toFacId = resolveFacilityId(ref.toFacilityId, ref.to);
      const createdAt = new Date(Date.parse(now) + idx).toISOString();

      await tx.run(
        `INSERT INTO referrals (
          id, referral_code, patient_id, patient_name, origin_encounter_id,
          from_facility_id, from_facility_name, to_facility_id, to_facility_name,
          reason, urgency, treatment_given, summary_lines_json, status, display_time,
          feedback, auto_accept_prompted, accepted_at, created_at, client_updated_at,
          sync_version, origin_device_id, idempotency_key
        ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          feedback = excluded.feedback,
          auto_accept_prompted = excluded.auto_accept_prompted,
          accepted_at = COALESCE(excluded.accepted_at, referrals.accepted_at),
          client_updated_at = excluded.client_updated_at;`,
        [
          ref.id,
          ref.id,
          mappedPatientId,
          ref.patientName,
          fromFacId,
          ref.from,
          toFacId,
          ref.to,
          ref.reason,
          ref.urgency,
          ref.treatmentGiven || '',
          JSON.stringify(ref.summaryLines || []),
          ref.status,
          ref.time,
          ref.feedback || '',
          ref.autoAcceptPrompted ? 1 : 0,
          ref.acceptedAt || null,
          createdAt,
          now,
          deviceId,
          ref.id,
        ]
      );

      await tx.run(
        `INSERT OR IGNORE INTO referral_clinical_snapshots (
          referral_id, patient_short_id, patient_name, sex, age_label,
          blood_group, allergies, clinical_summary_json, captured_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          ref.id,
          patientObj?.shortId || mappedPatientId,
          ref.patientName,
          patientObj?.sex || 'Unknown',
          patientObj?.age || 'Unknown',
          patientObj?.bloodGroup || 'Unknown',
          patientObj?.allergies || '',
          JSON.stringify({
            reason: ref.reason,
            urgency: ref.urgency,
            treatmentGiven: ref.treatmentGiven,
            summaryLines: ref.summaryLines,
          }),
          createdAt,
        ]
      );
    }

    // 13. Surveillance Notifications & History
    for (const surv of sourceState.surveillanceNotifications) {
      const mappedPid = surv.patientId ? patientIdMap.get(surv.patientId) || null : null;
      const facId = resolveFacilityId(surv.facilityId, null);
      const facObj = sourceState.facilities.find((f) => f.id === facId);
      const lgaId = validLgaIds.has(surv.lgaId)
        ? surv.lgaId
        : facObj?.lgaId || sourceState.lgas[0]?.id || 'lga-bau-katagum';
      const stateId = validStateIds.has(surv.stateId)
        ? surv.stateId
        : facObj?.stateId || sourceState.states[0]?.id || 'state-bauchi';

      await tx.run(
        `INSERT INTO surveillance_notifications (
          id, disease, onset_date, reported_at, facility_id, lga_id, state_id,
          patient_id, patient_label, age_group, sex, symptoms_json, sample_taken, lab_result,
          case_classification, investigation_status, confirmation_status, is_new_alert,
          reported_by, notes, is_sample_data, client_updated_at, sync_version, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(id) DO UPDATE SET
          case_classification = excluded.case_classification,
          investigation_status = excluded.investigation_status,
          confirmation_status = excluded.confirmation_status,
          lab_result = excluded.lab_result,
          is_new_alert = excluded.is_new_alert,
          notes = excluded.notes,
          client_updated_at = excluded.client_updated_at;`,
        [
          surv.id,
          surv.disease,
          surv.onsetDate,
          surv.reportedAt,
          facId,
          lgaId,
          stateId,
          mappedPid,
          surv.patientLabel,
          surv.ageGroup,
          surv.sex,
          JSON.stringify(surv.symptoms || []),
          surv.sampleTaken || 'No',
          surv.labResult || null,
          surv.caseClassification,
          surv.investigationStatus,
          surv.confirmationStatus,
          surv.isNewAlert ? 1 : 0,
          surv.reportedBy,
          surv.notes || '',
          surv.isSampleData ? 1 : 0,
          now,
          surv.id,
        ]
      );

      for (let hIdx = 0; hIdx < surv.history.length; hIdx += 1) {
        const h = surv.history[hIdx];
        await tx.run(
          `INSERT OR IGNORE INTO surveillance_case_history (
            id, surveillance_id, occurred_at, actor_label, action
          ) VALUES (?, ?, ?, ?, ?);`,
          [`${surv.id}::hist::${hIdx}`, surv.id, h.time, h.actor, h.action]
        );
      }
    }

    // 14. Case Notifications
    for (let idx = 0; idx < sourceState.caseNotifications.length; idx += 1) {
      const cn = sourceState.caseNotifications[idx];
      const mappedPid = patientIdMap.get(cn.patientId);
      if (!mappedPid) continue;
      const facId = resolveFacilityId(cn.facilityId, null);
      const createdAt = new Date(Date.parse(now) + idx).toISOString();

      await tx.run(
        `INSERT INTO case_notifications (
          id, patient_id, patient_name, facility_id, disease, onset_date,
          symptoms_json, sample_taken, notes, display_time, synced, created_at, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          synced = excluded.synced;`,
        [
          cn.uid,
          mappedPid,
          cn.patientName,
          facId,
          cn.disease,
          cn.onsetDate,
          JSON.stringify(cn.symptoms || []),
          cn.sampleTaken,
          cn.notes || '',
          cn.time,
          cn.synced ? 1 : 0,
          createdAt,
          cn.uid,
        ]
      );
    }

    // 15. Notifications
    for (let idx = 0; idx < sourceState.notifications.length; idx += 1) {
      const n = sourceState.notifications[idx];
      const mappedPid = patientIdMap.get(n.patientId) || n.patientId;
      const createdAt = new Date(Date.parse(now) + idx).toISOString();
      await tx.run(
        `INSERT INTO notifications (
          id, facility_id, kind, patient_id, patient_name, encounter_id,
          message, is_read, display_time, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          is_read = excluded.is_read;`,
        [
          n.uid,
          fallbackFacilityId,
          n.kind,
          mappedPid,
          n.patientName,
          n.encounterUid || null,
          n.text,
          n.read ? 1 : 0,
          n.time,
          createdAt,
        ]
      );
    }

    // 16. Share Logs
    for (let idx = 0; idx < sourceState.shareLog.length; idx += 1) {
      const sl = sourceState.shareLog[idx];
      const sharedAt = new Date(Date.parse(now) + idx).toISOString();
      await tx.run(
        `INSERT OR IGNORE INTO share_logs (
          id, patient_name, facility_id, channel, target, reason,
          display_time, shared_at, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          sl.uid,
          sl.patientName,
          fallbackFacilityId,
          sl.channel,
          sl.target,
          sl.reason,
          sl.time,
          sharedAt,
          sl.uid,
        ]
      );
    }

    // 17. Audit Logs (string[] entries preserved deterministically)
    for (let idx = 0; idx < sourceState.auditLog.length; idx += 1) {
      const summary = sourceState.auditLog[idx];
      const auditId = `legacy-audit-${idx}-${stableShortHash(summary)}`;
      const createdAt = new Date(Date.parse(now) - idx * 1000).toISOString();
      await tx.run(
        `INSERT OR IGNORE INTO audit_logs (
          id, actor_name, facility_id, action_type, entity_table, entity_id,
          summary, metadata_json, created_at, origin_device_id, idempotency_key
        ) VALUES (?, 'Legacy State', ?, 'LEGACY_AUDIT_ENTRY', 'system', ?, ?, '{}', ?, ?, ?);`,
        [auditId, fallbackFacilityId, auditId, summary, createdAt, deviceId, auditId]
      );
    }

    // 18. Validate migrated record counts, identity mappings, and foreign-key integrity
    const countQuery = async (sql: string): Promise<number> => {
      const res = await tx.query<{ cnt: number }>(sql);
      return Number(res[0]?.cnt ?? 0);
    };

    const fkRows = await tx.query<Record<string, unknown>>('PRAGMA foreign_key_check;');
    const foreignKeyViolations = fkRows.length;

    const counts: MigrationCountComparison[] = [
      {
        entity: 'states',
        sourceCount: sourceState.states.length,
        migratedCount: await countQuery('SELECT COUNT(*) AS cnt FROM states;'),
        matched: false,
      },
      {
        entity: 'lgas',
        sourceCount: sourceState.lgas.length,
        migratedCount: await countQuery('SELECT COUNT(*) AS cnt FROM lgas;'),
        matched: false,
      },
      {
        entity: 'facilities',
        sourceCount: sourceState.facilities.length,
        migratedCount: await countQuery(
          'SELECT COUNT(*) AS cnt FROM facilities WHERE deleted_at IS NULL;'
        ),
        matched: false,
      },
      {
        entity: 'user_accounts',
        sourceCount: preparedAccounts.length,
        migratedCount: await countQuery(
          'SELECT COUNT(*) AS cnt FROM user_accounts_cache WHERE deleted_at IS NULL;'
        ),
        matched: false,
      },
      {
        entity: 'patients',
        sourceCount: sourceState.patients.length,
        migratedCount: await countQuery(
          'SELECT COUNT(*) AS cnt FROM patients WHERE deleted_at IS NULL;'
        ),
        matched: false,
      },
      {
        entity: 'encounters',
        sourceCount: sourceState.encounters.length,
        migratedCount: await countQuery(
          'SELECT COUNT(*) AS cnt FROM encounters WHERE deleted_at IS NULL;'
        ),
        matched: false,
      },
      {
        entity: 'lab_queue',
        sourceCount: sourceState.labQueue.length,
        migratedCount: await countQuery(
          "SELECT COUNT(*) AS cnt FROM lab_orders WHERE status = 'Pending';"
        ),
        matched: false,
      },
      {
        entity: 'pharmacy_queue',
        sourceCount: sourceState.pharmQueue.length,
        migratedCount: await countQuery(
          "SELECT COUNT(*) AS cnt FROM pharmacy_orders WHERE status = 'Pending';"
        ),
        matched: false,
      },
      {
        entity: 'referrals',
        sourceCount: sourceState.referrals.length,
        migratedCount: await countQuery('SELECT COUNT(*) AS cnt FROM referrals;'),
        matched: false,
      },
      {
        entity: 'surveillance_notifications',
        sourceCount: sourceState.surveillanceNotifications.length,
        migratedCount: await countQuery(
          'SELECT COUNT(*) AS cnt FROM surveillance_notifications;'
        ),
        matched: false,
      },
      {
        entity: 'case_notifications',
        sourceCount: sourceState.caseNotifications.length,
        migratedCount: await countQuery('SELECT COUNT(*) AS cnt FROM case_notifications;'),
        matched: false,
      },
      {
        entity: 'notifications',
        sourceCount: sourceState.notifications.length,
        migratedCount: await countQuery('SELECT COUNT(*) AS cnt FROM notifications;'),
        matched: false,
      },
      {
        entity: 'share_logs',
        sourceCount: sourceState.shareLog.length,
        migratedCount: await countQuery('SELECT COUNT(*) AS cnt FROM share_logs;'),
        matched: false,
      },
      {
        entity: 'audit_logs',
        sourceCount: sourceState.auditLog.length,
        migratedCount: await countQuery('SELECT COUNT(*) AS cnt FROM audit_logs;'),
        matched: false,
      },
    ].map((c) => ({ ...c, matched: c.migratedCount >= c.sourceCount }));

    // Verify every single source patient & encounter is queryable with preserved relationship
    for (const pp of preparedPatients) {
      const pRows = await tx.query<{ id: string }>(
        `SELECT id FROM patients WHERE id = ? LIMIT 1;`,
        [pp.canonicalUuid]
      );
      if (pRows.length === 0) {
        throw new Error(
          `Migration validation failed: patient ${pp.sourcePatient.id} -> ${pp.canonicalUuid} missing.`
        );
      }
    }

    for (const enc of sourceState.encounters) {
      const mappedPid = patientIdMap.get(enc.patientId);
      const eRows = await tx.query<{ patient_id: string }>(
        `SELECT patient_id FROM encounters WHERE id = ? LIMIT 1;`,
        [enc.uid]
      );
      if (eRows.length === 0 || eRows[0].patient_id !== mappedPid) {
        throw new Error(
          `Migration validation failed: encounter ${enc.uid} patient relationship mismatch.`
        );
      }
    }

    const failedCount = counts.find((c) => !c.matched);
    if (failedCount || foreignKeyViolations > 0) {
      throw new Error(
        `Migration integrity verification failed (${
          failedCount ? `${failedCount.entity}: ${failedCount.migratedCount}/${failedCount.sourceCount}` : ''
        } fkViolations=${foreignKeyViolations})`
      );
    }

    const patientIdMappings: Record<string, string> = {};
    for (const pp of preparedPatients) {
      patientIdMappings[pp.sourcePatient.id] = pp.canonicalUuid;
    }

    const finalReport: MigrationVerificationReport = {
      status: 'completed',
      sourceType: options.sourceType,
      backupCreated: options.backupCreated,
      migratedAt: now,
      foreignKeyViolations,
      patientIdMappings,
      counts,
      warnings,
    };

    await tx.run(
      `INSERT INTO migration_meta (key, value, updated_at)
       VALUES (?, 'completed', ?)
       ON CONFLICT(key) DO UPDATE SET value = 'completed', updated_at = excluded.updated_at;`,
      [MIGRATION_STATUS_META_KEY, now]
    );
    await tx.run(
      `INSERT INTO migration_meta (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`,
      [MIGRATION_REPORT_META_KEY, JSON.stringify(finalReport), now]
    );

    return finalReport;
  });

  return report;
}

const DEMO_PURGE_META_KEY = 'demo_data_purged_v1';

async function purgeLegacyDemoSeedData(): Promise<void> {
  const now = new Date().toISOString();
  await sqliteClient.withTransaction(async (tx) => {
    const done = await tx.query<{ value: string }>(
      `SELECT value FROM migration_meta WHERE key = ? LIMIT 1;`,
      [DEMO_PURGE_META_KEY]
    );
    if (done.length > 0 && done[0].value === 'completed') {
      return;
    }

    // 1. Delete demo queue orders, referrals, surveillance notifications, encounters, and patients
    await tx.run(
      `DELETE FROM encounter_medication_orders WHERE pharmacy_order_id IN ('ph-seed-1') OR encounter_id IN ('enc-seed-1', 'enc-seed-2', 'enc-seed-3');`
    );
    await tx.run(`DELETE FROM pharmacy_orders WHERE id IN ('ph-seed-1');`);
    await tx.run(
      `DELETE FROM lab_order_items WHERE lab_order_id IN ('lab-seed-1', 'lab-seed-2');`
    );
    await tx.run(`DELETE FROM lab_orders WHERE id IN ('lab-seed-1', 'lab-seed-2');`);
    await tx.run(
      `DELETE FROM referral_clinical_snapshots WHERE referral_id IN ('REF-1001', 'REF-1002');`
    );
    await tx.run(`DELETE FROM referrals WHERE id IN ('REF-1001', 'REF-1002');`);
    await tx.run(
      `DELETE FROM surveillance_case_history
       WHERE surveillance_id IN (
         SELECT id FROM surveillance_notifications
         WHERE is_sample_data = 1 OR id LIKE 'NCDC-IDSR-2026-00%'
       );`
    );
    await tx.run(
      `DELETE FROM surveillance_notifications WHERE is_sample_data = 1 OR id LIKE 'NCDC-IDSR-2026-00%';`
    );
    await tx.run(
      `DELETE FROM encounter_immunizations WHERE encounter_id IN ('enc-seed-1', 'enc-seed-2', 'enc-seed-3');`
    );
    await tx.run(
      `DELETE FROM encounter_amendments WHERE encounter_id IN ('enc-seed-1', 'enc-seed-2', 'enc-seed-3');`
    );
    await tx.run(
      `DELETE FROM encounters WHERE id IN ('enc-seed-1', 'enc-seed-2', 'enc-seed-3');`
    );
    await tx.run(
      `DELETE FROM patient_sensitive_local
       WHERE patient_id IN (
         SELECT id FROM patients
         WHERE id IN (
           '11111111-1111-4111-8111-000000002431',
           '11111111-1111-4111-8111-000000002377',
           '11111111-1111-4111-8111-000000002402'
         ) OR legacy_patient_code IN ('MAK-002431', 'MAK-002377', 'MAK-002402')
       );`
    );
    await tx.run(
      `DELETE FROM patient_verification_events
       WHERE patient_id IN (
         SELECT id FROM patients
         WHERE id IN (
           '11111111-1111-4111-8111-000000002431',
           '11111111-1111-4111-8111-000000002377',
           '11111111-1111-4111-8111-000000002402'
         ) OR legacy_patient_code IN ('MAK-002431', 'MAK-002377', 'MAK-002402')
       );`
    );
    await tx.run(
      `DELETE FROM patient_id_reconciliations
       WHERE patient_id IN (
         SELECT id FROM patients
         WHERE id IN (
           '11111111-1111-4111-8111-000000002431',
           '11111111-1111-4111-8111-000000002377',
           '11111111-1111-4111-8111-000000002402'
         ) OR legacy_patient_code IN ('MAK-002431', 'MAK-002377', 'MAK-002402')
       );`
    );
    await tx.run(
      `DELETE FROM patients
       WHERE id IN (
         '11111111-1111-4111-8111-000000002431',
         '11111111-1111-4111-8111-000000002377',
         '11111111-1111-4111-8111-000000002402'
       ) OR legacy_patient_code IN ('MAK-002431', 'MAK-002377', 'MAK-002402');`
    );

    // 2. Delete sample facility metrics and unlinked demo staff/admin accounts (never touch Supabase-linked accounts)
    await tx.run(`DELETE FROM facility_health_metrics WHERE is_sample_data = 1;`);
    await tx.run(
      `DELETE FROM user_accounts_cache
       WHERE auth_user_id IS NULL
         AND (
           id IN (
             'SUP-0001', 'LGA-0001', 'STA-0001', 'FMO-0001', 'NCD-0001', 'FAD-0001',
             'OC-0001', 'AST-0002', 'NRS-0142', 'LAB-0031', 'PHM-0017'
           )
           OR id LIKE 'OC-1%'
         );`
    );

    // 3. Reset device binding if it was bound to a removed demo facility
    await tx.run(
      `UPDATE device_config
       SET configured = 0, facility_id = NULL, code = NULL, name = '',
           lga_id = NULL, lga_name = '', state_id = NULL, state_name = '',
           ward = '', address = NULL, updated_at = ?
       WHERE facility_id = 'fac-bau-kat-001'
          OR facility_id IN (SELECT id FROM facilities WHERE is_sample = 1);`,
      [now]
    );

    // 4. Delete unreferenced sample facilities (including legacy Chinade PHC seed)
    await tx.run(
      `DELETE FROM facilities
       WHERE (is_sample = 1 OR id = 'fac-bau-kat-001')
         AND NOT EXISTS (SELECT 1 FROM patients p WHERE p.origin_facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM encounters e WHERE e.facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM user_accounts_cache u WHERE u.assigned_facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.from_facility_id = facilities.id OR r.to_facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM surveillance_notifications s WHERE s.facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM case_notifications c WHERE c.facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM lab_orders l WHERE l.facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM pharmacy_orders ph WHERE ph.facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM share_logs sh WHERE sh.facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.facility_id = facilities.id)
         AND NOT EXISTS (SELECT 1 FROM device_config d WHERE d.facility_id = facilities.id);`
    );

    // 5. Reset legacy hardcoded demo sync counters if untouched
    const lastLabelRows = await tx.query<{ value_json: string }>(
      `SELECT value_json FROM system_settings WHERE key = 'lastSyncedLabel' LIMIT 1;`
    );
    if (lastLabelRows.length > 0 && lastLabelRows[0].value_json === '"Today, 8:40 AM"') {
      await tx.run(
        `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('pendingCount', '0', ?)
         ON CONFLICT(key) DO UPDATE SET value_json = '0', updated_at = excluded.updated_at;`,
        [now]
      );
      await tx.run(
        `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('syncedCount', '0', ?)
         ON CONFLICT(key) DO UPDATE SET value_json = '0', updated_at = excluded.updated_at;`,
        [now]
      );
      await tx.run(
        `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('lastSyncedLabel', '"Not synced yet"', ?)
         ON CONFLICT(key) DO UPDATE SET value_json = '"Not synced yet"', updated_at = excluded.updated_at;`,
        [now]
      );
    }

    await tx.run(
      `INSERT INTO migration_meta (key, value, updated_at)
       VALUES (?, 'completed', ?)
       ON CONFLICT(key) DO UPDATE SET value = 'completed', updated_at = excluded.updated_at;`,
      [DEMO_PURGE_META_KEY, now]
    );
  });
}

/**
 * Bootstraps SQLite on app startup, backs up any legacy `makset_phc_state_v2` storage,
 * migrates all legacy records or initial seed data into SQLite idempotently, and verifies integrity.
 */
export async function bootstrapSqliteMigration(
  bridge: MigrationStorageBridge = defaultStorageBridge
): Promise<MigrationVerificationReport> {
  await sqliteClient.initialize();
  const { rawToMigrate, sourceType, backupCreated } =
    await backupLegacyStorageIfNeeded(bridge);

  const liveOffline = typeof navigator !== 'undefined' ? !navigator.onLine : false;
  let sourceState: CareSyncState;

  if (rawToMigrate) {
    const parsed = JSON.parse(rawToMigrate) as Partial<CareSyncState>;
    const hydrated = hydrateCareSyncState(parsed, liveOffline);
    sourceState = hydrated.state;
  } else {
    sourceState = { ...createInitialState(), offline: liveOffline };
  }

  const report = await migrateCareSyncStateIntoExecutor(
    (fn) => sqliteClient.withTransaction(fn),
    sourceState,
    {
      sourceType,
      backupCreated,
    }
  );

  await purgeLegacyDemoSeedData().catch((err) => {
    console.warn('[MaKSET SQLite] Demo seed purge warning:', err);
  });

  return report;
}
