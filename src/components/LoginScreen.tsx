import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  AdminAccount,
  Facility,
  FacilityConfig,
  LgaRecord,
  StaffMember,
  StateRecord,
} from '../types/caresync';
import { PWAInstallPromptBanner } from './PWAInstallButton';

export interface PendingPasswordSetup {
  accountId: string;
  staffName: string;
  usernameOrCode: string;
  facilityName: string;
  mode?: 'first_login' | 'recovery';
}

interface LoginScreenProps {
  darkMode: boolean;
  facilityConfig: FacilityConfig;
  facilities: Facility[];
  states: StateRecord[];
  lgas: LgaRecord[];
  staffList: StaffMember[];
  adminAccounts: AdminAccount[];
  pendingPasswordSetup?: PendingPasswordSetup | null;
  onToggleDark: () => void;
  onSignIn: (username: string, password: string) => void | Promise<void>;
  onRequestPasswordReset?: (
    email: string
  ) => Promise<{ ok: true; message: string } | { ok: false; error: string }>;
  onCompletePendingPassword?: (payload: {
    newPassword: string;
    confirmPassword: string;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
  onCancelPendingPassword?: () => void;
  onOpenOnboarding?: () => void;
  onToast: (msg: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  darkMode,
  facilityConfig,
  facilities,
  states,
  lgas,
  staffList,
  adminAccounts,
  pendingPasswordSetup,
  onToggleDark,
  onSignIn,
  onRequestPasswordReset,
  onCompletePendingPassword,
  onCancelPendingPassword,
  onOpenOnboarding,
  onToast,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [passError, setPassError] = useState<string | null>(null);
  const [language, setLanguage] = useState('English');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetMessage, setResetMessage] = useState<string | null>(null);

  const assignmentPreview = useMemo(() => {
    const rawQ = username.trim().toLowerCase();
    const q = rawQ.includes('@') ? rawQ : rawQ.replace(/^@+/, '');

    if (q) {
      const matchedAdmin =
        q === 'admin'
          ? adminAccounts.find((a) => a.role === 'supreme_admin')
          : adminAccounts.find(
              (a) =>
                a.username.toLowerCase() === q ||
                a.id.toLowerCase() === q ||
                a.email.toLowerCase() === q
            );

      if (matchedAdmin) {
        if (matchedAdmin.role === 'facility_admin' && matchedAdmin.assignedFacilityId) {
          const fac = facilities.find((f) => f.id === matchedAdmin.assignedFacilityId);
          return {
            title: fac ? fac.name : facilityConfig.name || 'Facility Administration',
            subtitle: fac
              ? `${fac.lga} LGA · ${fac.stateName}`
              : facilityConfig.configured
                ? `${facilityConfig.lga} LGA · ${facilityConfig.stateName}`
                : 'Assigned Healthcare Facility',
            pending: false,
          };
        }
        if (matchedAdmin.role === 'lga_admin') {
          const lga = lgas.find((l) => l.id === matchedAdmin.assignedLgaId);
          const st = states.find((s) => s.id === matchedAdmin.assignedStateId);
          return {
            title: `${lga?.name || 'Assigned'} LGA Administration`,
            subtitle: st?.name || 'Local Government Health Authority',
            pending: false,
          };
        }
        if (matchedAdmin.role === 'state_admin') {
          const st = states.find((s) => s.id === matchedAdmin.assignedStateId);
          return {
            title: `${st?.name || 'Assigned State'} Administration`,
            subtitle: 'State Ministry / Primary Health Care Board',
            pending: false,
          };
        }
        if (matchedAdmin.role === 'fmoh_admin') {
          return {
            title: 'Federal Ministry of Health',
            subtitle: 'National Health Service Reporting',
            pending: false,
          };
        }
        if (matchedAdmin.role === 'ncdc_admin') {
          return {
            title: 'Nigeria Centre for Disease Control',
            subtitle: 'National Disease Surveillance & Response',
            pending: false,
          };
        }
        return {
          title: 'MaKSET Central Administration',
          subtitle: 'Supreme Administrative Governance',
          pending: false,
        };
      }

      if (facilityConfig.configured) {
        const matchedStaff = staffList.find(
          (s) =>
            s.username.toLowerCase() === q ||
            s.id.toLowerCase() === q ||
            s.email.toLowerCase() === q ||
            s.name.toLowerCase() === q
        );

        if (matchedStaff) {
          const fac = facilities.find(
            (f) => f.id === matchedStaff.facilityId || f.name === matchedStaff.fac
          );
          return {
            title: fac?.name || matchedStaff.fac,
            subtitle: fac
              ? `${fac.lga} LGA · ${fac.stateName}`
              : `${facilityConfig.lga} LGA · ${facilityConfig.stateName}`,
            pending: false,
          };
        }
      }
    }

    if (!facilityConfig.configured) {
      return {
        title: 'Facility Not Configured on Device',
        subtitle: 'Administrative sign-in ready · Staff sign-in binds your assigned facility',
        pending: true,
      };
    }

    return {
      title: facilityConfig.name,
      subtitle: `${facilityConfig.lga} LGA · ${facilityConfig.stateName}`,
      pending: false,
    };
  }, [adminAccounts, facilities, facilityConfig, lgas, staffList, states, username]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSignIn(username, password);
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
            Connected Care. Anywhere.
          </h1>
          <p className="text-base leading-relaxed text-emerald-50/90">
            Built for Nigerian primary healthcare centres and hospitals operating offline or on
            low-bandwidth links, connected to LGA, State, FMoH, and NCDC oversight.
          </p>
          <div className="grid grid-cols-2 gap-4 pt-2 border-t border-white/15">
            <div>
              <div className="font-display text-2xl font-bold tabular-nums">Offline-First</div>
              <div className="text-xs text-emerald-100/80">Local clinical capture</div>
            </div>
            <div>
              <div className="font-display text-2xl font-bold tabular-nums">Hierarchical</div>
              <div className="text-xs text-emerald-100/80">Facility to National oversight</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-emerald-100/80">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>
            {facilityConfig.configured
              ? `Assigned facility: ${facilityConfig.name} · ${facilityConfig.lga}, ${facilityConfig.stateName}`
              : 'Device pending clinical facility configuration · Administrative sign-in ready'}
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
            <div className="flex items-center gap-1.5 rounded-lg border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-2.5 py-1.5 text-xs">
              <Globe className="h-3.5 w-3.5 text-[#5D6E64] dark:text-[#98AEA1]" />
              <select
                aria-label="Language"
                value={language}
                onChange={(e) => {
                  setLanguage(e.target.value);
                  onToast(`Interface language set to ${e.target.value}`);
                }}
                className="bg-transparent text-xs font-medium outline-none cursor-pointer"
              >
                <option value="English">English</option>
                <option value="Hausa">Hausa</option>
                <option value="Yoruba">Yoruba</option>
                <option value="Igbo">Igbo</option>
              </select>
            </div>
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
                className="h-24 w-24 object-contain"
              />
            </div>
            <h2 className="font-display text-2xl font-extrabold text-[#0B5D34] dark:text-[#39C27A]">
              MaKSET
            </h2>
            <p className="mt-1 text-sm text-[#5D6E64] dark:text-[#98AEA1]">
              Healthcare Information System
            </p>
          </div>

          <div
            className={`mb-5 flex items-center justify-between gap-3 rounded-xl border p-3.5 ${
              assignmentPreview.pending
                ? 'border-amber-300 dark:border-amber-900/60 bg-[#FFF3D6] dark:bg-[#2F250D]'
                : 'border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white ${
                  assignmentPreview.pending ? 'bg-[#8A5A00]' : 'bg-[#0B5D34]'
                }`}
              >
                <Building2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#4C6155] dark:text-[#98AEA1]">
                  {assignmentPreview.pending ? 'Facility Status' : 'Assigned Facility'}
                </div>
                <div className="truncate text-sm font-bold text-[#13221A] dark:text-[#EAF2ED]">
                  {assignmentPreview.title}
                </div>
                <div className="truncate text-xs text-[#4C6155] dark:text-[#98AEA1]">
                  {assignmentPreview.subtitle}
                </div>
              </div>
            </div>
            {assignmentPreview.pending && onOpenOnboarding && (
              <button
                type="button"
                onClick={onOpenOnboarding}
                className="shrink-0 rounded-lg bg-[#0B5D34] px-3 py-2 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap"
              >
                Configure Facility
              </button>
            )}
          </div>

          {pendingPasswordSetup && onCompletePendingPassword ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (isSubmitting) return;
                setIsSubmitting(true);
                setPassError(null);
                try {
                  const res = await onCompletePendingPassword({
                    newPassword: newPass,
                    confirmPassword: confirmPass,
                  });
                  if (!res.ok) {
                    setPassError(res.error);
                  } else {
                    setNewPass('');
                    setConfirmPass('');
                    setPassword('');
                  }
                } finally {
                  setIsSubmitting(false);
                }
              }}
              className="space-y-4 rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-white dark:bg-[#15221B] p-5"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
                  <KeyRound className="h-4 w-4" />
                  <span>
                    {pendingPasswordSetup.mode === 'recovery'
                      ? 'Reset Your Password'
                      : 'Set Your Personal Password'}
                  </span>
                </div>
                <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                  {pendingPasswordSetup.mode === 'recovery' ? (
                    <>
                      Resetting password for <strong>{pendingPasswordSetup.staffName}</strong>.
                      Choose a new personal password (minimum 8 characters), then sign in.
                    </>
                  ) : (
                    <>
                      Welcome, <strong>{pendingPasswordSetup.staffName}</strong>. Please replace
                      your initial password before accessing{' '}
                      <strong>{pendingPasswordSetup.facilityName}</strong>.
                    </>
                  )}
                </p>
              </div>

              {passError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] p-3 text-xs font-medium text-[#C62828] dark:text-rose-200"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{passError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="lg_new_pass"
                  className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  New Password (minimum 8 characters)
                </label>
                <div className="relative">
                  <input
                    id="lg_new_pass"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPass}
                    onChange={(e) => {
                      setNewPass(e.target.value);
                      if (passError) setPassError(null);
                    }}
                    placeholder="Enter your new personal password"
                    className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3.5 py-2.5 pr-11 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#5D6E64] hover:bg-[#F2F6F3] dark:text-[#98AEA1] dark:hover:bg-[#1F3127]"
                  >
                    {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="lg_confirm_pass"
                  className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  Confirm New Password
                </label>
                <input
                  id="lg_confirm_pass"
                  type={showPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPass}
                  onChange={(e) => {
                    setConfirmPass(e.target.value);
                    if (passError) setPassError(null);
                  }}
                  placeholder="Re-enter new password"
                  className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3.5 py-2.5 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                />
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full min-h-[48px] rounded-xl bg-[#0B5D34] px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#094D2B] active:scale-[0.99] transition whitespace-nowrap disabled:opacity-60"
                >
                  {isSubmitting
                    ? 'Saving Password…'
                    : pendingPasswordSetup.mode === 'recovery'
                      ? 'Save New Password'
                      : 'Update Password & Continue'}
                </button>
                {onCancelPendingPassword && (
                  <button
                    type="button"
                    onClick={onCancelPendingPassword}
                    className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-4 text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                  >
                    {pendingPasswordSetup.mode === 'recovery'
                      ? 'Cancel & Return to Sign In'
                      : 'Cancel & Use Another Account'}
                  </button>
                )}
              </div>
            </form>
          ) : forgotOpen && onRequestPasswordReset ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (resetBusy) return;
                const cleanEmail = resetEmail.trim().toLowerCase();
                if (!cleanEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
                  setResetError('Enter the email address registered on your MaKSET account.');
                  return;
                }
                setResetBusy(true);
                setResetError(null);
                setResetMessage(null);
                try {
                  const res = await onRequestPasswordReset(cleanEmail);
                  if (!res.ok) {
                    setResetError(res.error);
                  } else {
                    setResetMessage(res.message);
                  }
                } finally {
                  setResetBusy(false);
                }
              }}
              className="space-y-4 rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-white dark:bg-[#15221B] p-5"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
                  <Mail className="h-4 w-4" />
                  <span>Reset Your Password</span>
                </div>
                <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                  Enter your registered account email address. If it matches an active MaKSET
                  account, a password recovery link will be sent to your inbox.
                </p>
              </div>

              {resetError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] p-3 text-xs font-medium text-[#C62828] dark:text-rose-200"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{resetError}</span>
                </div>
              )}

              {resetMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-3 text-xs font-medium text-[#0B5D34] dark:text-[#39C27A]"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{resetMessage}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="lg_reset_email"
                  className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  Registered Email Address
                </label>
                <input
                  id="lg_reset_email"
                  type="email"
                  autoComplete="email"
                  value={resetEmail}
                  onChange={(e) => {
                    setResetEmail(e.target.value);
                    if (resetError) setResetError(null);
                  }}
                  placeholder="name@facility.ng"
                  className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3.5 py-2.5 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                />
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={resetBusy}
                  className="w-full min-h-[48px] rounded-xl bg-[#0B5D34] px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#094D2B] active:scale-[0.99] transition whitespace-nowrap disabled:opacity-60"
                >
                  {resetBusy ? 'Sending Recovery Link…' : 'Send Password Recovery Link'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForgotOpen(false);
                    setResetError(null);
                    setResetMessage(null);
                  }}
                  className="inline-flex w-full min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-4 text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to sign in
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="lg_user"
                  className="mb-1.5 block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                >
                  Username, Email, or Staff ID
                </label>
                <input
                  id="lg_user"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter username, email, or staff ID"
                  className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3.5 py-2.5 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="lg_pass"
                    className="block text-xs font-semibold text-[#4C6155] dark:text-[#98AEA1]"
                  >
                    Password
                  </label>
                  {onRequestPasswordReset && (
                    <button
                      type="button"
                      onClick={() => {
                        setResetError(null);
                        setResetMessage(null);
                        if (username.includes('@')) {
                          setResetEmail(username.trim());
                        }
                        setForgotOpen(true);
                      }}
                      className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="lg_pass"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3.5 py-2.5 pr-11 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#5D6E64] hover:bg-[#F2F6F3] dark:text-[#98AEA1] dark:hover:bg-[#1F3127]"
                  >
                    {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[48px] rounded-xl bg-[#0B5D34] px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#094D2B] active:scale-[0.99] transition whitespace-nowrap disabled:opacity-60"
              >
                {isSubmitting ? 'Signing In…' : 'Sign In'}
              </button>
            </form>
          )}
          <PWAInstallPromptBanner mode="inline" onToast={onToast} className="mt-5" />
        </div>

        <div className="flex flex-col items-center gap-1.5 text-center text-xs text-[#6B7C72] dark:text-[#84998D]">
          <span>MaKSET · Offline-first Clinical &amp; Health Administration System</span>
        </div>
      </div>
    </div>
  );
};
