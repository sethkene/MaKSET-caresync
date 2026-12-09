import {
  AccessPermissions,
  CareSyncState,
  ClinicalRole,
  DashboardDataset,
  DashboardLevel,
  Encounter,
  EncounterType,
  Facility,
  FacilityConfig,
  Patient,
  Referral,
  StaffMember,
  StaffPosition,
  SurveillanceSignal,
} from '../types/caresync';
import {
  INITIAL_ADMIN_ACCOUNTS,
  INITIAL_FACILITIES,
  INITIAL_FACILITY_METRICS,
  INITIAL_SURVEILLANCE_NOTIFICATIONS,
  NIGERIA_LGAS,
  NIGERIA_STATES,
} from './nigeriaGeoData';

export const UNCONFIGURED_FACILITY_CONFIG: FacilityConfig = {
  configured: false,
  facilityId: undefined,
  code: undefined,
  name: '',
  type: 'PHC',
  lgaId: undefined,
  lga: '',
  stateId: undefined,
  stateName: '',
  ward: '',
  address: '',
};

export const DEFAULT_FACILITY_CONFIG: FacilityConfig = {
  ...UNCONFIGURED_FACILITY_CONFIG,
};

export const REGISTERED_FACILITIES: Facility[] = INITIAL_FACILITIES;

export const ROLE_LABELS: Record<string, string> = {
  nurse: 'Nurse / CHEW',
  oc: 'Officer in Charge',
  asst: 'OC Assistant',
  lab: 'Lab Technician',
  pharm: 'Pharmacist',
  creator: 'Facility Admin',
  facility_admin: 'Facility Admin',
  lga_admin: 'LGA Administrator',
  state_admin: 'State Administrator',
  fmoh_admin: 'Federal Ministry of Health Admin',
  ncdc_admin: 'NCDC Surveillance Admin',
  supreme_admin: 'Supreme Admin',
};

export function isAdminRole(pos: StaffPosition): boolean {
  return (
    pos === 'supreme_admin' ||
    pos === 'lga_admin' ||
    pos === 'state_admin' ||
    pos === 'fmoh_admin' ||
    pos === 'ncdc_admin' ||
    pos === 'facility_admin' ||
    pos === 'creator'
  );
}

export function defaultPermissionsForRole(role: StaffPosition): AccessPermissions {
  if (role === 'oc') {
    return {
      patients: true,
      clinicalEncounters: true,
      laboratory: false,
      pharmacy: false,
      referrals: true,
      reportsDashboards: true,
      manageStaff: true,
    };
  }
  if (
    role === 'creator' ||
    role === 'supreme_admin' ||
    role === 'facility_admin'
  ) {
    return {
      patients: true,
      clinicalEncounters: true,
      laboratory: true,
      pharmacy: true,
      referrals: true,
      reportsDashboards: true,
      manageStaff: true,
    };
  }
  if (
    role === 'lga_admin' ||
    role === 'state_admin' ||
    role === 'fmoh_admin' ||
    role === 'ncdc_admin'
  ) {
    return {
      patients: false,
      clinicalEncounters: false,
      laboratory: false,
      pharmacy: false,
      referrals: false,
      reportsDashboards: true,
      manageStaff: false,
    };
  }
  if (role === 'nurse') {
    return {
      patients: true,
      clinicalEncounters: true,
      laboratory: false,
      pharmacy: false,
      referrals: true,
      reportsDashboards: true,
      manageStaff: false,
    };
  }
  if (role === 'lab') {
    return {
      patients: false,
      clinicalEncounters: false,
      laboratory: true,
      pharmacy: false,
      referrals: false,
      reportsDashboards: false,
      manageStaff: false,
    };
  }
  if (role === 'pharm') {
    return {
      patients: false,
      clinicalEncounters: false,
      laboratory: false,
      pharmacy: true,
      referrals: false,
      reportsDashboards: false,
      manageStaff: false,
    };
  }
  return {
    patients: false,
    clinicalEncounters: false,
    laboratory: false,
    pharmacy: false,
    referrals: false,
    reportsDashboards: false,
    manageStaff: true,
  };
}

export const LAB_TESTS = [
  'Malaria RDT',
  'Hb/PCV',
  'Urinalysis',
  'Blood glucose',
  'HIV screen',
  'Stool microscopy',
];

export const MEDICATIONS = [
  'Artemether-lumefantrine',
  'Paracetamol',
  'ORS + Zinc',
  'Amoxicillin',
  'Iron and folic acid',
];

export const IMMUNIZATION_SCHEDULE: [string, string[]][] = [
  ['At birth', ['BCG', 'OPV0', 'Hep B0']],
  ['6 weeks', ['OPV1', 'Penta1', 'PCV1', 'Rota1']],
  ['10 weeks', ['OPV2', 'Penta2', 'PCV2', 'Rota2']],
  ['14 weeks', ['OPV3', 'Penta3', 'PCV3', 'Rota3', 'IPV1']],
  ['5 to 7 months', ['Malaria vaccine 1', 'Malaria vaccine 2', 'Malaria vaccine 3']],
  ['6 months', ['Vitamin A (1st dose)']],
  ['9 months', ['Measles 1', 'Yellow fever', 'Men A', 'IPV2']],
  ['12 months', ['Vitamin A (2nd dose)']],
  ['15 months', ['Measles 2', 'Malaria vaccine 4']],
  ['Girls 9 to 14 years', ['HPV']],
];

export const ALL_VACCINES = IMMUNIZATION_SCHEDULE.flatMap((group) => group[1]);

export const ENCOUNTER_OUTCOMES: Record<EncounterType, string[]> = {
  OPD: ['Treated', 'Not treated', 'Admitted', 'Referred out'],
  Inpatient: ['Admitted', 'Discharged', 'Referred out', 'Died'],
  ANC: ['Routine follow-up', 'Referred', 'High-risk flagged'],
  'Labour/Delivery': ['Mother and baby well', 'Referred', 'Maternal complication'],
  PNC: ['Well', 'Referred'],
  'Family Planning': ['Method provided', 'Referred', 'Declined'],
  Immunization: ['Completed', 'Deferred'],
  'Growth and Nutrition': ['Counselled', 'Enrolled in nutrition programme', 'Referred'],
};

export const ENCOUNTER_FLAGS: Record<EncounterType, string> = {
  OPD: 'LDR',
  Inpatient: 'LDR',
  ANC: 'LR',
  'Labour/Delivery': 'DR',
  PNC: 'DR',
  'Family Planning': 'R',
  Immunization: '',
  'Growth and Nutrition': 'DR',
};

export const DASHBOARD_DATA: Record<DashboardLevel, DashboardDataset> = {
  PHC: {
    title: 'Active Facility',
    subtitle: 'Facility overview',
    barTitle: 'OPD attendance by week',
    bars: [],
    kpis: [],
    tableHeaders: ['Top diagnoses', 'Cases'],
    tableRows: [],
  },
  Hospital: {
    title: 'General Hospital',
    subtitle: 'Secondary Referral Tier',
    barTitle: 'Referrals received by month',
    bars: [],
    kpis: [],
    tableHeaders: ['Referring PHC', 'Received', 'Feedback'],
    tableRows: [],
  },
  LGA: {
    title: 'LGA Administration',
    subtitle: 'Local Government Area overview',
    barTitle: 'OPD by month',
    bars: [],
    kpis: [],
    tableHeaders: ['Facility', 'OPD', 'Report'],
    tableRows: [],
  },
  State: {
    title: 'State Administration',
    subtitle: 'State health overview',
    barTitle: 'Reporting rate by month (%)',
    bars: [],
    kpis: [],
    tableHeaders: ['LGA', 'OPD', 'Reporting'],
    tableRows: [],
  },
  FMOH: {
    title: 'Federal Ministry of Health',
    subtitle: 'National routine data (NHMIS)',
    barTitle: 'Coverage by quarter (%)',
    bars: [],
    kpis: [],
    tableHeaders: ['State', 'OPD', 'Reporting'],
    tableRows: [],
  },
  NCDC: {
    title: 'NCDC',
    subtitle: 'Surveillance and early warning',
    barTitle: 'Suspected case reports by week',
    bars: [],
    kpis: [],
    tableHeaders: ['Signal', 'Status'],
    tableRows: [],
  },
};

export const SURVEILLANCE_SIGNALS: SurveillanceSignal[] = [];

const initialPatients: Patient[] = [];

const initialEncounters: Encounter[] = [];

export function buildSummaryLines(patient: Patient, encounters: Encounter[]): string[] {
  const lines = [`${patient.name}, ${patient.sex}, ${patient.age}`];
  if (patient.allergies) {
    lines.push(`Allergy: ${patient.allergies}`);
  }
  encounters
    .filter((e) => e.patientId === patient.id)
    .slice(-3)
    .reverse()
    .forEach((e) => {
      let line = `${e.time} · ${e.type}`;
      if (e.diagnosis) line += `: ${e.diagnosis}`;
      if (e.results.length) line += ` (Labs: ${e.results.join('; ')})`;
      if (e.rx.length) line += ` | Meds: ${e.rx.join(', ')}`;
      lines.push(line);
    });
  return lines;
}

const initialStaffList: StaffMember[] = [];

const initialReferrals: Referral[] = [];

export function createInitialState(): CareSyncState {
  const onlineNow = typeof navigator !== 'undefined' ? navigator.onLine : true;
  return {
    offline: !onlineNow,
    pendingCount: 0,
    syncedCount: 0,
    lastSyncedLabel: 'Not synced yet',
    muteSound: false,
    ninGateEnabled: false,
    facilityConfig: { ...UNCONFIGURED_FACILITY_CONFIG },
    states: [...NIGERIA_STATES],
    lgas: [...NIGERIA_LGAS],
    facilities: [...INITIAL_FACILITIES],
    facilityMetrics: { ...INITIAL_FACILITY_METRICS },
    surveillanceNotifications: [...INITIAL_SURVEILLANCE_NOTIFICATIONS],
    adminAccounts: [...INITIAL_ADMIN_ACCOUNTS],
    activeAdminAccountId: null,
    viewingFacilityId: null,
    adminViewContext: null,
    position: 'nurse',
    effectiveRole: 'nurse',
    activePermissions: defaultPermissionsForRole('nurse'),
    staffName: '',
    staffId: '',
    activeFacility: '',
    assistantGranted: false,
    patients: initialPatients,
    encounters: initialEncounters,
    labQueue: [],
    pharmQueue: [],
    referrals: initialReferrals,
    notifications: [],
    staffList: initialStaffList,
    shareLog: [],
    auditLog: [],
    caseNotifications: [],
    verifiedPatients: {},
    emergencyOverrides: {},
  };
}
