import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  HelpCircle,
  Moon,
  ShieldCheck,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import { ROLE_LABELS } from '../data/initialData';
import { StaffMember } from '../types/caresync';

interface FacilityOnboardingScreenProps {
  darkMode: boolean;
  staffList: StaffMember[];
  initialNotice?: string | null;
  onToggleDark: () => void;
  onVerifyOnboarding: (
    email: string,
    fullName: string
  ) => { ok: true; facilityName: string } | { ok: false; error: string };
  onGoToAdminLogin: () => void;
}

export const FacilityOnboardingScreen: React.FC<FacilityOnboardingScreenProps> = ({
  darkMode,
  staffList,
  initialNotice,
  onToggleDark,
  onVerifyOnboarding,
  onGoToAdminLogin,
}) => {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(initialNotice || null);
  const [sampleModalOpen, setSampleModalOpen] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    const cleanName = fullName.trim();

    if (!cleanEmail) {
      setErrorMsg('Enter your registered staff email address.');
      return;
    }
    if (!cleanName) {
      setErrorMsg('Enter your full name as registered by your Officer-in-Charge.');
      return;
    }

    const result = onVerifyOnboarding(cleanEmail, cleanName);
    if (!result.ok) {
      setErrorMsg(result.error);
      return;
    }
    setErrorMsg(null);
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
            First-Time Device Setup
          </h1>
          <p className="text-base leading-relaxed text-emerald-50/90">
            Verify your registered staff identity once to bind this device to your assigned
            healthcare facility. After configuration, clinical staff sign in directly.
          </p>
          <div className="grid grid-cols-2 gap-4 pt-2 border-t border-white/15">
            <div>
              <div className="font-display text-xl font-bold">Staff Verified</div>
              <div className="text-xs text-emerald-100/80">Matched against OC records</div>
            </div>
            <div>
              <div className="font-display text-xl font-bold">Auto-Assigned</div>
              <div className="text-xs text-emerald-100/80">Derived from facility registry</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-emerald-100/80">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>Device onboarding requires an active staff record enrolled by your OC</span>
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
              Configure Your Facility
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#5D6E64] dark:text-[#98AEA1]">
              You must be registered by your facility&apos;s Officer-in-Charge before configuring
              this device.
            </p>
          </div>

          <div className="mb-5 flex items-center gap-3 rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#E6F3EC] dark:bg-[#1B3326] text-[#0B5D34] dark:text-[#39C27A]">
              <Building2 className="h-5 w-5" />
            </div>
            <div className="min-w-0 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED]">
                Automatic Facility Binding
              </div>
              <div>Your assigned facility will be detected from your registered staff account.</div>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] p-3.5 text-xs font-medium text-[#C62828] dark:text-rose-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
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
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="e.g. amina@makset.phc"
                className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3.5 py-2.5 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
              />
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
              className="inline-flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#094D2B] active:scale-[0.99] transition"
            >
              <span>Continue &amp; Verify Staff Record</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-5 border-t border-[#D9E3DD] dark:border-[#24352B] pt-4 text-center">
            <button
              type="button"
              onClick={onGoToAdminLogin}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
            >
              <UserCheck className="h-3.5 w-3.5" />
              Administrative Sign In (National / State / LGA / Facility Admin)
            </button>
          </div>
        </div>

        <div className="flex flex-col items-center gap-1.5 text-center text-xs text-[#6B7C72] dark:text-[#84998D]">
          <span>MaKSET · One-Time Facility Device Verification</span>
          <button
            type="button"
            onClick={() => setSampleModalOpen(true)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#0B5D34] dark:text-[#39C27A] hover:underline"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            Registered demonstration staff details
          </button>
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
