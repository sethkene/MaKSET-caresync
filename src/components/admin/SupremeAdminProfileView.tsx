import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Building2,
  Globe2,
  LayoutDashboard,
  MapPin,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { ROLE_LABELS } from '../../data/initialData';
import { AdminViewContext, CareSyncState } from '../../types/caresync';
import { getActiveAdminAccount } from '../../utils/adminSelectors';

interface SupremeAdminProfileViewProps {
  state: CareSyncState;
  onOpenSupremeOverview: () => void;
  onOpenAdminDashboard: (context: AdminViewContext) => void;
}

export const SupremeAdminProfileView: React.FC<SupremeAdminProfileViewProps> = ({
  state,
  onOpenSupremeOverview,
  onOpenAdminDashboard,
}) => {
  const adminAccount = getActiveAdminAccount(state);

  const statesWithFacilities = useMemo(() => {
    const ids = new Set(state.facilities.map((f) => f.stateId));
    const active = state.states.filter((s) => ids.has(s.id));
    const others = state.states.filter((s) => !ids.has(s.id));
    return [...active, ...others];
  }, [state.facilities, state.states]);

  const [selectedStateId, setSelectedStateId] = useState<string>(
    statesWithFacilities[0]?.id || 'state-bauchi'
  );

  const [selectedLgaStateId, setSelectedLgaStateId] = useState<string>(
    statesWithFacilities[0]?.id || 'state-bauchi'
  );

  const lgasInSelectedState = useMemo(() => {
    const all = state.lgas.filter((l) => l.stateId === selectedLgaStateId);
    const activeIds = new Set(state.facilities.map((f) => f.lgaId));
    const active = all.filter((l) => activeIds.has(l.id));
    const others = all.filter((l) => !activeIds.has(l.id));
    return [...active, ...others];
  }, [selectedLgaStateId, state.facilities, state.lgas]);

  const [selectedLgaId, setSelectedLgaId] = useState<string>(
    lgasInSelectedState[0]?.id || 'lga-bau-katagum'
  );

  const [selectedFacilityId, setSelectedFacilityId] = useState<string>(
    state.facilities[0]?.id || 'fac-bau-kat-001'
  );

  const initials = state.staffName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#0B5D34] font-display text-lg font-extrabold text-white">
              {initials || 'SA'}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-xl font-bold text-[#13221A] dark:text-[#EAF2ED]">
                  {state.staffName}
                </h2>
                <span className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
                  · {ROLE_LABELS[state.position]}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                <span className="font-mono-tabular">ID: {state.staffId}</span>
                <span>·</span>
                <span className="font-mono-tabular">
                  @{adminAccount?.username || 'supreme'} (shortcut: admin)
                </span>
                <span>·</span>
                <span>{adminAccount?.email || 'supreme@makset.gov.ng'}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] px-3.5 py-2 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Full National Administrative Authority</span>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <h3 className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
            Administrative Dashboard Access
          </h3>
          <p className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Open the complete administrative dashboard for any tier across the health hierarchy.
            Your signed-in identity remains Supreme Admin throughout without logging out or
            switching accounts.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* 1. Supreme Admin National Dashboard */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                <LayoutDashboard className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                <span>Supreme Admin Dashboard</span>
              </div>
              <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                National administration overview, facility registration, States &amp; LGAs,
                administrative account provisioning, and system settings.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSupremeOverview}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B]"
            >
              <span>Open Supreme Admin Dashboard</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {/* 2. NCDC Admin Dashboard */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                <Activity className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                <span>NCDC Admin Dashboard</span>
              </div>
              <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Complete national IDSR disease surveillance overview, 4-tier geographical drilldown
                (State to LGA to Facility), and Case Investigation queue.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenAdminDashboard({
                  role: 'ncdc_admin',
                  subScreen: 'home',
                })
              }
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B]"
            >
              <span>Open NCDC Dashboard</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {/* 3. Federal Ministry of Health (FMoH) Dashboard */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                <Globe2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                <span>Federal Ministry of Health (FMoH)</span>
              </div>
              <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Complete national routine health-service overview, State-to-LGA breakdowns, and
                State/LGA reporting performance comparisons.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenAdminDashboard({
                  role: 'fmoh_admin',
                  subScreen: 'home',
                })
              }
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B]"
            >
              <span>Open FMoH Dashboard</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {/* 4. State Admin Dashboard */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                <MapPin className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                <span>State Admin Dashboard</span>
              </div>
              <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Select any registered State to open its full State Overview, LGA-by-LGA drilldown,
                and State Surveillance workspace.
              </p>
              <div>
                <label
                  htmlFor="sup_prof_state"
                  className="mb-1 block text-[11px] font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
                >
                  Select Registered State
                </label>
                <select
                  id="sup_prof_state"
                  value={selectedStateId}
                  onChange={(e) => setSelectedStateId(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
                >
                  {statesWithFacilities.map((s) => {
                    const facCount = state.facilities.filter((f) => f.stateId === s.id).length;
                    return (
                      <option key={s.id} value={s.id}>
                        {s.name} ({facCount} registered {facCount === 1 ? 'facility' : 'facilities'})
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenAdminDashboard({
                  role: 'state_admin',
                  subScreen: 'home',
                  stateId: selectedStateId,
                })
              }
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B]"
            >
              <span>Open State Dashboard</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {/* 5. LGA Admin Dashboard */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                <UserCheck className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                <span>LGA Admin Dashboard</span>
              </div>
              <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Select any State and LGA to open its complete LGA overview, facility directory,
                and traceable LGA surveillance.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="sup_prof_lga_state"
                    className="mb-1 block text-[11px] font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
                  >
                    State
                  </label>
                  <select
                    id="sup_prof_lga_state"
                    value={selectedLgaStateId}
                    onChange={(e) => {
                      const nextStateId = e.target.value;
                      setSelectedLgaStateId(nextStateId);
                      const stateLgas = state.lgas.filter((l) => l.stateId === nextStateId);
                      const activeLga = stateLgas.find((l) =>
                        state.facilities.some((f) => f.lgaId === l.id)
                      );
                      setSelectedLgaId(activeLga?.id || stateLgas[0]?.id || '');
                    }}
                    className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
                  >
                    {statesWithFacilities.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="sup_prof_lga"
                    className="mb-1 block text-[11px] font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
                  >
                    Registered LGA
                  </label>
                  <select
                    id="sup_prof_lga"
                    value={selectedLgaId}
                    onChange={(e) => setSelectedLgaId(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
                  >
                    {lgasInSelectedState.map((l) => {
                      const cnt = state.facilities.filter((f) => f.lgaId === l.id).length;
                      return (
                        <option key={l.id} value={l.id}>
                          {l.name} ({cnt} {cnt === 1 ? 'fac' : 'facs'})
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                selectedLgaId &&
                onOpenAdminDashboard({
                  role: 'lga_admin',
                  subScreen: 'home',
                  stateId: selectedLgaStateId,
                  lgaId: selectedLgaId,
                })
              }
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B]"
            >
              <span>Open LGA Dashboard</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {/* 6. Facility Admin Dashboard */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                <Building2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                <span>Facility Admin Dashboard</span>
              </div>
              <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Select any registered facility to open its complete Facility Admin overview and
                clinical staff governance interface.
              </p>
              <div>
                <label
                  htmlFor="sup_prof_fac"
                  className="mb-1 block text-[11px] font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
                >
                  Select Registered Facility
                </label>
                <select
                  id="sup_prof_fac"
                  value={selectedFacilityId}
                  onChange={(e) => setSelectedFacilityId(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
                >
                  {state.facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} · {f.lga}, {f.stateName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                selectedFacilityId &&
                onOpenAdminDashboard({
                  role: 'facility_admin',
                  subScreen: 'home',
                  facilityId: selectedFacilityId,
                })
              }
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B]"
            >
              <span>Open Facility Dashboard</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
