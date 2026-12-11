import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  MessageSquare,
  Send,
  UserRound,
} from 'lucide-react';
import { buildSummaryLines } from '../data/initialData';
import { CareSyncState, Patient, Referral } from '../types/caresync';

interface ReferPatientViewProps {
  state: CareSyncState;
  patient: Patient;
  onCreateReferral: (payload: {
    to: string;
    reason: string;
    urgency: 'Emergency' | 'Urgent' | 'Routine';
    treatmentGiven: string;
  }) => void;
  onToast: (msg: string) => void;
}

export const ReferPatientView: React.FC<ReferPatientViewProps> = ({
  state,
  patient,
  onCreateReferral,
  onToast,
}) => {
  const facilityOptions = state.facilities.filter((f) => f.name !== state.activeFacility);
  const [to, setTo] = useState(
    facilityOptions.find((f) => f.type === 'Hospital')?.name ||
      facilityOptions[0]?.name ||
      'Bauchi General Hospital'
  );
  const [reason, setReason] = useState('');
  const [urgency, setUrgency] = useState<'Emergency' | 'Urgent' | 'Routine'>('Urgent');
  const [treatmentGiven, setTreatmentGiven] = useState('');

  const summaryLines = buildSummaryLines(patient, state.encounters);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      onToast('Enter the reason for referral');
      return;
    }
    onCreateReferral({
      to,
      reason: reason.trim(),
      urgency,
      treatmentGiven: treatmentGiven.trim() || 'None recorded',
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-3xl">
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            Receiving facility (registered on MaKSET)
          </label>
          <select
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm"
          >
            {facilityOptions.map((f) => (
              <option key={f.name} value={f.name}>
                {f.name} ({f.type}, {f.lga})
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            MaKSET-registered receiving facilities receive incoming referrals directly and can submit back-referral feedback to close the loop.
          </p>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            Reason for referral
          </label>
          <textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Severe malaria with persistent vomiting"
            className="w-full rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] p-3 text-sm"
          />
        </div>

        <div>
          <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            Urgency
          </div>
          <div className="flex gap-2">
            {(['Emergency', 'Urgent', 'Routine'] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setUrgency(u)}
                className={`min-h-[42px] flex-1 rounded-xl border text-xs font-semibold ${
                  urgency === u
                    ? u === 'Emergency'
                      ? 'border-[#C62828] bg-[#C62828] text-white'
                      : 'border-[#0B5D34] bg-[#0B5D34] text-white'
                    : 'border-[#D9E3DD] dark:border-[#26382E]'
                }`}
              >
                {u}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            Treatment already given
          </label>
          <input
            type="text"
            value={treatmentGiven}
            onChange={(e) => setTreatmentGiven(e.target.value)}
            placeholder="e.g. Artesunate IM, first dose"
            className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3.5 text-sm"
          />
        </div>
      </div>

      <div className="rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 space-y-1">
        <div className="font-display text-xs font-bold uppercase tracking-wide text-[#0B5D34] dark:text-[#39C27A]">
          Clinical summary sent automatically with referral
        </div>
        {summaryLines.map((line, i) => (
          <div key={i} className="text-xs text-[#394A40] dark:text-[#C8DAD0]">
            {line}
          </div>
        ))}
      </div>

      <button
        type="submit"
        className="inline-flex w-full sm:w-auto min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-6 py-3 text-sm font-bold text-white hover:bg-[#094D2B]"
      >
        <Send className="h-4 w-4" />
        Send referral to MaKSET facility
      </button>
    </form>
  );
};

interface ReferralNoteViewProps {
  referral: Referral;
  patientDisplayId?: string;
  isRegisteredFacility: boolean;
  isReceivingFacility: boolean;
  hasLocalPatientRecord: boolean;
  onPromptAutoAccept: (referralId: string) => void;
  onAcceptIncoming: (referralId: string) => void;
  onRecordOutcome: (referralId: string) => void;
  onOpenPatient?: (patientId: string) => void;
  onViewAllReferrals: () => void;
  onToast: (msg: string) => void;
}

export const ReferralNoteView: React.FC<ReferralNoteViewProps> = ({
  referral,
  patientDisplayId,
  isRegisteredFacility,
  isReceivingFacility,
  hasLocalPatientRecord,
  onPromptAutoAccept,
  onAcceptIncoming,
  onRecordOutcome,
  onOpenPatient,
  onViewAllReferrals,
  onToast,
}) => {
  const isAcceptedOrDone = referral.status === 'Accepted' || referral.status === 'Completed';
  const isCompleted = referral.status === 'Completed';

  return (
    <div className="space-y-5 max-w-2xl">
      <div
        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border p-4 bg-white dark:bg-[#15221B] ${
          referral.status === 'Queued'
            ? 'border-amber-300 dark:border-amber-800'
            : isCompleted
              ? 'border-[#0B5D34] dark:border-[#39C27A] bg-[#F4FAF6] dark:bg-[#15291E]'
              : 'border-[#0B5D34] dark:border-[#39C27A]'
        }`}
      >
        <div className="flex items-center gap-3">
          {referral.status === 'Queued' ? (
            <Clock className="h-5 w-5 text-[#8A5A00] dark:text-amber-300 shrink-0" />
          ) : (
            <CheckCircle2 className="h-5 w-5 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
          )}
          <div>
            <div className="font-display text-sm font-bold">
              {referral.status === 'Queued'
                ? 'Queued. Sends automatically when online'
                : referral.status === 'Accepted'
                  ? `Accepted by ${referral.to} · Awaiting outcome`
                  : referral.status === 'Completed'
                    ? `Referral Completed`
                    : `Delivered to ${referral.to}`}
            </div>
            <div className="text-xs font-mono-tabular text-[#5D6E64] dark:text-[#98AEA1]">
              {referral.id} · {referral.time}
              {referral.acceptedAt ? ` · Accepted ${referral.acceptedAt}` : ''}
              {referral.completedAt ? ` · Closed ${referral.completedAt}` : ''}
            </div>
          </div>
        </div>
        {hasLocalPatientRecord && onOpenPatient && (
          <button
            type="button"
            onClick={() => onOpenPatient(referral.patientId)}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] px-3 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326] whitespace-nowrap shrink-0"
          >
            <UserRound className="h-3.5 w-3.5" />
            Open patient chart
          </button>
        )}
      </div>

      {isCompleted && referral.feedback && (
        <div className="rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 space-y-1">
          <div className="font-display text-xs font-bold uppercase tracking-wide text-[#0B5D34] dark:text-[#39C27A]">
            Final Outcome &amp; Feedback
          </div>
          <div className="text-sm font-semibold text-[#13221A] dark:text-[#EAF2ED]">
            {referral.feedback}
          </div>
        </div>
      )}

      {/* Receiving facility actions */}
      {isReceivingFacility && !isCompleted && (
        <div className="rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-[#394A40] dark:text-[#C8DAD0]">
            {!isAcceptedOrDone ? (
              <>
                Incoming referral from <strong>{referral.from}</strong>. Accept to confirm receipt, or record the final outcome to close.
              </>
            ) : (
              <>
                Referral accepted. Once care is concluded, record the outcome to send counter-referral feedback to <strong>{referral.from}</strong> and close this referral.
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {!isAcceptedOrDone && (
              <button
                type="button"
                onClick={() => onAcceptIncoming(referral.id)}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap"
              >
                <CheckCircle2 className="h-4 w-4" />
                Accept Referral
              </button>
            )}
            <button
              type="button"
              onClick={() => onRecordOutcome(referral.id)}
              className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold whitespace-nowrap ${
                isAcceptedOrDone
                  ? 'bg-[#0B5D34] text-white hover:bg-[#094D2B]'
                  : 'border border-[#0B5D34] dark:border-[#39C27A] text-[#0B5D34] dark:text-[#39C27A] bg-white/80 dark:bg-[#15221B]'
              }`}
            >
              <ClipboardCheck className="h-4 w-4" />
              Record Outcome &amp; Send Feedback
            </button>
          </div>
        </div>
      )}

      {/* Referring facility actions */}
      {!isReceivingFacility && !isCompleted && (
        <div className="rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-[#394A40] dark:text-[#C8DAD0]">
            {!isAcceptedOrDone && isRegisteredFacility ? (
              <>
                <strong>{referral.to}</strong> is registered on MaKSET. Prompt acceptance, or close once you confirm the patient&apos;s outcome.
              </>
            ) : (
              <>
                Referral accepted by <strong>{referral.to}</strong>. Record the confirmed outcome (or counter-referral feedback) to close this follow-up.
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {isRegisteredFacility && !isAcceptedOrDone && (
              <button
                type="button"
                onClick={() => onPromptAutoAccept(referral.id)}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap"
              >
                <BellRing className="h-4 w-4" />
                {referral.autoAcceptPrompted
                  ? 'Auto-accept queued (offline)'
                  : 'Prompt & Auto-Accept'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onRecordOutcome(referral.id)}
              className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold whitespace-nowrap ${
                isAcceptedOrDone || !isRegisteredFacility
                  ? 'bg-[#0B5D34] text-white hover:bg-[#094D2B]'
                  : 'border border-[#0B5D34] dark:border-[#39C27A] text-[#0B5D34] dark:text-[#39C27A] bg-white/80 dark:bg-[#15221B]'
              }`}
            >
              <ClipboardCheck className="h-4 w-4" />
              Record Outcome &amp; Close
            </button>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5">
        <pre className="whitespace-pre-wrap text-xs leading-relaxed font-sans text-[#13221A] dark:text-[#EAF2ED]">
          {[
            'MAKSET REFERRAL NOTE',
            `From: ${referral.from}`,
            `To: ${referral.to}`,
            `Patient: ${referral.patientName} (ID ${patientDisplayId || referral.patientId})`,
            `Reason: ${referral.reason}`,
            `Treatment given: ${referral.treatmentGiven}`,
            `Urgency: ${referral.urgency}`,
            `Status: ${referral.status}`,
            ...(referral.feedback ? [`Outcome / Feedback: ${referral.feedback}`] : []),
            '',
            ...referral.summaryLines,
          ].join('\n')}
        </pre>
      </div>

      <div className="space-y-2.5">
        <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          Backup share if the receiving facility has low connectivity:
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => onToast('WhatsApp share prepared with formatted referral note')}
            className="min-h-[44px] rounded-xl bg-[#1FA855] px-4 text-xs font-bold text-white hover:bg-[#198F47]"
          >
            Share via WhatsApp
          </button>
          <button
            type="button"
            onClick={() => onToast('SMS fallback prepared with concise referral note')}
            className="min-h-[44px] rounded-xl border border-[#0B5D34] text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]"
          >
            Share via SMS
          </button>
          <button
            type="button"
            onClick={onViewAllReferrals}
            className="min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] text-xs font-semibold"
          >
            View all referrals
          </button>
        </div>
      </div>
    </div>
  );
};

interface ReferralsListViewProps {
  state: CareSyncState;
  onPromptAutoAccept: (referralId: string) => void;
  onAcceptIncoming: (referralId: string) => void;
  onRecordOutcome: (referralId: string) => void;
  onOpenPatient?: (patientId: string) => void;
  onViewNote: (referralId: string) => void;
}

export const ReferralsListView: React.FC<ReferralsListViewProps> = ({
  state,
  onPromptAutoAccept,
  onAcceptIncoming,
  onRecordOutcome,
  onOpenPatient,
  onViewNote,
}) => {
  const activeFacId = state.facilityConfig.facilityId;

  const outgoing = useMemo(
    () =>
      state.referrals.filter((r) =>
        activeFacId && r.fromFacilityId
          ? r.fromFacilityId === activeFacId
          : r.from === state.activeFacility
      ),
    [activeFacId, state.activeFacility, state.referrals]
  );

  const incoming = useMemo(
    () =>
      state.referrals.filter((r) =>
        activeFacId && r.toFacilityId
          ? r.toFacilityId === activeFacId
          : r.to === state.activeFacility
      ),
    [activeFacId, state.activeFacility, state.referrals]
  );

  const activeOutgoingCount = outgoing.filter((r) => r.status !== 'Completed').length;
  const activeIncomingCount = incoming.filter((r) => r.status !== 'Completed').length;

  const [direction, setDirection] = useState<'outgoing' | 'incoming'>(() =>
    activeIncomingCount > 0 && activeOutgoingCount === 0 ? 'incoming' : 'outgoing'
  );
  const [statusFilter, setStatusFilter] = useState<'active' | 'completed' | 'all'>('active');

  const registeredNames = useMemo(
    () => new Set(state.facilities.map((f) => f.name)),
    [state.facilities]
  );
  const localPatientIds = useMemo(
    () => new Set(state.patients.map((p) => p.id)),
    [state.patients]
  );

  const listForDirection = direction === 'outgoing' ? outgoing : incoming;
  const activeInTab = listForDirection.filter((r) => r.status !== 'Completed').length;
  const completedInTab = listForDirection.filter((r) => r.status === 'Completed').length;

  const visibleList = listForDirection.filter((r) => {
    if (statusFilter === 'active') return r.status !== 'Completed';
    if (statusFilter === 'completed') return r.status === 'Completed';
    return true;
  });

  return (
    <div className="space-y-4 max-w-4xl">
      {/* Direction Tabs: Outgoing vs Incoming */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-1">
          <button
            type="button"
            onClick={() => setDirection('outgoing')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition ${
              direction === 'outgoing'
                ? 'bg-[#0B5D34] text-white'
                : 'text-[#5D6E64] dark:text-[#98AEA1] hover:text-[#13221A]'
            }`}
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
            Outgoing ({outgoing.length})
            {activeOutgoingCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono-tabular ${
                  direction === 'outgoing'
                    ? 'bg-white/20 text-white'
                    : 'bg-[#FFF3D6] dark:bg-[#382A0E] text-[#8A5A00] dark:text-amber-300'
                }`}
              >
                {activeOutgoingCount} open
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setDirection('incoming')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition ${
              direction === 'incoming'
                ? 'bg-[#0B5D34] text-white'
                : 'text-[#5D6E64] dark:text-[#98AEA1] hover:text-[#13221A]'
            }`}
          >
            <ArrowDownLeft className="h-3.5 w-3.5" />
            Incoming ({incoming.length})
            {activeIncomingCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono-tabular ${
                  direction === 'incoming'
                    ? 'bg-white/20 text-white'
                    : 'bg-[#FDE4E4] dark:bg-[#381B1B] text-[#C62828] dark:text-rose-200'
                }`}
              >
                {activeIncomingCount} open
              </span>
            )}
          </button>
        </div>

        {/* Status Filter */}
        <div className="inline-flex gap-1.5">
          {(
            [
              { id: 'active', label: `Active (${activeInTab})` },
              { id: 'completed', label: `Completed (${completedInTab})` },
              { id: 'all', label: `All (${listForDirection.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[34px] rounded-lg border px-3 text-xs font-semibold transition ${
                statusFilter === tab.id
                  ? 'border-[#0B5D34] bg-[#E6F3EC] dark:bg-[#1B3326] text-[#0B5D34] dark:text-[#39C27A]'
                  : 'border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] text-[#5D6E64] dark:text-[#98AEA1]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {visibleList.length === 0 ? (
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 text-center space-y-2">
          <div className="text-sm font-semibold text-[#13221A] dark:text-[#EAF2ED]">
            {statusFilter === 'active'
              ? direction === 'outgoing'
                ? `No active outgoing referrals from ${state.activeFacility}.`
                : `No active incoming referrals waiting at ${state.activeFacility}.`
              : statusFilter === 'completed'
                ? `No completed ${direction} referrals yet.`
                : `No ${direction} referrals recorded for ${state.activeFacility}.`}
          </div>
          {statusFilter === 'active' && completedInTab > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter('completed')}
              className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
            >
              View {completedInTab} completed referral{completedInTab === 1 ? '' : 's'}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleList.map((r) => {
            const isOutgoing = direction === 'outgoing';
            const isRegistered = registeredNames.has(r.to);
            const isCompleted = r.status === 'Completed';
            const canPromptAccept =
              isOutgoing && isRegistered && (r.status === 'Delivered' || r.status === 'Queued');
            const canAcceptIncoming =
              !isOutgoing && (r.status === 'Delivered' || r.status === 'Queued');
            const hasPatientOnDevice = localPatientIds.has(r.patientId);

            return (
              <div
                key={r.id}
                className={`rounded-2xl border p-4 space-y-2.5 ${
                  isCompleted
                    ? 'border-[#C6DED0] dark:border-[#243B2E] bg-[#FAFDFB] dark:bg-[#132018]'
                    : 'border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                        {r.patientName}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                          r.urgency === 'Emergency'
                            ? 'bg-[#FDE4E4] dark:bg-[#381B1B] text-[#C62828] dark:text-rose-200'
                            : r.urgency === 'Urgent'
                              ? 'bg-[#FFF3D6] dark:bg-[#382A0E] text-[#8A5A00] dark:text-amber-300'
                              : 'bg-[#EEF3F0] dark:bg-[#1E2E25] text-[#5D6E64] dark:text-[#98AEA1]'
                        }`}
                      >
                        {r.urgency}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                      {isOutgoing ? `To ${r.to}` : `From ${r.from}`} ·{' '}
                      <span className="font-mono-tabular">{r.time}</span>
                    </div>
                  </div>

                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap shrink-0 ${
                      r.status === 'Completed'
                        ? 'bg-[#E6F3EC] dark:bg-[#1B3326] text-[#0B5D34] dark:text-[#39C27A]'
                        : r.status === 'Accepted'
                          ? 'bg-[#FFF3D6] dark:bg-[#382A0E] text-[#8A5A00] dark:text-amber-300'
                          : 'bg-[#FDE4E4] dark:bg-[#381B1B] text-[#C62828] dark:text-rose-200'
                    }`}
                  >
                    {r.status}
                  </span>
                </div>

                <div className="text-sm text-[#13221A] dark:text-[#EAF2ED]">{r.reason}</div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#EEF3F0] dark:border-[#223229]">
                  {isCompleted ? (
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>
                        Outcome: {r.feedback || 'Closed'}
                        {r.completedAt ? ` · ${r.completedAt}` : ''}
                      </span>
                    </div>
                  ) : r.status === 'Accepted' ? (
                    <div className="text-xs font-medium text-[#7A5100] dark:text-amber-300">
                      {isOutgoing
                        ? `Accepted by ${r.to}${r.acceptedAt ? ` (${r.acceptedAt})` : ''} · Record outcome when confirmed to close`
                        : `Accepted${r.acceptedAt ? ` (${r.acceptedAt})` : ''} · Record outcome & send feedback to close`}
                    </div>
                  ) : (
                    <div className="text-xs text-[#6B7C72] dark:text-[#84998D]">
                      {isOutgoing
                        ? r.autoAcceptPrompted
                          ? 'Auto-accept queued until online'
                          : `Awaiting acceptance from ${r.to}`
                        : `Waiting for ${state.activeFacility} to accept`}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {canAcceptIncoming && (
                      <button
                        type="button"
                        onClick={() => onAcceptIncoming(r.id)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0B5D34] px-3 text-xs font-bold text-white hover:bg-[#094D2B]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Accept referral
                      </button>
                    )}
                    {canPromptAccept && (
                      <button
                        type="button"
                        onClick={() => onPromptAutoAccept(r.id)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0B5D34] px-3 text-xs font-bold text-white hover:bg-[#094D2B]"
                      >
                        <BellRing className="h-3.5 w-3.5" />
                        Prompt Auto-Accept
                      </button>
                    )}
                    {!isCompleted && (
                      <button
                        type="button"
                        onClick={() => onRecordOutcome(r.id)}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold ${
                          r.status === 'Accepted'
                            ? 'bg-[#0B5D34] text-white hover:bg-[#094D2B]'
                            : 'border border-[#0B5D34] dark:border-[#39C27A] text-[#0B5D34] dark:text-[#39C27A]'
                        }`}
                      >
                        <ClipboardCheck className="h-3.5 w-3.5" />
                        {isOutgoing ? 'Record outcome & close' : 'Record outcome & feedback'}
                      </button>
                    )}
                    {hasPatientOnDevice && onOpenPatient && (
                      <button
                        type="button"
                        onClick={() => onOpenPatient(r.patientId)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
                      >
                        <UserRound className="h-3.5 w-3.5" />
                        Chart
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onViewNote(r.id)}
                      className="min-h-[38px] rounded-lg border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
                    >
                      Open note
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface ReferralOutcomeViewProps {
  referral: Referral;
  mode: 'receiving' | 'referring';
  onSubmitFeedback: (outcome: string, note: string) => void;
}

export const ReferralOutcomeView: React.FC<ReferralOutcomeViewProps> = ({
  referral,
  mode,
  onSubmitFeedback,
}) => {
  const outcomes =
    mode === 'receiving'
      ? [
          'Treated and discharged',
          'Admitted for inpatient care',
          'Referred further to tertiary hospital',
          'Patient did not arrive',
          'Deceased',
        ]
      : [
          'Confirmed treated and discharged',
          'Patient returned for PHC follow-up',
          'Admitted / ongoing care at receiving facility',
          'Patient did not go / declined referral',
          'Referral cancelled',
        ];

  const [outcome, setOutcome] = useState(outcomes[0]);
  const [note, setNote] = useState('');

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
        <div className="space-y-1">
          <div className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
            {referral.patientName}
          </div>
          <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            {mode === 'receiving'
              ? `Referred from ${referral.from} to ${referral.to}`
              : `Sent from ${referral.from} to ${referral.to}`}{' '}
            · {referral.reason}
          </div>
          <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            {mode === 'receiving'
              ? `Recording the outcome will mark this referral as Completed and notify ${referral.from}.`
              : `Confirming the follow-up outcome will mark this referral as Completed and clear it from active follow-up alerts.`}
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            {mode === 'receiving'
              ? 'Outcome at receiving facility'
              : 'Follow-up closure outcome'}
          </div>
          <div className="flex flex-wrap gap-2">
            {outcomes.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => setOutcome(o)}
                className={`min-h-[40px] rounded-xl border px-3.5 text-xs font-semibold transition ${
                  outcome === o
                    ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                    : 'border-[#D9E3DD] dark:border-[#26382E] hover:border-[#0B5D34]'
                }`}
              >
                {o}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            {mode === 'receiving'
              ? 'Clinical feedback & follow-up instructions for referring PHC (optional)'
              : 'Follow-up / closure note (optional)'}
          </label>
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              mode === 'receiving'
                ? 'e.g. Discharged on oral artemether-lumefantrine; review at PHC in 3 days'
                : 'e.g. Confirmed via discharge slip / phone call with receiving hospital'
            }
            className="w-full rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] p-3 text-sm outline-none focus:border-[#0B5D34]"
          />
        </div>

        <button
          type="button"
          onClick={() => onSubmitFeedback(outcome, note.trim())}
          className="inline-flex w-full sm:w-auto min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-6 text-sm font-bold text-white hover:bg-[#094D2B]"
        >
          {mode === 'receiving' ? (
            <>
              <MessageSquare className="h-4 w-4" />
              Send feedback &amp; complete referral
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4" />
              Close &amp; complete referral
            </>
          )}
        </button>
      </div>
    </div>
  );
};

