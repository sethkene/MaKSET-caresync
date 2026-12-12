import React, { useState } from 'react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Camera,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  RotateCcw,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { defaultPermissionsForRole, ROLE_LABELS } from '../data/initialData';
import {
  AccessPermissions,
  CareSyncState,
  ScreenRoute,
  StaffMember,
  StaffStatus,
} from '../types/caresync';
import type { OutboxEntry } from '../repositories/types';
import { AvatarBadge, AvatarPickerModal } from './AvatarPickerModal';
import { PWAInstallButton } from './PWAInstallButton';

const PERMISSION_OPTIONS: { key: keyof AccessPermissions; label: string }[] = [
  { key: 'patients', label: 'Find & Register Patients' },
  { key: 'clinicalEncounters', label: 'Clinical Encounters (OPD, ANC, Imm)' },
  { key: 'laboratory', label: 'Laboratory Queue & Results' },
  { key: 'pharmacy', label: 'Pharmacy Queue & Dispensing' },
  { key: 'referrals', label: 'Referrals & Follow-Up' },
  { key: 'reportsDashboards', label: 'Reports, Dashboards & Surveillance' },
  { key: 'manageStaff', label: 'Staff Management' },
];

interface StaffManagementViewProps {
  state: CareSyncState;
  onSetStaffStatus: (staffId: string, status: StaffStatus) => void;
  onUpdateStaffPermissions: (staffId: string, permissions: AccessPermissions) => void;
  onEnrollStaff: (payload: {
    name: string;
    username: string;
    password: string;
    email: string;
    role: Exclude<StaffMember['role'], 'oc'>;
    permissions: AccessPermissions;
  }) => Promise<{ ok: true } | { ok: false; error: string } | void> | void;
  onResendInvite?: (
    staffId: string
  ) => Promise<{ ok: true; message?: string } | { ok: false; error: string }>;
  onResetStaffPassword?: (
    staffId: string,
    newPassword: string
  ) => Promise<{ ok: true; message?: string } | { ok: false; error: string }>;
  onUpdateMyAvatar?: (avatarUrl: string | null) => void;
  onToast: (msg: string) => void;
}

export const StaffManagementView: React.FC<StaffManagementViewProps> = ({
  state,
  onSetStaffStatus,
  onUpdateStaffPermissions,
  onEnrollStaff,
  onResendInvite,
  onResetStaffPassword,
  onUpdateMyAvatar,
  onToast,
}) => {
  const [myPhotoModalOpen, setMyPhotoModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [roleLabel, setRoleLabel] = useState('Nurse/CHEW');
  const [newPerms, setNewPerms] = useState<AccessPermissions>(() =>
    defaultPermissionsForRole('nurse')
  );
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [resettingStaffId, setResettingStaffId] = useState<string | null>(null);
  const [tempPassword, setTempPassword] = useState('');
  const [showTempPass, setShowTempPass] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resendingStaffId, setResendingStaffId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const facilityStaff = state.staffList.filter((s) =>
    state.facilityConfig.facilityId && s.facilityId
      ? s.facilityId === state.facilityConfig.facilityId
      : s.fac === state.activeFacility
  );
  const countByRole = (r: StaffMember['role']) =>
    facilityStaff.filter((s) => s.role === r && s.status === 'Active').length;

  const canManageStaff =
    state.position === 'oc' ||
    state.position === 'creator' ||
    state.activePermissions.manageStaff;

  const handleRolePick = (rl: string) => {
    setRoleLabel(rl);
    const mappedRole: StaffMember['role'] = rl.includes('Lab')
      ? 'lab'
      : rl.includes('Pharm')
        ? 'pharm'
        : rl.toLowerCase().includes('assist')
          ? 'asst'
          : 'nurse';
    setNewPerms(defaultPermissionsForRole(mappedRole));
  };

  const handleEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError(null);

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = password.trim();

    if (!cleanName) {
      const msg = 'Enter the staff full name';
      setFormError(msg);
      onToast(msg);
      return;
    }
    if (!cleanEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      const msg = 'Enter a valid staff email address to send their invitation';
      setFormError(msg);
      onToast(msg);
      return;
    }
    if (!cleanPass || cleanPass.length < 6) {
      const msg = 'Set an initial password of at least 6 characters for this staff account';
      setFormError(msg);
      onToast(msg);
      return;
    }
    const role: Exclude<StaffMember['role'], 'oc'> = roleLabel.includes('Lab')
      ? 'lab'
      : roleLabel.includes('Pharm')
        ? 'pharm'
        : roleLabel.toLowerCase().includes('assist')
          ? 'asst'
          : 'nurse';

    const cleanUser =
      username.trim() ||
      cleanName.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '');

    if (!cleanUser) {
      const msg = 'Enter a valid login username';
      setFormError(msg);
      onToast(msg);
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await onEnrollStaff({
        name: cleanName,
        username: cleanUser,
        password: cleanPass,
        email: cleanEmail,
        role,
        permissions: newPerms,
      });

      if (result && !result.ok) {
        setFormError(result.error);
        onToast(result.error);
        return;
      }

      setName('');
      setUsername('');
      setPassword('');
      setEmail('');
      setFormError(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ['Nurses / CHEWs', 'nurse'],
            ['Lab Technicians', 'lab'],
            ['Pharmacists', 'pharm'],
            ['OC Assistants', 'asst'],
          ] as [string, StaffMember['role']][]
        ).map(([label, role]) => (
          <div
            key={role}
            className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4"
          >
            <div className="font-display text-2xl font-extrabold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
              {countByRole(role)}
            </div>
            <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">{label}</div>
          </div>
        ))}
      </div>

      <div className="space-y-3">
        {facilityStaff.map((s) => {
          const canEditThis =
            (state.position === 'oc' && s.role !== 'oc') ||
            (state.activePermissions.manageStaff && s.role !== 'oc' && s.id !== state.staffId);
          const isEditing = editingStaffId === s.id;
          const isResetting = resettingStaffId === s.id;
          const activePermCount = Object.values(s.permissions).filter(Boolean).length;

          return (
            <div
              key={s.id}
              className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <AvatarBadge name={s.name} avatarUrl={s.avatarUrl} size="md" />
                  <div>
                    <div className="font-display text-sm font-bold">{s.name}</div>
                    <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                      {ROLE_LABELS[s.role]} ·{' '}
                      <span className="font-mono-tabular">{s.id}</span> ·{' '}
                      <span className="font-mono-tabular">@{s.username}</span> ·{' '}
                      {activePermCount} module{activePermCount === 1 ? '' : 's'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`text-xs font-bold mr-1 ${
                      s.status === 'Active'
                        ? 'text-[#0B5D34] dark:text-[#39C27A]'
                        : 'text-[#C62828] dark:text-rose-400'
                    }`}
                  >
                    {s.status}
                  </span>
                  {s.id === state.staffId && onUpdateMyAvatar && (
                    <button
                      type="button"
                      onClick={() => setMyPhotoModalOpen(true)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326]"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      {s.avatarUrl ? 'Edit My Photo' : 'Add My Photo'}
                    </button>
                  )}
                  {canEditThis && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setResettingStaffId(null);
                          setEditingStaffId(isEditing ? null : s.id);
                        }}
                        className="min-h-[38px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
                      >
                        {isEditing ? 'Done' : 'Access Control'}
                      </button>
                      {s.status === 'Active' && onResendInvite && s.email && (
                        <button
                          type="button"
                          disabled={resendingStaffId === s.id}
                          onClick={async () => {
                            if (resendingStaffId) return;
                            setResendingStaffId(s.id);
                            try {
                              const res = await onResendInvite(s.id);
                              if (!res.ok) {
                                onToast(res.error);
                              }
                            } finally {
                              setResendingStaffId(null);
                            }
                          }}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34] disabled:opacity-60"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          {resendingStaffId === s.id ? 'Sending…' : 'Resend Invite'}
                        </button>
                      )}
                      {s.status === 'Active' && onResetStaffPassword && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStaffId(null);
                            setResetError(null);
                            setTempPassword('');
                            setShowTempPass(false);
                            setResettingStaffId(isResetting ? null : s.id);
                          }}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          {isResetting ? 'Close' : 'Reset Password'}
                        </button>
                      )}
                      {s.status === 'Active' && (
                        <button
                          type="button"
                          onClick={() => onSetStaffStatus(s.id, 'Suspended')}
                          className="min-h-[38px] rounded-xl border border-[#0B5D34] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]"
                        >
                          Suspend
                        </button>
                      )}
                      {s.status === 'Suspended' && (
                        <button
                          type="button"
                          onClick={() => onSetStaffStatus(s.id, 'Active')}
                          className="min-h-[38px] rounded-xl border border-[#0B5D34] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]"
                        >
                          Restore
                        </button>
                      )}
                      {(s.status === 'Active' || s.status === 'Suspended') && (
                        <button
                          type="button"
                          onClick={() => onSetStaffStatus(s.id, 'Terminated')}
                          className="min-h-[38px] rounded-xl bg-[#C62828] px-3 text-xs font-bold text-white"
                        >
                          Terminate
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {isEditing && (
                <div className="border-t border-[#EEF3F0] dark:border-[#223229] pt-3">
                  <div className="mb-2 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                    OC Access Control Permissions for {s.name}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {PERMISSION_OPTIONS.map(({ key, label }) => {
                      const enabled = s.permissions[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            onUpdateStaffPermissions(s.id, {
                              ...s.permissions,
                              [key]: !enabled,
                            })
                          }
                          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                            enabled
                              ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                              : 'border-[#D9E3DD] dark:border-[#26382E]'
                          }`}
                        >
                          {enabled && <Check className="h-3.5 w-3.5" />}
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {isResetting && onResetStaffPassword && (
                <div className="border-t border-[#EEF3F0] dark:border-[#223229] pt-3 space-y-2.5">
                  <div>
                    <div className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                      Set Temporary Password for {s.name}
                    </div>
                    <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                      Share this temporary password privately with the staff member. They will be
                      prompted to set a personal password on next sign-in.
                    </p>
                  </div>

                  {resetError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-medium text-[#C62828] dark:text-rose-300"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{resetError}</span>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showTempPass ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={tempPassword}
                        onChange={(e) => {
                          setTempPassword(e.target.value);
                          if (resetError) setResetError(null);
                        }}
                        placeholder="Temporary password (minimum 6 characters)"
                        className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 pr-10 text-xs outline-none focus:border-[#0B5D34]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowTempPass((v) => !v)}
                        aria-label={showTempPass ? 'Hide password' : 'Show password'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#5D6E64] hover:bg-[#F2F6F3] dark:text-[#98AEA1]"
                      >
                        {showTempPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={resetBusy}
                      onClick={async () => {
                        if (resetBusy) return;
                        const cleanTemp = tempPassword.trim();
                        if (cleanTemp.length < 6) {
                          setResetError('Temporary password must be at least 6 characters.');
                          return;
                        }
                        setResetBusy(true);
                        setResetError(null);
                        try {
                          const res = await onResetStaffPassword(s.id, cleanTemp);
                          if (!res.ok) {
                            setResetError(res.error);
                          } else {
                            setTempPassword('');
                            setResettingStaffId(null);
                          }
                        } finally {
                          setResetBusy(false);
                        }
                      }}
                      className="min-h-[40px] rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] disabled:opacity-60 whitespace-nowrap"
                    >
                      {resetBusy ? 'Updating…' : 'Apply Temporary Password'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResettingStaffId(null);
                        setTempPassword('');
                        setResetError(null);
                      }}
                      className="min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {canManageStaff && (
        <form
          onSubmit={handleEnroll}
          className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4"
        >
          <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            <UserPlus className="h-4 w-4" />
            Enrol New Staff &amp; Assign Access Control
          </h3>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Full name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Maryam Suleiman"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Username (for login)
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. maryam"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Email (invitation link sent automatically)
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="staff@facility.ng"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Initial Password (shared offline, never emailed)
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Role Preset
            </div>
            <div className="flex flex-wrap gap-2">
              {['Nurse/CHEW', 'Lab technician', 'Pharmacy', 'OC assistant'].map((rl) => (
                <button
                  key={rl}
                  type="button"
                  onClick={() => handleRolePick(rl)}
                  className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold ${
                    roleLabel === rl
                      ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                      : 'border-[#D9E3DD] dark:border-[#26382E]'
                  }`}
                >
                  {rl}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#0B5D34] dark:text-[#39C27A]" />
              Access Control Permissions (Determined by Officer in Charge)
            </div>
            <div className="flex flex-wrap gap-2">
              {PERMISSION_OPTIONS.map(({ key, label }) => {
                const enabled = newPerms[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      setNewPerms((prev) => ({
                        ...prev,
                        [key]: !prev[key],
                      }))
                    }
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                      enabled
                        ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                        : 'border-[#D9E3DD] dark:border-[#26382E]'
                    }`}
                  >
                    {enabled && <Check className="h-3.5 w-3.5" />}
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {formError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs font-medium text-[#C62828] dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-[46px] rounded-xl bg-[#0B5D34] px-6 text-sm font-bold text-white hover:bg-[#094D2B] disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isSubmitting
              ? 'Enrolling & Sending Invite…'
              : 'Enrol staff & save access control'}
          </button>
        </form>
      )}

      {onUpdateMyAvatar && (
        <AvatarPickerModal
          open={myPhotoModalOpen}
          title="My Profile Photo"
          subtitle={`Signed in as ${state.staffName} (${ROLE_LABELS[state.position] || 'Staff'})`}
          subjectName={state.staffName || 'Staff'}
          currentAvatarUrl={
            state.staffAvatarUrl ||
            state.staffList.find((s) => s.id === state.staffId)?.avatarUrl
          }
          defaultFacingMode="user"
          onSave={(url) => onUpdateMyAvatar(url)}
          onClose={() => setMyPhotoModalOpen(false)}
        />
      )}
    </div>
  );
};

const OUTBOX_TABLE_LABELS: Record<string, string> = {
  patients: 'Patient record',
  patient_sensitive_identifiers: 'Patient NIN record',
  patient_verification_events: 'Patient verification event',
  encounters: 'Clinical encounter',
  encounter_amendments: 'Encounter amendment',
  lab_orders: 'Laboratory order',
  pharmacy_orders: 'Pharmacy order',
  referrals: 'Referral',
  case_notifications: 'IDSR case notification',
  surveillance_notifications: 'Surveillance report',
  notifications: 'Facility notification',
  share_logs: 'History share log',
  audit_logs: 'Audit log entry',
  facilities: 'Facility registry update',
  user_accounts_cache: 'Staff account update',
  system_settings: 'Global policy setting',
  device_config: 'Device registration',
};

interface SyncMoreViewProps {
  state: CareSyncState;
  syncIssues?: OutboxEntry[];
  needsCloudReconnect?: boolean;
  onOpenCloudReconnect?: () => void;
  onRetrySyncIssue?: (outboxId: number) => void;
  onRetryAllSyncIssues?: () => void;
  onDismissSyncIssue?: (outboxId: number) => void;
  onUpdateMyAvatar?: (avatarUrl: string | null) => void;
  onNavigate: (route: ScreenRoute) => void;
  onResetDemoData: () => void;
  onLogout: () => void;
}

export const SyncMoreView: React.FC<SyncMoreViewProps> = ({
  state,
  syncIssues = [],
  needsCloudReconnect = false,
  onOpenCloudReconnect,
  onRetrySyncIssue,
  onRetryAllSyncIssues,
  onDismissSyncIssue,
  onUpdateMyAvatar,
  onNavigate,
  onResetDemoData,
  onLogout,
}) => {
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const myAvatarUrl =
    state.staffAvatarUrl ||
    state.staffList.find((s) => s.id === state.staffId)?.avatarUrl;

  return (
    <div className="space-y-5 max-w-3xl">
      {onUpdateMyAvatar && (
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <AvatarBadge
              name={state.staffName || 'Staff'}
              avatarUrl={myAvatarUrl}
              size="lg"
            />
            <div className="min-w-0">
              <div className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED] truncate">
                {state.staffName}
              </div>
              <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                {ROLE_LABELS[state.position] || 'Staff'} · ID {state.staffId}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPhotoModalOpen(true)}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] px-4 py-2 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326] whitespace-nowrap shrink-0"
          >
            <Camera className="h-4 w-4" />
            {myAvatarUrl ? 'Edit My Photo' : 'Add Profile Photo'}
          </button>
          <AvatarPickerModal
            open={photoModalOpen}
            title={myAvatarUrl ? 'Edit My Profile Photo' : 'Add My Profile Photo'}
            subtitle={`Signed in as ${state.staffName} (${ROLE_LABELS[state.position] || 'Staff'})`}
            subjectName={state.staffName || 'Staff'}
            currentAvatarUrl={myAvatarUrl}
            defaultFacingMode="user"
            onSave={(url) => onUpdateMyAvatar(url)}
            onClose={() => setPhotoModalOpen(false)}
          />
        </div>
      )}

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Device Sync Status
          </h2>
          <span
            className={`text-xs font-bold ${
              state.offline || needsCloudReconnect
                ? 'text-[#8A5A00] dark:text-amber-300'
                : 'text-[#0B5D34] dark:text-[#39C27A]'
            }`}
          >
            {state.offline
              ? 'Offline · Auto-syncs when online'
              : needsCloudReconnect
                ? 'Online · Password verification needed to resume auto-sync'
                : 'Online · Auto-sync active'}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4">
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
            <div className="font-display text-3xl font-extrabold text-[#8A5A00] dark:text-amber-300 tabular-nums">
              {state.pendingCount}
            </div>
            <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Pending records
            </div>
          </div>
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
            <div className="font-display text-3xl font-extrabold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
              {state.syncedCount}
            </div>
            <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Synced records
            </div>
          </div>
        </div>
        <p className="mt-3 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          {state.offline
            ? 'Records are safely stored on this device and synchronize automatically as soon as an internet connection is detected.'
            : needsCloudReconnect
              ? 'You signed in while offline. Verify your password once so automatic background cloud synchronization can resume.'
              : `Automatic cloud synchronization is active. Last sync: ${state.lastSyncedLabel}.`}
        </p>
        {!state.offline && needsCloudReconnect && onOpenCloudReconnect && (
          <button
            type="button"
            onClick={onOpenCloudReconnect}
            className="mt-3 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B]"
          >
            <KeyRound className="h-4 w-4" />
            Verify Password &amp; Resume Auto-Sync
          </button>
        )}
      </div>

      {syncIssues.length > 0 && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/25 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#7A5100] dark:text-amber-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                Records needing attention ({syncIssues.length})
              </span>
            </div>
            {syncIssues.length > 1 && onRetryAllSyncIssues && (
              <button
                type="button"
                onClick={onRetryAllSyncIssues}
                className="min-h-[34px] rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-[#15221B] px-3 text-xs font-bold text-[#7A5100] dark:text-amber-200 hover:bg-amber-100/60"
              >
                Re-queue all
              </button>
            )}
          </div>
          <p className="text-xs text-[#7A5100]/90 dark:text-amber-200/85">
            These local updates could not finish syncing automatically. Re-queue to retry on the next automatic sync cycle, or dismiss to clear the alert while keeping local records intact.
          </p>
          <div className="space-y-2">
            {syncIssues.map((issue) => (
              <div
                key={issue.id}
                className="flex flex-col gap-2 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-white dark:bg-[#15221B] p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-bold text-[#13221A] dark:text-[#EAF2ED]">
                    {OUTBOX_TABLE_LABELS[issue.entityTable] || issue.entityTable}
                  </div>
                  <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1] break-words">
                    {issue.lastError || 'Blocked during automatic sync.'}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {onRetrySyncIssue && (
                    <button
                      type="button"
                      onClick={() => onRetrySyncIssue(issue.id)}
                      className="min-h-[36px] rounded-lg bg-[#0B5D34] px-3 text-xs font-bold text-white hover:bg-[#094D2B]"
                    >
                      Re-queue
                    </button>
                  )}
                  {onDismissSyncIssue && (
                    <button
                      type="button"
                      onClick={() => onDismissSyncIssue(issue.id)}
                      className="min-h-[36px] rounded-lg border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1] hover:border-[#C62828] hover:text-[#C62828]"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {(state.activePermissions.reportsDashboards ||
        state.activePermissions.manageStaff ||
        state.position === 'oc') && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(state.activePermissions.manageStaff || state.position === 'oc') && (
            <button
              type="button"
              onClick={() => onNavigate('stf')}
              className="flex min-h-[54px] items-center justify-between rounded-2xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC] dark:bg-[#1B3326] px-4 text-left font-semibold text-sm text-[#0B5D34] dark:text-[#39C27A]"
            >
              <span className="flex items-center gap-2.5">
                <UserCheck className="h-4 w-4 shrink-0" />
                Staff &amp; Access Control
              </span>
              <span>›</span>
            </button>
          )}
          {state.activePermissions.reportsDashboards && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('dash')}
                className="flex min-h-[54px] items-center justify-between rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] px-4 text-left font-semibold text-sm hover:border-[#0B5D34]"
              >
                <span className="flex items-center gap-2.5">
                  <BarChart3 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                  Open Facility Dashboard
                </span>
                <span className="text-[#0B5D34]">›</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('surv')}
                className="flex min-h-[54px] items-center justify-between rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] px-4 text-left font-semibold text-sm hover:border-[#0B5D34]"
              >
                <span className="flex items-center gap-2.5">
                  <Activity className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                  Surveillance &amp; Signals
                </span>
                <span className="text-[#0B5D34]">›</span>
              </button>
            </>
          )}
        </div>
      )}

      {state.auditLog.length > 0 && (
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-2">
          <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Access Audit Log
          </h3>
          {state.auditLog.slice(0, 8).map((entry, idx) => (
            <div
              key={idx}
              className="border-b border-[#EEF3F0] dark:border-[#223229] pb-1.5 text-xs text-[#5D6E64] dark:text-[#98AEA1] last:border-b-0 last:pb-0"
            >
              {entry}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <PWAInstallButton variant="card" />
        <button
          type="button"
          onClick={onResetDemoData}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-4 text-xs font-semibold hover:border-[#0B5D34]"
        >
          <RotateCcw className="h-4 w-4" />
          Reset local data
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-white dark:bg-[#15221B] px-4 text-xs font-bold text-[#C62828] dark:text-rose-400"
        >
          <LogOut className="h-4 w-4" />
          Log out
        </button>
      </div>
    </div>
  );
};
