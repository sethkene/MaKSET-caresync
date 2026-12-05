import React, { useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  ChevronRight,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  CareSyncState,
  InvestigationStatus,
  ScreenRoute,
  SurveillanceCaseClassification,
  SurveillanceNotification,
} from '../../types/caresync';
import {
  filterSurveillanceNotifications,
  getFacilityById,
  getFacilityTypeDisplay,
  getLgaById,
  getNationalSummary,
  getStateById,
} from '../../utils/adminSelectors';
import {
  ClassificationText,
  SampleDataNotice,
  StatTile,
  TrendBarChart,
} from './AdminSharedPrimitives';
import { CaseInvestigationView } from './CaseInvestigationView';

interface NcdcAdminDashboardProps {
  state: CareSyncState;
  currentScreen: ScreenRoute;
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

export const NcdcAdminDashboard: React.FC<NcdcAdminDashboardProps> = ({
  state,
  currentScreen,
  onNavigate,
  onUpdateSurveillanceCase,
}) => {
  const [geoStateId, setGeoStateId] = useState<string>(state.states[0]?.id || 'state-bauchi');
  const [geoLgaId, setGeoLgaId] = useState<string>('All');
  const [geoFacilityId, setGeoFacilityId] = useState<string>('All');

  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('All');
  const [filterStatus, setFilterStatus] = useState('All');
  const [selectedCase, setSelectedCase] = useState<SurveillanceNotification | null>(null);

  const national = useMemo(() => getNationalSummary(state, 'all'), [state]);

  const diseaseDist = useMemo(() => {
    const map = new Map<string, number>();
    state.surveillanceNotifications.forEach((n) => {
      const label = n.disease.split(' ')[0];
      map.set(label, (map.get(label) || 0) + 1);
    });
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [state.surveillanceNotifications]);

  const statesWithActivity = useMemo(() => {
    const ids = new Set([
      ...state.facilities.map((f) => f.stateId),
      ...state.surveillanceNotifications.map((n) => n.stateId),
    ]);
    return state.states.filter((s) => ids.has(s.id));
  }, [state.facilities, state.states, state.surveillanceNotifications]);

  const hasSampleSurveillance = useMemo(
    () => state.surveillanceNotifications.some((n) => n.isSampleData !== false),
    [state.surveillanceNotifications]
  );

  const effectiveGeoStateId = statesWithActivity.some((s) => s.id === geoStateId)
    ? geoStateId
    : statesWithActivity[0]?.id || state.states[0]?.id || '';

  // 4-tier Geographical Surveillance: National -> State -> LGA -> Facility
  if (currentScreen === 'admin_geo') {
    const stateLgas = state.lgas.filter(
      (l) =>
        l.stateId === effectiveGeoStateId &&
        (state.facilities.some((f) => f.lgaId === l.id) ||
          state.surveillanceNotifications.some((n) => n.lgaId === l.id))
    );
    const lgaFacilities = state.facilities.filter(
      (f) => f.stateId === effectiveGeoStateId && (geoLgaId === 'All' || f.lgaId === geoLgaId)
    );

    const scopedNotifications = filterSurveillanceNotifications(
      state.surveillanceNotifications,
      {
        stateId: effectiveGeoStateId,
        lgaId: geoLgaId === 'All' ? undefined : geoLgaId,
        facilityId: geoFacilityId === 'All' ? undefined : geoFacilityId,
      }
    );

    const chosenState = getStateById(state, effectiveGeoStateId);
    const chosenLga = geoLgaId !== 'All' ? getLgaById(state, geoLgaId) : undefined;
    const chosenFac =
      geoFacilityId !== 'All' ? getFacilityById(state, geoFacilityId) : undefined;

    return (
      <div className="space-y-5">
        <div>
          <h2 className="font-display text-lg font-bold">
            NCDC Geographical Surveillance Navigation
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Drill down from State to LGA to individual Facility surveillance reporting summaries.
          </p>
        </div>

        {scopedNotifications.some((n) => n.isSampleData !== false) && (
          <SampleDataNotice scopeLabel="NCDC Multi-Tier Surveillance" />
        )}

        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
          <span>National</span>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="text-[#0B5D34] dark:text-[#39C27A]">{chosenState?.name}</span>
          {chosenLga && (
            <>
              <ChevronRight className="h-3.5 w-3.5" />
              <span className="text-[#0B5D34] dark:text-[#39C27A]">{chosenLga.name} LGA</span>
            </>
          )}
          {chosenFac && (
            <>
              <ChevronRight className="h-3.5 w-3.5" />
              <span className="text-[#0B5D34] dark:text-[#39C27A]">{chosenFac.name}</span>
            </>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              1. State Level
            </label>
            <select
              value={effectiveGeoStateId}
              onChange={(e) => {
                setGeoStateId(e.target.value);
                setGeoLgaId('All');
                setGeoFacilityId('All');
              }}
              className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
            >
              {statesWithActivity.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              2. LGA Level
            </label>
            <select
              value={geoLgaId}
              onChange={(e) => {
                setGeoLgaId(e.target.value);
                setGeoFacilityId('All');
              }}
              className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
            >
              <option value="All">All LGAs in {chosenState?.name}</option>
              {stateLgas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} LGA
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              3. Facility Level
            </label>
            <select
              value={geoFacilityId}
              onChange={(e) => setGeoFacilityId(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
            >
              <option value="All">All Facilities in Scope</option>
              {lgaFacilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.lga})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <StatTile label="Notifications in Scope" value={scopedNotifications.length} />
          <StatTile
            label="Suspected Cases"
            value={
              scopedNotifications.filter((n) => n.caseClassification === 'Suspected').length
            }
            tone="warn"
          />
          <StatTile
            label="Confirmed Cases"
            value={
              scopedNotifications.filter((n) => n.caseClassification === 'Confirmed').length
            }
            tone="alert"
          />
          <StatTile
            label="Pending Investigation"
            value={
              scopedNotifications.filter(
                (n) =>
                  n.investigationStatus === 'Pending Investigation' ||
                  n.investigationStatus === 'Under Investigation'
              ).length
            }
          />
          <StatTile
            label="Closed Cases"
            value={scopedNotifications.filter((n) => n.investigationStatus === 'Closed').length}
          />
        </div>

        {chosenFac && (
          <div className="rounded-2xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between text-xs">
            <div>
              <div className="flex items-center gap-2 font-display text-sm font-bold text-[#13221A] dark:text-[#EAF2ED]">
                <Building2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                Facility Surveillance Summary · {chosenFac.name}
              </div>
              <div className="text-[#4C6155] dark:text-[#98AEA1]">
                {getFacilityTypeDisplay(chosenFac)} · Code{' '}
                <span className="font-mono-tabular">{chosenFac.code}</span> · {chosenFac.ward},{' '}
                {chosenFac.lga} LGA
              </div>
            </div>
            <div className="font-semibold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
              {scopedNotifications.length} IDSR reports logged
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          {scopedNotifications.length === 0 ? (
            <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 text-center text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              No case notifications reported at this geographical level yet.
            </div>
          ) : (
            scopedNotifications.map((n) => {
              const fac = getFacilityById(state, n.facilityId);
              const lga = getLgaById(state, n.lgaId);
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
                      <ClassificationText classification={n.caseClassification} />
                    </div>
                    <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                      {fac?.name || n.reportedBy} · {lga?.name} LGA · Reported{' '}
                      <span className="font-mono-tabular">{n.reportedAt}</span> ·{' '}
                      {n.investigationStatus}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedCase(n)}
                    className="min-h-[36px] rounded-xl bg-[#0B5D34] px-3.5 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
                  >
                    Investigate Case
                  </button>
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
            onUpdateCase={onUpdateSurveillanceCase}
            onClose={() => setSelectedCase(null)}
          />
        )}
      </div>
    );
  }

  // Case Investigation Queue ('admin_surveillance')
  if (currentScreen === 'admin_surveillance') {
    const filtered = filterSurveillanceNotifications(state.surveillanceNotifications, {
      classification: filterClass,
      investigationStatus: filterStatus,
      search,
    });

    return (
      <div className="space-y-5">
        <div>
          <h2 className="font-display text-lg font-bold">
            NCDC Case Investigation &amp; Outbreak Response Queue
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Open any notification to inspect laboratory confirmation, reporting history, and
            originating facility context.
          </p>
        </div>

        {hasSampleSurveillance && (
          <SampleDataNotice scopeLabel="NCDC Case Investigation" />
        )}

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7C72]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, disease, or facility"
              className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] pl-9 pr-3 text-xs"
            />
          </div>
          <select
            aria-label="Filter case classification"
            value={filterClass}
            onChange={(e) => setFilterClass(e.target.value)}
            className="min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
          >
            <option value="All">All Classifications</option>
            <option value="Suspected">Suspected Only</option>
            <option value="Confirmed">Confirmed Only</option>
            <option value="Probable">Probable</option>
            <option value="Ruled Out">Ruled Out</option>
          </select>
          <select
            aria-label="Filter investigation status"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
          >
            <option value="All">All Investigation Statuses</option>
            <option value="Pending Investigation">Pending Investigation</option>
            <option value="Under Investigation">Under Investigation</option>
            <option value="Sample Collected">Sample Collected</option>
            <option value="Closed">Closed</option>
          </select>
        </div>

        <div className="space-y-2.5">
          {filtered.map((n) => {
            const fac = getFacilityById(state, n.facilityId);
            const lga = getLgaById(state, n.lgaId);
            const st = getStateById(state, n.stateId);
            return (
              <div
                key={n.id}
                className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
                      {n.id}
                    </span>
                    <span className="font-display text-sm font-bold">{n.disease}</span>
                    <ClassificationText classification={n.caseClassification} />
                  </div>
                  <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                    {fac?.name || n.reportedBy} · {lga?.name} LGA, {st?.name} · Reported{' '}
                    <span className="font-mono-tabular">{n.reportedAt}</span> ·{' '}
                    <strong>{n.confirmationStatus}</strong> · {n.investigationStatus}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCase(n)}
                  className="min-h-[38px] rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
                >
                  Open Investigation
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

  // Default: NCDC National Surveillance Overview ('home')
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-[#13221A] dark:text-[#EAF2ED]">
            Nigeria Centre for Disease Control · Surveillance Overview
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            National IDSR early-warning monitoring, suspected &amp; confirmed case distribution,
            and case investigation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('admin_geo')}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
        >
          <Activity className="h-4 w-4" />
          Geographical Drill-Down
        </button>
      </div>

      {hasSampleSurveillance && (
        <SampleDataNotice scopeLabel="NCDC National Surveillance" />
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Total Notifications" value={national.totalNotifications} />
        <StatTile label="Suspected Cases" value={national.suspectedCases} tone="warn" />
        <StatTile label="Confirmed Cases" value={national.confirmedCases} tone="alert" />
        <StatTile label="Pending Investigations" value={national.pendingInvestigations} />
        <StatTile label="Closed Cases" value={national.closedCases} />
        <StatTile
          label="Active Alerts"
          value={national.newAlerts}
          tone={national.newAlerts > 0 ? 'alert' : 'default'}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <TrendBarChart
          title="Disease Distribution (Reported Notifications)"
          items={diseaseDist.length > 0 ? diseaseDist : [{ label: 'None', value: 0 }]}
        />

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Priority Active Alerts
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('admin_surveillance')}
              className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
            >
              Open investigation queue
            </button>
          </div>

          <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
            {state.surveillanceNotifications
              .filter((n) => n.investigationStatus !== 'Closed')
              .slice(0, 5)
              .map((n) => {
                const fac = getFacilityById(state, n.facilityId);
                const lga = getLgaById(state, n.lgaId);
                const st = getStateById(state, n.stateId);
                return (
                  <div
                    key={n.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-1.5 font-bold">
                        <ShieldAlert
                          className={`h-3.5 w-3.5 ${
                            n.caseClassification === 'Confirmed'
                              ? 'text-[#C62828] dark:text-rose-400'
                              : 'text-[#8A5A00] dark:text-amber-300'
                          }`}
                        />
                        <span>{n.disease}</span>
                      </div>
                      <div className="text-[#5D6E64] dark:text-[#98AEA1]">
                        {fac?.name || n.reportedBy} · {lga?.name}, {st?.name} ·{' '}
                        <ClassificationText classification={n.caseClassification} />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedCase(n)}
                      className="min-h-[34px] rounded-lg border border-[#0B5D34] px-3 font-semibold text-[#0B5D34] dark:text-[#39C27A] whitespace-nowrap"
                    >
                      Investigate
                    </button>
                  </div>
                );
              })}
          </div>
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
};
