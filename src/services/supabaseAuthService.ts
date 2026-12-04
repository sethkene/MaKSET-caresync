import { defaultPermissionsForRole, isAdminRole } from '../data/initialData';
import { platformKeyProvider } from '../db/platformKeyProvider';
import {
  createEphemeralSupabaseClient,
  isSupabaseConfigured,
  supabase,
} from '../lib/supabase';
import { adminGeoRepository } from '../repositories/adminGeoRepository';
import {
  authCacheRepository,
  type CachedUserAccount,
  type InvitationStatus,
} from '../repositories/authCacheRepository';
import type {
  AccessPermissions,
  AdminAccount,
  AdminRole,
  CareSyncState,
  ClinicalRole,
  EffectiveRole,
  Facility,
  FacilityConfig,
  FacilityType,
  LgaRecord,
  StaffMember,
  StaffStatus,
  StateRecord,
} from '../types/caresync';

export interface InviteSessionContext {
  authUserId: string;
  email: string;
  accountId: string | null;
  staffCode: string | null;
  onboardingRole: string | null;
  assignedFacilityId: string | null;
  hasInitialPasswordHint: boolean;
}

export type OnboardingFacilityLookupResult =
  | {
      ok: true;
      facility: Facility;
      facilityConfig: FacilityConfig;
      invitationStatus: InvitationStatus;
      mustChangePassword: boolean;
      hasCompletedSetup: boolean;
    }
  | {
      ok: false;
      error: string;
    };

export interface AuthenticatedSessionPayload {
  ok: true;
  authMode: 'supabase' | 'offline-sqlite';
  kind: 'admin' | 'staff';
  userId: string;
  authUserId: string | null;
  authLoginEmail: string | null;
  role: AdminRole | ClinicalRole;
  effectiveRole: EffectiveRole;
  staffName: string;
  staffId: string;
  activeFacility: string;
  assignedFacilityId: string | null;
  assignedStateId: string | null;
  assignedLgaId: string | null;
  permissions: AccessPermissions;
  linkedNow?: boolean;
  invitationStatus?: InvitationStatus;
  mustChangePassword?: boolean;
  onboardingCompletedAt?: string | null;
  passwordUpdatedAt?: string | null;
  refreshedAdminAccount?: AdminAccount;
  refreshedStaffMember?: StaffMember;
  warningMessage?: string;
}

export interface AuthenticationFailure {
  ok: false;
  error: string;
  requireOnboarding?: boolean;
}

export type MaKsetAuthResult = AuthenticatedSessionPayload | AuthenticationFailure;

interface RpcAccountPayload {
  id: string;
  authUserId: string | null;
  staffCode: string;
  username: string;
  fullName: string;
  contactEmail: string | null;
  authLoginEmail: string | null;
  role: AdminRole | ClinicalRole;
  status: StaffStatus;
  assignedStateId: string | null;
  assignedLgaId: string | null;
  assignedFacilityId: string | null;
  facilityName: string;
  invitationStatus?: InvitationStatus;
  invitedAt?: string | null;
  onboardingCompletedAt?: string | null;
  passwordUpdatedAt?: string | null;
  mustChangePassword?: boolean;
  permissions: AccessPermissions;
}

interface RpcStaffProfileResponse {
  ok: boolean;
  reason?: string;
  status?: StaffStatus;
  message?: string;
  linkedNow?: boolean;
  account?: RpcAccountPayload;
}

interface RpcVerifyOnboardingResponse {
  ok: boolean;
  error?: string;
  facility?: {
    id: string;
    code: string;
    name: string;
    type: FacilityType;
    lgaId: string;
    lga: string;
    stateId: string;
    stateName: string;
    ward: string;
    address: string;
  };
  onboarding?: {
    invitationStatus?: InvitationStatus;
    mustChangePassword?: boolean;
    hasCompletedSetup?: boolean;
  };
}

export function deriveCanonicalStaffAuthEmail(input: {
  authLoginEmail?: string | null;
  contactEmail?: string | null;
  username?: string | null;
  staffCode?: string | null;
  id?: string | null;
}): string {
  const existingAuth = input.authLoginEmail?.trim().toLowerCase();
  if (existingAuth && existingAuth.includes('@')) {
    return existingAuth;
  }
  const contact = input.contactEmail?.trim().toLowerCase();
  if (contact && contact.includes('@')) {
    return contact;
  }
  const slug = (input.username || input.staffCode || input.id || 'staff')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  return `${slug || 'staff'}@staff.makset.ng`;
}

function buildCandidateAuthEmails(
  identifier: string,
  cached: CachedUserAccount | null
): string[] {
  const clean = identifier.trim().toLowerCase();
  const candidates: string[] = [];
  const push = (val?: string | null) => {
    const norm = val?.trim().toLowerCase();
    if (norm && norm.includes('@') && !candidates.includes(norm)) {
      candidates.push(norm);
    }
  };

  if (cached) {
    push(cached.authLoginEmail);
    push(cached.contactEmail);
    push(`${cached.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')}@staff.makset.ng`);
    push(`${cached.staffCode.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')}@staff.makset.ng`);
  }

  if (clean.includes('@')) {
    push(clean);
  } else if (clean === 'admin') {
    push('supreme@makset.gov.ng');
    push('supreme@staff.makset.ng');
  } else {
    const slug = clean.replace(/[^a-z0-9._-]/g, '');
    if (slug) {
      push(`${slug}@staff.makset.ng`);
      push(`${slug}@makset.phc`);
      push(`${slug}@makset.ng`);
    }
  }

  return candidates;
}

function computeEffectiveRole(
  role: AdminRole | ClinicalRole,
  permissions: AccessPermissions
): EffectiveRole {
  if (isAdminRole(role)) {
    return 'admin';
  }
  if (role === 'lab' && !permissions.clinicalEncounters) return 'lab';
  if (role === 'pharm' && !permissions.clinicalEncounters) return 'pharm';
  if (role === 'asst' && !permissions.clinicalEncounters && !permissions.patients) {
    return 'asst';
  }
  return 'nurse';
}

function formatInactiveStatusError(status: StaffStatus | string, isAdmin: boolean): string {
  if (isAdmin) {
    return `Administrative account is ${status}. Contact Supreme Admin.`;
  }
  if (status === 'Blocked') {
    return 'Access blocked by the administrator.';
  }
  if (status === 'Terminated') {
    return 'Your access has been terminated. Contact your Officer in Charge.';
  }
  return 'Your access is suspended. Contact your Officer in Charge.';
}

function isNetworkOrUnavailableAuthError(errMsg: string): boolean {
  const lower = errMsg.toLowerCase();
  return (
    lower.includes('fetch') ||
    lower.includes('network') ||
    lower.includes('timeout') ||
    lower.includes('failed to fetch') ||
    lower.includes('load failed') ||
    lower.includes('networkerror')
  );
}

function mapCloudAccountToPayload(
  refreshed: CachedUserAccount,
  authMode: 'supabase' | 'offline-sqlite',
  activeFacility: string,
  opts?: { linkedNow?: boolean; warningMessage?: string }
): AuthenticatedSessionPayload {
  const adminAccount = isAdminRole(refreshed.role);
  return {
    ok: true,
    authMode,
    kind: adminAccount ? 'admin' : 'staff',
    userId: refreshed.id,
    authUserId: refreshed.authUserId,
    authLoginEmail: refreshed.authLoginEmail,
    role: refreshed.role,
    effectiveRole: computeEffectiveRole(refreshed.role, refreshed.permissions),
    staffName: refreshed.fullName,
    staffId: refreshed.id,
    activeFacility,
    assignedFacilityId: refreshed.assignedFacilityId,
    assignedStateId: refreshed.assignedStateId,
    assignedLgaId: refreshed.assignedLgaId,
    permissions: adminAccount
      ? defaultPermissionsForRole(refreshed.role)
      : refreshed.permissions,
    linkedNow: opts?.linkedNow,
    invitationStatus: refreshed.invitationStatus,
    mustChangePassword: refreshed.mustChangePassword,
    onboardingCompletedAt: refreshed.onboardingCompletedAt,
    passwordUpdatedAt: refreshed.passwordUpdatedAt,
    warningMessage: opts?.warningMessage,
    refreshedAdminAccount: adminAccount
      ? {
          id: refreshed.id,
          username: refreshed.username,
          password: '',
          name: refreshed.fullName,
          email: refreshed.contactEmail || refreshed.authLoginEmail || '',
          role: refreshed.role as AdminRole,
          status: refreshed.status,
          assignedStateId: refreshed.assignedStateId || undefined,
          assignedLgaId: refreshed.assignedLgaId || undefined,
          assignedFacilityId: refreshed.assignedFacilityId || undefined,
          createdAt: refreshed.createdAt,
        }
      : undefined,
    refreshedStaffMember: !adminAccount
      ? {
          id: refreshed.id,
          username: refreshed.username,
          password: '',
          name: refreshed.fullName,
          email: refreshed.contactEmail || refreshed.authLoginEmail || '',
          role: refreshed.role as ClinicalRole,
          facilityId: refreshed.assignedFacilityId || undefined,
          fac: refreshed.facilityName,
          status: refreshed.status,
          permissions: refreshed.permissions,
        }
      : undefined,
  };
}

function scrubBrowserAuthUrl(targetPath = '/invite'): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
    window.history.replaceState({}, document.title, targetPath);
  }
}

export async function consumeInviteUrlIfPresent(rawUrl?: string): Promise<{
  detected: boolean;
  invite?: InviteSessionContext;
  error?: string;
}> {
  const href = rawUrl || (typeof window !== 'undefined' ? window.location.href : '');
  if (!href) {
    return { detected: false };
  }

  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    return { detected: false };
  }

  const hashParams =
    parsed.hash && parsed.hash.startsWith('#')
      ? new URLSearchParams(parsed.hash.slice(1))
      : new URLSearchParams();
  const code = parsed.searchParams.get('code');
  const tokenHash = parsed.searchParams.get('token_hash') || hashParams.get('token_hash');
  const otpType = parsed.searchParams.get('type') || hashParams.get('type');
  const accessToken =
    hashParams.get('access_token') || parsed.searchParams.get('access_token');
  const refreshToken =
    hashParams.get('refresh_token') || parsed.searchParams.get('refresh_token');
  const errorDesc =
    parsed.searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    parsed.searchParams.get('error') ||
    hashParams.get('error');

  const isInviteRoute =
    parsed.pathname === '/invite' ||
    href.startsWith('ng.makset.phc://onboarding') ||
    Boolean(code) ||
    Boolean(tokenHash) ||
    Boolean(accessToken && refreshToken);

  if (!isInviteRoute) {
    return { detected: false };
  }

  if (errorDesc) {
    if (!rawUrl) scrubBrowserAuthUrl('/invite');
    return {
      detected: true,
      error: 'This invitation link is invalid or has expired. Ask your administrator to send a new invitation.',
    };
  }

  if (!code && !(tokenHash && otpType) && !(accessToken && refreshToken)) {
    return { detected: false };
  }

  if (!isSupabaseConfigured || !supabase) {
    return {
      detected: true,
      error: 'Cloud authentication is not configured on this device.',
    };
  }

  try {
    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) {
        if (!rawUrl) scrubBrowserAuthUrl('/invite');
        return {
          detected: true,
          error: 'Unable to validate invitation link. It may have expired or already been used.',
        };
      }
    } else if (tokenHash && otpType) {
      const allowedTypes = new Set(['invite', 'email', 'recovery', 'signup', 'magiclink']);
      const safeType = allowedTypes.has(otpType) ? otpType : 'invite';
      const { error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: safeType as 'invite' | 'email' | 'recovery' | 'signup' | 'magiclink',
      });
      if (error) {
        if (!rawUrl) scrubBrowserAuthUrl('/invite');
        return {
          detected: true,
          error: 'Unable to validate invitation token. Request a fresh invitation from your administrator.',
        };
      }
    } else if (accessToken && refreshToken) {
      const { error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      if (error) {
        if (!rawUrl) scrubBrowserAuthUrl('/invite');
        return {
          detected: true,
          error: 'Unable to open invitation session. Request a fresh invitation from your administrator.',
        };
      }
    }

    if (!rawUrl) scrubBrowserAuthUrl('/invite');

    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();

    if (userErr || !user || !user.email) {
      return {
        detected: true,
        error: 'Unable to verify the invited account session. Please reopen the invitation link.',
      };
    }

    const meta = (user.user_metadata || {}) as Record<string, unknown>;
    const onboardingRole =
      typeof meta.onboarding_role === 'string' ? meta.onboarding_role : null;

    return {
      detected: true,
      invite: {
        authUserId: user.id,
        email: user.email.toLowerCase(),
        accountId: typeof meta.makset_account_id === 'string' ? meta.makset_account_id : null,
        staffCode: typeof meta.staff_code === 'string' ? meta.staff_code : null,
        onboardingRole,
        assignedFacilityId:
          typeof meta.assigned_facility_id === 'string' ? meta.assigned_facility_id : null,
        hasInitialPasswordHint:
          onboardingRole !== null &&
          ['nurse', 'lab', 'pharm', 'asst'].includes(onboardingRole),
      },
    };
  } catch {
    if (!rawUrl) scrubBrowserAuthUrl('/invite');
    return {
      detected: true,
      error: 'Unable to process invitation link. Check your internet connection and try again.',
    };
  }
}

export async function verifyStaffFacilityInSupabase(
  email: string,
  fullName: string
): Promise<OnboardingFacilityLookupResult> {
  if (!isSupabaseConfigured || !supabase) {
    return {
      ok: false,
      error: 'Cloud authentication is unavailable while offline or unconfigured.',
    };
  }

  const cleanEmail = email.trim();
  const cleanName = fullName.trim();
  if (!cleanEmail || !cleanName) {
    return {
      ok: false,
      error: 'Enter both your registered email address and your full name.',
    };
  }

  try {
    const fingerprint = await platformKeyProvider.getOrCreateDeviceFingerprint();
    const { data, error } = await supabase.rpc('verify_staff_onboarding_facility', {
      p_email: cleanEmail,
      p_full_name: cleanName,
      p_device_fingerprint: fingerprint,
    });

    if (error) {
      return {
        ok: false,
        error:
          'Unable to verify a matching active staff registration right now. Check your network and try again.',
      };
    }

    const res = data as RpcVerifyOnboardingResponse | null;
    if (!res || !res.ok || !res.facility) {
      return {
        ok: false,
        error:
          res?.error ||
          'Unable to verify a matching active staff registration. Check your registered email address and full name, or contact your Officer-in-Charge / Administrator.',
      };
    }

    const fac: Facility = {
      id: res.facility.id,
      code: res.facility.code,
      name: res.facility.name,
      type: res.facility.type || 'PHC',
      stateId: res.facility.stateId,
      stateName: res.facility.stateName,
      lgaId: res.facility.lgaId,
      lga: res.facility.lga,
      ward: res.facility.ward || 'Central Ward',
      address: res.facility.address || `${res.facility.lga}, ${res.facility.stateName}`,
      status: 'Active',
    };

    const facilityConfig: FacilityConfig = {
      configured: true,
      facilityId: fac.id,
      code: fac.code,
      name: fac.name,
      type: fac.type,
      lgaId: fac.lgaId,
      lga: fac.lga,
      stateId: fac.stateId,
      stateName: fac.stateName,
      ward: fac.ward,
      address: fac.address,
    };

    return {
      ok: true,
      facility: fac,
      facilityConfig,
      invitationStatus: res.onboarding?.invitationStatus || 'invited',
      mustChangePassword: Boolean(res.onboarding?.mustChangePassword),
      hasCompletedSetup: Boolean(res.onboarding?.hasCompletedSetup),
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach MaKSET verification service. Check your internet connection.',
    };
  }
}

export async function registerDeviceInSupabase(
  facilityId: string,
  onboardedByUserId?: string
): Promise<void> {
  if (!isSupabaseConfigured || !supabase || !facilityId) return;
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.access_token) return;

    const fingerprint = await platformKeyProvider.getOrCreateDeviceFingerprint();
    const now = new Date().toISOString();
    await supabase.from('device_registrations').upsert(
      {
        device_fingerprint: fingerprint,
        facility_id: facilityId,
        configured: true,
        onboarded_by_user_id: onboardedByUserId || null,
        onboarded_at: now,
        last_seen_at: now,
        updated_at: now,
      },
      { onConflict: 'device_fingerprint' }
    );
  } catch {
    // Device sync is retried automatically when online session is active
  }
}

export async function completeInvitedOnboardingSetup(params: {
  email: string;
  usernameOrCode: string;
  initialPassword?: string;
  newPassword: string;
  confirmPassword: string;
  facility: Facility;
  facilityConfig: FacilityConfig;
  requireInitialPassword: boolean;
}): Promise<
  | (AuthenticatedSessionPayload & {
      facility: Facility;
      facilityConfig: FacilityConfig;
    })
  | AuthenticationFailure
> {
  if (!isSupabaseConfigured || !supabase) {
    return {
      ok: false,
      error: 'Cloud authentication is required to complete invitation setup.',
    };
  }

  const cleanIdent = params.usernameOrCode.trim();
  const cleanInitial = (params.initialPassword || '').trim();
  const cleanNew = params.newPassword.trim();
  const cleanConfirm = params.confirmPassword.trim();

  if (!cleanIdent) {
    return { ok: false, error: 'Enter your assigned username or staff ID.' };
  }
  if (params.requireInitialPassword && !cleanInitial) {
    return { ok: false, error: 'Enter the initial password issued by your Officer-in-Charge.' };
  }
  if (cleanNew.length < 8) {
    return { ok: false, error: 'Choose a personal password of at least 8 characters.' };
  }
  if (cleanNew !== cleanConfirm) {
    return { ok: false, error: 'New password and confirmation do not match.' };
  }

  if (params.requireInitialPassword) {
    const ephemeral = createEphemeralSupabaseClient();
    if (!ephemeral) {
      return { ok: false, error: 'Unable to initialize verification client.' };
    }
    const { error: initErr } = await ephemeral.auth.signInWithPassword({
      email: params.email.trim().toLowerCase(),
      password: cleanInitial,
    });
    if (initErr) {
      return {
        ok: false,
        error: 'The initial password entered does not match your account.',
      };
    }
  }

  const {
    data: { user: activeUser },
    error: activeErr,
  } = await supabase.auth.getUser();

  if (activeErr || !activeUser) {
    return {
      ok: false,
      error: 'Your invitation session has expired. Please reopen your invitation link.',
    };
  }

  const { error: updateErr } = await supabase.auth.updateUser({
    password: cleanNew,
  });
  if (updateErr) {
    return {
      ok: false,
      error: updateErr.message || 'Unable to set your new password.',
    };
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('complete_staff_onboarding', {
    p_username_or_code: cleanIdent,
    p_password_updated: true,
  });

  if (rpcError) {
    return {
      ok: false,
      error: 'Unable to finalize account onboarding right now. Check your network and try again.',
    };
  }

  const res = rpcData as RpcStaffProfileResponse | null;
  if (!res || !res.ok || !res.account) {
    return {
      ok: false,
      error: res?.message || 'The username or staff ID does not match this invited account.',
    };
  }

  const cloudAcc = res.account;

  await adminGeoRepository.seedGeographyIfEmpty(
    [
      {
        id: params.facility.stateId,
        name: params.facility.stateName,
        code: params.facility.stateId.replace(/^state-/, '').slice(0, 3).toUpperCase() || 'ST',
        zone: 'Nigeria',
      },
    ],
    [
      {
        id: params.facility.lgaId,
        stateId: params.facility.stateId,
        name: params.facility.lga,
        code: params.facility.lgaId.replace(/^lga-/, '').slice(0, 3).toUpperCase() || 'LGA',
      },
    ],
    [params.facility]
  );

  await adminGeoRepository.saveDeviceConfig(params.facilityConfig, {
    actorId: cloudAcc.id,
    actorName: cloudAcc.fullName,
  });

  await registerDeviceInSupabase(params.facility.id, cloudAcc.id);

  const refreshed = await authCacheRepository.upsertAccount(
    {
      id: cloudAcc.id,
      authUserId: cloudAcc.authUserId,
      authLoginEmail: cloudAcc.authLoginEmail || params.email.trim().toLowerCase(),
      staffCode: cloudAcc.staffCode,
      username: cloudAcc.username,
      fullName: cloudAcc.fullName,
      contactEmail: cloudAcc.contactEmail || params.email.trim().toLowerCase(),
      role: cloudAcc.role,
      status: cloudAcc.status,
      assignedStateId: cloudAcc.assignedStateId || undefined,
      assignedLgaId: cloudAcc.assignedLgaId || undefined,
      assignedFacilityId: cloudAcc.assignedFacilityId || params.facility.id,
      facilityName: cloudAcc.facilityName || params.facility.name,
      permissions: cloudAcc.permissions,
      invitationStatus: 'completed',
      invitedAt: cloudAcc.invitedAt ?? null,
      onboardingCompletedAt: cloudAcc.onboardingCompletedAt ?? new Date().toISOString(),
      passwordUpdatedAt: cloudAcc.passwordUpdatedAt ?? new Date().toISOString(),
      mustChangePassword: false,
    },
    cleanNew
  );

  const payload = mapCloudAccountToPayload(
    refreshed,
    'supabase',
    params.facility.name || cloudAcc.facilityName
  );

  return {
    ...payload,
    facility: params.facility,
    facilityConfig: params.facilityConfig,
  };
}

export async function completePendingPasswordChange(params: {
  accountId: string;
  usernameOrCode: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ ok: true; passwordUpdatedAt: string } | { ok: false; error: string }> {
  const cleanNew = params.newPassword.trim();
  const cleanConfirm = params.confirmPassword.trim();
  if (cleanNew.length < 8) {
    return { ok: false, error: 'Choose a personal password of at least 8 characters.' };
  }
  if (cleanNew !== cleanConfirm) {
    return { ok: false, error: 'New password and confirmation do not match.' };
  }

  const now = new Date().toISOString();
  if (isSupabaseConfigured && supabase) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.access_token) {
      const { error: updateErr } = await supabase.auth.updateUser({
        password: cleanNew,
      });
      if (updateErr) {
        return {
          ok: false,
          error: updateErr.message || 'Unable to update your password.',
        };
      }
      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        'complete_staff_onboarding',
        {
          p_username_or_code: params.usernameOrCode.trim(),
          p_password_updated: true,
        }
      );
      const res = rpcData as RpcStaffProfileResponse | null;
      if (rpcErr || !res?.ok) {
        return {
          ok: false,
          error: res?.message || 'Unable to save password update status.',
        };
      }
    }
  }

  await authCacheRepository.updateAccountPasswordAndOnboarding(
    params.accountId,
    cleanNew,
    {
      invitationStatus: 'completed',
      onboardingCompletedAt: now,
      passwordUpdatedAt: now,
      mustChangePassword: false,
    }
  );

  return { ok: true, passwordUpdatedAt: now };
}

async function verifyOfflineLocalLogin(
  state: CareSyncState,
  identifier: string,
  password: string,
  warningMessage?: string
): Promise<MaKsetAuthResult> {
  const verify = await authCacheRepository.verifyOfflineCredentials(
    identifier,
    password,
    state.facilityConfig.facilityId
  );

  if (!verify.ok) {
    if (verify.reason === 'inactive' && verify.account) {
      return {
        ok: false,
        error: formatInactiveStatusError(
          verify.status || verify.account.status,
          isAdminRole(verify.account.role)
        ),
      };
    }
    if (verify.reason === 'invalid_secret') {
      return { ok: false, error: 'Invalid username, staff ID, or password.' };
    }
    if (verify.reason === 'no_offline_verifier') {
      return {
        ok: false,
        error:
          'This account has not signed in on this device yet. Connect to the internet once to enable offline sign-in.',
      };
    }
    return { ok: false, error: 'Invalid username, staff ID, or password.' };
  }

  const acc = verify.account;
  const adminAccount = isAdminRole(acc.role);

  if (adminAccount) {
    const matchedFac = state.facilities.find((f) => f.id === acc.assignedFacilityId);
    const activeFacility = matchedFac?.name || acc.facilityName || state.facilityConfig.name || '';
    return mapCloudAccountToPayload(acc, 'offline-sqlite', activeFacility, {
      warningMessage,
    });
  }

  if (!state.facilityConfig.configured) {
    return {
      ok: false,
      error: 'Complete one-time facility configuration before clinical staff sign-in.',
      requireOnboarding: true,
    };
  }

  const sameFacility =
    acc.assignedFacilityId && state.facilityConfig.facilityId
      ? acc.assignedFacilityId === state.facilityConfig.facilityId
      : acc.facilityName.trim().toLowerCase() === state.facilityConfig.name.trim().toLowerCase();

  if (!sameFacility) {
    return {
      ok: false,
      error: `This device is configured for ${state.facilityConfig.name}. Contact your Officer-in-Charge if you belong to ${acc.facilityName || 'another facility'}.`,
    };
  }

  return mapCloudAccountToPayload(
    acc,
    'offline-sqlite',
    state.facilityConfig.name || acc.facilityName,
    { warningMessage }
  );
}

export async function authenticateStaffOrAdmin(params: {
  state: CareSyncState;
  identifier: string;
  password: string;
}): Promise<MaKsetAuthResult> {
  const cleanId = params.identifier.trim();
  const cleanPass = params.password.trim();

  if (!cleanId || !cleanPass) {
    return { ok: false, error: 'Enter your username or staff ID and password' };
  }

  const isOnline =
    !params.state.offline &&
    (typeof navigator === 'undefined' ? true : navigator.onLine);

  const cachedAccount = await authCacheRepository.findByIdentifier(
    cleanId,
    params.state.facilityConfig.facilityId
  );

  // Offline-first path: validate locally against SQLite PBKDF2 verifier
  if (!isOnline || !isSupabaseConfigured || !supabase) {
    return verifyOfflineLocalLogin(params.state, cleanId, cleanPass);
  }

  // Online path: authenticate against Supabase Auth first
  const emailCandidates = buildCandidateAuthEmails(cleanId, cachedAccount);
  let signedInSession = false;
  let usedEmail: string | null = null;
  let lastAuthError = '';

  for (const email of emailCandidates) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: cleanPass,
    });

    if (!error && data.session && data.user) {
      signedInSession = true;
      usedEmail = data.user.email || email;
      break;
    }

    if (error) {
      lastAuthError = error.message || '';
      if (isNetworkOrUnavailableAuthError(lastAuthError)) {
        return verifyOfflineLocalLogin(
          params.state,
          cleanId,
          cleanPass,
          'Cloud authentication unreachable; signed in using verified offline SQLite credentials.'
        );
      }
      if (lastAuthError.toLowerCase().includes('email not confirmed')) {
        return {
          ok: false,
          error:
            'Please open the MaKSET invitation link sent to your email address to activate your account before signing in.',
        };
      }
    }
  }

  if (signedInSession) {
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'link_and_fetch_staff_profile'
    );

    if (rpcError) {
      const rpcMsg = rpcError.message || 'Unable to verify staff profile.';
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      if (isNetworkOrUnavailableAuthError(rpcMsg)) {
        return verifyOfflineLocalLogin(params.state, cleanId, cleanPass);
      }
      return {
        ok: false,
        error:
          'Cloud authorization check failed. Ensure Stage 4 database policies are deployed.',
      };
    }

    const res = rpcData as RpcStaffProfileResponse | null;
    if (!res || !res.ok || !res.account) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      return {
        ok: false,
        error:
          res?.message ||
          'No active MaKSET staff profile is authorized for this login.',
      };
    }

    const cloudAcc = res.account;
    const adminAccount = isAdminRole(cloudAcc.role);

    if (!adminAccount) {
      if (!params.state.facilityConfig.configured) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        return {
          ok: false,
          error: 'Complete one-time facility configuration before clinical staff sign-in.',
          requireOnboarding: true,
        };
      }

      const sameFacility =
        cloudAcc.assignedFacilityId && params.state.facilityConfig.facilityId
          ? cloudAcc.assignedFacilityId === params.state.facilityConfig.facilityId
          : cloudAcc.facilityName.trim().toLowerCase() ===
            params.state.facilityConfig.name.trim().toLowerCase();

      if (!sameFacility) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        return {
          ok: false,
          error: `This device is configured for ${params.state.facilityConfig.name}. Contact your Officer-in-Charge if you belong to ${cloudAcc.facilityName || 'another facility'}.`,
        };
      }
    }

    const refreshed = await authCacheRepository.upsertAccount(
      {
        id: cloudAcc.id,
        authUserId: cloudAcc.authUserId,
        authLoginEmail: cloudAcc.authLoginEmail || usedEmail,
        staffCode: cloudAcc.staffCode,
        username: cloudAcc.username,
        fullName: cloudAcc.fullName,
        contactEmail: cloudAcc.contactEmail || undefined,
        role: cloudAcc.role,
        status: cloudAcc.status,
        assignedStateId: cloudAcc.assignedStateId || undefined,
        assignedLgaId: cloudAcc.assignedLgaId || undefined,
        assignedFacilityId: cloudAcc.assignedFacilityId || undefined,
        facilityName: cloudAcc.facilityName,
        permissions: cloudAcc.permissions,
        invitationStatus: cloudAcc.invitationStatus,
        invitedAt: cloudAcc.invitedAt ?? null,
        onboardingCompletedAt: cloudAcc.onboardingCompletedAt ?? null,
        passwordUpdatedAt: cloudAcc.passwordUpdatedAt ?? null,
        mustChangePassword: Boolean(cloudAcc.mustChangePassword),
      },
      cleanPass
    );

    const activeFacility = adminAccount
      ? params.state.facilities.find((f) => f.id === cloudAcc.assignedFacilityId)?.name ||
        cloudAcc.facilityName ||
        params.state.facilityConfig.name ||
        ''
      : params.state.facilityConfig.name || cloudAcc.facilityName;

    return mapCloudAccountToPayload(refreshed, 'supabase', activeFacility, {
      linkedNow: Boolean(res.linkedNow),
    });
  }

  // If the account is already cloud-linked (authUserId != null), never allow local bypass on wrong password
  if (cachedAccount?.authUserId) {
    return { ok: false, error: 'Invalid username, staff ID, or password.' };
  }

  // Pre-provisioned local SQLite account fallback (preserves offline-first & pilot accounts until provisioned in Supabase Auth)
  const localAttempt = await verifyOfflineLocalLogin(
    params.state,
    cleanId,
    cleanPass,
    'Signed in with local SQLite account (not yet linked to Supabase Auth).'
  );
  return localAttempt;
}

export async function signOutMaKsetSession(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch {
    // Never block logout when offline
  }
}

export async function syncStaffAccountProvisioning(payload: {
  action: 'provision' | 'set_status';
  accountId: string;
  staffCode?: string;
  username?: string;
  fullName?: string;
  contactEmail?: string | null;
  authLoginEmail?: string | null;
  password?: string;
  sendInvite?: boolean;
  inviteRedirectTo?: string;
  role?: string;
  status?: StaffStatus;
  assignedStateId?: string | null;
  assignedLgaId?: string | null;
  assignedFacilityId?: string | null;
  facilityName?: string;
  stateRecord?: StateRecord;
  lgaRecord?: LgaRecord;
  facilityRecord?: {
    id: string;
    code: string;
    name: string;
    type: FacilityType;
    customTypeLabel?: string | null;
    stateId: string;
    stateName: string;
    lgaId: string;
    lgaName: string;
    ward: string;
    address: string;
    status: string;
    adminName?: string | null;
    adminEmail?: string | null;
  };
  permissions?: AccessPermissions;
}): Promise<{
  synced: boolean;
  error?: string;
  invitationStatus?: InvitationStatus;
  invitedAt?: string | null;
  mustChangePassword?: boolean;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { synced: false };
  }
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.access_token) {
      return { synced: false };
    }

    const { data, error } = await supabase.functions.invoke('provision-staff-auth', {
      body: payload,
    });

    if (error) {
      return { synced: false, error: error.message };
    }

    const invStatus = data?.invitationStatus
      ? (String(data.invitationStatus) as InvitationStatus)
      : undefined;
    const invitedAt = data?.invitedAt ? String(data.invitedAt) : null;
    const mustChangePassword =
      typeof data?.mustChangePassword === 'boolean' ? data.mustChangePassword : undefined;

    if (data?.authUserId && data?.accountId) {
      await authCacheRepository.bindAuthUser(
        String(data.accountId),
        String(data.authUserId),
        data.authLoginEmail ? String(data.authLoginEmail) : null,
        {
          invitationStatus: invStatus,
          invitedAt,
          mustChangePassword,
        }
      );
    }
    return {
      synced: true,
      invitationStatus: invStatus,
      invitedAt,
      mustChangePassword,
    };
  } catch (err) {
    return {
      synced: false,
      error: err instanceof Error ? err.message : 'Provisioning call failed',
    };
  }
}
