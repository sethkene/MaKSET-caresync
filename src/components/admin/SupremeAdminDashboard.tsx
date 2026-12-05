import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Building2,
  Eye,
  MapPin,
  RotateCcw,
  Settings,
  ShieldCheck,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
} from 'lucide-react';
import { ROLE_LABELS } from '../../data/initialData';
import {
  AdminAccount,
  AdminRole,
  AdminViewContext,
  CareSyncState,
  Facility,
  FacilityConfig,
  FacilityStatus,
  ScreenRoute,
  StaffStatus,
  SurveillanceCaseClassification,
  SurveillanceNotification,
  InvestigationStatus,
} from '../../types/caresync';
import {
  DateRangeFilter,
  filterSurveillanceNotifications,
  getFacilityById,
  getFacilityMetrics,
  getLgaById,
  getNationalSummary,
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
import { FacilityAdminDashboard } from './FacilityAdminDashboard';
import { FacilityManagementView } from './FacilityManagementView';
import { FacilityPreviewDashboard } from './FacilityPreviewDashboard';
import { FmohAdminDashboard } from './FmohAdminDashboard';
import { LgaAdminDashboard } from './LgaAdminDashboard';
import { NcdcAdminDashboard } from './NcdcAdminDashboard';
import { StateAdminDashboard } from './StateAdminDashboard';
import { SupremeAdminProfileView } from './SupremeAdminProfileView';

interface SupremeAdminDashboardProps {
  state: CareSyncState;
  currentScreen: ScreenRoute;
  onNavigate: (route: ScreenRoute, reset?: boolean) => void;
  onOpenFacilityPreview: (facilityId: string) => void;
  onCloseFacilityPreview: () => void;
  onOpenAdminViewContext: (context: AdminViewContext) => void;
  onNavigateAdminViewContext: (subScreen: ScreenRoute) => void;
  onCloseAdminViewContext: () => void;
  onOpenFacilityInLgaPreview: (facilityId: string) => void;
  onCloseFacilityInLgaPreview: () => void;
  onCreateFacility: (
    payload: Omit<Facility, 'id' | 'isSample'>
  ) =>
    | Promise<{ ok: true } | { ok: false; error: string } | void>
    | ({ ok: true } | { ok: false; error: string } | void);
  onUpdateFacility: (facilityId: string, updates: Partial<Facility>) => void;
  onChangeFacilityStatus: (facilityId: string, status: FacilityStatus) => void;
  onCreateAdminAccount: (payload: Omit<AdminAccount, 'id' | 'createdAt' | 'status'>) => void;
  onSetAdminStatus: (adminId: string, status: StaffStatus) => void;
  onSetStaffStatus: (staffId: string, status: StaffStatus) => void;
  onBindDeviceFacility: (config: Omit<FacilityConfig, 'configured'>) => void;
  onClearDeviceFacility: () => void;
  onToggleNinGate: () => void;
  onToggleMute: () => void;
  onUpdateSurveillanceCase: (
    id: string,
    updates: {
      caseClassification?: SurveillanceCaseClassification;
      investigationStatus?: InvestigationStatus;
      confirmationStatus?: SurveillanceNotification['confirmationStatus'];
      note?: string;
    }
  ) => void;
  onResetDemoData: () => void;
  onToast: (msg: string) => void;
}

export const SupremeAdminDashboard: React.FC<SupremeAdminDashboardProps> = ({
  state,
  currentScreen,
  onNavigate,
  onOpenFacilityPreview,
  onCloseFacilityPreview,
  onOpenAdminViewContext,
  onNavigateAdminViewContext,
  onCloseAdminViewContext,
  onOpenFacilityInLgaPreview,
  onCloseFacilityInLgaPreview,
  onCreateFacility,
  onUpdateFacility,
  onChangeFacilityStatus,
  onCreateAdminAccount,
  onSetAdminStatus,
  onSetStaffStatus,
  onBindDeviceFacility,
  onClearDeviceFacility,
  onToggleNinGate,
  onToggleMute,
  onUpdateSurveillanceCase,
  onResetDemoData,
  onToast,
}) => {
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [selectedGeoStateId, setSelectedGeoStateId] = useState<string>(
    state.states[0]?.id || 'state-bauchi'
  );
  const [geoSearch, setGeoSearch] = useState('');
  const [selectedCase, setSelectedCase] = useState<SurveillanceNotification | null>(null);
  const [survFilterClass, setSurvFilterClass] = useState<string>('All');
  const [quickPreviewFacId, setQuickPreviewFacId] = useState<string>(
    state.facilities[0]?.id || ''
  );

  // Admin account creation form
  const [accName, setAccName] = useState('');
  const [accUsername, setAccUsername] = useState('');
  const [accEmail, setAccEmail] = useState('');
  const [accPassword, setAccPassword] = useState('');
  const [accRole, setAccRole] = useState<AdminRole>('lga_admin');
  const [accStateId, setAccStateId] = useState(state.states[0]?.id || 'state-bauchi');
  const [accLgaId, setAccLgaId] = useState(
    state.lgas.find((l) => l.stateId === (state.states[0]?.id || 'state-bauchi'))?.id || ''
  );
  const [accFacilityId, setAccFacilityId] = useState(state.facilities[0]?.id || '');

  // Facility staff governance filter
  const [staffFacFilter, setStaffFacFilter] = useState<string>(
    state.facilities[0]?.id || ''
  );

  // Device binding selector in settings
  const [bindFacId, setBindFacId] = useState<string>(
    state.facilityConfig.facilityId || state.facilities[0]?.id || ''
  );

  const national = useMemo(() => getNationalSummary(state, dateRange), [dateRange, state]);

  if (currentScreen === 'admin_profile') {
    return (
      <SupremeAdminProfileView
        state={state}
        onOpenSupremeOverview={() => onNavigate('home', true)}
        onOpenAdminDashboard={onOpenAdminViewContext}
      />
    );
  }

  if (currentScreen === 'admin_role_preview' && state.adminViewContext) {
    const ctx = state.adminViewContext;
    const targetState = getStateById(state, ctx.stateId);
    const targetLga = getLgaById(state, ctx.lgaId);
    const targetFac = getFacilityById(state, ctx.facilityId);

    const viewScopeLabel =
      ctx.role === 'ncdc_admin'
        ? 'NCDC Surveillance Administration (National)'
        : ctx.role === 'fmoh_admin'
          ? 'Federal Ministry of Health (National)'
          : ctx.role === 'state_admin'
            ? `State Administration · ${targetState?.name || 'Selected State'}`
            : ctx.role === 'lga_admin'
              ? `LGA Administration · ${targetLga?.name || 'Selected'} LGA`
              : ctx.role === 'facility_admin'
                ? `Facility Administration · ${targetFac?.name || 'Selected Facility'}`
                : 'Supreme Admin Governance';

    const subTabs: Array<{ route: ScreenRoute; label: string }> =
      ctx.role === 'ncdc_admin'
        ? [
            { route: 'home', label: 'Surveillance' },
            { route: 'admin_geo', label: 'Geography' },
            { route: 'admin_surveillance', label: 'Investigations' },
          ]
        : ctx.role === 'fmoh_admin'
          ? [
              { route: 'home', label: 'National Overview' },
              { route: 'admin_geo', label: 'State Breakdown' },
              { route: 'admin_facilities', label: 'Comparisons' },
            ]
          : ctx.role === 'state_admin'
            ? [
                { route: 'home', label: 'State Overview' },
                { route: 'admin_geo', label: 'LGAs' },
                { route: 'admin_surveillance', label: 'Surveillance' },
              ]
            : ctx.role === 'lga_admin'
              ? [
                  { route: 'home', label: 'LGA Overview' },
                  { route: 'admin_facilities', label: 'Facilities' },
                  { route: 'admin_surveillance', label: 'Surveillance' },
                ]
              : ctx.role === 'facility_admin'
                ? [
                    { route: 'home', label: 'Facility Overview' },
                    { route: 'admin_accounts', label: 'Facility Staff' },
                  ]
                : [];

    return (
      <div className="space-y-5">
        <div className="rounded-2xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
                <UserCog className="h-4 w-4 shrink-0" />
                <span>
                  Signed-in identity: Supreme Admin ({state.staffName} · {state.staffId})
                </span>
              </div>
              <div className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                Current view: {viewScopeLabel}
              </div>
            </div>

            <button
              type="button"
              onClick={onCloseAdminViewContext}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Supreme Admin Profile
            </button>
          </div>

          {subTabs.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-[#C6DED0] dark:border-[#254434] pt-3">
              <span className="text-[11px] font-semibold text-[#4C6155] dark:text-[#98AEA1] mr-1">
                Dashboard sections:
              </span>
              {subTabs.map((tab) => {
                const active =
                  ctx.subScreen === tab.route ||
                  (ctx.subScreen === 'admin_facility_preview' && tab.route === 'admin_facilities');
                return (
                  <button
                    key={tab.route}
                    type="button"
                    onClick={() => onNavigateAdminViewContext(tab.route)}
                    className={`min-h-[34px] rounded-xl border px-3 text-xs font-semibold transition ${
                      active
                        ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                        : 'border-[#C6DED0] dark:border-[#26382E] bg-white dark:bg-[#15221B] text-[#13221A] dark:text-[#EAF2ED] hover:border-[#0B5D34]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {ctx.role === 'ncdc_admin' && (
          <NcdcAdminDashboard
            state={state}
            currentScreen={ctx.subScreen}
            onNavigate={(r) => onNavigateAdminViewContext(r)}
            onUpdateSurveillanceCase={onUpdateSurveillanceCase}
          />
        )}

        {ctx.role === 'fmoh_admin' && (
          <FmohAdminDashboard
            state={state}
            currentScreen={ctx.subScreen}
            onNavigate={(r) => onNavigateAdminViewContext(r)}
          />
        )}

        {ctx.role === 'state_admin' && (
          <StateAdminDashboard
            key={ctx.stateId || 'state-default'}
            state={state}
            currentScreen={ctx.subScreen}
            overrideStateId={ctx.stateId}
            onNavigate={(r) => onNavigateAdminViewContext(r)}
            onUpdateSurveillanceCase={onUpdateSurveillanceCase}
          />
        )}

        {ctx.role === 'lga_admin' && (
          <LgaAdminDashboard
            key={ctx.lgaId || 'lga-default'}
            state={state}
            currentScreen={ctx.subScreen}
            overrideLgaId={ctx.lgaId}
            onNavigate={(r) => onNavigateAdminViewContext(r)}
            onOpenFacilityPreview={onOpenFacilityInLgaPreview}
            onCloseFacilityPreview={onCloseFacilityInLgaPreview}
            onUpdateSurveillanceCase={onUpdateSurveillanceCase}
          />
        )}

        {ctx.role === 'facility_admin' && (
          <FacilityAdminDashboard
            key={ctx.facilityId || 'fac-default'}
            state={state}
            currentScreen={ctx.subScreen}
            overrideFacilityId={ctx.facilityId}
            onNavigate={(r) => onNavigateAdminViewContext(r)}
            onSetStaffStatus={onSetStaffStatus}
          />
        )}
      </div>
    );
  }

  const activePreviewFacility = getFacilityById(state, state.viewingFacilityId);
  if (currentScreen === 'admin_facility_preview' && activePreviewFacility) {
    return (
      <FacilityPreviewDashboard
        state={state}
        facility={activePreviewFacility}
        returnLabel="Return to Global Admin Dashboard"
        allowFacilitySwitcher
        onSelectFacility={onOpenFacilityPreview}
        onReturnToAdminDashboard={onCloseFacilityPreview}
      />
    );
  }

  if (currentScreen === 'admin_facilities') {
    return (
      <FacilityManagementView
        state={state}
        onCreateFacility={onCreateFacility}
        onUpdateFacility={onUpdateFacility}
        onChangeFacilityStatus={onChangeFacilityStatus}
        onOpenFacilityDashboard={onOpenFacilityPreview}
        onToast={onToast}
      />
    );
  }

  if (currentScreen === 'admin_geo') {
    const chosenState = getStateById(state, selectedGeoStateId) || state.states[0];
    const stateLgas = state.lgas.filter((l) => l.stateId === chosenState?.id);
    const filteredStates = state.states.filter((s) =>
      `${s.name} ${s.zone} ${s.code}`.toLowerCase().includes(geoSearch.trim().toLowerCase())
    );

    return (
      <div className="space-y-5">
        <SampleDataNotice scopeLabel="State & LGA Administration" />

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-5 rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold">
                States ({filteredStates.length})
              </h2>
              <input
                type="text"
                value={geoSearch}
                onChange={(e) => setGeoSearch(e.target.value)}
                placeholder="Filter states"
                className="w-36 min-h-[36px] rounded-lg border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-2.5 text-xs"
              />
            </div>

            <div className="max-h-[540px] overflow-y-auto divide-y divide-[#EEF3F0] dark:divide-[#223229]">
              {filteredStates.map((st) => {
                const stSummary = getStateSummary(state, st.id, dateRange);
                const selected = chosenState?.id === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setSelectedGeoStateId(st.id)}
                    className={`flex w-full items-center justify-between px-3 py-2.5 text-left text-xs transition ${
                      selected
                        ? 'bg-[#E6F3EC] text-[#0B5D34] dark:bg-[#1B3326] dark:text-[#39C27A] rounded-lg'
                        : 'hover:bg-[#F7FAF8] dark:hover:bg-[#192820]'
                    }`}
                  >
                    <div>
                      <div className="font-bold">{st.name}</div>
                      <div className="text-[11px] opacity-80">
                        {st.zone} · {stSummary.totalStateLgaCount} LGAs
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="font-bold">{stSummary.facilityCount} facilities</div>
                      <div className="text-[11px] opacity-80">
                        {stSummary.opdVisits.toLocaleString()} OPD
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-7 space-y-4">
            {chosenState && (
              <>
                <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
                        {chosenState.name}
                      </h3>
                      <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                        {chosenState.zone} · Code {chosenState.code} · {stateLgas.length} Local
                        Government Areas
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('admin_facilities')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#0B5D34] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]"
                    >
                      Register Facility in {chosenState.code}
                    </button>
                  </div>

                  <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
                    {stateLgas.map((lga) => {
                      const lgaFacilities = state.facilities.filter((f) => f.lgaId === lga.id);
                      const lgaOpd = lgaFacilities.reduce(
                        (sum, f) => sum + getFacilityMetrics(state, f, dateRange).opdVisits,
                        0
                      );
                      return (
                        <div
                          key={lga.id}
                          className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between text-xs"
                        >
                          <div>
                            <div className="font-bold text-[#13221A] dark:text-[#EAF2ED]">
                              {lga.name} LGA
                            </div>
                            <div className="text-[#5D6E64] dark:text-[#98AEA1] font-mono-tabular">
                              Code {lga.code} · {lgaFacilities.length} registered{' '}
                              {lgaFacilities.length === 1 ? 'facility' : 'facilities'}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="tabular-nums font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                              {lgaOpd.toLocaleString()} OPD
                            </span>
                            {lgaFacilities.map((fac) => (
                              <button
                                key={fac.id}
                                type="button"
                                onClick={() => onOpenFacilityPreview(fac.id)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#D9E3DD] dark:border-[#26382E] px-2.5 text-[11px] font-semibold hover:border-[#0B5D34]"
                              >
                                <Eye className="h-3 w-3" />
                                {fac.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (currentScreen === 'admin_accounts') {
    const accLgas = state.lgas.filter((l) => l.stateId === accStateId);
    const staffFac = getFacilityById(state, staffFacFilter);
    const facStaff = state.staffList.filter(
      (s) => s.facilityId === staffFacFilter || (staffFac && s.fac === staffFac.name)
    );

    const handleCreateAccount = (e: React.FormEvent) => {
      e.preventDefault();
      if (!accName.trim() || !accUsername.trim() || !accPassword.trim()) {
        onToast('Enter full name, username, and password');
        return;
      }
      onCreateAdminAccount({
        name: accName.trim(),
        username: accUsername.trim().toLowerCase(),
        email: accEmail.trim() || `${accUsername.trim().toLowerCase()}@makset.gov.ng`,
        password: accPassword.trim(),
        role: accRole,
        assignedStateId:
          accRole === 'lga_admin' || accRole === 'state_admin' || accRole === 'facility_admin'
            ? accStateId
            : undefined,
        assignedLgaId:
          accRole === 'lga_admin' || accRole === 'facility_admin' ? accLgaId : undefined,
        assignedFacilityId: accRole === 'facility_admin' ? accFacilityId : undefined,
      });
      setAccName('');
      setAccUsername('');
      setAccEmail('');
      setAccPassword('');
    };

    return (
      <div className="space-y-6">
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-bold">
                Administrative Accounts ({state.adminAccounts.length})
              </h2>
              <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Manage Supreme, Federal Ministry, NCDC, State, LGA, and Facility administrative
                scopes in local state.
              </p>
            </div>
          </div>

          <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
            {state.adminAccounts.map((acc) => {
              const scopeSt = getStateById(state, acc.assignedStateId);
              const scopeLga = getLgaById(state, acc.assignedLgaId);
              const scopeFac = getFacilityById(state, acc.assignedFacilityId);
              const scopeLabel =
                acc.role === 'facility_admin'
                  ? scopeFac?.name || 'Assigned Facility'
                  : acc.role === 'lga_admin'
                    ? `${scopeLga?.name || 'Assigned'} LGA, ${scopeSt?.name || ''}`
                    : acc.role === 'state_admin'
                      ? scopeSt?.name || 'Assigned State'
                      : 'National Scope';

              return (
                <div
                  key={acc.id}
                  className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="font-display text-sm font-bold text-[#13221A] dark:text-[#EAF2ED]">
                      {acc.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                      <span className="font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                        {ROLE_LABELS[acc.role]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">@{acc.username}</span>
                      <span aria-hidden="true">·</span>
                      <span>{scopeLabel}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-xs font-bold ${
                        acc.status === 'Active'
                          ? 'text-[#0B5D34] dark:text-[#39C27A]'
                          : 'text-[#C62828] dark:text-rose-400'
                      }`}
                    >
                      {acc.status}
                    </span>
                    {acc.id !== state.staffId && (
                      <>
                        {acc.status === 'Active' ? (
                          <button
                            type="button"
                            onClick={() => onSetAdminStatus(acc.id, 'Suspended')}
                            className="min-h-[36px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#C62828]"
                          >
                            Suspend
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSetAdminStatus(acc.id, 'Active')}
                            className="min-h-[36px] rounded-xl border border-[#0B5D34] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]"
                          >
                            Activate
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <form
          onSubmit={handleCreateAccount}
          className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4"
        >
          <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            <UserPlus className="h-4 w-4" />
            Provision Administrative Account (Frontend Demonstration)
          </h3>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Full Name
              </label>
              <input
                type="text"
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                placeholder="e.g. Dr. Fatima Bello"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Username
              </label>
              <input
                type="text"
                value={accUsername}
                onChange={(e) => setAccUsername(e.target.value)}
                placeholder="e.g. lga.misau"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Email
              </label>
              <input
                type="email"
                value={accEmail}
                onChange={(e) => setAccEmail(e.target.value)}
                placeholder="admin@makset.gov.ng"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Temporary Password
              </label>
              <input
                type="password"
                value={accPassword}
                onChange={(e) => setAccPassword(e.target.value)}
                placeholder="Set initial password"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Administrative Role
              </label>
              <select
                value={accRole}
                onChange={(e) => setAccRole(e.target.value as AdminRole)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              >
                <option value="lga_admin">LGA Administrator (lga_admin)</option>
                <option value="state_admin">State Administrator (state_admin)</option>
                <option value="fmoh_admin">Federal Ministry of Health (fmoh_admin)</option>
                <option value="ncdc_admin">NCDC Surveillance (ncdc_admin)</option>
                <option value="facility_admin">Facility Admin (facility_admin)</option>
                <option value="supreme_admin">Supreme Admin (supreme_admin)</option>
              </select>
            </div>

            {(accRole === 'state_admin' ||
              accRole === 'lga_admin' ||
              accRole === 'facility_admin') && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Assigned State
                </label>
                <select
                  value={accStateId}
                  onChange={(e) => {
                    setAccStateId(e.target.value);
                    const first = state.lgas.find((l) => l.stateId === e.target.value);
                    setAccLgaId(first?.id || '');
                  }}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                >
                  {state.states.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(accRole === 'lga_admin' || accRole === 'facility_admin') && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Assigned LGA
                </label>
                <select
                  value={accLgaId}
                  onChange={(e) => setAccLgaId(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                >
                  {accLgas.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {accRole === 'facility_admin' && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Assigned Facility
                </label>
                <select
                  value={accFacilityId}
                  onChange={(e) => setAccFacilityId(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                >
                  {state.facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.lga})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <button
            type="submit"
            className="min-h-[44px] rounded-xl bg-[#0B5D34] px-5 text-sm font-bold text-white hover:bg-[#094D2B]"
          >
            Create Administrative Account
          </button>
        </form>

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-display text-base font-bold">
                Facility Staff &amp; Officer-in-Charge Governance
              </h3>
              <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Review or block facility-level clinical accounts across registered facilities.
              </p>
            </div>
            <select
              aria-label="Filter facility staff"
              value={staffFacFilter}
              onChange={(e) => setStaffFacFilter(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
            >
              {state.facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.lga})
                </option>
              ))}
            </select>
          </div>

          <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
            {facStaff.length === 0 ? (
              <div className="py-4 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                No clinical staff records attached to {staffFac?.name || 'this facility'} yet.
              </div>
            ) : (
              facStaff.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                  <div>
                    <div className="font-bold text-sm text-[#13221A] dark:text-[#EAF2ED]">
                      {s.name}
                    </div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">
                      {ROLE_LABELS[s.role]} · <span className="font-mono-tabular">{s.id}</span> ·{' '}
                      <span className="font-mono-tabular">@{s.username}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-bold ${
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
                        className="min-h-[34px] rounded-lg bg-[#C62828] px-3 text-xs font-bold text-white"
                      >
                        Block
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSetStaffStatus(s.id, 'Active')}
                        className="min-h-[34px] rounded-lg border border-[#0B5D34] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]"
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
      </div>
    );
  }

  if (currentScreen === 'admin_surveillance') {
    const filtered = filterSurveillanceNotifications(state.surveillanceNotifications, {
      classification: survFilterClass,
    });

    return (
      <div className="space-y-5">
        <SampleDataNotice scopeLabel="National Surveillance Overview" />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(['All', 'Suspected', 'Confirmed', 'Probable', 'Ruled Out'] as const).map((cls) => (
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
          </div>
        </div>

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#D9E3DD] dark:border-[#24352B] text-[#5D6E64] dark:text-[#98AEA1]">
                <th className="p-3.5 font-semibold">Notification ID</th>
                <th className="p-3.5 font-semibold">Disease / Condition</th>
                <th className="p-3.5 font-semibold">Facility &amp; Geography</th>
                <th className="p-3.5 font-semibold">Classification</th>
                <th className="p-3.5 font-semibold">Investigation</th>
                <th className="p-3.5 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
              {filtered.map((n) => {
                const fac = getFacilityById(state, n.facilityId);
                const lga = getLgaById(state, n.lgaId);
                const st = getStateById(state, n.stateId);
                return (
                  <tr key={n.id} className="hover:bg-[#F7FAF8] dark:hover:bg-[#192820]">
                    <td className="p-3.5 font-mono-tabular font-semibold">{n.id}</td>
                    <td className="p-3.5 font-semibold text-[#13221A] dark:text-[#EAF2ED]">
                      {n.disease}
                    </td>
                    <td className="p-3.5 text-[#5D6E64] dark:text-[#98AEA1]">
                      {fac?.name || n.reportedBy} · {lga?.name}, {st?.name}
                    </td>
                    <td className="p-3.5">
                      <ClassificationText classification={n.caseClassification} />
                    </td>
                    <td className="p-3.5">{n.investigationStatus}</td>
                    <td className="p-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedCase(n)}
                        className="min-h-[34px] rounded-lg border border-[#0B5D34] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] whitespace-nowrap"
                      >
                        Investigate
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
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

  if (currentScreen === 'admin_settings') {
    const selectedBindFac = getFacilityById(state, bindFacId);

    return (
      <div className="space-y-5 max-w-3xl">
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
          <div className="flex items-center gap-2 font-display text-base font-bold text-[#0B5D34] dark:text-[#39C27A]">
            <Settings className="h-5 w-5" />
            Device Facility Binding &amp; System Settings
          </div>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Assign which registered facility this physical device represents for local clinical
            staff sign-in.
          </p>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Bound Device Facility
              </label>
              <select
                value={bindFacId}
                onChange={(e) => setBindFacId(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
              >
                {state.facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.lga} LGA, {f.stateName})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!selectedBindFac) return;
                onBindDeviceFacility({
                  facilityId: selectedBindFac.id,
                  code: selectedBindFac.code,
                  name: selectedBindFac.name,
                  type: selectedBindFac.type,
                  lgaId: selectedBindFac.lgaId,
                  lga: selectedBindFac.lga,
                  stateId: selectedBindFac.stateId,
                  stateName: selectedBindFac.stateName,
                  ward: selectedBindFac.ward,
                  address: selectedBindFac.address,
                });
              }}
              className="min-h-[42px] rounded-xl bg-[#0B5D34] px-5 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
            >
              Bind Device Facility
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
          <h3 className="font-display text-sm font-bold">System Controls</h3>
          <div className="flex items-center justify-between border-b border-[#EEF3F0] dark:border-[#223229] pb-3 text-sm">
            <div>
              <div className="font-semibold">Patient NIN Biometric Gate</div>
              <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Require verification prompt before opening gated clinical patient screens
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleNinGate}
              className={`min-h-[36px] rounded-xl px-4 text-xs font-bold ${
                state.ninGateEnabled
                  ? 'bg-[#0B5D34] text-white'
                  : 'border border-[#D9E3DD] dark:border-[#26382E]'
              }`}
            >
              {state.ninGateEnabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="flex items-center justify-between pt-1 text-sm">
            <div>
              <div className="font-semibold">Alert Chimes</div>
              <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Audio notification when lab results, prescriptions, or referrals update
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleMute}
              className={`min-h-[36px] rounded-xl px-4 text-xs font-bold ${
                !state.muteSound
                  ? 'bg-[#0B5D34] text-white'
                  : 'border border-[#D9E3DD] dark:border-[#26382E]'
              }`}
            >
              {state.muteSound ? 'Muted' : 'Active'}
            </button>
          </div>
        </div>

        {state.auditLog.length > 0 && (
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-2">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Recent Administrative Audit Log
            </h3>
            {state.auditLog.slice(0, 10).map((entry, idx) => (
              <div
                key={idx}
                className="border-b border-[#EEF3F0] dark:border-[#223229] pb-1.5 text-xs text-[#5D6E64] dark:text-[#98AEA1] last:border-b-0"
              >
                {entry}
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onClearDeviceFacility}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-4 text-xs font-semibold hover:border-[#0B5D34]"
          >
            <Building2 className="h-4 w-4" />
            Clear Device Facility Assignment
          </button>

          <button
            type="button"
            onClick={onResetDemoData}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-4 text-xs font-semibold hover:border-[#0B5D34]"
          >
            <RotateCcw className="h-4 w-4" />
            Reset All Local Demonstration Data
          </button>
        </div>
      </div>
    );
  }

  // Default: Supreme Admin Global Administration Overview ('home')
  const activeStates = Array.from(new Set(state.facilities.map((f) => f.stateId)))
    .map((id) => getStateById(state, id))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-[#13221A] dark:text-[#EAF2ED]">
            Supreme Admin · Global System Overview
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Central governance across States, Local Government Areas, Healthcare Facilities, and
            Administrative Accounts.
          </p>
        </div>
        <DateRangeSelector value={dateRange} onChange={setDateRange} />
      </div>

      <SampleDataNotice scopeLabel="National System Rollup" />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Active States" value={national.registeredStateCount} sublabel={`${state.states.length} configured`} />
        <StatTile label="Active LGAs" value={national.registeredLgaCount} sublabel={`${state.lgas.length} directory`} />
        <StatTile
          label="Registered Facilities"
          value={national.facilityCount}
          sublabel={`${national.activeFacilityCount} active`}
        />
        <StatTile label="Patients Registered" value={national.patientsRegistered} />
        <StatTile label="Clinical Encounters" value={national.clinicalEncounters} />
        <StatTile
          label="Active Surveillance Alerts"
          value={national.newAlerts}
          tone={national.newAlerts > 0 ? 'alert' : 'default'}
        />
      </div>

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Quick Facility Context Preview
            </h3>
            <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Select any registered facility to inspect its individual dashboard while retaining
              your Supreme Admin identity.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select facility to preview"
              value={quickPreviewFacId}
              onChange={(e) => setQuickPreviewFacId(e.target.value)}
              className="min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-semibold"
            >
              {state.facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} · {f.lga}, {f.stateName}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => quickPreviewFacId && onOpenFacilityPreview(quickPreviewFacId)}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
            >
              <Eye className="h-4 w-4" />
              Preview Facility Dashboard
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 pt-2 border-t border-[#EEF3F0] dark:border-[#223229]">
          <button
            type="button"
            onClick={() => onNavigate('admin_facilities')}
            className="flex min-h-[48px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
          >
            <Building2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
            <span>Register &amp; Manage Facilities</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('admin_geo')}
            className="flex min-h-[48px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
          >
            <MapPin className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
            <span>States &amp; LGAs</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('admin_accounts')}
            className="flex min-h-[48px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
          >
            <UserCheck className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
            <span>Admin Accounts ({state.adminAccounts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('admin_accounts')}
            className="flex min-h-[48px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
          >
            <Users className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
            <span>Facility Staff ({state.staffList.length})</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('admin_surveillance')}
            className="flex min-h-[48px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
          >
            <Activity className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
            <span>Surveillance ({national.totalNotifications})</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('admin_settings')}
            className="flex min-h-[48px] items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34]"
          >
            <ShieldCheck className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
            <span>System Settings</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <TrendBarChart
          title="National OPD Service Volume"
          subtitle="Aggregated across all registered facilities (sample + device live)"
          items={national.monthlyTrend.map((m) => ({ label: m.label, value: m.opd }))}
        />

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              State Activity Summary
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('admin_geo')}
              className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
            >
              View all states
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D9E3DD] dark:border-[#24352B] text-[#5D6E64] dark:text-[#98AEA1]">
                  <th className="py-2 font-semibold">State</th>
                  <th className="py-2 text-right font-semibold">Facilities</th>
                  <th className="py-2 text-right font-semibold">OPD</th>
                  <th className="py-2 text-right font-semibold">ANC</th>
                  <th className="py-2 text-right font-semibold">Reporting</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3F0] dark:divide-[#223229]">
                {activeStates.map((st) => {
                  const sum = getStateSummary(state, st.id, dateRange);
                  return (
                    <tr key={st.id}>
                      <td className="py-2.5 font-semibold">{st.name}</td>
                      <td className="py-2.5 text-right tabular-nums">{sum.facilityCount}</td>
                      <td className="py-2.5 text-right tabular-nums">
                        {sum.opdVisits.toLocaleString()}
                      </td>
                      <td className="py-2.5 text-right tabular-nums">
                        {sum.ancVisits.toLocaleString()}
                      </td>
                      <td className="py-2.5 text-right tabular-nums font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                        {sum.reportingPerformancePct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
