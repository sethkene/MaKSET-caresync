import React from 'react';
import { ArrowLeft, Building2, MapPin, Users } from 'lucide-react';
import { ROLE_LABELS } from '../../data/initialData';
import { CareSyncState, Facility } from '../../types/caresync';
import {
  getFacilityMetrics,
  getFacilityTypeDisplay,
} from '../../utils/adminSelectors';
import { SampleDataNotice, StatTile, TrendBarChart } from './AdminSharedPrimitives';

interface FacilityPreviewDashboardProps {
  state: CareSyncState;
  facility: Facility;
  returnLabel: string;
  allowFacilitySwitcher?: boolean;
  onSelectFacility?: (facilityId: string) => void;
  onReturnToAdminDashboard: () => void;
}

export const FacilityPreviewDashboard: React.FC<FacilityPreviewDashboardProps> = ({
  state,
  facility,
  returnLabel,
  allowFacilitySwitcher = false,
  onSelectFacility,
  onReturnToAdminDashboard,
}) => {
  const metrics = getFacilityMetrics(state, facility);
  const assignedStaff = state.staffList.filter(
    (s) => s.facilityId === facility.id || s.fac === facility.name
  );
  const isLocalDeviceFacility =
    state.facilityConfig.facilityId === facility.id ||
    state.facilityConfig.name === facility.name;
  const facilitySurveillance = state.surveillanceNotifications.filter(
    (n) => n.facilityId === facility.id
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-2xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <div className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Administrative Viewing Context · Identity preserved as {ROLE_LABELS[state.position]} (
            {state.staffName})
          </div>
          <div className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
            Previewing Facility Dashboard: {facility.name}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {allowFacilitySwitcher && onSelectFacility && (
            <select
              aria-label="Switch facility preview"
              value={facility.id}
              onChange={(e) => onSelectFacility(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-white dark:bg-[#15221B] px-3 text-xs font-semibold"
            >
              {state.facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.lga})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={onReturnToAdminDashboard}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            {returnLabel}
          </button>
        </div>
      </div>

      {metrics.isSampleData && <SampleDataNotice scopeLabel={facility.name} />}

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-[#0B5D34] dark:text-[#39C27A]" />
              <h2 className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
                {facility.name}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              <span>{getFacilityTypeDisplay(facility)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{facility.code}</span>
              <span aria-hidden="true">·</span>
              <span>Status: {facility.status}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span>
                {facility.address} · {facility.ward} · {facility.lga} LGA, {facility.stateName}
              </span>
            </div>
          </div>

          {isLocalDeviceFacility && (
            <div className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] tabular-nums">
              Active Local Device Facility · {state.patients.length} local patients
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatTile label="Patients Registered" value={metrics.patientsRegistered} />
          <StatTile label="Clinical Encounters" value={metrics.clinicalEncounters} />
          <StatTile label="OPD Visits" value={metrics.opdVisits} />
          <StatTile label="ANC Visits" value={metrics.ancVisits} />
          <StatTile label="Immunisations" value={metrics.immunizations} />
          <StatTile label="Maternal Health" value={metrics.maternalHealthVisits} />
          <StatTile label="Child Health" value={metrics.childHealthVisits} />
          <StatTile label="Lab Tests" value={metrics.labTests} />
          <StatTile label="Pharmacy Dispensed" value={metrics.pharmacyDispensed} />
          <StatTile
            label="Reporting Timeliness"
            value={`${metrics.reportingPerformancePct}%`}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <TrendBarChart
          title="OPD Attendance Trend"
          subtitle={metrics.periodLabel}
          items={metrics.monthlyTrend.map((m) => ({ label: m.label, value: m.opd }))}
        />

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              <Users className="h-4 w-4" />
              Assigned Staff Accounts ({assignedStaff.length})
            </h3>
            <span className="text-xs text-[#5D6E64] dark:text-[#98AEA1] tabular-nums">
              {assignedStaff.filter((s) => s.status === 'Active').length} active
            </span>
          </div>

          {assignedStaff.length === 0 ? (
            <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] p-4 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              No staff accounts assigned to this facility in local demonstration state yet.
            </div>
          ) : (
            <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
              {assignedStaff.map((s) => (
                <div key={s.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED]">
                      {s.name}
                    </div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">
                      {ROLE_LABELS[s.role]} · <span className="font-mono-tabular">{s.id}</span>
                    </div>
                  </div>
                  <span
                    className={`font-bold ${
                      s.status === 'Active'
                        ? 'text-[#0B5D34] dark:text-[#39C27A]'
                        : 'text-[#C62828] dark:text-rose-400'
                    }`}
                  >
                    {s.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
          Facility Surveillance Notifications ({facilitySurveillance.length})
        </h3>
        {facilitySurveillance.length === 0 ? (
          <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            No notifiable disease alerts reported from {facility.name} in the current dataset.
          </div>
        ) : (
          <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
            {facilitySurveillance.map((cn) => (
              <div
                key={cn.id}
                className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between text-xs"
              >
                <div>
                  <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED]">
                    {cn.disease} · <span className="font-mono-tabular">{cn.id}</span>
                  </div>
                  <div className="text-[#5D6E64] dark:text-[#98AEA1]">
                    Reported {cn.reportedAt} · {cn.symptoms.join(', ')}
                  </div>
                </div>
                <div className="flex items-center gap-3 font-semibold">
                  <span
                    className={
                      cn.caseClassification === 'Confirmed'
                        ? 'text-[#C62828] dark:text-rose-400'
                        : 'text-[#8A5A00] dark:text-amber-300'
                    }
                  >
                    {cn.caseClassification}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{cn.investigationStatus}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
