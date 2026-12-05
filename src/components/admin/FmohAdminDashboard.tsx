import React, { useMemo, useState } from 'react';
import { ArrowLeft, BarChart3, Globe2 } from 'lucide-react';
import { CareSyncState, ScreenRoute } from '../../types/caresync';
import {
  DateRangeFilter,
  getLgaSummary,
  getNationalSummary,
  getStateById,
  getStateSummary,
} from '../../utils/adminSelectors';
import {
  DateRangeSelector,
  SampleDataNotice,
  StatTile,
  TrendBarChart,
} from './AdminSharedPrimitives';

interface FmohAdminDashboardProps {
  state: CareSyncState;
  currentScreen: ScreenRoute;
  onNavigate: (route: ScreenRoute, reset?: boolean) => void;
}

export const FmohAdminDashboard: React.FC<FmohAdminDashboardProps> = ({
  state,
  currentScreen,
  onNavigate,
}) => {
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [selectedStateId, setSelectedStateId] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState<'states' | 'lgas' | 'indicators' | 'reporting'>(
    'states'
  );
  const [compareStateFilter, setCompareStateFilter] = useState<string>('All');

  const national = useMemo(() => getNationalSummary(state, dateRange), [dateRange, state]);

  const activeStates = useMemo(() => {
    const ids = Array.from(new Set(state.facilities.map((f) => f.stateId)));
    return ids
      .map((id) => getStateById(state, id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
  }, [state]);

  const activeLgas = useMemo(() => {
    const ids = Array.from(new Set(state.facilities.map((f) => f.lgaId)));
    return state.lgas.filter(
      (l) =>
        ids.includes(l.id) &&
        (compareStateFilter === 'All' || l.stateId === compareStateFilter)
    );
  }, [compareStateFilter, state.facilities, state.lgas]);

  const hasAnySampleFacilities = useMemo(
    () =>
      state.facilities.some((f) =>
        Boolean(state.facilityMetrics[f.id]?.isSampleData ?? f.isSample)
      ),
    [state.facilities, state.facilityMetrics]
  );

  // Comparisons & Reporting Performance interface
  if (currentScreen === 'admin_facilities') {
    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold">
              National Health-Service Comparisons &amp; Reporting Performance
            </h2>
            <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Compare States, LGAs, service indicators, and NHMIS reporting completeness across
              Nigeria.
            </p>
          </div>
          <DateRangeSelector value={dateRange} onChange={setDateRange} />
        </div>

        {hasAnySampleFacilities && (
          <SampleDataNotice scopeLabel="FMoH National Comparison" />
        )}

        <div className="flex flex-wrap gap-2">
          {(
            [
              ['states', 'Compare States'],
              ['lgas', 'Compare LGAs'],
              ['indicators', 'Service Indicators'],
              ['reporting', 'Reporting Performance'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setCompareMode(id)}
              className={`min-h-[38px] rounded-xl border px-3.5 text-xs font-semibold transition ${
                compareMode === id
                  ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                  : 'border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {compareMode === 'states' && (
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D9E3DD] dark:border-[#24352B] text-[#5D6E64] dark:text-[#98AEA1]">
                  <th className="p-3.5 font-semibold">State</th>
                  <th className="p-3.5 text-right font-semibold">Active LGAs</th>
                  <th className="p-3.5 text-right font-semibold">Facilities</th>
                  <th className="p-3.5 text-right font-semibold">OPD</th>
                  <th className="p-3.5 text-right font-semibold">ANC</th>
                  <th className="p-3.5 text-right font-semibold">Immunisations</th>
                  <th className="p-3.5 text-right font-semibold">Maternal / Child</th>
                  <th className="p-3.5 text-right font-semibold">Reporting</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
                {activeStates.map((st) => {
                  const sum = getStateSummary(state, st.id, dateRange);
                  return (
                    <tr key={st.id} className="hover:bg-[#F7FAF8] dark:hover:bg-[#192820]">
                      <td className="p-3.5 font-bold">{st.name}</td>
                      <td className="p-3.5 text-right tabular-nums">{sum.registeredLgaCount}</td>
                      <td className="p-3.5 text-right tabular-nums">{sum.facilityCount}</td>
                      <td className="p-3.5 text-right tabular-nums">
                        {sum.opdVisits.toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right tabular-nums">
                        {sum.ancVisits.toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right tabular-nums">
                        {sum.immunizations.toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right tabular-nums">
                        {sum.maternalHealthVisits.toLocaleString()} /{' '}
                        {sum.childHealthVisits.toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right tabular-nums font-bold text-[#0B5D34] dark:text-[#39C27A]">
                        {sum.reportingPerformancePct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {compareMode === 'lgas' && (
          <div className="space-y-3">
            <div className="flex justify-end">
              <select
                aria-label="Filter LGAs by State"
                value={compareStateFilter}
                onChange={(e) => setCompareStateFilter(e.target.value)}
                className="min-h-[38px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3 text-xs font-semibold"
              >
                <option value="All">All States with Registered LGAs</option>
                {activeStates.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D9E3DD] dark:border-[#24352B] text-[#5D6E64] dark:text-[#98AEA1]">
                    <th className="p-3.5 font-semibold">LGA</th>
                    <th className="p-3.5 font-semibold">State</th>
                    <th className="p-3.5 text-right font-semibold">Facilities</th>
                    <th className="p-3.5 text-right font-semibold">OPD</th>
                    <th className="p-3.5 text-right font-semibold">ANC</th>
                    <th className="p-3.5 text-right font-semibold">Immunisations</th>
                    <th className="p-3.5 text-right font-semibold">Reporting</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
                  {activeLgas.map((lga) => {
                    const st = getStateById(state, lga.stateId);
                    const sum = getLgaSummary(state, lga.id, dateRange);
                    return (
                      <tr key={lga.id} className="hover:bg-[#F7FAF8] dark:hover:bg-[#192820]">
                        <td className="p-3.5 font-bold">{lga.name} LGA</td>
                        <td className="p-3.5 text-[#5D6E64] dark:text-[#98AEA1]">{st?.name}</td>
                        <td className="p-3.5 text-right tabular-nums">{sum.facilityCount}</td>
                        <td className="p-3.5 text-right tabular-nums">
                          {sum.opdVisits.toLocaleString()}
                        </td>
                        <td className="p-3.5 text-right tabular-nums">
                          {sum.ancVisits.toLocaleString()}
                        </td>
                        <td className="p-3.5 text-right tabular-nums">
                          {sum.immunizations.toLocaleString()}
                        </td>
                        <td className="p-3.5 text-right tabular-nums font-bold text-[#0B5D34] dark:text-[#39C27A]">
                          {sum.reportingPerformancePct}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {compareMode === 'indicators' && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <TrendBarChart
              title="National OPD vs ANC Service Volume"
              items={national.monthlyTrend.map((m) => ({ label: m.label, value: m.opd }))}
            />
            <TrendBarChart
              title="National Immunisation Volume"
              items={national.monthlyTrend.map((m) => ({ label: m.label, value: m.imm }))}
            />
          </div>
        )}

        {compareMode === 'reporting' && (
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              State NHMIS Reporting Performance
            </h3>
            <div className="space-y-3">
              {activeStates.map((st) => {
                const sum = getStateSummary(state, st.id, dateRange);
                return (
                  <div key={st.id} className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold">
                      <span>
                        {st.name} ({sum.registeredLgaCount} active LGAs)
                      </span>
                      <span className="tabular-nums text-[#0B5D34] dark:text-[#39C27A]">
                        {sum.reportingPerformancePct}%
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#E7EFEA] dark:bg-[#223229]">
                      <div
                        className="h-full rounded-full bg-[#0B5D34] dark:bg-[#2EB872]"
                        style={{ width: `${sum.reportingPerformancePct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  // State Breakdown & LGA-by-LGA Drilldown (NO individual facility browsing)
  if (currentScreen === 'admin_geo') {
    if (selectedStateId) {
      const chosenState = getStateById(state, selectedStateId);
      const stateSum = getStateSummary(state, selectedStateId, dateRange);
      const stateLgas = state.lgas.filter((l) => l.stateId === selectedStateId);

      return (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 rounded-2xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
                Federal Ministry of Health · State LGA-by-LGA Breakdown
              </div>
              <div className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
                {chosenState?.name}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedStateId(null)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to States Breakdown
            </button>
          </div>

          {state.facilities
            .filter((f) => f.stateId === selectedStateId)
            .some((f) => Boolean(state.facilityMetrics[f.id]?.isSampleData ?? f.isSample)) && (
            <SampleDataNotice scopeLabel={`${chosenState?.name} LGA Breakdown`} />
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            <StatTile label="Active LGAs" value={stateSum.registeredLgaCount} />
            <StatTile label="Registered Facilities" value={stateSum.facilityCount} />
            <StatTile label="OPD Attendance" value={stateSum.opdVisits} />
            <StatTile label="ANC Visits" value={stateSum.ancVisits} />
            <StatTile label="Immunisations" value={stateSum.immunizations} />
            <StatTile
              label="Reporting Rate"
              value={`${stateSum.reportingPerformancePct}%`}
            />
          </div>

          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D9E3DD] dark:border-[#24352B] text-[#5D6E64] dark:text-[#98AEA1]">
                  <th className="p-3.5 font-semibold">Local Government Area</th>
                  <th className="p-3.5 text-right font-semibold">Facilities</th>
                  <th className="p-3.5 text-right font-semibold">Patients</th>
                  <th className="p-3.5 text-right font-semibold">OPD</th>
                  <th className="p-3.5 text-right font-semibold">ANC</th>
                  <th className="p-3.5 text-right font-semibold">Immunisations</th>
                  <th className="p-3.5 text-right font-semibold">Maternal / Child</th>
                  <th className="p-3.5 text-right font-semibold">Reporting</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
                {stateLgas
                  .map((l) => ({ l, sum: getLgaSummary(state, l.id, dateRange) }))
                  .filter((x) => x.sum.facilityCount > 0)
                  .map(({ l, sum }) => (
                    <tr key={l.id}>
                      <td className="p-3.5 font-bold">{l.name} LGA</td>
                      <td className="p-3.5 text-right tabular-nums">{sum.facilityCount}</td>
                      <td className="p-3.5 text-right tabular-nums">
                        {sum.patientsRegistered.toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right tabular-nums">
                        {sum.opdVisits.toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right tabular-nums">
                        {sum.ancVisits.toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right tabular-nums">
                        {sum.immunizations.toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right tabular-nums">
                        {sum.maternalHealthVisits.toLocaleString()} /{' '}
                        {sum.childHealthVisits.toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right tabular-nums font-bold text-[#0B5D34] dark:text-[#39C27A]">
                        {sum.reportingPerformancePct}%
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-5">
        <div>
          <h2 className="font-display text-lg font-bold">
            State Health-Service Breakdown
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Select any registered State to view its LGA-by-LGA health service statistics.
          </p>
        </div>

        {hasAnySampleFacilities && <SampleDataNotice scopeLabel="FMoH State Breakdown" />}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {activeStates.map((st) => {
            const sum = getStateSummary(state, st.id, dateRange);
            return (
              <div
                key={st.id}
                className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 font-display text-base font-bold">
                      <Globe2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                      <span>{st.name}</span>
                    </div>
                    <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1] tabular-nums">
                      {st.zone} · {sum.registeredLgaCount} active LGAs · {sum.facilityCount}{' '}
                      registered facilities
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedStateId(st.id)}
                    className="min-h-[36px] rounded-xl bg-[#0B5D34] px-3.5 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
                  >
                    View LGA Breakdown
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
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">ANC / Imm</div>
                    <div className="font-bold tabular-nums">
                      {sum.ancVisits.toLocaleString()} / {sum.immunizations.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">Reporting</div>
                    <div className="font-bold tabular-nums text-[#0B5D34] dark:text-[#39C27A]">
                      {sum.reportingPerformancePct}%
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

  // Default: Federal Ministry of Health National Overview ('home')
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-[#13221A] dark:text-[#EAF2ED]">
            Federal Ministry of Health · National Service Overview
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            National routine health-service statistics and NHMIS reporting performance across
            registered States and LGAs.
          </p>
        </div>
        <DateRangeSelector value={dateRange} onChange={setDateRange} />
      </div>

      {hasAnySampleFacilities && (
        <SampleDataNotice scopeLabel="National Routine Health Services" />
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Registered States" value={national.registeredStateCount} />
        <StatTile label="Registered LGAs" value={national.registeredLgaCount} />
        <StatTile label="Registered Facilities" value={national.facilityCount} />
        <StatTile label="Registered Patients" value={national.patientsRegistered} />
        <StatTile label="Clinical Encounters" value={national.clinicalEncounters} />
        <StatTile label="National OPD" value={national.opdVisits} />
        <StatTile label="National ANC" value={national.ancVisits} />
        <StatTile label="National Immunisations" value={national.immunizations} />
        <StatTile label="Maternal Healthcare" value={national.maternalHealthVisits} />
        <StatTile label="Child Healthcare" value={national.childHealthVisits} />
        <StatTile
          label="Referrals (Out / In)"
          value={`${national.referralsOut} / ${national.referralsIn}`}
        />
        <StatTile
          label="Lab & Pharmacy"
          value={`${national.labTests} / ${national.pharmacyDispensed}`}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <TrendBarChart
          title="National OPD Service Attendance"
          items={national.monthlyTrend.map((m) => ({ label: m.label, value: m.opd }))}
        />

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              State Health-Service Summary
            </h3>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('admin_geo')}
                className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
              >
                State &amp; LGA Breakdown
              </button>
              <button
                type="button"
                onClick={() => onNavigate('admin_facilities')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Compare
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
            {activeStates.map((st) => {
              const sum = getStateSummary(state, st.id, dateRange);
              return (
                <div
                  key={st.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-bold">{st.name}</div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1] tabular-nums">
                      {sum.registeredLgaCount} LGAs · {sum.opdVisits.toLocaleString()} OPD ·{' '}
                      {sum.ancVisits.toLocaleString()} ANC
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedStateId(st.id);
                      onNavigate('admin_geo');
                    }}
                    className="min-h-[34px] rounded-lg border border-[#0B5D34] px-3 font-semibold text-[#0B5D34] dark:text-[#39C27A]"
                  >
                    LGA Breakdown
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
