import React from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Baby,
  CheckCircle2,
  ClipboardList,
  FlaskConical,
  HeartHandshake,
  Pill,
  Search,
  ShieldAlert,
  Stethoscope,
  Syringe,
  UserPlus,
  Users,
} from 'lucide-react';
import { CareSyncState, ScreenRoute } from '../types/caresync';
import { getTaskCenterAccess } from '../utils/taskAccess';

interface HomeViewProps {
  state: CareSyncState;
  onNavigate: (route: ScreenRoute, reset?: boolean) => void;
  onSelectService: (service: string) => void;
  onLogout: () => void;
  onToast: (msg: string) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  state,
  onNavigate,
  onSelectService,
  onLogout,
  onToast,
}) => {
  const perms = state.activePermissions;
  const taskAccess = getTaskCenterAccess(state);

  // System / Facility Admin Dashboard Home
  if (state.position === 'creator') {
    const activeStaff = state.staffList.filter((s) => s.status === 'Active').length;
    const inactiveStaff = state.staffList.length - activeStaff;

    return (
      <div className="space-y-6">
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6">
          <h2 className="font-display text-2xl font-bold text-[#13221A] dark:text-[#EAF2ED]">
            Good morning, {state.staffName}
          </h2>
          <p className="mt-1 text-sm text-[#5D6E64] dark:text-[#98AEA1]">
            Facility configuration &amp; overall governance across registered MaKSET facilities
          </p>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
              <div className="font-display text-3xl font-extrabold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
                {state.facilities.some((f) => f.id === state.facilityConfig.facilityId)
                  ? state.facilities.length
                  : state.facilities.length + (state.facilityConfig.configured ? 1 : 0)}
              </div>
              <div className="mt-1 text-xs font-medium text-[#5D6E64] dark:text-[#98AEA1]">
                Registered facilities
              </div>
            </div>
            <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
              <div className="font-display text-3xl font-extrabold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
                {activeStaff}
              </div>
              <div className="mt-1 text-xs font-medium text-[#5D6E64] dark:text-[#98AEA1]">
                Active staff accounts
              </div>
            </div>
            <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
              <div className="font-display text-3xl font-extrabold text-[#C62828] dark:text-rose-400 tabular-nums">
                {inactiveStaff}
              </div>
              <div className="mt-1 text-xs font-medium text-[#5D6E64] dark:text-[#98AEA1]">
                Suspended / Blocked
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onNavigate('adm')}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#0B5D34] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
            >
              <ShieldAlert className="h-4 w-4" />
              Facility Setup, In-Charges &amp; Staff
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-5 py-2.5 text-sm font-semibold text-[#13221A] dark:text-[#EAF2ED] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23] whitespace-nowrap shrink-0"
            >
              Log out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Dedicated Lab / Pharmacy / Staff-Only view if staff does NOT have patient/clinical access
  if (!perms.patients && !perms.clinicalEncounters) {
    if (perms.manageStaff && !perms.laboratory && !perms.pharmacy) {
      return (
        <div className="space-y-5 max-w-2xl">
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6">
            <h2 className="font-display text-2xl font-bold">Good morning, {state.staffName}</h2>
            <p className="mt-1 text-sm text-[#5D6E64] dark:text-[#98AEA1]">
              {state.activeFacility} · Staff Administration Access
            </p>
            <div className="mt-5 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-[#FFF3D6] dark:bg-[#2F250D] p-4 text-sm text-[#7A5100] dark:text-amber-200">
              Your Officer in Charge configured your account for Staff &amp; Access administration.
            </div>
            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onNavigate('stf')}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#0B5D34] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#094D2B]"
              >
                <Users className="h-4 w-4" />
                Staff &amp; Access
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-5 py-2.5 text-sm font-semibold"
              >
                Log out
              </button>
            </div>
          </div>
        </div>
      );
    }

    const showLab = taskAccess.canFulfillLab;
    const showPharm = taskAccess.canFulfillPharm;
    const queueCount =
      (showLab ? state.labQueue.length : 0) + (showPharm ? state.pharmQueue.length : 0);

    return (
      <div className="space-y-5 max-w-2xl">
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6">
          <h2 className="font-display text-2xl font-bold">Good morning, {state.staffName}</h2>
          <p className="mt-1 text-sm text-[#5D6E64] dark:text-[#98AEA1]">
            {showLab && showPharm
              ? 'Laboratory & Pharmacy'
              : showLab
                ? 'Laboratory Unit'
                : 'Pharmacy Dispensary'}{' '}
            · {state.activeFacility}
          </p>

          <button
            type="button"
            onClick={() => onNavigate('tasks', true)}
            className="mt-6 flex w-full min-h-[84px] items-center justify-between rounded-2xl bg-[#0B5D34] p-5 text-left text-white hover:bg-[#094D2B] transition"
          >
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/15">
                {showLab ? (
                  <FlaskConical className="h-6 w-6" />
                ) : (
                  <Pill className="h-6 w-6" />
                )}
              </div>
              <div>
                <div className="font-display text-lg font-bold">
                  {showLab && showPharm
                    ? 'Lab & Pharmacy Work Queue'
                    : showLab
                      ? 'Lab Investigations Queue'
                      : 'Prescriptions to Dispense'}
                </div>
                <div className="text-xs text-emerald-100/85">
                  {queueCount > 0
                    ? `${queueCount} patient ${queueCount === 1 ? 'order' : 'orders'} waiting`
                    : 'All orders completed'}
                </div>
              </div>
            </div>
            <div className="font-display text-3xl font-extrabold tabular-nums">
              {queueCount}
            </div>
          </button>

          {queueCount > 0 ? (
            <button
              type="button"
              onClick={() => onNavigate('tasks', true)}
              className="mt-4 flex w-full min-h-[46px] items-center gap-2.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] px-4 py-3 text-sm font-semibold text-[#C62828] dark:text-rose-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{queueCount} waiting. Tap to open work inbox.</span>
            </button>
          ) : (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] px-4 py-3 text-sm text-[#5D6E64] dark:text-[#98AEA1]">
              <CheckCircle2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
              <span>No tasks waiting in your queue.</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Clinical & Full Access Home (permission-gated)
  const activeFacId = state.facilityConfig.facilityId;
  const facilityPatientsCount = state.patients.filter((p) =>
    activeFacId && p.facilityId ? p.facilityId === activeFacId : true
  ).length;
  const outgoingRefs = state.referrals.filter((r) =>
    activeFacId && r.fromFacilityId
      ? r.fromFacilityId === activeFacId
      : r.from === state.activeFacility
  );
  const incomingRefs = state.referrals.filter((r) =>
    activeFacId && r.toFacilityId
      ? r.toFacilityId === activeFacId
      : r.to === state.activeFacility
  );
  const unacceptedOutgoing = outgoingRefs.filter(
    (r) => r.status === 'Queued' || r.status === 'Delivered'
  ).length;
  const unacceptedIncoming = incomingRefs.filter(
    (r) => r.status === 'Queued' || r.status === 'Delivered'
  ).length;
  const awaitingOutcomeRefs =
    outgoingRefs.filter((r) => r.status === 'Accepted').length +
    incomingRefs.filter((r) => r.status === 'Accepted').length;
  const urgentAcceptanceCount = unacceptedOutgoing + unacceptedIncoming;
  const activeReferralsCount = urgentAcceptanceCount + awaitingOutcomeRefs;

  const openLabWaits = state.encounters.filter(
    (e) =>
      e.status === 'open' &&
      (!e.facilityId || !activeFacId || e.facilityId === activeFacId)
  ).length;

  const services = [
    { name: 'OPD', icon: Stethoscope, desc: 'Outpatient consultation', allowed: perms.clinicalEncounters },
    { name: 'ANC', icon: HeartHandshake, desc: 'Antenatal clinic', allowed: perms.clinicalEncounters },
    { name: 'Child Health', icon: Baby, desc: 'Growth & nutrition', allowed: perms.clinicalEncounters },
    { name: 'Immunization', icon: Syringe, desc: 'NPHCDA schedule', allowed: perms.clinicalEncounters },
    {
      name: 'Laboratory',
      icon: FlaskConical,
      desc: `${state.labQueue.length} in queue`,
      allowed: taskAccess.canViewLabQueue,
    },
    {
      name: 'Referrals',
      icon: ArrowUpRight,
      desc: activeReferralsCount > 0 ? `${activeReferralsCount} active` : 'All closed',
      allowed: perms.referrals,
    },
  ].filter((s) => s.allowed);

  return (
    <div className="space-y-4">
      <div className="px-0.5">
        <h2 className="font-display text-lg sm:text-xl font-bold leading-snug text-[#13221A] dark:text-[#EAF2ED]">
          Good morning, {state.staffName}
        </h2>
        <p className="text-xs sm:text-sm text-[#5D6E64] dark:text-[#98AEA1]">
          {state.activeFacility} · {state.facilityConfig.lga} LGA, {state.facilityConfig.stateName}
        </p>
      </div>

      {perms.patients && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onNavigate('search')}
            className="flex min-h-[92px] items-center gap-4 rounded-2xl bg-[#0B5D34] p-5 text-left text-white shadow-xs hover:bg-[#094D2B] active:scale-[0.99] transition"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15">
              <Search className="h-6 w-6" />
            </div>
            <div>
              <div className="font-display text-lg font-bold">Find Patient</div>
              <div className="text-xs text-emerald-100/85">
                Search on device by name, ID, NIN or QR
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('register')}
            className="flex min-h-[92px] items-center gap-4 rounded-2xl border border-[#0B5D34] bg-white dark:bg-[#15221B] dark:border-[#39C27A] p-5 text-left text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326] active:scale-[0.99] transition"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#E6F3EC] dark:bg-[#1B3326]">
              <UserPlus className="h-6 w-6" />
            </div>
            <div>
              <div className="font-display text-lg font-bold">Register Patient</div>
              <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Capture identity once with local duplicate check
              </div>
            </div>
          </button>
        </div>
      )}

      {services.length > 0 && (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-display text-sm font-bold uppercase tracking-wide text-[#5D6E64] dark:text-[#98AEA1]">
              Services
            </h3>
            <span className="text-xs text-[#5D6E64] dark:text-[#98AEA1] tabular-nums">
              {activeFacId
                ? `${facilityPatientsCount} patients at facility`
                : `${state.patients.length} patients on device`}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {services.map((svc) => {
              const Icon = svc.icon;
              return (
                <button
                  key={svc.name}
                  type="button"
                  onClick={() => {
                    if (svc.name === 'Laboratory') {
                      onNavigate('tasks', true);
                    } else if (svc.name === 'Referrals') {
                      onNavigate('refs');
                    } else {
                      onToast('Select a patient to start ' + svc.name);
                      onSelectService(svc.name);
                    }
                  }}
                  className="flex min-h-[104px] flex-col items-center justify-center rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 text-center hover:border-[#0B5D34] dark:hover:border-[#39C27A] transition"
                >
                  <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-[#E6F3EC] dark:bg-[#1B3326] text-[#0B5D34] dark:text-[#39C27A]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="text-sm font-bold text-[#13221A] dark:text-[#EAF2ED]">
                    {svc.name}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#6B7C72] dark:text-[#84998D]">
                    {svc.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {perms.referrals && urgentAcceptanceCount > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('refs')}
            className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] px-4 py-3 text-left text-sm font-semibold text-[#C62828] dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-950/70 transition"
          >
            <span className="flex items-center gap-3">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span>
                {unacceptedIncoming > 0 && unacceptedOutgoing > 0
                  ? `${unacceptedIncoming} incoming & ${unacceptedOutgoing} outgoing referrals awaiting acceptance`
                  : unacceptedIncoming > 0
                    ? `${unacceptedIncoming} incoming ${unacceptedIncoming === 1 ? 'referral waiting' : 'referrals waiting'} to be accepted`
                    : `${unacceptedOutgoing} ${unacceptedOutgoing === 1 ? 'referral awaiting' : 'referrals awaiting'} facility acceptance`}
              </span>
            </span>
            <span className="text-xs font-bold underline whitespace-nowrap shrink-0">View</span>
          </button>
        )}

        {perms.referrals && urgentAcceptanceCount === 0 && awaitingOutcomeRefs > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('refs')}
            className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-[#FFF8E6] dark:bg-[#2B2210] px-4 py-3 text-left text-sm font-semibold text-[#7A5100] dark:text-amber-200 hover:bg-[#FFF0CC] dark:hover:bg-[#352A14] transition"
          >
            <span className="flex items-center gap-3">
              <ArrowUpRight className="h-5 w-5 shrink-0" />
              <span>
                {awaitingOutcomeRefs} accepted{' '}
                {awaitingOutcomeRefs === 1 ? 'referral' : 'referrals'} awaiting final outcome
              </span>
            </span>
            <span className="text-xs font-bold underline whitespace-nowrap shrink-0">
              Record outcome
            </span>
          </button>
        )}

        {perms.referrals && activeReferralsCount === 0 && (
          <button
            type="button"
            onClick={() => onNavigate('refs')}
            className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-[#C6DED0] dark:border-[#244030] bg-[#F4FAF6] dark:bg-[#14241B] px-4 py-3 text-left text-sm font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1A3024] transition"
          >
            <span className="flex items-center gap-3">
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <span>All referrals closed &amp; up to date</span>
            </span>
            <span className="text-xs font-bold whitespace-nowrap shrink-0">History</span>
          </button>
        )}

        {taskAccess.canViewLabQueue &&
          !taskAccess.canFulfillLab &&
          !taskAccess.canFulfillPharm && (
            <button
              type="button"
              onClick={() => onNavigate('tasks', true)}
              className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] px-4 py-3 text-left text-sm font-semibold text-[#13221A] dark:text-[#EAF2ED] hover:border-[#0B5D34] transition"
            >
              <span className="flex items-center gap-3">
                <FlaskConical className="h-5 w-5 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
                <span>
                  {state.labQueue.length} lab{' '}
                  {state.labQueue.length === 1 ? 'investigation' : 'investigations'} in queue ·{' '}
                  {openLabWaits} open consultations
                </span>
              </span>
              <span className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A] whitespace-nowrap shrink-0">
                View Queue
              </span>
            </button>
          )}

        {(taskAccess.canFulfillLab || taskAccess.canFulfillPharm) && (
          <button
            type="button"
            onClick={() => onNavigate('tasks', true)}
            className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] px-4 py-3 text-left text-sm font-semibold text-[#13221A] dark:text-[#EAF2ED] hover:border-[#0B5D34] transition"
          >
            <span className="flex items-center gap-3">
              <ClipboardList className="h-5 w-5 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
              <span>
                {taskAccess.canFulfillLab
                  ? `${state.labQueue.length} lab ${state.labQueue.length === 1 ? 'investigation' : 'investigations'} waiting`
                  : `${state.pharmQueue.length} pharmacy ${state.pharmQueue.length === 1 ? 'order' : 'orders'} waiting`}
              </span>
            </span>
            <span className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A] whitespace-nowrap shrink-0">
              Open
            </span>
          </button>
        )}
      </div>
    </div>
  );
};
