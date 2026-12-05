import React from 'react';
import { Building2, Users } from 'lucide-react';
import { ROLE_LABELS } from '../../data/initialData';
import {
  CareSyncState,
  ScreenRoute,
  StaffStatus,
} from '../../types/caresync';
import {
  getActiveAdminAccount,
  getFacilityById,
  getFacilityMetrics,
  getFacilityTypeDisplay,
} from '../../utils/adminSelectors';
import { SampleDataNotice, StatTile, TrendBarChart } from './AdminSharedPrimitives';

interface FacilityAdminDashboardProps {
  state: CareSyncState;
  currentScreen: ScreenRoute;
  overrideFacilityId?: string;
  onNavigate: (route: ScreenRoute, reset?: boolean) => void;
  onSetStaffStatus: (staffId: string, status: StaffStatus) => void;
}

export const FacilityAdminDashboard: React.FC<FacilityAdminDashboardProps> = ({
  state,
  currentScreen,
  overrideFacilityId,
  onNavigate,
  onSetStaffStatus,
}) => {
  const adminAccount = getActiveAdminAccount(state);
  const assignedFacId =
    overrideFacilityId ||
    adminAccount?.assignedFacilityId ||
    (state.position === 'creator' ? state.facilityConfig.facilityId : undefined);
  const assignedFac = getFacilityById(state, assignedFacId);

  if (!assignedFac) {
    return (
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 space-y-2 max-w-2xl">
        <h2 className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
          No Facility Assigned
        </h2>
        <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          This Facility Administrator account is not currently assigned to a registered healthcare
          facility. Contact your Supreme Administrator to assign a facility scope.
        </p>
      </div>
    );
  }

  const metrics = getFacilityMetrics(state, assignedFac);
  const showSampleNotice = metrics.isSampleData;
  const facStaff = state.staffList.filter(
    (s) => s.facilityId === assignedFac.id || s.fac === assignedFac.name
  );

  if (currentScreen === 'admin_accounts' || currentScreen === 'stf') {
    return (
      <div className="space-y-4 max-w-4xl">
        <div>
          <h2 className="font-display text-lg font-bold">
            Facility Staff Governance · {assignedFac.name}
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Review active clinical accounts assigned to your healthcare facility.
          </p>
        </div>

        <div className="space-y-2.5">
          {facStaff.length === 0 ? (
            <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              No clinical staff accounts are assigned to {assignedFac.name} yet.
            </div>
          ) : (
            facStaff.map((s) => (
              <div
                key={s.id}
                className="flex flex-col gap-3 rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <div className="font-display text-sm font-bold">{s.name}</div>
                  <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                    {ROLE_LABELS[s.role]} · <span className="font-mono-tabular">{s.id}</span> ·{' '}
                    <span className="font-mono-tabular">@{s.username}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs font-bold ${
                      s.status === 'Active'
                        ? 'text-[#0B5D34] dark:text-[#39C27A]'
                        : 'text-[#C62828] dark:text-rose-400'
                    }`}
                  >
                    {s.status}
                  </span>
                  {s.status === 'Active' ? (
                    <button
                      type="button"
                      onClick={() => onSetStaffStatus(s.id, 'Blocked')}
                      className="min-h-[36px] rounded-xl bg-[#C62828] px-3 text-xs font-bold text-white"
                    >
                      Block
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSetStaffStatus(s.id, 'Active')}
                      className="min-h-[36px] rounded-xl border border-[#0B5D34] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]"
                    >
                      Restore
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold">
            Facility Administration · {assignedFac.name}
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            {getFacilityTypeDisplay(assignedFac)} · {assignedFac.lga} LGA,{' '}
            {assignedFac.stateName}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('admin_accounts')}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
        >
          <Users className="h-4 w-4" />
          Manage Facility Staff ({facStaff.length})
        </button>
      </div>

      {showSampleNotice && <SampleDataNotice scopeLabel={assignedFac.name} />}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Patients Registered" value={metrics.patientsRegistered} />
        <StatTile label="Clinical Encounters" value={metrics.clinicalEncounters} />
        <StatTile label="OPD Visits" value={metrics.opdVisits} />
        <StatTile label="ANC Visits" value={metrics.ancVisits} />
        <StatTile label="Immunisations" value={metrics.immunizations} />
        <StatTile
          label="Active Staff"
          value={facStaff.filter((s) => s.status === 'Active').length}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <TrendBarChart
          title="Facility Monthly OPD Trend"
          items={metrics.monthlyTrend.map((m) => ({ label: m.label, value: m.opd }))}
        />
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            <Building2 className="h-4 w-4" />
            Registered Facility Profile
          </div>
          <div>
            <strong>Facility Code:</strong>{' '}
            <span className="font-mono-tabular">{assignedFac.code}</span>
          </div>
          <div>
            <strong>Ward:</strong> {assignedFac.ward}
          </div>
          <div>
            <strong>Address:</strong> {assignedFac.address}
          </div>
          <div>
            <strong>Operational Status:</strong> {assignedFac.status}
          </div>
        </div>
      </div>
    </div>
  );
};
