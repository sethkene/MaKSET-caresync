import {
  AdminAccount,
  CareSyncState,
  Facility,
  FacilityHealthMetrics,
  LgaRecord,
  StateRecord,
  SurveillanceNotification,
} from '../types/caresync';

export type DateRangeFilter = 'all' | '7d' | '30d' | '90d';

export interface AggregatedMetrics {
  facilityCount: number;
  activeFacilityCount: number;
  patientsRegistered: number;
  clinicalEncounters: number;
  opdVisits: number;
  ancVisits: number;
  immunizations: number;
  maternalHealthVisits: number;
  childHealthVisits: number;
  deliveries: number;
  referralsOut: number;
  referralsIn: number;
  labTests: number;
  pharmacyDispensed: number;
  reportingPerformancePct: number;
  suspectedCases: number;
  confirmedCases: number;
  pendingInvestigations: number;
  newAlerts: number;
  closedCases: number;
  totalNotifications: number;
  monthlyTrend: { label: string; opd: number; anc: number; imm: number }[];
}

export function getActiveAdminAccount(state: CareSyncState): AdminAccount | undefined {
  if (state.activeAdminAccountId) {
    return state.adminAccounts.find((a) => a.id === state.activeAdminAccountId);
  }
  return state.adminAccounts.find((a) => a.id === state.staffId);
}

export function getFacilityTypeDisplay(facility: Facility): string {
  if (facility.type === 'PHC') return 'Primary Healthcare Centre';
  if (facility.type === 'Hospital') return 'General Hospital';
  return facility.customTypeLabel?.trim() || 'Other Healthcare Facility';
}

export function getStateById(state: CareSyncState, stateId?: string): StateRecord | undefined {
  if (!stateId) return undefined;
  return state.states.find((s) => s.id === stateId);
}

export function getLgaById(state: CareSyncState, lgaId?: string): LgaRecord | undefined {
  if (!lgaId) return undefined;
  return state.lgas.find((l) => l.id === lgaId);
}

export function getFacilityById(state: CareSyncState, facilityId?: string | null): Facility | undefined {
  if (!facilityId) return undefined;
  return state.facilities.find((f) => f.id === facilityId);
}

export function getFacilityMetrics(
  state: CareSyncState,
  facility: Facility,
  range: DateRangeFilter = 'all'
): FacilityHealthMetrics {
  const existing = state.facilityMetrics[facility.id];
  const isDeviceFacility =
    state.facilityConfig.facilityId === facility.id ||
    state.facilityConfig.name === facility.name;

  const extraPatients = isDeviceFacility ? Math.max(0, state.patients.length - 3) : 0;
  const extraEncounters = isDeviceFacility ? Math.max(0, state.encounters.length - 3) : 0;
  const extraOpd = isDeviceFacility
    ? Math.max(0, state.encounters.filter((e) => e.type === 'OPD').length - 1)
    : 0;
  const extraAnc = isDeviceFacility
    ? Math.max(0, state.encounters.filter((e) => e.type === 'ANC').length - 1)
    : 0;
  const extraImm = isDeviceFacility
    ? Math.max(0, state.encounters.filter((e) => e.type === 'Immunization').length - 1)
    : 0;
  const extraRefs = isDeviceFacility ? Math.max(0, state.referrals.length - 2) : 0;

  const base: FacilityHealthMetrics = existing || {
    facilityId: facility.id,
    isSampleData: true,
    periodLabel: 'Newly registered facility (Sample baseline zeroed)',
    patientsRegistered: 0,
    clinicalEncounters: 0,
    opdVisits: 0,
    ancVisits: 0,
    immunizations: 0,
    maternalHealthVisits: 0,
    childHealthVisits: 0,
    deliveries: 0,
    referralsOut: 0,
    referralsIn: 0,
    labTests: 0,
    pharmacyDispensed: 0,
    reportingPerformancePct: facility.status === 'Active' ? 100 : 0,
    monthlyTrend: [
      { label: 'Jul', opd: 0, anc: 0, imm: 0 },
      { label: 'Aug', opd: 0, anc: 0, imm: 0 },
      { label: 'Sep', opd: 0, anc: 0, imm: 0 },
      { label: 'Oct', opd: 0, anc: 0, imm: 0 },
    ],
  };

  const scale = range === '7d' ? 0.25 : range === '30d' ? 0.65 : range === '90d' ? 0.85 : 1;
  const s = (n: number) => Math.round(n * scale);

  return {
    ...base,
    patientsRegistered: s(base.patientsRegistered) + extraPatients,
    clinicalEncounters: s(base.clinicalEncounters) + extraEncounters,
    opdVisits: s(base.opdVisits) + extraOpd,
    ancVisits: s(base.ancVisits) + extraAnc,
    immunizations: s(base.immunizations) + extraImm,
    maternalHealthVisits: s(base.maternalHealthVisits) + extraAnc,
    childHealthVisits: s(base.childHealthVisits) + extraImm,
    deliveries: s(base.deliveries),
    referralsOut: s(base.referralsOut) + extraRefs,
    referralsIn: s(base.referralsIn),
    labTests: s(base.labTests),
    pharmacyDispensed: s(base.pharmacyDispensed),
    monthlyTrend: base.monthlyTrend.map((m, idx) =>
      idx === base.monthlyTrend.length - 1
        ? {
            ...m,
            opd: s(m.opd) + extraOpd,
            anc: s(m.anc) + extraAnc,
            imm: s(m.imm) + extraImm,
          }
        : {
            ...m,
            opd: s(m.opd),
            anc: s(m.anc),
            imm: s(m.imm),
          }
    ),
  };
}

export function filterSurveillanceNotifications(
  notifications: SurveillanceNotification[],
  filters: {
    stateId?: string;
    lgaId?: string;
    facilityId?: string;
    classification?: string;
    investigationStatus?: string;
    search?: string;
  }
): SurveillanceNotification[] {
  const q = (filters.search || '').trim().toLowerCase();
  return notifications.filter((n) => {
    if (filters.stateId && n.stateId !== filters.stateId) return false;
    if (filters.lgaId && n.lgaId !== filters.lgaId) return false;
    if (filters.facilityId && n.facilityId !== filters.facilityId) return false;
    if (
      filters.classification &&
      filters.classification !== 'All' &&
      n.caseClassification !== filters.classification
    ) {
      return false;
    }
    if (
      filters.investigationStatus &&
      filters.investigationStatus !== 'All' &&
      n.investigationStatus !== filters.investigationStatus
    ) {
      return false;
    }
    if (q) {
      const hay = `${n.id} ${n.disease} ${n.patientLabel} ${n.reportedBy} ${n.notes}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function aggregateFacilities(
  state: CareSyncState,
  facilities: Facility[],
  surveillanceScope: SurveillanceNotification[],
  range: DateRangeFilter = 'all'
): AggregatedMetrics {
  const metricsList = facilities.map((f) => getFacilityMetrics(state, f, range));
  const trendMap = new Map<string, { label: string; opd: number; anc: number; imm: number }>();

  metricsList.forEach((m) => {
    m.monthlyTrend.forEach((pt) => {
      const cur = trendMap.get(pt.label) || { label: pt.label, opd: 0, anc: 0, imm: 0 };
      cur.opd += pt.opd;
      cur.anc += pt.anc;
      cur.imm += pt.imm;
      trendMap.set(pt.label, cur);
    });
  });

  const avgReporting =
    metricsList.length > 0
      ? Math.round(
          metricsList.reduce((sum, m) => sum + m.reportingPerformancePct, 0) / metricsList.length
        )
      : 0;

  return {
    facilityCount: facilities.length,
    activeFacilityCount: facilities.filter((f) => f.status === 'Active').length,
    patientsRegistered: metricsList.reduce((s, m) => s + m.patientsRegistered, 0),
    clinicalEncounters: metricsList.reduce((s, m) => s + m.clinicalEncounters, 0),
    opdVisits: metricsList.reduce((s, m) => s + m.opdVisits, 0),
    ancVisits: metricsList.reduce((s, m) => s + m.ancVisits, 0),
    immunizations: metricsList.reduce((s, m) => s + m.immunizations, 0),
    maternalHealthVisits: metricsList.reduce((s, m) => s + m.maternalHealthVisits, 0),
    childHealthVisits: metricsList.reduce((s, m) => s + m.childHealthVisits, 0),
    deliveries: metricsList.reduce((s, m) => s + m.deliveries, 0),
    referralsOut: metricsList.reduce((s, m) => s + m.referralsOut, 0),
    referralsIn: metricsList.reduce((s, m) => s + m.referralsIn, 0),
    labTests: metricsList.reduce((s, m) => s + m.labTests, 0),
    pharmacyDispensed: metricsList.reduce((s, m) => s + m.pharmacyDispensed, 0),
    reportingPerformancePct: avgReporting,
    suspectedCases: surveillanceScope.filter((n) => n.caseClassification === 'Suspected').length,
    confirmedCases: surveillanceScope.filter((n) => n.caseClassification === 'Confirmed').length,
    pendingInvestigations: surveillanceScope.filter(
      (n) =>
        n.investigationStatus === 'Pending Investigation' ||
        n.investigationStatus === 'Under Investigation'
    ).length,
    newAlerts: surveillanceScope.filter((n) => n.isNewAlert && n.investigationStatus !== 'Closed')
      .length,
    closedCases: surveillanceScope.filter((n) => n.investigationStatus === 'Closed').length,
    totalNotifications: surveillanceScope.length,
    monthlyTrend: Array.from(trendMap.values()),
  };
}

export function getLgaSummary(
  state: CareSyncState,
  lgaId: string,
  range: DateRangeFilter = 'all'
): AggregatedMetrics {
  const facilities = state.facilities.filter((f) => f.lgaId === lgaId);
  const surv = state.surveillanceNotifications.filter((n) => n.lgaId === lgaId);
  return aggregateFacilities(state, facilities, surv, range);
}

export function getStateSummary(
  state: CareSyncState,
  stateId: string,
  range: DateRangeFilter = 'all'
): AggregatedMetrics & { registeredLgaCount: number; totalStateLgaCount: number } {
  const facilities = state.facilities.filter((f) => f.stateId === stateId);
  const surv = state.surveillanceNotifications.filter((n) => n.stateId === stateId);
  const registeredLgaIds = new Set(facilities.map((f) => f.lgaId));
  const totalStateLgaCount = state.lgas.filter((l) => l.stateId === stateId).length;
  return {
    ...aggregateFacilities(state, facilities, surv, range),
    registeredLgaCount: registeredLgaIds.size,
    totalStateLgaCount,
  };
}

export function getNationalSummary(
  state: CareSyncState,
  range: DateRangeFilter = 'all'
): AggregatedMetrics & {
  registeredStateCount: number;
  registeredLgaCount: number;
} {
  const registeredStateIds = new Set(state.facilities.map((f) => f.stateId));
  const registeredLgaIds = new Set(state.facilities.map((f) => f.lgaId));
  return {
    ...aggregateFacilities(state, state.facilities, state.surveillanceNotifications, range),
    registeredStateCount: registeredStateIds.size,
    registeredLgaCount: registeredLgaIds.size,
  };
}
