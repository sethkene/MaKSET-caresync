import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Building2,
  CheckCircle2,
  Download,
  FileBarChart2,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  CareSyncState,
  Facility,
  Patient,
  ScreenRoute,
  SurveillanceNotification,
} from '../types/caresync';
import { getFacilityMetrics, getFacilityTypeDisplay } from '../utils/adminSelectors';
import { getDisplayPatientId } from '../utils/patientIdentity';

function resolveAssignedFacility(state: CareSyncState): Facility {
  const matched = state.facilities.find(
    (f) =>
      (state.facilityConfig.facilityId && f.id === state.facilityConfig.facilityId) ||
      f.name === (state.facilityConfig.name || state.activeFacility)
  );
  if (matched) return matched;

  return {
    id: state.facilityConfig.facilityId || 'unassigned-facility',
    code: state.facilityConfig.code || 'PENDING',
    name: state.facilityConfig.name || state.activeFacility || 'Assigned Facility',
    type: state.facilityConfig.type || 'PHC',
    stateId: state.facilityConfig.stateId || '',
    stateName: state.facilityConfig.stateName || '',
    lgaId: state.facilityConfig.lgaId || '',
    lga: state.facilityConfig.lga || '',
    ward: state.facilityConfig.ward || '',
    address: state.facilityConfig.address || '',
    status: 'Active',
    isSample: false,
  };
}

interface ReportsViewProps {
  state: CareSyncState;
  onNavigate: (route: ScreenRoute) => void;
  onToast: (msg: string) => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  state,
  onNavigate,
  onToast,
}) => {
  const assignedFacility = useMemo(() => resolveAssignedFacility(state), [state]);
  const metrics = useMemo(
    () => getFacilityMetrics(state, assignedFacility),
    [assignedFacility, state]
  );

  const opdTotal = metrics.opdVisits;
  const ancTotal = metrics.ancVisits;
  const immTotal = metrics.immunizations;
  const referralsTotal =
    assignedFacility.type === 'Hospital'
      ? metrics.referralsOut + metrics.referralsIn
      : metrics.referralsOut;

  const exportSummary = () => {
    const csv = [
      'Indicator,Facility,Value',
      `OPD Attendances,"${assignedFacility.name}",${opdTotal}`,
      `ANC Visits,"${assignedFacility.name}",${ancTotal}`,
      `Immunizations,"${assignedFacility.name}",${immTotal}`,
      `Referrals,"${assignedFacility.name}",${referralsTotal}`,
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = assignedFacility.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    a.href = url;
    a.download = `${slug || 'facility'}-monthly-summary.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('Monthly NHMIS facility summary CSV downloaded');
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Monthly Automated Summary · {assignedFacility.name}
            </h2>
            <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Derived automatically from recorded consultations, immunizations, and referrals at
              your facility
            </p>
          </div>
          <FileBarChart2 className="h-5 w-5 text-[#0B5D34] dark:text-[#39C27A]" />
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
            <div className="font-display text-3xl font-extrabold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
              {opdTotal.toLocaleString()}
            </div>
            <div className="mt-1 text-xs font-medium text-[#5D6E64] dark:text-[#98AEA1]">
              OPD attendances
            </div>
          </div>
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
            <div className="font-display text-3xl font-extrabold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
              {ancTotal.toLocaleString()}
            </div>
            <div className="mt-1 text-xs font-medium text-[#5D6E64] dark:text-[#98AEA1]">
              ANC visits
            </div>
          </div>
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
            <div className="font-display text-3xl font-extrabold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
              {immTotal.toLocaleString()}
            </div>
            <div className="mt-1 text-xs font-medium text-[#5D6E64] dark:text-[#98AEA1]">
              Immunizations
            </div>
          </div>
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
            <div className="font-display text-3xl font-extrabold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
              {referralsTotal.toLocaleString()}
            </div>
            <div className="mt-1 text-xs font-medium text-[#5D6E64] dark:text-[#98AEA1]">
              Referrals
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2.5 rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 text-xs font-medium text-[#0B5D34] dark:text-[#39C27A]">
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        <span>
          No manual tally re-entry required. Figures update automatically from clinical encounters
          at {assignedFacility.name}.
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <button
          type="button"
          onClick={exportSummary}
          className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-sm font-bold text-white hover:bg-[#094D2B]"
        >
          <Download className="h-4 w-4" />
          Export monthly summary
        </button>
        <button
          type="button"
          onClick={() => onNavigate('dash')}
          className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] px-4 text-sm font-semibold text-[#0B5D34] dark:text-[#39C27A]"
        >
          <BarChart3 className="h-4 w-4" />
          Open facility dashboard
        </button>
        <button
          type="button"
          onClick={() => onNavigate('surv')}
          className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] px-4 text-sm font-semibold text-[#0B5D34] dark:text-[#39C27A]"
        >
          <Activity className="h-4 w-4" />
          Facility surveillance
        </button>
      </div>
    </div>
  );
};

interface DashboardsViewProps {
  state: CareSyncState;
  onNavigateSurveillance: () => void;
}

export const DashboardsView: React.FC<DashboardsViewProps> = ({
  state,
  onNavigateSurveillance,
}) => {
  const assignedFacility = useMemo(() => resolveAssignedFacility(state), [state]);
  const metrics = useMemo(
    () => getFacilityMetrics(state, assignedFacility),
    [assignedFacility, state]
  );
  const isChinadeSeed = assignedFacility.id === 'fac-bau-kat-001';
  const isHospital = assignedFacility.type === 'Hospital';

  const facilityEncounters = useMemo(
    () =>
      state.encounters.filter((e) =>
        e.facilityId ? e.facilityId === assignedFacility.id : isChinadeSeed
      ),
    [assignedFacility.id, isChinadeSeed, state.encounters]
  );

  const facilityReferralsIn = useMemo(
    () =>
      state.referrals.filter((r) =>
        r.toFacilityId
          ? r.toFacilityId === assignedFacility.id
          : r.to === assignedFacility.name
      ),
    [assignedFacility.id, assignedFacility.name, state.referrals]
  );

  const facilityAlertsCount = useMemo(
    () =>
      state.surveillanceNotifications.filter(
        (n) => n.facilityId === assignedFacility.id && n.investigationStatus !== 'Closed'
      ).length,
    [assignedFacility.id, state.surveillanceNotifications]
  );

  const diagnosisBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    facilityEncounters.forEach((e) => {
      const diag = e.diagnosis.trim();
      if (!diag) return;
      counts.set(diag, (counts.get(diag) || 0) + 1);
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [facilityEncounters]);

  const hospitalReferralSources = useMemo(() => {
    const bySource = new Map<string, { received: number; feedback: number }>();
    facilityReferralsIn.forEach((r) => {
      const key = r.from || 'Referring facility';
      const cur = bySource.get(key) || { received: 0, feedback: 0 };
      cur.received += 1;
      if (r.feedback.trim()) cur.feedback += 1;
      bySource.set(key, cur);
    });
    return Array.from(bySource.entries());
  }, [facilityReferralsIn]);

  const primaryKpis: [string, string][] = isHospital
    ? [
        ['OPD visits', metrics.opdVisits.toLocaleString()],
        ['Patients registered', metrics.patientsRegistered.toLocaleString()],
        ['Referrals received', metrics.referralsIn.toLocaleString()],
        [
          'Feedback sent',
          facilityReferralsIn.filter((r) => r.feedback.trim().length > 0).length.toLocaleString(),
        ],
      ]
    : [
        ['OPD visits', metrics.opdVisits.toLocaleString()],
        ['ANC visits', metrics.ancVisits.toLocaleString()],
        ['Immunizations', metrics.immunizations.toLocaleString()],
        ['Referrals out', metrics.referralsOut.toLocaleString()],
      ];

  const bars: [string, number][] = metrics.monthlyTrend.map((m) => [m.label, m.opd]);
  const maxVal = Math.max(...bars.map(([, val]) => val), 1);

  return (
    <div className="space-y-5">
      {state.offline && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-[#FFF3D6] dark:bg-[#2F250D] px-4 py-2.5 text-xs font-semibold text-[#7A5100] dark:text-amber-200">
          Offline. Showing figures cached on this device for {assignedFacility.name}.
        </div>
      )}

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
              <h2 className="font-display text-lg font-bold">{assignedFacility.name}</h2>
            </div>
            <p className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              {getFacilityTypeDisplay(assignedFacility)} ·{' '}
              {assignedFacility.lga ? `${assignedFacility.lga} LGA, ` : ''}
              {assignedFacility.stateName} · Code{' '}
              <span className="font-mono-tabular">{assignedFacility.code}</span>
            </p>
          </div>
          <span className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]">
            Facility-scoped statistics
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {primaryKpis.map(([label, value]) => (
            <div
              key={label}
              className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5"
            >
              <div className="font-display text-2xl font-extrabold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
                {value}
              </div>
              <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">{label}</div>
            </div>
          ))}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5">
            <div className="font-display text-xl font-extrabold text-[#13221A] dark:text-[#EAF2ED] tabular-nums">
              {metrics.clinicalEncounters.toLocaleString()}
            </div>
            <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Clinical encounters
            </div>
          </div>
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5">
            <div className="font-display text-xl font-extrabold text-[#13221A] dark:text-[#EAF2ED] tabular-nums">
              {metrics.labTests.toLocaleString()}
            </div>
            <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Lab investigations
            </div>
          </div>
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5">
            <div className="font-display text-xl font-extrabold text-[#13221A] dark:text-[#EAF2ED] tabular-nums">
              {metrics.pharmacyDispensed.toLocaleString()}
            </div>
            <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Prescriptions dispensed
            </div>
          </div>
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5">
            <div
              className={`font-display text-xl font-extrabold tabular-nums ${
                facilityAlertsCount > 0
                  ? 'text-[#C62828] dark:text-rose-400'
                  : 'text-[#0B5D34] dark:text-[#39C27A]'
              }`}
            >
              {facilityAlertsCount}
            </div>
            <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Active facility IDSR alerts
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5">
          <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Facility OPD Attendance Trend
          </h3>
          <div className="mt-6 flex h-36 items-end gap-3">
            {bars.map(([label, value]) => {
              const pct = Math.max(8, Math.round((value / maxVal) * 100));
              return (
                <div
                  key={label}
                  className="flex flex-1 flex-col items-center gap-1.5 h-full justify-end"
                >
                  <span className="text-[11px] font-bold tabular-nums text-[#5D6E64] dark:text-[#98AEA1]">
                    {value.toLocaleString()}
                  </span>
                  <div
                    className="w-full rounded-t-lg bg-[#0B5D34] dark:bg-[#2EB872] transition-all"
                    style={{ height: `${pct}%` }}
                  />
                  <span className="text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                    {label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5">
          <h3 className="mb-3 font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            {isHospital ? 'Incoming Referrals Breakdown' : 'Facility Clinical Diagnoses'}
          </h3>
          {isHospital ? (
            hospitalReferralSources.length === 0 ? (
              <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                No incoming referrals recorded for {assignedFacility.name} yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#D9E3DD] dark:border-[#24352B] text-[#5D6E64] dark:text-[#98AEA1]">
                      <th className="py-2.5 font-semibold">Referring facility</th>
                      <th className="py-2.5 text-right font-semibold">Received</th>
                      <th className="py-2.5 text-right font-semibold">Feedback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {hospitalReferralSources.map(([source, counts]) => (
                      <tr
                        key={source}
                        className="border-b border-[#EEF3F0] dark:border-[#223229] last:border-b-0"
                      >
                        <td className="py-2.5 font-semibold">{source}</td>
                        <td className="py-2.5 text-right tabular-nums font-medium">
                          {counts.received}
                        </td>
                        <td className="py-2.5 text-right tabular-nums font-medium">
                          {counts.feedback}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : diagnosisBreakdown.length === 0 ? (
            <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              No clinical diagnoses recorded at {assignedFacility.name} yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D9E3DD] dark:border-[#24352B] text-[#5D6E64] dark:text-[#98AEA1]">
                    <th className="py-2.5 font-semibold">Recorded diagnosis</th>
                    <th className="py-2.5 text-right font-semibold">Cases</th>
                  </tr>
                </thead>
                <tbody>
                  {diagnosisBreakdown.map(([diag, count]) => (
                    <tr
                      key={diag}
                      className="border-b border-[#EEF3F0] dark:border-[#223229] last:border-b-0"
                    >
                      <td className="py-2.5 font-semibold">{diag}</td>
                      <td className="py-2.5 text-right tabular-nums font-medium">{count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onNavigateSurveillance}
        className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#0B5D34] px-5 text-sm font-bold text-white hover:bg-[#094D2B]"
      >
        <Activity className="h-4 w-4" />
        View {assignedFacility.name} Surveillance Alerts
      </button>
    </div>
  );
};

interface SurveillanceViewProps {
  state: CareSyncState;
  onNotifyCase: () => void;
}

export const SurveillanceView: React.FC<SurveillanceViewProps> = ({
  state,
  onNotifyCase,
}) => {
  const assignedFacility = useMemo(() => resolveAssignedFacility(state), [state]);
  const [activeAlert, setActiveAlert] = useState<SurveillanceNotification | null>(null);
  const isChinadeSeed = assignedFacility.id === 'fac-bau-kat-001';

  const facilityAlerts = useMemo(
    () =>
      state.surveillanceNotifications.filter(
        (n) => n.facilityId === assignedFacility.id
      ),
    [assignedFacility.id, state.surveillanceNotifications]
  );

  const facilityCases = useMemo(
    () =>
      state.caseNotifications.filter((cn) =>
        cn.facilityId ? cn.facilityId === assignedFacility.id : isChinadeSeed
      ),
    [assignedFacility.id, isChinadeSeed, state.caseNotifications]
  );

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 text-xs font-medium text-[#0B5D34] dark:text-[#39C27A]">
        Showing IDSR case notifications reported from <strong>{assignedFacility.name}</strong>.
        Signals are indicators for review by authorised public-health officers; the application never
        declares an outbreak automatically.
      </div>

      <div className="space-y-3">
        {facilityAlerts.length === 0 ? (
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            No IDSR surveillance notifications have been reported from {assignedFacility.name} yet.
          </div>
        ) : (
          facilityAlerts.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => setActiveAlert(n)}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 text-left hover:border-[#0B5D34] transition"
            >
              <div>
                <div className="font-display text-sm font-bold">
                  {n.disease}{' '}
                  <span className="font-mono-tabular text-xs font-normal text-[#5D6E64] dark:text-[#98AEA1]">
                    ({n.id})
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                  {assignedFacility.name} · Reported {n.reportedAt} · {n.investigationStatus}
                </div>
              </div>
              <span
                className={`text-xs font-bold uppercase tracking-wide whitespace-nowrap shrink-0 ${
                  n.caseClassification === 'Confirmed'
                    ? 'text-[#C62828] dark:text-rose-400'
                    : n.caseClassification === 'Suspected' || n.caseClassification === 'Probable'
                      ? 'text-[#8A5A00] dark:text-amber-300'
                      : 'text-[#0B5D34] dark:text-[#39C27A]'
                }`}
              >
                {n.caseClassification} ›
              </span>
            </button>
          ))
        )}
      </div>

      {facilityCases.length > 0 && (
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-2.5">
          <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Submitted Case Notifications ({facilityCases.length})
          </h3>
          {facilityCases.map((cn) => (
            <div
              key={cn.uid}
              className="flex items-center justify-between border-b border-[#EEF3F0] dark:border-[#223229] pb-2 text-xs last:border-b-0 last:pb-0"
            >
              <div>
                <strong>{cn.disease}</strong> · {cn.patientName} (
                {cn.symptoms.join(', ') || 'Reported'})
              </div>
              <span className="font-semibold text-[#8A5A00] dark:text-amber-300">
                {cn.synced ? 'Synced' : 'Queued'}
              </span>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={onNotifyCase}
        className="inline-flex w-full sm:w-auto min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-6 text-sm font-bold text-white hover:bg-[#094D2B]"
      >
        <ShieldAlert className="h-4 w-4" />
        Notify a suspected case
      </button>

      {activeAlert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#D9E3DD] bg-white dark:bg-[#15221B] p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">{activeAlert.disease}</h3>
              <button
                type="button"
                onClick={() => setActiveAlert(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              {assignedFacility.name} · {activeAlert.id} · {activeAlert.caseClassification} (
              {activeAlert.confirmationStatus})
            </div>
            <div className="space-y-2 rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5 text-xs">
              <div>
                <strong>Onset Date:</strong> {activeAlert.onsetDate}
              </div>
              <div>
                <strong>Symptoms:</strong> {activeAlert.symptoms.join(', ') || 'Reported'}
              </div>
              <div>
                <strong>Investigation Status:</strong> {activeAlert.investigationStatus}
              </div>
              <div>
                <strong>Notes:</strong> {activeAlert.notes}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface CaseNotificationViewProps {
  patient: Patient;
  onSubmitCase: (payload: {
    disease: string;
    onsetDate: string;
    symptoms: string[];
    sampleTaken: string;
    notes: string;
  }) => void;
}

export const CaseNotificationView: React.FC<CaseNotificationViewProps> = ({
  patient,
  onSubmitCase,
}) => {
  const [disease, setDisease] = useState('Cholera');
  const [onsetDate, setOnsetDate] = useState('2026-10-27');
  const [symptoms, setSymptoms] = useState<string[]>([]);
  const [sampleTaken, setSampleTaken] = useState('No');
  const [notes, setNotes] = useState('');

  const toggleSymptom = (sym: string) => {
    setSymptoms((prev) =>
      prev.includes(sym) ? prev.filter((x) => x !== sym) : [...prev, sym]
    );
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
        <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          Patient context:{' '}
          <strong className="text-[#13221A] dark:text-[#EAF2ED]">{patient.name}</strong> (ID{' '}
          <span className="font-mono-tabular">{getDisplayPatientId(patient)}</span>)
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            Suspected notifiable disease
          </label>
          <select
            value={disease}
            onChange={(e) => setDisease(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm"
          >
            {[
              'Cholera',
              'Measles',
              'Lassa fever',
              'Meningitis',
              'Acute flaccid paralysis',
            ].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            Date of onset
          </label>
          <input
            type="date"
            value={onsetDate}
            onChange={(e) => setOnsetDate(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm font-mono-tabular"
          />
        </div>

        <div>
          <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            Signs &amp; symptoms
          </div>
          <div className="flex flex-wrap gap-2">
            {['Fever', 'Watery diarrhoea', 'Vomiting', 'Rash', 'Stiff neck', 'Bleeding'].map(
              (sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => toggleSymptom(sym)}
                  className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold ${
                    symptoms.includes(sym)
                      ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                      : 'border-[#D9E3DD] dark:border-[#26382E]'
                  }`}
                >
                  {sym}
                </button>
              )
            )}
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            Laboratory sample taken
          </div>
          <div className="flex gap-2">
            {['No', 'Yes'].map((ans) => (
              <button
                key={ans}
                type="button"
                onClick={() => setSampleTaken(ans)}
                className={`min-h-[40px] flex-1 rounded-xl border text-xs font-semibold ${
                  sampleTaken === ans
                    ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                    : 'border-[#D9E3DD] dark:border-[#26382E]'
                }`}
              >
                {ans}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
            Notes
          </label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] p-3 text-sm"
          />
        </div>

        <button
          type="button"
          onClick={() =>
            onSubmitCase({ disease, onsetDate, symptoms, sampleTaken, notes: notes.trim() })
          }
          className="w-full min-h-[46px] rounded-xl bg-[#0B5D34] px-5 text-sm font-bold text-white hover:bg-[#094D2B]"
        >
          Submit case notification
        </button>
      </div>
    </div>
  );
};
