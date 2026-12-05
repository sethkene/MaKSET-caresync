import React, { useMemo, useState } from 'react';
import { Building2, Eye, ShieldAlert } from 'lucide-react';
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
  getFacilityMetrics,
  getFacilityTypeDisplay,
  getLgaById,
  getLgaSummary,
  getStateById,
} from '../../utils/adminSelectors';
import {
  ClassificationText,
  DateRangeSelector,
  SampleDataNotice,
  StatTile,
  TrendBarChart,
} from './AdminSharedPrimitives';
import { CaseInvestigationView } from './CaseInvestigationView';
import { FacilityPreviewDashboard } from './FacilityPreviewDashboard';

interface LgaAdminDashboardProps {
  state: CareSyncState;
  currentScreen: ScreenRoute;
  overrideLgaId?: string;
  onNavigate: (route: ScreenRoute, reset?: boolean) => void;
  onOpenFacilityPreview: (facilityId: string) => void;
  onCloseFacilityPreview: () => void;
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

export const LgaAdminDashboard: React.FC<LgaAdminDashboardProps> = ({
  state,
  currentScreen,
  overrideLgaId,
  onNavigate,
  onOpenFacilityPreview,
  onCloseFacilityPreview,
  onUpdateSurveillanceCase,
}) => {
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [facSearch, setFacSearch] = useState('');
  const [survFilterClass, setSurvFilterClass] = useState('All');
  const [survFilterStatus, setSurvFilterStatus] = useState('All');
  const [selectedCase, setSelectedCase] = useState<SurveillanceNotification | null>(null);

  const adminAccount = getActiveAdminAccount(state);
  const assignedLgaId = overrideLgaId || adminAccount?.assignedLgaId || '';
  const lga = getLgaById(state, assignedLgaId);
  const parentState = getStateById(state, lga?.stateId || adminAccount?.assignedStateId);

  const lgaFacilities = useMemo(
    () => (assignedLgaId ? state.facilities.filter((f) => f.lgaId === assignedLgaId) : []),
    [assignedLgaId, state.facilities]
  );

  const hasSampleFacilities = useMemo(
    () => lgaFacilities.some((f) => Boolean(state.facilityMetrics[f.id]?.isSampleData ?? f.isSample)),
    [lgaFacilities, state.facilityMetrics]
  );

  const summary = useMemo(
    () => getLgaSummary(state, assignedLgaId, dateRange),
    [assignedLgaId, dateRange, state]
  );

  const lgaNotifications = useMemo(
    () =>
      assignedLgaId
        ? filterSurveillanceNotifications(state.surveillanceNotifications, {
            lgaId: assignedLgaId,
            classification: survFilterClass,
            investigationStatus: survFilterStatus,
          })
        : [],
    [assignedLgaId, state.surveillanceNotifications, survFilterClass, survFilterStatus]
  );

  const hasSampleSurveillance = useMemo(
    () => lgaNotifications.some((n) => n.isSampleData !== false),
    [lgaNotifications]
  );

  if (!assignedLgaId || !lga) {
    return (
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 space-y-2 max-w-2xl">
        <h2 className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
          No LGA Assigned
        </h2>
        <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          This LGA Administrator account is not currently assigned to a Local Government Area.
          Contact your Supreme Administrator to assign an LGA scope.
        </p>
      </div>
    );
  }

  // Facility viewing context within this LGA
  const activePreviewFacility = getFacilityById(state, state.viewingFacilityId);
  if (
    currentScreen === 'admin_facility_preview' &&
    activePreviewFacility &&
    activePreviewFacility.lgaId === assignedLgaId
  ) {
    return (
      <FacilityPreviewDashboard
        state={state}
        facility={activePreviewFacility}
        returnLabel={`Return to ${lga.name} Dashboard`}
        onReturnToAdminDashboard={onCloseFacilityPreview}
      />
    );
  }

  // Dedicated "Facilities" tab/screen
  if (currentScreen === 'admin_facilities') {
    const filteredFacs = lgaFacilities.filter((f) =>
      `${f.name} ${f.code} ${f.ward}`.toLowerCase().includes(facSearch.trim().toLowerCase())
    );

    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold">
              Facilities · {lga?.name || 'Assigned'} LGA
            </h2>
            <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              {lgaFacilities.length} registered healthcare facilities under {lga?.name} LGA,{' '}
              {parentState?.name}. Select a facility to preview its dashboard.
            </p>
          </div>
          <input
            type="text"
            value={facSearch}
            onChange={(e) => setFacSearch(e.target.value)}
            placeholder="Search LGA facilities"
            className="w-full sm:w-64 min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3 text-xs"
          />
        </div>

        {hasSampleFacilities && <SampleDataNotice scopeLabel={`${lga.name} Facilities`} />}

        <div className="space-y-3">
          {filteredFacs.length === 0 ? (
            <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 text-center text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              No registered facilities match your search in {lga?.name} LGA.
            </div>
          ) : (
            filteredFacs.map((fac) => {
              const m = getFacilityMetrics(state, fac, dateRange);
              return (
                <div
                  key={fac.id}
                  className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                        <h3 className="font-display text-base font-bold">{fac.name}</h3>
                      </div>
                      <div className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                        {getFacilityTypeDisplay(fac)} · {fac.ward} ·{' '}
                        <span className="font-mono-tabular">{fac.code}</span> · Status: {fac.status}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenFacilityPreview(fac.id)}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
                    >
                      <Eye className="h-4 w-4" />
                      View Facility Dashboard
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6 pt-2 border-t border-[#EEF3F0] dark:border-[#223229] text-xs">
                    <div>
                      <div className="text-[#5D6E64] dark:text-[#98AEA1]">Patients</div>
                      <div className="font-bold tabular-nums">
                        {m.patientsRegistered.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#5D6E64] dark:text-[#98AEA1]">Encounters</div>
                      <div className="font-bold tabular-nums">
                        {m.clinicalEncounters.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#5D6E64] dark:text-[#98AEA1]">OPD</div>
                      <div className="font-bold tabular-nums">{m.opdVisits.toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-[#5D6E64] dark:text-[#98AEA1]">ANC</div>
                      <div className="font-bold tabular-nums">{m.ancVisits.toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-[#5D6E64] dark:text-[#98AEA1]">Immunisation</div>
                      <div className="font-bold tabular-nums">
                        {m.immunizations.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#5D6E64] dark:text-[#98AEA1]">Reporting</div>
                      <div className="font-bold tabular-nums text-[#0B5D34] dark:text-[#39C27A]">
                        {m.reportingPerformancePct}%
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // Dedicated LGA "Surveillance" section
  if (currentScreen === 'admin_surveillance') {
    return (
      <div className="space-y-5">
        <div>
          <h2 className="font-display text-lg font-bold">
            Surveillance · {lga?.name || 'Assigned'} LGA
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Disease notifications, suspected and confirmed cases, pending investigations, and
            facility traceability within {lga?.name} LGA.
          </p>
        </div>

        {hasSampleSurveillance && (
          <SampleDataNotice scopeLabel={`${lga.name} IDSR Surveillance`} />
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <StatTile label="Disease Notifications" value={summary.totalNotifications} />
          <StatTile
            label="New Alerts"
            value={summary.newAlerts}
            tone={summary.newAlerts > 0 ? 'alert' : 'default'}
          />
          <StatTile label="Suspected Cases" value={summary.suspectedCases} tone="warn" />
          <StatTile label="Confirmed Cases" value={summary.confirmedCases} tone="alert" />
          <StatTile label="Pending Investigations" value={summary.pendingInvestigations} />
        </div>

        <div className="flex flex-wrap gap-2">
          {(['All', 'Suspected', 'Confirmed', 'Ruled Out'] as const).map((cls) => (
            <button
              key={cls}
              type="button"
              onClick={() => setSurvFilterClass(cls)}
              className={`min-h-[36px] rounded-xl border px-3 text-xs font-semibold ${
                survFilterClass === cls
                  ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                  : 'border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B]'
              }`}
            >
              {cls}
            </button>
          ))}
          <select
            aria-label="Filter investigation status"
            value={survFilterStatus}
            onChange={(e) => setSurvFilterStatus(e.target.value)}
            className="min-h-[36px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3 text-xs font-semibold"
          >
            <option value="All">All Statuses</option>
            <option value="Pending Investigation">Pending Investigation</option>
            <option value="Under Investigation">Under Investigation</option>
            <option value="Sample Collected">Sample Collected</option>
            <option value="Closed">Closed</option>
          </select>
        </div>

        <div className="space-y-2.5">
          {lgaNotifications.length === 0 ? (
            <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 text-center text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              No disease notifications match the selected filters in {lga?.name} LGA.
            </div>
          ) : (
            lgaNotifications.map((n) => {
              const fac = getFacilityById(state, n.facilityId);
              return (
                <div
                  key={n.id}
                  className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-bold text-[#13221A] dark:text-[#EAF2ED]">
                        {n.disease}
                      </span>
                      <span className="text-xs text-[#5D6E64] dark:text-[#98AEA1] font-mono-tabular">
                        {n.id}
                      </span>
                      {n.isNewAlert && n.investigationStatus !== 'Closed' && (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#C62828] dark:text-rose-400">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          New Alert
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                      Originating facility:{' '}
                      <strong className="text-[#13221A] dark:text-[#EAF2ED]">
                        {fac?.name || n.reportedBy}
                      </strong>{' '}
                      · Reported <span className="font-mono-tabular">{n.reportedAt}</span> ·{' '}
                      <ClassificationText classification={n.caseClassification} /> ·{' '}
                      {n.investigationStatus}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {fac && (
                      <button
                        type="button"
                        onClick={() => onOpenFacilityPreview(fac.id)}
                        className="min-h-[36px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
                      >
                        Trace Facility
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedCase(n)}
                      className="min-h-[36px] rounded-xl bg-[#0B5D34] px-3.5 text-xs font-bold text-white hover:bg-[#094D2B]"
                    >
                      Open Case Details
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {selectedCase && (
          <CaseInvestigationView
            state={state}
            notification={
              state.surveillanceNotifications.find((x) => x.id === selectedCase.id) ||
              selectedCase
            }
            canOpenFacility
            onOpenOriginatingFacility={onOpenFacilityPreview}
            onUpdateCase={onUpdateSurveillanceCase}
            onClose={() => setSelectedCase(null)}
          />
        )}
      </div>
    );
  }

  // Default: LGA General Overview ('home')
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-[#13221A] dark:text-[#EAF2ED]">
            {lga.name} LGA Health Administration
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            {parentState?.name || ''} · Aggregated across {summary.facilityCount}{' '}
            registered LGA facilities
          </p>
        </div>
        <DateRangeSelector value={dateRange} onChange={setDateRange} />
      </div>

      {hasSampleFacilities && <SampleDataNotice scopeLabel={`${lga.name} LGA`} />}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Registered Facilities" value={summary.facilityCount} />
        <StatTile label="Patients Registered" value={summary.patientsRegistered} />
        <StatTile label="Clinical Encounters" value={summary.clinicalEncounters} />
        <StatTile label="OPD Statistics" value={summary.opdVisits} />
        <StatTile label="ANC Statistics" value={summary.ancVisits} />
        <StatTile label="Immunisations" value={summary.immunizations} />
        <StatTile label="Maternal Health" value={summary.maternalHealthVisits} />
        <StatTile label="Child Health" value={summary.childHealthVisits} />
        <StatTile
          label="Referrals (Out / In)"
          value={`${summary.referralsOut} / ${summary.referralsIn}`}
        />
        <StatTile label="Lab Activity" value={summary.labTests} />
        <StatTile label="Pharmacy Activity" value={summary.pharmacyDispensed} />
        <StatTile
          label="Surveillance Alerts"
          value={summary.newAlerts}
          tone={summary.newAlerts > 0 ? 'alert' : 'default'}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <TrendBarChart
          title="LGA OPD Attendance by Period"
          subtitle="Combined across registered facilities in this LGA"
          items={summary.monthlyTrend.map((m) => ({ label: m.label, value: m.opd }))}
        />

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Facilities in {lga?.name} LGA
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('admin_facilities')}
              className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
            >
              Open Facilities tab
            </button>
          </div>

          <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
            {lgaFacilities.map((fac) => {
              const fm = getFacilityMetrics(state, fac, dateRange);
              return (
                <div
                  key={fac.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED]">
                      {fac.name}
                    </div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">
                      {getFacilityTypeDisplay(fac)} · {fm.opdVisits.toLocaleString()} OPD ·{' '}
                      {fm.ancVisits.toLocaleString()} ANC
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenFacilityPreview(fac.id)}
                    className="min-h-[34px] rounded-lg border border-[#0B5D34] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] whitespace-nowrap"
                  >
                    View Dashboard
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          <strong className="text-[#13221A] dark:text-[#EAF2ED]">
            LGA Surveillance Summary:
          </strong>{' '}
          {summary.suspectedCases} suspected · {summary.confirmedCases} confirmed ·{' '}
          {summary.pendingInvestigations} pending investigation
        </div>
        <button
          type="button"
          onClick={() => onNavigate('admin_surveillance')}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
        >
          Open LGA Surveillance
        </button>
      </div>
    </div>
  );
};
