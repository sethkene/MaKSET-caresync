import {
  createInitialState,
  UNCONFIGURED_FACILITY_CONFIG,
} from '../data/initialData';
import { NIGERIA_LGAS, NIGERIA_STATES } from '../data/nigeriaGeoData';
import {
  LEGACY_STATE_BACKUP_KEY,
  LEGACY_STATE_STORAGE_KEY,
  migrateCareSyncStateIntoExecutor,
} from '../db/legacyMigration';
import { sqliteClient } from '../db/sqliteClient';
import type {
  CareSyncState,
  FacilityConfig,
  FacilityHealthMetrics,
  NotificationItem,
  Referral,
} from '../types/caresync';
import { removeNativeStorage } from '../utils/mobile';
import {
  adminGeoRepository,
  readWebDeviceBindingMirror,
} from './adminGeoRepository';
import { auditRepository } from './auditRepository';
import { authCacheRepository } from './authCacheRepository';
import { encounterRepository } from './encounterRepository';
import { patientRepository } from './patientRepository';
import { createNotificationTx, queueRepository } from './queueRepository';
import { referralRepository } from './referralRepository';
import { surveillanceRepository } from './surveillanceRepository';

export interface SqliteHydrationResult {
  state: CareSyncState;
  invalidStoredFacilityNotice: string | null;
}

export async function loadCareSyncStateFromSqlite(
  liveOffline: boolean,
  sessionOverlay?: Partial<
    Pick<
      CareSyncState,
      | 'position'
      | 'effectiveRole'
      | 'activePermissions'
      | 'staffName'
      | 'staffId'
      | 'staffAvatarUrl'
      | 'activeAdminAccountId'
      | 'viewingFacilityId'
      | 'adminViewContext'
      | 'activeFacility'
      | 'assistantGranted'
    >
  >
): Promise<SqliteHydrationResult> {
  const base = createInitialState();

  let [
    states,
    lgas,
    facilities,
    metricsList,
    storedConfig,
    muteSound,
    ninGateEnabled,
    pendingCount,
    syncedCount,
    lastSyncedLabel,
    verifiedPatients,
    emergencyOverrides,
    adminAccounts,
    staffList,
    patients,
    encounters,
    labQueue,
    pharmQueue,
    referrals,
    notifications,
    surveillanceNotifications,
    caseNotifications,
    shareLog,
    auditRecords,
  ] = await Promise.all([
    adminGeoRepository.listStates(),
    adminGeoRepository.listLgas(),
    adminGeoRepository.listFacilities(),
    adminGeoRepository.getFacilityMetrics(),
    adminGeoRepository.getDeviceConfig(),
    adminGeoRepository.getSetting<boolean>('muteSound'),
    adminGeoRepository.getSetting<boolean>('ninGateEnabled'),
    adminGeoRepository.getSetting<number>('pendingCount'),
    adminGeoRepository.getSetting<number>('syncedCount'),
    adminGeoRepository.getSetting<string>('lastSyncedLabel'),
    adminGeoRepository.getSetting<Record<string, boolean>>('verifiedPatients'),
    adminGeoRepository.getSetting<Record<string, string>>('emergencyOverrides'),
    authCacheRepository.listAdminAccounts(),
    authCacheRepository.listFacilityStaff(),
    patientRepository.listAll(),
    encounterRepository.listAll(),
    queueRepository.listPendingLabOrders(),
    queueRepository.listPendingPharmacyOrders(),
    referralRepository.listAll(),
    queueRepository.listNotifications(),
    surveillanceRepository.listSurveillanceNotifications(),
    surveillanceRepository.listCaseNotifications(),
    auditRepository.listShareLogs(100),
    auditRepository.listRecent(150),
  ]);

  if (states.length < NIGERIA_STATES.length || lgas.length < NIGERIA_LGAS.length) {
    try {
      await adminGeoRepository.seedGeographyIfEmpty(NIGERIA_STATES, NIGERIA_LGAS, []);
      [states, lgas] = await Promise.all([
        adminGeoRepository.listStates(),
        adminGeoRepository.listLgas(),
      ]);
    } catch {
      // Fall back gracefully if local database cannot accept writes
    }
  }

  if (!storedConfig || !storedConfig.configured) {
    const webMirror = readWebDeviceBindingMirror();
    if (webMirror?.facilityConfig?.configured) {
      try {
        await adminGeoRepository.seedGeographyIfEmpty(
          webMirror.state ? [webMirror.state] : [],
          webMirror.lga ? [webMirror.lga] : [],
          webMirror.facility ? [webMirror.facility] : []
        );
        await adminGeoRepository.saveDeviceConfig(webMirror.facilityConfig, undefined, {
          facility: webMirror.facility,
          state: webMirror.state,
          lga: webMirror.lga,
        });
        storedConfig = webMirror.facilityConfig;
        if (
          webMirror.facility &&
          !facilities.some((f) => f.id === webMirror.facility!.id)
        ) {
          facilities = [webMirror.facility, ...facilities];
        }
      } catch {
        // Fallback safely using the mirror in memory
        storedConfig = webMirror.facilityConfig;
        if (
          webMirror.facility &&
          !facilities.some((f) => f.id === webMirror.facility!.id)
        ) {
          facilities = [webMirror.facility, ...facilities];
        }
      }
    }
  }

  const facilityMetrics: Record<string, FacilityHealthMetrics> = {};
  for (const m of metricsList) {
    facilityMetrics[m.facilityId] = m;
  }

  let facilityConfig: FacilityConfig = { ...UNCONFIGURED_FACILITY_CONFIG };
  let invalidStoredFacilityNotice: string | null = null;

  if (
    storedConfig &&
    storedConfig.configured &&
    storedConfig.name &&
    storedConfig.name !== 'Primary Health Centre (Unconfigured)'
  ) {
    const cleanName = storedConfig.name.trim().toLowerCase();
    const matchedFac = facilities.find(
      (f) =>
        (storedConfig!.facilityId && f.id === storedConfig!.facilityId) ||
        f.name.trim().toLowerCase() === cleanName
    );
    if (matchedFac && matchedFac.status === 'Active') {
      facilityConfig = {
        configured: true,
        facilityId: matchedFac.id,
        code: matchedFac.code,
        name: matchedFac.name,
        type: matchedFac.type,
        lgaId: matchedFac.lgaId,
        lga: matchedFac.lga,
        stateId: matchedFac.stateId,
        stateName: matchedFac.stateName,
        ward: matchedFac.ward,
        address: matchedFac.address,
      };
    } else {
      invalidStoredFacilityNotice =
        'Your previously stored facility assignment is no longer active or valid in the facility registry. Please verify your staff record to configure this device.';
    }
  }

  const resolvedActiveFacility =
    sessionOverlay?.activeFacility !== undefined
      ? sessionOverlay.activeFacility
      : facilityConfig.configured
        ? facilityConfig.name
        : '';

  const resolvedStaffList = staffList.length > 0 ? staffList : base.staffList;
  const resolvedAdminAccounts = adminAccounts.length > 0 ? adminAccounts : base.adminAccounts;
  const resolvedStaffId = sessionOverlay?.staffId ?? base.staffId;
  const resolvedAdminId = sessionOverlay?.activeAdminAccountId ?? null;
  const matchedAccountAvatar =
    sessionOverlay?.staffAvatarUrl ??
    resolvedStaffList.find((s) => s.id === resolvedStaffId)?.avatarUrl ??
    resolvedAdminAccounts.find(
      (a) => a.id === resolvedAdminId || a.id === resolvedStaffId
    )?.avatarUrl;

  return {
    invalidStoredFacilityNotice,
    state: {
      ...base,
      offline: liveOffline,
      pendingCount: pendingCount ?? base.pendingCount,
      syncedCount: syncedCount ?? base.syncedCount,
      lastSyncedLabel: lastSyncedLabel ?? base.lastSyncedLabel,
      muteSound: muteSound ?? base.muteSound,
      ninGateEnabled: ninGateEnabled ?? base.ninGateEnabled,
      facilityConfig,
      states: states.length > 0 ? states : base.states,
      lgas: lgas.length > 0 ? lgas : base.lgas,
      facilities: facilities.length > 0 ? facilities : base.facilities,
      facilityMetrics:
        Object.keys(facilityMetrics).length > 0 ? facilityMetrics : base.facilityMetrics,
      surveillanceNotifications,
      adminAccounts: resolvedAdminAccounts,
      staffList: resolvedStaffList,
      activeAdminAccountId: resolvedAdminId,
      viewingFacilityId: sessionOverlay?.viewingFacilityId ?? null,
      adminViewContext: sessionOverlay?.adminViewContext ?? null,
      position: sessionOverlay?.position ?? base.position,
      effectiveRole: sessionOverlay?.effectiveRole ?? base.effectiveRole,
      activePermissions: sessionOverlay?.activePermissions ?? base.activePermissions,
      staffName: sessionOverlay?.staffName ?? base.staffName,
      staffId: resolvedStaffId,
      staffAvatarUrl: matchedAccountAvatar,
      activeFacility: resolvedActiveFacility,
      assistantGranted: sessionOverlay?.assistantGranted ?? base.assistantGranted,
      patients,
      encounters,
      labQueue,
      pharmQueue,
      referrals,
      notifications,
      shareLog,
      auditLog: auditRecords.map((a) => a.summary),
      caseNotifications,
      verifiedPatients: verifiedPatients ?? {},
      emergencyOverrides: emergencyOverrides ?? {},
    },
  };
}

export async function persistLocalSyncCompletionToSqlite(input: {
  nextSyncedCount: number;
  lastSyncedLabel: string;
  updatedReferrals: Referral[];
  newNotifications: NotificationItem[];
}): Promise<void> {
  const now = new Date().toISOString();
  await sqliteClient.withTransaction(async (tx) => {
    await tx.run(`UPDATE encounters SET synced = 1 WHERE synced = 0 AND deleted_at IS NULL;`);
    await tx.run(`UPDATE case_notifications SET synced = 1 WHERE synced = 0;`);

    for (const r of input.updatedReferrals) {
      await tx.run(
        `UPDATE referrals
           SET status = ?,
               accepted_at = COALESCE(?, accepted_at),
               client_updated_at = ?
         WHERE id = ?;`,
        [r.status, r.acceptedAt || null, now, r.id]
      );
    }

    for (const n of input.newNotifications) {
      await createNotificationTx(tx, {
        kind: n.kind,
        patientId: n.patientId,
        patientName: n.patientName,
        encounterId: n.encounterUid,
        message: n.text,
        displayTime: n.time,
      });
    }

    const metaUpdates: [string, unknown][] = [
      ['pendingCount', 0],
      ['syncedCount', input.nextSyncedCount],
      ['lastSyncedLabel', input.lastSyncedLabel],
    ];
    for (const [k, v] of metaUpdates) {
      await tx.run(
        `INSERT INTO system_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at;`,
        [k, JSON.stringify(v), now]
      );
    }
  });
}

export async function resetSqliteDemoDatabase(
  liveOffline: boolean
): Promise<CareSyncState> {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(LEGACY_STATE_STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_STATE_BACKUP_KEY);
    }
  } catch {
    // Ignore localStorage cleanup errors
  }
  await removeNativeStorage(LEGACY_STATE_STORAGE_KEY);
  await removeNativeStorage(LEGACY_STATE_BACKUP_KEY);

  await sqliteClient.withTransaction(async (tx) => {
    const tablesToClear = [
      'local_sync_outbox',
      'sync_state',
      'migration_meta',
      'audit_logs',
      'share_logs',
      'notifications',
      'facility_health_metrics',
      'case_notifications',
      'surveillance_case_history',
      'surveillance_notifications',
      'referral_clinical_snapshots',
      'referrals',
      'encounter_medication_orders',
      'pharmacy_orders',
      'lab_order_items',
      'lab_orders',
      'encounter_amendments',
      'encounter_immunizations',
      'encounters',
      'patient_verification_events',
      'patient_id_reconciliations',
      'patient_sensitive_local',
      'patients',
      'user_accounts_cache',
      'device_config',
      'system_settings',
      'facilities',
      'lgas',
      'states',
    ];
    for (const tbl of tablesToClear) {
      await tx.run(`DELETE FROM ${tbl};`);
    }
  });

  const fresh = { ...createInitialState(), offline: liveOffline };
  await migrateCareSyncStateIntoExecutor(
    (fn) => sqliteClient.withTransaction(fn),
    fresh,
    {
      sourceType: 'initial_seed',
      backupCreated: false,
      force: true,
    }
  );
  const hydrated = await loadCareSyncStateFromSqlite(liveOffline);
  return hydrated.state;
}
