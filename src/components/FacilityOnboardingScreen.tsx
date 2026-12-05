import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import { ROLE_LABELS } from '../data/initialData';
import { isSupabaseConfigured } from '../lib/supabase';
import type {
  InviteSessionContext,
  OnboardingFacilityLookupResult,
} from '../services/supabaseAuthService';
import { Facility, FacilityConfig, StaffMember } from '../types/caresync';
import {
  buildInviteDeepLinkUrl,
  detectMobileBrowserPlatform,
  MAKSET_ANDROID_STORE_URL,
  MAKSET_IOS_STORE_URL,
} from '../utils/mobile';

interface FacilityOnboardingScreenProps {
  darkMode: boolean;
  staffList: StaffMember[];
  initialNotice?: string | null;
  inviteContext?: InviteSessionContext | null;
  onToggleDark: () => void;
  onVerifyOnboarding: (
    email: string,
    fullName: string
  ) =>
    | ({ ok: true; facilityName: string } | { ok: false; error: string })
    | Promise<{ ok: true; facilityName: string } | { ok: false; error: string }>;
  onVerifyInviteFacility?: (
    email: string,
    fullName: string
  ) => Promise<OnboardingFacilityLookupResult>;
  onCompleteInviteOnboarding?: (payload: {
    email: string;
    usernameOrCode: string;
    initialPassword?: string;
    newPassword: string;
    confirmPassword: string;
    facility: Facility;
    facilityConfig: FacilityConfig;
    requireInitialPassword: boolean;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
  onGoToAdminLogin: () => void;
}

export const FacilityOnboardingScreen: React.FC<FacilityOnboardingScreenProps> = ({
  darkMode,
  staffList,
  initialNotice,
  inviteContext,
  onToggleDark,
  onVerifyOnboarding,
  onVerifyInviteFacility,
  onCompleteInviteOnboarding,
  onGoToAdminLogin,
}) => {
  const [email, setEmail] = useState(inviteContext?.email || '');
  const [fullName, setFullName] = useState('');
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [verifiedLookup, setVerifiedLookup] = useState<
    Extract<OnboardingFacilityLookupResult, { ok: true }> | null
  >(null);

  const [usernameOrCode, setUsernameOrCode] = useState('');
  const [initialPassword, setInitialPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showInitialPass, setShowInitialPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialNotice || null);
  const [sampleModalOpen, setSampleModalOpen] = useState(false);

  const isInviteFlow = Boolean(inviteContext);

  useEffect(() => {
    if (inviteContext?.email) {
      setEmail(inviteContext.email);
    }
  }, [inviteContext?.email]);

  useEffect(() => {
    if (initialNotice) {
      setErrorMsg(initialNotice);
    }
  }, [initialNotice]);
  const mobileBrowser = useMemo(() => detectMobileBrowserPlatform(), []);
  const deepLinkHref = useMemo(() => {
    if (!isInviteFlow || typeof window === 'undefined') return null;
    return buildInviteDeepLinkUrl(window.location.href) || 'ng.makset.phc://onboarding';
  }, [isInviteFlow]);

  const storeHref =
    mobileBrowser === 'ios' ? MAKSET_IOS_STORE_URL : MAKSET_ANDROID_STORE_URL;

  const handleIdentitySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const cleanEmail = email.trim();
    const cleanName = fullName.trim();

    if (!cleanEmail) {
      setErrorMsg('Enter your registered email address.');
      return;
    }
    if (!cleanName) {
      setErrorMsg('Enter your full name.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      if (isInviteFlow && onVerifyInviteFacility) {
        const lookup = await onVerifyInviteFacility(cleanEmail, cleanName);
        if (!lookup.ok) {
          setErrorMsg(lookup.error);
          return;
        }
        setVerifiedEmail(cleanEmail.toLowerCase());
        setVerifiedLookup(lookup);
        return;
      }

      const result = await onVerifyOnboarding(cleanEmail, cleanName);
      if (!result.ok) {
        setErrorMsg(result.error);
        return;
      }
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to verify your staff registration right now. Check your connection and try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInviteCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !verifiedLookup || !onCompleteInviteOnboarding || !inviteContext) {
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await onCompleteInviteOnboarding({
        email: verifiedEmail || email.trim().toLowerCase(),
        usernameOrCode,
        initialPassword: inviteContext.hasInitialPasswordHint ? initialPassword : undefined,
        newPassword,
        confirmPassword,
        facility: verifiedLookup.facility,
        facilityConfig: verifiedLookup.facilityConfig,
        requireInitialPassword: inviteContext.hasInitialPasswordHint,
      });
      if (!result.ok) {
        setErrorMsg(result.error);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to complete account setup right now. Check your connection and try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col lg:flex-row bg-[#F2F6F3] dark:bg-[#0D1510]">
      <div className="hidden lg:flex lg:w-[44%] flex-col justify-between bg-[#0B5D34] p-10 text-white relative overflow-hidden">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute -left-16 bottom-12 h-64 w-64 rounded-full border border-white/10" />

        <div className="relative z-10 flex items-center gap-3">
          <img
            src="/assets/crest.png"
            alt="Nigerian Coat of Arms"
            className="h-12 w-12 object-contain"
          />
          <div>
            <div className="font-display text-lg font-bold tracking-tight">MaKSET</div>
            <div className="text-xs text-emerald-100/80">
              Healthcare Information &amp; Surveillance System
            </div>
          </div>
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <h1 className="font-display text-4xl font-extrabold leading-tight tracking-tight">
            {isInviteFlow ? 'Activate Your Staff Account' : 'First-Time Device Setup'}
          </h1>
          <p className="text-base leading-relaxed text-emerald-50/90">
            {isInviteFlow
              ? 'Verify your registered email address and full name to confirm your assigned healthcare facility, validate your credentials, and set your personal MaKSET password.'
              : isSupabaseConfigured
                ? 'Verify your registered email address and full name to configure this device once for your assigned healthcare facility.'
                : 'Configure this device once for demonstration testing. Any entered email address and full name will bind the device to Chinade PHC.'}
          </p>
          <div className="grid grid-cols-2 gap-4 pt-2 border-t border-white/15">
            {isInviteFlow && verifiedLookup ? (
              <>
                <div>
                  <div className="font-display text-xl font-bold">
                    {verifiedLookup.facility.name}
                  </div>
                  <div className="text-xs text-emerald-100/80">
                    {verifiedLookup.facility.lga} LGA · {verifiedLookup.facility.stateName}
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-bold">Verified Invite</div>
                  <div className="text-xs text-emerald-100/80">
                    Complete password setup to begin
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="font-display text-xl font-bold">
                    {isInviteFlow
                      ? 'Locked Invite'
                      : isSupabaseConfigured
                        ? 'Staff Verification'
                        : 'Demo Mode'}
                  </div>
                  <div className="text-xs text-emerald-100/80">
                    {isInviteFlow
                      ? 'Restricted to pre-provisioned account'
                      : isSupabaseConfigured
                        ? 'Matches active staff & facility'
                        : 'Flexible tester onboarding'}
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-bold">
                    {isInviteFlow || isSupabaseConfigured ? 'One-Time Setup' : 'Chinade PHC'}
                  </div>
                  <div className="text-xs text-emerald-100/80">
                    {isInviteFlow || isSupabaseConfigured
                      ? 'Facility saves automatically to device'
                      : 'Katagum LGA · Bauchi State'}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-emerald-100/80">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>
            {isInviteFlow
              ? 'Invitation bound strictly to your pre-provisioned MaKSET account'
              : isSupabaseConfigured
                ? 'Strictly bound to your active MaKSET facility assignment'
                : 'Temporary demonstration onboarding — production will verify OC staff records'}
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between px-5 py-6 sm:px-10 lg:px-14">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 lg:hidden">
            <span className="font-display text-lg font-bold text-[#0B5D34] dark:text-[#39C27A]">
              MaKSET
            </span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleDark}
              aria-label="Toggle color theme"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] text-[#13221A] dark:text-[#EAF2ED] hover:bg-[#E7EFEA] dark:hover:bg-[#1C2D23] transition"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="mx-auto my-8 w-full max-w-sm">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-3 inline-flex rounded-2xl bg-white p-2 shadow-sm border border-[#D9E3DD] dark:border-[#26382E]">
              <img
                src="/assets/nphcda.png"
                alt="NPHCDA logo"
                className="h-20 w-20 object-contain"
              />
            </div>
            <h2 className="font-display text-2xl font-extrabold text-[#0B5D34] dark:text-[#39C27A]">
              {isInviteFlow
                ? verifiedLookup
                  ? 'Complete Account Setup'
                  : 'Verify Your MaKSET Invitation'
                : 'Configure Your Facility'}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#5D6E64] dark:text-[#98AEA1]">
              {isInviteFlow ? (
                verifiedLookup ? (
                  <>
                    Confirm your credentials and set your personal password for{' '}
                    <strong>{verifiedLookup.facility.name}</strong>.
                  </>
                ) : (
                  <>
                    Enter the email address and full name registered by your administrator to
                    identify your assigned facility.
                  </>
                )
              ) : isSupabaseConfigured ? (
                <>
                  Enter your registered email address and full name to configure this device for
                  your assigned healthcare facility.
                </>
              ) : (
                <>
                  Frontend demonstration onboarding: enter any email address and full name to
                  assign this device to <strong>Chinade PHC</strong>.
                </>
              )}
            </p>
          </div>

          {isInviteFlow && mobileBrowser && (
            <div className="mb-4 rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                <Smartphone className="h-4 w-4 shrink-0" />
                <span>Using a mobile browser? Open the MaKSET mobile app</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {deepLinkHref && (
                  <a
                    href={deepLinkHref}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#0B5D34] px-3 py-1.5 font-bold text-white hover:bg-[#094D2B]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open in MaKSET App</span>
                  </a>
                )}
                <a
                  href={storeHref}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#0B5D34] dark:border-[#39C27A] bg-white dark:bg-[#15221B] px-3 py-1.5 font-semibold text-[#0B5D34] dark:text-[#39C27A]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    {mobileBrowser === 'ios' ? 'App Store Download' : 'Google Play Download'}
                  </span>
                </a>
              </div>
            </div>
          )}

          {!isInviteFlow && !isSupabaseConfigured && (
            <div className="mb-5 flex items-center gap-3 rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#E6F3EC] dark:bg-[#1B3326] text-[#0B5D34] dark:text-[#39C27A]">
                <Building2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED]">
                  Demo Facility Assignment: Chinade PHC
                </div>
                <div>Saved locally so onboarding runs once before clinical sign-in.</div>
              </div>
            </div>
          )}

          {isInviteFlow && verifiedLookup && (
            <div className="mb-5 flex items-start gap-3 rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0B5D34] text-white">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 text-xs">
                <div className="font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                  Assigned Facility Confirmed
                </div>
                <div className="mt-0.5 text-sm font-bold text-[#13221A] dark:text-[#EAF2ED]">
                  {verifiedLookup.facility.name}
                </div>
                <div className="text-[#4C6155] dark:text-[#98AEA1]">
                  {verifiedLookup.facility.lga} LGA · {verifiedLookup.facility.stateName} · Facility
                  Code: <span className="font-mono-tabular">{verifiedLookup.facility.code}</span>
                </div>
                {inviteContext?.staffCode && (
                  <div className="mt-1 font-medium text-[#0B5D34] dark:text-[#39C27A]">
                    Your Staff ID:{' '}
                    <span className="font-mono-tabular">{inviteContext.staffCode}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] p-3.5 text-xs font-medium text-[#C62828] dark:text-rose-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {(!isInviteFlow || !verifiedLookup) ? (
            <form onSubmit={handleIdentitySubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="onb_email"
                  className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  Registered Email Address
                </label>
                <input
                  id="onb_email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  readOnly={Boolean(isInviteFlow && inviteContext?.email)}
                  onChange={(e) => {
                    if (isInviteFlow && inviteContext?.email) return;
                    setEmail(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="e.g. amina@makset.phc"
                  className={`w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3.5 py-2.5 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A] ${
                    isInviteFlow && inviteContext?.email
                      ? 'bg-[#EEF5F0] dark:bg-[#192820] text-[#13221A] dark:text-[#EAF2ED] cursor-not-allowed'
                      : 'bg-white dark:bg-[#15221B]'
                  }`}
                />
                {isInviteFlow && inviteContext?.email && (
                  <p className="mt-1 text-[11px] text-[#0B5D34] dark:text-[#39C27A]">
                    Confirmed from your invitation link. Enter your full name below to verify your
                    assigned facility.
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="onb_name"
                  className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  Full Name
                </label>
                <input
                  id="onb_name"
                  type="text"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="e.g. Nurse Amina"
                  className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3.5 py-2.5 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#094D2B] active:scale-[0.99] transition disabled:opacity-60"
              >
                <span>
                  {isSubmitting
                    ? 'Verifying…'
                    : isInviteFlow
                      ? 'Verify Registration & Facility'
                      : isSupabaseConfigured
                        ? 'Verify & Configure Facility'
                        : 'Continue to Chinade PHC Login'}
                </span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleInviteCompleteSubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="onb_username"
                  className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  Assigned Username or Staff ID
                </label>
                <input
                  id="onb_username"
                  type="text"
                  autoComplete="username"
                  value={usernameOrCode}
                  onChange={(e) => {
                    setUsernameOrCode(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder={
                    inviteContext?.staffCode
                      ? `e.g. your username or ${inviteContext.staffCode}`
                      : 'e.g. maryam or OC-0013'
                  }
                  className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3.5 py-2.5 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                />
                {inviteContext?.staffCode && (
                  <p className="mt-1 text-[11px] text-[#5D6E64] dark:text-[#98AEA1]">
                    Enter your personal username or Staff ID ({inviteContext.staffCode}) — not the
                    facility code ({verifiedLookup.facility.code}).
                  </p>
                )}
              </div>

              {inviteContext?.hasInitialPasswordHint && (
                <div>
                  <label
                    htmlFor="onb_init_pass"
                    className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                  >
                    Initial Password (from your Officer-in-Charge)
                  </label>
                  <div className="relative">
                    <input
                      id="onb_init_pass"
                      type={showInitialPass ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={initialPassword}
                      onChange={(e) => {
                        setInitialPassword(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder="Enter initial password"
                      className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3.5 py-2.5 pr-11 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowInitialPass((v) => !v)}
                      aria-label={showInitialPass ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#5D6E64] hover:bg-[#F2F6F3] dark:text-[#98AEA1] dark:hover:bg-[#1F3127]"
                    >
                      {showInitialPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="onb_new_pass"
                  className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  New Personal Password (minimum 8 characters)
                </label>
                <div className="relative">
                  <input
                    id="onb_new_pass"
                    type={showNewPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="Choose a strong personal password"
                    className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3.5 py-2.5 pr-11 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPass((v) => !v)}
                    aria-label={showNewPass ? 'Hide password' : 'Show password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#5D6E64] hover:bg-[#F2F6F3] dark:text-[#98AEA1] dark:hover:bg-[#1F3127]"
                  >
                    {showNewPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="onb_confirm_pass"
                  className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  Confirm New Password
                </label>
                <input
                  id="onb_confirm_pass"
                  type={showNewPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="Re-enter your new password"
                  className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3.5 py-2.5 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#094D2B] active:scale-[0.99] transition disabled:opacity-60"
              >
                <KeyRound className="h-4 w-4" />
                <span>
                  {isSubmitting ? 'Completing Setup…' : 'Complete Account Setup & Sign In'}
                </span>
              </button>
            </form>
          )}

          <div className="mt-5 border-t border-[#D9E3DD] dark:border-[#24352B] pt-4 text-center">
            <button
              type="button"
              onClick={onGoToAdminLogin}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
            >
              <UserCheck className="h-3.5 w-3.5" />
              {isInviteFlow
                ? 'Back to Staff & Administrative Sign In'
                : 'Administrative Sign In (National / State / LGA / Facility Admin)'}
            </button>
          </div>
        </div>

        <div className="flex flex-col items-center gap-1.5 text-center text-xs text-[#6B7C72] dark:text-[#84998D]">
          <span>MaKSET · One-Time Facility Device Verification</span>
          {!isInviteFlow && (
            <button
              type="button"
              onClick={() => setSampleModalOpen(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0B5D34] dark:text-[#39C27A] hover:underline"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Registered demonstration staff details
            </button>
          )}
        </div>
      </div>

      {sampleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 shadow-2xl space-y-4 max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                  Registered Staff Records
                </h3>
                <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                  Select a registered record below to test staff verification. Facility assignment is
                  derived from the staff record automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSampleModalOpen(false)}
                aria-label="Close staff directory"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229] rounded-xl border border-[#D9E3DD] dark:border-[#24352B] text-xs">
              {staffList.slice(0, 7).map((stf) => (
                <button
                  key={stf.id}
                  type="button"
                  onClick={() => {
                    setEmail(stf.email);
                    setFullName(stf.name);
                    setErrorMsg(null);
                    setSampleModalOpen(false);
                  }}
                  className="flex w-full items-center justify-between px-3 py-2.5 text-left hover:bg-[#F7FAF8] dark:hover:bg-[#192820]"
                >
                  <div>
                    <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED]">
                      {stf.name}
                    </div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">
                      {ROLE_LABELS[stf.role]} · {stf.fac}
                    </div>
                  </div>
                  <span className="font-mono-tabular text-[#0B5D34] dark:text-[#39C27A]">
                    {stf.email}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
