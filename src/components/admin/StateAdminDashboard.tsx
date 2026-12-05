import React, { useMemo, useState } from 'react';
import { ArrowLeft, MapPin, ShieldAlert } from 'lucide-react';
import {
  CareSyncState,
  InvestigationStatus,
  ScreenRoute,
  SurveillanceCaseClassification,
  SurveillanceNotification,
} from '../../types/caresync';
import {
  DateRangeFilter,
  filterSurveillanceNotifications,
  getActiveAdminAccount,
  getFacilityById,
  getLgaById,
  getLgaSummary,
  getStateById,
  getStateSummary,
} from '../../utils/adminSelectors';
import {
  ClassificationText,
  DateRangeSelector,
  SampleDataNotice,
  StatTile,
  TrendBarChart,
} from './AdminSharedPrimitives';
import { CaseInvestigationView } from './CaseInvestigationView';

interface StateAdminDashboardProps {
  state: CareSyncState;
  currentScreen: ScreenRoute;
  overrideStateId?: string;
  onNavigate: (route: ScreenRoute, reset?: boolean) => void;
  onUpdateSurveillanceCase: (
    id: string,
    updates: {
      caseClassification?: SurveillanceCaseClassification;
      investigationStatus?: InvestigationStatus;
      confirmationStatus?: SurveillanceNotification['confirmationStatus'];
      note?: string;
    }
  ) => void;
}

export const StateAdminDashboard: React.FC<StateAdminDashboardProps> = ({
  state,
  currentScreen,
  overrideStateId,
  onNavigate,
  onUpdateSurveillanceCase,
}) => {
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [selectedLgaId, setSelectedLgaId] = useState<string | null>(null);
  const [lgaSearch, setLgaSearch] = useState('');
  const [survLgaFilter, setSurvLgaFilter] = useState('All');
  const [selectedCase, setSelectedCase] = useState<SurveillanceNotification | null>(null);

  const adminAccount = getActiveAdminAccount(state);
  const assignedStateId = overrideStateId || adminAccount?.assignedStateId || '';
  const st = getStateById(state, assignedStateId);

  const stateLgas = useMemo(
    () => (assignedStateId ? state.lgas.filter((l) => l.stateId === assignedStateId) : []),
    [assignedStateId, state.lgas]
  );

  const stateHasSampleFacilities = useMemo(
    () =>
      state.facilities
        .filter((f) => f.stateId === assignedStateId)
        .some((f) => Boolean(state.facilityMetrics[f.id]?.isSampleData ?? f.isSample)),
    [assignedStateId, state.facilities, state.facilityMetrics]
  );

  const stateSummary = useMemo(
    () => getStateSummary(state, assignedStateId, dateRange),
    [assignedStateId, dateRange, state]
  );

  const stateNotifications = useMemo(
    () =>
      assignedStateId
        ? filterSurveillanceNotifications(state.surveillanceNotifications, {
            stateId: assignedStateId,
            lgaId: survLgaFilter === 'All' ? undefined : survLgaFilter,
          })
        : [],
    [assignedStateId, state.surveillanceNotifications, survLgaFilter]
  );

  const stateHasSampleSurveillance = useMemo(
    () => stateNotifications.some((n) => n.isSampleData !== false),
    [stateNotifications]
  );

  if (!assignedStateId || !st) {
    return (
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 space-y-2 max-w-2xl">
        <h2 className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
          No State Assigned
        </h2>
        <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          This State Administrator account is not currently assigned to a Nigerian State. Contact
          your Supreme Administrator to assign a State scope.
        </p>
      </div>
    );
  }

  const activeSelectedLgaId =
    selectedLgaId && stateLgas.some((l) => l.id === selectedLgaId) ? selectedLgaId : null;

  // Selected individual LGA dashboard view (State Admin drills down to LGA-level dashboard, not unrestricted facility browsing)
  if (currentScreen === 'admin_geo' && activeSelectedLgaId) {
    const lga = getLgaById(state, activeSelectedLgaId);
    const lgaSum = getLgaSummary(state, activeSelectedLgaId, dateRange);
    const lgaNotifications = state.surveillanceNotifications.filter(
      (n) => n.lgaId === activeSelectedLgaId
    );
    const lgaHasSample = state.facilities
      .filter((f) => f.lgaId === activeSelectedLgaId)
      .some((f) => Boolean(state.facilityMetrics[f.id]?.isSampleData ?? f.isSample));

    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-3 rounded-2xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
              {st.name} · LGA Individual Dashboard
            </div>
            <div className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
              {lga?.name} Local Government Area
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSelectedLgaId(null)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Local Government Areas
          </button>
        </div>

        {lgaHasSample && <SampleDataNotice scopeLabel={`${lga?.name} LGA`} />}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          <StatTile label="Registered Facilities" value={lgaSum.facilityCount} />
          <StatTile label="Patients" value={lgaSum.patientsRegistered} />
          <StatTile label="Clinical Encounters" value={lgaSum.clinicalEncounters} />
          <StatTile label="OPD Activity" value={lgaSum.opdVisits} />
          <StatTile label="ANC Activity" value={lgaSum.ancVisits} />
          <StatTile label="Immunisations" value={lgaSum.immunizations} />
          <StatTile label="Maternal Health" value={lgaSum.maternalHealthVisits} />
          <StatTile label="Child Health" value={lgaSum.childHealthVisits} />
          <StatTile
            label="Referrals (Out / In)"
            value={`${lgaSum.referralsOut} / ${lgaSum.referralsIn}`}
          />
          <StatTile label="Lab Tests" value={lgaSum.labTests} />
          <StatTile label="Pharmacy Dispensed" value={lgaSum.pharmacyDispensed} />
          <StatTile
            label="Reporting Rate"
            value={`${lgaSum.reportingPerformancePct}%`}
          />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <TrendBarChart
            title={`${lga?.name} LGA OPD Activity`}
            items={lgaSum.monthlyTrend.map((m) => ({ label: m.label, value: m.opd }))}
          />
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              LGA Surveillance Alerts ({lgaNotifications.length})
            </h3>
            {lgaNotifications.length === 0 ? (
              <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                No surveillance notifications recorded in {lga?.name} LGA.
              </div>
            ) : (
              <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
                {lgaNotifications.map((n) => (
                  <div
                    key={n.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div>
                      <div className="font-bold">{n.disease}</div>
                      <div className="text-[#5D6E64] dark:text-[#98AEA1]">
                        {n.reportedAt} · <ClassificationText classification={n.caseClassification} />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedCase(n)}
                      className="min-h-[32px] rounded-lg border border-[#0B5D34] px-3 font-semibold text-[#0B5D34] dark:text-[#39C27A]"
                    >
                      Inspect
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {selectedCase && (
          <CaseInvestigationView
            state={state}
            notification={
              state.surveillanceNotifications.find((x) => x.id === selectedCase.id) ||
              selectedCase
            }
            onUpdateCase={onUpdateSurveillanceCase}
            onClose={() => setSelectedCase(null)}
          />
        )}
      </div>
    );
  }

  // Dedicated "Local Government Areas" section
  if (currentScreen === 'admin_geo') {
    const filteredLgas = stateLgas.filter((l) =>
      `${l.name} ${l.code}`.toLowerCase().includes(lgaSearch.trim().toLowerCase())
    );

    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold">
              Local Government Areas · {st?.name}
            </h2>
            <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              LGA-by-LGA reporting statistics for {st?.name}. Select an LGA to view its
              individual dashboard.
            </p>
          </div>
          <input
            type="text"
            value={lgaSearch}
            onChange={(e) => setLgaSearch(e.target.value)}
            placeholder="Search LGAs"
            className="w-full sm:w-64 min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3 text-xs"
          />
        </div>

        {stateHasSampleFacilities && (
          <SampleDataNotice scopeLabel={`${st.name} LGA Breakdown`} />
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredLgas.map((lga) => {
            const sum = getLgaSummary(state, lga.id, dateRange);
            return (
              <div
                key={lga.id}
                className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 font-display text-base font-bold">
                      <MapPin className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                      <span>{lga.name} LGA</span>
                    </div>
                    <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1] tabular-nums">
                      Code {lga.code} · {sum.facilityCount} registered facilities
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedLgaId(lga.id)}
                    className="min-h-[36px] rounded-xl bg-[#0B5D34] px-3.5 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
                  >
                    Open LGA Dashboard
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-2 border-t border-[#EEF3F0] dark:border-[#223229] pt-2.5 text-xs">
                  <div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">Patients</div>
                    <div className="font-bold tabular-nums">
                      {sum.patientsRegistered.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">OPD</div>
                    <div className="font-bold tabular-nums">{sum.opdVisits.toLocaleString()}</div>
                  </div>
                  <div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">ANC</div>
                    <div className="font-bold tabular-nums">{sum.ancVisits.toLocaleString()}</div>
                  </div>
                  <div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">Alerts</div>
                    <div
                      className={`font-bold tabular-nums ${
                        sum.newAlerts > 0 ? 'text-[#C62828] dark:text-rose-400' : ''
                      }`}
                    >
                      {sum.newAlerts}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // State Surveillance screen
  if (currentScreen === 'admin_surveillance') {
    const diseaseCounts = Array.from(
      stateNotifications.reduce((map, n) => {
        map.set(n.disease, (map.get(n.disease) || 0) + 1);
        return map;
      }, new Map<string, number>())
    ).map(([label, value]) => ({ label: label.split(' ')[0], value }));

    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold">
              State Surveillance · {st?.name}
            </h2>
            <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Disease alerts, LGA breakdown, suspected vs confirmed status, and originating
              facility identification.
            </p>
          </div>
          <select
            aria-label="Filter by LGA"
            value={survLgaFilter}
            onChange={(e) => setSurvLgaFilter(e.target.value)}
            className="min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3 text-xs font-semibold"
          >
            <option value="All">All LGAs in {st?.name}</option>
            {stateLgas.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} LGA
              </option>
            ))}
          </select>
        </div>

        {stateHasSampleSurveillance && (
          <SampleDataNotice scopeLabel={`${st.name} Surveillance`} />
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <StatTile label="New Notifications" value={stateSummary.totalNotifications} />
          <StatTile
            label="Active Alerts"
            value={stateSummary.newAlerts}
            tone={stateSummary.newAlerts > 0 ? 'alert' : 'default'}
          />
          <StatTile label="Suspected Cases" value={stateSummary.suspectedCases} tone="warn" />
          <StatTile label="Confirmed Cases" value={stateSummary.confirmedCases} tone="alert" />
          <StatTile label="Pending Investigations" value={stateSummary.pendingInvestigations} />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <TrendBarChart
            title="Disease Distribution Across State"
            items={
              diseaseCounts.length > 0
                ? diseaseCounts
                : [{ label: 'None', value: 0 }]
            }
          />

          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Surveillance Breakdown by LGA
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D9E3DD] dark:border-[#24352B] text-[#5D6E64] dark:text-[#98AEA1]">
                    <th className="py-2 font-semibold">LGA</th>
                    <th className="py-2 text-right font-semibold">Suspected</th>
                    <th className="py-2 text-right font-semibold">Confirmed</th>
                    <th className="py-2 text-right font-semibold">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
                  {stateLgas
                    .map((l) => ({ l, sum: getLgaSummary(state, l.id, dateRange) }))
                    .filter((x) => x.sum.totalNotifications > 0)
                    .map(({ l, sum }) => (
                      <tr key={l.id}>
                        <td className="py-2.5 font-semibold">{l.name}</td>
                        <td className="py-2.5 text-right tabular-nums">{sum.suspectedCases}</td>
                        <td className="py-2.5 text-right tabular-nums font-bold text-[#C62828] dark:text-rose-400">
                          {sum.confirmedCases}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">
                          {sum.pendingInvestigations}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          {stateNotifications.map((n) => {
            const lga = getLgaById(state, n.lgaId);
            const fac = getFacilityById(state, n.facilityId);
            return (
              <div
                key={n.id}
                className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-sm font-bold">{n.disease}</span>
                    <span className="font-mono-tabular text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                      {n.id}
                    </span>
                    {n.isNewAlert && n.investigationStatus !== 'Closed' && (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-[#C62828] dark:text-rose-400">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Alert
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                    Origin: <strong>{lga?.name} LGA</strong> · {fac?.name || n.reportedBy} ·
                    Reported <span className="font-mono-tabular">{n.reportedAt}</span> ·{' '}
                    <ClassificationText classification={n.caseClassification} /> ·{' '}
                    {n.investigationStatus}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCase(n)}
                  className="min-h-[36px] rounded-xl bg-[#0B5D34] px-3.5 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
                >
                  Open Case Investigation
                </button>
              </div>
            );
          })}
        </div>

        {selectedCase && (
          <CaseInvestigationView
            state={state}
            notification={
              state.surveillanceNotifications.find((x) => x.id === selectedCase.id) ||
              selectedCase
            }
            onUpdateCase={onUpdateSurveillanceCase}
            onClose={() => setSelectedCase(null)}
          />
        )}
      </div>
    );
  }

  // Default: State Overview ('home')
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-[#13221A] dark:text-[#EAF2ED]">
            {st.name} Administration Overview
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            {st.zone} · LGA-level routine reporting and state surveillance coordination
          </p>
        </div>
        <DateRangeSelector value={dateRange} onChange={setDateRange} />
      </div>

      {stateHasSampleFacilities && <SampleDataNotice scopeLabel={st.name} />}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile
          label="Total LGAs"
          value={stateSummary.totalStateLgaCount}
          sublabel={`${stateSummary.registeredLgaCount} with facilities`}
        />
        <StatTile label="Registered Facilities" value={stateSummary.facilityCount} />
        <StatTile label="Total Patients" value={stateSummary.patientsRegistered} />
        <StatTile label="Clinical Encounters" value={stateSummary.clinicalEncounters} />
        <StatTile label="OPD Activity" value={stateSummary.opdVisits} />
        <StatTile label="ANC Activity" value={stateSummary.ancVisits} />
        <StatTile label="Immunisations" value={stateSummary.immunizations} />
        <StatTile label="Maternal Health" value={stateSummary.maternalHealthVisits} />
        <StatTile label="Child Health" value={stateSummary.childHealthVisits} />
        <StatTile
          label="Referrals (Out / In)"
          value={`${stateSummary.referralsOut} / ${stateSummary.referralsIn}`}
        />
        <StatTile
          label="Lab & Pharmacy"
          value={`${stateSummary.labTests} / ${stateSummary.pharmacyDispensed}`}
        />
        <StatTile
          label="Surveillance Alerts"
          value={stateSummary.newAlerts}
          tone={stateSummary.newAlerts > 0 ? 'alert' : 'default'}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <TrendBarChart
          title="State OPD Activity Trend"
          items={stateSummary.monthlyTrend.map((m) => ({ label: m.label, value: m.opd }))}
        />

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Active LGAs in {st?.name}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('admin_geo')}
              className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
            >
              View all {stateLgas.length} LGAs
            </button>
          </div>
          <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
            {stateLgas
              .map((l) => ({ l, sum: getLgaSummary(state, l.id, dateRange) }))
              .filter((x) => x.sum.facilityCount > 0)
              .map(({ l, sum }) => (
                <div
                  key={l.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED]">
                      {l.name} LGA
                    </div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1] tabular-nums">
                      {sum.facilityCount} facilities · {sum.opdVisits.toLocaleString()} OPD ·{' '}
                      {sum.reportingPerformancePct}% reporting
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedLgaId(l.id);
                      onNavigate('admin_geo');
                    }}
                    className="min-h-[34px] rounded-lg border border-[#0B5D34] px-3 font-semibold text-[#0B5D34] dark:text-[#39C27A]"
                  >
                    Open LGA
                  </button>
                </div>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
};
