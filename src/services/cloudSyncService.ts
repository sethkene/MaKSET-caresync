import { platformKeyProvider } from '../db/platformKeyProvider';
import { sqliteClient } from '../db/sqliteClient';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  adminGeoRepository,
  outboxRepository,
  patientRepository,
  type OutboxEntry,
} from '../repositories';
import { getInviteRedirectUrl } from '../utils/mobile';
import { generatePatientUuid, isValidNin, normalizeNin } from '../utils/patientIdentity';
import { authCacheRepository, type InvitationStatus } from '../repositories/authCacheRepository';
import {
  getFreshSupabaseAccessToken,
  syncStaffAccountProvisioning,
} from './supabaseAuthService';
import type {
  AccessPermissions,
  AdminRole,
  ClinicalRole,
  Facility,
  FacilityHealthMetrics,
  LgaRecord,
  Referral,
  StaffStatus,
  StateRecord,
} from '../types/caresync';

export interface NinConflictMatch {
  id: string;
  shortId: string;
  shortIdStatus: string;
  fullName: string;
  sex: string;
  ageLabel: string;
  originFacilityId: string | null;
  originFacilityName: string;
  ninMasked: string | null;
}

export interface PendingNinConflict {
  outboxId: number;
  localPatientId: string;
  localPatientName: string;
  localShortId: string;
  reason: string;
  remoteMatch: NinConflictMatch | null;
}

export interface CloudSyncResult {
  ok: boolean;
  executed: boolean;
  reason?:
    | 'offline'
    | 'unconfigured'
    | 'unauthenticated'
    | 'no_cloud_profile';
  pushedCount: number;
  pulledCount: number;
  conflictCount: number;
  ninConflicts: PendingNinConflict[];
  reconciledPatientIds: Array<{
    patientId: string;
    previousShortId: string;
    confirmedShortId: string;
  }>;
  incomingReferrals: Array<{
    id: string;
    patientId: string;
    patientName: string;
    fromFacilityName: string;
    urgency: string;
  }>;
  pendingOutboxCount: number;
  lastSyncAt: string;
  error?: string;
}

interface CloudUserProfile {
  id: string;
  role: string;
  status: string;
  assigned_state_id: string | null;
  assigned_lga_id: string | null;
  assigned_facility_id: string | null;
  full_name: string;
  perm_patients: boolean;
  perm_clinical_encounters: boolean;
  perm_laboratory: boolean;
  perm_pharmacy: boolean;
  perm_referrals: boolean;
  perm_reports_dashboards: boolean;
  perm_manage_staff: boolean;
}

interface SyncRunOptions {
  isOffline?: boolean;
  pushOnly?: boolean;
}

const REFERRAL_STATUS_RANK: Record<Referral['status'], number> = {
  Queued: 1,
  Delivered: 2,
  Accepted: 3,
  Completed: 4,
};

const PERMANENT_SQLSTATE_CODES = new Set([
  '42501', // insufficient privilege / RLS violation / immutability trigger
  '23505', // unique violation
  '23503', // foreign key violation
  '23514', // check violation
  '23502', // not-null violation
  '22P02', // invalid text representation
  '22023', // invalid parameter value
  '22000', // data exception (e.g. monotonic referral guard)
  'P0002', // no data found
]);

let inFlightSyncPromise: Promise<CloudSyncResult> | null = null;
let queuedSyncOptions: SyncRunOptions | null = null;

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  if (raw !== undefined && raw !== null) {
    return raw as T;
  }
  return fallback;
}

function classifyError(err: unknown): {
  permanent: boolean;
  message: string;
} {
  const errObj =
    err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const code = errObj.code ? String(errObj.code) : '';
  const status = typeof errObj.status === 'number' ? errObj.status : 0;
  const rawMessage =
    err instanceof Error
      ? err.message
      : errObj.message
        ? String(errObj.message)
        : 'Cloud synchronization error';

  const normalized = rawMessage.toLowerCase();
  const isNetwork =
    normalized.includes('failed to fetch') ||
    normalized.includes('networkerror') ||
    normalized.includes('network request failed') ||
    normalized.includes('load failed') ||
    normalized.includes('timeout') ||
    normalized.includes('aborted') ||
    status >= 500 ||
    status === 429 ||
    status === 0 && !code;

  if (PERMANENT_SQLSTATE_CODES.has(code)) {
    return {
      permanent: true,
      message: `${code}: ${rawMessage}`.slice(0, 320),
    };
  }

  if (!isNetwork && (status >= 400 && status < 500)) {
    return {
      permanent: true,
      message: `HTTP ${status}: ${rawMessage}`.slice(0, 320),
    };
  }

  return {
    permanent: false,
    message: (code ? `${code}: ${rawMessage}` : rawMessage).slice(0, 320),
  };
}

function getCursorKey(profile: CloudUserProfile): string {
  const scopeId = profile.assigned_facility_id || profile.id;
  return `cloud_sync_v2:${scopeId}:${profile.role}`;
}

export async function getOutboxSummaryCounts(): Promise<{
  pending: number;
  conflict: number;
  failed: number;
}> {
  try {
    return await outboxRepository.getCounts();
  } catch {
    return { pending: 0, conflict: 0, failed: 0 };
  }
}

const MONTH_ABBRS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function buildRecentMonthBuckets(count = 4): {
  key: string;
  label: string;
  opd: number;
  anc: number;
  imm: number;
}[] {
  const now = new Date();
  const buckets: {
    key: string;
    label: string;
    opd: number;
    anc: number;
    imm: number;
  }[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    buckets.push({
      key: `${yyyy}-${mm}`,
      label: MONTH_ABBRS[d.getMonth()] || 'Now',
      opd: 0,
      anc: 0,
      imm: 0,
    });
  }
  return buckets;
}

export async function computeFacilityMetricsFromSqlite(
  facilityId: string
): Promise<FacilityHealthMetrics | null> {
  if (!facilityId) return null;

  const facRows = await sqliteClient.query<Record<string, unknown>>(
    `SELECT id, status, is_sample FROM facilities WHERE id = ? AND deleted_at IS NULL LIMIT 1;`,
    [facilityId]
  );
  if (facRows.length === 0) return null;
  const fac = facRows[0];

  const [
    patientCountRows,
    encounterRows,
    labOrderCountRows,
    labItemCountRows,
    pharmCompletedRows,
    refOutRows,
    refInRows,
  ] = await Promise.all([
    sqliteClient.query<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM patients WHERE deleted_at IS NULL AND origin_facility_id = ?;`,
      [facilityId]
    ),
    sqliteClient.query<Record<string, unknown>>(
      `SELECT encounter_type, occurred_at, labs_json, rx_status_summary
       FROM encounters
       WHERE deleted_at IS NULL AND facility_id = ?;`,
      [facilityId]
    ),
    sqliteClient.query<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM lab_orders WHERE facility_id = ?;`,
      [facilityId]
    ),
    sqliteClient.query<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt
       FROM lab_order_items loi
       JOIN lab_orders lo ON lo.id = loi.lab_order_id
       WHERE lo.facility_id = ?;`,
      [facilityId]
    ),
    sqliteClient.query<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM pharmacy_orders WHERE facility_id = ? AND status = 'Completed';`,
      [facilityId]
    ),
    sqliteClient.query<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM referrals WHERE from_facility_id = ?;`,
      [facilityId]
    ),
    sqliteClient.query<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM referrals WHERE to_facility_id = ?;`,
      [facilityId]
    ),
  ]);

  let opdVisits = 0;
  let ancVisits = 0;
  let immunizations = 0;
  let maternalHealthVisits = 0;
  let childHealthVisits = 0;
  let deliveries = 0;
  let encounterLabsSum = 0;
  let encounterDispensedCount = 0;

  const buckets = buildRecentMonthBuckets(4);
  const bucketByKey = new Map(buckets.map((b) => [b.key, b]));
  const currentBucket = buckets[buckets.length - 1];

  for (const row of encounterRows) {
    const encType = String(row.encounter_type || '');
    if (encType === 'OPD') opdVisits += 1;
    if (encType === 'ANC') ancVisits += 1;
    if (encType === 'Immunization') immunizations += 1;
    if (encType === 'ANC' || encType === 'Labour/Delivery' || encType === 'PNC') {
      maternalHealthVisits += 1;
    }
    if (encType === 'Immunization' || encType === 'Growth and Nutrition') {
      childHealthVisits += 1;
    }
    if (encType === 'Labour/Delivery') {
      deliveries += 1;
    }

    const labs = parseJsonSafe<string[]>(row.labs_json, []);
    encounterLabsSum += Array.isArray(labs) ? labs.length : 0;

    if (String(row.rx_status_summary || '').toLowerCase().includes('dispensed')) {
      encounterDispensedCount += 1;
    }

    const occurredRaw = String(row.occurred_at || '');
    const parsedDate = occurredRaw ? new Date(occurredRaw) : null;
    const targetBucket =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? bucketByKey.get(
            `${parsedDate.getFullYear()}-${String(parsedDate.getMonth() + 1).padStart(2, '0')}`
          ) || currentBucket
        : currentBucket;

    if (targetBucket) {
      if (encType === 'OPD') targetBucket.opd += 1;
      else if (encType === 'ANC') targetBucket.anc += 1;
      else if (encType === 'Immunization') targetBucket.imm += 1;
    }
  }

  const patientsRegistered = Number(patientCountRows[0]?.cnt ?? 0);
  const clinicalEncounters = encounterRows.length;
  const labTests = Math.max(
    encounterLabsSum,
    Number(labItemCountRows[0]?.cnt ?? 0),
    Number(labOrderCountRows[0]?.cnt ?? 0)
  );
  const pharmacyDispensed = Math.max(
    encounterDispensedCount,
    Number(pharmCompletedRows[0]?.cnt ?? 0)
  );
  const referralsOut = Number(refOutRows[0]?.cnt ?? 0);
  const referralsIn = Number(refInRows[0]?.cnt ?? 0);

  const computed: FacilityHealthMetrics = {
    facilityId,
    isSampleData: false,
    periodLabel: 'Live facility records',
    patientsRegistered,
    clinicalEncounters,
    opdVisits,
    ancVisits,
    immunizations,
    maternalHealthVisits,
    childHealthVisits,
    deliveries,
    referralsOut,
    referralsIn,
    labTests,
    pharmacyDispensed,
    reportingPerformancePct: String(fac.status || 'Active') === 'Active' ? 100 : 0,
    monthlyTrend: buckets.map(({ label, opd, anc, imm }) => ({ label, opd, anc, imm })),
  };

  await adminGeoRepository.upsertFacilityMetrics(computed);
  return computed;
}

export async function pushFacilityHealthMetricsToCloud(
  metrics: FacilityHealthMetrics
): Promise<boolean> {
  if (!supabase || metrics.isSampleData) return false;
  const { error } = await supabase.from('facility_health_metrics').upsert(
    {
      facility_id: metrics.facilityId,
      is_sample_data: false,
      period_label: metrics.periodLabel,
      patients_registered: metrics.patientsRegistered,
      clinical_encounters: metrics.clinicalEncounters,
      opd_visits: metrics.opdVisits,
      anc_visits: metrics.ancVisits,
      immunizations: metrics.immunizations,
      maternal_health_visits: metrics.maternalHealthVisits,
      child_health_visits: metrics.childHealthVisits,
      deliveries: metrics.deliveries,
      referrals_out: metrics.referralsOut,
      referrals_in: metrics.referralsIn,
      lab_tests: metrics.labTests,
      pharmacy_dispensed: metrics.pharmacyDispensed,
      reporting_performance_pct: metrics.reportingPerformancePct,
      monthly_trend_json: metrics.monthlyTrend || [],
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'facility_id' }
  );
  if (error) throw error;
  return true;
}

export async function pushFacilityMutationNow(
  facilityId: string,
  action: 'update' | 'delete'
): Promise<{ synced: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { synced: false };
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user?.id) return { synced: false };

    const facRows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM facilities WHERE id = ? LIMIT 1;`,
      [facilityId]
    );
    if (facRows.length === 0) return { synced: false };
    const fac = facRows[0];

    if (action === 'delete' || fac.deleted_at) {
      const deletedAt = fac.deleted_at
        ? String(fac.deleted_at)
        : new Date().toISOString();
      const { error: delErr } = await supabase
        .from('facilities')
        .update({
          deleted_at: deletedAt,
          client_updated_at: String(fac.client_updated_at || deletedAt),
        })
        .eq('id', facilityId);
      if (delErr) {
        return { synced: false, error: delErr.message };
      }
      await outboxRepository.removeForEntity('facilities', facilityId);
      return { synced: true };
    }

    await ensureGeoParentsOnSupabase(String(fac.state_id), String(fac.lga_id));

    const { error: updErr } = await supabase
      .from('facilities')
      .update({
        code: String(fac.code),
        name: String(fac.name),
        type: String(fac.type),
        custom_type_label: fac.custom_type_label
          ? String(fac.custom_type_label)
          : null,
        state_id: String(fac.state_id),
        state_name: String(fac.state_name),
        lga_id: String(fac.lga_id),
        lga_name: String(fac.lga_name),
        ward: String(fac.ward),
        address: String(fac.address),
        status: String(fac.status || 'Active'),
        admin_name: fac.admin_name ? String(fac.admin_name) : null,
        admin_email: fac.admin_email ? String(fac.admin_email) : null,
        client_updated_at: String(fac.client_updated_at || new Date().toISOString()),
      })
      .eq('id', facilityId);

    if (updErr) {
      return { synced: false, error: updErr.message };
    }

    await supabase
      .from('user_accounts')
      .update({ facility_name: String(fac.name) })
      .eq('assigned_facility_id', facilityId)
      .is('deleted_at', null);

    await supabase
      .from('facility_health_metrics')
      .update({
        reporting_performance_pct: String(fac.status || 'Active') === 'Active' ? 100 : 0,
        updated_at: new Date().toISOString(),
      })
      .eq('facility_id', facilityId);

    await outboxRepository.removeForEntity('facilities', facilityId);
    return { synced: true };
  } catch (err) {
    return {
      synced: false,
      error: err instanceof Error ? err.message : 'Unable to sync facility update.',
    };
  }
}

async function pullScopedAnalyticsAndRegistryFromCloud(
  profile: CloudUserProfile
): Promise<number> {
  if (!supabase) return 0;

  const isClinical = ['oc', 'nurse', 'lab', 'pharm', 'asst'].includes(profile.role);

  const [statesRes, lgasRes, facRes, metricsRes, survRes, accRes, settingsRes, notifRes] =
    await Promise.all([
      supabase.from('states').select('id, name, code, zone'),
      supabase.from('lgas').select('id, state_id, name, code'),
      supabase
        .from('facilities')
        .select(
          'id, code, name, type, custom_type_label, state_id, state_name, lga_id, lga_name, ward, address, status, admin_name, admin_email, is_sample'
        )
        .is('deleted_at', null),
      supabase.from('facility_health_metrics').select('*'),
      supabase.from('surveillance_notifications').select('*'),
      (async () => {
        const withAvatar = await supabase
          .from('user_accounts')
          .select(
            'id, auth_user_id, auth_login_email, staff_code, username, full_name, contact_email, role, status, assigned_state_id, assigned_lga_id, assigned_facility_id, facility_name, perm_patients, perm_clinical_encounters, perm_laboratory, perm_pharmacy, perm_referrals, perm_reports_dashboards, perm_manage_staff, invitation_status, invited_at, onboarding_completed_at, password_updated_at, must_change_password, avatar_url, created_at'
          )
          .is('deleted_at', null);
        if (!withAvatar.error) return withAvatar;
        return supabase
          .from('user_accounts')
          .select(
            'id, auth_user_id, auth_login_email, staff_code, username, full_name, contact_email, role, status, assigned_state_id, assigned_lga_id, assigned_facility_id, facility_name, perm_patients, perm_clinical_encounters, perm_laboratory, perm_pharmacy, perm_referrals, perm_reports_dashboards, perm_manage_staff, invitation_status, invited_at, onboarding_completed_at, password_updated_at, must_change_password, created_at'
          )
          .is('deleted_at', null);
      })(),
      supabase.from('system_settings').select('key, value_json, updated_at'),
      isClinical && profile.assigned_facility_id
        ? supabase
            .from('notifications')
            .select('*')
            .eq('facility_id', profile.assigned_facility_id)
            .order('created_at', { ascending: false })
            .limit(100)
        : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    ]);

  const states: StateRecord[] = (statesRes.data || []).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    code: String(r.code),
    zone: String(r.zone || 'Nigeria'),
  }));

  const lgas: LgaRecord[] = (lgasRes.data || []).map((r) => ({
    id: String(r.id),
    stateId: String(r.state_id),
    name: String(r.name),
    code: String(r.code),
  }));

  const facilities: Facility[] = (facRes.data || []).map((r) => ({
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    type: (r.type as Facility['type']) || 'PHC',
    customTypeLabel: r.custom_type_label ? String(r.custom_type_label) : undefined,
    stateId: String(r.state_id),
    stateName: String(r.state_name || ''),
    lgaId: String(r.lga_id),
    lga: String(r.lga_name || ''),
    ward: String(r.ward || 'Central Ward'),
    address: String(r.address || ''),
    status: (r.status as Facility['status']) || 'Active',
    adminName: r.admin_name ? String(r.admin_name) : undefined,
    adminEmail: r.admin_email ? String(r.admin_email) : undefined,
    isSample: Boolean(r.is_sample),
  }));

  if (states.length > 0 || lgas.length > 0 || facilities.length > 0) {
    await adminGeoRepository.seedGeographyIfEmpty(states, lgas, facilities);
  }

  const survRows = (survRes.data || []) as Record<string, unknown>[];
  const survIds = survRows.map((s) => String(s.id));
  const survHistRes =
    survIds.length > 0
      ? await supabase
          .from('surveillance_case_history')
          .select('*')
          .in('surveillance_id', survIds)
      : { data: [] as Record<string, unknown>[], error: null };
  const survHistory = (survHistRes.data || []) as Record<string, unknown>[];

  const metricsRows = (metricsRes.data || []) as Record<string, unknown>[];
  const nowIso = new Date().toISOString();

  await sqliteClient.withTransaction(async (tx) => {
    const dirtyRows = await tx.query<{
      entity_table: string;
      entity_id: string;
    }>(
      `SELECT entity_table, entity_id FROM local_sync_outbox WHERE status IN ('pending', 'in_flight');`
    );
    const isDirty = (table: string, id: string) =>
      dirtyRows.some((d) => d.entity_table === table && d.entity_id === id);

    const knownStateIds = new Set(
      (await tx.query<{ id: string }>(`SELECT id FROM states;`)).map((r) => String(r.id))
    );
    const knownLgaIds = new Set(
      (await tx.query<{ id: string }>(`SELECT id FROM lgas;`)).map((r) => String(r.id))
    );
    const knownFacIds = new Set(
      (await tx.query<{ id: string }>(`SELECT id FROM facilities;`)).map((r) => String(r.id))
    );
    const knownPatientIds = new Set(
      (await tx.query<{ id: string }>(`SELECT id FROM patients;`)).map((r) => String(r.id))
    );

    for (const m of metricsRows) {
      const fid = String(m.facility_id);
      if (!knownFacIds.has(fid)) continue;
      if (
        profile.assigned_facility_id &&
        fid === profile.assigned_facility_id &&
        Number(m.is_sample_data) === 1
      ) {
        continue;
      }
      const trend = parseJsonSafe<FacilityHealthMetrics['monthlyTrend']>(
        m.monthly_trend_json,
        []
      );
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
          fid,
          m.is_sample_data ? 1 : 0,
          String(m.period_label || 'Live facility records'),
          Number(m.patients_registered ?? 0),
          Number(m.clinical_encounters ?? 0),
          Number(m.opd_visits ?? 0),
          Number(m.anc_visits ?? 0),
          Number(m.immunizations ?? 0),
          Number(m.maternal_health_visits ?? 0),
          Number(m.child_health_visits ?? 0),
          Number(m.deliveries ?? 0),
          Number(m.referrals_out ?? 0),
          Number(m.referrals_in ?? 0),
          Number(m.lab_tests ?? 0),
          Number(m.pharmacy_dispensed ?? 0),
          Number(m.reporting_performance_pct ?? 0),
          JSON.stringify(trend),
          String(m.updated_at || nowIso),
        ]
      );
    }

    for (const sv of survRows) {
      const svId = String(sv.id);
      const fid = String(sv.facility_id);
      const lgaId = String(sv.lga_id);
      const stId = String(sv.state_id);
      if (isDirty('surveillance_notifications', svId)) continue;
      if (!knownFacIds.has(fid) || !knownLgaIds.has(lgaId) || !knownStateIds.has(stId)) {
        continue;
      }
      const pid =
        sv.patient_id && knownPatientIds.has(String(sv.patient_id))
          ? String(sv.patient_id)
          : null;

      await tx.run(
        `INSERT INTO surveillance_notifications (
          id, disease, onset_date, reported_at, facility_id, lga_id, state_id,
          patient_id, patient_label, age_group, sex, symptoms_json, sample_taken,
          lab_result, case_classification, investigation_status, confirmation_status,
          is_new_alert, reported_by, notes, is_sample_data, client_updated_at,
          server_updated_at, sync_version, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          lab_result = excluded.lab_result,
          case_classification = excluded.case_classification,
          investigation_status = excluded.investigation_status,
          confirmation_status = excluded.confirmation_status,
          is_new_alert = excluded.is_new_alert,
          notes = excluded.notes,
          client_updated_at = excluded.client_updated_at,
          server_updated_at = excluded.server_updated_at,
          sync_version = excluded.sync_version;`,
        [
          svId,
          String(sv.disease),
          String(sv.onset_date),
          String(sv.reported_at || nowIso),
          fid,
          lgaId,
          stId,
          pid,
          String(sv.patient_label || ''),
          String(sv.age_group || ''),
          String(sv.sex || ''),
          JSON.stringify(parseJsonSafe<string[]>(sv.symptoms_json, [])),
          String(sv.sample_taken || 'No'),
          sv.lab_result ? String(sv.lab_result) : null,
          String(sv.case_classification || 'Suspected'),
          String(sv.investigation_status || 'Pending Investigation'),
          String(sv.confirmation_status || 'Pending Lab'),
          sv.is_new_alert ? 1 : 0,
          String(sv.reported_by || ''),
          String(sv.notes ?? ''),
          sv.is_sample_data ? 1 : 0,
          String(sv.client_updated_at || nowIso),
          sv.server_updated_at ? String(sv.server_updated_at) : nowIso,
          Number(sv.sync_version ?? 1),
          sv.idempotency_key ? String(sv.idempotency_key) : null,
        ]
      );
    }

    for (const h of survHistory) {
      const svId = String(h.surveillance_id);
      if (isDirty('surveillance_notifications', svId)) continue;
      await tx.run(
        `INSERT INTO surveillance_case_history (
          id, surveillance_id, occurred_at, actor_label, action
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING;`,
        [
          String(h.id),
          svId,
          String(h.occurred_at || ''),
          String(h.actor_label || ''),
          String(h.action || ''),
        ]
      );
    }

    // Reconcile cloud soft-deletes when Supreme Admin receives full active registries
    if (profile.role === 'supreme_admin' && !facRes.error && facilities.length > 0) {
      const activeCloudFacIds = new Set(facilities.map((f) => f.id));
      const localFacRows = await tx.query<{ id: string; is_sample: number }>(
        `SELECT id, is_sample FROM facilities WHERE deleted_at IS NULL;`
      );
      for (const localFac of localFacRows) {
        const fid = String(localFac.id);
        if (Number(localFac.is_sample) === 1) continue;
        if (!activeCloudFacIds.has(fid) && !isDirty('facilities', fid)) {
          await tx.run(
            `UPDATE facilities SET deleted_at = ? WHERE id = ?;`,
            [nowIso, fid]
          );
        }
      }
    }

    if (profile.role === 'supreme_admin' && !accRes.error && (accRes.data?.length ?? 0) > 0) {
      const activeCloudAccIds = new Set((accRes.data || []).map((r) => String(r.id)));
      const localAccRows = await tx.query<{ id: string; auth_user_id: string | null }>(
        `SELECT id, auth_user_id FROM user_accounts_cache WHERE deleted_at IS NULL;`
      );
      for (const localAcc of localAccRows) {
        const aid = String(localAcc.id);
        if (
          localAcc.auth_user_id &&
          !activeCloudAccIds.has(aid) &&
          !isDirty('user_accounts_cache', aid)
        ) {
          await tx.run(
            `UPDATE user_accounts_cache SET status = 'Terminated', deleted_at = ? WHERE id = ?;`,
            [nowIso, aid]
          );
        }
      }
    }

    // Global policy settings synced from Supabase (skip device-local counters/caches)
    const GLOBAL_SETTING_KEYS = new Set(['ninGateEnabled']);
    if (!settingsRes.error && settingsRes.data) {
      for (const s of settingsRes.data as Array<Record<string, unknown>>) {
        const key = String(s.key || '');
        if (!GLOBAL_SETTING_KEYS.has(key) || isDirty('system_settings', key)) continue;
        await tx.run(
          `INSERT INTO system_settings (key, value_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET
             value_json = excluded.value_json,
             updated_at = excluded.updated_at;`,
          [
            key,
            JSON.stringify(s.value_json ?? false),
            String(s.updated_at || nowIso),
          ]
        );
      }
    }

    // Facility notifications synced across devices at the same facility
    if (!notifRes.error && notifRes.data && notifRes.data.length > 0) {
      for (const n of notifRes.data as Array<Record<string, unknown>>) {
        const nid = String(n.id || '');
        const pid = String(n.patient_id || '');
        if (!nid || !pid || !knownPatientIds.has(pid) || isDirty('notifications', nid)) {
          continue;
        }
        await tx.run(
          `INSERT INTO notifications (
            id, facility_id, kind, patient_id, patient_name, encounter_id, referral_id,
            message, is_read, display_time, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            is_read = CASE
              WHEN notifications.is_read = 1 OR excluded.is_read = 1 THEN 1
              ELSE 0
            END,
            message = excluded.message;`,
          [
            nid,
            n.facility_id ? String(n.facility_id) : null,
            String(n.kind || 'lab'),
            pid,
            String(n.patient_name || ''),
            n.encounter_id ? String(n.encounter_id) : null,
            n.referral_id ? String(n.referral_id) : null,
            String(n.message || ''),
            n.is_read ? 1 : 0,
            String(n.display_time || ''),
            String(n.created_at || nowIso),
          ]
        );
      }
    }
  });

  const facNameById = new Map(facilities.map((f) => [f.id, f.name]));
  for (const row of accRes.data || []) {
    const accId = String(row.id);
    const assignedFacilityId = row.assigned_facility_id
      ? String(row.assigned_facility_id)
      : undefined;
    const facilityName =
      String(row.facility_name || '') ||
      (assignedFacilityId ? facNameById.get(assignedFacilityId) || '' : '');

    try {
      await authCacheRepository.upsertAccount({
        id: accId,
        authUserId: row.auth_user_id ? String(row.auth_user_id) : null,
        authLoginEmail: row.auth_login_email ? String(row.auth_login_email) : null,
        staffCode: row.staff_code ? String(row.staff_code) : accId,
        username: String(row.username),
        fullName: String(row.full_name),
        contactEmail: row.contact_email ? String(row.contact_email) : undefined,
        role: String(row.role) as AdminRole | ClinicalRole,
        status: (row.status as StaffStatus) || 'Active',
        assignedStateId: row.assigned_state_id ? String(row.assigned_state_id) : undefined,
        assignedLgaId: row.assigned_lga_id ? String(row.assigned_lga_id) : undefined,
        assignedFacilityId,
        facilityName,
        permissions: {
          patients: Boolean(row.perm_patients),
          clinicalEncounters: Boolean(row.perm_clinical_encounters),
          laboratory: Boolean(row.perm_laboratory),
          pharmacy: Boolean(row.perm_pharmacy),
          referrals: Boolean(row.perm_referrals),
          reportsDashboards: Boolean(row.perm_reports_dashboards),
          manageStaff: Boolean(row.perm_manage_staff),
        },
        invitationStatus: (row.invitation_status as InvitationStatus) || 'not_sent',
        invitedAt: row.invited_at ? String(row.invited_at) : null,
        onboardingCompletedAt: row.onboarding_completed_at
          ? String(row.onboarding_completed_at)
          : null,
        passwordUpdatedAt: row.password_updated_at ? String(row.password_updated_at) : null,
        mustChangePassword: Boolean(row.must_change_password),
        avatarUrl:
          'avatar_url' in row && (row as Record<string, unknown>).avatar_url
            ? String((row as Record<string, unknown>).avatar_url)
            : null,
        createdAt: row.created_at ? String(row.created_at) : undefined,
      });
    } catch {
      // Non-fatal auth cache warning
    }
  }

  return (
    facilities.length +
    metricsRows.length +
    survRows.length +
    (accRes.data?.length || 0) +
    (settingsRes.data?.length || 0) +
    (notifRes.data?.length || 0)
  );
}

export async function loadPersistedSyncCursor(key: string): Promise<string> {
  const rows = await sqliteClient.query<{ last_server_cursor: string | null }>(
    `SELECT last_server_cursor FROM sync_state WHERE key = ? LIMIT 1;`,
    [key]
  );
  return rows[0]?.last_server_cursor || '1970-01-01T00:00:00Z';
}

async function saveSyncState(input: {
  key: string;
  cursor?: string;
  lastPushAt?: string;
  lastPullAt?: string;
  status: string;
  error?: string | null;
}): Promise<void> {
  await sqliteClient.run(
    `INSERT INTO sync_state (
      key, last_server_cursor, last_push_at, last_pull_at, last_sync_status, last_sync_error
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      last_server_cursor = COALESCE(excluded.last_server_cursor, sync_state.last_server_cursor),
      last_push_at = COALESCE(excluded.last_push_at, sync_state.last_push_at),
      last_pull_at = COALESCE(excluded.last_pull_at, sync_state.last_pull_at),
      last_sync_status = excluded.last_sync_status,
      last_sync_error = excluded.last_sync_error;`,
    [
      input.key,
      input.cursor ?? null,
      input.lastPushAt ?? null,
      input.lastPullAt ?? null,
      input.status,
      input.error ?? null,
    ]
  );
}

async function createUserIdResolver(profileId: string) {
  const cache = new Map<string, string | null>();
  cache.set(profileId, profileId);

  return async (
    candidate: unknown,
    fallback: string | null = null
  ): Promise<string | null> => {
    const raw = candidate ? String(candidate).trim() : '';
    if (!raw) return fallback;
    if (cache.has(raw)) return cache.get(raw) ?? fallback;
    if (!supabase) return fallback;

    const { data, error } = await supabase
      .from('user_accounts')
      .select('id')
      .eq('id', raw)
      .maybeSingle();

    if (!error && data?.id) {
      cache.set(raw, String(data.id));
      return String(data.id);
    }
    cache.set(raw, fallback);
    return fallback;
  };
}

async function tryRegisterIdempotency(entry: OutboxEntry): Promise<void> {
  if (!supabase || !entry.idempotencyKey) return;
  try {
    await supabase.rpc('register_sync_idempotency', {
      p_idempotency_key: entry.idempotencyKey,
      p_entity_table: entry.entityTable,
      p_entity_id: entry.entityId,
      p_operation: entry.operation,
    });
  } catch {
    // Non-fatal: table-level unique idempotency_key already prevents duplicate rows
  }
}

async function ensureGeoParentsOnSupabase(
  stateId: string,
  lgaId: string
): Promise<void> {
  if (!supabase) return;
  const [stRows, lgaRows] = await Promise.all([
    sqliteClient.query<Record<string, unknown>>(
      `SELECT id, name, code, zone FROM states WHERE id = ? LIMIT 1;`,
      [stateId]
    ),
    sqliteClient.query<Record<string, unknown>>(
      `SELECT id, state_id, name, code FROM lgas WHERE id = ? LIMIT 1;`,
      [lgaId]
    ),
  ]);

  if (stRows.length > 0) {
    const st = stRows[0];
    const { error } = await supabase.from('states').upsert(
      {
        id: String(st.id),
        name: String(st.name),
        code: String(st.code),
        zone: String(st.zone),
      },
      { onConflict: 'id', ignoreDuplicates: true }
    );
    if (error) throw error;
  }

  if (lgaRows.length > 0) {
    const lga = lgaRows[0];
    const { error } = await supabase.from('lgas').upsert(
      {
        id: String(lga.id),
        state_id: String(lga.state_id),
        name: String(lga.name),
        code: String(lga.code),
      },
      { onConflict: 'id', ignoreDuplicates: true }
    );
    if (error) throw error;
  }
}

async function pushOutboxEntry(
  entry: OutboxEntry,
  profile: CloudUserProfile,
  resolveCloudUserId: (
    candidate: unknown,
    fallback?: string | null
  ) => Promise<string | null>,
  reconciledPatientIds: CloudSyncResult['reconciledPatientIds']
): Promise<void> {
  if (!supabase) return;
  const payload = parseJsonSafe<Record<string, unknown>>(entry.payloadJson, {});

  switch (entry.entityTable) {
    case 'facilities': {
      const { data: remoteFac, error: lookupErr } = await supabase
        .from('facilities')
        .select('id')
        .eq('id', entry.entityId)
        .maybeSingle();
      if (lookupErr) throw lookupErr;

      if (profile.role !== 'supreme_admin') {
        if (remoteFac) {
          // Already synced via Edge Function provisioning
          return;
        }
        const err = new Error(
          'Only Supreme Admin can create or modify facility records in Supabase.'
        ) as Error & { code?: string };
        err.code = '42501';
        throw err;
      }

      const facRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM facilities WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (facRows.length === 0) return;
      const fac = facRows[0];

      if (entry.operation === 'delete' || fac.deleted_at) {
        const deletedAt = fac.deleted_at
          ? String(fac.deleted_at)
          : new Date().toISOString();
        const { error: delErr } = await supabase
          .from('facilities')
          .update({
            deleted_at: deletedAt,
            client_updated_at: String(fac.client_updated_at || deletedAt),
          })
          .eq('id', entry.entityId);
        if (delErr) throw delErr;
        return;
      }

      await ensureGeoParentsOnSupabase(
        String(fac.state_id),
        String(fac.lga_id)
      );

      if (!remoteFac) {
        const { error: insErr } = await supabase.from('facilities').insert({
          id: String(fac.id),
          code: String(fac.code),
          name: String(fac.name),
          type: String(fac.type),
          custom_type_label: fac.custom_type_label
            ? String(fac.custom_type_label)
            : null,
          state_id: String(fac.state_id),
          state_name: String(fac.state_name),
          lga_id: String(fac.lga_id),
          lga_name: String(fac.lga_name),
          ward: String(fac.ward),
          address: String(fac.address),
          status: String(fac.status || 'Active'),
          admin_name: fac.admin_name ? String(fac.admin_name) : null,
          admin_email: fac.admin_email ? String(fac.admin_email) : null,
          is_sample: Number(fac.is_sample) === 1,
          client_updated_at: String(fac.client_updated_at),
        });
        if (insErr) throw insErr;
      } else {
        const { error: updErr } = await supabase
          .from('facilities')
          .update({
            code: String(fac.code),
            name: String(fac.name),
            type: String(fac.type),
            custom_type_label: fac.custom_type_label
              ? String(fac.custom_type_label)
              : null,
            state_id: String(fac.state_id),
            state_name: String(fac.state_name),
            lga_id: String(fac.lga_id),
            lga_name: String(fac.lga_name),
            ward: String(fac.ward),
            address: String(fac.address),
            status: String(fac.status || 'Active'),
            admin_name: fac.admin_name ? String(fac.admin_name) : null,
            admin_email: fac.admin_email ? String(fac.admin_email) : null,
            client_updated_at: String(fac.client_updated_at),
          })
          .eq('id', entry.entityId);
        if (updErr) throw updErr;

        await supabase
          .from('user_accounts')
          .update({ facility_name: String(fac.name) })
          .eq('assigned_facility_id', entry.entityId)
          .is('deleted_at', null);

        await supabase
          .from('facility_health_metrics')
          .update({
            reporting_performance_pct:
              String(fac.status || 'Active') === 'Active' ? 100 : 0,
            updated_at: new Date().toISOString(),
          })
          .eq('facility_id', entry.entityId);
      }
      return;
    }

    case 'user_accounts_cache': {
      if (payload.action === 'update_avatar') {
        const avatarVal =
          payload.avatar_url !== undefined && payload.avatar_url !== null
            ? String(payload.avatar_url)
            : null;
        if (entry.entityId === profile.id) {
          const { error: rpcAvatarErr } = await supabase.rpc('update_my_avatar', {
            p_avatar_url: avatarVal,
          });
          if (!rpcAvatarErr) {
            return;
          }
          const rpcMsg = String((rpcAvatarErr as { message?: unknown }).message || '').toLowerCase();
          if (!rpcMsg.includes('update_my_avatar') && !rpcMsg.includes('could not find the function')) {
            const rpcCode = String((rpcAvatarErr as { code?: unknown }).code || '');
            if (rpcCode !== '42501') {
              throw rpcAvatarErr;
            }
            return;
          }
        }
        const { error: avatarErr } = await supabase
          .from('user_accounts')
          .update({ avatar_url: avatarVal })
          .eq('id', entry.entityId);
        if (avatarErr && !isMissingAvatarColumnError(avatarErr)) {
          // Non-fatal if RLS/policy blocks cross-user avatar edit; only surface real network errors
          const code = String((avatarErr as { code?: unknown }).code || '');
          if (code !== '42501') {
            throw avatarErr;
          }
        }
        return;
      }

      if (entry.operation === 'delete' || payload.action === 'delete_account') {
        const res = await syncStaffAccountProvisioning({
          action: 'delete_account',
          accountId: entry.entityId,
        });
        if (!res.synced) {
          throw new Error(res.error || 'Failed to sync account removal.');
        }
        return;
      }

      if (payload.action === 'update_account') {
        const res = await syncStaffAccountProvisioning({
          action: 'update_account',
          accountId: entry.entityId,
          fullName: payload.fullName ? String(payload.fullName) : undefined,
          username: payload.username ? String(payload.username) : undefined,
          contactEmail:
            payload.contactEmail !== undefined
              ? (payload.contactEmail ? String(payload.contactEmail) : null)
              : undefined,
          authLoginEmail:
            payload.authLoginEmail !== undefined
              ? (payload.authLoginEmail ? String(payload.authLoginEmail) : null)
              : undefined,
          role: payload.role ? String(payload.role) : undefined,
          status: payload.status ? (String(payload.status) as StaffStatus) : undefined,
          assignedStateId:
            payload.assignedStateId !== undefined
              ? (payload.assignedStateId ? String(payload.assignedStateId) : null)
              : undefined,
          assignedLgaId:
            payload.assignedLgaId !== undefined
              ? (payload.assignedLgaId ? String(payload.assignedLgaId) : null)
              : undefined,
          assignedFacilityId:
            payload.assignedFacilityId !== undefined
              ? (payload.assignedFacilityId ? String(payload.assignedFacilityId) : null)
              : undefined,
          facilityName: payload.facilityName ? String(payload.facilityName) : undefined,
        });
        if (!res.synced) {
          throw new Error(res.error || 'Failed to sync account update.');
        }
        return;
      }

      if (entry.operation === 'status_transition' && payload.status) {
        const res = await syncStaffAccountProvisioning({
          action: 'set_status',
          accountId: entry.entityId,
          status: String(payload.status) as StaffStatus,
        });
        if (!res.synced) {
          throw new Error(res.error || 'Failed to sync account status change.');
        }
        return;
      }

      if (payload.permissions && !payload.username) {
        const res = await syncStaffAccountProvisioning({
          action: 'update_permissions',
          accountId: entry.entityId,
          permissions: payload.permissions as AccessPermissions,
        });
        if (!res.synced) {
          throw new Error(
            res.error || 'Failed to sync staff access permissions.'
          );
        }
        return;
      }

      // Provision action (e.g., offline-enrolled staff account)
      const { data: remoteAcc, error: accErr } = await supabase
        .from('user_accounts')
        .select('id, status')
        .eq('id', entry.entityId)
        .maybeSingle();
      if (accErr) throw accErr;

      if (remoteAcc) {
        return;
      }

      const accRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM user_accounts_cache WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (accRows.length === 0) return;
      const acc = accRows[0];
      const res = await syncStaffAccountProvisioning({
        action: 'provision',
        accountId: String(acc.id),
        staffCode: String(acc.staff_code),
        username: String(acc.username),
        fullName: String(acc.full_name),
        contactEmail: acc.contact_email ? String(acc.contact_email) : null,
        authLoginEmail: acc.auth_login_email
          ? String(acc.auth_login_email)
          : acc.contact_email
            ? String(acc.contact_email)
            : null,
        sendInvite: Boolean(acc.contact_email),
        inviteRedirectTo: getInviteRedirectUrl(),
        role: String(acc.role),
        status: String(acc.status) as StaffStatus,
        assignedStateId: acc.assigned_state_id
          ? String(acc.assigned_state_id)
          : null,
        assignedLgaId: acc.assigned_lga_id ? String(acc.assigned_lga_id) : null,
        assignedFacilityId: acc.assigned_facility_id
          ? String(acc.assigned_facility_id)
          : null,
        facilityName: String(acc.facility_name || ''),
        permissions: {
          patients: Number(acc.perm_patients) === 1,
          clinicalEncounters: Number(acc.perm_clinical_encounters) === 1,
          laboratory: Number(acc.perm_laboratory) === 1,
          pharmacy: Number(acc.perm_pharmacy) === 1,
          referrals: Number(acc.perm_referrals) === 1,
          reportsDashboards: Number(acc.perm_reports_dashboards) === 1,
          manageStaff: Number(acc.perm_manage_staff) === 1,
        },
      });
      if (!res.synced) {
        throw new Error(res.error || 'Failed to provision queued staff account.');
      }
      return;
    }

    case 'patients': {
      const rows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM patients WHERE id = ? AND deleted_at IS NULL LIMIT 1;`,
        [entry.entityId]
      );
      if (rows.length === 0) return;
      const row = rows[0];

      let linkedMotherId: string | null = row.linked_mother_id
        ? String(row.linked_mother_id)
        : null;
      if (linkedMotherId) {
        const { data: motherRemote } = await supabase
          .from('patients')
          .select('id')
          .eq('id', linkedMotherId)
          .maybeSingle();
        if (!motherRemote) {
          linkedMotherId = null;
        }
      }

      const { data: remotePatient, error: lookupErr } = await supabase
        .from('patients')
        .select('id, short_id, short_id_status')
        .eq('id', entry.entityId)
        .maybeSingle();
      if (lookupErr) throw lookupErr;

      const createdById = await resolveCloudUserId(row.created_by_id, profile.id);

      const avatarUrlVal = row.avatar_url ? String(row.avatar_url) : null;

      if (!remotePatient) {
        const insertPayload: Record<string, unknown> = {
          id: String(row.id),
          legacy_patient_code: row.legacy_patient_code
            ? String(row.legacy_patient_code)
            : null,
          short_id: String(row.short_id),
          short_id_status: String(row.short_id_status || 'local-provisional'),
          origin_facility_id:
            profile.assigned_facility_id ||
            (row.origin_facility_id ? String(row.origin_facility_id) : null),
          linked_mother_id: linkedMotherId,
          full_name: String(row.full_name),
          sex: String(row.sex),
          age_label: String(row.age_label),
          dob: row.dob ? String(row.dob) : null,
          phone: row.phone ? String(row.phone) : null,
          ward: row.ward ? String(row.ward) : null,
          address: row.address ? String(row.address) : null,
          allergies: String(row.allergies ?? ''),
          blood_group: String(row.blood_group ?? 'Unknown'),
          avatar_url: avatarUrlVal,
          id_verified: row.id_verified ? String(row.id_verified) : null,
          nin_verification_status: String(
            row.nin_verification_status || 'unverified'
          ),
          created_by_id: createdById,
          created_at: String(row.created_at),
          client_updated_at: String(row.client_updated_at),
          origin_device_id: row.origin_device_id
            ? String(row.origin_device_id)
            : null,
          idempotency_key: row.idempotency_key
            ? String(row.idempotency_key)
            : entry.idempotencyKey,
        };
        let { error: insErr } = await supabase.from('patients').insert(insertPayload);
        if (insErr && isMissingAvatarColumnError(insErr)) {
          delete insertPayload.avatar_url;
          ({ error: insErr } = await supabase.from('patients').insert(insertPayload));
        }
        if (insErr) throw insErr;
      } else {
        const updatePayload: Record<string, unknown> = {
          linked_mother_id: linkedMotherId,
          full_name: String(row.full_name),
          sex: String(row.sex),
          age_label: String(row.age_label),
          dob: row.dob ? String(row.dob) : null,
          phone: row.phone ? String(row.phone) : null,
          ward: row.ward ? String(row.ward) : null,
          address: row.address ? String(row.address) : null,
          allergies: String(row.allergies ?? ''),
          blood_group: String(row.blood_group ?? 'Unknown'),
          avatar_url: avatarUrlVal,
          id_verified: row.id_verified ? String(row.id_verified) : null,
          nin_verification_status: String(
            row.nin_verification_status || 'unverified'
          ),
          client_updated_at: String(row.client_updated_at),
        };
        let { error: updErr } = await supabase
          .from('patients')
          .update(updatePayload)
          .eq('id', entry.entityId);
        if (updErr && isMissingAvatarColumnError(updErr)) {
          delete updatePayload.avatar_url;
          ({ error: updErr } = await supabase
            .from('patients')
            .update(updatePayload)
            .eq('id', entry.entityId));
        }
        if (updErr) throw updErr;
      }

      const needsReconcile =
        String(row.short_id_status) === 'local-provisional' ||
        remotePatient?.short_id_status === 'local-provisional';

      if (needsReconcile) {
        const { data: recData, error: recErr } = await supabase.rpc(
          'reconcile_patient_identity',
          {
            p_patient_id: String(row.id),
            p_provisional_short_id: String(row.short_id),
            p_origin_device_id: row.origin_device_id
              ? String(row.origin_device_id)
              : null,
          }
        );
        if (recErr) throw recErr;

        const recRow = Array.isArray(recData) ? recData[0] : recData;
        if (recRow && typeof recRow === 'object' && 'confirmed_short_id' in recRow) {
          const confirmedShortId = String(
            (recRow as { confirmed_short_id: unknown }).confirmed_short_id
          );
          await patientRepository.reconcileShortIdFromServer(
            String(row.id),
            confirmedShortId
          );
          reconciledPatientIds.push({
            patientId: String(row.id),
            previousShortId: String(row.short_id),
            confirmedShortId,
          });
        }
      }

      // Sync protected NIN metadata captured at registration via server-side NIN vault
      await syncPatientSensitiveNin(String(row.id));
      return;
    }

    case 'patient_sensitive_identifiers': {
      await syncPatientSensitiveNin(entry.entityId);
      return;
    }

    case 'encounters': {
      const rows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM encounters WHERE id = ? AND deleted_at IS NULL LIMIT 1;`,
        [entry.entityId]
      );
      if (rows.length === 0) return;
      const row = rows[0];

      const immRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM encounter_immunizations WHERE encounter_id = ?;`,
        [entry.entityId]
      );

      const { data: remoteEnc, error: lookupErr } = await supabase
        .from('encounters')
        .select('id, workflow_status')
        .eq('id', entry.entityId)
        .maybeSingle();
      if (lookupErr) throw lookupErr;

      const targetFacilityId =
        profile.assigned_facility_id || String(row.facility_id);
      const recordedById = await resolveCloudUserId(
        row.recorded_by_id,
        profile.id
      );

      if (!remoteEnc) {
        const { error: insErr } = await supabase.from('encounters').insert({
          id: String(row.id),
          legacy_uid: row.legacy_uid ? String(row.legacy_uid) : null,
          patient_id: String(row.patient_id),
          facility_id: targetFacilityId,
          encounter_type: String(row.encounter_type),
          occurred_at: String(row.occurred_at),
          display_time: String(row.display_time),
          recorded_by_id: recordedById,
          recorded_by_name: String(row.recorded_by_name),
          complaint: String(row.complaint ?? ''),
          labs_json: parseJsonSafe<string[]>(row.labs_json, []),
          results_json: parseJsonSafe<string[]>(row.results_json, []),
          diagnosis: String(row.diagnosis ?? ''),
          diagnosis_method: String(
            row.diagnosis_method ?? 'Confirmed by laboratory'
          ),
          rx_json: parseJsonSafe<string[]>(row.rx_json, []),
          newborn_rx_json: parseJsonSafe<string[]>(row.newborn_rx_json, []),
          rx_status_summary: String(row.rx_status_summary ?? ''),
          outcome: String(row.outcome ?? ''),
          notes: String(row.notes ?? ''),
          workflow_status: String(row.workflow_status),
          stage: Number(row.stage ?? 2),
          bypass_reason: row.bypass_reason ? String(row.bypass_reason) : null,
          clinical_details_json: parseJsonSafe<Record<string, unknown>>(
            row.clinical_details_json,
            {}
          ),
          client_updated_at: String(row.client_updated_at),
          origin_device_id: row.origin_device_id
            ? String(row.origin_device_id)
            : null,
          idempotency_key: row.idempotency_key
            ? String(row.idempotency_key)
            : entry.idempotencyKey,
        });
        if (insErr) throw insErr;
      } else if (remoteEnc.workflow_status === 'open') {
        const { error: updErr } = await supabase
          .from('encounters')
          .update({
            complaint: String(row.complaint ?? ''),
            labs_json: parseJsonSafe<string[]>(row.labs_json, []),
            results_json: parseJsonSafe<string[]>(row.results_json, []),
            diagnosis: String(row.diagnosis ?? ''),
            diagnosis_method: String(
              row.diagnosis_method ?? 'Confirmed by laboratory'
            ),
            rx_json: parseJsonSafe<string[]>(row.rx_json, []),
            newborn_rx_json: parseJsonSafe<string[]>(row.newborn_rx_json, []),
            rx_status_summary: String(row.rx_status_summary ?? ''),
            outcome: String(row.outcome ?? ''),
            notes: String(row.notes ?? ''),
            workflow_status: String(row.workflow_status),
            stage: Number(row.stage ?? 2),
            bypass_reason: row.bypass_reason
              ? String(row.bypass_reason)
              : null,
            clinical_details_json: parseJsonSafe<Record<string, unknown>>(
              row.clinical_details_json,
              {}
            ),
            client_updated_at: String(row.client_updated_at),
          })
          .eq('id', entry.entityId);
        if (updErr) throw updErr;
      }
      // If remoteEnc.workflow_status === 'completed', leave encounter untouched per immutability rules.

      if (immRows.length > 0) {
        const immPayload = immRows.map((im) => ({
          id: String(im.id),
          encounter_id: String(im.encounter_id),
          patient_id: String(im.patient_id),
          facility_id: targetFacilityId,
          vaccine_name: String(im.vaccine_name),
          age_stage: im.age_stage ? String(im.age_stage) : null,
          status: String(im.status),
          administered_at: String(im.administered_at),
        }));
        const { error: immErr } = await supabase
          .from('encounter_immunizations')
          .upsert(immPayload, { onConflict: 'encounter_id,vaccine_name' });
        if (immErr) throw immErr;
      }

      await sqliteClient.run(
        `UPDATE encounters SET synced = 1 WHERE id = ?;`,
        [entry.entityId]
      );
      return;
    }

    case 'encounter_amendments': {
      const { error } = await supabase.rpc('amend_completed_encounter', {
        p_encounter_id: String(payload.encounter_id || ''),
        p_amended_by_id: profile.id,
        p_amended_by_name: String(payload.amended_by_name || profile.full_name),
        p_facility_id: profile.assigned_facility_id || '',
        p_field_name: String(payload.field_name || ''),
        p_previous_value: payload.previous_value ?? null,
        p_new_value: payload.new_value ?? null,
        p_amendment_reason: String(payload.amendment_reason || ''),
        p_origin_device_id: payload.origin_device_id
          ? String(payload.origin_device_id)
          : null,
        p_idempotency_key: entry.idempotencyKey,
      });
      if (error) throw error;
      return;
    }

    case 'lab_orders': {
      const orderRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM lab_orders WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (orderRows.length === 0) return;
      const order = orderRows[0];

      const itemRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM lab_order_items WHERE lab_order_id = ?;`,
        [entry.entityId]
      );

      const targetFacilityId =
        profile.assigned_facility_id || String(order.facility_id);
      const isFulfillment = entry.operation === 'status_transition';

      if (isFulfillment) {
        const completedById =
          order.status === 'Completed'
            ? await resolveCloudUserId(order.completed_by_id, profile.id)
            : null;

        const { error: orderErr } = await supabase
          .from('lab_orders')
          .update({
            status: String(order.status),
            completed_at: order.completed_at ? String(order.completed_at) : null,
            completed_by_id: completedById,
            client_updated_at: String(order.client_updated_at),
          })
          .eq('id', String(order.id));
        if (orderErr) throw orderErr;

        for (const it of itemRows) {
          const { error: itemErr } = await supabase
            .from('lab_order_items')
            .update({
              result_status: it.result_status ? String(it.result_status) : null,
              result_value: it.result_value ? String(it.result_value) : null,
              recorded_at: it.recorded_at ? String(it.recorded_at) : null,
            })
            .eq('id', String(it.id));
          if (itemErr) throw itemErr;
        }
      } else {
        const { error: orderErr } = await supabase.from('lab_orders').insert({
          id: String(order.id),
          legacy_uid: order.legacy_uid ? String(order.legacy_uid) : null,
          encounter_id: order.encounter_id ? String(order.encounter_id) : null,
          patient_id: String(order.patient_id),
          patient_name: String(order.patient_name),
          facility_id: targetFacilityId,
          tests_summary: String(order.tests_summary),
          status: 'Pending',
          ordered_at: String(order.ordered_at),
          display_created_at: String(order.display_created_at),
          completed_at: null,
          completed_by_id: null,
          client_updated_at: String(order.client_updated_at),
          idempotency_key: order.idempotency_key
            ? String(order.idempotency_key)
            : entry.idempotencyKey,
        });
        if (orderErr && orderErr.code !== '23505') throw orderErr;

        for (const it of itemRows) {
          const { error: itemErr } = await supabase
            .from('lab_order_items')
            .insert({
              id: String(it.id),
              lab_order_id: String(it.lab_order_id),
              test_name: String(it.test_name),
              result_status: null,
              result_value: null,
              recorded_at: null,
            });
          if (itemErr && itemErr.code !== '23505') throw itemErr;
        }
      }

      if (entry.operation === 'status_transition' && order.encounter_id) {
        const encId = String(order.encounter_id);
        const encRows = await sqliteClient.query<Record<string, unknown>>(
          `SELECT results_json, clinical_details_json, client_updated_at FROM encounters WHERE id = ? LIMIT 1;`,
          [encId]
        );
        if (encRows.length > 0) {
          const { data: remoteEnc } = await supabase
            .from('encounters')
            .select('id, workflow_status')
            .eq('id', encId)
            .maybeSingle();
          if (remoteEnc && remoteEnc.workflow_status === 'open') {
            const { error: encUpdErr } = await supabase
              .from('encounters')
              .update({
                results_json: parseJsonSafe<string[]>(
                  encRows[0].results_json,
                  []
                ),
                clinical_details_json: parseJsonSafe<Record<string, unknown>>(
                  encRows[0].clinical_details_json,
                  {}
                ),
                client_updated_at: String(encRows[0].client_updated_at),
              })
              .eq('id', encId);
            if (encUpdErr) throw encUpdErr;
            await sqliteClient.run(
              `UPDATE encounters SET synced = 1 WHERE id = ?;`,
              [encId]
            );
          }
        }
      }
      return;
    }

    case 'pharmacy_orders': {
      const orderRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM pharmacy_orders WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (orderRows.length === 0) return;
      const order = orderRows[0];

      const itemRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM encounter_medication_orders WHERE pharmacy_order_id = ?;`,
        [entry.entityId]
      );

      const targetFacilityId =
        profile.assigned_facility_id || String(order.facility_id);
      const isFulfillment = entry.operation === 'status_transition';

      if (isFulfillment) {
        const dispensedById =
          order.status === 'Completed'
            ? await resolveCloudUserId(order.dispensed_by_id, profile.id)
            : null;

        const { error: orderErr } = await supabase
          .from('pharmacy_orders')
          .update({
            status: String(order.status),
            dispensed_at: order.dispensed_at ? String(order.dispensed_at) : null,
            dispensed_by_id: dispensedById,
            client_updated_at: String(order.client_updated_at),
          })
          .eq('id', String(order.id));
        if (orderErr) throw orderErr;

        for (const it of itemRows) {
          const { error: itemErr } = await supabase
            .from('encounter_medication_orders')
            .update({
              dispensing_status: it.dispensing_status
                ? String(it.dispensing_status)
                : null,
            })
            .eq('id', String(it.id));
          if (itemErr) throw itemErr;
        }
      } else {
        const { error: orderErr } = await supabase
          .from('pharmacy_orders')
          .insert({
            id: String(order.id),
            legacy_uid: order.legacy_uid ? String(order.legacy_uid) : null,
            encounter_id: order.encounter_id
              ? String(order.encounter_id)
              : null,
            patient_id: String(order.patient_id),
            patient_name: String(order.patient_name),
            facility_id: targetFacilityId,
            target_recipient: String(order.target_recipient || 'patient'),
            meds_summary: String(order.meds_summary),
            status: 'Pending',
            ordered_at: String(order.ordered_at),
            display_created_at: String(order.display_created_at),
            dispensed_at: null,
            dispensed_by_id: null,
            client_updated_at: String(order.client_updated_at),
            idempotency_key: order.idempotency_key
              ? String(order.idempotency_key)
              : entry.idempotencyKey,
          });
        if (orderErr && orderErr.code !== '23505') throw orderErr;

        for (const it of itemRows) {
          const { error: itemErr } = await supabase
            .from('encounter_medication_orders')
            .insert({
              id: String(it.id),
              pharmacy_order_id: String(it.pharmacy_order_id),
              encounter_id: it.encounter_id ? String(it.encounter_id) : null,
              source: String(it.source),
              recipient: String(it.recipient || 'patient'),
              drug_name: String(it.drug_name),
              strength: it.strength ? String(it.strength) : null,
              dose: it.dose ? String(it.dose) : null,
              route: it.route ? String(it.route) : null,
              frequency: it.frequency ? String(it.frequency) : null,
              duration: it.duration ? String(it.duration) : null,
              quantity: it.quantity ? String(it.quantity) : null,
              instructions: it.instructions ? String(it.instructions) : null,
              display_label: String(it.display_label),
              dispensing_status: null,
            });
          if (itemErr && itemErr.code !== '23505') throw itemErr;
        }
      }

      if (entry.operation === 'status_transition' && order.encounter_id) {
        const encId = String(order.encounter_id);
        const encRows = await sqliteClient.query<Record<string, unknown>>(
          `SELECT rx_status_summary, client_updated_at FROM encounters WHERE id = ? LIMIT 1;`,
          [encId]
        );
        if (encRows.length > 0) {
          const { data: remoteEnc } = await supabase
            .from('encounters')
            .select('id, workflow_status')
            .eq('id', encId)
            .maybeSingle();
          if (remoteEnc && remoteEnc.workflow_status === 'open') {
            const { error: encUpdErr } = await supabase
              .from('encounters')
              .update({
                rx_status_summary: String(encRows[0].rx_status_summary ?? ''),
                client_updated_at: String(encRows[0].client_updated_at),
              })
              .eq('id', encId);
            if (encUpdErr) throw encUpdErr;
            await sqliteClient.run(
              `UPDATE encounters SET synced = 1 WHERE id = ?;`,
              [encId]
            );
          }
        }
      }
      return;
    }

    case 'referrals': {
      const refRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM referrals WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (refRows.length === 0) return;
      const ref = refRows[0];

      const snapRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM referral_clinical_snapshots WHERE referral_id = ? LIMIT 1;`,
        [entry.entityId]
      );

      const { data: remoteRef, error: lookupErr } = await supabase
        .from('referrals')
        .select('id, status, feedback, accepted_at, completed_at')
        .eq('id', entry.entityId)
        .maybeSingle();
      if (lookupErr) throw lookupErr;

      const localStatus = String(ref.status) as Referral['status'];

      if (!remoteRef) {
        const { error: insErr } = await supabase.from('referrals').insert({
          id: String(ref.id),
          referral_code: String(ref.referral_code),
          patient_id: String(ref.patient_id),
          patient_name: String(ref.patient_name),
          origin_encounter_id: ref.origin_encounter_id
            ? String(ref.origin_encounter_id)
            : null,
          from_facility_id:
            profile.assigned_facility_id || String(ref.from_facility_id),
          from_facility_name: String(ref.from_facility_name),
          to_facility_id: String(ref.to_facility_id),
          to_facility_name: String(ref.to_facility_name),
          reason: String(ref.reason),
          urgency: String(ref.urgency),
          treatment_given: String(ref.treatment_given ?? ''),
          summary_lines_json: parseJsonSafe<string[]>(
            ref.summary_lines_json,
            []
          ),
          status: localStatus,
          display_time: String(ref.display_time),
          feedback: String(ref.feedback ?? ''),
          auto_accept_prompted: Number(ref.auto_accept_prompted) === 1,
          accepted_at: ref.accepted_at ? String(ref.accepted_at) : null,
          completed_at: ref.completed_at ? String(ref.completed_at) : null,
          created_at: String(ref.created_at),
          client_updated_at: String(ref.client_updated_at),
          origin_device_id: ref.origin_device_id
            ? String(ref.origin_device_id)
            : null,
          idempotency_key: ref.idempotency_key
            ? String(ref.idempotency_key)
            : entry.idempotencyKey,
        });
        if (insErr) throw insErr;

        if (snapRows.length > 0) {
          const snap = snapRows[0];
          const { error: snapErr } = await supabase
            .from('referral_clinical_snapshots')
            .upsert(
              {
                referral_id: String(snap.referral_id),
                patient_short_id: String(snap.patient_short_id),
                patient_name: String(snap.patient_name),
                sex: String(snap.sex),
                age_label: String(snap.age_label),
                blood_group: String(snap.blood_group),
                allergies: String(snap.allergies),
                clinical_summary_json: parseJsonSafe<Record<string, unknown>>(
                  snap.clinical_summary_json,
                  {}
                ),
                captured_at: String(snap.captured_at),
              },
              { onConflict: 'referral_id', ignoreDuplicates: true }
            );
          if (snapErr) throw snapErr;
        }
      } else {
        const remoteStatus = String(remoteRef.status) as Referral['status'];
        const localRank = REFERRAL_STATUS_RANK[localStatus] ?? 0;
        const remoteRank = REFERRAL_STATUS_RANK[remoteStatus] ?? 0;

        if (
          localRank > remoteRank ||
          (localRank === remoteRank &&
            String(ref.feedback || '') &&
            !remoteRef.feedback)
        ) {
          const { error: updErr } = await supabase
            .from('referrals')
            .update({
              status: localStatus,
              feedback: String(ref.feedback ?? ''),
              auto_accept_prompted: Number(ref.auto_accept_prompted) === 1,
              accepted_at: ref.accepted_at
                ? String(ref.accepted_at)
                : remoteRef.accepted_at,
              completed_at: ref.completed_at
                ? String(ref.completed_at)
                : remoteRef.completed_at,
              client_updated_at: String(ref.client_updated_at),
            })
            .eq('id', entry.entityId);
          if (updErr) throw updErr;
        }
      }
      return;
    }

    case 'case_notifications': {
      const survId = payload.surveillance_id
        ? String(payload.surveillance_id)
        : null;

      if (survId) {
        const survRows = await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM surveillance_notifications WHERE id = ? LIMIT 1;`,
          [survId]
        );
        if (survRows.length > 0) {
          const sv = survRows[0];
          const { data: remoteSv, error: svLookupErr } = await supabase
            .from('surveillance_notifications')
            .select('id')
            .eq('id', survId)
            .maybeSingle();
          if (svLookupErr) throw svLookupErr;

          if (!remoteSv) {
            const { error: svInsErr } = await supabase
              .from('surveillance_notifications')
              .insert({
                id: String(sv.id),
                disease: String(sv.disease),
                onset_date: String(sv.onset_date),
                reported_at: String(sv.reported_at),
                facility_id: profile.assigned_facility_id || String(sv.facility_id),
                lga_id: String(sv.lga_id),
                state_id: String(sv.state_id),
                patient_id: sv.patient_id ? String(sv.patient_id) : null,
                patient_label: String(sv.patient_label),
                age_group: String(sv.age_group),
                sex: String(sv.sex),
                symptoms_json: parseJsonSafe<string[]>(sv.symptoms_json, []),
                sample_taken: String(sv.sample_taken || 'No'),
                lab_result: sv.lab_result ? String(sv.lab_result) : null,
                case_classification: String(sv.case_classification),
                investigation_status: String(sv.investigation_status),
                confirmation_status: String(sv.confirmation_status),
                is_new_alert: Number(sv.is_new_alert) === 1,
                reported_by: String(sv.reported_by),
                notes: String(sv.notes ?? ''),
                is_sample_data: Number(sv.is_sample_data) === 1,
                client_updated_at: String(sv.client_updated_at),
                idempotency_key: sv.idempotency_key
                  ? String(sv.idempotency_key)
                  : survId,
              });
            if (svInsErr) throw svInsErr;
          }

          const histRows = await sqliteClient.query<Record<string, unknown>>(
            `SELECT * FROM surveillance_case_history WHERE surveillance_id = ?;`,
            [survId]
          );
          if (histRows.length > 0) {
            const { error: histErr } = await supabase
              .from('surveillance_case_history')
              .upsert(
                histRows.map((h) => ({
                  id: String(h.id),
                  surveillance_id: String(h.surveillance_id),
                  occurred_at: String(h.occurred_at),
                  actor_label: String(h.actor_label),
                  action: String(h.action),
                })),
                { onConflict: 'id', ignoreDuplicates: true }
              );
            if (histErr) throw histErr;
          }
        }
      }

      const caseRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM case_notifications WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (caseRows.length > 0) {
        const cn = caseRows[0];
        const { data: remoteCn, error: cnLookupErr } = await supabase
          .from('case_notifications')
          .select('id')
          .eq('id', entry.entityId)
          .maybeSingle();
        if (cnLookupErr) throw cnLookupErr;

        if (!remoteCn) {
          const { error: cnInsErr } = await supabase
            .from('case_notifications')
            .insert({
              id: String(cn.id),
              patient_id: String(cn.patient_id),
              patient_name: String(cn.patient_name),
              facility_id:
                profile.assigned_facility_id || String(cn.facility_id),
              disease: String(cn.disease),
              onset_date: String(cn.onset_date),
              symptoms_json: parseJsonSafe<string[]>(cn.symptoms_json, []),
              sample_taken: String(cn.sample_taken || 'No'),
              notes: String(cn.notes ?? ''),
              display_time: String(cn.display_time),
              created_at: String(cn.created_at),
              idempotency_key: cn.idempotency_key
                ? String(cn.idempotency_key)
                : entry.idempotencyKey,
            });
          if (cnInsErr) throw cnInsErr;
        }

        await sqliteClient.run(
          `UPDATE case_notifications SET synced = 1 WHERE id = ?;`,
          [entry.entityId]
        );
      }
      return;
    }

    case 'surveillance_notifications': {
      const survRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM surveillance_notifications WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (survRows.length === 0) return;
      const sv = survRows[0];

      const { data: remoteSv, error: lookupErr } = await supabase
        .from('surveillance_notifications')
        .select('id')
        .eq('id', entry.entityId)
        .maybeSingle();
      if (lookupErr) throw lookupErr;

      if (!remoteSv) {
        const { error: insErr } = await supabase
          .from('surveillance_notifications')
          .insert({
            id: String(sv.id),
            disease: String(sv.disease),
            onset_date: String(sv.onset_date),
            reported_at: String(sv.reported_at),
            facility_id:
              profile.assigned_facility_id || String(sv.facility_id),
            lga_id: String(sv.lga_id),
            state_id: String(sv.state_id),
            patient_id: sv.patient_id ? String(sv.patient_id) : null,
            patient_label: String(sv.patient_label),
            age_group: String(sv.age_group),
            sex: String(sv.sex),
            symptoms_json: parseJsonSafe<string[]>(sv.symptoms_json, []),
            sample_taken: String(sv.sample_taken || 'No'),
            lab_result: sv.lab_result ? String(sv.lab_result) : null,
            case_classification: String(sv.case_classification),
            investigation_status: String(sv.investigation_status),
            confirmation_status: String(sv.confirmation_status),
            is_new_alert: Number(sv.is_new_alert) === 1,
            reported_by: String(sv.reported_by),
            notes: String(sv.notes ?? ''),
            is_sample_data: Number(sv.is_sample_data) === 1,
            client_updated_at: String(sv.client_updated_at),
            idempotency_key: sv.idempotency_key
              ? String(sv.idempotency_key)
              : entry.idempotencyKey,
          });
        if (insErr) throw insErr;
      } else {
        const { error: updErr } = await supabase
          .from('surveillance_notifications')
          .update({
            case_classification: String(sv.case_classification),
            investigation_status: String(sv.investigation_status),
            confirmation_status: String(sv.confirmation_status),
            lab_result: sv.lab_result ? String(sv.lab_result) : null,
            notes: String(sv.notes ?? ''),
            is_new_alert: Number(sv.is_new_alert) === 1,
            client_updated_at: String(sv.client_updated_at),
          })
          .eq('id', entry.entityId);
        if (updErr) throw updErr;
      }

      const historyEntry = payload.history_entry as
        | {
            id?: string;
            occurred_at?: string;
            actor_label?: string;
            action?: string;
          }
        | undefined;

      if (historyEntry?.id) {
        const { error: histErr } = await supabase
          .from('surveillance_case_history')
          .upsert(
            {
              id: String(historyEntry.id),
              surveillance_id: entry.entityId,
              occurred_at: String(historyEntry.occurred_at || ''),
              actor_label: String(historyEntry.actor_label || profile.full_name),
              action: String(historyEntry.action || ''),
            },
            { onConflict: 'id', ignoreDuplicates: true }
          );
        if (histErr) throw histErr;
      }
      return;
    }

    case 'share_logs': {
      const rows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM share_logs WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (rows.length === 0) return;
      const row = rows[0];

      const { data: remoteRow, error: lookupErr } = await supabase
        .from('share_logs')
        .select('id')
        .eq('id', entry.entityId)
        .maybeSingle();
      if (lookupErr) throw lookupErr;

      if (!remoteRow) {
        const { error: insErr } = await supabase.from('share_logs').insert({
          id: String(row.id),
          patient_id: row.patient_id ? String(row.patient_id) : null,
          patient_name: String(row.patient_name),
          facility_id:
            profile.assigned_facility_id ||
            (row.facility_id ? String(row.facility_id) : null),
          channel: String(row.channel),
          target: String(row.target),
          reason: String(row.reason),
          display_time: String(row.display_time),
          shared_at: String(row.shared_at),
          idempotency_key: row.idempotency_key
            ? String(row.idempotency_key)
            : entry.idempotencyKey,
        });
        if (insErr) throw insErr;
      }
      return;
    }

    case 'audit_logs': {
      const rows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM audit_logs WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (rows.length === 0) return;
      const row = rows[0];

      const { data: remoteRow, error: lookupErr } = await supabase
        .from('audit_logs')
        .select('id')
        .eq('id', entry.entityId)
        .maybeSingle();
      if (lookupErr) throw lookupErr;

      if (!remoteRow) {
        const isRegionalAdmin = [
          'supreme_admin',
          'ncdc_admin',
          'fmoh_admin',
          'state_admin',
          'lga_admin',
        ].includes(profile.role);

        const facilityId = isRegionalAdmin
          ? row.facility_id
            ? String(row.facility_id)
            : null
          : profile.assigned_facility_id || null;

        const { error: insErr } = await supabase.from('audit_logs').insert({
          id: String(row.id),
          actor_id: profile.id,
          actor_name: String(row.actor_name),
          facility_id: facilityId,
          action_type: String(row.action_type),
          entity_table: String(row.entity_table),
          entity_id: String(row.entity_id),
          summary: String(row.summary),
          metadata_json: parseJsonSafe<Record<string, unknown>>(
            row.metadata_json,
            {}
          ),
          created_at: String(row.created_at),
          origin_device_id: row.origin_device_id
            ? String(row.origin_device_id)
            : null,
          idempotency_key: row.idempotency_key
            ? String(row.idempotency_key)
            : entry.idempotencyKey,
        });
        if (insErr) throw insErr;
      }
      return;
    }

    case 'system_settings': {
      if (profile.role !== 'supreme_admin') {
        return;
      }
      const rows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT key, value_json, updated_at FROM system_settings WHERE key = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (rows.length === 0) return;
      const row = rows[0];
      const parsedVal = parseJsonSafe<unknown>(row.value_json, row.value_json);
      const { error: setErr } = await supabase.from('system_settings').upsert(
        {
          key: String(row.key),
          value_json: parsedVal,
          updated_at: String(row.updated_at || new Date().toISOString()),
        },
        { onConflict: 'key' }
      );
      if (setErr) throw setErr;
      return;
    }

    case 'patient_verification_events': {
      const rows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM patient_verification_events WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (rows.length === 0) return;
      const row = rows[0];
      const resolvedStaffId = await resolveCloudUserId(
        row.staff_id ? String(row.staff_id) : null
      );
      const facilityId =
        profile.assigned_facility_id ||
        (row.facility_id ? String(row.facility_id) : null);

      const { error: verErr } = await supabase
        .from('patient_verification_events')
        .upsert(
          {
            id: String(row.id),
            patient_id: String(row.patient_id),
            facility_id: facilityId,
            staff_id: resolvedStaffId,
            method: String(row.method || 'NIN / PIN'),
            emergency_reason: row.emergency_reason
              ? String(row.emergency_reason)
              : null,
            verified: Boolean(Number(row.verified ?? 1)),
            verified_at: String(row.verified_at || new Date().toISOString()),
            origin_device_id: row.origin_device_id
              ? String(row.origin_device_id)
              : null,
            idempotency_key: row.idempotency_key
              ? String(row.idempotency_key)
              : entry.idempotencyKey,
          },
          { onConflict: 'id', ignoreDuplicates: true }
        );
      if (verErr) throw verErr;
      return;
    }

    case 'notifications': {
      const rows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM notifications WHERE id = ? LIMIT 1;`,
        [entry.entityId]
      );
      if (rows.length === 0) return;
      const row = rows[0];
      const facilityId =
        profile.assigned_facility_id ||
        (row.facility_id ? String(row.facility_id) : null);
      if (!facilityId) return;

      if (entry.operation === 'status_transition') {
        const { data: remoteNotif } = await supabase
          .from('notifications')
          .select('id')
          .eq('id', entry.entityId)
          .maybeSingle();
        if (remoteNotif) {
          const { error: readErr } = await supabase
            .from('notifications')
            .update({ is_read: true })
            .eq('id', entry.entityId);
          if (readErr) throw readErr;
          return;
        }
      }

      const pid = String(row.patient_id || '');
      if (!pid) return;
      const { data: remotePatient } = await supabase
        .from('patients')
        .select('id')
        .eq('id', pid)
        .maybeSingle();
      if (!remotePatient) {
        return;
      }

      let encId: string | null = row.encounter_id ? String(row.encounter_id) : null;
      if (encId) {
        const { data: remoteEnc } = await supabase
          .from('encounters')
          .select('id')
          .eq('id', encId)
          .maybeSingle();
        if (!remoteEnc) encId = null;
      }

      let refId: string | null = row.referral_id ? String(row.referral_id) : null;
      if (refId) {
        const { data: remoteRef } = await supabase
          .from('referrals')
          .select('id')
          .eq('id', refId)
          .maybeSingle();
        if (!remoteRef) refId = null;
      }

      const { error: notifErr } = await supabase.from('notifications').upsert(
        {
          id: String(row.id),
          facility_id: facilityId,
          kind: String(row.kind || 'lab'),
          patient_id: pid,
          patient_name: String(row.patient_name || ''),
          encounter_id: encId,
          referral_id: refId,
          message: String(row.message || ''),
          is_read: Number(row.is_read) === 1,
          display_time: String(row.display_time || ''),
          created_at: String(row.created_at || new Date().toISOString()),
        },
        { onConflict: 'id' }
      );
      if (notifErr) throw notifErr;
      return;
    }

    case 'device_config': {
      const rows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM device_config WHERE id = 'primary' LIMIT 1;`
      );
      if (rows.length === 0) return;
      const row = rows[0];
      const configured = Number(row.configured) === 1;
      const localFacId = row.facility_id ? String(row.facility_id) : null;
      const isSupreme = profile.role === 'supreme_admin';
      const isFacilityScoped =
        profile.role === 'facility_admin' ||
        ['oc', 'nurse', 'lab', 'pharm', 'asst'].includes(profile.role);

      if (!isSupreme) {
        if (
          !isFacilityScoped ||
          !configured ||
          !profile.assigned_facility_id ||
          (localFacId && localFacId !== profile.assigned_facility_id)
        ) {
          return;
        }
      }

      const targetFacilityId = isSupreme
        ? localFacId
        : profile.assigned_facility_id || localFacId;

      if (targetFacilityId) {
        const { data: remoteFac } = await supabase
          .from('facilities')
          .select('id')
          .eq('id', targetFacilityId)
          .maybeSingle();
        if (!remoteFac) {
          return;
        }
      }

      const fingerprint =
        (row.device_fingerprint ? String(row.device_fingerprint) : '') ||
        (await platformKeyProvider.getOrCreateDeviceFingerprint());
      const nowIso = new Date().toISOString();

      const { error: devErr } = await supabase.from('device_registrations').upsert(
        {
          device_fingerprint: fingerprint,
          facility_id: configured ? targetFacilityId : null,
          configured,
          onboarded_by_user_id: profile.id,
          onboarded_at: row.onboarded_at ? String(row.onboarded_at) : configured ? nowIso : null,
          last_seen_at: nowIso,
          updated_at: String(row.updated_at || nowIso),
        },
        { onConflict: 'device_fingerprint' }
      );
      if (devErr) throw devErr;
      return;
    }

    default: {
      return;
    }
  }
}

async function ensureLocalStatesAndLgas(
  facilities: Record<string, unknown>[],
  surveillance: Record<string, unknown>[]
): Promise<void> {
  if (!supabase) return;
  const neededStateIds = new Set<string>();
  const neededLgaIds = new Set<string>();

  for (const f of facilities) {
    if (f.state_id) neededStateIds.add(String(f.state_id));
    if (f.lga_id) neededLgaIds.add(String(f.lga_id));
  }
  for (const sv of surveillance) {
    if (sv.state_id) neededStateIds.add(String(sv.state_id));
    if (sv.lga_id) neededLgaIds.add(String(sv.lga_id));
  }

  if (neededStateIds.size === 0 && neededLgaIds.size === 0) return;

  const existingStates = new Set(
    (await sqliteClient.query<{ id: string }>(`SELECT id FROM states;`)).map(
      (r) => String(r.id)
    )
  );
  const existingLgas = new Set(
    (await sqliteClient.query<{ id: string }>(`SELECT id FROM lgas;`)).map(
      (r) => String(r.id)
    )
  );

  const missingStates = Array.from(neededStateIds).filter(
    (id) => !existingStates.has(id)
  );
  const missingLgas = Array.from(neededLgaIds).filter(
    (id) => !existingLgas.has(id)
  );

  let fetchedStates: StateRecord[] = [];
  let fetchedLgas: LgaRecord[] = [];

  if (missingStates.length > 0) {
    const { data } = await supabase
      .from('states')
      .select('id, name, code, zone')
      .in('id', missingStates);
    if (data) {
      fetchedStates = data.map((s) => ({
        id: String(s.id),
        name: String(s.name),
        code: String(s.code),
        zone: String(s.zone),
      }));
    }
  }

  if (missingLgas.length > 0) {
    const { data } = await supabase
      .from('lgas')
      .select('id, state_id, name, code')
      .in('id', missingLgas);
    if (data) {
      fetchedLgas = data.map((l) => ({
        id: String(l.id),
        stateId: String(l.state_id),
        name: String(l.name),
        code: String(l.code),
      }));
    }
  }

  if (fetchedStates.length > 0 || fetchedLgas.length > 0) {
    await adminGeoRepository.seedGeographyIfEmpty(
      fetchedStates,
      fetchedLgas,
      []
    );
  }
}

interface PullRpcPayload {
  cursor_used?: string;
  next_cursor?: string;
  facilities?: Record<string, unknown>[];
  patients?: Record<string, unknown>[];
  encounters?: Record<string, unknown>[];
  encounter_amendments?: Record<string, unknown>[];
  encounter_immunizations?: Record<string, unknown>[];
  lab_orders?: Record<string, unknown>[];
  pharmacy_orders?: Record<string, unknown>[];
  referrals?: Record<string, unknown>[];
  surveillance_notifications?: Record<string, unknown>[];
}

async function pullIncrementalChangesForProfile(
  profile: CloudUserProfile
): Promise<{
  pulledCount: number;
  incomingReferrals: CloudSyncResult['incomingReferrals'];
}> {
  if (!supabase) {
    return { pulledCount: 0, incomingReferrals: [] };
  }

  const cursorKey = getCursorKey(profile);
  let cursor = await loadPersistedSyncCursor(cursorKey);
  let totalPulled = 0;
  const incomingReferrals: CloudSyncResult['incomingReferrals'] = [];
  const PAGE_LIMIT = 200;
  const MAX_PAGES = 10;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data: rawPull, error: pullErr } = await supabase.rpc(
      'pull_incremental_changes',
      {
        p_cursor: cursor,
        p_facility_id: profile.assigned_facility_id || null,
        p_limit: PAGE_LIMIT,
      }
    );
    if (pullErr) throw pullErr;

    const pull = (rawPull || {}) as PullRpcPayload;
    const facilities = pull.facilities ?? [];
    const patients = pull.patients ?? [];
    const encounters = pull.encounters ?? [];
    const amendments = pull.encounter_amendments ?? [];
    const immunizations = pull.encounter_immunizations ?? [];
    const labOrders = pull.lab_orders ?? [];
    const pharmacyOrders = pull.pharmacy_orders ?? [];
    const referrals = pull.referrals ?? [];
    const surveillance = pull.surveillance_notifications ?? [];

    const pageItemCount =
      facilities.length +
      patients.length +
      encounters.length +
      amendments.length +
      immunizations.length +
      labOrders.length +
      pharmacyOrders.length +
      referrals.length +
      surveillance.length;

    const nextCursor = pull.next_cursor || cursor;

    if (pageItemCount === 0) {
      await saveSyncState({
        key: cursorKey,
        cursor: nextCursor,
        lastPullAt: new Date().toISOString(),
        status: 'ok',
        error: null,
      });
      break;
    }

    await ensureLocalStatesAndLgas(facilities, surveillance);

    // Fetch child tables in parallel for any parent rows returned on this page
    const labIds = labOrders.map((l) => String(l.id));
    const pharmIds = pharmacyOrders.map((p) => String(p.id));
    const refIds = referrals.map((r) => String(r.id));
    const survIds = surveillance.map((s) => String(s.id));

    const [labItemsRes, pharmItemsRes, refSnapsRes, survHistRes] =
      await Promise.all([
        labIds.length > 0
          ? supabase
              .from('lab_order_items')
              .select('*')
              .in('lab_order_id', labIds)
          : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
        pharmIds.length > 0
          ? supabase
              .from('encounter_medication_orders')
              .select('*')
              .in('pharmacy_order_id', pharmIds)
          : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
        refIds.length > 0
          ? supabase
              .from('referral_clinical_snapshots')
              .select('*')
              .in('referral_id', refIds)
          : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
        survIds.length > 0
          ? supabase
              .from('surveillance_case_history')
              .select('*')
              .in('surveillance_id', survIds)
          : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
      ]);

    const labItems = (labItemsRes.data || []) as Record<string, unknown>[];
    const pharmItems = (pharmItemsRes.data || []) as Record<string, unknown>[];
    const refSnaps = (refSnapsRes.data || []) as Record<string, unknown>[];
    const survHistory = (survHistRes.data || []) as Record<string, unknown>[];

    // Defense-in-depth for Lab & Pharmacy staff: if pulled queue orders reference
    // facilities, patients, or encounters not included in this RPC batch, fetch those
    // exact linked rows under existing RLS policies before writing to SQLite.
    const pulledFacilityIds = new Set(facilities.map((f) => String(f.id)));
    const pulledPatientIds = new Set(patients.map((p) => String(p.id)));
    const pulledEncounterIds = new Set(encounters.map((e) => String(e.id)));
    const queueFacilityIds = new Set<string>();
    const queuePatientIds = new Set<string>();
    const queueEncounterIds = new Set<string>();
    for (const l of labOrders) {
      if (l.facility_id) queueFacilityIds.add(String(l.facility_id));
      if (l.patient_id) queuePatientIds.add(String(l.patient_id));
      if (l.encounter_id) queueEncounterIds.add(String(l.encounter_id));
    }
    for (const ph of pharmacyOrders) {
      if (ph.facility_id) queueFacilityIds.add(String(ph.facility_id));
      if (ph.patient_id) queuePatientIds.add(String(ph.patient_id));
      if (ph.encounter_id) queueEncounterIds.add(String(ph.encounter_id));
    }
    for (const e of encounters) {
      if (e.facility_id) queueFacilityIds.add(String(e.facility_id));
    }

    if (
      queueFacilityIds.size > 0 ||
      queuePatientIds.size > 0 ||
      queueEncounterIds.size > 0
    ) {
      const [localFacilities, localPatients, localEncounters] = await Promise.all([
        queueFacilityIds.size > 0
          ? sqliteClient.query<{ id: string }>(`SELECT id FROM facilities;`)
          : Promise.resolve([] as { id: string }[]),
        queuePatientIds.size > 0
          ? sqliteClient.query<{ id: string }>(`SELECT id FROM patients;`)
          : Promise.resolve([] as { id: string }[]),
        queueEncounterIds.size > 0
          ? sqliteClient.query<{ id: string }>(`SELECT id FROM encounters;`)
          : Promise.resolve([] as { id: string }[]),
      ]);
      const localFacilitySet = new Set(localFacilities.map((r) => String(r.id)));
      const localPatientSet = new Set(localPatients.map((r) => String(r.id)));
      const localEncounterSet = new Set(localEncounters.map((r) => String(r.id)));

      const missingFacilityIds = Array.from(queueFacilityIds).filter(
        (id) => !pulledFacilityIds.has(id) && !localFacilitySet.has(id)
      );
      const missingPatientIds = Array.from(queuePatientIds).filter(
        (id) => !pulledPatientIds.has(id) && !localPatientSet.has(id)
      );
      const missingEncounterIds = Array.from(queueEncounterIds).filter(
        (id) => !pulledEncounterIds.has(id) && !localEncounterSet.has(id)
      );

      if (
        missingFacilityIds.length > 0 ||
        missingPatientIds.length > 0 ||
        missingEncounterIds.length > 0
      ) {
        const [extraFacilitiesRes, extraPatientsRes, extraEncountersRes] =
          await Promise.all([
            missingFacilityIds.length > 0
              ? supabase
                  .from('facilities')
                  .select('*')
                  .in('id', missingFacilityIds)
              : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
            missingPatientIds.length > 0
              ? supabase
                  .from('patients')
                  .select('*')
                  .in('id', missingPatientIds)
                  .is('deleted_at', null)
              : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
            missingEncounterIds.length > 0
              ? supabase
                  .from('encounters')
                  .select('*')
                  .in('id', missingEncounterIds)
                  .is('deleted_at', null)
              : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
          ]);

        const newlyFetchedFacilities: Record<string, unknown>[] = [];
        for (const ef of (extraFacilitiesRes.data || []) as Record<string, unknown>[]) {
          const eid = String(ef.id);
          if (!pulledFacilityIds.has(eid)) {
            facilities.push(ef);
            newlyFetchedFacilities.push(ef);
            pulledFacilityIds.add(eid);
          }
        }
        if (newlyFetchedFacilities.length > 0) {
          await ensureLocalStatesAndLgas(newlyFetchedFacilities, []);
        }
        for (const ep of (extraPatientsRes.data || []) as Record<string, unknown>[]) {
          const eid = String(ep.id);
          if (!pulledPatientIds.has(eid)) {
            patients.push(ep);
            pulledPatientIds.add(eid);
          }
        }
        for (const ee of (extraEncountersRes.data || []) as Record<string, unknown>[]) {
          const eid = String(ee.id);
          if (!pulledEncounterIds.has(eid)) {
            encounters.push(ee);
            pulledEncounterIds.add(eid);
          }
        }
      }
    }

    const nowIso = new Date().toISOString();

    await sqliteClient.withTransaction(async (tx) => {
      const dirtyRows = await tx.query<{
        entity_table: string;
        entity_id: string;
      }>(
        `SELECT entity_table, entity_id FROM local_sync_outbox WHERE status IN ('pending', 'in_flight');`
      );
      const isDirty = (table: string, id: string) =>
        dirtyRows.some(
          (d) => d.entity_table === table && d.entity_id === id
        );

      const knownStateIds = new Set(
        (await tx.query<{ id: string }>(`SELECT id FROM states;`)).map((r) =>
          String(r.id)
        )
      );
      const knownLgaIds = new Set(
        (await tx.query<{ id: string }>(`SELECT id FROM lgas;`)).map((r) =>
          String(r.id)
        )
      );
      const knownFacIds = new Set(
        (await tx.query<{ id: string }>(`SELECT id FROM facilities;`)).map(
          (r) => String(r.id)
        )
      );

      for (const f of facilities) {
        const fid = String(f.id);
        if (isDirty('facilities', fid)) continue;
        const stId = String(f.state_id);
        const lgaId = String(f.lga_id);
        if (!knownStateIds.has(stId) || !knownLgaIds.has(lgaId)) continue;

        await tx.run(
          `INSERT INTO facilities (
            id, code, name, type, custom_type_label, state_id, state_name,
            lga_id, lga_name, ward, address, status, admin_name, admin_email,
            is_sample, client_updated_at, server_updated_at, sync_version, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
            admin_name = excluded.admin_name,
            admin_email = excluded.admin_email,
            client_updated_at = excluded.client_updated_at,
            server_updated_at = excluded.server_updated_at,
            sync_version = excluded.sync_version,
            deleted_at = excluded.deleted_at;`,
          [
            fid,
            String(f.code),
            String(f.name),
            String(f.type || 'PHC') as Facility['type'],
            f.custom_type_label ? String(f.custom_type_label) : null,
            stId,
            String(f.state_name || ''),
            lgaId,
            String(f.lga_name || ''),
            String(f.ward || ''),
            String(f.address || ''),
            String(f.status || 'Active'),
            f.admin_name ? String(f.admin_name) : null,
            f.admin_email ? String(f.admin_email) : null,
            f.is_sample ? 1 : 0,
            String(f.client_updated_at || nowIso),
            f.server_updated_at ? String(f.server_updated_at) : nowIso,
            Number(f.sync_version ?? 1),
            f.deleted_at ? String(f.deleted_at) : null,
          ]
        );
        knownFacIds.add(fid);
      }

      // Pass 1: Patients without linked_mother_id (avoids mother-child ordering FK issues)
      const deferredMotherLinks: Array<{ id: string; motherId: string }> = [];
      const knownPatientIds = new Set(
        (await tx.query<{ id: string }>(`SELECT id FROM patients;`)).map((r) =>
          String(r.id)
        )
      );

      for (const p of patients) {
        const pid = String(p.id);
        if (isDirty('patients', pid)) continue;

        const originFacId =
          p.origin_facility_id && knownFacIds.has(String(p.origin_facility_id))
            ? String(p.origin_facility_id)
            : null;
        if (p.linked_mother_id) {
          deferredMotherLinks.push({
            id: pid,
            motherId: String(p.linked_mother_id),
          });
        }

        await tx.run(
          `INSERT INTO patients (
            id, legacy_patient_code, short_id, short_id_status, origin_facility_id,
            linked_mother_id, full_name, sex, age_label, dob, phone, ward, address,
            allergies, blood_group, avatar_url, id_verified, nin_verification_status,
            created_by_id, created_at, client_updated_at, server_updated_at,
            sync_version, origin_device_id, idempotency_key, deleted_at
          ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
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
            avatar_url = COALESCE(excluded.avatar_url, patients.avatar_url),
            id_verified = excluded.id_verified,
            nin_verification_status = excluded.nin_verification_status,
            client_updated_at = excluded.client_updated_at,
            server_updated_at = excluded.server_updated_at,
            sync_version = excluded.sync_version,
            deleted_at = excluded.deleted_at;`,
          [
            pid,
            p.legacy_patient_code ? String(p.legacy_patient_code) : null,
            String(p.short_id),
            String(p.short_id_status || 'confirmed'),
            originFacId,
            String(p.full_name),
            String(p.sex),
            String(p.age_label),
            p.dob ? String(p.dob) : null,
            p.phone ? String(p.phone) : null,
            p.ward ? String(p.ward) : null,
            p.address ? String(p.address) : null,
            String(p.allergies ?? ''),
            String(p.blood_group ?? 'Unknown'),
            p.avatar_url ? String(p.avatar_url) : null,
            p.id_verified ? String(p.id_verified) : null,
            String(p.nin_verification_status || 'unverified'),
            p.created_by_id ? String(p.created_by_id) : null,
            String(p.created_at || nowIso),
            String(p.client_updated_at || nowIso),
            p.server_updated_at ? String(p.server_updated_at) : nowIso,
            Number(p.sync_version ?? 1),
            p.origin_device_id ? String(p.origin_device_id) : null,
            p.idempotency_key ? String(p.idempotency_key) : null,
            p.deleted_at ? String(p.deleted_at) : null,
          ]
        );
        knownPatientIds.add(pid);

        if (p.nin_masked && !isDirty('patient_sensitive_identifiers', pid)) {
          await tx.run(
            `INSERT INTO patient_sensitive_local (
              patient_id, nin_masked, nin_updated_at, updated_at
            ) VALUES (?, ?, ?, ?)
            ON CONFLICT(patient_id) DO UPDATE SET
              nin_masked = excluded.nin_masked,
              nin_updated_at = COALESCE(excluded.nin_updated_at, patient_sensitive_local.nin_updated_at),
              updated_at = excluded.updated_at;`,
            [
              pid,
              String(p.nin_masked),
              p.nin_updated_at ? String(p.nin_updated_at) : nowIso,
              nowIso,
            ]
          );
        }
      }

      // Pass 2: Link mothers where mother exists locally
      for (const link of deferredMotherLinks) {
        if (knownPatientIds.has(link.motherId)) {
          await tx.run(
            `UPDATE patients SET linked_mother_id = ? WHERE id = ?;`,
            [link.motherId, link.id]
          );
        }
      }

      // Encounters
      for (const e of encounters) {
        const eid = String(e.id);
        const pid = String(e.patient_id);
        const fid = String(e.facility_id);
        if (isDirty('encounters', eid)) continue;
        if (!knownPatientIds.has(pid) || !knownFacIds.has(fid)) continue;

        const existingLocal = await tx.query<{ workflow_status: string }>(
          `SELECT workflow_status FROM encounters WHERE id = ? LIMIT 1;`,
          [eid]
        );
        if (
          existingLocal.length > 0 &&
          existingLocal[0].workflow_status === 'completed' &&
          e.workflow_status === 'open'
        ) {
          // Never downgrade completed encounter to open
          continue;
        }

        await tx.run(
          `INSERT INTO encounters (
            id, legacy_uid, patient_id, facility_id, encounter_type, occurred_at,
            display_time, recorded_by_id, recorded_by_name, complaint, labs_json,
            results_json, diagnosis, diagnosis_method, rx_json, newborn_rx_json,
            rx_status_summary, outcome, notes, workflow_status, stage, bypass_reason,
            clinical_details_json, synced, client_updated_at, server_updated_at,
            sync_version, origin_device_id, idempotency_key, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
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
            synced = 1,
            client_updated_at = excluded.client_updated_at,
            server_updated_at = excluded.server_updated_at,
            sync_version = excluded.sync_version,
            deleted_at = excluded.deleted_at;`,
          [
            eid,
            e.legacy_uid ? String(e.legacy_uid) : null,
            pid,
            fid,
            String(e.encounter_type),
            String(e.occurred_at || nowIso),
            String(e.display_time || ''),
            e.recorded_by_id ? String(e.recorded_by_id) : null,
            String(e.recorded_by_name || ''),
            String(e.complaint ?? ''),
            JSON.stringify(parseJsonSafe<string[]>(e.labs_json, [])),
            JSON.stringify(parseJsonSafe<string[]>(e.results_json, [])),
            String(e.diagnosis ?? ''),
            String(e.diagnosis_method ?? 'Confirmed by laboratory'),
            JSON.stringify(parseJsonSafe<string[]>(e.rx_json, [])),
            JSON.stringify(parseJsonSafe<string[]>(e.newborn_rx_json, [])),
            String(e.rx_status_summary ?? ''),
            String(e.outcome ?? ''),
            String(e.notes ?? ''),
            String(e.workflow_status || 'completed'),
            Number(e.stage ?? 2),
            e.bypass_reason ? String(e.bypass_reason) : null,
            JSON.stringify(
              parseJsonSafe<Record<string, unknown>>(
                e.clinical_details_json,
                {}
              )
            ),
            String(e.client_updated_at || nowIso),
            e.server_updated_at ? String(e.server_updated_at) : nowIso,
            Number(e.sync_version ?? 1),
            e.origin_device_id ? String(e.origin_device_id) : null,
            e.idempotency_key ? String(e.idempotency_key) : null,
            e.deleted_at ? String(e.deleted_at) : null,
          ]
        );
      }

      const knownEncIds = new Set(
        (await tx.query<{ id: string }>(`SELECT id FROM encounters;`)).map(
          (r) => String(r.id)
        )
      );

      for (const im of immunizations) {
        const eid = String(im.encounter_id);
        const pid = String(im.patient_id);
        const fid = String(im.facility_id);
        if (
          !knownEncIds.has(eid) ||
          !knownPatientIds.has(pid) ||
          !knownFacIds.has(fid)
        ) {
          continue;
        }
        await tx.run(
          `INSERT INTO encounter_immunizations (
            id, encounter_id, patient_id, facility_id, vaccine_name, age_stage, status, administered_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(encounter_id, vaccine_name) DO UPDATE SET
            status = excluded.status,
            administered_at = excluded.administered_at;`,
          [
            String(im.id),
            eid,
            pid,
            fid,
            String(im.vaccine_name),
            im.age_stage ? String(im.age_stage) : null,
            String(im.status),
            String(im.administered_at),
          ]
        );
      }

      for (const a of amendments) {
        const eid = String(a.encounter_id);
        if (!knownEncIds.has(eid)) continue;
        await tx.run(
          `INSERT INTO encounter_amendments (
            id, encounter_id, amended_by_id, amended_by_name, field_name,
            previous_value_json, new_value_json, amendment_reason, created_at,
            origin_device_id, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING;`,
          [
            String(a.id),
            eid,
            a.amended_by_id ? String(a.amended_by_id) : null,
            String(a.amended_by_name || ''),
            String(a.field_name),
            JSON.stringify(a.previous_value_json ?? null),
            JSON.stringify(a.new_value_json ?? null),
            String(a.amendment_reason || ''),
            String(a.created_at || nowIso),
            a.origin_device_id ? String(a.origin_device_id) : null,
            a.idempotency_key ? String(a.idempotency_key) : null,
          ]
        );
      }

      const knownLabOrderIds = new Set(
        (await tx.query<{ id: string }>(`SELECT id FROM lab_orders;`)).map((r) =>
          String(r.id)
        )
      );

      for (const l of labOrders) {
        const lid = String(l.id);
        const pid = String(l.patient_id);
        const fid = String(l.facility_id);
        if (isDirty('lab_orders', lid)) continue;
        if (!knownPatientIds.has(pid) || !knownFacIds.has(fid)) continue;
        const eid =
          l.encounter_id && knownEncIds.has(String(l.encounter_id))
            ? String(l.encounter_id)
            : null;

        await tx.run(
          `INSERT INTO lab_orders (
            id, legacy_uid, encounter_id, patient_id, patient_name, facility_id,
            tests_summary, status, ordered_at, display_created_at, completed_at,
            completed_by_id, client_updated_at, server_updated_at, sync_version, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            encounter_id = COALESCE(excluded.encounter_id, lab_orders.encounter_id),
            status = excluded.status,
            completed_at = excluded.completed_at,
            completed_by_id = excluded.completed_by_id,
            client_updated_at = excluded.client_updated_at,
            server_updated_at = excluded.server_updated_at,
            sync_version = excluded.sync_version;`,
          [
            lid,
            l.legacy_uid ? String(l.legacy_uid) : null,
            eid,
            pid,
            String(l.patient_name || ''),
            fid,
            String(l.tests_summary || ''),
            String(l.status || 'Pending'),
            String(l.ordered_at || nowIso),
            String(l.display_created_at || ''),
            l.completed_at ? String(l.completed_at) : null,
            l.completed_by_id ? String(l.completed_by_id) : null,
            String(l.client_updated_at || nowIso),
            l.server_updated_at ? String(l.server_updated_at) : nowIso,
            Number(l.sync_version ?? 1),
            l.idempotency_key ? String(l.idempotency_key) : null,
          ]
        );
        knownLabOrderIds.add(lid);
      }

      for (const it of labItems) {
        const lid = String(it.lab_order_id);
        if (isDirty('lab_orders', lid) || !knownLabOrderIds.has(lid)) continue;
        await tx.run(
          `INSERT INTO lab_order_items (
            id, lab_order_id, test_name, result_status, result_value, recorded_at
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            result_status = excluded.result_status,
            result_value = excluded.result_value,
            recorded_at = excluded.recorded_at;`,
          [
            String(it.id),
            lid,
            String(it.test_name),
            it.result_status ? String(it.result_status) : null,
            it.result_value ? String(it.result_value) : null,
            it.recorded_at ? String(it.recorded_at) : null,
          ]
        );
      }

      const knownPharmOrderIds = new Set(
        (await tx.query<{ id: string }>(`SELECT id FROM pharmacy_orders;`)).map((r) =>
          String(r.id)
        )
      );

      for (const ph of pharmacyOrders) {
        const phId = String(ph.id);
        const pid = String(ph.patient_id);
        const fid = String(ph.facility_id);
        if (isDirty('pharmacy_orders', phId)) continue;
        if (!knownPatientIds.has(pid) || !knownFacIds.has(fid)) continue;
        const eid =
          ph.encounter_id && knownEncIds.has(String(ph.encounter_id))
            ? String(ph.encounter_id)
            : null;

        await tx.run(
          `INSERT INTO pharmacy_orders (
            id, legacy_uid, encounter_id, patient_id, patient_name, facility_id,
            target_recipient, meds_summary, status, ordered_at, display_created_at,
            dispensed_at, dispensed_by_id, client_updated_at, server_updated_at,
            sync_version, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            encounter_id = COALESCE(excluded.encounter_id, pharmacy_orders.encounter_id),
            status = excluded.status,
            dispensed_at = excluded.dispensed_at,
            dispensed_by_id = excluded.dispensed_by_id,
            client_updated_at = excluded.client_updated_at,
            server_updated_at = excluded.server_updated_at,
            sync_version = excluded.sync_version;`,
          [
            phId,
            ph.legacy_uid ? String(ph.legacy_uid) : null,
            eid,
            pid,
            String(ph.patient_name || ''),
            fid,
            String(ph.target_recipient || 'patient'),
            String(ph.meds_summary || ''),
            String(ph.status || 'Pending'),
            String(ph.ordered_at || nowIso),
            String(ph.display_created_at || ''),
            ph.dispensed_at ? String(ph.dispensed_at) : null,
            ph.dispensed_by_id ? String(ph.dispensed_by_id) : null,
            String(ph.client_updated_at || nowIso),
            ph.server_updated_at ? String(ph.server_updated_at) : nowIso,
            Number(ph.sync_version ?? 1),
            ph.idempotency_key ? String(ph.idempotency_key) : null,
          ]
        );
        knownPharmOrderIds.add(phId);
      }

      for (const m of pharmItems) {
        const phId = String(m.pharmacy_order_id);
        if (isDirty('pharmacy_orders', phId) || !knownPharmOrderIds.has(phId)) continue;
        const eid =
          m.encounter_id && knownEncIds.has(String(m.encounter_id))
            ? String(m.encounter_id)
            : null;
        await tx.run(
          `INSERT INTO encounter_medication_orders (
            id, pharmacy_order_id, encounter_id, source, recipient, drug_name,
            strength, dose, route, frequency, duration, quantity, instructions,
            display_label, dispensing_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            dispensing_status = excluded.dispensing_status;`,
          [
            String(m.id),
            phId,
            eid,
            String(m.source || 'catalogue'),
            String(m.recipient || 'patient'),
            String(m.drug_name || ''),
            m.strength ? String(m.strength) : null,
            m.dose ? String(m.dose) : null,
            m.route ? String(m.route) : null,
            m.frequency ? String(m.frequency) : null,
            m.duration ? String(m.duration) : null,
            m.quantity ? String(m.quantity) : null,
            m.instructions ? String(m.instructions) : null,
            String(m.display_label || ''),
            m.dispensing_status ? String(m.dispensing_status) : null,
          ]
        );
      }

      for (const r of referrals) {
        const rid = String(r.id);
        const pid = String(r.patient_id);
        const fromId = String(r.from_facility_id);
        const toId = String(r.to_facility_id);
        if (isDirty('referrals', rid)) continue;
        if (
          !knownPatientIds.has(pid) ||
          !knownFacIds.has(fromId) ||
          !knownFacIds.has(toId)
        ) {
          continue;
        }

        const existingLocal = await tx.query<{ status: string }>(
          `SELECT status FROM referrals WHERE id = ? LIMIT 1;`,
          [rid]
        );
        const remoteStatus = String(r.status || 'Queued') as Referral['status'];
        if (existingLocal.length > 0) {
          const localStatus = String(existingLocal[0].status) as Referral['status'];
          if (
            (REFERRAL_STATUS_RANK[remoteStatus] ?? 0) <
            (REFERRAL_STATUS_RANK[localStatus] ?? 0)
          ) {
            continue;
          }
        } else if (
          profile.assigned_facility_id &&
          toId === profile.assigned_facility_id
        ) {
          incomingReferrals.push({
            id: rid,
            patientId: pid,
            patientName: String(r.patient_name || ''),
            fromFacilityName: String(r.from_facility_name || ''),
            urgency: String(r.urgency || 'Routine'),
          });
          await tx.run(
            `INSERT INTO notifications (
              id, facility_id, kind, patient_id, patient_name, referral_id,
              message, is_read, display_time, created_at
            ) VALUES (?, ?, 'ref', ?, ?, ?, ?, 0, ?, ?)
            ON CONFLICT(id) DO NOTHING;`,
            [
              `ref-notif-${rid}`,
              profile.assigned_facility_id,
              pid,
              String(r.patient_name || ''),
              rid,
              `Incoming ${String(r.urgency || 'Routine')} referral for ${String(r.patient_name || '')} from ${String(r.from_facility_name || '')}`,
              String(r.display_time || 'Just now'),
              nowIso,
            ]
          );
        }

        const originEncId =
          r.origin_encounter_id && knownEncIds.has(String(r.origin_encounter_id))
            ? String(r.origin_encounter_id)
            : null;

        await tx.run(
          `INSERT INTO referrals (
            id, referral_code, patient_id, patient_name, origin_encounter_id,
            from_facility_id, from_facility_name, to_facility_id, to_facility_name,
            reason, urgency, treatment_given, summary_lines_json, status, display_time,
            feedback, auto_accept_prompted, accepted_at, completed_at, created_at,
            client_updated_at, server_updated_at, sync_version, origin_device_id, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            feedback = excluded.feedback,
            auto_accept_prompted = excluded.auto_accept_prompted,
            accepted_at = COALESCE(excluded.accepted_at, referrals.accepted_at),
            completed_at = COALESCE(excluded.completed_at, referrals.completed_at),
            client_updated_at = excluded.client_updated_at,
            server_updated_at = excluded.server_updated_at,
            sync_version = excluded.sync_version;`,
          [
            rid,
            String(r.referral_code),
            pid,
            String(r.patient_name || ''),
            originEncId,
            fromId,
            String(r.from_facility_name || ''),
            toId,
            String(r.to_facility_name || ''),
            String(r.reason || ''),
            String(r.urgency || 'Routine'),
            String(r.treatment_given ?? ''),
            JSON.stringify(parseJsonSafe<string[]>(r.summary_lines_json, [])),
            remoteStatus,
            String(r.display_time || ''),
            String(r.feedback ?? ''),
            r.auto_accept_prompted ? 1 : 0,
            r.accepted_at ? String(r.accepted_at) : null,
            r.completed_at ? String(r.completed_at) : null,
            String(r.created_at || nowIso),
            String(r.client_updated_at || nowIso),
            r.server_updated_at ? String(r.server_updated_at) : nowIso,
            Number(r.sync_version ?? 1),
            r.origin_device_id ? String(r.origin_device_id) : null,
            r.idempotency_key ? String(r.idempotency_key) : null,
          ]
        );
      }

      for (const sn of refSnaps) {
        const rid = String(sn.referral_id);
        if (isDirty('referrals', rid)) continue;
        await tx.run(
          `INSERT INTO referral_clinical_snapshots (
            referral_id, patient_short_id, patient_name, sex, age_label,
            blood_group, allergies, clinical_summary_json, captured_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(referral_id) DO NOTHING;`,
          [
            rid,
            String(sn.patient_short_id || ''),
            String(sn.patient_name || ''),
            String(sn.sex || ''),
            String(sn.age_label || ''),
            String(sn.blood_group || 'Unknown'),
            String(sn.allergies ?? ''),
            JSON.stringify(
              parseJsonSafe<Record<string, unknown>>(
                sn.clinical_summary_json,
                {}
              )
            ),
            String(sn.captured_at || nowIso),
          ]
        );
      }

      for (const sv of surveillance) {
        const svId = String(sv.id);
        const fid = String(sv.facility_id);
        const lgaId = String(sv.lga_id);
        const stId = String(sv.state_id);
        if (isDirty('surveillance_notifications', svId)) continue;
        if (
          !knownFacIds.has(fid) ||
          !knownLgaIds.has(lgaId) ||
          !knownStateIds.has(stId)
        ) {
          continue;
        }
        const pid =
          sv.patient_id && knownPatientIds.has(String(sv.patient_id))
            ? String(sv.patient_id)
            : null;

        await tx.run(
          `INSERT INTO surveillance_notifications (
            id, disease, onset_date, reported_at, facility_id, lga_id, state_id,
            patient_id, patient_label, age_group, sex, symptoms_json, sample_taken,
            lab_result, case_classification, investigation_status, confirmation_status,
            is_new_alert, reported_by, notes, is_sample_data, client_updated_at,
            server_updated_at, sync_version, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            lab_result = excluded.lab_result,
            case_classification = excluded.case_classification,
            investigation_status = excluded.investigation_status,
            confirmation_status = excluded.confirmation_status,
            is_new_alert = excluded.is_new_alert,
            notes = excluded.notes,
            client_updated_at = excluded.client_updated_at,
            server_updated_at = excluded.server_updated_at,
            sync_version = excluded.sync_version;`,
          [
            svId,
            String(sv.disease),
            String(sv.onset_date),
            String(sv.reported_at || nowIso),
            fid,
            lgaId,
            stId,
            pid,
            String(sv.patient_label || ''),
            String(sv.age_group || ''),
            String(sv.sex || ''),
            JSON.stringify(parseJsonSafe<string[]>(sv.symptoms_json, [])),
            String(sv.sample_taken || 'No'),
            sv.lab_result ? String(sv.lab_result) : null,
            String(sv.case_classification || 'Suspected'),
            String(sv.investigation_status || 'Pending Investigation'),
            String(sv.confirmation_status || 'Pending Lab'),
            sv.is_new_alert ? 1 : 0,
            String(sv.reported_by || ''),
            String(sv.notes ?? ''),
            sv.is_sample_data ? 1 : 0,
            String(sv.client_updated_at || nowIso),
            sv.server_updated_at ? String(sv.server_updated_at) : nowIso,
            Number(sv.sync_version ?? 1),
            sv.idempotency_key ? String(sv.idempotency_key) : null,
          ]
        );
      }

      for (const h of survHistory) {
        const svId = String(h.surveillance_id);
        if (isDirty('surveillance_notifications', svId)) continue;
        await tx.run(
          `INSERT INTO surveillance_case_history (
            id, surveillance_id, occurred_at, actor_label, action
          ) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING;`,
          [
            String(h.id),
            svId,
            String(h.occurred_at || ''),
            String(h.actor_label || ''),
            String(h.action || ''),
          ]
        );
      }
    });

    totalPulled += pageItemCount;
    await saveSyncState({
      key: cursorKey,
      cursor: nextCursor,
      lastPullAt: nowIso,
      status: 'ok',
      error: null,
    });

    const hitPageLimit =
      facilities.length >= PAGE_LIMIT ||
      patients.length >= PAGE_LIMIT ||
      encounters.length >= PAGE_LIMIT ||
      amendments.length >= PAGE_LIMIT ||
      immunizations.length >= PAGE_LIMIT ||
      labOrders.length >= PAGE_LIMIT ||
      pharmacyOrders.length >= PAGE_LIMIT ||
      referrals.length >= PAGE_LIMIT ||
      surveillance.length >= PAGE_LIMIT;

    if (!hitPageLimit || nextCursor === cursor) {
      break;
    }
    cursor = nextCursor;
  }

  return { pulledCount: totalPulled, incomingReferrals };
}

interface ProtectNinEdgeResult {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  conflict?: boolean;
  match?: NinConflictMatch | null;
  ninMasked?: string;
  vaulted?: boolean;
  unavailable?: boolean;
}

async function invokeProtectPatientNin(
  body:
    | { action: 'lookup'; nin: string; excludePatientId?: string }
    | { action: 'protect_and_save'; patientId: string; nin: string }
): Promise<ProtectNinEdgeResult> {
  if (!supabase) {
    return {
      ok: false,
      status: 0,
      unavailable: true,
      error: 'Supabase not configured.',
    };
  }

  let accessToken = await getFreshSupabaseAccessToken(false);
  if (!accessToken) {
    return {
      ok: false,
      status: 401,
      error: 'Active Supabase session required for protected NIN lookup.',
    };
  }

  const invokeOnce = (token: string) =>
    supabase!.functions.invoke('protect-patient-nin', {
      body,
      headers: { Authorization: `Bearer ${token}` },
    });

  let { data, error } = await invokeOnce(accessToken);

  if (error) {
    const ctxStatus = (error as { context?: { status?: number } }).context?.status;
    const errMsg = (error.message || '').toLowerCase();
    const isTransportErr =
      error.name === 'FunctionsFetchError' ||
      errMsg.includes('failed to send a request to the edge function') ||
      errMsg.includes('failed to fetch');
    if (
      (isTransportErr && (typeof navigator === 'undefined' || navigator.onLine !== false)) ||
      ctxStatus === 401
    ) {
      if (isTransportErr) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
      const refreshed = await getFreshSupabaseAccessToken(ctxStatus === 401);
      if (refreshed) {
        accessToken = refreshed;
        const retryRes = await invokeOnce(accessToken);
        data = retryRes.data;
        error = retryRes.error;
      }
    }
  }

  if (!error && data && typeof data === 'object') {
    const parsed = data as Record<string, unknown>;
    return {
      ok: Boolean(parsed.ok),
      status: 200,
      code: parsed.code ? String(parsed.code) : undefined,
      error: parsed.error ? String(parsed.error) : undefined,
      conflict: Boolean(parsed.conflict),
      match: (parsed.match as NinConflictMatch | null | undefined) ?? null,
      ninMasked: parsed.ninMasked ? String(parsed.ninMasked) : undefined,
      vaulted: Boolean(parsed.vaulted),
    };
  }

  let status = 0;
  let parsedBody: Record<string, unknown> | null = null;
  const ctx = (
    error as {
      context?: { status?: number; json?: () => Promise<unknown> };
    } | null
  )?.context;
  if (ctx) {
    if (typeof ctx.status === 'number') status = ctx.status;
    if (typeof ctx.json === 'function') {
      try {
        parsedBody = (await ctx.json()) as Record<string, unknown>;
      } catch {
        // Ignore non-JSON error body
      }
    }
  }

  const code = parsedBody?.code ? String(parsedBody.code) : undefined;
  const msg =
    (parsedBody?.error ? String(parsedBody.error) : null) ||
    error?.message ||
    'Unable to reach server NIN protection service.';

  const isUnavailable =
    status === 0 ||
    status === 404 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    code === 'NIN_VAULT_NOT_CONFIGURED' ||
    msg.toLowerCase().includes('failed to send a request to the edge function');

  return {
    ok: false,
    status,
    code,
    error: msg,
    conflict: status === 409 || code === '23505' || Boolean(parsedBody?.conflict),
    match: (parsedBody?.match as NinConflictMatch | null | undefined) ?? null,
    unavailable: isUnavailable,
  };
}

async function syncPatientSensitiveNin(patientId: string): Promise<void> {
  if (!supabase) return;
  const sensRows = await sqliteClient.query<Record<string, unknown>>(
    `SELECT nin_masked, nin_local_encrypted, nin_blind_hash
       FROM patient_sensitive_local
      WHERE patient_id = ? LIMIT 1;`,
    [patientId]
  );
  if (sensRows.length === 0) return;
  const sens = sensRows[0];
  const rawLocalNin = sens.nin_local_encrypted
    ? normalizeNin(String(sens.nin_local_encrypted))
    : '';

  if (isValidNin(rawLocalNin)) {
    const edgeRes = await invokeProtectPatientNin({
      action: 'protect_and_save',
      patientId,
      nin: rawLocalNin,
    });

    if (edgeRes.ok && edgeRes.vaulted) {
      await patientRepository.markLocalNinVaulted(patientId, edgeRes.ninMasked);
      return;
    }

    if (edgeRes.conflict || edgeRes.code === '23505' || edgeRes.status === 409) {
      const conflictErr = new Error(
        edgeRes.error || 'This NIN is already associated with another MaKSET patient.'
      ) as Error & { code?: string; status?: number };
      conflictErr.code = '23505';
      conflictErr.status = 409;
      throw conflictErr;
    }

    const retryErr = new Error(
      edgeRes.error ||
        'Server NIN protection service is temporarily unavailable; will retry automatically.'
    ) as Error & { code?: string; status?: number };
    retryErr.status = edgeRes.unavailable ? 503 : edgeRes.status || 503;
    if (edgeRes.code && !edgeRes.unavailable) {
      retryErr.code = edgeRes.code;
    }
    throw retryErr;
  }
}

export async function checkNinBlindHashAcrossFacilities(
  rawNin: string,
  excludePatientId?: string
): Promise<{
  conflict: boolean;
  source?: 'local' | 'cloud';
  match: NinConflictMatch | null;
  checkedCloud: boolean;
}> {
  const cleanNin = normalizeNin(rawNin);
  if (!isValidNin(cleanNin)) {
    return { conflict: false, match: null, checkedCloud: false };
  }

  const localMatch = await patientRepository.findLocalNinConflict(
    cleanNin,
    excludePatientId
  );
  if (localMatch) {
    return {
      conflict: true,
      source: 'local',
      match: {
        ...localMatch,
        shortIdStatus: localMatch.shortIdStatus || 'confirmed',
      },
      checkedCloud: false,
    };
  }

  if (
    !isSupabaseConfigured ||
    !supabase ||
    (typeof navigator !== 'undefined' && !navigator.onLine)
  ) {
    return { conflict: false, match: null, checkedCloud: false };
  }

  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user?.id) {
      return { conflict: false, match: null, checkedCloud: false };
    }

    const edgeRes = await invokeProtectPatientNin({
      action: 'lookup',
      nin: cleanNin,
      excludePatientId,
    });

    if (edgeRes.ok) {
      return {
        conflict: Boolean(edgeRes.conflict),
        source: edgeRes.conflict ? 'cloud' : undefined,
        match: edgeRes.match || null,
        checkedCloud: true,
      };
    }

    return { conflict: false, match: null, checkedCloud: false };
  } catch {
    return { conflict: false, match: null, checkedCloud: false };
  }
}

export async function hydratePatientLongitudinalFromCloud(
  patientId: string
): Promise<{ ok: boolean; patientId?: string; error?: string }> {
  if (!isSupabaseConfigured || !supabase || !patientId) {
    return { ok: false, error: 'Cloud lookup unavailable offline.' };
  }

  try {
    const { data, error } = await supabase.rpc('get_patient_longitudinal_record', {
      p_patient_id: patientId,
    });
    if (error) {
      return { ok: false, error: error.message };
    }

    const payload = (data || {}) as {
      patient?: Record<string, unknown> | null;
      encounters?: Record<string, unknown>[];
      amendments?: Record<string, unknown>[];
      immunizations?: Record<string, unknown>[];
    };
    const p = payload.patient;
    if (!p || !p.id) {
      return { ok: false, error: 'Matched patient record not accessible.' };
    }

    const encounters = payload.encounters || [];
    const amendments = payload.amendments || [];
    const immunizations = payload.immunizations || [];

    const neededFacilityIds = new Set<string>();
    if (p.origin_facility_id) neededFacilityIds.add(String(p.origin_facility_id));
    for (const e of encounters) {
      if (e.facility_id) neededFacilityIds.add(String(e.facility_id));
    }

    const localFacIds = new Set(
      (await sqliteClient.query<{ id: string }>(`SELECT id FROM facilities;`)).map((r) =>
        String(r.id)
      )
    );
    const missingFacIds = Array.from(neededFacilityIds).filter((id) => !localFacIds.has(id));
    if (missingFacIds.length > 0) {
      const { data: facData } = await supabase
        .from('facilities')
        .select('*')
        .in('id', missingFacIds);
      if (facData && facData.length > 0) {
        await ensureLocalStatesAndLgas(facData as Record<string, unknown>[], []);
        const mappedFacilities: Facility[] = facData.map((r) => ({
          id: String(r.id),
          code: String(r.code),
          name: String(r.name),
          type: (r.type as Facility['type']) || 'PHC',
          customTypeLabel: r.custom_type_label ? String(r.custom_type_label) : undefined,
          stateId: String(r.state_id),
          stateName: String(r.state_name || ''),
          lgaId: String(r.lga_id),
          lga: String(r.lga_name || ''),
          ward: String(r.ward || 'Central Ward'),
          address: String(r.address || ''),
          status: (r.status as Facility['status']) || 'Active',
          adminName: r.admin_name ? String(r.admin_name) : undefined,
          adminEmail: r.admin_email ? String(r.admin_email) : undefined,
          isSample: Boolean(r.is_sample),
        }));
        await adminGeoRepository.seedGeographyIfEmpty([], [], mappedFacilities);
      }
    }

    const nowIso = new Date().toISOString();
    const pid = String(p.id);

    await sqliteClient.withTransaction(async (tx) => {
      const knownFacIds = new Set(
        (await tx.query<{ id: string }>(`SELECT id FROM facilities;`)).map((r) =>
          String(r.id)
        )
      );
      const originFacId =
        p.origin_facility_id && knownFacIds.has(String(p.origin_facility_id))
          ? String(p.origin_facility_id)
          : null;

      await tx.run(
        `INSERT INTO patients (
          id, legacy_patient_code, short_id, short_id_status, origin_facility_id,
          linked_mother_id, full_name, sex, age_label, dob, phone, ward, address,
          allergies, blood_group, avatar_url, id_verified, nin_verification_status,
          created_by_id, created_at, client_updated_at, server_updated_at,
          sync_version, origin_device_id, idempotency_key, deleted_at
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(id) DO UPDATE SET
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
          avatar_url = COALESCE(excluded.avatar_url, patients.avatar_url),
          id_verified = excluded.id_verified,
          nin_verification_status = excluded.nin_verification_status,
          client_updated_at = excluded.client_updated_at,
          server_updated_at = excluded.server_updated_at,
          sync_version = excluded.sync_version;`,
        [
          pid,
          p.legacy_patient_code ? String(p.legacy_patient_code) : null,
          String(p.short_id),
          String(p.short_id_status || 'confirmed'),
          originFacId,
          String(p.full_name),
          String(p.sex),
          String(p.age_label),
          p.dob ? String(p.dob) : null,
          p.phone ? String(p.phone) : null,
          p.ward ? String(p.ward) : null,
          p.address ? String(p.address) : null,
          String(p.allergies ?? ''),
          String(p.blood_group ?? 'Unknown'),
          p.avatar_url ? String(p.avatar_url) : null,
          p.id_verified ? String(p.id_verified) : null,
          String(p.nin_verification_status || 'unverified'),
          p.created_by_id ? String(p.created_by_id) : null,
          String(p.created_at || nowIso),
          String(p.client_updated_at || nowIso),
          p.server_updated_at ? String(p.server_updated_at) : nowIso,
          Number(p.sync_version ?? 1),
          p.origin_device_id ? String(p.origin_device_id) : null,
          p.idempotency_key ? String(p.idempotency_key) : null,
        ]
      );

      if (p.nin_masked) {
        await tx.run(
          `INSERT INTO patient_sensitive_local (
            patient_id, nin_masked, nin_updated_at, updated_at
          ) VALUES (?, ?, ?, ?)
          ON CONFLICT(patient_id) DO UPDATE SET
            nin_masked = excluded.nin_masked,
            nin_updated_at = COALESCE(excluded.nin_updated_at, patient_sensitive_local.nin_updated_at),
            updated_at = excluded.updated_at;`,
          [
            pid,
            String(p.nin_masked),
            p.nin_updated_at ? String(p.nin_updated_at) : nowIso,
            nowIso,
          ]
        );
      }

      for (const e of encounters) {
        const eid = String(e.id);
        const fid = String(e.facility_id);
        if (!knownFacIds.has(fid)) continue;
        await tx.run(
          `INSERT INTO encounters (
            id, legacy_uid, patient_id, facility_id, encounter_type, occurred_at,
            display_time, recorded_by_id, recorded_by_name, complaint, labs_json,
            results_json, diagnosis, diagnosis_method, rx_json, newborn_rx_json,
            rx_status_summary, outcome, notes, workflow_status, stage, bypass_reason,
            clinical_details_json, synced, client_updated_at, server_updated_at,
            sync_version, origin_device_id, idempotency_key, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, NULL)
          ON CONFLICT(id) DO UPDATE SET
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
            synced = 1,
            client_updated_at = excluded.client_updated_at,
            server_updated_at = excluded.server_updated_at,
            sync_version = excluded.sync_version;`,
          [
            eid,
            e.legacy_uid ? String(e.legacy_uid) : null,
            pid,
            fid,
            String(e.encounter_type),
            String(e.occurred_at || nowIso),
            String(e.display_time || ''),
            e.recorded_by_id ? String(e.recorded_by_id) : null,
            String(e.recorded_by_name || ''),
            String(e.complaint ?? ''),
            JSON.stringify(parseJsonSafe<string[]>(e.labs_json, [])),
            JSON.stringify(parseJsonSafe<string[]>(e.results_json, [])),
            String(e.diagnosis ?? ''),
            String(e.diagnosis_method ?? 'Confirmed by laboratory'),
            JSON.stringify(parseJsonSafe<string[]>(e.rx_json, [])),
            JSON.stringify(parseJsonSafe<string[]>(e.newborn_rx_json, [])),
            String(e.rx_status_summary ?? ''),
            String(e.outcome ?? ''),
            String(e.notes ?? ''),
            String(e.workflow_status || 'completed'),
            Number(e.stage ?? 2),
            e.bypass_reason ? String(e.bypass_reason) : null,
            JSON.stringify(parseJsonSafe<Record<string, unknown>>(e.clinical_details_json, {})),
            String(e.client_updated_at || nowIso),
            e.server_updated_at ? String(e.server_updated_at) : nowIso,
            Number(e.sync_version ?? 1),
            e.origin_device_id ? String(e.origin_device_id) : null,
            e.idempotency_key ? String(e.idempotency_key) : null,
          ]
        );
      }

      const knownEncIds = new Set(
        (await tx.query<{ id: string }>(`SELECT id FROM encounters;`)).map((r) => String(r.id))
      );

      for (const im of immunizations) {
        const eid = String(im.encounter_id);
        const fid = String(im.facility_id);
        if (!knownEncIds.has(eid) || !knownFacIds.has(fid)) continue;
        await tx.run(
          `INSERT INTO encounter_immunizations (
            id, encounter_id, patient_id, facility_id, vaccine_name, age_stage, status, administered_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(encounter_id, vaccine_name) DO UPDATE SET
            status = excluded.status,
            administered_at = excluded.administered_at;`,
          [
            String(im.id),
            eid,
            pid,
            fid,
            String(im.vaccine_name),
            im.age_stage ? String(im.age_stage) : null,
            String(im.status),
            String(im.administered_at),
          ]
        );
      }

      for (const a of amendments) {
        const eid = String(a.encounter_id);
        if (!knownEncIds.has(eid)) continue;
        await tx.run(
          `INSERT INTO encounter_amendments (
            id, encounter_id, amended_by_id, amended_by_name, field_name,
            previous_value_json, new_value_json, amendment_reason, created_at,
            origin_device_id, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING;`,
          [
            String(a.id),
            eid,
            a.amended_by_id ? String(a.amended_by_id) : null,
            String(a.amended_by_name || ''),
            String(a.field_name),
            JSON.stringify(a.previous_value_json ?? null),
            JSON.stringify(a.new_value_json ?? null),
            String(a.amendment_reason || ''),
            String(a.created_at || nowIso),
            a.origin_device_id ? String(a.origin_device_id) : null,
            a.idempotency_key ? String(a.idempotency_key) : null,
          ]
        );
      }
    });

    return { ok: true, patientId: pid };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to load remote patient record.',
    };
  }
}

export interface CrossFacilityPatientMatch {
  id: string;
  shortId: string;
  fullName: string;
  sex: string;
  ageLabel: string;
  dob?: string;
  phone?: string;
  originFacilityId?: string;
  originFacilityName: string;
  createdAt?: string;
  avatarUrl?: string;
  source: 'local' | 'cloud';
}

function isMissingAvatarColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '');
  const msg = String((err as { message?: unknown }).message || '').toLowerCase();
  return (
    (code === '42703' || code === 'PGRST204' || msg.includes('column')) &&
    msg.includes('avatar_url')
  );
}

/**
 * Searches Supabase for patients registered at OTHER MaKSET facilities by name,
 * MaKSET Digital Health ID (short_id), or phone number.
 */
export async function searchCrossFacilityPatientsInCloud(
  rawQuery: string,
  excludeFacilityId?: string
): Promise<{ matches: CrossFacilityPatientMatch[]; checkedCloud: boolean }> {
  const clean = rawQuery.trim().replace(/[%_,()]/g, '');
  if (clean.length < 2 || !isSupabaseConfigured || !supabase) {
    return { matches: [], checkedCloud: false };
  }

  try {
    const runSearch = async (includeAvatar: boolean) => {
      let queryBuilder = supabase!
        .from('patients')
        .select(
          includeAvatar
            ? 'id, short_id, full_name, sex, age_label, dob, phone, origin_facility_id, created_at, avatar_url'
            : 'id, short_id, full_name, sex, age_label, dob, phone, origin_facility_id, created_at'
        )
        .is('deleted_at', null)
        .or(
          `full_name.ilike.%${clean}%,short_id.ilike.%${clean}%,phone.ilike.%${clean}%`
        )
        .order('created_at', { ascending: false })
        .limit(25);

      if (excludeFacilityId) {
        queryBuilder = queryBuilder.neq('origin_facility_id', excludeFacilityId);
      }

      return queryBuilder;
    };

    let { data, error } = await runSearch(true);
    if (error && isMissingAvatarColumnError(error)) {
      ({ data, error } = await runSearch(false));
    }
    if (error || !data) {
      return { matches: [], checkedCloud: false };
    }

    const rows = data as unknown as Record<string, unknown>[];
    const facIds = Array.from(
      new Set(
        rows
          .map((r) => (r.origin_facility_id ? String(r.origin_facility_id) : ''))
          .filter(Boolean)
      )
    );

    const facNameMap = new Map<string, string>();
    if (facIds.length > 0) {
      const localFacs = await sqliteClient.query<{ id: string; name: string }>(
        `SELECT id, name FROM facilities;`
      );
      for (const f of localFacs) {
        facNameMap.set(String(f.id), String(f.name));
      }
      const missingFacIds = facIds.filter((fid) => !facNameMap.has(fid));
      if (missingFacIds.length > 0) {
        const { data: remoteFacs } = await supabase
          .from('facilities')
          .select('id, name')
          .in('id', missingFacIds);
        if (remoteFacs) {
          for (const rf of remoteFacs as { id: string; name: string }[]) {
            facNameMap.set(String(rf.id), String(rf.name));
          }
        }
      }
    }

    const matches: CrossFacilityPatientMatch[] = rows.map((r) => {
      const fid = r.origin_facility_id ? String(r.origin_facility_id) : undefined;
      return {
        id: String(r.id),
        shortId: String(r.short_id || ''),
        fullName: String(r.full_name || 'Unknown Patient'),
        sex: String(r.sex || 'Unknown'),
        ageLabel: String(r.age_label || ''),
        dob: r.dob ? String(r.dob) : undefined,
        phone: r.phone ? String(r.phone) : undefined,
        originFacilityId: fid,
        originFacilityName: (fid && facNameMap.get(fid)) || 'Another MaKSET Facility',
        createdAt: r.created_at ? String(r.created_at) : undefined,
        avatarUrl: r.avatar_url ? String(r.avatar_url) : undefined,
        source: 'cloud',
      };
    });

    return { matches, checkedCloud: true };
  } catch {
    return { matches: [], checkedCloud: false };
  }
}

/**
 * Best-effort non-blocking avatar update to Supabase. Silently ignores
 * offline/schema errors (e.g., before optional avatar_url migration is applied)
 * so local SQLite persistence and sync outbox are never disrupted.
 */
export async function trySyncAvatarToCloud(
  table: 'patients' | 'user_accounts',
  recordId: string,
  avatarUrl: string | null
): Promise<void> {
  if (!isSupabaseConfigured || !supabase || !recordId) return;
  try {
    if (table === 'user_accounts') {
      const { error: rpcErr } = await supabase.rpc('update_my_avatar', {
        p_avatar_url: avatarUrl || null,
      });
      if (!rpcErr) return;
    }
    await supabase
      .from(table)
      .update({ avatar_url: avatarUrl || null })
      .eq('id', recordId);
  } catch {
    // Non-blocking best-effort sync
  }
}

export async function listConflictedNinEntries(): Promise<PendingNinConflict[]> {
  const conflicts = await outboxRepository.listConflicts();
  const ninConflicts: PendingNinConflict[] = [];

  for (const entry of conflicts) {
    if (
      entry.entityTable !== 'patients' &&
      entry.entityTable !== 'patient_sensitive_identifiers'
    ) {
      continue;
    }
    const errLower = (entry.lastError || '').toLowerCase();
    if (!errLower.includes('23505') && !errLower.includes('nin')) {
      continue;
    }

    const patientRows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT p.id, p.full_name, p.short_id, s.nin_local_encrypted
         FROM patients p
         LEFT JOIN patient_sensitive_local s ON s.patient_id = p.id
        WHERE p.id = ? LIMIT 1;`,
      [entry.entityId]
    );
    const local = patientRows[0];
    if (!local) continue;

    let remoteMatch: NinConflictMatch | null = null;
    const rawLocalNin = local.nin_local_encrypted
      ? normalizeNin(String(local.nin_local_encrypted))
      : '';
    if (
      isValidNin(rawLocalNin) &&
      isSupabaseConfigured &&
      supabase &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      try {
        const res = await invokeProtectPatientNin({
          action: 'lookup',
          nin: rawLocalNin,
          excludePatientId: entry.entityId,
        });
        if (res.ok && res.match) {
          remoteMatch = res.match;
        }
      } catch {
        // Non-fatal: still surface the conflict prompt
      }
    }

    ninConflicts.push({
      outboxId: entry.id,
      localPatientId: entry.entityId,
      localPatientName: String(local.full_name || 'Patient'),
      localShortId: String(local.short_id || entry.entityId),
      reason:
        entry.lastError ||
        'This NIN is already associated with another MaKSET patient.',
      remoteMatch,
    });
  }

  return ninConflicts;
}

export async function resolveNinConflictClearLocal(
  _outboxId: number,
  patientId: string,
  actor: { actorId?: string; actorName: string; facilityId?: string }
): Promise<void> {
  await patientRepository.clearPatientNin(patientId, actor);

  if (
    isSupabaseConfigured &&
    supabase &&
    (typeof navigator === 'undefined' || navigator.onLine)
  ) {
    try {
      await supabase.rpc('clear_patient_sensitive_nin', {
        p_patient_id: patientId,
      });
    } catch {
      // Non-fatal if patient had not been synced yet or migration pending
    }
  }
}

async function runSyncOnce(options: SyncRunOptions): Promise<CloudSyncResult> {
  const nowIso = new Date().toISOString();
  const pendingBefore = await getOutboxSummaryCounts();

  if (
    options.isOffline ||
    (typeof navigator !== 'undefined' && !navigator.onLine)
  ) {
    return {
      ok: true,
      executed: false,
      reason: 'offline',
      pushedCount: 0,
      pulledCount: 0,
      conflictCount: pendingBefore.conflict,
      ninConflicts: [],
      reconciledPatientIds: [],
      incomingReferrals: [],
      pendingOutboxCount: pendingBefore.pending,
      lastSyncAt: nowIso,
    };
  }

  if (!isSupabaseConfigured || !supabase) {
    return {
      ok: true,
      executed: false,
      reason: 'unconfigured',
      pushedCount: 0,
      pulledCount: 0,
      conflictCount: pendingBefore.conflict,
      ninConflicts: [],
      reconciledPatientIds: [],
      incomingReferrals: [],
      pendingOutboxCount: pendingBefore.pending,
      lastSyncAt: nowIso,
    };
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user?.id) {
    return {
      ok: true,
      executed: false,
      reason: 'unauthenticated',
      pushedCount: 0,
      pulledCount: 0,
      conflictCount: pendingBefore.conflict,
      ninConflicts: [],
      reconciledPatientIds: [],
      incomingReferrals: [],
      pendingOutboxCount: pendingBefore.pending,
      lastSyncAt: nowIso,
    };
  }

  const { data: profileData, error: profileErr } = await supabase
    .from('user_accounts')
    .select(
      'id, role, status, assigned_state_id, assigned_lga_id, assigned_facility_id, full_name, perm_patients, perm_clinical_encounters, perm_laboratory, perm_pharmacy, perm_referrals, perm_reports_dashboards, perm_manage_staff'
    )
    .eq('auth_user_id', session.user.id)
    .is('deleted_at', null)
    .maybeSingle();

  if (profileErr) {
    const classified = classifyError(profileErr);
    return {
      ok: false,
      executed: false,
      pushedCount: 0,
      pulledCount: 0,
      conflictCount: pendingBefore.conflict,
      ninConflicts: [],
      reconciledPatientIds: [],
      incomingReferrals: [],
      pendingOutboxCount: pendingBefore.pending,
      lastSyncAt: nowIso,
      error: classified.message,
    };
  }

  const profile = profileData as CloudUserProfile | null;
  if (!profile || profile.status !== 'Active') {
    return {
      ok: true,
      executed: false,
      reason: 'no_cloud_profile',
      pushedCount: 0,
      pulledCount: 0,
      conflictCount: pendingBefore.conflict,
      ninConflicts: [],
      reconciledPatientIds: [],
      incomingReferrals: [],
      pendingOutboxCount: pendingBefore.pending,
      lastSyncAt: nowIso,
    };
  }

  // Ensure device fingerprint exists for outbound audit/encounter rows
  await platformKeyProvider.getOrCreateDeviceFingerprint();

  const cursorKey = getCursorKey(profile);
  const resolveCloudUserId = await createUserIdResolver(profile.id);
  const reconciledPatientIds: CloudSyncResult['reconciledPatientIds'] = [];
  let pushedCount = 0;
  let newConflictCount = 0;
  let lastPushError: string | null = null;

  // Phase 1: Drain SQLite local_sync_outbox -> Supabase
  await outboxRepository.recoverInterruptedInFlight();

  const canProfilePushOutboxEntry = (entry: OutboxEntry): boolean => {
    const role = profile.role;
    const isClinical = ['oc', 'nurse', 'lab', 'pharm', 'asst'].includes(role);
    const isClinician =
      isClinical &&
      ['oc', 'nurse', 'asst'].includes(role) &&
      profile.perm_clinical_encounters;

    switch (entry.entityTable) {
      case 'patients':
      case 'patient_sensitive_identifiers':
        return isClinical && profile.perm_patients;
      case 'encounters':
      case 'encounter_amendments':
      case 'encounter_immunizations':
        return isClinician;
      case 'lab_orders':
        return entry.operation === 'status_transition'
          ? isClinical && role === 'lab' && profile.perm_laboratory
          : isClinician;
      case 'pharmacy_orders':
        return entry.operation === 'status_transition'
          ? isClinical && role === 'pharm' && profile.perm_pharmacy
          : isClinician;
      case 'referrals':
        return isClinical && profile.perm_referrals;
      case 'surveillance_notifications':
        return (
          ['supreme_admin', 'ncdc_admin', 'fmoh_admin', 'state_admin', 'lga_admin'].includes(
            role
          ) ||
          (isClinical &&
            (profile.perm_reports_dashboards || profile.perm_clinical_encounters))
        );
      case 'notifications':
        return isClinical;
      case 'patient_verification_events':
      case 'share_logs':
        return isClinical && (profile.perm_patients || profile.perm_clinical_encounters);
      case 'user_accounts':
      case 'user_accounts_cache': {
        const parsedPayload = parseJsonSafe<Record<string, unknown>>(
          entry.payloadJson,
          {}
        );
        if (parsedPayload.action === 'update_avatar') {
          return entry.entityId === profile.id;
        }
        return (
          role === 'supreme_admin' ||
          role === 'facility_admin' ||
          (isClinical && (role === 'oc' || profile.perm_manage_staff))
        );
      }
      case 'facilities':
      case 'states':
      case 'lgas':
      case 'system_settings':
        return role === 'supreme_admin';
      default:
        return true;
    }
  };

  for (let batchIdx = 0; batchIdx < 20; batchIdx += 1) {
    const batch = await outboxRepository.listPendingBatch(200);
    if (batch.length === 0) break;

    const pendingUpsertKeys = new Set(
      batch
        .filter((e) => e.operation !== 'status_transition')
        .map((e) => `${e.entityTable}:${e.entityId}`)
    );

    let madeProgress = false;
    for (const entry of batch) {
      // Shared-device offline safety: leave entries belonging to another role
      // cleanly pending until that role signs in online (never trigger 42501 conflicts).
      if (!canProfilePushOutboxEntry(entry)) {
        continue;
      }

      // On a shared clinic device, defer lab/pharmacy fulfillment updates until
      // the clinician's initial order INSERT has been pushed first.
      if (
        entry.operation === 'status_transition' &&
        (entry.entityTable === 'lab_orders' || entry.entityTable === 'pharmacy_orders') &&
        pendingUpsertKeys.has(`${entry.entityTable}:${entry.entityId}`)
      ) {
        continue;
      }

      await outboxRepository.markInFlight(entry.id);
      try {
        await pushOutboxEntry(
          entry,
          profile,
          resolveCloudUserId,
          reconciledPatientIds
        );
        await tryRegisterIdempotency(entry);
        await outboxRepository.markSyncedAndRemove(entry.id);
        pendingUpsertKeys.delete(`${entry.entityTable}:${entry.entityId}`);
        pushedCount += 1;
        madeProgress = true;
      } catch (err) {
        const classified = classifyError(err);
        lastPushError = classified.message;
        if (classified.permanent || entry.retryCount >= 6) {
          await outboxRepository.markConflict(entry.id, classified.message);
          newConflictCount += 1;
        } else {
          const backoffMs = Math.min(300_000, 3_000 * 2 ** entry.retryCount);
          await outboxRepository.markRetryLater(
            entry.id,
            classified.message,
            backoffMs
          );
        }
      }
    }

    if (!madeProgress) {
      break;
    }
  }

  // Phase 1b: Recompute & push live facility health metrics for clinical staff
  if (
    profile.assigned_facility_id &&
    ['oc', 'nurse', 'lab', 'pharm', 'asst'].includes(profile.role) &&
    (profile.role === 'oc' || profile.perm_reports_dashboards)
  ) {
    try {
      const computedMetrics = await computeFacilityMetricsFromSqlite(
        profile.assigned_facility_id
      );
      if (computedMetrics && !computedMetrics.isSampleData) {
        const pushedMetrics = await pushFacilityHealthMetricsToCloud(computedMetrics);
        if (pushedMetrics) {
          pushedCount += 1;
        }
      }
    } catch (err) {
      const classified = classifyError(err);
      if (!lastPushError) {
        lastPushError = classified.message;
      }
    }
  }

  await saveSyncState({
    key: cursorKey,
    lastPushAt: new Date().toISOString(),
    status: lastPushError ? 'partial' : 'ok',
    error: lastPushError,
  });

  // Phase 2: Pull incremental changes + scoped analytics/metrics/surveillance from Supabase -> SQLite
  let pulledCount = 0;
  let incomingReferrals: CloudSyncResult['incomingReferrals'] = [];
  let pullError: string | null = null;

  if (!options.pushOnly) {
    try {
      const pullRes = await pullIncrementalChangesForProfile(profile);
      pulledCount = pullRes.pulledCount;
      incomingReferrals = pullRes.incomingReferrals;

      const analyticsPulled = await pullScopedAnalyticsAndRegistryFromCloud(profile);
      pulledCount += analyticsPulled;
    } catch (err) {
      const classified = classifyError(err);
      pullError = classified.message;
      await saveSyncState({
        key: cursorKey,
        status: 'error',
        error: pullError,
      });
    }
  }

  const finalCounts = await getOutboxSummaryCounts();
  const ninConflicts =
    finalCounts.conflict > 0 ? await listConflictedNinEntries().catch(() => []) : [];
  const combinedError = pullError || lastPushError || undefined;

  return {
    ok: !pullError,
    executed: true,
    pushedCount,
    pulledCount,
    conflictCount: finalCounts.conflict + newConflictCount,
    ninConflicts,
    reconciledPatientIds,
    incomingReferrals,
    pendingOutboxCount: finalCounts.pending,
    lastSyncAt: new Date().toISOString(),
    error: combinedError,
  };
}

export function syncClinicalDataWithCloud(
  options: SyncRunOptions = {}
): Promise<CloudSyncResult> {
  if (inFlightSyncPromise) {
    queuedSyncOptions = {
      isOffline: options.isOffline ?? queuedSyncOptions?.isOffline,
      pushOnly:
        options.pushOnly === false || queuedSyncOptions?.pushOnly === false
          ? false
          : options.pushOnly ?? queuedSyncOptions?.pushOnly,
    };
    return inFlightSyncPromise;
  }

  const execute = async (): Promise<CloudSyncResult> => {
    let result = await runSyncOnce(options);
    while (queuedSyncOptions) {
      const nextOpts = queuedSyncOptions;
      queuedSyncOptions = null;
      const followUp = await runSyncOnce(nextOpts);
      result = {
        ...followUp,
        pushedCount: result.pushedCount + followUp.pushedCount,
        pulledCount: result.pulledCount + followUp.pulledCount,
        ninConflicts:
          followUp.ninConflicts.length > 0
            ? followUp.ninConflicts
            : result.ninConflicts,
        reconciledPatientIds: [
          ...result.reconciledPatientIds,
          ...followUp.reconciledPatientIds,
        ],
        incomingReferrals: [
          ...result.incomingReferrals,
          ...followUp.incomingReferrals,
        ],
      };
    }
    return result;
  };

  inFlightSyncPromise = execute().finally(() => {
    inFlightSyncPromise = null;
  });

  return inFlightSyncPromise;
}

export async function pushGlobalSystemSettingToCloud(
  key: string,
  value: unknown
): Promise<{ synced: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { synced: false };
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user?.id) return { synced: false };

    const nowIso = new Date().toISOString();
    const { error } = await supabase.from('system_settings').upsert(
      {
        key,
        value_json: value,
        updated_at: nowIso,
      },
      { onConflict: 'key' }
    );
    if (error) {
      return { synced: false, error: error.message };
    }
    await outboxRepository.removeForEntity('system_settings', key);
    return { synced: true };
  } catch (err) {
    return {
      synced: false,
      error:
        err instanceof Error ? err.message : 'Unable to sync global system setting.',
    };
  }
}

export interface RealtimeChangeNotice {
  table:
    | 'system_settings'
    | 'referrals'
    | 'lab_orders'
    | 'pharmacy_orders'
    | 'surveillance_notifications'
    | 'notifications';
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  row: Record<string, unknown>;
}

export function subscribeCloudRealtimeChanges(options: {
  facilityId?: string | null;
  role: string;
  onEvent: (notice: RealtimeChangeNotice) => void;
}): () => void {
  if (!isSupabaseConfigured || !supabase) {
    return () => {};
  }

  const client = supabase;
  const isClinical = ['oc', 'nurse', 'lab', 'pharm', 'asst'].includes(options.role);
  const facId = options.facilityId?.trim() || '';
  const channelName = `makset-rt-${options.role}-${facId || 'global'}-${Date.now()}`;

  const channel = client
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'system_settings' },
      (payload) => {
        const row = (payload.new || payload.old || {}) as Record<string, unknown>;
        options.onEvent({
          table: 'system_settings',
          eventType: payload.eventType as RealtimeChangeNotice['eventType'],
          row,
        });
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'surveillance_notifications' },
      (payload) => {
        if (payload.eventType === 'DELETE') return;
        const row = (payload.new || {}) as Record<string, unknown>;
        options.onEvent({
          table: 'surveillance_notifications',
          eventType: payload.eventType as RealtimeChangeNotice['eventType'],
          row,
        });
      }
    );

  if (isClinical && facId) {
    channel
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'referrals' },
        (payload) => {
          if (payload.eventType === 'DELETE') return;
          const row = (payload.new || {}) as Record<string, unknown>;
          options.onEvent({
            table: 'referrals',
            eventType: payload.eventType as RealtimeChangeNotice['eventType'],
            row,
          });
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `facility_id=eq.${facId}`,
        },
        (payload) => {
          if (payload.eventType === 'DELETE') return;
          const row = (payload.new || {}) as Record<string, unknown>;
          options.onEvent({
            table: 'notifications',
            eventType: payload.eventType as RealtimeChangeNotice['eventType'],
            row,
          });
        }
      );

    // Lab Queue realtime: Lab staff + clinicians (read-only count), never Pharmacy staff
    if (options.role !== 'pharm') {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'lab_orders',
          filter: `facility_id=eq.${facId}`,
        },
        (payload) => {
          if (payload.eventType === 'DELETE') return;
          const row = (payload.new || {}) as Record<string, unknown>;
          options.onEvent({
            table: 'lab_orders',
            eventType: payload.eventType as RealtimeChangeNotice['eventType'],
            row,
          });
        }
      );
    }

    // Pharmacy Queue realtime: Pharmacy staff ONLY
    if (options.role === 'pharm') {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'pharmacy_orders',
          filter: `facility_id=eq.${facId}`,
        },
        (payload) => {
          if (payload.eventType === 'DELETE') return;
          const row = (payload.new || {}) as Record<string, unknown>;
          options.onEvent({
            table: 'pharmacy_orders',
            eventType: payload.eventType as RealtimeChangeNotice['eventType'],
            row,
          });
        }
      );
    }
  }

  channel.subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

