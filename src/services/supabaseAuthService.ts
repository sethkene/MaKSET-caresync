import { defaultPermissionsForRole, isAdminRole } from '../data/initialData';
import { platformKeyProvider } from '../db/platformKeyProvider';
import { sqliteClient } from '../db/sqliteClient';
import {
  createEphemeralSupabaseClient,
  isSupabaseConfigured,
  supabase,
} from '../lib/supabase';
import {
  adminGeoRepository,
  writeWebDeviceBindingMirror,
} from '../repositories/adminGeoRepository';
import {
  authCacheRepository,
  type CachedUserAccount,
  type InvitationStatus,
} from '../repositories/authCacheRepository';
import { getInviteRedirectUrl } from '../utils/mobile';
import type {
  AccessPermissions,
  AdminAccount,
  AdminRole,
  CareSyncState,
  ClinicalRole,
  EffectiveRole,
  Facility,
  FacilityConfig,
  FacilityHealthMetrics,
  FacilityType,
  InvestigationStatus,
  LgaRecord,
  StaffMember,
  StaffStatus,
  StateRecord,
  SurveillanceCaseClassification,
  SurveillanceNotification,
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
  resolvedFacility?: Facility;
  resolvedFacilityConfig?: FacilityConfig;
  syncedFacilities?: Facility[];
  syncedFacilityMetrics?: Record<string, FacilityHealthMetrics>;
  syncedSurveillance?: SurveillanceNotification[];
  syncedStaffList?: StaffMember[];
  syncedAdminAccounts?: AdminAccount[];
  cloudHydrated?: boolean;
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

function normalizeLoginIdentifier(identifier: string): string {
  const trimmed = identifier.trim();
  if (!trimmed) return '';
  return trimmed.includes('@') ? trimmed : trimmed.replace(/^@+/, '').trim();
}

function buildCandidateAuthEmails(
  identifier: string,
  cached: CachedUserAccount | null
): string[] {
  const clean = normalizeLoginIdentifier(identifier).toLowerCase();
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

async function resolveAndBindFacilityFromSupabase(
  cloudAcc: RpcAccountPayload,
  existingFacilities: Facility[],
  existingStates: StateRecord[],
  existingLgas: LgaRecord[]
): Promise<{ facility: Facility; facilityConfig: FacilityConfig } | null> {
  if (!cloudAcc.assignedFacilityId) return null;

  let facility: Facility | undefined = existingFacilities.find(
    (f) => f.id === cloudAcc.assignedFacilityId && f.status === 'Active'
  );
  let stateRec: StateRecord | undefined = facility
    ? existingStates.find((s) => s.id === facility!.stateId)
    : undefined;
  let lgaRec: LgaRecord | undefined = facility
    ? existingLgas.find((l) => l.id === facility!.lgaId)
    : undefined;

  if (!facility && isSupabaseConfigured && supabase) {
    const { data: facRow, error: facErr } = await supabase
      .from('facilities')
      .select(
        'id, code, name, type, custom_type_label, state_id, state_name, lga_id, lga_name, ward, address, status'
      )
      .eq('id', cloudAcc.assignedFacilityId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!facErr && facRow && facRow.status === 'Active') {
      facility = {
        id: String(facRow.id),
        code: String(facRow.code || ''),
        name: String(facRow.name || cloudAcc.facilityName || 'Assigned Facility'),
        type: (facRow.type as FacilityType) || 'PHC',
        customTypeLabel: facRow.custom_type_label
          ? String(facRow.custom_type_label)
          : undefined,
        stateId: String(facRow.state_id),
        stateName: String(facRow.state_name || ''),
        lgaId: String(facRow.lga_id),
        lga: String(facRow.lga_name || ''),
        ward: String(facRow.ward || 'Central Ward'),
        address: String(facRow.address || ''),
        status: 'Active',
        isSample: false,
      };
    }
  }

  if (!facility) {
    return null;
  }

  if (!stateRec && isSupabaseConfigured && supabase) {
    const { data: stRow } = await supabase
      .from('states')
      .select('id, name, code, zone')
      .eq('id', facility.stateId)
      .maybeSingle();
    if (stRow) {
      stateRec = {
        id: String(stRow.id),
        name: String(stRow.name),
        code: String(stRow.code),
        zone: String(stRow.zone || 'Nigeria'),
      };
    }
  }

  if (!lgaRec && isSupabaseConfigured && supabase) {
    const { data: lgaRow } = await supabase
      .from('lgas')
      .select('id, state_id, name, code')
      .eq('id', facility.lgaId)
      .maybeSingle();
    if (lgaRow) {
      lgaRec = {
        id: String(lgaRow.id),
        stateId: String(lgaRow.state_id),
        name: String(lgaRow.name),
        code: String(lgaRow.code),
      };
    }
  }

  const resolvedState: StateRecord = stateRec || {
    id: facility.stateId,
    name: facility.stateName,
    code: facility.stateId.replace(/^state-/, '').slice(0, 3).toUpperCase() || 'ST',
    zone: 'Nigeria',
  };

  const resolvedLga: LgaRecord = lgaRec || {
    id: facility.lgaId,
    stateId: facility.stateId,
    name: facility.lga,
    code: facility.lgaId.replace(/^lga-/, '').slice(0, 3).toUpperCase() || 'LGA',
  };

  const facilityConfig: FacilityConfig = {
    configured: true,
    facilityId: facility.id,
    code: facility.code,
    name: facility.name,
    type: facility.type,
    lgaId: facility.lgaId,
    lga: facility.lga,
    stateId: facility.stateId,
    stateName: facility.stateName,
    ward: facility.ward,
    address: facility.address,
  };

  writeWebDeviceBindingMirror({
    facilityConfig,
    facility,
    state: resolvedState,
    lga: resolvedLga,
    updatedAt: new Date().toISOString(),
  });

  try {
    await adminGeoRepository.seedGeographyIfEmpty(
      [resolvedState],
      [resolvedLga],
      [facility]
    );
    await adminGeoRepository.saveDeviceConfig(
      facilityConfig,
      {
        actorId: cloudAcc.id,
        actorName: cloudAcc.fullName,
      },
      {
        facility,
        state: resolvedState,
        lga: resolvedLga,
      }
    );
  } catch (err) {
    console.warn('[MaKSET Auth] Local SQLite facility bind fallback to Web mirror:', err);
  }

  await registerDeviceInSupabase(facility.id, cloudAcc.id);
  return { facility, facilityConfig };
}

function mapCloudAccountToPayload(
  refreshed: CachedUserAccount,
  authMode: 'supabase' | 'offline-sqlite',
  activeFacility: string,
  opts?: {
    linkedNow?: boolean;
    warningMessage?: string;
    resolvedFacility?: Facility;
    resolvedFacilityConfig?: FacilityConfig;
    syncedFacilities?: Facility[];
    syncedFacilityMetrics?: Record<string, FacilityHealthMetrics>;
    syncedSurveillance?: SurveillanceNotification[];
    syncedStaffList?: StaffMember[];
    syncedAdminAccounts?: AdminAccount[];
    cloudHydrated?: boolean;
  }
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
    resolvedFacility: opts?.resolvedFacility,
    resolvedFacilityConfig: opts?.resolvedFacilityConfig,
    syncedFacilities: opts?.syncedFacilities,
    syncedFacilityMetrics: opts?.syncedFacilityMetrics,
    syncedSurveillance: opts?.syncedSurveillance,
    syncedStaffList: opts?.syncedStaffList,
    syncedAdminAccounts: opts?.syncedAdminAccounts,
    cloudHydrated: opts?.cloudHydrated,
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

export interface RecoverySessionContext {
  authUserId: string;
  email: string;
  accountId: string | null;
  staffName: string;
  usernameOrCode: string;
  facilityName: string;
}

export async function consumeInviteUrlIfPresent(rawUrl?: string): Promise<{
  detected: boolean;
  invite?: InviteSessionContext;
  recovery?: RecoverySessionContext;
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
  const flowHint = parsed.searchParams.get('flow');
  const accessToken =
    hashParams.get('access_token') || parsed.searchParams.get('access_token');
  const refreshToken =
    hashParams.get('refresh_token') || parsed.searchParams.get('refresh_token');
  const errorDesc =
    parsed.searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    parsed.searchParams.get('error') ||
    hashParams.get('error');

  const isRecoveryLink =
    otpType === 'recovery' ||
    flowHint === 'recovery' ||
    parsed.pathname === '/reset-password';

  const isInviteRoute =
    parsed.pathname === '/invite' ||
    parsed.pathname === '/reset-password' ||
    href.startsWith('ng.makset.phc://onboarding') ||
    Boolean(code) ||
    Boolean(tokenHash) ||
    Boolean(accessToken && refreshToken);

  if (!isInviteRoute) {
    return { detected: false };
  }

  if (errorDesc) {
    if (!rawUrl) scrubBrowserAuthUrl(isRecoveryLink ? '/' : '/invite');
    return {
      detected: true,
      error: isRecoveryLink
        ? 'This password reset link is invalid or has expired. Request a new password reset link on the sign-in screen.'
        : 'This invitation link is invalid or has expired. Ask your administrator to send a new invitation.',
    };
  }

  if (!code && !(tokenHash && otpType) && !(accessToken && refreshToken)) {
    if ((parsed.pathname === '/invite' || parsed.pathname === '/reset-password') && isSupabaseConfigured && supabase) {
      try {
        const {
          data: { user },
          error: userErr,
        } = await supabase.auth.getUser();
        const meta = (user?.user_metadata || {}) as Record<string, unknown>;
        const onboardingRole =
          typeof meta.onboarding_role === 'string' ? meta.onboarding_role : null;
        const accountId =
          typeof meta.makset_account_id === 'string' ? meta.makset_account_id : null;

        if (!userErr && user?.email) {
          if (isRecoveryLink) {
            return {
              detected: true,
              recovery: {
                authUserId: user.id,
                email: user.email.toLowerCase(),
                accountId,
                staffName:
                  typeof meta.full_name === 'string' && meta.full_name.trim()
                    ? meta.full_name.trim()
                    : user.email.toLowerCase(),
                usernameOrCode:
                  typeof meta.staff_code === 'string' && meta.staff_code.trim()
                    ? meta.staff_code.trim()
                    : user.email.toLowerCase(),
                facilityName: 'MaKSET',
              },
            };
          }
          if (onboardingRole || accountId) {
            return {
              detected: true,
              invite: {
                authUserId: user.id,
                email: user.email.toLowerCase(),
                accountId,
                staffCode: typeof meta.staff_code === 'string' ? meta.staff_code : null,
                onboardingRole,
                assignedFacilityId:
                  typeof meta.assigned_facility_id === 'string' ? meta.assigned_facility_id : null,
                hasInitialPasswordHint:
                  onboardingRole !== null &&
                  ['nurse', 'lab', 'pharm', 'asst'].includes(onboardingRole),
              },
            };
          }
        }
      } catch {
        // Fall through to incomplete link notice
      }
      return {
        detected: true,
        error: isRecoveryLink
          ? 'This password reset link is incomplete or has expired. Request a new password reset link.'
          : 'This invitation link is incomplete or has expired. Ask your administrator to send a new invitation.',
      };
    }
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
        if (!rawUrl) scrubBrowserAuthUrl(isRecoveryLink ? '/' : '/invite');
        return {
          detected: true,
          error: isRecoveryLink
            ? 'Unable to validate password reset link. It may have expired or already been used.'
            : 'Unable to validate invitation link. It may have expired or already been used.',
        };
      }
    } else if (tokenHash && otpType) {
      const allowedTypes = new Set(['invite', 'email', 'recovery', 'signup', 'magiclink']);
      const safeType = allowedTypes.has(otpType) ? otpType : isRecoveryLink ? 'recovery' : 'invite';
      const { error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: safeType as 'invite' | 'email' | 'recovery' | 'signup' | 'magiclink',
      });
      if (error) {
        if (!rawUrl) scrubBrowserAuthUrl(isRecoveryLink ? '/' : '/invite');
        return {
          detected: true,
          error: isRecoveryLink
            ? 'Unable to validate password reset token. Request a fresh password reset link.'
            : 'Unable to validate invitation token. Request a fresh invitation from your administrator.',
        };
      }
    } else if (accessToken && refreshToken) {
      const { error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      if (error) {
        if (!rawUrl) scrubBrowserAuthUrl(isRecoveryLink ? '/' : '/invite');
        return {
          detected: true,
          error: isRecoveryLink
            ? 'Unable to open password reset session. Request a fresh reset link.'
            : 'Unable to open invitation session. Request a fresh invitation from your administrator.',
        };
      }
    }

    if (!rawUrl) scrubBrowserAuthUrl(isRecoveryLink ? '/' : '/invite');

    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();

    if (userErr || !user || !user.email) {
      return {
        detected: true,
        error: isRecoveryLink
          ? 'Unable to verify the password reset session. Please request a fresh reset link.'
          : 'Unable to verify the invited account session. Please reopen the invitation link.',
      };
    }

    const meta = (user.user_metadata || {}) as Record<string, unknown>;

    if (isRecoveryLink) {
      let accountId =
        typeof meta.makset_account_id === 'string' ? meta.makset_account_id : null;
      let staffName =
        typeof meta.full_name === 'string' && meta.full_name.trim()
          ? meta.full_name.trim()
          : user.email.toLowerCase();
      let usernameOrCode =
        typeof meta.staff_code === 'string' && meta.staff_code.trim()
          ? meta.staff_code.trim()
          : user.email.toLowerCase();
      let facilityName = 'MaKSET';

      try {
        const { data: rpcData } = await supabase.rpc('link_and_fetch_staff_profile');
        const profile = (rpcData as RpcStaffProfileResponse | null)?.account;
        if (profile) {
          accountId = profile.id || accountId;
          staffName = profile.fullName || staffName;
          usernameOrCode = profile.username || profile.staffCode || usernameOrCode;
          facilityName = profile.facilityName || 'MaKSET';
        }
      } catch {
        // Keep metadata fallback
      }

      return {
        detected: true,
        recovery: {
          authUserId: user.id,
          email: user.email.toLowerCase(),
          accountId,
          staffName,
          usernameOrCode,
          facilityName,
        },
      };
    }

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
    if (!rawUrl) scrubBrowserAuthUrl(isRecoveryLink ? '/' : '/invite');
    return {
      detected: true,
      error: isRecoveryLink
        ? 'Unable to process password reset link. Check your internet connection and try again.'
        : 'Unable to process invitation link. Check your internet connection and try again.',
    };
  }
}

export async function verifyStaffFacilityInSupabase(
  email: string,
  fullName: string,
  opts?: { clearExistingSession?: boolean }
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
    if (opts?.clearExistingSession) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    }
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

  const cleanIdent = normalizeLoginIdentifier(params.usernameOrCode);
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

  // Verify the invited profile & identifier BEFORE mutating the Supabase Auth password
  const { data: preLinkData, error: preLinkError } = await supabase.rpc(
    'link_and_fetch_staff_profile'
  );
  if (preLinkError) {
    return {
      ok: false,
      error: 'Unable to verify your MaKSET account profile. Check your network and try again.',
    };
  }
  const preRes = preLinkData as RpcStaffProfileResponse | null;
  if (!preRes || !preRes.ok || !preRes.account) {
    return {
      ok: false,
      error: preRes?.message || 'No active MaKSET account matches this invitation session.',
    };
  }
  const preAcc = preRes.account;
  const identLower = cleanIdent.toLowerCase();
  const matchesPreAcc =
    identLower === (preAcc.username || '').trim().toLowerCase() ||
    identLower === (preAcc.staffCode || '').trim().toLowerCase() ||
    identLower === (preAcc.id || '').trim().toLowerCase();

  if (!matchesPreAcc) {
    return {
      ok: false,
      error:
        'The username or staff ID does not match this invited MaKSET account. Enter your assigned username (not the facility code) or your Staff ID.',
    };
  }

  const { error: updateErr } = await supabase.auth.updateUser({
    password: cleanNew,
  });
  if (updateErr) {
    const msgLower = (updateErr.message || '').toLowerCase();
    let alreadyUsingSamePassword = false;
    if (msgLower.includes('different from the old password') || msgLower.includes('same password')) {
      const verifyClient = createEphemeralSupabaseClient();
      if (verifyClient) {
        const { error: sameCheckErr } = await verifyClient.auth.signInWithPassword({
          email: (activeUser.email || params.email).trim().toLowerCase(),
          password: cleanNew,
        });
        alreadyUsingSamePassword = !sameCheckErr;
      }
    }
    if (!alreadyUsingSamePassword) {
      return {
        ok: false,
        error: updateErr.message || 'Unable to set your new password.',
      };
    }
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
  const nowIso = new Date().toISOString();
  const stateRec: StateRecord = {
    id: params.facility.stateId,
    name: params.facility.stateName,
    code: params.facility.stateId.replace(/^state-/, '').slice(0, 3).toUpperCase() || 'ST',
    zone: 'Nigeria',
  };
  const lgaRec: LgaRecord = {
    id: params.facility.lgaId,
    stateId: params.facility.stateId,
    name: params.facility.lga,
    code: params.facility.lgaId.replace(/^lga-/, '').slice(0, 3).toUpperCase() || 'LGA',
  };

  writeWebDeviceBindingMirror({
    facilityConfig: params.facilityConfig,
    facility: params.facility,
    state: stateRec,
    lga: lgaRec,
    updatedAt: nowIso,
  });

  try {
    await adminGeoRepository.seedGeographyIfEmpty([stateRec], [lgaRec], [params.facility]);
    await adminGeoRepository.saveDeviceConfig(
      params.facilityConfig,
      {
        actorId: cloudAcc.id,
        actorName: cloudAcc.fullName,
      },
      {
        facility: params.facility,
        state: stateRec,
        lga: lgaRec,
      }
    );
  } catch (err) {
    console.warn('[MaKSET Onboarding] Local SQLite facility save fallback to Web mirror:', err);
  }

  await registerDeviceInSupabase(params.facility.id, cloudAcc.id);

  const fallbackCached: CachedUserAccount = {
    id: cloudAcc.id,
    authUserId: cloudAcc.authUserId,
    authLoginEmail: cloudAcc.authLoginEmail || params.email.trim().toLowerCase(),
    staffCode: cloudAcc.staffCode,
    username: cloudAcc.username,
    fullName: cloudAcc.fullName,
    contactEmail: cloudAcc.contactEmail || params.email.trim().toLowerCase(),
    role: cloudAcc.role,
    status: cloudAcc.status,
    assignedStateId: cloudAcc.assignedStateId || null,
    assignedLgaId: cloudAcc.assignedLgaId || null,
    assignedFacilityId: cloudAcc.assignedFacilityId || params.facility.id,
    facilityName: cloudAcc.facilityName || params.facility.name,
    permissions: cloudAcc.permissions,
    hasOfflineVerifier: true,
    invitationStatus: 'completed',
    invitedAt: cloudAcc.invitedAt ?? null,
    onboardingCompletedAt: cloudAcc.onboardingCompletedAt ?? nowIso,
    passwordUpdatedAt: cloudAcc.passwordUpdatedAt ?? nowIso,
    mustChangePassword: false,
    createdAt: nowIso,
  };

  let refreshed = fallbackCached;
  try {
    refreshed = await authCacheRepository.upsertAccount(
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
        onboardingCompletedAt: cloudAcc.onboardingCompletedAt ?? nowIso,
        passwordUpdatedAt: cloudAcc.passwordUpdatedAt ?? nowIso,
        mustChangePassword: false,
      },
      cleanNew
    );
  } catch (err) {
    console.warn('[MaKSET Onboarding] SQLite auth cache upsert warning:', err);
  }

  const payload = mapCloudAccountToPayload(
    refreshed,
    'supabase',
    params.facility.name || cloudAcc.facilityName,
    {
      resolvedFacility: params.facility,
      resolvedFacilityConfig: params.facilityConfig,
    }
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

export async function requestPasswordRecoveryEmail(
  email: string
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Enter a valid registered email address.' };
  }
  if (!isSupabaseConfigured || !supabase) {
    return {
      ok: false,
      error: 'Password recovery requires an active internet connection and cloud authentication.',
    };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      error: 'You are currently offline. Connect to the internet to request a password reset email.',
    };
  }

  try {
    const baseRedirect = getInviteRedirectUrl();
    const redirectTo = baseRedirect
      ? `${baseRedirect}${baseRedirect.includes('?') ? '&' : '?'}flow=recovery`
      : undefined;

    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo,
    });

    if (error) {
      const lower = (error.message || '').toLowerCase();
      if (lower.includes('rate limit') || lower.includes('over_email_send_rate_limit')) {
        return {
          ok: false,
          error: 'Too many reset requests. Please wait a few minutes before trying again.',
        };
      }
      if (isNetworkOrUnavailableAuthError(error.message || '')) {
        return {
          ok: false,
          error: 'Unable to reach MaKSET authentication service. Check your internet connection.',
        };
      }
    }

    return {
      ok: true,
      message:
        'If an active MaKSET account exists for that email address, a password reset link has been sent.',
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach MaKSET authentication service. Check your internet connection.',
    };
  }
}

export async function completePasswordRecovery(params: {
  accountId: string | null;
  usernameOrCode: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ ok: true; passwordUpdatedAt: string } | { ok: false; error: string }> {
  const cleanNew = params.newPassword.trim();
  const cleanConfirm = params.confirmPassword.trim();
  if (cleanNew.length < 8) {
    return { ok: false, error: 'Choose a new password of at least 8 characters.' };
  }
  if (cleanNew !== cleanConfirm) {
    return { ok: false, error: 'New password and confirmation do not match.' };
  }
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'Cloud authentication is required to complete password reset.' };
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    return {
      ok: false,
      error: 'Your password reset session has expired. Request a new password reset link.',
    };
  }

  const { error: updateErr } = await supabase.auth.updateUser({
    password: cleanNew,
  });
  if (updateErr) {
    return {
      ok: false,
      error: updateErr.message || 'Unable to update your password.',
    };
  }

  const now = new Date().toISOString();
  if (params.usernameOrCode.trim()) {
    try {
      await supabase.rpc('complete_staff_onboarding', {
        p_username_or_code: params.usernameOrCode.trim(),
        p_password_updated: true,
      });
    } catch {
      // Best-effort onboarding flag update
    }
  }

  if (params.accountId) {
    await authCacheRepository
      .updateAccountPasswordAndOnboarding(params.accountId, cleanNew, {
        passwordUpdatedAt: now,
        mustChangePassword: false,
      })
      .catch(() => {});
  }

  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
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
  const cleanId = normalizeLoginIdentifier(params.identifier);
  const cleanPass = params.password.trim();

  if (!cleanId || !cleanPass) {
    return { ok: false, error: 'Enter your username or staff ID and password' };
  }

  const isOnline =
    !params.state.offline &&
    (typeof navigator === 'undefined' ? true : navigator.onLine);

  const cachedAccount = await authCacheRepository
    .findByIdentifier(cleanId, params.state.facilityConfig.facilityId)
    .catch(() => null);

  // Offline-first path: validate locally against SQLite PBKDF2 verifier
  if (!isOnline || !isSupabaseConfigured || !supabase) {
    return verifyOfflineLocalLogin(params.state, cleanId, cleanPass);
  }

  // Online path: authenticate against Supabase Auth first.
  // When signing in with an uncached username/Staff ID on a new device, resolve via server-side sign_in Edge Function first.
  let signedInSession = false;
  let usedEmail: string | null = null;
  let lastAuthError = '';

  const hasDirectEmailHint =
    cleanId.includes('@') ||
    Boolean(cachedAccount?.authLoginEmail) ||
    Boolean(cachedAccount?.contactEmail);

  const tryDirectEmailCandidates = async () => {
    const emailCandidates = buildCandidateAuthEmails(cleanId, cachedAccount);
    for (const email of emailCandidates) {
      const { data, error } = await supabase!.auth.signInWithPassword({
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
            ok: false as const,
            error:
              'Please open the MaKSET invitation link sent to your email address to activate your account before signing in.',
          };
        }
      }
    }
    return null;
  };

  if (hasDirectEmailHint) {
    const earlyFailureOrOffline = await tryDirectEmailCandidates();
    if (earlyFailureOrOffline) return earlyFailureOrOffline;
  }

  if (!signedInSession) {
    try {
      const { data: fnData, error: fnError } = await supabase.functions.invoke(
        'provision-staff-auth',
        {
          body: {
            action: 'sign_in',
            identifier: cleanId,
            password: cleanPass,
          },
        }
      );

      if (fnData?.ok && fnData?.session?.access_token && fnData?.session?.refresh_token) {
        const { data: setSessData, error: setSessErr } = await supabase.auth.setSession({
          access_token: String(fnData.session.access_token),
          refresh_token: String(fnData.session.refresh_token),
        });
        if (!setSessErr && setSessData.session) {
          signedInSession = true;
          usedEmail = setSessData.user?.email || null;
        }
      } else {
        let fnMsg =
          (typeof fnData?.error === 'string' && fnData.error) ||
          fnError?.message ||
          '';
        const ctx = (fnError as { context?: { json?: () => Promise<unknown> } } | null)?.context;
        if (ctx && typeof ctx.json === 'function') {
          try {
            const parsed = (await ctx.json()) as { error?: string; message?: string };
            if (parsed?.error) fnMsg = parsed.error;
            else if (parsed?.message) fnMsg = parsed.message;
          } catch {
            // Keep fallback message
          }
        }
        if (fnMsg.toLowerCase().includes('email not confirmed')) {
          return {
            ok: false,
            error:
              'Please open the MaKSET invitation link sent to your email address to activate your account before signing in.',
          };
        }
        if (
          !cleanId.includes('@') &&
          (fnMsg.toLowerCase().includes('invalid or expired caller session') ||
            fnMsg.toLowerCase().includes('unsupported action') ||
            fnMsg.toLowerCase().includes('boot_error') ||
            fnMsg.toLowerCase().includes('function failed to start'))
        ) {
          lastAuthError = 'USE_EMAIL_UNTIL_EDGE_REDEPLOYED';
        }
      }
    } catch {
      // Fall through to legacy domain candidates if Edge Function is unreachable or offline
    }
  }

  if (!signedInSession && !hasDirectEmailHint) {
    const earlyFailureOrOffline = await tryDirectEmailCandidates();
    if (earlyFailureOrOffline) return earlyFailureOrOffline;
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
    let resolvedFacility: Facility | undefined;
    let resolvedFacilityConfig: FacilityConfig | undefined;

    if (!adminAccount) {
      if (!params.state.facilityConfig.configured) {
        const bound = await resolveAndBindFacilityFromSupabase(
          cloudAcc,
          params.state.facilities,
          params.state.states,
          params.state.lgas
        );
        if (!bound) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          return {
            ok: false,
            error:
              'Complete one-time facility configuration before clinical staff sign-in.',
            requireOnboarding: true,
          };
        }
        resolvedFacility = bound.facility;
        resolvedFacilityConfig = bound.facilityConfig;
      } else {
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
    }

    const nowIso = new Date().toISOString();
    const fallbackCached: CachedUserAccount = {
      id: cloudAcc.id,
      authUserId: cloudAcc.authUserId,
      authLoginEmail: cloudAcc.authLoginEmail || usedEmail,
      staffCode: cloudAcc.staffCode,
      username: cloudAcc.username,
      fullName: cloudAcc.fullName,
      contactEmail: cloudAcc.contactEmail || null,
      role: cloudAcc.role,
      status: cloudAcc.status,
      assignedStateId: cloudAcc.assignedStateId || null,
      assignedLgaId: cloudAcc.assignedLgaId || null,
      assignedFacilityId: cloudAcc.assignedFacilityId || null,
      facilityName: resolvedFacility?.name || cloudAcc.facilityName,
      permissions: cloudAcc.permissions,
      hasOfflineVerifier: true,
      invitationStatus: cloudAcc.invitationStatus || 'accepted',
      invitedAt: cloudAcc.invitedAt ?? null,
      onboardingCompletedAt: cloudAcc.onboardingCompletedAt ?? null,
      passwordUpdatedAt: cloudAcc.passwordUpdatedAt ?? null,
      mustChangePassword: Boolean(cloudAcc.mustChangePassword),
      createdAt: nowIso,
    };

    let refreshed = fallbackCached;
    try {
      refreshed = await authCacheRepository.upsertAccount(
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
          facilityName: resolvedFacility?.name || cloudAcc.facilityName,
          permissions: cloudAcc.permissions,
          invitationStatus: cloudAcc.invitationStatus,
          invitedAt: cloudAcc.invitedAt ?? null,
          onboardingCompletedAt: cloudAcc.onboardingCompletedAt ?? null,
          passwordUpdatedAt: cloudAcc.passwordUpdatedAt ?? null,
          mustChangePassword: Boolean(cloudAcc.mustChangePassword),
        },
        cleanPass
      );
    } catch (err) {
      console.warn('[MaKSET Auth] SQLite auth cache upsert warning:', err);
    }

    const registrySync = adminAccount
      ? await hydrateCloudRegistryForAdmin()
      : await hydrateClinicalSessionAnalytics(
          cloudAcc,
          resolvedFacility?.name || params.state.facilityConfig.name || cloudAcc.facilityName
        );

    const availableFacilities =
      registrySync?.syncedFacilities && registrySync.syncedFacilities.length > 0
        ? registrySync.syncedFacilities
        : params.state.facilities;

    const activeFacility = adminAccount
      ? availableFacilities.find((f) => f.id === cloudAcc.assignedFacilityId)?.name ||
        cloudAcc.facilityName ||
        params.state.facilityConfig.name ||
        ''
      : resolvedFacility?.name || params.state.facilityConfig.name || cloudAcc.facilityName;

    return mapCloudAccountToPayload(refreshed, 'supabase', activeFacility, {
      linkedNow: Boolean(res.linkedNow),
      resolvedFacility,
      resolvedFacilityConfig,
      syncedFacilities: registrySync?.syncedFacilities,
      syncedFacilityMetrics: registrySync?.syncedFacilityMetrics,
      syncedSurveillance: registrySync?.syncedSurveillance,
      syncedStaffList: registrySync?.syncedStaffList,
      syncedAdminAccounts: registrySync?.syncedAdminAccounts,
      cloudHydrated: registrySync?.cloudHydrated,
    });
  }

  // If the account is already cloud-linked (authUserId != null), never allow local bypass on wrong password
  if (cachedAccount?.authUserId) {
    if (lastAuthError === 'USE_EMAIL_UNTIL_EDGE_REDEPLOYED' && !cleanId.includes('@')) {
      return {
        ok: false,
        error:
          'Username sign-in requires the updated provision-staff-auth Edge Function in Supabase. Sign in with your registered email address instead, or redeploy the Edge Function.',
      };
    }
    return { ok: false, error: 'Invalid username, staff ID, or password.' };
  }

  // Pre-provisioned local SQLite account fallback (preserves offline-first & pilot accounts until provisioned in Supabase Auth)
  const localAttempt = await verifyOfflineLocalLogin(
    params.state,
    cleanId,
    cleanPass,
    'Signed in with local SQLite account (not yet linked to Supabase Auth).'
  );
  if (!localAttempt.ok && lastAuthError === 'USE_EMAIL_UNTIL_EDGE_REDEPLOYED' && !cleanId.includes('@')) {
    return {
      ok: false,
      error:
        'Username sign-in requires the updated provision-staff-auth Edge Function in Supabase. Sign in with your registered email address instead, or redeploy the Edge Function.',
    };
  }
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

export async function getFreshSupabaseAccessToken(forceRefresh = false): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) {
    return null;
  }
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    const expiresAtMs =
      typeof session?.expires_at === 'number' ? session.expires_at * 1000 : 0;
    const isStaleOrExpiring =
      forceRefresh ||
      !session?.access_token ||
      !expiresAtMs ||
      expiresAtMs <= Date.now() + 60_000;

    if (!isStaleOrExpiring && session?.access_token) {
      return session.access_token;
    }

    if (session?.refresh_token || forceRefresh) {
      const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
      if (!refreshErr && refreshed.session?.access_token) {
        return refreshed.session.access_token;
      }
    }

    return session?.access_token || null;
  } catch {
    return null;
  }
}

function isEdgeFetchTransportError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { name?: string; message?: string };
  const name = (errObj.name || '').toLowerCase();
  const msg = (errObj.message || '').toLowerCase();
  return (
    name === 'functionsfetcherror' ||
    msg.includes('failed to send a request to the edge function') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed')
  );
}

function describeEdgeFetchFailure(error: unknown, functionName: string): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Your device appears to be offline. Reconnect to the internet and try again.';
  }
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'this app';
  const ctx = (error as { context?: unknown } | null)?.context;
  const underlying =
    ctx instanceof Error && ctx.message && ctx.message !== 'Failed to fetch'
      ? ` (${ctx.message})`
      : '';
  return `Could not reach the cloud service (${functionName}) from ${origin}${underlying}. Check your internet connection and confirm the latest ${functionName} Edge Function is deployed in Supabase.`;
}

export async function syncStaffAccountProvisioning(payload: {
  action:
    | 'provision'
    | 'set_status'
    | 'update_permissions'
    | 'update_account'
    | 'delete_account'
    | 'resend_invite'
    | 'reset_password';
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
  authUserId?: string | null;
  invitationStatus?: InvitationStatus;
  invitedAt?: string | null;
  mustChangePassword?: boolean;
  deliveryKind?: 'invite' | 'recovery';
  passwordUpdatedAt?: string | null;
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { synced: false };
  }
  try {
    let accessToken = await getFreshSupabaseAccessToken(false);
    if (!accessToken) {
      return {
        synced: false,
        error: 'No active Supabase session. Sign out and sign back in online to continue.',
      };
    }

    const invokeOnce = (token: string) =>
      supabase!.functions.invoke('provision-staff-auth', {
        body: payload,
        headers: { Authorization: `Bearer ${token}` },
      });

    let { data, error } = await invokeOnce(accessToken);

    // Retry once on transient mobile network wake-up or stale session 401
    if (error) {
      const ctxStatus = (error as { context?: { status?: number } }).context?.status;
      const shouldRetryTransport =
        isEdgeFetchTransportError(error) &&
        (typeof navigator === 'undefined' || navigator.onLine !== false);
      const shouldRetryAuth = ctxStatus === 401;

      if (shouldRetryTransport || shouldRetryAuth) {
        if (shouldRetryTransport) {
          await new Promise((resolve) => setTimeout(resolve, 650));
        }
        const refreshedToken = await getFreshSupabaseAccessToken(shouldRetryAuth);
        if (refreshedToken) {
          accessToken = refreshedToken;
          const retryResult = await invokeOnce(accessToken);
          data = retryResult.data;
          error = retryResult.error;
        }
      }
    }

    if (error) {
      if (isEdgeFetchTransportError(error)) {
        return {
          synced: false,
          error: describeEdgeFetchFailure(error, 'provision-staff-auth'),
        };
      }
      let detail = error.message || 'Provisioning call failed';
      const ctx = (error as { context?: { json?: () => Promise<unknown> } }).context;
      if (ctx && typeof ctx.json === 'function') {
        try {
          const errBody = (await ctx.json()) as { error?: string; message?: string };
          if (errBody?.error) detail = errBody.error;
          else if (errBody?.message) detail = errBody.message;
        } catch {
          // Keep default error message
        }
      }
      return { synced: false, error: detail };
    }

    if (data && typeof data === 'object' && 'error' in data && data.error && !data.ok) {
      return { synced: false, error: String(data.error) };
    }

    const invStatus = data?.invitationStatus
      ? (String(data.invitationStatus) as InvitationStatus)
      : undefined;
    const invitedAt = data?.invitedAt ? String(data.invitedAt) : null;
    const mustChangePassword =
      typeof data?.mustChangePassword === 'boolean' ? data.mustChangePassword : undefined;
    const authUserId = data?.authUserId ? String(data.authUserId) : null;
    const deliveryKind =
      data?.deliveryKind === 'invite' || data?.deliveryKind === 'recovery'
        ? (data.deliveryKind as 'invite' | 'recovery')
        : undefined;
    const passwordUpdatedAt = data?.passwordUpdatedAt ? String(data.passwordUpdatedAt) : null;

    if (authUserId && data?.accountId) {
      await authCacheRepository.bindAuthUser(
        String(data.accountId),
        authUserId,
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
      authUserId,
      invitationStatus: invStatus,
      invitedAt,
      mustChangePassword,
      deliveryKind,
      passwordUpdatedAt,
    };
  } catch (err) {
    return {
      synced: false,
      error: err instanceof Error ? err.message : 'Provisioning call failed',
    };
  }
}

function parseJsonArray<T>(raw: unknown, fallback: T): T {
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

function mapSupabaseMetricRow(r: Record<string, unknown>): FacilityHealthMetrics {
  return {
    facilityId: String(r.facility_id),
    isSampleData: Boolean(r.is_sample_data),
    periodLabel: String(r.period_label || 'Live facility records'),
    patientsRegistered: Number(r.patients_registered ?? 0),
    clinicalEncounters: Number(r.clinical_encounters ?? 0),
    opdVisits: Number(r.opd_visits ?? 0),
    ancVisits: Number(r.anc_visits ?? 0),
    immunizations: Number(r.immunizations ?? 0),
    maternalHealthVisits: Number(r.maternal_health_visits ?? 0),
    childHealthVisits: Number(r.child_health_visits ?? 0),
    deliveries: Number(r.deliveries ?? 0),
    referralsOut: Number(r.referrals_out ?? 0),
    referralsIn: Number(r.referrals_in ?? 0),
    labTests: Number(r.lab_tests ?? 0),
    pharmacyDispensed: Number(r.pharmacy_dispensed ?? 0),
    reportingPerformancePct: Number(r.reporting_performance_pct ?? 0),
    monthlyTrend: parseJsonArray<FacilityHealthMetrics['monthlyTrend']>(
      r.monthly_trend_json,
      []
    ),
  };
}

function mapSupabaseSurveillanceRows(
  survRows: Record<string, unknown>[],
  histRows: Record<string, unknown>[]
): SurveillanceNotification[] {
  const histBySurvId = new Map<
    string,
    { time: string; actor: string; action: string }[]
  >();
  for (const h of histRows) {
    const svId = String(h.surveillance_id);
    const list = histBySurvId.get(svId) || [];
    list.push({
      time: String(h.occurred_at || ''),
      actor: String(h.actor_label || ''),
      action: String(h.action || ''),
    });
    histBySurvId.set(svId, list);
  }

  return survRows.map((r) => {
    const id = String(r.id);
    return {
      id,
      disease: String(r.disease),
      onsetDate: String(r.onset_date),
      reportedAt: String(r.reported_at),
      facilityId: String(r.facility_id),
      lgaId: String(r.lga_id),
      stateId: String(r.state_id),
      patientId: r.patient_id ? String(r.patient_id) : undefined,
      patientLabel: String(r.patient_label || ''),
      ageGroup: String(r.age_group || ''),
      sex: String(r.sex || ''),
      symptoms: parseJsonArray<string[]>(r.symptoms_json, []),
      sampleTaken: String(r.sample_taken || 'No'),
      labResult: r.lab_result ? String(r.lab_result) : undefined,
      caseClassification: r.case_classification as SurveillanceCaseClassification,
      investigationStatus: r.investigation_status as InvestigationStatus,
      confirmationStatus: r.confirmation_status as SurveillanceNotification['confirmationStatus'],
      isNewAlert: Boolean(r.is_new_alert),
      reportedBy: String(r.reported_by || ''),
      notes: String(r.notes ?? ''),
      isSampleData: Boolean(r.is_sample_data),
      history: histBySurvId.get(id) || [],
    };
  });
}

async function persistSurveillanceToSqlite(
  survRows: Record<string, unknown>[],
  histRows: Record<string, unknown>[]
): Promise<void> {
  if (survRows.length === 0) return;
  const nowIso = new Date().toISOString();
  await sqliteClient.withTransaction(async (tx) => {
    const dirtyRows = await tx.query<{ entity_table: string; entity_id: string }>(
      `SELECT entity_table, entity_id FROM local_sync_outbox WHERE status IN ('pending', 'in_flight');`
    );
    const isDirty = (id: string) =>
      dirtyRows.some(
        (d) => d.entity_table === 'surveillance_notifications' && d.entity_id === id
      );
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

    for (const sv of survRows) {
      const svId = String(sv.id);
      const fid = String(sv.facility_id);
      const lgaId = String(sv.lga_id);
      const stId = String(sv.state_id);
      if (isDirty(svId)) continue;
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
          JSON.stringify(parseJsonArray<string[]>(sv.symptoms_json, [])),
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

    for (const h of histRows) {
      const svId = String(h.surveillance_id);
      if (isDirty(svId)) continue;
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
}

async function hydrateCloudRegistryForAdmin(): Promise<{
  syncedFacilities?: Facility[];
  syncedFacilityMetrics?: Record<string, FacilityHealthMetrics>;
  syncedSurveillance?: SurveillanceNotification[];
  syncedStaffList?: StaffMember[];
  syncedAdminAccounts?: AdminAccount[];
  cloudHydrated?: boolean;
}> {
  if (!isSupabaseConfigured || !supabase) return {};

  try {
    const [statesRes, lgasRes, facRes, metricsRes, survRes, accRes] = await Promise.all([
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
      supabase
        .from('user_accounts')
        .select(
          'id, auth_user_id, auth_login_email, staff_code, username, full_name, contact_email, role, status, assigned_state_id, assigned_lga_id, assigned_facility_id, facility_name, perm_patients, perm_clinical_encounters, perm_laboratory, perm_pharmacy, perm_referrals, perm_reports_dashboards, perm_manage_staff, invitation_status, invited_at, onboarding_completed_at, password_updated_at, must_change_password, created_at'
        )
        .is('deleted_at', null),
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
      type: (r.type as FacilityType) || 'PHC',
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
      try {
        await adminGeoRepository.seedGeographyIfEmpty(states, lgas, facilities);
      } catch (err) {
        console.warn('[MaKSET Auth] Cloud facility SQLite hydration warning:', err);
      }
    }

    const syncedFacilityMetrics: Record<string, FacilityHealthMetrics> = {};
    for (const row of (metricsRes.data || []) as Record<string, unknown>[]) {
      const m = mapSupabaseMetricRow(row);
      syncedFacilityMetrics[m.facilityId] = m;
      try {
        await adminGeoRepository.upsertFacilityMetrics(m);
      } catch {
        // Ignore metric SQLite hydration warning if facility row absent
      }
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
    const histRows = (survHistRes.data || []) as Record<string, unknown>[];
    const syncedSurveillance = mapSupabaseSurveillanceRows(survRows, histRows);

    try {
      await persistSurveillanceToSqlite(survRows, histRows);
    } catch (err) {
      console.warn('[MaKSET Auth] Cloud surveillance SQLite hydration warning:', err);
    }

    const syncedStaffList: StaffMember[] = [];
    const syncedAdminAccounts: AdminAccount[] = [];
    const facNameById = new Map(facilities.map((f) => [f.id, f.name]));

    for (const row of accRes.data || []) {
      const role = String(row.role) as AdminRole | ClinicalRole;
      const permissions: AccessPermissions = {
        patients: Boolean(row.perm_patients),
        clinicalEncounters: Boolean(row.perm_clinical_encounters),
        laboratory: Boolean(row.perm_laboratory),
        pharmacy: Boolean(row.perm_pharmacy),
        referrals: Boolean(row.perm_referrals),
        reportsDashboards: Boolean(row.perm_reports_dashboards),
        manageStaff: Boolean(row.perm_manage_staff),
      };
      const assignedFacilityId = row.assigned_facility_id
        ? String(row.assigned_facility_id)
        : undefined;
      const facilityName =
        String(row.facility_name || '') ||
        (assignedFacilityId ? facNameById.get(assignedFacilityId) || '' : '');

      if (isAdminRole(role)) {
        syncedAdminAccounts.push({
          id: String(row.id),
          username: String(row.username),
          password: '',
          name: String(row.full_name),
          email: row.contact_email
            ? String(row.contact_email)
            : row.auth_login_email
              ? String(row.auth_login_email)
              : '',
          role: role as AdminRole,
          status: (row.status as StaffStatus) || 'Active',
          assignedStateId: row.assigned_state_id ? String(row.assigned_state_id) : undefined,
          assignedLgaId: row.assigned_lga_id ? String(row.assigned_lga_id) : undefined,
          assignedFacilityId,
          createdAt: row.created_at
            ? String(row.created_at).slice(0, 10)
            : new Date().toISOString().slice(0, 10),
        });
      } else {
        syncedStaffList.push({
          id: String(row.id),
          username: String(row.username),
          password: '',
          name: String(row.full_name),
          email: row.contact_email
            ? String(row.contact_email)
            : row.auth_login_email
              ? String(row.auth_login_email)
              : '',
          role: role as ClinicalRole,
          facilityId: assignedFacilityId,
          fac: facilityName,
          status: (row.status as StaffStatus) || 'Active',
          permissions,
        });
      }

      try {
        await authCacheRepository.upsertAccount({
          id: String(row.id),
          authUserId: row.auth_user_id ? String(row.auth_user_id) : null,
          authLoginEmail: row.auth_login_email ? String(row.auth_login_email) : null,
          staffCode: row.staff_code ? String(row.staff_code) : String(row.id),
          username: String(row.username),
          fullName: String(row.full_name),
          contactEmail: row.contact_email ? String(row.contact_email) : undefined,
          role: role as AdminRole,
          status: (row.status as StaffStatus) || 'Active',
          assignedStateId: row.assigned_state_id ? String(row.assigned_state_id) : undefined,
          assignedLgaId: row.assigned_lga_id ? String(row.assigned_lga_id) : undefined,
          assignedFacilityId,
          facilityName,
          permissions,
          invitationStatus: (row.invitation_status as InvitationStatus) || 'not_sent',
          invitedAt: row.invited_at ? String(row.invited_at) : null,
          onboardingCompletedAt: row.onboarding_completed_at
            ? String(row.onboarding_completed_at)
            : null,
          passwordUpdatedAt: row.password_updated_at ? String(row.password_updated_at) : null,
          mustChangePassword: Boolean(row.must_change_password),
          createdAt: row.created_at ? String(row.created_at) : undefined,
        });
      } catch (err) {
        console.warn('[MaKSET Auth] Cloud user_accounts SQLite cache warning:', err);
      }
    }

    return {
      syncedFacilities: facilities,
      syncedFacilityMetrics,
      syncedSurveillance,
      syncedStaffList,
      syncedAdminAccounts,
      cloudHydrated: !facRes.error && !metricsRes.error && !survRes.error,
    };
  } catch (err) {
    console.warn('[MaKSET Auth] Admin registry hydration warning:', err);
    return {};
  }
}

async function hydrateClinicalSessionAnalytics(
  cloudAcc: RpcAccountPayload,
  facilityNameFallback: string
): Promise<{
  syncedFacilities?: Facility[];
  syncedFacilityMetrics?: Record<string, FacilityHealthMetrics>;
  syncedSurveillance?: SurveillanceNotification[];
  syncedStaffList?: StaffMember[];
  syncedAdminAccounts?: AdminAccount[];
  cloudHydrated?: boolean;
}> {
  const facilityId = cloudAcc.assignedFacilityId || '';
  if (!isSupabaseConfigured || !supabase || !facilityId) return {};

  try {
    const canManageStaff =
      cloudAcc.role === 'oc' || Boolean(cloudAcc.permissions.manageStaff);

    const [statesRes, lgasRes, facRes, metricsRes, survRes, staffRes] =
      await Promise.all([
        supabase.from('states').select('id, name, code, zone'),
        supabase.from('lgas').select('id, state_id, name, code'),
        supabase
          .from('facilities')
          .select(
            'id, code, name, type, custom_type_label, state_id, state_name, lga_id, lga_name, ward, address, status, admin_name, admin_email, is_sample'
          )
          .is('deleted_at', null),
        supabase
          .from('facility_health_metrics')
          .select('*')
          .eq('facility_id', facilityId),
        supabase
          .from('surveillance_notifications')
          .select('*')
          .eq('facility_id', facilityId),
        canManageStaff
          ? supabase
              .from('user_accounts')
              .select(
                'id, auth_user_id, auth_login_email, staff_code, username, full_name, contact_email, role, status, assigned_state_id, assigned_lga_id, assigned_facility_id, facility_name, perm_patients, perm_clinical_encounters, perm_laboratory, perm_pharmacy, perm_referrals, perm_reports_dashboards, perm_manage_staff, invitation_status, invited_at, onboarding_completed_at, password_updated_at, must_change_password, created_at'
              )
              .eq('assigned_facility_id', facilityId)
              .in('role', ['oc', 'nurse', 'lab', 'pharm', 'asst'])
              .is('deleted_at', null)
          : Promise.resolve({ data: null as Record<string, unknown>[] | null, error: null }),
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
      type: (r.type as FacilityType) || 'PHC',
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
      try {
        await adminGeoRepository.seedGeographyIfEmpty(states, lgas, facilities);
      } catch {
        // Non-fatal
      }
    }

    const syncedFacilityMetrics: Record<string, FacilityHealthMetrics> = {};
    for (const row of (metricsRes.data || []) as Record<string, unknown>[]) {
      const m = mapSupabaseMetricRow(row);
      syncedFacilityMetrics[m.facilityId] = m;
      try {
        await adminGeoRepository.upsertFacilityMetrics(m);
      } catch {
        // Ignore
      }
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
    const histRows = (survHistRes.data || []) as Record<string, unknown>[];
    const syncedSurveillance = mapSupabaseSurveillanceRows(survRows, histRows);

    try {
      await persistSurveillanceToSqlite(survRows, histRows);
    } catch {
      // Non-fatal
    }

    let syncedStaffList: StaffMember[] | undefined;
    if (staffRes.data) {
      syncedStaffList = [];
      for (const row of staffRes.data) {
        const role = String(row.role) as ClinicalRole;
        const permissions: AccessPermissions = {
          patients: Boolean(row.perm_patients),
          clinicalEncounters: Boolean(row.perm_clinical_encounters),
          laboratory: Boolean(row.perm_laboratory),
          pharmacy: Boolean(row.perm_pharmacy),
          referrals: Boolean(row.perm_referrals),
          reportsDashboards: Boolean(row.perm_reports_dashboards),
          manageStaff: Boolean(row.perm_manage_staff),
        };
        const facName = String(row.facility_name || '') || facilityNameFallback;

        syncedStaffList.push({
          id: String(row.id),
          username: String(row.username),
          password: '',
          name: String(row.full_name),
          email: row.contact_email
            ? String(row.contact_email)
            : row.auth_login_email
              ? String(row.auth_login_email)
              : '',
          role,
          facilityId: row.assigned_facility_id ? String(row.assigned_facility_id) : facilityId,
          fac: facName,
          status: (row.status as StaffStatus) || 'Active',
          permissions,
        });

        try {
          await authCacheRepository.upsertAccount({
            id: String(row.id),
            authUserId: row.auth_user_id ? String(row.auth_user_id) : null,
            authLoginEmail: row.auth_login_email ? String(row.auth_login_email) : null,
            staffCode: row.staff_code ? String(row.staff_code) : String(row.id),
            username: String(row.username),
            fullName: String(row.full_name),
            contactEmail: row.contact_email ? String(row.contact_email) : undefined,
            role,
            status: (row.status as StaffStatus) || 'Active',
            assignedStateId: row.assigned_state_id ? String(row.assigned_state_id) : undefined,
            assignedLgaId: row.assigned_lga_id ? String(row.assigned_lga_id) : undefined,
            assignedFacilityId: row.assigned_facility_id
              ? String(row.assigned_facility_id)
              : facilityId,
            facilityName: facName,
            permissions,
            invitationStatus: (row.invitation_status as InvitationStatus) || 'not_sent',
            invitedAt: row.invited_at ? String(row.invited_at) : null,
            onboardingCompletedAt: row.onboarding_completed_at
              ? String(row.onboarding_completed_at)
              : null,
            passwordUpdatedAt: row.password_updated_at ? String(row.password_updated_at) : null,
            mustChangePassword: Boolean(row.must_change_password),
            createdAt: row.created_at ? String(row.created_at) : undefined,
          });
        } catch (cacheErr) {
          console.warn('[MaKSET Auth] Facility staff SQLite cache warning:', cacheErr);
        }
      }
    }

    return {
      syncedFacilities: facilities.length > 0 ? facilities : undefined,
      syncedFacilityMetrics,
      syncedSurveillance,
      syncedStaffList,
      cloudHydrated: !metricsRes.error && !survRes.error,
    };
  } catch (err) {
    console.warn('[MaKSET Auth] Clinical session analytics hydration warning:', err);
    return {};
  }
}
