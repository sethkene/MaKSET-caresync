import {
  createInitialState,
  UNCONFIGURED_FACILITY_CONFIG,
} from '../data/initialData';
import {
  AdminAccount,
  CareSyncState,
  EffectiveRole,
  Facility,
  FacilityConfig,
  StaffMember,
} from '../types/caresync';

export interface HydrateResult {
  state: CareSyncState;
  invalidStoredFacilityNotice: string | null;
}

export function hydrateCareSyncState(
  parsed: Partial<CareSyncState>,
  liveOffline: boolean
): HydrateResult {
  const base = createInitialState();
  const states = parsed.states && parsed.states.length > 0 ? parsed.states : base.states;
  const lgas = parsed.lgas && parsed.lgas.length > 0 ? parsed.lgas : base.lgas;

  const facilities: Facility[] =
    parsed.facilities && parsed.facilities.length > 0
      ? parsed.facilities.map((f, idx) => {
          const matchedBase = base.facilities.find((bf) => bf.name === f.name || bf.id === f.id);
          const matchedState =
            states.find((s) => s.id === f.stateId || s.name === f.stateName) || states[0];
          const matchedLga =
            lgas.find((l) => l.id === f.lgaId || l.name === f.lga) ||
            lgas.find((l) => l.stateId === matchedState.id) ||
            lgas[0];

          return {
            id: f.id || matchedBase?.id || `fac-migrated-${idx + 1}`,
            code: f.code || matchedBase?.code || `MAK-MIG-${String(idx + 1).padStart(3, '0')}`,
            name: f.name,
            type: f.type || 'PHC',
            customTypeLabel: f.customTypeLabel,
            stateId: f.stateId || matchedBase?.stateId || matchedState.id,
            stateName: f.stateName || matchedBase?.stateName || matchedState.name,
            lgaId: f.lgaId || matchedBase?.lgaId || matchedLga.id,
            lga: f.lga || matchedBase?.lga || matchedLga.name,
            ward: f.ward || matchedBase?.ward || 'Central Ward',
            address:
              f.address ||
              matchedBase?.address ||
              `${f.lga}, ${f.stateName || matchedState.name}`,
            status: f.status || 'Active',
            isSample: f.isSample ?? matchedBase?.isSample,
          };
        })
      : base.facilities;

  let facilityConfig: FacilityConfig = { ...UNCONFIGURED_FACILITY_CONFIG };
  let invalidStoredFacilityNotice: string | null = null;

  const parsedCfg = parsed.facilityConfig;
  if (
    parsedCfg &&
    parsedCfg.configured &&
    parsedCfg.name &&
    parsedCfg.name !== 'Primary Health Centre (Unconfigured)'
  ) {
    const cleanName = parsedCfg.name.trim().toLowerCase();
    const matchedFac = facilities.find(
      (f) =>
        (parsedCfg.facilityId && f.id === parsedCfg.facilityId) ||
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

  const resolvedActiveFacility = facilityConfig.configured
    ? parsed.activeFacility &&
      parsed.activeFacility !== 'Primary Health Centre (Unconfigured)'
      ? parsed.activeFacility
      : facilityConfig.name
    : '';

  return {
    invalidStoredFacilityNotice,
    state: {
      ...base,
      ...parsed,
      offline: liveOffline,
      states,
      lgas,
      facilities,
      facilityConfig,
      facilityMetrics:
        parsed.facilityMetrics && Object.keys(parsed.facilityMetrics).length > 0
          ? { ...base.facilityMetrics, ...parsed.facilityMetrics }
          : base.facilityMetrics,
      surveillanceNotifications:
        parsed.surveillanceNotifications && parsed.surveillanceNotifications.length > 0
          ? parsed.surveillanceNotifications
          : base.surveillanceNotifications,
      adminAccounts:
        parsed.adminAccounts && parsed.adminAccounts.length > 0
          ? parsed.adminAccounts
          : base.adminAccounts,
      activeAdminAccountId: parsed.activeAdminAccountId ?? null,
      viewingFacilityId: parsed.viewingFacilityId ?? null,
      adminViewContext: parsed.adminViewContext ?? null,
      activePermissions: parsed.activePermissions || base.activePermissions,
      activeFacility: resolvedActiveFacility,
      staffList: (parsed.staffList && parsed.staffList.length > 0
        ? parsed.staffList
        : base.staffList
      ).map((s) =>
        s.fac === 'Primary Health Centre (Unconfigured)'
          ? {
              ...s,
              fac: '',
            }
          : s
      ),
    },
  };
}

export type OnboardingVerificationResult =
  | {
      ok: true;
      facilityConfig: FacilityConfig;
      staff: StaffMember;
      facility: Facility;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * TEMPORARY ADMINISTRATIVE DEMO TESTING MODE:
 * Disables the first-time Facility Configuration / Staff Onboarding screen so the app
 * opens directly from the splash screen to the login screen during admin demo testing.
 * Set to false after testing to reactivate the original FacilityOnboardingScreen flow.
 */
export const FACILITY_ONBOARDING_DISABLED_FOR_DEMO = true;

export function getPostSplashRoute(facilityConfig: FacilityConfig): 'login' | 'onboarding' {
  if (FACILITY_ONBOARDING_DISABLED_FOR_DEMO) {
    return 'login';
  }
  return facilityConfig.configured ? 'login' : 'onboarding';
}

export const DEMO_ONBOARDING_ENABLED = false;

export function verifyDemoStaffOnboarding(
  state: CareSyncState,
  email: string,
  fullName: string
): OnboardingVerificationResult {
  return verifyRegisteredStaffOnboarding(state, email, fullName);
}

/**
 * FUTURE PRODUCTION STAFF VERIFICATION:
 * Strictly validates email + full name against registered active staff records and derives
 * the assigned facility from the staff registry. Kept separate from temporary demo mode.
 */
export function verifyRegisteredStaffOnboarding(
  state: CareSyncState,
  email: string,
  fullName: string
): OnboardingVerificationResult {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = fullName.trim().toLowerCase();

  if (!cleanEmail || !cleanName) {
    return {
      ok: false,
      error: 'Enter both your registered email address and your full name.',
    };
  }

  const matched = state.staffList.find(
    (s) =>
      s.email.trim().toLowerCase() === cleanEmail &&
      s.name.trim().toLowerCase() === cleanName
  );

  if (!matched) {
    return {
      ok: false,
      error:
        'No registered staff record matches that email address and full name. Contact your Officer-in-Charge to register your staff account before configuring this device.',
    };
  }

  if (matched.status !== 'Active') {
    return {
      ok: false,
      error: `Your staff account (${matched.name}) is currently ${matched.status}. Contact your Officer-in-Charge.`,
    };
  }

  const matchedFacility = state.facilities.find(
    (f) =>
      (matched.facilityId && f.id === matched.facilityId) ||
      f.name.trim().toLowerCase() === matched.fac.trim().toLowerCase()
  );

  if (!matchedFacility) {
    return {
      ok: false,
      error: `Assigned facility "${matched.fac}" was not found in the registered facilities directory. Contact your Officer-in-Charge.`,
    };
  }

  if (matchedFacility.status !== 'Active') {
    return {
      ok: false,
      error: `Assigned facility "${matchedFacility.name}" is currently ${matchedFacility.status} and cannot be bound to this device. Contact your LGA Administrator.`,
    };
  }

  const facilityConfig: FacilityConfig = {
    configured: true,
    facilityId: matchedFacility.id,
    code: matchedFacility.code,
    name: matchedFacility.name,
    type: matchedFacility.type,
    lgaId: matchedFacility.lgaId,
    lga: matchedFacility.lga,
    stateId: matchedFacility.stateId,
    stateName: matchedFacility.stateName,
    ward: matchedFacility.ward,
    address: matchedFacility.address,
  };

  return {
    ok: true,
    facilityConfig,
    staff: matched,
    facility: matchedFacility,
  };
}

export function verifyStaffOnboarding(
  state: CareSyncState,
  email: string,
  fullName: string
): OnboardingVerificationResult {
  return verifyRegisteredStaffOnboarding(state, email, fullName);
}

export type SignInResolution =
  | {
      ok: true;
      kind: 'admin';
      account: AdminAccount;
      activeFacility: string;
    }
  | {
      ok: true;
      kind: 'staff';
      staff: StaffMember;
      effectiveRole: EffectiveRole;
    }
  | {
      ok: false;
      error: string;
      requireOnboarding?: boolean;
    };

export function resolveSignInAttempt(
  state: CareSyncState,
  username: string,
  password: string
): SignInResolution {
  const u = username.trim();
  const p = password.trim();
  if (!u || !p) {
    return { ok: false, error: 'Enter your username or staff ID and password' };
  }

  const q = u.toLowerCase();

  // 1. Designated demo shortcut 'admin' -> resolves ONLY to designated Supreme Admin demo account (SUP-0001)
  //    or exact match against registered administrative accounts (never arbitrary substring escalation)
  const matchedAdmin =
    q === 'admin'
      ? state.adminAccounts.find((a) => a.role === 'supreme_admin')
      : state.adminAccounts.find(
          (a) =>
            a.username.toLowerCase() === q ||
            a.id.toLowerCase() === q ||
            a.email.toLowerCase() === q
        );

  if (matchedAdmin) {
    if (matchedAdmin.status !== 'Active') {
      return {
        ok: false,
        error: `Administrative account is ${matchedAdmin.status}. Contact Supreme Admin.`,
      };
    }
    const assignedFac = state.facilities.find(
      (f) => f.id === matchedAdmin.assignedFacilityId
    );
    return {
      ok: true,
      kind: 'admin',
      account: matchedAdmin,
      activeFacility: assignedFac?.name || state.facilityConfig.name || '',
    };
  }

  // 2. Clinical staff sign-in requires completed device facility configuration
  if (!state.facilityConfig.configured) {
    return {
      ok: false,
      error: 'Complete one-time facility configuration before clinical staff sign-in.',
      requireOnboarding: true,
    };
  }

  // 3. Enrolled clinical staff lookup (OC-determined permissions & status)
  const matched = state.staffList.find(
    (s) =>
      s.username.toLowerCase() === q ||
      s.id.toLowerCase() === q ||
      s.email.toLowerCase() === q ||
      s.name.toLowerCase() === q
  );

  if (matched) {
    if (matched.status !== 'Active') {
      if (matched.status === 'Blocked') {
        return { ok: false, error: 'Access blocked by the administrator.' };
      }
      if (matched.status === 'Terminated') {
        return {
          ok: false,
          error: 'Your access has been terminated. Contact your Officer in Charge.',
        };
      }
      return {
        ok: false,
        error: 'Your access is suspended. Contact your Officer in Charge.',
      };
    }

    const sameFacility =
      matched.facilityId && state.facilityConfig.facilityId
        ? matched.facilityId === state.facilityConfig.facilityId
        : matched.fac.trim().toLowerCase() === state.facilityConfig.name.trim().toLowerCase();

    if (!sameFacility) {
      return {
        ok: false,
        error: `This device is configured for ${state.facilityConfig.name}. Contact your Officer-in-Charge if you belong to ${matched.fac}.`,
      };
    }

    const effectiveRole: EffectiveRole =
      matched.role === 'lab' && !matched.permissions.clinicalEncounters
        ? 'lab'
        : matched.role === 'pharm' && !matched.permissions.clinicalEncounters
          ? 'pharm'
          : matched.role === 'asst' &&
              !matched.permissions.clinicalEncounters &&
              !matched.permissions.patients
            ? 'asst'
            : 'nurse';

    return {
      ok: true,
      kind: 'staff',
      staff: matched,
      effectiveRole,
    };
  }

  return {
    ok: false,
    error: 'Invalid username, staff ID, or password.',
  };
}
