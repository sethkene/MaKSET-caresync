export type ClinicalRole = 'nurse' | 'oc' | 'asst' | 'lab' | 'pharm';

export type AdminRole =
  | 'supreme_admin'
  | 'lga_admin'
  | 'state_admin'
  | 'fmoh_admin'
  | 'ncdc_admin'
  | 'facility_admin';

export type StaffPosition = ClinicalRole | AdminRole | 'creator';
export type EffectiveRole = 'nurse' | 'lab' | 'pharm' | 'asst' | 'admin';
export type StaffStatus = 'Active' | 'Suspended' | 'Terminated' | 'Blocked';

export interface AccessPermissions {
  patients: boolean;
  clinicalEncounters: boolean;
  laboratory: boolean;
  pharmacy: boolean;
  referrals: boolean;
  reportsDashboards: boolean;
  manageStaff: boolean;
}

export type EncounterType =
  | 'OPD'
  | 'Inpatient'
  | 'ANC'
  | 'Labour/Delivery'
  | 'PNC'
  | 'Immunization'
  | 'Family Planning'
  | 'Growth and Nutrition';

export type ProfileTab = 'Summary' | 'History' | 'Services';
export type DashboardLevel = 'PHC' | 'Hospital' | 'LGA' | 'State' | 'FMOH' | 'NCDC';

export type ScreenRoute =
  | 'splash'
  | 'login'
  | 'home'
  | 'search'
  | 'register'
  | 'verify'
  | 'profile'
  | 'hist'
  | 'shr'
  | 'sel'
  | 'encounter'
  | 'tasks'
  | 'tdet'
  | 'notif'
  | 'ref'
  | 'note'
  | 'refs'
  | 'rfo'
  | 'reports'
  | 'dash'
  | 'surv'
  | 'cs'
  | 'more'
  | 'stf'
  | 'adm'
  | 'onboarding'
  | 'admin_profile'
  | 'admin_role_preview'
  | 'admin_facilities'
  | 'admin_geo'
  | 'admin_accounts'
  | 'admin_surveillance'
  | 'admin_settings'
  | 'admin_facility_preview';

export interface AdminViewContext {
  role: AdminRole;
  subScreen: ScreenRoute;
  stateId?: string;
  lgaId?: string;
  facilityId?: string;
}

export interface StateRecord {
  id: string;
  name: string;
  code: string;
  zone: string;
}

export interface LgaRecord {
  id: string;
  stateId: string;
  name: string;
  code: string;
}

export type FacilityType = 'PHC' | 'Hospital' | 'Other';
export type FacilityStatus = 'Active' | 'Inactive' | 'Suspended' | 'Maintenance';

export interface Facility {
  id: string;
  code: string;
  name: string;
  type: FacilityType;
  customTypeLabel?: string;
  stateId: string;
  stateName: string;
  lgaId: string;
  lga: string;
  ward: string;
  address: string;
  status: FacilityStatus;
  isSample?: boolean;
  adminName?: string;
  adminEmail?: string;
}

export interface FacilityConfig {
  configured: boolean;
  facilityId?: string;
  code?: string;
  name: string;
  type: FacilityType;
  lgaId?: string;
  lga: string;
  stateId?: string;
  stateName: string;
  ward: string;
  address?: string;
}

export interface StaffMember {
  id: string;
  username: string;
  password: string;
  name: string;
  email: string;
  role: ClinicalRole;
  facilityId?: string;
  fac: string;
  status: StaffStatus;
  permissions: AccessPermissions;
  avatarUrl?: string;
}

export interface AdminAccount {
  id: string;
  username: string;
  password: string;
  name: string;
  email: string;
  role: AdminRole;
  status: StaffStatus;
  assignedStateId?: string;
  assignedLgaId?: string;
  assignedFacilityId?: string;
  createdAt: string;
  avatarUrl?: string;
}

export interface FacilityHealthMetrics {
  facilityId: string;
  isSampleData: boolean;
  periodLabel: string;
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
  monthlyTrend: { label: string; opd: number; anc: number; imm: number }[];
}

export type SurveillanceCaseClassification =
  | 'Suspected'
  | 'Confirmed'
  | 'Probable'
  | 'Ruled Out';

export type InvestigationStatus =
  | 'Pending Investigation'
  | 'Under Investigation'
  | 'Sample Collected'
  | 'Closed';

export interface SurveillanceNotification {
  id: string;
  disease: string;
  onsetDate: string;
  reportedAt: string;
  facilityId: string;
  lgaId: string;
  stateId: string;
  patientId?: string;
  patientLabel: string;
  ageGroup: string;
  sex: string;
  symptoms: string[];
  sampleTaken: string;
  labResult?: string;
  caseClassification: SurveillanceCaseClassification;
  investigationStatus: InvestigationStatus;
  confirmationStatus: 'Pending Lab' | 'Confirmed Positive' | 'Negative' | 'Clinical Match';
  isNewAlert: boolean;
  reportedBy: string;
  notes: string;
  isSampleData?: boolean;
  history: { time: string; actor: string; action: string }[];
}

export interface Patient {
  id: string;
  uuid?: string;
  shortId?: string;
  shortIdStatus?: 'local-provisional' | 'confirmed';
  linkedMotherId?: string;
  facilityId?: string;
  name: string;
  sex: string;
  age: string;
  dob?: string;
  phone?: string;
  ward?: string;
  address?: string;
  allergies: string;
  bloodGroup: string;
  nin?: string;
  ninUpdatedAt?: string;
  ninUpdatedBy?: string;
  idVerified?: 'Verified' | 'Not verified';
  pin?: string;
  createdAt?: string;
  avatarUrl?: string;
}

export interface DiagnosticAttachment {
  id: string;
  label: string;
  dataUrl: string;
  caption?: string;
  source: 'lab' | 'clinical';
  recordedBy?: string;
  recordedAt: string;
}

export interface MedicationOrder {
  id: string;
  source: 'catalogue' | 'manual';
  drugName: string;
  strength?: string;
  dose?: string;
  route?: string;
  frequency?: string;
  duration?: string;
  quantity?: string;
  instructions?: string;
  recipient?: 'patient' | 'mother' | 'newborn';
  displayLabel: string;
}

export interface Encounter {
  uid: string;
  patientId: string;
  facilityId?: string;
  type: EncounterType;
  time: string;
  recordedBy: string;
  complaint: string;
  labs: string[];
  results: string[];
  diagnosis: string;
  diagnosisMethod: string;
  rx: string[];
  newbornRx?: string[];
  medicationOrders?: MedicationOrder[];
  rxStatus: string;
  outcome: string;
  notes: string;
  synced: boolean;
  status?: '' | 'open';
  stage?: 1 | 2;
  bypassReason?: string;
  extra?: Record<string, string>;
  occurredAt?: string;
}

export interface LabTask {
  uid: string;
  patientId: string;
  patientName: string;
  tests: string;
  items: string[];
  encounterUid?: string;
  createdAt: string;
}

export interface PharmacyTask {
  uid: string;
  patientId: string;
  patientName: string;
  meds: string;
  items: string[];
  medicationOrders?: MedicationOrder[];
  encounterUid?: string;
  createdAt: string;
}

export interface Referral {
  id: string;
  patientId: string;
  patientName: string;
  from: string;
  fromFacilityId?: string;
  to: string;
  toFacilityId?: string;
  reason: string;
  urgency: 'Emergency' | 'Urgent' | 'Routine';
  treatmentGiven: string;
  summaryLines: string[];
  status: 'Queued' | 'Delivered' | 'Accepted' | 'Completed';
  time: string;
  feedback: string;
  autoAcceptPrompted?: boolean;
  acceptedAt?: string;
  completedAt?: string;
}

export interface NotificationItem {
  uid: string;
  kind: 'lab' | 'ph' | 'ref';
  patientId: string;
  patientName: string;
  encounterUid?: string;
  text: string;
  read: boolean;
  time: string;
}

export interface ShareLogEntry {
  uid: string;
  patientName: string;
  channel: string;
  target: string;
  reason: string;
  time: string;
}

export interface CaseNotification {
  uid: string;
  patientName: string;
  patientId: string;
  facilityId?: string;
  disease: string;
  onsetDate: string;
  symptoms: string[];
  sampleTaken: string;
  notes: string;
  time: string;
  synced: boolean;
}

export interface SurveillanceSignal {
  disease: string;
  location: string;
  detail: string;
  status: 'Alert' | 'Watch' | 'Normal';
  threshold: string;
  affectedFacilities: string[];
  recommendedAction: string;
}

export interface DashboardDataset {
  title: string;
  subtitle: string;
  barTitle: string;
  bars: [string, number][];
  kpis: [string, string][];
  tableHeaders: string[];
  tableRows: string[][];
}

export interface CareSyncState {
  offline: boolean;
  pendingCount: number;
  syncedCount: number;
  lastSyncedLabel: string;
  muteSound: boolean;
  ninGateEnabled: boolean;
  facilityConfig: FacilityConfig;
  states: StateRecord[];
  lgas: LgaRecord[];
  facilities: Facility[];
  facilityMetrics: Record<string, FacilityHealthMetrics>;
  surveillanceNotifications: SurveillanceNotification[];
  adminAccounts: AdminAccount[];
  activeAdminAccountId: string | null;
  viewingFacilityId: string | null;
  adminViewContext?: AdminViewContext | null;
  position: StaffPosition;
  effectiveRole: EffectiveRole;
  activePermissions: AccessPermissions;
  staffName: string;
  staffId: string;
  staffAvatarUrl?: string;
  activeFacility: string;
  assistantGranted: boolean;
  patients: Patient[];
  encounters: Encounter[];
  labQueue: LabTask[];
  pharmQueue: PharmacyTask[];
  referrals: Referral[];
  notifications: NotificationItem[];
  staffList: StaffMember[];
  shareLog: ShareLogEntry[];
  auditLog: string[];
  caseNotifications: CaseNotification[];
  verifiedPatients: Record<string, boolean>;
  emergencyOverrides: Record<string, string>;
}
