import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  Camera,
  ChevronLeft,
  ClipboardList,
  FileBarChart2,
  FileSearch,
  Globe2,
  Home,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  Menu,
  Moon,
  MoreHorizontal,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  UserCheck,
  UserCog,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { isAdminRole, ROLE_LABELS } from '../data/initialData';
import { CareSyncState, ScreenRoute } from '../types/caresync';
import {
  getActiveAdminAccount,
  getFacilityById,
  getLgaById,
  getStateById,
} from '../utils/adminSelectors';
import { getTaskCenterAccess } from '../utils/taskAccess';
import { AvatarBadge, AvatarPickerModal } from './AvatarPickerModal';
import { PWAInstallButton } from './PWAInstallButton';

interface AppShellProps {
  state: CareSyncState;
  currentScreen: ScreenRoute;
  title: string;
  subtitle?: string;
  canGoBack: boolean;
  darkMode: boolean;
  unreadNotifications: number;
  taskBadgeCount: number;
  toastMessage: string | null;
  onBack: () => void;
  onNavigate: (route: ScreenRoute, reset?: boolean) => void;
  onToggleMute: () => void;
  onToggleNinGate: () => void;
  onToggleDark: () => void;
  onUpdateMyAvatar?: (avatarUrl: string | null) => void;
  needsCloudReconnect?: boolean;
  onOpenCloudReconnect?: () => void;
  onLogout: () => void;
  onToast: (msg: string) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  state,
  currentScreen,
  title,
  subtitle,
  canGoBack,
  darkMode,
  unreadNotifications,
  taskBadgeCount,
  toastMessage,
  onBack,
  onNavigate,
  onToggleMute,
  onToggleNinGate,
  onToggleDark,
  onUpdateMyAvatar,
  needsCloudReconnect = false,
  onOpenCloudReconnect,
  onLogout,
  onToast,
  children,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);

  const isAdmin = isAdminRole(state.position);
  const adminAccount = getActiveAdminAccount(state);
  const activeAvatarUrl =
    state.staffAvatarUrl ||
    state.staffList.find((s) => s.id === state.staffId)?.avatarUrl ||
    adminAccount?.avatarUrl;

  const adminScopeText = (() => {
    if (state.position === 'supreme_admin') return 'National System Governance';
    if (state.position === 'fmoh_admin') return 'Federal Ministry of Health · National';
    if (state.position === 'ncdc_admin') return 'NCDC Surveillance · National';
    if (state.position === 'state_admin') {
      return getStateById(state, adminAccount?.assignedStateId)?.name || 'Assigned State';
    }
    if (state.position === 'lga_admin') {
      const lga = getLgaById(state, adminAccount?.assignedLgaId);
      const st = getStateById(state, adminAccount?.assignedStateId || lga?.stateId);
      return `${lga?.name || 'Assigned'} LGA · ${st?.name || ''}`;
    }
    if (state.position === 'facility_admin' || state.position === 'creator') {
      return (
        getFacilityById(state, adminAccount?.assignedFacilityId)?.name ||
        state.facilityConfig.name
      );
    }
    return state.activeFacility;
  })();

  const activeFacilityStaffCount = state.staffList.filter(
    (s) => s.fac === state.activeFacility && s.status === 'Active'
  ).length;

  const perms = state.activePermissions;
  const taskAccess = getTaskCenterAccess(state);

  type NavItem = {
    id: string;
    label: string;
    route: ScreenRoute;
    icon: React.FC<{ className?: string }>;
    badge?: number;
    visible: boolean;
  };

  const adminNavItems: NavItem[] = (() => {
    if (state.position === 'supreme_admin') {
      return [
        { id: 'Overview', label: 'Overview', route: 'home', icon: LayoutDashboard, visible: true },
        { id: 'Profile', label: 'Profile', route: 'admin_profile', icon: UserCog, visible: true },
        {
          id: 'Facilities',
          label: 'Facilities',
          route: 'admin_facilities',
          icon: Building2,
          visible: true,
        },
        {
          id: 'StatesLGAs',
          label: 'States & LGAs',
          route: 'admin_geo',
          icon: MapPin,
          visible: true,
        },
        {
          id: 'Accounts',
          label: 'Accounts',
          route: 'admin_accounts',
          icon: UserCheck,
          visible: true,
        },
        {
          id: 'Surveillance',
          label: 'Surveillance',
          route: 'admin_surveillance',
          icon: Activity,
          visible: true,
        },
        {
          id: 'Settings',
          label: 'Settings',
          route: 'admin_settings',
          icon: Settings,
          visible: true,
        },
      ];
    }
    if (state.position === 'lga_admin') {
      return [
        { id: 'Overview', label: 'LGA Overview', route: 'home', icon: LayoutDashboard, visible: true },
        {
          id: 'Facilities',
          label: 'Facilities',
          route: 'admin_facilities',
          icon: Building2,
          visible: true,
        },
        {
          id: 'Surveillance',
          label: 'Surveillance',
          route: 'admin_surveillance',
          icon: Activity,
          visible: true,
        },
      ];
    }
    if (state.position === 'state_admin') {
      return [
        { id: 'Overview', label: 'State Overview', route: 'home', icon: LayoutDashboard, visible: true },
        {
          id: 'StatesLGAs',
          label: 'LGAs',
          route: 'admin_geo',
          icon: MapPin,
          visible: true,
        },
        {
          id: 'Surveillance',
          label: 'Surveillance',
          route: 'admin_surveillance',
          icon: Activity,
          visible: true,
        },
      ];
    }
    if (state.position === 'fmoh_admin') {
      return [
        { id: 'Overview', label: 'National Overview', route: 'home', icon: LayoutDashboard, visible: true },
        {
          id: 'StatesLGAs',
          label: 'State Breakdown',
          route: 'admin_geo',
          icon: Globe2,
          visible: true,
        },
        {
          id: 'Facilities',
          label: 'Comparisons',
          route: 'admin_facilities',
          icon: BarChart3,
          visible: true,
        },
      ];
    }
    if (state.position === 'ncdc_admin') {
      return [
        { id: 'Overview', label: 'Surveillance', route: 'home', icon: Activity, visible: true },
        {
          id: 'StatesLGAs',
          label: 'Geography',
          route: 'admin_geo',
          icon: MapPin,
          visible: true,
        },
        {
          id: 'Surveillance',
          label: 'Investigations',
          route: 'admin_surveillance',
          icon: FileSearch,
          visible: true,
        },
      ];
    }
    // facility_admin / creator
    return [
      { id: 'Overview', label: 'Facility Overview', route: 'home', icon: LayoutDashboard, visible: true },
      {
        id: 'Accounts',
        label: 'Facility Staff',
        route: 'admin_accounts',
        icon: Users,
        visible: true,
      },
    ];
  })();

  const clinicalNavCandidates: NavItem[] = [
    {
      id: 'Home',
      label: 'Home',
      route: 'home',
      icon: Home,
      visible: true,
    },
    {
      id: 'Patients',
      label: 'Patients',
      route: 'search',
      icon: Users,
      visible: perms.patients,
    },
    {
      id: 'Tasks',
      label:
        taskAccess.canFulfillPharm && !taskAccess.canViewLabQueue
          ? 'Pharmacy'
          : 'Lab Queue',
      route: 'tasks',
      icon: ClipboardList,
      badge:
        taskAccess.showLabAlarm || taskAccess.showPharmAlarm ? taskBadgeCount : 0,
      visible: taskAccess.canOpenTaskScreen,
    },
    {
      id: 'Reports',
      label: 'Reports',
      route: 'reports',
      icon: FileBarChart2,
      visible: perms.reportsDashboards,
    },
    {
      id: 'More',
      label: 'More',
      route: 'more',
      icon: MoreHorizontal,
      visible: true,
    },
  ];
  const clinicalNavItems: NavItem[] = clinicalNavCandidates.filter((item) => item.visible);

  const navItems = isAdmin ? adminNavItems : clinicalNavItems;
  const mobileBottomNavItems = isAdmin ? adminNavItems.slice(0, 5) : clinicalNavItems;

  const navTabMap: Record<ScreenRoute, string> = {
    splash: '',
    onboarding: '',
    login: '',
    home: isAdmin ? 'Overview' : 'Home',
    notif: 'Home',
    rfo: 'Home',
    stf: isAdmin ? 'Accounts' : 'Home',
    adm: 'Overview',
    search: 'Patients',
    register: 'Patients',
    verify: 'Patients',
    profile: 'Patients',
    hist: 'Patients',
    shr: 'Patients',
    sel: 'Patients',
    encounter: 'Patients',
    ref: 'Patients',
    note: 'Patients',
    refs: 'Home',
    tasks: 'Tasks',
    tdet: 'Tasks',
    reports: 'Reports',
    dash: 'Reports',
    more: 'More',
    surv: 'More',
    cs: 'More',
    admin_facilities: 'Facilities',
    admin_geo: 'StatesLGAs',
    admin_accounts: 'Accounts',
    admin_surveillance: 'Surveillance',
    admin_settings: 'Settings',
    admin_facility_preview: 'Facilities',
    admin_profile: 'Profile',
    admin_role_preview: 'Profile',
  };

  const activeNavId = navTabMap[currentScreen] || (isAdmin ? 'Overview' : 'Home');
  const showBottomNav = mobileBottomNavItems.length > 1;

  const drawerContent = (
    <div className="flex h-full flex-col bg-white dark:bg-[#15221B]">
      <div className="bg-[#0B5D34] p-5 text-white">
        <div className="flex items-start justify-between">
          <div className="relative">
            <AvatarBadge
              name={state.staffName || 'MK'}
              avatarUrl={activeAvatarUrl}
              size="lg"
              className="border-2 border-white/85 bg-white text-[#0B5D34]"
            />
            {onUpdateMyAvatar && (
              <button
                type="button"
                onClick={() => setAvatarModalOpen(true)}
                aria-label={activeAvatarUrl ? 'Edit my photo' : 'Add my photo'}
                title={activeAvatarUrl ? 'Edit my photo' : 'Add my photo'}
                className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#0B5D34] shadow-md hover:bg-emerald-50"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg text-white/90 hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-3 font-display text-lg font-bold leading-snug">
          {state.staffName}
        </div>
        <div className="text-xs text-emerald-100/85 font-mono-tabular">
          ID: {state.staffId}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {onUpdateMyAvatar && (
            <button
              type="button"
              onClick={() => setAvatarModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-white/25 transition"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>{activeAvatarUrl ? 'Edit My Photo' : 'Add My Photo'}</span>
            </button>
          )}
          {state.position === 'supreme_admin' && (
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                onNavigate('admin_profile', true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-white/25 transition"
            >
              <UserCog className="h-3.5 w-3.5" />
              <span>Open Supreme Profile</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
        <div className="space-y-2.5 border-b border-[#E3ECE6] dark:border-[#24352B] pb-3 text-xs">
          <div>
            <div className="text-[#6B7C72] dark:text-[#84998D]">Role</div>
            <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED]">
              {ROLE_LABELS[state.position] || 'Staff'}
            </div>
          </div>
          <div>
            <div className="text-[#6B7C72] dark:text-[#84998D]">
              {isAdmin ? 'Assigned Scope' : 'Facility'}
            </div>
            <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED]">
              {isAdmin ? adminScopeText : state.activeFacility}
            </div>
          </div>
          {!isAdmin && (
            <div>
              <div className="text-[#6B7C72] dark:text-[#84998D]">Last synced</div>
              <div className="font-semibold text-[#13221A] dark:text-[#EAF2ED] tabular-nums">
                {state.lastSyncedLabel}
              </div>
            </div>
          )}

          {!isAdmin && (perms.manageStaff || state.position === 'oc') && (
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                onNavigate('stf');
              }}
              className="mt-1 flex w-full min-h-[42px] items-center justify-between gap-2 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC] dark:bg-[#1B3326] px-3 py-2 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#D7ECE0] dark:hover:bg-[#224030] transition"
            >
              <span className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 shrink-0" />
                <span>Staff &amp; Access</span>
              </span>
              <span className="tabular-nums font-semibold">
                {activeFacilityStaffCount} active
              </span>
            </button>
          )}
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeNavId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onNavigate(item.route, true);
                }}
                className={`flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 py-2 text-sm font-semibold transition ${
                  active
                    ? 'bg-[#E6F3EC] text-[#0B5D34] dark:bg-[#1B3326] dark:text-[#39C27A]'
                    : 'text-[#394A40] hover:bg-[#F2F6F3] dark:text-[#C8DAD0] dark:hover:bg-[#1C2D23]'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="whitespace-nowrap">{item.label}</span>
                </span>
                {item.badge ? (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-md bg-[#C62828] px-1.5 text-[11px] font-bold text-white tabular-nums">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="space-y-1 pt-1 border-t border-[#E3ECE6] dark:border-[#24352B]">
          {!isAdmin && perms.reportsDashboards && (
            <>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onNavigate('dash');
                }}
                className="flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-[#13221A] dark:text-[#EAF2ED] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
              >
                <BarChart3 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                <span>Facility Dashboard</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onNavigate('surv');
                }}
                className="flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-[#13221A] dark:text-[#EAF2ED] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
              >
                <Activity className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                <span>Surveillance (IDSR)</span>
              </button>
            </>
          )}

          {!isAdmin && (
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                onNavigate('more', true);
              }}
              className="flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-[#13221A] dark:text-[#EAF2ED] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
            >
              <RefreshCw className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
              <span>Sync &amp; Audit Status</span>
            </button>
          )}

          {!isAdmin && perms.patients && (
            <button
              type="button"
              onClick={onToggleNinGate}
              className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 py-2 text-sm font-medium text-[#13221A] dark:text-[#EAF2ED] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
            >
              <span className="flex items-center gap-3">
                <ShieldCheck className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                <span>NIN Verification Gate</span>
              </span>
              <span className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
                {state.ninGateEnabled ? 'On' : 'Off'}
              </span>
            </button>
          )}

          {!isAdmin && (
            <button
              type="button"
              onClick={onToggleMute}
              className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 py-2 text-sm font-medium text-[#13221A] dark:text-[#EAF2ED] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
            >
              <span className="flex items-center gap-3">
                {state.muteSound ? (
                  <VolumeX className="h-4 w-4 text-[#6B7C72]" />
                ) : (
                  <Volume2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
                )}
                <span>Alert Sound</span>
              </span>
              <span className="text-xs font-bold text-[#5D6E64] dark:text-[#98AEA1]">
                {state.muteSound ? 'Off' : 'On'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleDark}
            className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 py-2 text-sm font-medium text-[#13221A] dark:text-[#EAF2ED] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
          >
            <span className="flex items-center gap-3">
              {darkMode ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-[#0B5D34]" />
              )}
              <span>Appearance</span>
            </span>
            <span className="text-xs font-bold text-[#5D6E64] dark:text-[#98AEA1]">
              {darkMode ? 'Dark' : 'Light'}
            </span>
          </button>

          <PWAInstallButton variant="drawer" />

          {!isAdmin && (
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                onToast(`Device registered to ${state.facilityConfig.name}`);
              }}
              className="flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-[#13221A] dark:text-[#EAF2ED] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
            >
              <Building2 className="h-4 w-4 text-[#6B7C72]" />
              <span>Device Profile</span>
            </button>
          )}
        </div>
      </div>

      <div className="border-t border-[#E3ECE6] dark:border-[#24352B] p-3">
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false);
            onLogout();
          }}
          className="flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold text-[#C62828] dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
        >
          <LogOut className="h-4 w-4" />
          <span>Log out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-[#F2F6F3] dark:bg-[#0D1510]">
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 border-r border-[#D9E3DD] dark:border-[#24352B]">
        <div className="sticky top-0 h-screen overflow-hidden">{drawerContent}</div>
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
          />
          <div className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl">
            {drawerContent}
          </div>
        </div>
      )}

      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 border-b border-[#094D2B] bg-[#0B5D34] pt-[env(safe-area-inset-top)] text-white">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              {canGoBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="Go back"
                  className="-ml-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-white hover:bg-white/10"
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(true)}
                    aria-label="Open menu"
                    className="-ml-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-white hover:bg-white/10 lg:hidden"
                  >
                    <Menu className="h-5 w-5" />
                  </button>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white p-1 shadow-xs ring-1 ring-white/25">
                    <img
                      src="/assets/nphcda.png"
                      alt="NPHCDA"
                      className="h-full w-full object-contain"
                    />
                  </div>
                </>
              )}
              <div className="min-w-0">
                <h1 className="truncate font-display text-base font-bold leading-tight">
                  {title}
                </h1>
                {subtitle && (
                  <p className="truncate text-xs text-emerald-100/85">{subtitle}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!isAdmin && (
                <div
                  title={
                    state.offline
                      ? 'Offline — records queue locally and sync automatically when online'
                      : needsCloudReconnect
                        ? 'Online — verify your password to resume automatic cloud sync'
                        : 'Online — automatic cloud sync active'
                  }
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 ${
                    state.offline || needsCloudReconnect
                      ? 'bg-[#FFF3D6] text-[#8A5A00]'
                      : 'bg-[#1D7F4C] text-white border border-white/20'
                  }`}
                >
                  {state.offline ? (
                    <WifiOff className="h-3.5 w-3.5 shrink-0" />
                  ) : needsCloudReconnect ? (
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Wifi className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="hidden sm:inline">
                    {state.offline
                      ? `Offline (${state.pendingCount} pending)`
                      : needsCloudReconnect
                        ? `Verify to sync (${state.pendingCount})`
                        : state.pendingCount > 0
                          ? `Online · Syncing (${state.pendingCount})`
                          : 'Online · Synced'}
                  </span>
                  <span className="sm:hidden">
                    {state.offline
                      ? 'Offline'
                      : needsCloudReconnect
                        ? 'Reconnect'
                        : 'Online'}
                  </span>
                </div>
              )}

              {!isAdmin && perms.clinicalEncounters && (
                <button
                  type="button"
                  onClick={() => onNavigate('notif')}
                  aria-label="Notifications"
                  className="relative inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 transition"
                >
                  <Bell className="h-5 w-5" />
                  {unreadNotifications > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#C62828] px-1 text-[11px] font-bold text-white tabular-nums">
                      {unreadNotifications}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
        </header>

        {!state.offline && needsCloudReconnect && onOpenCloudReconnect && (
          <div className="w-full border-b border-amber-300 bg-[#FFF3D6] px-4 py-2 text-xs text-[#7A5100] dark:border-amber-800/70 dark:bg-[#2F250D] dark:text-amber-200">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="h-4 w-4 shrink-0" />
                <span className="font-medium">
                  <strong>Internet restored</strong> — verify your password to unlock automatic cloud sync
                  {state.pendingCount > 0
                    ? ` (${state.pendingCount} pending record${state.pendingCount > 1 ? 's' : ''} waiting).`
                    : '.'}
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenCloudReconnect}
                className="min-h-[34px] rounded-lg bg-[#0B5D34] px-3.5 text-xs font-bold text-white hover:bg-[#094D2B] shrink-0"
              >
                Verify &amp; Resume Auto-Sync
              </button>
            </div>
          </div>
        )}

        {!isAdmin && currentScreen === 'home' && !needsCloudReconnect && (
          <div
            className={`w-full border-b px-4 py-1.5 text-xs font-medium ${
              state.offline
                ? 'border-amber-200 bg-[#FFF3D6] text-[#7A5100] dark:border-amber-900/60 dark:bg-[#2F250D] dark:text-amber-200'
                : 'border-emerald-200 bg-[#E6F3EC] text-[#0B5D34] dark:border-emerald-900/60 dark:bg-[#173022] dark:text-emerald-200'
            }`}
          >
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    state.offline ? 'bg-[#F59E0B]' : 'bg-[#16A34A]'
                  }`}
                />
                <strong className="font-bold">
                  {state.offline ? 'Offline mode' : 'Online'}
                </strong>
                <span className="hidden sm:inline text-current/85">
                  {state.offline
                    ? '— No network connection detected. Records are saved locally and sync automatically when online.'
                    : '— Connected. Records sync automatically.'}
                </span>
              </span>
              <span className="tabular-nums font-semibold shrink-0">
                {state.offline
                  ? `Last synced: ${state.lastSyncedLabel}`
                  : state.pendingCount > 0
                    ? `Syncing ${state.pendingCount} pending…`
                    : 'All records synced'}
              </span>
            </div>
          </div>
        )}

        <main
          className={`mx-auto w-full max-w-6xl flex-1 px-4 pt-3 pb-5 sm:px-6 ${
            showBottomNav ? 'pb-24 lg:pb-8' : 'pb-8'
          }`}
        >
          {children}
        </main>
      </div>

      {showBottomNav && (
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#D9E3DD] dark:border-[#24352B] bg-white/95 dark:bg-[#15221B]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
        >
          <div
            className="grid h-14 items-center"
            style={{
              gridTemplateColumns: `repeat(${mobileBottomNavItems.length}, minmax(0, 1fr))`,
            }}
          >
            {mobileBottomNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeNavId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.route, true)}
                  className={`relative flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition ${
                    active
                      ? 'text-[#0B5D34] dark:text-[#39C27A]'
                      : 'text-[#5D6E64] dark:text-[#98AEA1]'
                  }`}
                >
                  <div className="relative">
                    <Icon className="h-5 w-5" />
                    {item.badge ? (
                      <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#C62828] px-1 text-[10px] font-bold text-white tabular-nums">
                        {item.badge}
                      </span>
                    ) : null}
                  </div>
                  <span className="truncate max-w-[72px]">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 lg:bottom-6 max-w-md w-[calc(100%-2rem)] rounded-xl bg-[#13221A] px-4 py-3 text-center text-sm font-medium text-white shadow-xl border border-white/10"
        >
          {toastMessage}
        </div>
      )}

      {onUpdateMyAvatar && (
        <AvatarPickerModal
          open={avatarModalOpen}
          title={activeAvatarUrl ? 'Edit My Profile Photo' : 'Add My Profile Photo'}
          subtitle={`Signed in as ${state.staffName} (${ROLE_LABELS[state.position] || 'Staff'})`}
          subjectName={state.staffName || 'Staff'}
          currentAvatarUrl={activeAvatarUrl}
          defaultFacingMode="user"
          onSave={(url) => onUpdateMyAvatar(url)}
          onClose={() => setAvatarModalOpen(false)}
        />
      )}
    </div>
  );
};
