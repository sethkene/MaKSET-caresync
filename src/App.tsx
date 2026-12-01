import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from './components/AppShell';
import { EncounterFormView } from './components/EncounterFormView';
import { FacilityOnboardingScreen } from './components/FacilityOnboardingScreen';
import { HomeView } from './components/HomeView';
import { LoginScreen } from './components/LoginScreen';
import {
  EncounterSelectView,
  PatientHistoryView,
  PatientProfileView,
  ShareHistoryView,
} from './components/PatientProfileView';
import {
  PatientSearchView,
  PatientVerifyView,
  RegisterPatientView,
} from './components/PatientsView';
import {
  ReferralNoteView,
  ReferralOutcomeView,
  ReferralsListView,
  ReferPatientView,
} from './components/ReferralsView';
import {
  CaseNotificationView,
  DashboardsView,
  ReportsView,
  SurveillanceView,
} from './components/ReportsDashboardsView';
import { SplashScreen } from './components/SplashScreen';
import {
  StaffManagementView,
  SyncMoreView,
} from './components/StaffAdminView';
import {
  NotificationsView,
  TaskDetailView,
  TasksView,
} from './components/TasksAndNotificationsView';
import { FacilityAdminDashboard } from './components/admin/FacilityAdminDashboard';
import { FmohAdminDashboard } from './components/admin/FmohAdminDashboard';
import { LgaAdminDashboard } from './components/admin/LgaAdminDashboard';
import { NcdcAdminDashboard } from './components/admin/NcdcAdminDashboard';
import { StateAdminDashboard } from './components/admin/StateAdminDashboard';
import { SupremeAdminDashboard } from './components/admin/SupremeAdminDashboard';
import {
  buildSummaryLines,
  createInitialState,
  DEFAULT_FACILITY_CONFIG,
  defaultPermissionsForRole,
  ENCOUNTER_FLAGS,
  isAdminRole,
  ROLE_LABELS,
  UNCONFIGURED_FACILITY_CONFIG,
} from './data/initialData';
import {
  AccessPermissions,
  AdminAccount,
  AdminViewContext,
  CareSyncState,
  Encounter,
  EncounterType,
  Facility,
  FacilityConfig,
  FacilityStatus,
  InvestigationStatus,
  MedicationOrder,
  NotificationItem,
  ProfileTab,
  Referral,
  ScreenRoute,
  StaffStatus,
  SurveillanceCaseClassification,
  SurveillanceNotification,
} from './types/caresync';
import { playAlertChime } from './utils/audio';
import {
  getInitialNetworkConnected,
  initNativeShell,
  readNativeStorage,
  removeNativeStorage,
  subscribeNativeBackButton,
  subscribeNetworkStatus,
  syncNativeStatusBar,
  writeNativeStorage,
} from './utils/mobile';
import {
  createNewPatientIdentifiers,
  getDisplayPatientId,
  isValidNin,
  maskNin,
  normalizeNin,
} from './utils/patientIdentity';
import {
  FACILITY_ONBOARDING_DISABLED_FOR_DEMO,
  getPostSplashRoute,
  hydrateCareSyncState,
  resolveSignInAttempt,
  verifyStaffOnboarding,
} from './utils/sessionFlow';

const STORAGE_KEY = 'makset_phc_state_v2';

const GATED_ROUTES: ScreenRoute[] = [
  'profile',
  'hist',
  'shr',
  'sel',
  'encounter',
  'ref',
];

function nowTimeLabel(): string {
  return `Today, ${new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

function loadSavedState(): {
  initialState: CareSyncState;
  invalidNotice: string | null;
} {
  const base = createInitialState();
  const liveOffline = typeof navigator !== 'undefined' ? !navigator.onLine : false;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<CareSyncState>;
      const res = hydrateCareSyncState(parsed, liveOffline);
      return { initialState: res.state, invalidNotice: res.invalidStoredFacilityNotice };
    }
  } catch {
    // Ignore storage read failures
  }
  return { initialState: { ...base, offline: liveOffline }, invalidNotice: null };
}

export default function App() {
  const [{ initialState, invalidNotice }] = useState(loadSavedState);
  const [state, setState] = useState<CareSyncState>(initialState);
  const [onboardingNotice, setOnboardingNotice] = useState<string | null>(invalidNotice);

  const [darkMode, setDarkMode] = useState(false);
  const [stack, setStack] = useState<ScreenRoute[]>(['splash']);
  const [selectedPatientId, setSelectedPatientId] = useState<string>(
    initialState.patients[0]?.id || 'MAK-002431'
  );
  const [profileTab, setProfileTab] = useState<ProfileTab>('Summary');
  const [searchQuery, setSearchQuery] = useState('');
  const [draftEncounter, setDraftEncounter] = useState<Encounter | null>(null);
  const [activeTask, setActiveTask] = useState<{ kind: 'lab' | 'ph'; uid: string } | null>(
    null
  );
  const [activeReferralId, setActiveReferralId] = useState<string>(
    initialState.referrals[0]?.id || ''
  );
  const [pendingNextRoute, setPendingNextRoute] = useState<ScreenRoute | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hydratedNativeRef = useRef(false);
  const stackRef = useRef<ScreenRoute[]>(stack);
  const offlineRef = useRef(state.offline);
  const stateRef = useRef<CareSyncState>(state);

  useEffect(() => {
    stackRef.current = stack;
  }, [stack]);

  useEffect(() => {
    offlineRef.current = state.offline;
  }, [state.offline]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    let active = true;
    initNativeShell(false);
    readNativeStorage(STORAGE_KEY).then((raw) => {
      if (!active) return;
      hydratedNativeRef.current = true;
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as Partial<CareSyncState>;
          const res = hydrateCareSyncState(parsed, offlineRef.current);
          setState(res.state);
          if (res.invalidStoredFacilityNotice) {
            setOnboardingNotice(res.invalidStoredFacilityNotice);
          }
        } catch {
          // Ignore malformed native storage
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const serialized = JSON.stringify(state);
    try {
      window.localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Ignore storage write failures
    }
    if (hydratedNativeRef.current) {
      writeNativeStorage(STORAGE_KEY, serialized);
    }
  }, [state]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    syncNativeStatusBar(darkMode);
  }, [darkMode]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2800);
  }, []);

  const performSync = useCallback(
    (customMessage?: string) => {
      let autoAcceptedCount = 0;
      setState((prev) => {
        const registeredNames = new Set(prev.facilities.map((f) => f.name));
        const newNotifications: NotificationItem[] = [];

        const nextReferrals = prev.referrals.map((r) => {
          const isRegistered = registeredNames.has(r.to);
          if (
            isRegistered &&
            r.autoAcceptPrompted &&
            (r.status === 'Queued' || r.status === 'Delivered')
          ) {
            autoAcceptedCount += 1;
            const stamp = nowTimeLabel();
            newNotifications.push({
              uid: `notif-auto-${r.id}-${Date.now()}`,
              kind: 'ref',
              patientId: r.patientId,
              patientName: r.patientName,
              text: `Referral notification automatically accepted by ${r.to}`,
              read: false,
              time: stamp,
            });
            return {
              ...r,
              status: 'Accepted' as const,
              acceptedAt: r.acceptedAt || stamp,
            };
          }
          if (r.status === 'Queued') {
            return { ...r, status: 'Delivered' as const };
          }
          return r;
        });

        return {
          ...prev,
          offline: false,
          syncedCount: prev.syncedCount + prev.pendingCount,
          pendingCount: 0,
          lastSyncedLabel: nowTimeLabel(),
          encounters: prev.encounters.map((e) => ({ ...e, synced: true })),
          referrals: nextReferrals,
          caseNotifications: prev.caseNotifications.map((c) => ({ ...c, synced: true })),
          notifications: [...newNotifications, ...prev.notifications],
        };
      });

      if (autoAcceptedCount > 0) {
        playAlertChime(state.muteSound);
        showToast(
          `All records synced. ${autoAcceptedCount} queued referral(s) automatically accepted.`
        );
      } else {
        showToast(customMessage || 'All records synced');
      }
    },
    [showToast, state.muteSound]
  );

  // Automatic real-connectivity offline/online detection (Capacitor Network + Web)
  useEffect(() => {
    let mounted = true;
    getInitialNetworkConnected().then((connected) => {
      if (!mounted) return;
      setState((prev) => ({ ...prev, offline: !connected }));
    });

    const unsubscribe = subscribeNetworkStatus((connected) => {
      if (!mounted) return;
      if (connected) {
        const wasOffline = offlineRef.current;
        setState((prev) => ({ ...prev, offline: false }));
        if (wasOffline) {
          showToast('Internet connection restored. Syncing pending records…');
          window.setTimeout(() => {
            performSync('Connection restored. All pending records synced.');
          }, 900);
        }
      } else {
        setState((prev) => ({ ...prev, offline: true }));
        showToast('Network connection lost. Working offline safely on this device.');
      }
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [performSync, showToast]);

  // Android hardware back button handling
  useEffect(() => {
    return subscribeNativeBackButton(() => {
      const curr = stackRef.current[stackRef.current.length - 1];
      if (curr === 'admin_role_preview' && stateRef.current.position === 'supreme_admin') {
        setState((prev) => ({
          ...prev,
          adminViewContext: null,
          viewingFacilityId: null,
        }));
        setStack(['home', 'admin_profile']);
        return true;
      }
      if (stackRef.current.length > 1) {
        setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
        return true;
      }
      return false;
    });
  }, []);

  const currentScreen = stack[stack.length - 1] || 'splash';

  const currentPatient = useMemo(
    () => state.patients.find((p) => p.id === selectedPatientId) || state.patients[0],
    [selectedPatientId, state.patients]
  );

  const unreadNotifications = useMemo(() => {
    const pendingLabUids = new Set(
      state.labQueue.map((l) => l.encounterUid).filter(Boolean)
    );
    const readyCount = state.encounters.filter(
      (e) => e.status === 'open' && !pendingLabUids.has(e.uid)
    ).length;
    const otherUnread = state.notifications.filter(
      (n) => !n.read && !(n.kind === 'lab' && readyCount > 0 && n.encounterUid)
    ).length;
    return readyCount + otherUnread;
  }, [state.encounters, state.labQueue, state.notifications]);

  const taskBadgeCount = useMemo(() => {
    const perms = state.activePermissions;
    if (perms.laboratory && !perms.clinicalEncounters && !perms.pharmacy) {
      return state.labQueue.length;
    }
    if (perms.pharmacy && !perms.clinicalEncounters && !perms.laboratory) {
      return state.pharmQueue.length;
    }
    if (perms.laboratory || perms.pharmacy || perms.clinicalEncounters) {
      return state.labQueue.length + state.pharmQueue.length;
    }
    return 0;
  }, [state.activePermissions, state.labQueue.length, state.pharmQueue.length]);

  const navigate = useCallback(
    (route: ScreenRoute, reset = false, overridePatientId?: string) => {
      const perms = state.activePermissions;

      if (route !== 'login' && route !== 'splash' && route !== 'onboarding' && route !== 'home') {
        if (isAdminRole(state.position)) {
          const allowedByAdminRole: Record<string, ScreenRoute[]> = {
            supreme_admin: [
              'admin_facilities',
              'admin_geo',
              'admin_accounts',
              'admin_surveillance',
              'admin_settings',
              'admin_facility_preview',
              'admin_profile',
              'admin_role_preview',
              'adm',
            ],
            lga_admin: ['admin_facilities', 'admin_surveillance', 'admin_facility_preview'],
            state_admin: ['admin_geo', 'admin_surveillance'],
            fmoh_admin: ['admin_geo', 'admin_facilities'],
            ncdc_admin: ['admin_geo', 'admin_surveillance'],
            facility_admin: ['admin_accounts', 'stf'],
            creator: ['admin_accounts', 'stf'],
          };
          const allowed = allowedByAdminRole[state.position] || [];
          if (!allowed.includes(route)) {
            showToast('This module is not part of your current administrative scope.');
            return;
          }
        } else {
          if (
            [
              'adm',
              'admin_facilities',
              'admin_geo',
              'admin_accounts',
              'admin_surveillance',
              'admin_settings',
              'admin_facility_preview',
              'admin_profile',
              'admin_role_preview',
            ].includes(route)
          ) {
            showToast('Restricted to Administrative Roles.');
            return;
          }
          if (
            ['search', 'register', 'verify', 'profile', 'hist', 'shr'].includes(route) &&
            !perms.patients
          ) {
            showToast('Patient module not enabled. Contact your Officer in Charge.');
            return;
          }
          if (['sel', 'encounter'].includes(route) && !perms.clinicalEncounters) {
            showToast('Clinical encounter access not enabled. Contact your Officer in Charge.');
            return;
          }
          if (
            ['tasks', 'tdet'].includes(route) &&
            !perms.laboratory &&
            !perms.pharmacy &&
            !perms.clinicalEncounters
          ) {
            showToast('Laboratory / Pharmacy access not enabled for your account.');
            return;
          }
          if (['ref', 'note', 'refs', 'rfo'].includes(route) && !perms.referrals) {
            showToast('Referrals module not enabled. Contact your Officer in Charge.');
            return;
          }
          if (['reports', 'dash', 'surv', 'cs'].includes(route) && !perms.reportsDashboards) {
            showToast('Reports & Dashboards access not enabled for your account.');
            return;
          }
          if (route === 'stf' && state.position !== 'oc' && !perms.manageStaff) {
            showToast('Staff management is restricted to the Officer in Charge.');
            return;
          }
        }
      }

      const targetPid = overridePatientId || selectedPatientId;
      if (
        !isAdminRole(state.position) &&
        state.ninGateEnabled &&
        GATED_ROUTES.includes(route) &&
        perms.clinicalEncounters &&
        !state.verifiedPatients[targetPid]
      ) {
        setPendingNextRoute(route);
        setStack((prev) => (reset ? ['home', 'verify'] : [...prev, 'verify']));
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      if (route === 'sel') {
        setDraftEncounter(null);
      }

      if (state.position === 'supreme_admin' && route !== 'admin_role_preview') {
        setState((prev) =>
          prev.adminViewContext ? { ...prev, adminViewContext: null } : prev
        );
      }

      setStack((prev) => (reset ? (route === 'home' ? ['home'] : ['home', route]) : [...prev, route]));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [
      selectedPatientId,
      showToast,
      state.activePermissions,
      state.ninGateEnabled,
      state.position,
      state.verifiedPatients,
    ]
  );

  const goBack = useCallback(() => {
    const curr = stackRef.current[stackRef.current.length - 1];
    if (curr === 'admin_role_preview' && stateRef.current.position === 'supreme_admin') {
      setState((prev) => ({
        ...prev,
        adminViewContext: null,
        viewingFacilityId: null,
      }));
      setStack(['home', 'admin_profile']);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }, []);

  const handleSyncNow = useCallback(() => {
    if (state.offline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setState((prev) => ({ ...prev, offline: true }));
      showToast('No internet connection detected. Records remain queued on this device.');
      return;
    }
    performSync();
  }, [performSync, showToast, state.offline]);

  const handleAdminSaveFacilityConfig = useCallback(
    (config: Omit<FacilityConfig, 'configured'>) => {
      const cleanName = config.name.trim();
      if (!cleanName) {
        showToast('Enter a valid facility name');
        return;
      }
      const nextConfig: FacilityConfig = {
        configured: true,
        facilityId: config.facilityId,
        code: config.code,
        name: cleanName,
        type: config.type,
        lgaId: config.lgaId,
        lga: config.lga,
        stateId: config.stateId,
        stateName: config.stateName,
        ward: config.ward,
        address: config.address,
      };
      setState((prev) => {
        const oldName = prev.facilityConfig.name;
        const shouldMigrate = (fac: string) =>
          fac === oldName || fac === DEFAULT_FACILITY_CONFIG.name;
        return {
          ...prev,
          facilityConfig: nextConfig,
          activeFacility: shouldMigrate(prev.activeFacility) ? cleanName : prev.activeFacility,
          staffList: prev.staffList.map((s) =>
            shouldMigrate(s.fac) ? { ...s, fac: cleanName, facilityId: config.facilityId || s.facilityId } : s
          ),
          referrals: prev.referrals.map((r) =>
            shouldMigrate(r.from) ? { ...r, from: cleanName } : r
          ),
          auditLog: [`Supreme Admin bound device facility to ${cleanName}`, ...prev.auditLog],
        };
      });
      showToast(`Device facility bound to ${cleanName}`);
    },
    [showToast]
  );

  const handleCreateFacility = useCallback(
    (payload: Omit<Facility, 'id' | 'isSample'>) => {
      const newId = `fac-${Date.now()}`;
      const newFac: Facility = {
        ...payload,
        id: newId,
        isSample: false,
      };
      const cleanAdminName = payload.adminName?.trim() || '';
      const cleanAdminEmail = payload.adminEmail?.trim() || '';

      setState((prev) => {
        let nextAdminAccounts = prev.adminAccounts;
        let nextStaffList = prev.staffList;

        if (cleanAdminName && cleanAdminEmail) {
          const emailPrefix = cleanAdminEmail.split('@')[0]?.toLowerCase().replace(/[^a-z0-9._-]/g, '');
          const nameSlug = cleanAdminName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14);
          const baseUsername = emailPrefix || nameSlug || `facadmin`;
          const usedUsernames = new Set([
            ...prev.adminAccounts.map((a) => a.username.toLowerCase()),
            ...prev.staffList.map((s) => s.username.toLowerCase()),
          ]);
          let uniqueUsername = baseUsername;
          let suffix = 2;
          while (usedUsernames.has(uniqueUsername.toLowerCase())) {
            uniqueUsername = `${baseUsername}${suffix}`;
            suffix += 1;
          }

          const adminAccountId = `FAD-${String(prev.adminAccounts.length + 1).padStart(4, '0')}`;
          const newFacilityAdminAccount: AdminAccount = {
            id: adminAccountId,
            username: uniqueUsername,
            password: 'password',
            name: cleanAdminName,
            email: cleanAdminEmail,
            role: 'facility_admin',
            status: 'Active',
            assignedStateId: newFac.stateId,
            assignedLgaId: newFac.lgaId,
            assignedFacilityId: newId,
            createdAt: new Date().toISOString().slice(0, 10),
          };

          const ocStaffId = `OC-${String(prev.staffList.length + 1).padStart(4, '0')}`;
          const newFacilityOcStaff = {
            id: ocStaffId,
            username: `${uniqueUsername}.oc`,
            password: 'password',
            name: cleanAdminName,
            email: cleanAdminEmail,
            role: 'oc' as const,
            facilityId: newId,
            fac: newFac.name,
            status: 'Active' as const,
            permissions: defaultPermissionsForRole('oc'),
          };

          nextAdminAccounts = [...prev.adminAccounts, newFacilityAdminAccount];
          nextStaffList = [...prev.staffList, newFacilityOcStaff];
        }

        return {
          ...prev,
          facilities: [newFac, ...prev.facilities],
          adminAccounts: nextAdminAccounts,
          staffList: nextStaffList,
          facilityMetrics: {
            ...prev.facilityMetrics,
            [newId]: {
              facilityId: newId,
              isSampleData: false,
              periodLabel: 'Newly registered facility',
              patientsRegistered: 0,
              clinicalEncounters: 0,
              opdVisits: 0,
              ancVisits: 0,
              immunizations: 0,
              maternalHealthVisits: 0,
              childHealthVisits: 0,
              deliveries: 0,
              referralsOut: 0,
              referralsIn: 0,
              labTests: 0,
              pharmacyDispensed: 0,
              reportingPerformancePct: newFac.status === 'Active' ? 100 : 0,
              monthlyTrend: [
                { label: 'Jul', opd: 0, anc: 0, imm: 0 },
                { label: 'Aug', opd: 0, anc: 0, imm: 0 },
                { label: 'Sep', opd: 0, anc: 0, imm: 0 },
                { label: 'Oct', opd: 0, anc: 0, imm: 0 },
              ],
            },
          },
          auditLog: [
            cleanAdminName
              ? `${prev.staffName} registered facility ${newFac.name} (${newFac.lga}, ${newFac.stateName}) · Facility Admin/OC: ${cleanAdminName}`
              : `${prev.staffName} registered facility ${newFac.name} (${newFac.lga}, ${newFac.stateName})`,
            ...prev.auditLog,
          ],
        };
      });
      showToast(`Facility registered: ${newFac.name}`);
    },
    [showToast]
  );

  const handleUpdateFacility = useCallback(
    (facilityId: string, updates: Partial<Facility>) => {
      setState((prev) => {
        const existing = prev.facilities.find((f) => f.id === facilityId);
        if (!existing) return prev;
        const nextName = updates.name?.trim() || existing.name;
        const isDeviceBound =
          prev.facilityConfig.facilityId === facilityId ||
          prev.facilityConfig.name === existing.name;

        return {
          ...prev,
          facilities: prev.facilities.map((f) =>
            f.id === facilityId ? { ...f, ...updates, name: nextName } : f
          ),
          facilityConfig: isDeviceBound
            ? {
                ...prev.facilityConfig,
                name: nextName,
                type: updates.type || prev.facilityConfig.type,
                lga: updates.lga || prev.facilityConfig.lga,
                lgaId: updates.lgaId || prev.facilityConfig.lgaId,
                stateName: updates.stateName || prev.facilityConfig.stateName,
                stateId: updates.stateId || prev.facilityConfig.stateId,
                ward: updates.ward || prev.facilityConfig.ward,
                code: updates.code || prev.facilityConfig.code,
                address: updates.address || prev.facilityConfig.address,
              }
            : prev.facilityConfig,
          staffList: prev.staffList.map((s) =>
            s.facilityId === facilityId || s.fac === existing.name
              ? { ...s, fac: nextName, facilityId }
              : s
          ),
          auditLog: [`${prev.staffName} updated facility ${nextName}`, ...prev.auditLog],
        };
      });
      showToast('Facility details updated');
    },
    [showToast]
  );

  const handleChangeFacilityStatus = useCallback(
    (facilityId: string, status: FacilityStatus) => {
      setState((prev) => {
        const target = prev.facilities.find((f) => f.id === facilityId);
        return {
          ...prev,
          facilities: prev.facilities.map((f) =>
            f.id === facilityId ? { ...f, status } : f
          ),
          auditLog: [
            `${prev.staffName} set ${target?.name || facilityId} status to ${status}`,
            ...prev.auditLog,
          ],
        };
      });
      showToast(`Facility status updated to ${status}`);
    },
    [showToast]
  );

  const handleCreateAdminAccount = useCallback(
    (payload: Omit<AdminAccount, 'id' | 'createdAt' | 'status'>) => {
      const prefixMap: Record<AdminAccount['role'], string> = {
        supreme_admin: 'SUP',
        lga_admin: 'LGA',
        state_admin: 'STA',
        fmoh_admin: 'FMO',
        ncdc_admin: 'NCD',
        facility_admin: 'FAD',
      };
      const newId = `${prefixMap[payload.role]}-${String(state.adminAccounts.length + 1).padStart(
        4,
        '0'
      )}`;
      const account: AdminAccount = {
        ...payload,
        id: newId,
        status: 'Active',
        createdAt: new Date().toISOString().slice(0, 10),
      };
      setState((prev) => ({
        ...prev,
        adminAccounts: [...prev.adminAccounts, account],
        auditLog: [
          `${prev.staffName} created ${ROLE_LABELS[payload.role]} account (${account.username})`,
          ...prev.auditLog,
        ],
      }));
      showToast(`Admin account created: @${account.username}`);
    },
    [showToast, state.adminAccounts.length]
  );

  const handleSetAdminStatus = useCallback(
    (adminId: string, status: StaffStatus) => {
      setState((prev) => ({
        ...prev,
        adminAccounts: prev.adminAccounts.map((a) =>
          a.id === adminId ? { ...a, status } : a
        ),
        auditLog: [`${prev.staffName} updated admin ${adminId} status to ${status}`, ...prev.auditLog],
      }));
      showToast(`Administrative account status: ${status}`);
    },
    [showToast]
  );

  const handleUpdateSurveillanceCase = useCallback(
    (
      id: string,
      updates: {
        caseClassification?: SurveillanceCaseClassification;
        investigationStatus?: InvestigationStatus;
        confirmationStatus?: SurveillanceNotification['confirmationStatus'];
        note?: string;
      }
    ) => {
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      setState((prev) => ({
        ...prev,
        surveillanceNotifications: prev.surveillanceNotifications.map((n) => {
          if (n.id !== id) return n;
          const nextClass = updates.caseClassification || n.caseClassification;
          const nextInv = updates.investigationStatus || n.investigationStatus;
          const nextConf = updates.confirmationStatus || n.confirmationStatus;
          const actionSummary = `Updated: ${nextClass} · ${nextInv} · ${nextConf}${
            updates.note ? ` — ${updates.note}` : ''
          }`;
          return {
            ...n,
            caseClassification: nextClass,
            investigationStatus: nextInv,
            confirmationStatus: nextConf,
            isNewAlert: nextInv === 'Closed' ? false : n.isNewAlert,
            history: [
              ...n.history,
              {
                time: stamp,
                actor: `${prev.staffName} (${ROLE_LABELS[prev.position]})`,
                action: actionSummary,
              },
            ],
          };
        }),
      }));
      showToast(`Case ${id} investigation updated`);
    },
    [showToast]
  );

  const handleOpenFacilityPreview = useCallback((facilityId: string) => {
    setState((prev) => ({ ...prev, viewingFacilityId: facilityId }));
    setStack((prev) =>
      prev[prev.length - 1] === 'admin_facility_preview'
        ? prev
        : [...prev, 'admin_facility_preview']
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleCloseFacilityPreview = useCallback(() => {
    setState((prev) => ({ ...prev, viewingFacilityId: null }));
    setStack(['home']);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenAdminViewContext = useCallback((context: AdminViewContext) => {
    setState((prev) => ({
      ...prev,
      adminViewContext: context,
      viewingFacilityId: null,
    }));
    setStack(['home', 'admin_profile', 'admin_role_preview']);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleNavigateAdminViewContext = useCallback((subScreen: ScreenRoute) => {
    setState((prev) => ({
      ...prev,
      viewingFacilityId: subScreen === 'admin_facility_preview' ? prev.viewingFacilityId : null,
      adminViewContext: prev.adminViewContext
        ? { ...prev.adminViewContext, subScreen }
        : null,
    }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleCloseAdminViewContext = useCallback(() => {
    setState((prev) => ({
      ...prev,
      adminViewContext: null,
      viewingFacilityId: null,
    }));
    setStack(['home', 'admin_profile']);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenFacilityInLgaPreview = useCallback((facilityId: string) => {
    setState((prev) => ({
      ...prev,
      viewingFacilityId: facilityId,
      adminViewContext: prev.adminViewContext
        ? { ...prev.adminViewContext, subScreen: 'admin_facility_preview' }
        : null,
    }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleCloseFacilityInLgaPreview = useCallback(() => {
    setState((prev) => ({
      ...prev,
      viewingFacilityId: null,
      adminViewContext: prev.adminViewContext
        ? { ...prev.adminViewContext, subScreen: 'home' }
        : null,
    }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleClearDeviceFacility = useCallback(() => {
    setState((prev) => ({
      ...prev,
      facilityConfig: { ...UNCONFIGURED_FACILITY_CONFIG },
      activeFacility: '',
      auditLog: [
        `${prev.staffName} cleared device facility assignment`,
        ...prev.auditLog,
      ],
    }));
    setOnboardingNotice(null);
    showToast('Device facility assignment cleared. Clinical onboarding will prompt on next clinical sign-in.');
  }, [showToast]);

  const handleVerifyOnboarding = useCallback(
    (
      email: string,
      fullName: string
    ): { ok: true; facilityName: string } | { ok: false; error: string } => {
      const result = verifyStaffOnboarding(state, email, fullName);
      if (!result.ok) {
        return result;
      }

      setState((prev) => ({
        ...prev,
        facilityConfig: result.facilityConfig,
        activeFacility: result.facility.name,
        auditLog: [
          `Device configured for ${result.facility.name} via verified staff ${result.staff.name} (${result.staff.email})`,
          ...prev.auditLog,
        ],
      }));
      setOnboardingNotice(null);
      showToast(`Device configured for ${result.facility.name}`);
      setStack(['login']);
      return { ok: true, facilityName: result.facility.name };
    },
    [showToast, state]
  );

  const handleSignIn = useCallback(
    (username: string, password: string) => {
      const res = resolveSignInAttempt(state, username, password);
      if (!res.ok) {
        showToast(res.error);
        return;
      }

      if (res.kind === 'admin') {
        const matchedAdmin = res.account;
        setState((prev) => ({
          ...prev,
          position: matchedAdmin.role,
          effectiveRole: 'admin',
          activePermissions: defaultPermissionsForRole(matchedAdmin.role),
          staffName: matchedAdmin.name,
          staffId: matchedAdmin.id,
          activeAdminAccountId: matchedAdmin.id,
          viewingFacilityId: null,
          adminViewContext: null,
          activeFacility: res.activeFacility,
          verifiedPatients: {},
          emergencyOverrides: {},
        }));
        setStack(['home']);
        return;
      }

      if (res.kind === 'staff') {
        const matched = res.staff;
        setState((prev) => ({
          ...prev,
          position: matched.role,
          effectiveRole: res.effectiveRole,
          activePermissions: matched.permissions,
          staffName: matched.name,
          staffId: matched.id,
          activeAdminAccountId: null,
          viewingFacilityId: null,
          adminViewContext: null,
          activeFacility: prev.facilityConfig.name || matched.fac,
          verifiedPatients: {},
          emergencyOverrides: {},
        }));
        setStack(['home']);
        return;
      }

      setState((prev) => ({
        ...prev,
        position: res.position,
        effectiveRole: res.effectiveRole,
        activePermissions: defaultPermissionsForRole(res.position),
        staffName: res.staffName,
        staffId: res.staffId,
        activeAdminAccountId: null,
        viewingFacilityId: null,
        adminViewContext: null,
        activeFacility: prev.facilityConfig.name,
        verifiedPatients: {},
        emergencyOverrides: {},
      }));
      setStack(['home']);
    },
    [showToast, state]
  );

  const handleLogout = useCallback(() => {
    setDraftEncounter(null);
    setState((prev) => ({
      ...prev,
      viewingFacilityId: null,
      adminViewContext: null,
    }));
    setStack([getPostSplashRoute(stateRef.current.facilityConfig)]);
  }, []);

  const handlePromptAutoAccept = useCallback(
    (referralId: string) => {
      const ref = state.referrals.find((r) => r.id === referralId);
      if (!ref) return;
      const isRegistered = state.facilities.some((f) => f.name === ref.to);
      if (!isRegistered) {
        showToast(`${ref.to} is not registered on MaKSET.`);
        return;
      }

      if (state.offline) {
        setState((prev) => ({
          ...prev,
          referrals: prev.referrals.map((r) =>
            r.id === referralId ? { ...r, autoAcceptPrompted: true } : r
          ),
        }));
        showToast('Offline: Auto-accept prompt queued and will trigger when online.');
        return;
      }

      const stamp = nowTimeLabel();
      setState((prev) => ({
        ...prev,
        referrals: prev.referrals.map((r) =>
          r.id === referralId
            ? {
                ...r,
                status: 'Accepted',
                autoAcceptPrompted: true,
                acceptedAt: stamp,
              }
            : r
        ),
        notifications: [
          {
            uid: `notif-auto-${Date.now()}`,
            kind: 'ref',
            patientId: ref.patientId,
            patientName: ref.patientName,
            text: `Referral notification automatically accepted by ${ref.to}`,
            read: false,
            time: stamp,
          },
          ...prev.notifications,
        ],
      }));
      playAlertChime(state.muteSound);
      showToast(`Referral notification automatically accepted by ${ref.to}`);
    },
    [showToast, state.facilities, state.muteSound, state.offline, state.referrals]
  );

  const handleStartEncounterType = useCallback(
    (type: EncounterType) => {
      const hasLab = (ENCOUNTER_FLAGS[type] || 'LDR').includes('L');
      const newDraft: Encounter = {
        uid: `enc-${Date.now()}`,
        patientId: currentPatient.id,
        type,
        time: nowTimeLabel(),
        recordedBy: state.staffName,
        complaint: '',
        labs: [],
        results: [],
        diagnosis: '',
        diagnosisMethod: 'Confirmed by laboratory',
        rx: [],
        rxStatus: '',
        outcome: '',
        notes: '',
        synced: !state.offline,
        status: '',
        stage: hasLab ? 1 : 2,
        extra: {},
      };
      setDraftEncounter(newDraft);
      navigate('encounter');
    },
    [currentPatient.id, navigate, state.offline, state.staffName]
  );

  const handleSendLabOrder = useCallback(
    (tests: string[], updatedDraft: Encounter) => {
      setDraftEncounter(updatedDraft);
      setState((prev) => {
        const exists = prev.encounters.some((e) => e.uid === updatedDraft.uid);
        const nextEncounters = exists
          ? prev.encounters.map((e) => (e.uid === updatedDraft.uid ? updatedDraft : e))
          : [...prev.encounters, updatedDraft];
        return {
          ...prev,
          encounters: nextEncounters,
          labQueue: [
            {
              uid: `lab-${Date.now()}`,
              patientId: currentPatient.id,
              patientName: currentPatient.name,
              tests: tests.join(', '),
              items: tests,
              encounterUid: updatedDraft.uid,
              createdAt: nowTimeLabel(),
            },
            ...prev.labQueue,
          ],
          pendingCount: prev.pendingCount + 1,
        };
      });
      showToast('Lab order sent. The laboratory is alerted.');
    },
    [currentPatient.id, currentPatient.name, showToast]
  );

  const handleSaveAndWaitForLab = useCallback(
    (updatedDraft: Encounter) => {
      const openRecord: Encounter = {
        ...updatedDraft,
        status: 'open',
        stage: 1,
        synced: false,
      };
      setState((prev) => {
        const exists = prev.encounters.some((e) => e.uid === openRecord.uid);
        const nextEncounters = exists
          ? prev.encounters.map((e) => (e.uid === openRecord.uid ? openRecord : e))
          : [...prev.encounters, openRecord];
        return {
          ...prev,
          encounters: nextEncounters,
          pendingCount: prev.pendingCount + 1,
        };
      });
      setDraftEncounter(null);
      showToast('Encounter saved. You will be notified when lab results arrive.');
      setStack(['home']);
    },
    [showToast]
  );

  const handleSendPharmacyOrder = useCallback(
    (
      orders: MedicationOrder[],
      updatedDraft: Encounter,
      target: 'patient' | 'mother' | 'newborn' = 'patient'
    ) => {
      if (orders.length === 0) {
        showToast('Add at least one medication before sending to pharmacy.');
        return;
      }
      const labels = orders.map((o) => o.displayLabel);
      const queuePatientName =
        target === 'newborn' ? `${currentPatient.name} (Newborn)` : currentPatient.name;
      setDraftEncounter(updatedDraft);
      setState((prev) => {
        const exists = prev.encounters.some((e) => e.uid === updatedDraft.uid);
        const nextEncounters = exists
          ? prev.encounters.map((e) => (e.uid === updatedDraft.uid ? updatedDraft : e))
          : [...prev.encounters, updatedDraft];
        return {
          ...prev,
          encounters: nextEncounters,
          pharmQueue: [
            {
              uid: `ph-${Date.now()}`,
              patientId: currentPatient.id,
              patientName: queuePatientName,
              meds: labels.join('; '),
              items: labels,
              medicationOrders: orders,
              encounterUid: updatedDraft.uid,
              createdAt: nowTimeLabel(),
            },
            ...prev.pharmQueue,
          ],
          pendingCount: prev.pendingCount + 1,
        };
      });
      showToast(
        target === 'newborn'
          ? 'Newborn medication order sent to pharmacy. Pharmacy is alerted.'
          : 'Prescription sent to pharmacy. Pharmacy is alerted.'
      );
    },
    [currentPatient.id, currentPatient.name, showToast]
  );

  const handleCompleteEncounter = useCallback(
    (finalDraft: Encounter) => {
      let toastMsg = state.offline
        ? 'Saved offline on this device. Will sync when online.'
        : 'Encounter saved and synced.';
      const isLiveBirth =
        finalDraft.type === 'Labour/Delivery' &&
        finalDraft.extra?.['Newborn outcome'] === 'Live birth';
      const newbornIds = isLiveBirth
        ? createNewPatientIdentifiers(state.patients)
        : null;

      setState((prev) => {
        const nextPatients = [...prev.patients];
        if (isLiveBirth && newbornIds) {
          const safeIds = prev.patients.some((p) => p.shortId === newbornIds.shortId)
            ? {
                ...newbornIds,
                shortId: createNewPatientIdentifiers(prev.patients).shortId,
              }
            : newbornIds;
          nextPatients.push({
            id: safeIds.id,
            uuid: safeIds.uuid,
            shortId: safeIds.shortId,
            shortIdStatus: safeIds.shortIdStatus,
            linkedMotherId: currentPatient.id,
            name: `Baby of ${currentPatient.name}`,
            sex: finalDraft.extra?.['Newborn sex'] || 'Unknown',
            age: '0 days',
            allergies: '',
            bloodGroup: 'Newborn',
            ward: currentPatient.ward,
            address: currentPatient.address,
            pin: '1234',
          });
        }
        const recordToSave: Encounter = {
          ...finalDraft,
          synced: !prev.offline,
        };
        const exists = prev.encounters.some((e) => e.uid === recordToSave.uid);
        const nextEncounters = exists
          ? prev.encounters.map((e) => (e.uid === recordToSave.uid ? recordToSave : e))
          : [...prev.encounters, recordToSave];

        return {
          ...prev,
          patients: nextPatients,
          encounters: nextEncounters,
          pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
          syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
        };
      });

      if (isLiveBirth && newbornIds) {
        toastMsg = `Saved. Linked newborn record created (MaKSET ID ${newbornIds.shortId}).`;
      }
      setDraftEncounter(null);
      setProfileTab('History');
      showToast(toastMsg);
      setStack(['home', 'search', 'profile']);
    },
    [
      currentPatient.address,
      currentPatient.id,
      currentPatient.name,
      currentPatient.ward,
      showToast,
      state.offline,
      state.patients,
    ]
  );

  const handleTaskSubmit = useCallback(
    (entries: string[]) => {
      if (!activeTask) return;
      const isLab = activeTask.kind === 'lab';

      setState((prev) => {
        const task = isLab
          ? prev.labQueue.find((t) => t.uid === activeTask.uid)
          : prev.pharmQueue.find((t) => t.uid === activeTask.uid);
        if (!task) return prev;

        const nextEncounters = prev.encounters.map((e) => {
          if (e.uid !== task.encounterUid) return e;
          if (isLab) {
            return {
              ...e,
              results: [...e.results, ...entries],
              synced: !prev.offline,
            };
          }
          return {
            ...e,
            rxStatus: e.rxStatus ? `${e.rxStatus}; ${entries.join('; ')}` : entries.join('; '),
            synced: !prev.offline,
          };
        });

        const nextNotifications = [
          {
            uid: `notif-${Date.now()}`,
            kind: isLab ? ('lab' as const) : ('ph' as const),
            patientId: task.patientId,
            patientName: task.patientName,
            encounterUid: task.encounterUid,
            text: `${isLab ? 'Result' : 'Pharmacy'}: ${entries.join('; ')}`,
            read: false,
            time: nowTimeLabel(),
          },
          ...prev.notifications,
        ];

        return {
          ...prev,
          encounters: nextEncounters,
          notifications: nextNotifications,
          labQueue: isLab
            ? prev.labQueue.filter((t) => t.uid !== activeTask.uid)
            : prev.labQueue,
          pharmQueue: !isLab
            ? prev.pharmQueue.filter((t) => t.uid !== activeTask.uid)
            : prev.pharmQueue,
          pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
          syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
        };
      });

      playAlertChime(state.muteSound);
      showToast(
        isLab
          ? 'Lab results sent. The clinician has been notified.'
          : 'Dispensing status recorded. The clinician has been notified.'
      );
      setActiveTask(null);
      goBack();
    },
    [activeTask, goBack, showToast, state.muteSound]
  );

  const handleOpenReadyEncounter = useCallback(
    (encounterUid: string) => {
      const enc = state.encounters.find((e) => e.uid === encounterUid);
      if (!enc) return;
      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) =>
          n.encounterUid === encounterUid ? { ...n, read: true } : n
        ),
      }));
      setSelectedPatientId(enc.patientId);
      setDraftEncounter({ ...enc, stage: 2 });
      navigate('encounter', false, enc.patientId);
    },
    [navigate, state.encounters]
  );

  const handleOpenNotification = useCallback(
    (uid: string) => {
      const notif = state.notifications.find((n) => n.uid === uid);
      if (!notif) return;
      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) =>
          n.uid === uid ? { ...n, read: true } : n
        ),
      }));
      setSelectedPatientId(notif.patientId);
      const enc = state.encounters.find((e) => e.uid === notif.encounterUid);
      if (enc && enc.status === 'open' && notif.kind === 'lab') {
        setDraftEncounter({ ...enc, stage: 2 });
        navigate('encounter', false, notif.patientId);
      } else {
        setProfileTab('History');
        navigate('profile', false, notif.patientId);
      }
    },
    [navigate, state.encounters, state.notifications]
  );

  const handleUpdatePatientNin = useCallback(
    (patientId: string, rawNin: string): boolean => {
      if (!state.activePermissions.patients || isAdminRole(state.position)) {
        showToast('You are not authorized to add or update a patient NIN.');
        return false;
      }

      const cleanNin = normalizeNin(rawNin);
      if (!isValidNin(cleanNin)) {
        showToast('Enter a valid 11-digit NIN.');
        return false;
      }

      const targetPatient = state.patients.find((p) => p.id === patientId);
      if (!targetPatient) {
        showToast('Patient record not found.');
        return false;
      }

      const existingOwner = state.patients.find(
        (p) => p.id !== patientId && p.nin === cleanNin
      );
      if (existingOwner) {
        showToast(
          `This NIN is already associated with ${existingOwner.name} (ID ${getDisplayPatientId(
            existingOwner
          )}).`
        );
        return false;
      }

      const stamp = nowTimeLabel();
      const actionVerb = targetPatient.nin ? 'updated' : 'added';
      const displayPatientId = getDisplayPatientId(targetPatient);

      setState((prev) => ({
        ...prev,
        patients: prev.patients.map((p) =>
          p.id === patientId
            ? {
                ...p,
                nin: cleanNin,
                ninUpdatedAt: stamp,
                ninUpdatedBy: prev.staffName,
                idVerified: undefined,
              }
            : p
        ),
        pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
        syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
        auditLog: [
          `${prev.staffName} ${actionVerb} NIN (${maskNin(cleanNin)}) for ${targetPatient.name} (ID ${displayPatientId})`,
          ...prev.auditLog,
        ],
      }));

      showToast(
        state.offline
          ? `Patient NIN ${actionVerb} locally. Will sync when online.`
          : `Patient NIN ${actionVerb} on profile.`
      );
      return true;
    },
    [showToast, state.activePermissions.patients, state.offline, state.patients, state.position]
  );

  if (currentScreen === 'splash') {
    return (
      <SplashScreen
        onContinue={() => setStack([getPostSplashRoute(stateRef.current.facilityConfig)])}
      />
    );
  }

  if (currentScreen === 'onboarding' && !FACILITY_ONBOARDING_DISABLED_FOR_DEMO) {
    return (
      <>
        <FacilityOnboardingScreen
          darkMode={darkMode}
          staffList={state.staffList}
          initialNotice={onboardingNotice}
          onToggleDark={() => setDarkMode((d) => !d)}
          onVerifyOnboarding={handleVerifyOnboarding}
          onGoToAdminLogin={() => setStack(['login'])}
        />
        {toastMessage && (
          <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 max-w-md w-[calc(100%-2rem)] rounded-xl bg-[#13221A] px-4 py-3 text-center text-sm font-medium text-white shadow-xl">
            {toastMessage}
          </div>
        )}
      </>
    );
  }

  if (currentScreen === 'login' || currentScreen === 'onboarding') {
    return (
      <>
        <LoginScreen
          darkMode={darkMode}
          facilityConfig={state.facilityConfig}
          facilities={state.facilities}
          states={state.states}
          lgas={state.lgas}
          staffList={state.staffList}
          adminAccounts={state.adminAccounts}
          onToggleDark={() => setDarkMode((d) => !d)}
          onSignIn={handleSignIn}
          onOpenOnboarding={
            !FACILITY_ONBOARDING_DISABLED_FOR_DEMO && !state.facilityConfig.configured
              ? () => setStack(['onboarding'])
              : undefined
          }
          onToast={showToast}
        />
        {toastMessage && (
          <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 max-w-md w-[calc(100%-2rem)] rounded-xl bg-[#13221A] px-4 py-3 text-center text-sm font-medium text-white shadow-xl">
            {toastMessage}
          </div>
        )}
      </>
    );
  }

  const isAdmin = isAdminRole(state.position);
  const viewingFacility = state.facilities.find((f) => f.id === state.viewingFacilityId);

  const headerMeta: Record<ScreenRoute, { title: string; subtitle?: string }> = {
    splash: { title: 'MaKSET' },
    onboarding: { title: 'Facility Configuration', subtitle: 'Verify registered staff record' },
    login: { title: 'Sign In' },
    home: {
      title: isAdmin ? ROLE_LABELS[state.position] || 'Administration' : 'MaKSET',
      subtitle: isAdmin ? state.staffName : state.activeFacility,
    },
    search: { title: 'Find or Register Patient', subtitle: 'Local device index' },
    register: { title: 'Register Patient', subtitle: 'Capture identity once' },
    verify: { title: 'Verify Patient', subtitle: 'Patient must be present' },
    profile: {
      title: currentPatient.name,
      subtitle: `MaKSET ID: ${getDisplayPatientId(currentPatient)}`,
    },
    hist: {
      title: 'Patient History',
      subtitle: `${currentPatient.name} · ID ${getDisplayPatientId(currentPatient)}`,
    },
    shr: {
      title: 'Share History',
      subtitle: `${currentPatient.name} · ID ${getDisplayPatientId(currentPatient)}`,
    },
    sel: { title: 'New Encounter', subtitle: currentPatient.name },
    encounter: {
      title: `${draftEncounter?.type || 'Clinical'} Encounter`,
      subtitle: `${currentPatient.name} · ID ${getDisplayPatientId(currentPatient)}`,
    },
    tasks: {
      title: 'Tasks',
      subtitle:
        state.effectiveRole === 'lab'
          ? 'Lab investigations waiting'
          : state.effectiveRole === 'pharm'
            ? 'Prescriptions to dispense'
            : 'Work inbox',
    },
    tdet: {
      title: activeTask?.kind === 'lab' ? 'Enter Results' : 'Dispense Medicines',
      subtitle:
        (activeTask?.kind === 'lab'
          ? state.labQueue.find((t) => t.uid === activeTask?.uid)?.patientName
          : state.pharmQueue.find((t) => t.uid === activeTask?.uid)?.patientName) || '',
    },
    notif: { title: 'Notifications', subtitle: 'Lab, pharmacy & referral updates' },
    ref: { title: 'Refer Patient', subtitle: currentPatient.name },
    note: { title: 'Referral Note', subtitle: currentPatient.name },
    refs: { title: 'Referrals', subtitle: `Sent from ${state.activeFacility}` },
    rfo: { title: 'Referral Outcome', subtitle: 'Send feedback to referring PHC' },
    reports: { title: 'Reports', subtitle: 'Automated monthly facility summary' },
    dash: { title: 'Dashboards', subtitle: '6-tier health system view (illustrative)' },
    surv: { title: 'Surveillance', subtitle: 'IDSR early-warning signals' },
    cs: {
      title: 'Case Notification',
      subtitle: `${currentPatient.name} · ID ${getDisplayPatientId(currentPatient)}`,
    },
    more: { title: 'Sync & Settings', subtitle: state.activeFacility },
    stf: { title: 'Staff & Access Control', subtitle: state.activeFacility },
    adm: { title: 'Administration', subtitle: ROLE_LABELS[state.position] },
    admin_facilities: {
      title:
        state.position === 'fmoh_admin'
          ? 'Comparisons & Performance'
          : 'Facilities',
      subtitle: ROLE_LABELS[state.position],
    },
    admin_geo: {
      title:
        state.position === 'state_admin'
          ? 'Local Government Areas'
          : state.position === 'ncdc_admin'
            ? 'Geographical Surveillance'
            : 'States & LGAs',
      subtitle: ROLE_LABELS[state.position],
    },
    admin_accounts: {
      title:
        state.position === 'facility_admin' || state.position === 'creator'
          ? 'Facility Staff'
          : 'Administrative Accounts',
      subtitle: ROLE_LABELS[state.position],
    },
    admin_surveillance: {
      title:
        state.position === 'ncdc_admin' ? 'Case Investigation' : 'Surveillance',
      subtitle: ROLE_LABELS[state.position],
    },
    admin_settings: { title: 'System Settings', subtitle: 'Supreme Admin' },
    admin_facility_preview: {
      title: viewingFacility?.name || 'Facility Preview',
      subtitle: `Viewing context · ${ROLE_LABELS[state.position]}`,
    },
    admin_profile: {
      title: 'Supreme Admin Profile',
      subtitle: `${state.staffName} · Administrative Dashboard Access`,
    },
    admin_role_preview: {
      title: state.adminViewContext
        ? `${ROLE_LABELS[state.adminViewContext.role]} View`
        : 'Administrative Dashboard View',
      subtitle: `Signed in: Supreme Admin (${state.staffId})`,
    },
  };

  const { title, subtitle } = headerMeta[currentScreen];
  const activeReferral =
    state.referrals.find((r) => r.id === activeReferralId) || state.referrals[0];
  const isRegisteredReferralDest = activeReferral
    ? state.facilities.some((f) => f.name === activeReferral.to)
    : false;

  const isAdminRoute =
    isAdmin &&
    [
      'home',
      'adm',
      'admin_facilities',
      'admin_geo',
      'admin_accounts',
      'admin_surveillance',
      'admin_settings',
      'admin_facility_preview',
      'admin_profile',
      'admin_role_preview',
      'stf',
    ].includes(currentScreen);

  const resetDemoDataHandler = () => {
    window.localStorage.removeItem(STORAGE_KEY);
    removeNativeStorage(STORAGE_KEY);
    const fresh = createInitialState();
    setState(fresh);
    setOnboardingNotice(null);
    setSelectedPatientId(fresh.patients[0].id);
    setDraftEncounter(null);
    setStack([getPostSplashRoute(fresh.facilityConfig)]);
    showToast('Local data restored to initial unconfigured state');
  };

  return (
    <AppShell
      state={state}
      currentScreen={currentScreen}
      title={title}
      subtitle={subtitle}
      canGoBack={
        stack.length > 1 ||
        (state.position === 'supreme_admin' && currentScreen === 'admin_role_preview')
      }
      darkMode={darkMode}
      unreadNotifications={unreadNotifications}
      taskBadgeCount={taskBadgeCount}
      toastMessage={toastMessage}
      onBack={goBack}
      onNavigate={(r, reset) => navigate(r, reset)}
      onSyncNow={handleSyncNow}
      onToggleMute={() => {
        setState((prev) => ({ ...prev, muteSound: !prev.muteSound }));
        showToast(state.muteSound ? 'Alert sound enabled' : 'Alert sound muted');
      }}
      onToggleNinGate={() => {
        setState((prev) => ({ ...prev, ninGateEnabled: !prev.ninGateEnabled }));
        showToast(
          !state.ninGateEnabled
            ? 'NIN biometric verification gate enabled'
            : 'NIN biometric verification gate disabled'
        );
      }}
      onToggleDark={() => setDarkMode((d) => !d)}
      onSwitchFacilityDemo={() => {
        const allFacs = [state.facilityConfig.name, ...state.facilities.map((f) => f.name)];
        const idx = allFacs.indexOf(state.activeFacility);
        const nextFac = allFacs[(idx + 1) % allFacs.length];
        setState((prev) => ({ ...prev, activeFacility: nextFac }));
        showToast(`Viewing facility: ${nextFac}`);
        setStack(['home']);
      }}
      onLogout={handleLogout}
      onToast={showToast}
    >
      {isAdminRoute && state.position === 'supreme_admin' && (
        <SupremeAdminDashboard
          state={state}
          currentScreen={currentScreen}
          onNavigate={(r, reset) => navigate(r, reset)}
          onOpenFacilityPreview={handleOpenFacilityPreview}
          onCloseFacilityPreview={handleCloseFacilityPreview}
          onOpenAdminViewContext={handleOpenAdminViewContext}
          onNavigateAdminViewContext={handleNavigateAdminViewContext}
          onCloseAdminViewContext={handleCloseAdminViewContext}
          onOpenFacilityInLgaPreview={handleOpenFacilityInLgaPreview}
          onCloseFacilityInLgaPreview={handleCloseFacilityInLgaPreview}
          onCreateFacility={handleCreateFacility}
          onUpdateFacility={handleUpdateFacility}
          onChangeFacilityStatus={handleChangeFacilityStatus}
          onCreateAdminAccount={handleCreateAdminAccount}
          onSetAdminStatus={handleSetAdminStatus}
          onSetStaffStatus={(staffId, status) => {
            setState((prev) => ({
              ...prev,
              staffList: prev.staffList.map((s) =>
                s.id === staffId ? { ...s, status } : s
              ),
            }));
            const target = state.staffList.find((s) => s.id === staffId);
            showToast(`${target?.name || 'Account'}: ${status}`);
          }}
          onBindDeviceFacility={handleAdminSaveFacilityConfig}
          onClearDeviceFacility={handleClearDeviceFacility}
          onToggleNinGate={() => {
            setState((prev) => ({ ...prev, ninGateEnabled: !prev.ninGateEnabled }));
            showToast(
              !state.ninGateEnabled
                ? 'NIN biometric verification gate enabled'
                : 'NIN biometric verification gate disabled'
            );
          }}
          onToggleMute={() => {
            setState((prev) => ({ ...prev, muteSound: !prev.muteSound }));
            showToast(state.muteSound ? 'Alert sound enabled' : 'Alert sound muted');
          }}
          onUpdateSurveillanceCase={handleUpdateSurveillanceCase}
          onResetDemoData={resetDemoDataHandler}
          onToast={showToast}
        />
      )}

      {isAdminRoute && state.position === 'lga_admin' && (
        <LgaAdminDashboard
          state={state}
          currentScreen={currentScreen}
          onNavigate={(r, reset) => navigate(r, reset)}
          onOpenFacilityPreview={handleOpenFacilityPreview}
          onCloseFacilityPreview={handleCloseFacilityPreview}
          onUpdateSurveillanceCase={handleUpdateSurveillanceCase}
        />
      )}

      {isAdminRoute && state.position === 'state_admin' && (
        <StateAdminDashboard
          state={state}
          currentScreen={currentScreen}
          onNavigate={(r, reset) => navigate(r, reset)}
          onUpdateSurveillanceCase={handleUpdateSurveillanceCase}
        />
      )}

      {isAdminRoute && state.position === 'fmoh_admin' && (
        <FmohAdminDashboard
          state={state}
          currentScreen={currentScreen}
          onNavigate={(r, reset) => navigate(r, reset)}
        />
      )}

      {isAdminRoute && state.position === 'ncdc_admin' && (
        <NcdcAdminDashboard
          state={state}
          currentScreen={currentScreen}
          onNavigate={(r, reset) => navigate(r, reset)}
          onUpdateSurveillanceCase={handleUpdateSurveillanceCase}
        />
      )}

      {isAdminRoute &&
        (state.position === 'facility_admin' || state.position === 'creator') && (
          <FacilityAdminDashboard
            state={state}
            currentScreen={currentScreen}
            onNavigate={(r, reset) => navigate(r, reset)}
            onSetStaffStatus={(staffId, status) => {
              setState((prev) => ({
                ...prev,
                staffList: prev.staffList.map((s) =>
                  s.id === staffId ? { ...s, status } : s
                ),
              }));
              const target = state.staffList.find((s) => s.id === staffId);
              showToast(`${target?.name || 'Account'}: ${status}`);
            }}
          />
        )}

      {!isAdmin && currentScreen === 'home' && (
        <HomeView
          state={state}
          onNavigate={(r, reset) => navigate(r, reset)}
          onSelectService={() => navigate('search')}
          onAcceptReferral={(refId) => {
            const ref = state.referrals.find((r) => r.id === refId);
            if (!ref) return;
            const stamp = nowTimeLabel();
            setState((prev) => ({
              ...prev,
              referrals: prev.referrals.map((r) =>
                r.id === refId ? { ...r, status: 'Accepted', acceptedAt: stamp } : r
              ),
              notifications: [
                {
                  uid: `notif-${Date.now()}`,
                  kind: 'ref',
                  patientId: ref.patientId,
                  patientName: ref.patientName,
                  text: `Referral accepted by ${ref.to}`,
                  read: false,
                  time: stamp,
                },
                ...prev.notifications,
              ],
            }));
            showToast(`Accepted. ${ref.from} is notified.`);
          }}
          onOpenReferralOutcome={(refId) => {
            setActiveReferralId(refId);
            navigate('rfo');
          }}
          onLogout={handleLogout}
          onToast={showToast}
        />
      )}

      {currentScreen === 'search' && (
        <PatientSearchView
          state={state}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onSelectPatient={(pid) => {
            setSelectedPatientId(pid);
            setProfileTab('Summary');
            navigate('profile', false, pid);
          }}
          onRegisterNew={() => navigate('register')}
        />
      )}

      {currentScreen === 'register' && (
        <RegisterPatientView
          existingPatients={state.patients}
          ninGateEnabled={state.ninGateEnabled}
          onSavePatient={(patientData) => {
            const ids = createNewPatientIdentifiers(state.patients);
            const cleanNin = normalizeNin(patientData.nin);
            setState((prev) => {
              const safeShortId = prev.patients.some((p) => p.shortId === ids.shortId)
                ? createNewPatientIdentifiers(prev.patients).shortId
                : ids.shortId;
              const newPatient: CareSyncState['patients'][number] = {
                ...patientData,
                id: ids.id,
                uuid: ids.uuid,
                shortId: safeShortId,
                shortIdStatus: ids.shortIdStatus,
                nin: cleanNin || undefined,
              };
              return {
                ...prev,
                patients: [...prev.patients, newPatient],
                verifiedPatients: { ...prev.verifiedPatients, [ids.id]: true },
                pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
                syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
                auditLog: [
                  `${prev.staffName} registered ${newPatient.name} (ID ${safeShortId})${
                    cleanNin ? ` · NIN ${maskNin(cleanNin)}` : ''
                  }`,
                  ...prev.auditLog,
                ],
              };
            });
            setSelectedPatientId(ids.id);
            setProfileTab('Summary');
            showToast(
              state.offline
                ? `Patient saved offline (ID ${ids.shortId}). Pending sync.`
                : `Patient registered (MaKSET ID ${ids.shortId}).`
            );
            setStack(['home', 'search', 'profile']);
          }}
          onSelectExisting={(pid) => {
            setSelectedPatientId(pid);
            setProfileTab('Summary');
            navigate('profile', false, pid);
          }}
          onToast={showToast}
        />
      )}

      {currentScreen === 'verify' && (
        <PatientVerifyView
          patient={currentPatient}
          offline={state.offline}
          onVerified={(method, emergencyReason) => {
            setState((prev) => ({
              ...prev,
              verifiedPatients: { ...prev.verifiedPatients, [currentPatient.id]: true },
              emergencyOverrides: emergencyReason
                ? { ...prev.emergencyOverrides, [currentPatient.id]: emergencyReason }
                : prev.emergencyOverrides,
              auditLog: [
                `${emergencyReason ? 'EMERGENCY override: ' : ''}${prev.staffName} opened ${
                  currentPatient.name
                } (${method})${emergencyReason ? `. Reason: ${emergencyReason}` : ''}`,
                ...prev.auditLog,
              ],
            }));
            showToast(
              emergencyReason ? 'Emergency access granted and logged.' : 'Identity confirmed'
            );
            const target = pendingNextRoute || 'profile';
            setPendingNextRoute(null);
            setStack((prev) => [...prev.slice(0, -1), target]);
          }}
          onToast={showToast}
        />
      )}

      {currentScreen === 'profile' && (
        <PatientProfileView
          state={state}
          patient={currentPatient}
          activeTab={profileTab}
          canEditNin={state.activePermissions.patients && !isAdmin}
          onTabChange={setProfileTab}
          onNavigate={(r) => navigate(r)}
          onContinueEncounter={handleOpenReadyEncounter}
          onUpdatePatientNin={handleUpdatePatientNin}
        />
      )}

      {currentScreen === 'hist' && (
        <PatientHistoryView
          state={state}
          patient={currentPatient}
          onStartEncounter={() => navigate('sel')}
          onShareHistory={() => navigate('shr')}
          onContinueEncounter={handleOpenReadyEncounter}
        />
      )}

      {currentScreen === 'shr' && (
        <ShareHistoryView
          state={state}
          patient={currentPatient}
          onShare={(channel, target, reason) => {
            setState((prev) => ({
              ...prev,
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
              syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
              shareLog: [
                {
                  uid: `shr-${Date.now()}`,
                  patientName: currentPatient.name,
                  channel,
                  target,
                  reason,
                  time: nowTimeLabel(),
                },
                ...prev.shareLog,
              ],
            }));
            showToast(`Shared by ${channel}. Recorded in the audit log.`);
          }}
        />
      )}

      {currentScreen === 'sel' && (
        <EncounterSelectView
          state={state}
          patient={currentPatient}
          onSelectType={handleStartEncounterType}
          onViewHistory={() => navigate('hist')}
        />
      )}

      {currentScreen === 'encounter' && draftEncounter && (
        <EncounterFormView
          state={state}
          patient={currentPatient}
          draft={draftEncounter}
          onUpdateDraft={setDraftEncounter}
          onSendLabOrder={handleSendLabOrder}
          onSendPharmacyOrder={handleSendPharmacyOrder}
          onSaveAndWaitForLab={handleSaveAndWaitForLab}
          onCompleteEncounter={handleCompleteEncounter}
          onBackHome={() => setStack(['home'])}
          onToast={showToast}
        />
      )}

      {currentScreen === 'tasks' && (
        <TasksView
          state={state}
          onOpenLabTask={(uid) => {
            setActiveTask({ kind: 'lab', uid });
            navigate('tdet');
          }}
          onOpenPharmTask={(uid) => {
            setActiveTask({ kind: 'ph', uid });
            navigate('tdet');
          }}
        />
      )}

      {currentScreen === 'tdet' && activeTask && (
        <TaskDetailView
          kind={activeTask.kind}
          patientName={
            (activeTask.kind === 'lab'
              ? state.labQueue.find((t) => t.uid === activeTask.uid)?.patientName
              : state.pharmQueue.find((t) => t.uid === activeTask.uid)?.patientName) ||
            'Patient'
          }
          items={
            (activeTask.kind === 'lab'
              ? state.labQueue.find((t) => t.uid === activeTask.uid)?.items
              : state.pharmQueue.find((t) => t.uid === activeTask.uid)?.items) || []
          }
          medicationOrders={
            activeTask.kind === 'ph'
              ? state.pharmQueue.find((t) => t.uid === activeTask.uid)?.medicationOrders
              : undefined
          }
          onSubmit={handleTaskSubmit}
          onToast={showToast}
        />
      )}

      {currentScreen === 'notif' && (
        <NotificationsView
          state={state}
          onOpenReadyEncounter={handleOpenReadyEncounter}
          onOpenNotification={handleOpenNotification}
        />
      )}

      {currentScreen === 'ref' && (
        <ReferPatientView
          state={state}
          patient={currentPatient}
          onCreateReferral={({ to, reason, urgency, treatmentGiven }) => {
            const newRef: Referral = {
              id: `REF-${1001 + state.referrals.length}`,
              patientId: currentPatient.id,
              patientName: currentPatient.name,
              from: state.activeFacility,
              to,
              reason,
              urgency,
              treatmentGiven,
              summaryLines: buildSummaryLines(currentPatient, state.encounters),
              status: state.offline ? 'Queued' : 'Delivered',
              time: nowTimeLabel(),
              feedback: '',
            };
            setState((prev) => ({
              ...prev,
              referrals: [newRef, ...prev.referrals],
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
              syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
            }));
            setActiveReferralId(newRef.id);
            showToast(
              state.offline
                ? 'Saved offline. Referral will send automatically when online.'
                : `Referral delivered to ${to}. Prompt auto-accept if immediate confirmation is needed.`
            );
            navigate('note');
          }}
          onToast={showToast}
        />
      )}

      {currentScreen === 'note' && activeReferral && (
        <ReferralNoteView
          referral={activeReferral}
          patientDisplayId={getDisplayPatientId(
            state.patients.find((p) => p.id === activeReferral.patientId)
          )}
          isRegisteredFacility={isRegisteredReferralDest}
          onPromptAutoAccept={handlePromptAutoAccept}
          onViewAllReferrals={() => navigate('refs', true)}
          onToast={showToast}
        />
      )}

      {currentScreen === 'refs' && (
        <ReferralsListView
          state={state}
          onPromptAutoAccept={handlePromptAutoAccept}
          onViewNote={(id) => {
            setActiveReferralId(id);
            navigate('note');
          }}
        />
      )}

      {currentScreen === 'rfo' && activeReferral && (
        <ReferralOutcomeView
          referral={activeReferral}
          onSubmitFeedback={(outcome, note) => {
            const fbText = note ? `${outcome}: ${note}` : outcome;
            setState((prev) => ({
              ...prev,
              referrals: prev.referrals.map((r) =>
                r.id === activeReferral.id ? { ...r, status: 'Completed', feedback: fbText } : r
              ),
              notifications: [
                {
                  uid: `notif-${Date.now()}`,
                  kind: 'ref',
                  patientId: activeReferral.patientId,
                  patientName: activeReferral.patientName,
                  text: `Referral feedback from ${activeReferral.to}: ${fbText}`,
                  read: false,
                  time: nowTimeLabel(),
                },
                ...prev.notifications,
              ],
            }));
            showToast(`Feedback sent to ${activeReferral.from}`);
            goBack();
          }}
        />
      )}

      {currentScreen === 'reports' && (
        <ReportsView
          state={state}
          onNavigate={(r) => navigate(r)}
          onToast={showToast}
        />
      )}

      {currentScreen === 'dash' && (
        <DashboardsView
          offline={state.offline}
          facilityName={state.facilityConfig.name}
          facilityLga={state.facilityConfig.lga}
          facilityState={state.facilityConfig.stateName}
          onNavigateSurveillance={() => navigate('surv')}
        />
      )}

      {currentScreen === 'surv' && (
        <SurveillanceView state={state} onNotifyCase={() => navigate('cs')} />
      )}

      {currentScreen === 'cs' && (
        <CaseNotificationView
          patient={currentPatient}
          onSubmitCase={({ disease, onsetDate, symptoms, sampleTaken, notes }) => {
            const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
            setState((prev) => {
              const matchedFac =
                prev.facilities.find(
                  (f) =>
                    f.id === prev.facilityConfig.facilityId ||
                    f.name === prev.activeFacility
                ) || prev.facilities[0];
              const newSurv: SurveillanceNotification = {
                id: `SURV-${100 + prev.surveillanceNotifications.length + 1}`,
                disease,
                onsetDate,
                reportedAt: stamp,
                facilityId: matchedFac?.id || prev.facilityConfig.facilityId || 'fac-bau-kat-001',
                lgaId: matchedFac?.lgaId || prev.facilityConfig.lgaId || 'lga-bau-katagum',
                stateId: matchedFac?.stateId || prev.facilityConfig.stateId || 'state-bauchi',
                patientId: currentPatient.id,
                patientLabel: `${currentPatient.name.split(' ')[0]} · ID ${getDisplayPatientId(currentPatient)}`,
                ageGroup: currentPatient.age,
                sex: currentPatient.sex,
                symptoms: symptoms.length > 0 ? symptoms : ['Clinical suspicion'],
                sampleTaken,
                caseClassification: 'Suspected',
                investigationStatus:
                  sampleTaken === 'Yes' ? 'Sample Collected' : 'Pending Investigation',
                confirmationStatus: 'Pending Lab',
                isNewAlert: true,
                reportedBy: prev.staffName,
                notes: notes || 'Reported directly from clinical consultation.',
                isSampleData: false,
                history: [
                  {
                    time: stamp,
                    actor: `${prev.staffName} (${matchedFac?.name || prev.activeFacility})`,
                    action: `Submitted suspected ${disease} notification`,
                  },
                ],
              };
              return {
                ...prev,
                pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
                syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
                caseNotifications: [
                  {
                    uid: `cn-${Date.now()}`,
                    patientId: currentPatient.id,
                    patientName: currentPatient.name,
                    disease,
                    onsetDate,
                    symptoms,
                    sampleTaken,
                    notes,
                    time: nowTimeLabel(),
                    synced: !prev.offline,
                  },
                  ...prev.caseNotifications,
                ],
                surveillanceNotifications: [newSurv, ...prev.surveillanceNotifications],
              };
            });
            showToast(
              state.offline
                ? 'Case notification saved offline. Reaches LGA surveillance officer when online.'
                : 'Case notification sent to LGA surveillance officer.'
            );
            goBack();
          }}
        />
      )}

      {currentScreen === 'more' && (
        <SyncMoreView
          state={state}
          onSyncNow={handleSyncNow}
          onNavigate={(r) => navigate(r)}
          onResetDemoData={resetDemoDataHandler}
          onLogout={handleLogout}
        />
      )}

      {currentScreen === 'stf' && (
        <StaffManagementView
          state={state}
          onSetStaffStatus={(staffId: string, status: StaffStatus) => {
            setState((prev) => ({
              ...prev,
              staffList: prev.staffList.map((s) =>
                s.id === staffId ? { ...s, status } : s
              ),
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
            }));
            const target = state.staffList.find((s) => s.id === staffId);
            showToast(`${target?.name || 'Staff'}: ${status}`);
          }}
          onUpdateStaffPermissions={(staffId: string, permissions: AccessPermissions) => {
            setState((prev) => ({
              ...prev,
              staffList: prev.staffList.map((s) =>
                s.id === staffId ? { ...s, permissions } : s
              ),
              activePermissions:
                prev.staffId === staffId ? permissions : prev.activePermissions,
              auditLog: [
                `${prev.staffName} updated access control permissions for ${
                  prev.staffList.find((s) => s.id === staffId)?.name || staffId
                }`,
                ...prev.auditLog,
              ],
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
            }));
            showToast('Access control permissions updated');
          }}
          onEnrollStaff={({ name, username, password, email, role, permissions }) => {
            const prefix = { nurse: 'NRS', lab: 'LAB', pharm: 'PHM', asst: 'AST' }[role];
            const id = `${prefix}-${1000 + state.staffList.length}`;
            setState((prev) => ({
              ...prev,
              staffList: [
                ...prev.staffList,
                {
                  id,
                  username,
                  password,
                  name,
                  email,
                  role,
                  fac: prev.facilityConfig.name,
                  facilityId: prev.facilityConfig.facilityId,
                  status: 'Active',
                  permissions,
                },
              ],
              auditLog: [
                `${prev.staffName} enrolled ${name} (@${username}, ${id}) with custom access control`,
                ...prev.auditLog,
              ],
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
            }));
            showToast(`${name} enrolled (${id}). Username: ${username}`);
          }}
          onToast={showToast}
        />
      )}

    </AppShell>
  );
}
