import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isSupabaseConfigured } from './lib/supabase';
import { AppShell } from './components/AppShell';
import { EncounterFormView } from './components/EncounterFormView';
import { FacilityOnboardingScreen } from './components/FacilityOnboardingScreen';
import { HomeView } from './components/HomeView';
import { LoginScreen, type PendingPasswordSetup } from './components/LoginScreen';
import { PWAInstallPromptBanner } from './components/PWAInstallButton';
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
  defaultPermissionsForRole,
  ENCOUNTER_FLAGS,
  isAdminRole,
  ROLE_LABELS,
  UNCONFIGURED_FACILITY_CONFIG,
} from './data/initialData';
import {
  addDaysIso,
  getEncounterEligibility,
  todayIsoDate,
} from './utils/clinicalEligibility';
import {
  AccessPermissions,
  AdminAccount,
  AdminViewContext,
  CareSyncState,
  DiagnosticAttachment,
  Encounter,
  EncounterType,
  Facility,
  FacilityConfig,
  FacilityStatus,
  InvestigationStatus,
  MedicationOrder,
  Patient,
  ProfileTab,
  Referral,
  ScreenRoute,
  StaffStatus,
  SurveillanceCaseClassification,
  SurveillanceNotification,
} from './types/caresync';
import { mergeEncounterAttachments } from './utils/diagnosticAttachments';
import {
  adminGeoRepository,
  auditRepository,
  authCacheRepository,
  bootstrapSqliteMigration,
  encounterRepository,
  loadCareSyncStateFromSqlite,
  outboxRepository,
  patientRepository,
  queueRepository,
  referralRepository,
  resetSqliteDemoDatabase,
  surveillanceRepository,
} from './repositories';
import type { OutboxEntry } from './repositories/types';
import {
  checkNinBlindHashAcrossFacilities,
  type CrossFacilityPatientMatch,
  hydratePatientLongitudinalFromCloud,
  listConflictedNinEntries,
  type NinConflictMatch,
  type PendingNinConflict,
  pushFacilityHealthMetricsToCloud,
  pushFacilityMutationNow,
  pushGlobalSystemSettingToCloud,
  type RealtimeChangeNotice,
  resolveNinConflictClearLocal,
  searchCrossFacilityPatientsInCloud,
  subscribeCloudRealtimeChanges,
  syncClinicalDataWithCloud,
  trySyncAvatarToCloud,
} from './services/cloudSyncService';
import { scopeCareSyncStateForSession } from './utils/adminSelectors';
import { playAlertChime } from './utils/audio';
import {
  getInitialNetworkConnected,
  getInviteRedirectUrl,
  initNativeShell,
  subscribeAppUrlOpen,
  subscribeNativeBackButton,
  subscribeNetworkStatus,
  syncNativeStatusBar,
} from './utils/mobile';
import {
  createNewPatientIdentifiers,
  generatePatientUuid,
  getDisplayPatientId,
  isValidNin,
  maskNin,
  normalizeNin,
} from './utils/patientIdentity';
import {
  FACILITY_ONBOARDING_DISABLED_FOR_DEMO,
  getPostSplashRoute,
  hydrateCareSyncState,
  verifyStaffOnboarding,
} from './utils/sessionFlow';
import { getTaskCenterAccess } from './utils/taskAccess';
import {
  type AuthenticatedSessionPayload,
  authenticateStaffOrAdmin,
  completeInvitedOnboardingSetup,
  completePasswordRecovery,
  completePendingPasswordChange,
  consumeInviteUrlIfPresent,
  deriveCanonicalStaffAuthEmail,
  type InviteSessionContext,
  registerDeviceInSupabase,
  requestPasswordRecoveryEmail,
  signOutMaKsetSession,
  syncStaffAccountProvisioning,
  verifyStaffFacilityInSupabase,
} from './services/supabaseAuthService';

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
  const [inviteContext, setInviteContext] = useState<InviteSessionContext | null>(null);
  const [pendingPasswordSetup, setPendingPasswordSetup] =
    useState<PendingPasswordSetup | null>(null);
  const pendingAuthSessionRef = useRef<AuthenticatedSessionPayload | null>(null);

  const [darkMode, setDarkMode] = useState(false);
  const [stack, setStack] = useState<ScreenRoute[]>(['splash']);
  const [selectedPatientId, setSelectedPatientId] = useState<string>(
    initialState.patients[0]?.id || ''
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
  const [pendingNinConflicts, setPendingNinConflicts] = useState<PendingNinConflict[]>([]);
  const [ninConflictBusyId, setNinConflictBusyId] = useState<string | null>(null);
  const [syncIssues, setSyncIssues] = useState<OutboxEntry[]>([]);
  const [needsCloudReconnect, setNeedsCloudReconnect] = useState(false);
  const [reconnectModalOpen, setReconnectModalOpen] = useState(false);
  const [reconnectPassword, setReconnectPassword] = useState('');
  const [reconnectingCloud, setReconnectingCloud] = useState(false);
  const [reconnectError, setReconnectError] = useState<string | null>(null);
  const [postInviteInstallOpen, setPostInviteInstallOpen] = useState(false);
  const dismissedNinConflictIdsRef = useRef<Set<number>>(new Set());
  const toastTimerRef = useRef<number | null>(null);
  const sqliteReadyRef = useRef(false);
  const sqliteStartupPromiseRef = useRef<Promise<void> | null>(null);
  const inviteCheckPromiseRef = useRef<Promise<boolean> | null>(null);
  const inviteDetectedRef = useRef(false);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const stackRef = useRef<ScreenRoute[]>(stack);
  const offlineRef = useRef(state.offline);
  const stateRef = useRef<CareSyncState>(state);
  const autoSyncTimerRef = useRef<number | null>(null);
  const performSyncRef = useRef<
    ((options?: { toastMessage?: string; silent?: boolean }) => Promise<void>) | null
  >(null);

  const scheduleAutoSync = useCallback(
    (
      delayMs = 250,
      options?: { toastMessage?: string; silent?: boolean }
    ) => {
      if (offlineRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (autoSyncTimerRef.current) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
      autoSyncTimerRef.current = window.setTimeout(() => {
        autoSyncTimerRef.current = null;
        void performSyncRef.current?.(options);
      }, delayMs);
    },
    []
  );

  const enqueuePersist = useCallback(
    (task: () => Promise<void>) => {
      const run = async () => {
        try {
          await task();
          const counts = await outboxRepository.getCounts().catch(() => null);
          if (counts) {
            setState((prev) =>
              prev.pendingCount === counts.pending
                ? prev
                : { ...prev, pendingCount: counts.pending }
            );
            if (counts.pending > 0 && !offlineRef.current) {
              scheduleAutoSync(250, { silent: true });
            }
          }
        } catch (err) {
          console.error('[MaKSET SQLite] Persistence operation error:', err);
        }
      };
      writeQueueRef.current = writeQueueRef.current.then(run, run);
    },
    [scheduleAutoSync]
  );

  const resolveFacilityId = useCallback(
    (cur: CareSyncState, facilityName?: string): string => {
      const targetName = (facilityName || cur.activeFacility || '').trim().toLowerCase();
      if (targetName) {
        const byName = cur.facilities.find(
          (f) => f.name.trim().toLowerCase() === targetName
        );
        if (byName) return byName.id;
      }
      return cur.facilityConfig.facilityId || cur.facilities[0]?.id || '';
    },
    []
  );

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

    const startupTask = (async () => {
      try {
        const migrationReport = await bootstrapSqliteMigration();
        if (!active) return;

        const cur = stateRef.current;
        const hydrated = await loadCareSyncStateFromSqlite(offlineRef.current, {
          position: cur.position,
          effectiveRole: cur.effectiveRole,
          activePermissions: cur.activePermissions,
          staffName: cur.staffName,
          staffId: cur.staffId,
          activeAdminAccountId: cur.activeAdminAccountId,
          viewingFacilityId: cur.viewingFacilityId,
          adminViewContext: cur.adminViewContext,
          activeFacility: cur.facilityConfig.configured ? cur.activeFacility : undefined,
          assistantGranted: cur.assistantGranted,
        });
        const outboxCounts = await outboxRepository.getCounts().catch(() => null);
        if (!active) return;

        sqliteReadyRef.current = true;
        const scopedStartupState =
          cur.position !== 'supreme_admin' &&
          (hydrated.state.facilityConfig.configured || Boolean(cur.activeAdminAccountId))
            ? scopeCareSyncStateForSession(hydrated.state)
            : hydrated.state;
        setState(
          outboxCounts
            ? { ...scopedStartupState, pendingCount: outboxCounts.pending }
            : scopedStartupState
        );
        setSelectedPatientId((prevPid) => {
          const mapped = migrationReport.patientIdMappings[prevPid] || prevPid;
          if (hydrated.state.patients.some((p) => p.id === mapped)) {
            return mapped;
          }
          return hydrated.state.patients[0]?.id || mapped;
        });
        setActiveReferralId((prevRef) =>
          hydrated.state.referrals.some((r) => r.id === prevRef)
            ? prevRef
            : hydrated.state.referrals[0]?.id || ''
        );
        if (hydrated.invalidStoredFacilityNotice) {
          setOnboardingNotice(hydrated.invalidStoredFacilityNotice);
        }
        if (outboxCounts && (outboxCounts.conflict > 0 || outboxCounts.failed > 0)) {
          const [conflicts, issues] = await Promise.all([
            listConflictedNinEntries().catch(() => []),
            outboxRepository.listIssues().catch(() => []),
          ]);
          if (active) {
            if (conflicts.length > 0) setPendingNinConflicts(conflicts);
            setSyncIssues(issues);
          }
        }
        if (!offlineRef.current) {
          scheduleAutoSync(350, { silent: true });
        }
      } catch (err) {
        console.error('[MaKSET SQLite] Startup migration/hydration error:', err);
      }
    })();

    sqliteStartupPromiseRef.current = startupTask;

    return () => {
      active = false;
    };
  }, []);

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

  useEffect(() => {
    let active = true;

    const handleIncomingUrl = async (incomingUrl?: string): Promise<boolean> => {
      const result = await consumeInviteUrlIfPresent(incomingUrl);
      if (!active || !result.detected) return false;
      inviteDetectedRef.current = true;
      if (result.error) {
        setInviteContext(null);
        setOnboardingNotice(result.error);
        setStack(['login']);
        showToast(result.error);
        return true;
      }
      if (result.recovery) {
        setOnboardingNotice(null);
        setInviteContext(null);
        pendingAuthSessionRef.current = null;
        setPendingPasswordSetup({
          accountId: result.recovery.accountId || '',
          staffName: result.recovery.staffName,
          usernameOrCode: result.recovery.usernameOrCode,
          facilityName: result.recovery.facilityName,
          mode: 'recovery',
        });
        setStack(['login']);
        return true;
      }
      if (result.invite) {
        setOnboardingNotice(null);
        setPendingPasswordSetup(null);
        pendingAuthSessionRef.current = null;
        setInviteContext(result.invite);
        setStack(['onboarding']);
        return true;
      }
      return false;
    };

    inviteCheckPromiseRef.current = handleIncomingUrl();
    const unsubDeepLink = subscribeAppUrlOpen((url) => {
      void handleIncomingUrl(url);
    });

    return () => {
      active = false;
      unsubDeepLink();
    };
  }, [showToast]);

  const performSync = useCallback(
    async (options?: { toastMessage?: string; silent?: boolean }) => {
      if (
        offlineRef.current ||
        (typeof navigator !== 'undefined' && !navigator.onLine)
      ) {
        setState((prev) => (prev.offline ? prev : { ...prev, offline: true }));
        return;
      }

      // Let any queued SQLite mutations commit before draining outbox
      await writeQueueRef.current.catch(() => {});

      const cloudRes = await syncClinicalDataWithCloud({
        isOffline: offlineRef.current,
      });

      if (!cloudRes.executed) {
        if (cloudRes.reason === 'unauthenticated') {
          const activeRoute = stackRef.current[stackRef.current.length - 1];
          const isSignedInScreen =
            activeRoute !== 'splash' &&
            activeRoute !== 'login' &&
            activeRoute !== 'onboarding';
          if (isSignedInScreen && isSupabaseConfigured) {
            setNeedsCloudReconnect(true);
          }
          setState((prev) =>
            prev.pendingCount === cloudRes.pendingOutboxCount
              ? prev
              : { ...prev, pendingCount: cloudRes.pendingOutboxCount }
          );
        }
        return;
      }

      setNeedsCloudReconnect(false);

      const cur = stateRef.current;
      const syncLabel = nowTimeLabel();
      const effectivePending = cloudRes.pendingOutboxCount;
      const nextSyncedCount = cur.syncedCount + cloudRes.pushedCount;

      if (cloudRes.pushedCount > 0 || cloudRes.pulledCount > 0) {
        await adminGeoRepository.setSetting('pendingCount', effectivePending);
        await adminGeoRepository.setSetting('syncedCount', nextSyncedCount);
        await adminGeoRepository.setSetting('lastSyncedLabel', syncLabel);
      }

      if (
        cloudRes.pushedCount > 0 ||
        cloudRes.pulledCount > 0 ||
        cloudRes.reconciledPatientIds.length > 0 ||
        cloudRes.incomingReferrals.length > 0
      ) {
        const latest = stateRef.current;
        const hydrated = await loadCareSyncStateFromSqlite(offlineRef.current, {
          position: latest.position,
          effectiveRole: latest.effectiveRole,
          activePermissions: latest.activePermissions,
          staffName: latest.staffName,
          staffId: latest.staffId,
          activeAdminAccountId: latest.activeAdminAccountId,
          viewingFacilityId: latest.viewingFacilityId,
          adminViewContext: latest.adminViewContext,
          activeFacility: latest.activeFacility,
          assistantGranted: latest.assistantGranted,
        });
        setState((prev) =>
          scopeCareSyncStateForSession({
            ...hydrated.state,
            offline: offlineRef.current,
            pendingCount: effectivePending,
            syncedCount: nextSyncedCount,
            lastSyncedLabel: syncLabel,
            verifiedPatients: prev.verifiedPatients,
            emergencyOverrides: prev.emergencyOverrides,
            muteSound: prev.muteSound,
            ninGateEnabled: hydrated.state.ninGateEnabled,
          })
        );
      } else {
        setState((prev) =>
          scopeCareSyncStateForSession({
            ...prev,
            offline: false,
            pendingCount: effectivePending,
            syncedCount: nextSyncedCount,
            lastSyncedLabel: syncLabel,
          })
        );
      }

      const activeNinConflicts = cloudRes.ninConflicts.filter(
        (c) => !dismissedNinConflictIdsRef.current.has(c.outboxId)
      );
      if (activeNinConflicts.length > 0) {
        setPendingNinConflicts(activeNinConflicts);
      }

      const refreshedIssues = await outboxRepository.listIssues().catch(() => []);
      setSyncIssues(refreshedIssues);

      if (activeNinConflicts.length > 0) {
        showToast(
          `Duplicate NIN detected for ${activeNinConflicts[0].localPatientName}. Resolve conflict to complete sync.`
        );
      } else if (cloudRes.incomingReferrals.length > 0) {
        playAlertChime(stateRef.current.muteSound);
        showToast(
          `Incoming referral received for ${cloudRes.incomingReferrals[0].patientName} from ${cloudRes.incomingReferrals[0].fromFacilityName}.`
        );
      } else if (cloudRes.reconciledPatientIds.length > 0) {
        const reassigned = cloudRes.reconciledPatientIds.filter(
          (r) => r.previousShortId !== r.confirmedShortId
        );
        if (reassigned.length > 0) {
          showToast(
            `Digital Health ID confirmed (${reassigned[0].confirmedShortId}).`
          );
        } else if (options?.toastMessage && !options.silent) {
          showToast(options.toastMessage);
        }
      } else if (options?.toastMessage && !options.silent) {
        showToast(options.toastMessage);
      }
    },
    [showToast]
  );

  useEffect(() => {
    performSyncRef.current = performSync;
  }, [performSync]);

  // Automatic real-connectivity offline/online detection + foreground auto-sync
  useEffect(() => {
    let mounted = true;
    getInitialNetworkConnected().then((connected) => {
      if (!mounted) return;
      setState((prev) => ({ ...prev, offline: !connected }));
      if (connected) {
        scheduleAutoSync(400, { silent: true });
      }
    });

    const unsubscribe = subscribeNetworkStatus((connected) => {
      if (!mounted) return;
      if (connected) {
        const wasOffline = offlineRef.current;
        offlineRef.current = false;
        setState((prev) => ({ ...prev, offline: false }));
        if (wasOffline) {
          showToast('Internet connection restored. Auto-syncing records…');
          scheduleAutoSync(600, {
            toastMessage: 'Connection restored. Cloud sync complete.',
          });
        }
      } else {
        offlineRef.current = true;
        if (autoSyncTimerRef.current) {
          window.clearTimeout(autoSyncTimerRef.current);
          autoSyncTimerRef.current = null;
        }
        setState((prev) => ({ ...prev, offline: true }));
        showToast('Network connection lost. Working offline safely on this device.');
      }
    });

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'hidden') return;
      if (!offlineRef.current && navigator.onLine) {
        scheduleAutoSync(350, { silent: true });
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      mounted = false;
      unsubscribe();
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      if (autoSyncTimerRef.current) {
        window.clearTimeout(autoSyncTimerRef.current);
        autoSyncTimerRef.current = null;
      }
    };
  }, [scheduleAutoSync, showToast]);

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

  const currentPatient: Patient | undefined = useMemo(
    () => state.patients.find((p) => p.id === selectedPatientId) || state.patients[0],
    [selectedPatientId, state.patients]
  );

  const isAuthenticatedScreen = !['splash', 'login', 'onboarding'].includes(currentScreen);
  const realtimeFacilityId = state.facilityConfig.configured
    ? state.facilityConfig.facilityId
    : null;

  useEffect(() => {
    if (!isSupabaseConfigured || state.offline || !isAuthenticatedScreen) {
      return;
    }

    return subscribeCloudRealtimeChanges({
      facilityId: realtimeFacilityId,
      role: state.position,
      onEvent: (notice: RealtimeChangeNotice) => {
        const cur = stateRef.current;

        if (notice.table === 'system_settings') {
          const key = String(notice.row.key || '');
          if (key === 'ninGateEnabled' && notice.eventType !== 'DELETE') {
            const enabled = Boolean(notice.row.value_json);
            if (cur.ninGateEnabled !== enabled) {
              setState((prev) => ({ ...prev, ninGateEnabled: enabled }));
              enqueuePersist(() =>
                adminGeoRepository.setGlobalSetting('ninGateEnabled', enabled, {
                  enqueueSync: false,
                })
              );
              showToast(
                enabled
                  ? 'NIN biometric verification gate enabled by Supreme Admin.'
                  : 'NIN biometric verification gate disabled by Supreme Admin.'
              );
            }
          }
          return;
        }

        if (notice.table === 'surveillance_notifications' && notice.eventType === 'INSERT') {
          const survId = String(notice.row.id || '');
          const alreadyLocal =
            Boolean(survId) && cur.surveillanceNotifications.some((s) => s.id === survId);
          if (!alreadyLocal) {
            playAlertChime(cur.muteSound);
            showToast('New IDSR surveillance alert received.');
          }
        } else if (notice.table === 'notifications' && notice.eventType === 'INSERT') {
          const notifId = String(notice.row.id || '');
          const alreadyLocal =
            Boolean(notifId) && cur.notifications.some((n) => n.uid === notifId);
          if (
            !alreadyLocal &&
            (cur.activePermissions.clinicalEncounters || cur.activePermissions.referrals)
          ) {
            playAlertChime(cur.muteSound);
            const msg = typeof notice.row.message === 'string' ? notice.row.message : '';
            if (msg) {
              showToast(msg);
            }
          }
        } else if (notice.table === 'lab_orders' && notice.eventType === 'INSERT') {
          const orderId = String(notice.row.id || '');
          const alreadyLocal = Boolean(orderId) && cur.labQueue.some((l) => l.uid === orderId);
          if (!alreadyLocal && getTaskCenterAccess(cur).showLabAlarm) {
            playAlertChime(cur.muteSound);
          }
        } else if (notice.table === 'pharmacy_orders' && notice.eventType === 'INSERT') {
          const orderId = String(notice.row.id || '');
          const alreadyLocal = Boolean(orderId) && cur.pharmQueue.some((p) => p.uid === orderId);
          if (!alreadyLocal && getTaskCenterAccess(cur).showPharmAlarm) {
            playAlertChime(cur.muteSound);
          }
        }

        scheduleAutoSync(250, { silent: true });
      },
    });
  }, [
    enqueuePersist,
    isAuthenticatedScreen,
    realtimeFacilityId,
    scheduleAutoSync,
    showToast,
    state.offline,
    state.position,
  ]);

  const unreadNotifications = useMemo(() => {
    const activeFacId = state.facilityConfig.facilityId || '';
    const pendingLabUids = new Set(
      state.labQueue.map((l) => l.encounterUid).filter(Boolean)
    );
    const readyCount = state.encounters.filter(
      (e) =>
        e.status === 'open' &&
        (!activeFacId || !e.facilityId || e.facilityId === activeFacId) &&
        !pendingLabUids.has(e.uid)
    ).length;
    const otherUnread = state.notifications.filter(
      (n) => !n.read && !(n.kind === 'lab' && readyCount > 0 && n.encounterUid)
    ).length;
    return readyCount + otherUnread;
  }, [
    state.encounters,
    state.facilityConfig.facilityId,
    state.labQueue,
    state.notifications,
  ]);

  const taskAccess = useMemo(
    () => getTaskCenterAccess(state),
    [state.position, state.effectiveRole, state.activePermissions]
  );

  const taskBadgeCount = useMemo(() => {
    return (
      (taskAccess.showLabAlarm ? state.labQueue.length : 0) +
      (taskAccess.showPharmAlarm ? state.pharmQueue.length : 0)
    );
  }, [
    taskAccess.showLabAlarm,
    taskAccess.showPharmAlarm,
    state.labQueue.length,
    state.pharmQueue.length,
  ]);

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
          if (route === 'tasks' && !getTaskCenterAccess(state).canOpenTaskScreen) {
            showToast('Task queue is restricted to authorized clinical, laboratory, and pharmacy staff.');
            return;
          }
          if (
            route === 'tdet' &&
            !getTaskCenterAccess(state).canFulfillLab &&
            !getTaskCenterAccess(state).canFulfillPharm
          ) {
            showToast('Only Laboratory or Pharmacy staff can open and complete orders.');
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
      const cur = stateRef.current;
      setState((prev) => {
        const oldName = prev.facilityConfig.name;
        const shouldMigrate = (fac: string) => Boolean(oldName && fac === oldName);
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
      enqueuePersist(() =>
        adminGeoRepository.saveDeviceConfig(nextConfig, {
          actorId: cur.staffId,
          actorName: cur.staffName,
        })
      );
      showToast(`Device facility bound to ${cleanName}`);
    },
    [enqueuePersist, showToast]
  );

  const handleCreateFacility = useCallback(
    async (
      payload: Omit<Facility, 'id' | 'isSample'>
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
        await sqliteStartupPromiseRef.current;
      }

      const cur = stateRef.current;
      const randSuffix = Math.random().toString(36).slice(2, 6);
      const uniqueDiscriminator = `${String(Date.now()).slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
      const newId = `fac-${Date.now()}-${randSuffix}`;
      const newFac: Facility = {
        ...payload,
        id: newId,
        isSample: false,
      };
      const cleanAdminName = payload.adminName?.trim() || '';
      const cleanAdminEmail = payload.adminEmail?.trim().toLowerCase() || '';

      let createdAdminAcc: AdminAccount | null = null;
      let createdOcStaff: CareSyncState['staffList'][number] | null = null;

      if (cleanAdminName && cleanAdminEmail) {
        const emailPrefix = cleanAdminEmail.split('@')[0]?.toLowerCase().replace(/[^a-z0-9._-]/g, '');
        const nameSlug = cleanAdminName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14);
        const baseUsername = emailPrefix || nameSlug || 'facadmin';
        const usedUsernames = new Set([
          ...cur.adminAccounts.map((a) => a.username.toLowerCase()),
          ...cur.staffList.map((s) => s.username.toLowerCase()),
        ]);
        let uniqueUsername = baseUsername;
        let suffix = 2;
        while (usedUsernames.has(uniqueUsername.toLowerCase())) {
          uniqueUsername = `${baseUsername}${suffix}`;
          suffix += 1;
        }

        const adminAccountId = `FAD-${uniqueDiscriminator}`;
        createdAdminAcc = {
          id: adminAccountId,
          username: `${uniqueUsername}.admin`,
          password: '',
          name: cleanAdminName,
          email: cleanAdminEmail,
          role: 'facility_admin',
          status: 'Active',
          assignedStateId: newFac.stateId,
          assignedLgaId: newFac.lgaId,
          assignedFacilityId: newId,
          createdAt: new Date().toISOString().slice(0, 10),
        };

        const ocStaffId = `OC-${uniqueDiscriminator}`;
        createdOcStaff = {
          id: ocStaffId,
          username: uniqueUsername,
          password: '',
          name: cleanAdminName,
          email: cleanAdminEmail,
          role: 'oc',
          facilityId: newId,
          fac: newFac.name,
          status: 'Active',
          permissions: defaultPermissionsForRole('oc'),
        };
      }

      const matchedState = cur.states.find((s) => s.id === newFac.stateId);
      const matchedLga = cur.lgas.find((l) => l.id === newFac.lgaId);
      let cloudInviteRes: Awaited<ReturnType<typeof syncStaffAccountProvisioning>> | null = null;

      if (!cur.offline && isSupabaseConfigured && createdOcStaff) {
        cloudInviteRes = await syncStaffAccountProvisioning({
          action: 'provision',
          accountId: createdOcStaff.id,
          staffCode: createdOcStaff.id,
          username: createdOcStaff.username,
          fullName: createdOcStaff.name,
          contactEmail: cleanAdminEmail,
          authLoginEmail: cleanAdminEmail,
          sendInvite: true,
          inviteRedirectTo: getInviteRedirectUrl(),
          role: createdOcStaff.role,
          status: createdOcStaff.status,
          assignedStateId: newFac.stateId,
          assignedLgaId: newFac.lgaId,
          assignedFacilityId: createdOcStaff.facilityId,
          facilityName: createdOcStaff.fac,
          stateRecord: matchedState,
          lgaRecord: matchedLga,
          facilityRecord: {
            id: newFac.id,
            code: newFac.code,
            name: newFac.name,
            type: newFac.type,
            customTypeLabel: newFac.customTypeLabel || null,
            stateId: newFac.stateId,
            stateName: newFac.stateName,
            lgaId: newFac.lgaId,
            lgaName: newFac.lga,
            ward: newFac.ward,
            address: newFac.address,
            status: newFac.status,
            adminName: newFac.adminName || null,
            adminEmail: newFac.adminEmail || null,
          },
          permissions: createdOcStaff.permissions,
        });

        if (!cloudInviteRes.synced) {
          return {
            ok: false,
            error:
              cloudInviteRes.error ||
              'Unable to save facility to Supabase and send the OC invitation email.',
          };
        }
      }

      const initialMetrics = {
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
      };

      setState((prev) => ({
        ...prev,
        facilities: [newFac, ...prev.facilities],
        adminAccounts: createdAdminAcc
          ? [...prev.adminAccounts, createdAdminAcc]
          : prev.adminAccounts,
        staffList: createdOcStaff ? [...prev.staffList, createdOcStaff] : prev.staffList,
        facilityMetrics: {
          ...prev.facilityMetrics,
          [newId]: initialMetrics,
        },
        auditLog: [
          cleanAdminName
            ? `${prev.staffName} registered facility ${newFac.name} (${newFac.lga}, ${newFac.stateName}) · Facility Admin/OC: ${cleanAdminName}`
            : `${prev.staffName} registered facility ${newFac.name} (${newFac.lga}, ${newFac.stateName})`,
          ...prev.auditLog,
        ],
      }));

      enqueuePersist(async () => {
        await adminGeoRepository.createFacility(newFac, {
          actorId: cur.staffId,
          actorName: cur.staffName,
        });
        await adminGeoRepository.upsertFacilityMetrics(initialMetrics);
        if (!cur.offline && isSupabaseConfigured) {
          await pushFacilityHealthMetricsToCloud(initialMetrics).catch(() => {});
        }
        if (createdAdminAcc) {
          await authCacheRepository.upsertAccount(
            {
              id: createdAdminAcc.id,
              authLoginEmail: `${createdAdminAcc.username}@staff.makset.ng`,
              staffCode: createdAdminAcc.id,
              username: createdAdminAcc.username,
              fullName: createdAdminAcc.name,
              contactEmail: createdAdminAcc.email,
              role: createdAdminAcc.role,
              status: createdAdminAcc.status,
              assignedStateId: createdAdminAcc.assignedStateId,
              assignedLgaId: createdAdminAcc.assignedLgaId,
              assignedFacilityId: createdAdminAcc.assignedFacilityId,
              facilityName: newFac.name,
              createdAt: createdAdminAcc.createdAt,
            },
            undefined,
            { actorId: cur.staffId, actorName: cur.staffName, enqueueSync: false }
          );
        }
        if (createdOcStaff) {
          const nowIso = new Date().toISOString();
          await authCacheRepository.upsertAccount(
            {
              id: createdOcStaff.id,
              authUserId: cloudInviteRes?.authUserId || null,
              authLoginEmail: cleanAdminEmail,
              staffCode: createdOcStaff.id,
              username: createdOcStaff.username,
              fullName: createdOcStaff.name,
              contactEmail: cleanAdminEmail,
              role: createdOcStaff.role,
              status: createdOcStaff.status,
              assignedStateId: newFac.stateId,
              assignedLgaId: newFac.lgaId,
              assignedFacilityId: createdOcStaff.facilityId,
              facilityName: createdOcStaff.fac,
              permissions: createdOcStaff.permissions,
              invitationStatus: cloudInviteRes?.invitationStatus || 'invited',
              invitedAt: cloudInviteRes?.invitedAt ?? nowIso,
              mustChangePassword:
                typeof cloudInviteRes?.mustChangePassword === 'boolean'
                  ? cloudInviteRes.mustChangePassword
                  : true,
            },
            undefined,
            { actorId: cur.staffId, actorName: cur.staffName, enqueueSync: cur.offline }
          );
        }
      });

      if (cloudInviteRes?.synced && createdOcStaff) {
        showToast(
          `Facility registered in Supabase & invitation sent to ${cleanAdminEmail} · OC Username: ${createdOcStaff.username} (${createdOcStaff.id})`
        );
      } else {
        showToast(
          createdOcStaff
            ? `Facility registered locally (offline): ${newFac.name} · OC Username: ${createdOcStaff.username} (${createdOcStaff.id})`
            : `Facility registered: ${newFac.name}`
        );
      }

      return { ok: true };
    },
    [enqueuePersist, showToast]
  );

  const handleUpdateFacility = useCallback(
    async (
      facilityId: string,
      updates: Partial<Facility>
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
        await sqliteStartupPromiseRef.current;
      }
      await writeQueueRef.current.catch(() => {});

      const cur = stateRef.current;
      const existing = cur.facilities.find((f) => f.id === facilityId);
      if (!existing) {
        return { ok: false, error: 'Facility record not found.' };
      }

      const nextName = updates.name?.trim() || existing.name;
      const nextCode =
        updates.code !== undefined ? updates.code.trim() : existing.code;

      if (
        nextCode &&
        cur.facilities.some(
          (f) =>
            f.id !== facilityId &&
            f.code.trim().toLowerCase() === nextCode.toLowerCase()
        )
      ) {
        return {
          ok: false,
          error: `Facility code "${nextCode}" is already assigned to another facility.`,
        };
      }

      const mergedUpdates: Partial<Facility> = {
        ...updates,
        name: nextName,
        code: nextCode || existing.code,
      };

      await adminGeoRepository.updateFacility(facilityId, mergedUpdates, {
        actorId: cur.staffId,
        actorName: cur.staffName,
      });

      if (!cur.offline && isSupabaseConfigured) {
        const cloudRes = await pushFacilityMutationNow(facilityId, 'update');
        if (!cloudRes.synced && cloudRes.error) {
          await adminGeoRepository.updateFacility(facilityId, existing, {
            actorId: cur.staffId,
            actorName: cur.staffName,
          });
          await outboxRepository.removeForEntity('facilities', facilityId);
          return {
            ok: false,
            error: cloudRes.error || 'Unable to sync facility changes to Supabase.',
          };
        }
      }

      const isDeviceBound =
        cur.facilityConfig.facilityId === facilityId ||
        cur.facilityConfig.name === existing.name;
      const updatedConfig: FacilityConfig = isDeviceBound
        ? {
            ...cur.facilityConfig,
            name: nextName,
            type: updates.type || cur.facilityConfig.type,
            lga: updates.lga || cur.facilityConfig.lga,
            lgaId: updates.lgaId || cur.facilityConfig.lgaId,
            stateName: updates.stateName || cur.facilityConfig.stateName,
            stateId: updates.stateId || cur.facilityConfig.stateId,
            ward: updates.ward || cur.facilityConfig.ward,
            code: mergedUpdates.code || cur.facilityConfig.code,
            address: updates.address || cur.facilityConfig.address,
          }
        : cur.facilityConfig;

      if (isDeviceBound) {
        enqueuePersist(() =>
          adminGeoRepository.saveDeviceConfig(updatedConfig, {
            actorId: cur.staffId,
            actorName: cur.staffName,
          })
        );
      }

      const outboxCounts = await outboxRepository.getCounts().catch(() => null);

      setState((prev) => {
        const prevMetric = prev.facilityMetrics[facilityId];
        const nextMetrics =
          updates.status && prevMetric
            ? {
                ...prev.facilityMetrics,
                [facilityId]: {
                  ...prevMetric,
                  reportingPerformancePct: updates.status === 'Active' ? 100 : 0,
                },
              }
            : prev.facilityMetrics;

        return {
          ...prev,
          facilities: prev.facilities.map((f) =>
            f.id === facilityId ? { ...f, ...mergedUpdates } : f
          ),
          facilityConfig: isDeviceBound ? updatedConfig : prev.facilityConfig,
          facilityMetrics: nextMetrics,
          staffList: prev.staffList.map((s) =>
            s.facilityId === facilityId || s.fac === existing.name
              ? { ...s, fac: nextName, facilityId }
              : s
          ),
          pendingCount: outboxCounts ? outboxCounts.pending : prev.pendingCount,
          auditLog: [`${prev.staffName} updated facility ${nextName}`, ...prev.auditLog],
        };
      });

      showToast(
        cur.offline
          ? `Facility updated offline (${nextName}). Will sync when online.`
          : `Facility details updated (${nextName})`
      );
      return { ok: true };
    },
    [enqueuePersist, showToast]
  );

  const handleChangeFacilityStatus = useCallback(
    async (
      facilityId: string,
      status: FacilityStatus
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
        await sqliteStartupPromiseRef.current;
      }
      await writeQueueRef.current.catch(() => {});

      const cur = stateRef.current;
      const existing = cur.facilities.find((f) => f.id === facilityId);
      if (!existing) {
        return { ok: false, error: 'Facility record not found.' };
      }

      await adminGeoRepository.changeFacilityStatus(facilityId, status, {
        actorId: cur.staffId,
        actorName: cur.staffName,
      });

      if (!cur.offline && isSupabaseConfigured) {
        const cloudRes = await pushFacilityMutationNow(facilityId, 'update');
        if (!cloudRes.synced && cloudRes.error) {
          await adminGeoRepository.changeFacilityStatus(facilityId, existing.status, {
            actorId: cur.staffId,
            actorName: cur.staffName,
          });
          await outboxRepository.removeForEntity('facilities', facilityId);
          showToast(cloudRes.error);
          return { ok: false, error: cloudRes.error };
        }
      }

      const outboxCounts = await outboxRepository.getCounts().catch(() => null);

      setState((prev) => {
        const target = prev.facilities.find((f) => f.id === facilityId);
        const prevMetric = prev.facilityMetrics[facilityId];
        return {
          ...prev,
          facilities: prev.facilities.map((f) =>
            f.id === facilityId ? { ...f, status } : f
          ),
          facilityMetrics: prevMetric
            ? {
                ...prev.facilityMetrics,
                [facilityId]: {
                  ...prevMetric,
                  reportingPerformancePct: status === 'Active' ? 100 : 0,
                },
              }
            : prev.facilityMetrics,
          pendingCount: outboxCounts ? outboxCounts.pending : prev.pendingCount,
          auditLog: [
            `${prev.staffName} set ${target?.name || facilityId} status to ${status}`,
            ...prev.auditLog,
          ],
        };
      });

      showToast(`Facility status updated to ${status}`);
      return { ok: true };
    },
    [showToast]
  );

  const handleDeleteFacility = useCallback(
    async (
      facilityId: string
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
        await sqliteStartupPromiseRef.current;
      }
      await writeQueueRef.current.catch(() => {});

      const cur = stateRef.current;
      const existing = cur.facilities.find((f) => f.id === facilityId);
      if (!existing) {
        return { ok: false, error: 'Facility record not found.' };
      }
      if (
        cur.facilityConfig.configured &&
        cur.facilityConfig.facilityId === facilityId
      ) {
        return {
          ok: false,
          error:
            'Clear this device facility binding in System Settings before archiving the currently bound facility.',
        };
      }

      if (!cur.offline && isSupabaseConfigured) {
        const cloudRes = await pushFacilityMutationNow(facilityId, 'delete');
        if (!cloudRes.synced && cloudRes.error) {
          return {
            ok: false,
            error: cloudRes.error || 'Unable to archive facility in Supabase.',
          };
        }
      }

      await adminGeoRepository.softDeleteFacility(
        facilityId,
        { actorId: cur.staffId, actorName: cur.staffName },
        { enqueueSync: cur.offline }
      );

      const outboxCounts = await outboxRepository.getCounts().catch(() => null);

      setState((prev) => {
        const nextMetrics = { ...prev.facilityMetrics };
        delete nextMetrics[facilityId];
        return {
          ...prev,
          facilities: prev.facilities.filter((f) => f.id !== facilityId),
          facilityMetrics: nextMetrics,
          viewingFacilityId:
            prev.viewingFacilityId === facilityId ? null : prev.viewingFacilityId,
          pendingCount: outboxCounts ? outboxCounts.pending : prev.pendingCount,
          auditLog: [
            `${prev.staffName} archived facility ${existing.name}`,
            ...prev.auditLog,
          ],
        };
      });

      showToast(
        cur.offline
          ? `Facility archived locally (${existing.name}). Will sync when online.`
          : `Facility archived: ${existing.name}`
      );
      return { ok: true };
    },
    [showToast]
  );

  const handleCreateAdminAccount = useCallback(
    async (
      payload: Omit<AdminAccount, 'id' | 'createdAt' | 'status'>
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
        await sqliteStartupPromiseRef.current;
      }

      const cur = stateRef.current;
      const cleanName = payload.name.trim();
      const cleanUsername = payload.username.trim().toLowerCase();
      const cleanEmail = payload.email.trim().toLowerCase();
      const cleanPassword = payload.password.trim();

      if (!cleanName || !cleanUsername) {
        return { ok: false, error: 'Enter a valid full name and username.' };
      }
      if (!cleanEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
        return { ok: false, error: 'Enter a valid administrative email address.' };
      }
      if (cleanPassword.length < 6) {
        return {
          ok: false,
          error: 'Temporary password must be at least 6 characters.',
        };
      }

      const duplicateUsername =
        cur.adminAccounts.some(
          (a) => a.username.trim().toLowerCase() === cleanUsername
        ) ||
        cur.staffList.some((s) => s.username.trim().toLowerCase() === cleanUsername);
      if (duplicateUsername) {
        return {
          ok: false,
          error: `Username "@${cleanUsername}" is already in use.`,
        };
      }

      const duplicateEmail =
        cur.adminAccounts.some(
          (a) => (a.email || '').trim().toLowerCase() === cleanEmail
        ) ||
        cur.staffList.some((s) => (s.email || '').trim().toLowerCase() === cleanEmail);
      if (duplicateEmail) {
        return {
          ok: false,
          error: `Email "${cleanEmail}" is already registered to another account.`,
        };
      }

      const prefixMap: Record<AdminAccount['role'], string> = {
        supreme_admin: 'SUP',
        lga_admin: 'LGA',
        state_admin: 'STA',
        fmoh_admin: 'FMO',
        ncdc_admin: 'NCD',
        facility_admin: 'FAD',
      };
      let newId = `${prefixMap[payload.role]}-${String(Date.now()).slice(-6)}${Math.floor(
        10 + Math.random() * 90
      )}`;
      while (
        cur.adminAccounts.some((a) => a.id === newId) ||
        cur.staffList.some((s) => s.id === newId)
      ) {
        newId = `${prefixMap[payload.role]}-${String(Date.now()).slice(-6)}${Math.floor(
          10 + Math.random() * 90
        )}`;
      }

      const assignedFacName =
        payload.role === 'facility_admin'
          ? cur.facilities.find((f) => f.id === payload.assignedFacilityId)?.name || ''
          : '';
      const matchedState = cur.states.find((s) => s.id === payload.assignedStateId);
      const matchedLga = cur.lgas.find((l) => l.id === payload.assignedLgaId);

      const authLoginEmail = deriveCanonicalStaffAuthEmail({
        contactEmail: cleanEmail,
        username: cleanUsername,
        staffCode: newId,
        id: newId,
      });

      let cloudRes: Awaited<ReturnType<typeof syncStaffAccountProvisioning>> | null = null;
      if (!cur.offline && isSupabaseConfigured) {
        cloudRes = await syncStaffAccountProvisioning({
          action: 'provision',
          accountId: newId,
          staffCode: newId,
          username: cleanUsername,
          fullName: cleanName,
          contactEmail: cleanEmail,
          authLoginEmail,
          password: cleanPassword,
          role: payload.role,
          status: 'Active',
          assignedStateId: payload.assignedStateId,
          assignedLgaId: payload.assignedLgaId,
          assignedFacilityId: payload.assignedFacilityId,
          facilityName: assignedFacName,
          stateRecord: matchedState,
          lgaRecord: matchedLga,
        });

        if (!cloudRes.synced) {
          return {
            ok: false,
            error:
              cloudRes.error ||
              'Unable to provision administrative account in Supabase Auth.',
          };
        }
      }

      const account: AdminAccount = {
        ...payload,
        id: newId,
        name: cleanName,
        username: cleanUsername,
        email: cleanEmail,
        password: '',
        status: 'Active',
        createdAt: new Date().toISOString().slice(0, 10),
      };

      setState((prev) => ({
        ...prev,
        adminAccounts: [...prev.adminAccounts, account],
        pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
        auditLog: [
          `${prev.staffName} created ${ROLE_LABELS[payload.role]} account (${account.username})`,
          ...prev.auditLog,
        ],
      }));

      enqueuePersist(async () => {
        await authCacheRepository.upsertAccount(
          {
            id: account.id,
            authUserId: cloudRes?.authUserId || null,
            authLoginEmail,
            staffCode: account.id,
            username: account.username,
            fullName: account.name,
            contactEmail: account.email,
            role: account.role,
            status: account.status,
            assignedStateId: account.assignedStateId,
            assignedLgaId: account.assignedLgaId,
            assignedFacilityId: account.assignedFacilityId,
            facilityName: assignedFacName,
            createdAt: account.createdAt,
            mustChangePassword: cloudRes?.mustChangePassword ?? true,
          },
          cleanPassword,
          { actorId: cur.staffId, actorName: cur.staffName, enqueueSync: cur.offline }
        );
      });

      showToast(
        cur.offline
          ? `Admin account saved offline (@${account.username}). Pending cloud sync.`
          : `Admin account created & synced: @${account.username}`
      );
      return { ok: true };
    },
    [enqueuePersist, showToast]
  );

  const handleUpdateAdminAccount = useCallback(
    async (
      adminId: string,
      updates: {
        name: string;
        username: string;
        email: string;
        role: AdminAccount['role'];
        status: StaffStatus;
        assignedStateId?: string;
        assignedLgaId?: string;
        assignedFacilityId?: string;
        password?: string;
      }
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
        await sqliteStartupPromiseRef.current;
      }

      const cur = stateRef.current;
      const existing = cur.adminAccounts.find((a) => a.id === adminId);
      if (!existing) {
        return { ok: false, error: 'Administrative account not found.' };
      }

      const cleanName = updates.name.trim();
      const cleanUsername = updates.username.trim().toLowerCase();
      const cleanEmail = updates.email.trim().toLowerCase();
      const cleanPassword = updates.password?.trim() || '';

      if (!cleanName || !cleanUsername) {
        return { ok: false, error: 'Full name and username are required.' };
      }
      if (cleanEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
        return { ok: false, error: 'Enter a valid administrative email address.' };
      }
      if (cleanPassword && cleanPassword.length < 6) {
        return { ok: false, error: 'Reset password must be at least 6 characters.' };
      }

      const duplicateUsername =
        cur.adminAccounts.some(
          (a) => a.id !== adminId && a.username.trim().toLowerCase() === cleanUsername
        ) ||
        cur.staffList.some(
          (s) => s.id !== adminId && s.username.trim().toLowerCase() === cleanUsername
        );
      if (duplicateUsername) {
        return {
          ok: false,
          error: `Username "@${cleanUsername}" is already assigned to another account.`,
        };
      }

      if (cleanEmail) {
        const duplicateEmail =
          cur.adminAccounts.some(
            (a) =>
              a.id !== adminId && (a.email || '').trim().toLowerCase() === cleanEmail
          ) ||
          cur.staffList.some(
            (s) =>
              s.id !== adminId && (s.email || '').trim().toLowerCase() === cleanEmail
          );
        if (duplicateEmail) {
          return {
            ok: false,
            error: `Email "${cleanEmail}" is already registered to another account.`,
          };
        }
      }

      const isSelf = adminId === cur.staffId;
      const nextRole = isSelf ? existing.role : updates.role;
      const nextStatus = isSelf ? existing.status : updates.status;
      const assignedStateId =
        nextRole === 'state_admin' ||
        nextRole === 'lga_admin' ||
        nextRole === 'facility_admin'
          ? updates.assignedStateId
          : undefined;
      const assignedLgaId =
        nextRole === 'lga_admin' || nextRole === 'facility_admin'
          ? updates.assignedLgaId
          : undefined;
      const assignedFacilityId =
        nextRole === 'facility_admin' ? updates.assignedFacilityId : undefined;

      const assignedFacName = assignedFacilityId
        ? cur.facilities.find((f) => f.id === assignedFacilityId)?.name || ''
        : '';
      const matchedState = cur.states.find((s) => s.id === assignedStateId);
      const matchedLga = cur.lgas.find((l) => l.id === assignedLgaId);
      const effectiveEmail = cleanEmail || existing.email;

      if (!cur.offline && isSupabaseConfigured) {
        const cloudRes = await syncStaffAccountProvisioning({
          action: 'update_account',
          accountId: adminId,
          username: cleanUsername,
          fullName: cleanName,
          contactEmail: effectiveEmail,
          authLoginEmail: effectiveEmail,
          password: cleanPassword || undefined,
          role: nextRole,
          status: nextStatus,
          assignedStateId,
          assignedLgaId,
          assignedFacilityId,
          facilityName: assignedFacName,
          stateRecord: matchedState,
          lgaRecord: matchedLga,
        });

        if (!cloudRes.synced) {
          return {
            ok: false,
            error:
              cloudRes.error ||
              'Unable to update administrative account in Supabase Auth.',
          };
        }
      }

      setState((prev) => ({
        ...prev,
        adminAccounts: prev.adminAccounts.map((a) =>
          a.id === adminId
            ? {
                ...a,
                name: cleanName,
                username: cleanUsername,
                email: effectiveEmail,
                role: nextRole,
                status: nextStatus,
                assignedStateId,
                assignedLgaId,
                assignedFacilityId,
              }
            : a
        ),
        staffName: prev.staffId === adminId ? cleanName : prev.staffName,
        pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
        auditLog: [
          `${prev.staffName} updated administrative account ${cleanName} (@${cleanUsername})`,
          ...prev.auditLog,
        ],
      }));

      enqueuePersist(async () => {
        await authCacheRepository.updateAccountDetails(
          adminId,
          {
            fullName: cleanName,
            username: cleanUsername,
            contactEmail: effectiveEmail,
            authLoginEmail: effectiveEmail,
            role: nextRole,
            status: nextStatus,
            assignedStateId: assignedStateId || null,
            assignedLgaId: assignedLgaId || null,
            assignedFacilityId: assignedFacilityId || null,
            facilityName: assignedFacName,
          },
          { actorId: cur.staffId, actorName: cur.staffName },
          {
            enqueueSync: cur.offline,
            newPassword: cleanPassword || undefined,
          }
        );
      });

      showToast(
        cur.offline
          ? `Account updated locally (@${cleanUsername}). Will sync when online.`
          : `Administrative account updated & synced (@${cleanUsername})`
      );
      return { ok: true };
    },
    [enqueuePersist, showToast]
  );

  const handleDeleteAdminAccount = useCallback(
    async (
      adminId: string
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
        await sqliteStartupPromiseRef.current;
      }

      const cur = stateRef.current;
      const existing = cur.adminAccounts.find((a) => a.id === adminId);
      if (!existing) {
        return { ok: false, error: 'Administrative account not found.' };
      }
      if (adminId === cur.staffId) {
        return {
          ok: false,
          error: 'You cannot archive the currently signed-in account.',
        };
      }

      if (!cur.offline && isSupabaseConfigured) {
        const cloudRes = await syncStaffAccountProvisioning({
          action: 'delete_account',
          accountId: adminId,
        });
        if (!cloudRes.synced) {
          return {
            ok: false,
            error:
              cloudRes.error ||
              'Unable to archive administrative account in Supabase Auth.',
          };
        }
      }

      setState((prev) => ({
        ...prev,
        adminAccounts: prev.adminAccounts.filter((a) => a.id !== adminId),
        pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
        auditLog: [
          `${prev.staffName} archived administrative account ${existing.name} (@${existing.username})`,
          ...prev.auditLog,
        ],
      }));

      enqueuePersist(async () => {
        await authCacheRepository.softDeleteAccount(
          adminId,
          { actorId: cur.staffId, actorName: cur.staffName },
          { enqueueSync: cur.offline }
        );
      });

      showToast(
        cur.offline
          ? `Account archived locally (@${existing.username}). Will sync when online.`
          : `Administrative account archived (@${existing.username})`
      );
      return { ok: true };
    },
    [enqueuePersist, showToast]
  );

  const handleSetAdminStatus = useCallback(
    async (adminId: string, status: StaffStatus) => {
      const cur = stateRef.current;
      if (adminId === cur.staffId && status !== 'Active') {
        showToast('You cannot suspend your currently signed-in account.');
        return;
      }
      const existing = cur.adminAccounts.find((a) => a.id === adminId);
      if (!existing) return;

      if (!cur.offline && isSupabaseConfigured) {
        const res = await syncStaffAccountProvisioning({
          action: 'set_status',
          accountId: adminId,
          status,
        });
        if (!res.synced && res.error) {
          showToast(res.error);
          return;
        }
      }

      setState((prev) => ({
        ...prev,
        adminAccounts: prev.adminAccounts.map((a) =>
          a.id === adminId ? { ...a, status } : a
        ),
        pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
        auditLog: [
          `${prev.staffName} updated admin ${adminId} status to ${status}`,
          ...prev.auditLog,
        ],
      }));
      enqueuePersist(async () => {
        await authCacheRepository.setAccountStatus(
          adminId,
          status,
          {
            actorId: cur.staffId,
            actorName: cur.staffName,
          },
          { enqueueSync: cur.offline }
        );
      });
      showToast(`Administrative account status: ${status}`);
    },
    [enqueuePersist, showToast]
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
      const cur = stateRef.current;
      const existing = cur.surveillanceNotifications.find((n) => n.id === id);
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const nextClass = updates.caseClassification || existing?.caseClassification;
      const nextInv = updates.investigationStatus || existing?.investigationStatus;
      const nextConf = updates.confirmationStatus || existing?.confirmationStatus;
      const actionSummary = `Updated: ${nextClass} · ${nextInv} · ${nextConf}${
        updates.note ? ` — ${updates.note}` : ''
      }`;
      const actorLabel = `${cur.staffName} (${ROLE_LABELS[cur.position]})`;

      setState((prev) => ({
        ...prev,
        surveillanceNotifications: prev.surveillanceNotifications.map((n) => {
          if (n.id !== id) return n;
          return {
            ...n,
            caseClassification: nextClass || n.caseClassification,
            investigationStatus: nextInv || n.investigationStatus,
            confirmationStatus: nextConf || n.confirmationStatus,
            isNewAlert: nextInv === 'Closed' ? false : n.isNewAlert,
            history: [
              ...n.history,
              {
                time: stamp,
                actor: actorLabel,
                action: actionSummary,
              },
            ],
          };
        }),
      }));

      enqueuePersist(() =>
        surveillanceRepository.updateSurveillanceCase(
          id,
          {
            caseClassification: nextClass,
            investigationStatus: nextInv,
            confirmationStatus: nextConf,
            isNewAlert: nextInv === 'Closed' ? false : undefined,
            historyAction: actionSummary,
          },
          {
            actorId: cur.staffId,
            actorName: actorLabel,
            facilityId: existing?.facilityId,
            displayTime: stamp,
          }
        )
      );
      showToast(`Case ${id} investigation updated`);
    },
    [enqueuePersist, showToast]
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
    const cur = stateRef.current;
    setState((prev) => ({
      ...prev,
      facilityConfig: { ...UNCONFIGURED_FACILITY_CONFIG },
      activeFacility: '',
      auditLog: [
        `${prev.staffName} cleared device facility assignment`,
        ...prev.auditLog,
      ],
    }));
    enqueuePersist(() =>
      adminGeoRepository.clearDeviceConfig({
        actorId: cur.staffId,
        actorName: cur.staffName,
      })
    );
    setOnboardingNotice(null);
    showToast('Device facility assignment cleared. Clinical onboarding will prompt on next clinical sign-in.');
  }, [enqueuePersist, showToast]);

  const applyAuthenticatedSession = useCallback(
    (res: AuthenticatedSessionPayload) => {
      const mergeById = <T extends { id: string }>(
        existing: T[],
        incoming?: T[],
        extra?: T
      ): T[] => {
        const map = new Map<string, T>();
        for (const item of existing) {
          map.set(item.id, item);
        }
        if (incoming) {
          for (const item of incoming) {
            map.set(item.id, item);
          }
        }
        if (extra) {
          map.set(extra.id, extra);
        }
        return Array.from(map.values());
      };

      setState((prev) => {
        const shouldReplaceScopedCloud =
          res.role !== 'supreme_admin' && Boolean(res.cloudHydrated);

        const nextFacilities =
          shouldReplaceScopedCloud && res.kind === 'admin'
            ? mergeById([], res.syncedFacilities, res.resolvedFacility)
            : mergeById(prev.facilities, res.syncedFacilities, res.resolvedFacility);

        const nextAdminAccounts = shouldReplaceScopedCloud
          ? mergeById([], res.syncedAdminAccounts, res.refreshedAdminAccount)
          : mergeById(
              prev.adminAccounts,
              res.syncedAdminAccounts,
              res.refreshedAdminAccount
            );

        const nextStaffList =
          shouldReplaceScopedCloud && res.syncedStaffList !== undefined
            ? mergeById([], res.syncedStaffList, res.refreshedStaffMember)
            : mergeById(prev.staffList, res.syncedStaffList, res.refreshedStaffMember);

        const nextMetrics =
          shouldReplaceScopedCloud && res.syncedFacilityMetrics !== undefined
            ? res.syncedFacilityMetrics
            : res.syncedFacilityMetrics
              ? { ...prev.facilityMetrics, ...res.syncedFacilityMetrics }
              : prev.facilityMetrics;

        const nextSurveillance =
          shouldReplaceScopedCloud && res.syncedSurveillance !== undefined
            ? res.syncedSurveillance
            : res.syncedSurveillance
              ? mergeById(prev.surveillanceNotifications, res.syncedSurveillance)
              : prev.surveillanceNotifications;

        const matchedAvatar =
          nextStaffList.find((s) => s.id === res.staffId || s.id === res.userId)?.avatarUrl ||
          nextAdminAccounts.find((a) => a.id === res.userId || a.id === res.staffId)?.avatarUrl;

        return scopeCareSyncStateForSession({
          ...prev,
          facilities: nextFacilities,
          facilityMetrics: nextMetrics,
          surveillanceNotifications: nextSurveillance,
          facilityConfig: res.resolvedFacilityConfig || prev.facilityConfig,
          position: res.role,
          effectiveRole: res.effectiveRole,
          activePermissions: res.permissions,
          staffName: res.staffName,
          staffId: res.staffId,
          staffAvatarUrl: matchedAvatar,
          activeAdminAccountId: res.kind === 'admin' ? res.userId : null,
          viewingFacilityId: null,
          adminViewContext: null,
          activeFacility: res.activeFacility,
          verifiedPatients: {},
          emergencyOverrides: {},
          adminAccounts: nextAdminAccounts,
          staffList: nextStaffList,
        });
      });

      setOnboardingNotice(null);
      setStack(['home']);
      const activeFacId =
        res.resolvedFacilityConfig?.facilityId || stateRef.current.facilityConfig.facilityId;
      if (res.kind === 'staff' && activeFacId) {
        void registerDeviceInSupabase(activeFacId, res.userId);
      }
      if (res.linkedNow) {
        showToast(`Supabase Auth linked for ${res.staffName}`);
      } else if (res.warningMessage) {
        showToast(res.warningMessage);
      }
      if (res.authMode === 'supabase') {
        setNeedsCloudReconnect(false);
      }
      if (!offlineRef.current) {
        scheduleAutoSync(200, { silent: true });
      }
    },
    [scheduleAutoSync, showToast]
  );

  const handleVerifyOnboarding = useCallback(
    async (
      email: string,
      fullName: string
    ): Promise<{ ok: true; facilityName: string } | { ok: false; error: string }> => {
      const cur = stateRef.current;

      if (!cur.offline && isSupabaseConfigured) {
        const cloudLookup = await verifyStaffFacilityInSupabase(email, fullName, {
          clearExistingSession: true,
        });
        if (!cloudLookup.ok) {
          return cloudLookup;
        }
        const stRec = {
          id: cloudLookup.facility.stateId,
          name: cloudLookup.facility.stateName,
          code:
            cloudLookup.facility.stateId.replace(/^state-/, '').slice(0, 3).toUpperCase() ||
            'ST',
          zone: 'Nigeria',
        };
        const lgaRec = {
          id: cloudLookup.facility.lgaId,
          stateId: cloudLookup.facility.stateId,
          name: cloudLookup.facility.lga,
          code:
            cloudLookup.facility.lgaId.replace(/^lga-/, '').slice(0, 3).toUpperCase() ||
            'LGA',
        };
        try {
          await adminGeoRepository.seedGeographyIfEmpty(
            [stRec],
            [lgaRec],
            [cloudLookup.facility]
          );
          await adminGeoRepository.saveDeviceConfig(
            cloudLookup.facilityConfig,
            { actorName: fullName.trim() },
            { facility: cloudLookup.facility, state: stRec, lga: lgaRec }
          );
        } catch (err) {
          console.warn('[MaKSET Onboarding] SQLite config save warning:', err);
        }
        setState((prev) => ({
          ...prev,
          facilities: prev.facilities.some((f) => f.id === cloudLookup.facility.id)
            ? prev.facilities
            : [cloudLookup.facility, ...prev.facilities],
          facilityConfig: cloudLookup.facilityConfig,
          activeFacility: cloudLookup.facility.name,
          auditLog: [
            `Device configured for ${cloudLookup.facility.name} via verified registration (${email.trim()})`,
            ...prev.auditLog,
          ],
        }));
        setOnboardingNotice(null);
        showToast(`Device configured for ${cloudLookup.facility.name}. Sign in with your username and password.`);
        setStack(['login']);
        return { ok: true, facilityName: cloudLookup.facility.name };
      }

      const localResult = verifyStaffOnboarding(cur, email, fullName);
      if (!localResult.ok) {
        return localResult;
      }
      setState((prev) => ({
        ...prev,
        facilityConfig: localResult.facilityConfig,
        activeFacility: localResult.facility.name,
        auditLog: [
          `Device configured for ${localResult.facility.name} via verified staff ${localResult.staff.name} (${localResult.staff.email})`,
          ...prev.auditLog,
        ],
      }));
      enqueuePersist(() =>
        adminGeoRepository.saveDeviceConfig(
          localResult.facilityConfig,
          {
            actorId: localResult.staff.id,
            actorName: localResult.staff.name,
          },
          { facility: localResult.facility }
        )
      );
      setOnboardingNotice(null);
      showToast(`Device configured for ${localResult.facility.name}`);
      setStack(['login']);
      return { ok: true, facilityName: localResult.facility.name };
    },
    [enqueuePersist, showToast]
  );

  const handleCompleteInviteOnboarding = useCallback(
    async (payload: {
      email: string;
      usernameOrCode: string;
      initialPassword?: string;
      newPassword: string;
      confirmPassword: string;
      facility: Facility;
      facilityConfig: FacilityConfig;
      requireInitialPassword: boolean;
    }): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
          await sqliteStartupPromiseRef.current;
        }

        const res = await completeInvitedOnboardingSetup(payload);
        if (!res.ok) {
          return { ok: false, error: res.error };
        }

        setState((prev) => ({
          ...prev,
          facilities: prev.facilities.some((f) => f.id === res.facility.id)
            ? prev.facilities
            : [res.facility, ...prev.facilities],
          facilityConfig: res.facilityConfig,
          position: res.role,
          effectiveRole: res.effectiveRole,
          activePermissions: res.permissions,
          staffName: res.staffName,
          staffId: res.staffId,
          staffAvatarUrl:
            res.refreshedStaffMember?.avatarUrl ||
            res.refreshedAdminAccount?.avatarUrl ||
            prev.staffList.find((s) => s.id === res.staffId)?.avatarUrl ||
            prev.adminAccounts.find((a) => a.id === res.userId)?.avatarUrl,
          activeAdminAccountId: res.kind === 'admin' ? res.userId : null,
          viewingFacilityId: null,
          adminViewContext: null,
          activeFacility: res.activeFacility || res.facility.name,
          verifiedPatients: {},
          emergencyOverrides: {},
          adminAccounts: res.refreshedAdminAccount
            ? prev.adminAccounts.some((a) => a.id === res.refreshedAdminAccount!.id)
              ? prev.adminAccounts.map((a) =>
                  a.id === res.refreshedAdminAccount!.id ? res.refreshedAdminAccount! : a
                )
              : [...prev.adminAccounts, res.refreshedAdminAccount]
            : prev.adminAccounts,
          staffList: res.refreshedStaffMember
            ? prev.staffList.some((s) => s.id === res.refreshedStaffMember!.id)
              ? prev.staffList.map((s) =>
                  s.id === res.refreshedStaffMember!.id ? res.refreshedStaffMember! : s
                )
              : [...prev.staffList, res.refreshedStaffMember]
            : prev.staffList,
          auditLog: [
            `${res.staffName} completed invitation onboarding for ${res.facility.name}`,
            ...prev.auditLog,
          ],
        }));

        setInviteContext(null);
        setOnboardingNotice(null);
        setStack(['home']);
        setPostInviteInstallOpen(true);
        showToast(`Welcome ${res.staffName}. Device configured for ${res.facility.name}.`);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Unable to complete account setup. Check your connection and try again.',
        };
      }
    },
    [showToast]
  );

  const handleSignIn = useCallback(
    async (username: string, password: string) => {
      if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
        await sqliteStartupPromiseRef.current;
      }

      const res = await authenticateStaffOrAdmin({
        state: stateRef.current,
        identifier: username,
        password,
      });

      if (!res.ok) {
        showToast(res.error);
        if (res.requireOnboarding) {
          setOnboardingNotice(res.error);
          setStack(['onboarding']);
        }
        return;
      }

      if (res.mustChangePassword) {
        pendingAuthSessionRef.current = res;
        setPendingPasswordSetup({
          accountId: res.userId,
          staffName: res.staffName,
          usernameOrCode: res.refreshedStaffMember?.username || res.staffId,
          facilityName:
            res.resolvedFacilityConfig?.name ||
            res.activeFacility ||
            stateRef.current.facilityConfig.name,
        });
        showToast('Please update your initial password before continuing.');
        return;
      }

      applyAuthenticatedSession(res);
    },
    [applyAuthenticatedSession, showToast]
  );

  const handleCompletePendingPassword = useCallback(
    async (payload: {
      newPassword: string;
      confirmPassword: string;
    }): Promise<{ ok: true } | { ok: false; error: string }> => {
      const pendingMeta = pendingPasswordSetup;
      if (!pendingMeta) {
        return { ok: false, error: 'Sign-in session expired. Please sign in again.' };
      }

      if (pendingMeta.mode === 'recovery') {
        const res = await completePasswordRecovery({
          accountId: pendingMeta.accountId || null,
          usernameOrCode: pendingMeta.usernameOrCode,
          newPassword: payload.newPassword,
          confirmPassword: payload.confirmPassword,
        });
        if (!res.ok) {
          return res;
        }

        pendingAuthSessionRef.current = null;
        setPendingPasswordSetup(null);
        showToast('Password updated. Sign in with your new password.');
        return { ok: true };
      }

      const pendingSession = pendingAuthSessionRef.current;
      if (!pendingSession) {
        return { ok: false, error: 'Sign-in session expired. Please sign in again.' };
      }

      const res = await completePendingPasswordChange({
        accountId: pendingMeta.accountId,
        usernameOrCode: pendingMeta.usernameOrCode,
        newPassword: payload.newPassword,
        confirmPassword: payload.confirmPassword,
      });
      if (!res.ok) {
        return res;
      }

      pendingAuthSessionRef.current = null;
      setPendingPasswordSetup(null);
      applyAuthenticatedSession({
        ...pendingSession,
        mustChangePassword: false,
        invitationStatus: 'completed',
        passwordUpdatedAt: res.passwordUpdatedAt,
      });
      setPostInviteInstallOpen(true);
      showToast('Personal password updated.');
      return { ok: true };
    },
    [applyAuthenticatedSession, pendingPasswordSetup, showToast]
  );

  const handleRequestPasswordReset = useCallback(
    async (
      email: string
    ): Promise<{ ok: true; message: string } | { ok: false; error: string }> => {
      if (offlineRef.current) {
        return {
          ok: false,
          error:
            'Password recovery emails require an internet connection. Connect to the internet or ask your Officer in Charge / Administrator to reset your password.',
        };
      }
      const res = await requestPasswordRecoveryEmail(email);
      if (res.ok) {
        showToast('If an active account matches that email, a recovery link has been sent.');
      }
      return res;
    },
    [showToast]
  );

  const handleResendAccountInvite = useCallback(
    async (
      accountId: string
    ): Promise<{ ok: true; message?: string } | { ok: false; error: string }> => {
      const cur = stateRef.current;
      if (cur.offline || !isSupabaseConfigured) {
        return {
          ok: false,
          error: 'Resending invitation emails requires an active online connection.',
        };
      }
      const res = await syncStaffAccountProvisioning({
        action: 'resend_invite',
        accountId,
        inviteRedirectTo: getInviteRedirectUrl(),
      });
      if (!res.synced) {
        return {
          ok: false,
          error: res.error || 'Unable to resend invitation email right now.',
        };
      }
      const target =
        cur.staffList.find((s) => s.id === accountId) ||
        cur.adminAccounts.find((a) => a.id === accountId);
      const deliveryText =
        res.deliveryKind === 'recovery'
          ? `Account recovery email sent to ${target?.name || accountId}`
          : `Invitation email resent to ${target?.name || accountId}`;
      setState((prev) => ({
        ...prev,
        auditLog: [deliveryText, ...prev.auditLog],
      }));
      showToast(deliveryText);
      return { ok: true, message: deliveryText };
    },
    [showToast]
  );

  const handleResetAccountPassword = useCallback(
    async (
      accountId: string,
      newPassword: string
    ): Promise<{ ok: true; message?: string } | { ok: false; error: string }> => {
      const cur = stateRef.current;
      if (cur.offline || !isSupabaseConfigured) {
        return {
          ok: false,
          error: 'Resetting staff passwords requires an active online connection.',
        };
      }
      const cleanPass = newPassword.trim();
      if (cleanPass.length < 6) {
        return {
          ok: false,
          error: 'Temporary password must be at least 6 characters.',
        };
      }
      const res = await syncStaffAccountProvisioning({
        action: 'reset_password',
        accountId,
        password: cleanPass,
      });
      if (!res.synced) {
        return {
          ok: false,
          error: res.error || 'Unable to reset account password right now.',
        };
      }
      const updatedAt = res.passwordUpdatedAt || new Date().toISOString();
      enqueuePersist(async () => {
        await authCacheRepository.updateAccountPasswordAndOnboarding(accountId, cleanPass, {
          mustChangePassword: true,
          passwordUpdatedAt: updatedAt,
        });
      });
      const target =
        cur.staffList.find((s) => s.id === accountId) ||
        cur.adminAccounts.find((a) => a.id === accountId);
      const msg = `Temporary password applied for ${target?.name || accountId}. They must set a personal password on next sign-in.`;
      setState((prev) => ({
        ...prev,
        auditLog: [
          `Temporary password reset issued for ${target?.name || accountId} by ${prev.staffName}`,
          ...prev.auditLog,
        ],
      }));
      showToast(msg);
      return { ok: true, message: msg };
    },
    [enqueuePersist, showToast]
  );

  const handleCancelPendingPassword = useCallback(() => {
    pendingAuthSessionRef.current = null;
    setPendingPasswordSetup(null);
    void signOutMaKsetSession();
  }, []);

  const handleLogout = useCallback(() => {
    void signOutMaKsetSession();
    pendingAuthSessionRef.current = null;
    setPendingPasswordSetup(null);
    setInviteContext(null);
    setDraftEncounter(null);
    setNeedsCloudReconnect(false);
    setReconnectModalOpen(false);
    setReconnectPassword('');
    setReconnectError(null);
    setPostInviteInstallOpen(false);
    setState((prev) => ({
      ...prev,
      viewingFacilityId: null,
      adminViewContext: null,
    }));
    setStack([getPostSplashRoute(stateRef.current.facilityConfig)]);
  }, []);

  const handleConfirmCloudReconnect = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (reconnectingCloud) return;
      const cleanPass = reconnectPassword.trim();
      if (!cleanPass) {
        setReconnectError('Enter your password to resume automatic cloud sync.');
        return;
      }
      const cur = stateRef.current;
      const matchedStaff = cur.staffList.find((s) => s.id === cur.staffId);
      const matchedAdmin = cur.adminAccounts.find(
        (a) => a.id === cur.activeAdminAccountId || a.id === cur.staffId
      );
      const identifier =
        matchedStaff?.username ||
        matchedStaff?.email ||
        matchedAdmin?.username ||
        matchedAdmin?.email ||
        cur.staffId;

      if (!identifier) {
        setReconnectError('Unable to identify active account. Please sign out and sign in again.');
        return;
      }

      setReconnectingCloud(true);
      setReconnectError(null);
      try {
        const res = await authenticateStaffOrAdmin({
          state: { ...cur, offline: false },
          identifier,
          password: cleanPass,
        });
        if (!res.ok) {
          setReconnectError(res.error);
          return;
        }
        if (res.authMode !== 'supabase') {
          setReconnectError(
            'Could not reach MaKSET cloud authentication. Check your internet connection and try again.'
          );
          return;
        }
        setNeedsCloudReconnect(false);
        setReconnectModalOpen(false);
        setReconnectPassword('');
        showToast('Cloud session restored. Auto-syncing queued records…');
        scheduleAutoSync(150, {
          toastMessage: 'Automatic cloud sync complete.',
        });
      } catch {
        setReconnectError('Could not connect to cloud authentication. Try again.');
      } finally {
        setReconnectingCloud(false);
      }
    },
    [reconnectPassword, reconnectingCloud, scheduleAutoSync, showToast]
  );

  const handlePromptAutoAccept = useCallback(
    (referralId: string) => {
      const cur = stateRef.current;
      const ref = cur.referrals.find((r) => r.id === referralId);
      if (!ref) return;
      const isRegistered = cur.facilities.some((f) => f.name === ref.to);
      if (!isRegistered) {
        showToast(`${ref.to} is not registered on MaKSET.`);
        return;
      }

      if (cur.offline) {
        setState((prev) => ({
          ...prev,
          referrals: prev.referrals.map((r) =>
            r.id === referralId ? { ...r, autoAcceptPrompted: true } : r
          ),
        }));
        enqueuePersist(() => referralRepository.promptAutoAccept(referralId));
        showToast('Offline: Auto-accept prompt queued and will trigger when online.');
        return;
      }

      const stamp = nowTimeLabel();
      const notifyMsg = `Referral notification automatically accepted by ${ref.to}`;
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
            text: notifyMsg,
            read: false,
            time: stamp,
          },
          ...prev.notifications,
        ],
      }));
      enqueuePersist(() =>
        referralRepository.acceptReferral(referralId, {
          actorId: cur.staffId,
          actorName: cur.staffName,
          facilityId: resolveFacilityId(cur, ref.to),
          displayTime: stamp,
          notifyMessage: notifyMsg,
        })
      );
      playAlertChime(cur.muteSound);
      showToast(notifyMsg);
    },
    [enqueuePersist, resolveFacilityId, showToast]
  );

  const handleAcceptIncomingReferral = useCallback(
    (referralId: string) => {
      const cur = stateRef.current;
      const ref = cur.referrals.find((r) => r.id === referralId);
      if (!ref || ref.status === 'Completed' || ref.status === 'Accepted') return;

      const stamp = nowTimeLabel();
      const notifyMsg = `Referral accepted by ${cur.staffName} at ${ref.to}`;
      setState((prev) => ({
        ...prev,
        referrals: prev.referrals.map((r) =>
          r.id === referralId
            ? {
                ...r,
                status: 'Accepted',
                acceptedAt: stamp,
              }
            : r
        ),
        notifications: [
          {
            uid: `notif-acc-${Date.now()}`,
            kind: 'ref',
            patientId: ref.patientId,
            patientName: ref.patientName,
            text: notifyMsg,
            read: false,
            time: stamp,
          },
          ...prev.notifications,
        ],
      }));
      enqueuePersist(() =>
        referralRepository.acceptReferral(referralId, {
          actorId: cur.staffId,
          actorName: cur.staffName,
          facilityId: resolveFacilityId(cur, ref.to),
          displayTime: stamp,
          notifyMessage: notifyMsg,
        })
      );
      showToast(`Accepted incoming referral for ${ref.patientName}`);
    },
    [enqueuePersist, resolveFacilityId, showToast]
  );

  const handleStartEncounterType = useCallback(
    (type: EncounterType) => {
      if (!currentPatient) {
        showToast('Select or register a patient before starting an encounter.');
        return;
      }
      const eligibility = getEncounterEligibility(type, currentPatient);
      if (!eligibility.eligible) {
        showToast(eligibility.reason || `${type} is not applicable for this patient.`);
        return;
      }
      const cur = stateRef.current;
      const flags = ENCOUNTER_FLAGS[type] ?? 'LDR';
      const hasLab = flags.includes('L');
      const newDraft: Encounter = {
        uid: `enc-${Date.now()}`,
        patientId: currentPatient.id,
        facilityId: resolveFacilityId(cur),
        type,
        time: nowTimeLabel(),
        recordedBy: cur.staffName,
        complaint: '',
        labs: [],
        results: [],
        diagnosis: '',
        diagnosisMethod: hasLab ? 'Confirmed by laboratory' : 'Clinical diagnosis',
        rx: [],
        rxStatus: '',
        outcome: '',
        notes: '',
        synced: !cur.offline,
        status: '',
        stage: hasLab ? 1 : 2,
        extra: {},
      };
      setDraftEncounter(newDraft);
      navigate('encounter');
    },
    [currentPatient, navigate, resolveFacilityId, showToast]
  );

  const handleSendLabOrder = useCallback(
    (tests: string[], updatedDraft: Encounter) => {
      const cur = stateRef.current;
      const targetPatient =
        cur.patients.find((p) => p.id === updatedDraft.patientId) || currentPatient;
      if (!targetPatient) {
        showToast('Select a patient record before sending a lab order.');
        return;
      }
      const facilityId = resolveFacilityId(cur);
      const labUid = `lab-${Date.now()}`;
      const createdAt = nowTimeLabel();
      const draftToPersist: Encounter = {
        ...updatedDraft,
        facilityId: updatedDraft.facilityId || facilityId,
        status: 'open',
      };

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
              uid: labUid,
              patientId: targetPatient.id,
              patientName: targetPatient.name,
              tests: tests.join(', '),
              items: tests,
              encounterUid: updatedDraft.uid,
              createdAt,
            },
            ...prev.labQueue,
          ],
          pendingCount: prev.pendingCount + 1,
        };
      });

      enqueuePersist(async () => {
        const existingEnc = await encounterRepository.findById(draftToPersist.uid);
        if (!existingEnc || existingEnc.status === 'open') {
          await encounterRepository.saveEncounter(draftToPersist, {
            facilityId,
            actorId: cur.staffId,
            actorName: cur.staffName,
          });
        }
        await queueRepository.createLabOrder({
          id: labUid,
          encounterId: draftToPersist.uid,
          patientId: targetPatient.id,
          patientName: targetPatient.name,
          facilityId,
          items: tests,
          displayCreatedAt: createdAt,
          actorId: cur.staffId,
          actorName: cur.staffName,
        });
        await adminGeoRepository.setSetting('pendingCount', cur.pendingCount + 1);
      });

      showToast('Lab order sent. The laboratory is alerted.');
    },
    [currentPatient, enqueuePersist, resolveFacilityId, showToast]
  );

  const handleSaveAndWaitForLab = useCallback(
    (updatedDraft: Encounter) => {
      const cur = stateRef.current;
      const facilityId = resolveFacilityId(cur);
      const openRecord: Encounter = {
        ...updatedDraft,
        facilityId: updatedDraft.facilityId || facilityId,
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
      enqueuePersist(async () => {
        await encounterRepository.saveEncounter(openRecord, {
          facilityId,
          actorId: cur.staffId,
          actorName: cur.staffName,
        });
        await adminGeoRepository.setSetting('pendingCount', cur.pendingCount + 1);
      });
      setDraftEncounter(null);
      showToast('Encounter saved. You will be notified when lab results arrive.');
      setStack(['home']);
    },
    [enqueuePersist, resolveFacilityId, showToast]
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
      const cur = stateRef.current;
      const targetPatient =
        cur.patients.find((p) => p.id === updatedDraft.patientId) || currentPatient;
      if (!targetPatient) {
        showToast('Select a patient record before sending a pharmacy order.');
        return;
      }
      const facilityId = resolveFacilityId(cur);
      const phUid = `ph-${Date.now()}`;
      const createdAt = nowTimeLabel();
      const labels = orders.map((o) => o.displayLabel);
      const queuePatientName =
        target === 'newborn' ? `${targetPatient.name} (Newborn)` : targetPatient.name;
      const draftToPersist: Encounter = {
        ...updatedDraft,
        facilityId: updatedDraft.facilityId || facilityId,
        status: 'open',
      };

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
              uid: phUid,
              patientId: targetPatient.id,
              patientName: queuePatientName,
              meds: labels.join('; '),
              items: labels,
              medicationOrders: orders,
              encounterUid: updatedDraft.uid,
              createdAt,
            },
            ...prev.pharmQueue,
          ],
          pendingCount: prev.pendingCount + 1,
        };
      });

      enqueuePersist(async () => {
        const existingEnc = await encounterRepository.findById(draftToPersist.uid);
        if (!existingEnc || existingEnc.status === 'open') {
          await encounterRepository.saveEncounter(draftToPersist, {
            facilityId,
            actorId: cur.staffId,
            actorName: cur.staffName,
          });
        }
        await queueRepository.createPharmacyOrder({
          id: phUid,
          encounterId: draftToPersist.uid,
          patientId: targetPatient.id,
          patientName: queuePatientName,
          facilityId,
          targetRecipient: target,
          medicationOrders: orders,
          displayCreatedAt: createdAt,
          actorId: cur.staffId,
          actorName: cur.staffName,
        });
        await adminGeoRepository.setSetting('pendingCount', cur.pendingCount + 1);
      });

      showToast(
        target === 'newborn'
          ? 'Newborn medication order sent to pharmacy. Pharmacy is alerted.'
          : 'Prescription sent to pharmacy. Pharmacy is alerted.'
      );
    },
    [currentPatient, enqueuePersist, resolveFacilityId, showToast]
  );

  const handleCompleteEncounter = useCallback(
    (finalDraft: Encounter) => {
      const cur = stateRef.current;
      const motherPatient =
        cur.patients.find((p) => p.id === finalDraft.patientId) || currentPatient;
      const facilityId = resolveFacilityId(cur);
      let toastMsg = cur.offline
        ? 'Saved offline on this device. Will sync when online.'
        : 'Encounter saved and synced.';
      const todayIso = todayIsoDate();
      const isLiveBirth =
        Boolean(motherPatient) &&
        finalDraft.type === 'Labour/Delivery' &&
        finalDraft.extra?.['Newborn outcome'] === 'Live birth';
      const newbornIds = isLiveBirth
        ? createNewPatientIdentifiers(cur.patients)
        : null;
      const newbornReceivedBirthVaccines =
        isLiveBirth &&
        Boolean(newbornIds) &&
        (finalDraft.extra?.['Newborn care'] || '').includes('BCG, OPV0, Hep B0 given');

      const nowIso = new Date().toISOString();
      const birthImmunizationEncounter: Encounter | undefined =
        newbornReceivedBirthVaccines && newbornIds
          ? {
              uid: `enc-imm-birth-${Date.now()}`,
              patientId: newbornIds.id,
              facilityId,
              type: 'Immunization',
              time: nowTimeLabel(),
              occurredAt: nowIso,
              recordedBy: cur.staffName,
              complaint: 'At-birth immunization administered during delivery',
              labs: [],
              results: [],
              diagnosis: '',
              diagnosisMethod: 'Clinical diagnosis',
              rx: [],
              rxStatus: '',
              outcome: 'Completed',
              notes: 'Recorded automatically from Labour/Delivery immediate newborn care.',
              synced: !cur.offline,
              status: '',
              stage: 2,
              extra: {
                BCG: 'Received',
                OPV0: 'Received',
                'Hep B0': 'Received',
                AEFI: 'None',
                'Next appointment': addDaysIso(todayIso, 42),
                __visitDateIso: todayIso,
              },
            }
          : undefined;

      const recordToSave: Encounter = {
        ...finalDraft,
        facilityId: finalDraft.facilityId || facilityId,
        occurredAt: nowIso,
        status: '',
        synced: !cur.offline,
      };

      setState((prev) => {
        const nextPatients = [...prev.patients];
        if (isLiveBirth && newbornIds && motherPatient) {
          nextPatients.push({
            id: newbornIds.id,
            uuid: newbornIds.uuid,
            shortId: newbornIds.shortId,
            shortIdStatus: newbornIds.shortIdStatus,
            linkedMotherId: motherPatient.id,
            facilityId,
            name: `Baby of ${motherPatient.name}`,
            sex: finalDraft.extra?.['Newborn sex'] || 'Unknown',
            dob: todayIso,
            age: '0 days',
            allergies: '',
            bloodGroup: 'Newborn',
            ward: motherPatient.ward,
            address: motherPatient.address,
            pin: '1234',
            createdAt: nowIso,
          });
        }
        const exists = prev.encounters.some((e) => e.uid === recordToSave.uid);
        const baseEncounters = exists
          ? prev.encounters.map((e) => (e.uid === recordToSave.uid ? recordToSave : e))
          : [...prev.encounters, recordToSave];
        const nextEncounters = birthImmunizationEncounter
          ? [...baseEncounters, birthImmunizationEncounter]
          : baseEncounters;

        return {
          ...prev,
          patients: nextPatients,
          encounters: nextEncounters,
          pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
          syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
        };
      });

      enqueuePersist(async () => {
        await encounterRepository.saveEncounter(recordToSave, {
          facilityId,
          actorId: cur.staffId,
          actorName: cur.staffName,
          motherForNewborn: isLiveBirth ? motherPatient : undefined,
          newbornIds: newbornIds ? { ...newbornIds, pin: '1234' } : undefined,
          birthImmunizationEncounter,
        });
      });

      if (isLiveBirth && newbornIds) {
        toastMsg = birthImmunizationEncounter
          ? `Saved. Linked newborn created (MaKSET ID ${newbornIds.shortId}) with At-birth vaccines (BCG, OPV0, Hep B0) logged.`
          : `Saved. Linked newborn record created (MaKSET ID ${newbornIds.shortId}).`;
      }
      setDraftEncounter(null);
      setProfileTab('History');
      showToast(toastMsg);
      setStack(['home', 'search', 'profile']);
    },
    [
      currentPatient,
      enqueuePersist,
      resolveFacilityId,
      showToast,
    ]
  );

  const handleTaskSubmit = useCallback(
    (entries: string[], attachments: DiagnosticAttachment[] = []) => {
      if (!activeTask) return;
      const cur = stateRef.current;
      const isLab = activeTask.kind === 'lab';
      const curTaskAccess = getTaskCenterAccess(cur);
      if (isLab && !curTaskAccess.canFulfillLab) {
        showToast('Only Laboratory staff can enter and submit laboratory results.');
        return;
      }
      if (!isLab && !curTaskAccess.canFulfillPharm) {
        showToast('Only Pharmacy staff can dispense medicines.');
        return;
      }
      const task = isLab
        ? cur.labQueue.find((t) => t.uid === activeTask.uid)
        : cur.pharmQueue.find((t) => t.uid === activeTask.uid);
      if (!task) return;
      const stamp = nowTimeLabel();

      setState((prev) => {
        const nextEncounters = prev.encounters.map((e) => {
          if (e.uid !== task.encounterUid) return e;
          if (isLab) {
            return {
              ...e,
              results: [...e.results, ...entries],
              extra:
                attachments.length > 0
                  ? mergeEncounterAttachments(e.extra, attachments)
                  : e.extra,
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
            time: stamp,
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

      enqueuePersist(async () => {
        if (isLab) {
          const parsedResults = task.items.map((testName, idx) => {
            const entry = entries[idx] || '';
            const rawOutcome = entry
              .slice(testName.length + 2)
              .replace(/\s*\[\d+\s+scan photos?\]$/i, '')
              .trim();
            const matchVal = rawOutcome.match(/^([^(]+?)(?:\s*\((.+)\))?$/);
            const resultStatus = matchVal?.[1]?.trim() || 'Recorded';
            const resultValue = matchVal?.[2]?.trim() || rawOutcome || resultStatus;
            return {
              testName,
              resultStatus,
              resultValue,
            };
          });
          await queueRepository.completeLabOrder(
            task.uid,
            parsedResults,
            {
              actorId: cur.staffId,
              actorName: cur.staffName,
              displayTime: stamp,
            },
            attachments
          );
        } else {
          const pharmTask = cur.pharmQueue.find((t) => t.uid === activeTask.uid);
          const parsedStatuses = task.items.map((label, idx) => {
            const entry = entries[idx] || '';
            const rawStatus = entry.slice(label.length + 2).trim();
            const status: 'Fully dispensed' | 'Partially dispensed' | 'Not available' =
              rawStatus === 'Partially dispensed' || rawStatus === 'Not available'
                ? rawStatus
                : 'Fully dispensed';
            return {
              medicationOrderId: pharmTask?.medicationOrders?.[idx]?.id,
              displayLabel: label,
              status,
            };
          });
          await queueRepository.completePharmacyOrder(task.uid, parsedStatuses, {
            actorId: cur.staffId,
            actorName: cur.staffName,
            displayTime: stamp,
          });
        }
      });

      playAlertChime(cur.muteSound);
      showToast(
        isLab
          ? 'Lab results sent. The clinician has been notified.'
          : 'Dispensing status recorded. The clinician has been notified.'
      );
      setActiveTask(null);
      goBack();
    },
    [activeTask, enqueuePersist, goBack, showToast]
  );

  const handleOpenReadyEncounter = useCallback(
    (encounterUid: string) => {
      const cur = stateRef.current;
      const enc = cur.encounters.find((e) => e.uid === encounterUid);
      if (!enc) return;
      const activeFacId = resolveFacilityId(cur);
      if (activeFacId && enc.facilityId && enc.facilityId !== activeFacId) {
        showToast(
          'Open encounters from another facility are read-only here. Start a new encounter for care at this facility.'
        );
        return;
      }
      const matchingNotifs = cur.notifications.filter((n) => n.encounterUid === encounterUid);
      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) =>
          n.encounterUid === encounterUid ? { ...n, read: true } : n
        ),
      }));
      if (matchingNotifs.length > 0) {
        enqueuePersist(async () => {
          for (const n of matchingNotifs) {
            await queueRepository.markNotificationRead(n.uid);
          }
        });
      }
      setSelectedPatientId(enc.patientId);
      setDraftEncounter({ ...enc, stage: 2 });
      navigate('encounter', false, enc.patientId);
    },
    [enqueuePersist, navigate, resolveFacilityId, showToast]
  );

  const handleOpenNotification = useCallback(
    (uid: string) => {
      const cur = stateRef.current;
      const notif = cur.notifications.find((n) => n.uid === uid);
      if (!notif) return;
      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) =>
          n.uid === uid ? { ...n, read: true } : n
        ),
      }));
      enqueuePersist(() => queueRepository.markNotificationRead(uid));
      setSelectedPatientId(notif.patientId);
      const enc = cur.encounters.find((e) => e.uid === notif.encounterUid);
      if (enc && enc.status === 'open' && notif.kind === 'lab') {
        setDraftEncounter({ ...enc, stage: 2 });
        navigate('encounter', false, notif.patientId);
      } else {
        setProfileTab('History');
        navigate('profile', false, notif.patientId);
      }
    },
    [enqueuePersist, navigate]
  );

  const handleOpenRemoteMatchedPatient = useCallback(
    async (match: NinConflictMatch) => {
      if (!match?.id) return;
      const cur = stateRef.current;
      const localMatch = cur.patients.find((p) => p.id === match.id);
      if (localMatch) {
        setState((prev) => ({
          ...prev,
          verifiedPatients: { ...prev.verifiedPatients, [match.id]: true },
        }));
        setSelectedPatientId(match.id);
        setProfileTab('Summary');
        navigate('profile', false, match.id);
        showToast(
          `Opened existing record for ${localMatch.name} (ID ${getDisplayPatientId(
            localMatch
          )}).`
        );
        return;
      }

      if (cur.offline || !isSupabaseConfigured) {
        showToast(
          `Cross-facility record ${match.shortId} (${match.fullName}) requires an active internet connection to load.`
        );
        return;
      }

      showToast(`Loading longitudinal record for ${match.fullName}…`);
      const hydrateRes = await hydratePatientLongitudinalFromCloud(match.id);
      if (!hydrateRes.ok) {
        showToast(
          hydrateRes.error || 'Unable to load cross-facility longitudinal record.'
        );
        return;
      }

      const latest = stateRef.current;
      const hydrated = await loadCareSyncStateFromSqlite(offlineRef.current, {
        position: latest.position,
        effectiveRole: latest.effectiveRole,
        activePermissions: latest.activePermissions,
        staffName: latest.staffName,
        staffId: latest.staffId,
        activeAdminAccountId: latest.activeAdminAccountId,
        viewingFacilityId: latest.viewingFacilityId,
        adminViewContext: latest.adminViewContext,
        activeFacility: latest.activeFacility,
        assistantGranted: latest.assistantGranted,
      });

      setState((prev) =>
        scopeCareSyncStateForSession({
          ...hydrated.state,
          offline: prev.offline,
          pendingCount: prev.pendingCount,
          syncedCount: prev.syncedCount,
          lastSyncedLabel: prev.lastSyncedLabel,
          verifiedPatients: { ...prev.verifiedPatients, [match.id]: true },
          emergencyOverrides: prev.emergencyOverrides,
          muteSound: prev.muteSound,
          ninGateEnabled: hydrated.state.ninGateEnabled,
        })
      );
      setSelectedPatientId(match.id);
      setProfileTab('Summary');
      navigate('profile', false, match.id);
      showToast(
        `Opened cross-facility record for ${match.fullName} (ID ${match.shortId}).`
      );
    },
    [navigate, showToast]
  );

  const handleSearchOtherFacilities = useCallback(
    async (query: string) => {
      const excludeFacId = stateRef.current.facilityConfig.facilityId || undefined;
      return searchCrossFacilityPatientsInCloud(query, excludeFacId);
    },
    []
  );

  const handleOpenCrossFacilityPatient = useCallback(
    async (match: CrossFacilityPatientMatch) => {
      await handleOpenRemoteMatchedPatient({
        id: match.id,
        shortId: match.shortId,
        shortIdStatus: 'confirmed',
        fullName: match.fullName,
        sex: match.sex,
        ageLabel: match.ageLabel,
        originFacilityId: match.originFacilityId || null,
        originFacilityName: match.originFacilityName,
        ninMasked: null,
      });
    },
    [handleOpenRemoteMatchedPatient]
  );

  const handleUpdatePatientAvatar = useCallback(
    (patientId: string, avatarUrl: string | null) => {
      const cur = stateRef.current;
      const cleanUrl = avatarUrl || undefined;
      setState((prev) => ({
        ...prev,
        patients: prev.patients.map((p) =>
          p.id === patientId ? { ...p, avatarUrl: cleanUrl } : p
        ),
      }));
      enqueuePersist(async () => {
        await patientRepository.updatePatientAvatar(patientId, avatarUrl, {
          actorId: cur.staffId,
          actorName: cur.staffName,
          facilityId: resolveFacilityId(cur),
        });
      });
      if (!cur.offline && isSupabaseConfigured) {
        void trySyncAvatarToCloud('patients', patientId, avatarUrl);
      }
      showToast(avatarUrl ? 'Patient photo saved.' : 'Patient photo removed.');
    },
    [enqueuePersist, showToast]
  );

  const handleUpdateMyAvatar = useCallback(
    (avatarUrl: string | null) => {
      const cur = stateRef.current;
      const targetAccountId = cur.activeAdminAccountId || cur.staffId;
      const cleanUrl = avatarUrl || undefined;
      setState((prev) => ({
        ...prev,
        staffAvatarUrl: cleanUrl,
        staffList: prev.staffList.map((s) =>
          s.id === prev.staffId || s.id === targetAccountId
            ? { ...s, avatarUrl: cleanUrl }
            : s
        ),
        adminAccounts: prev.adminAccounts.map((a) =>
          a.id === prev.activeAdminAccountId || a.id === prev.staffId
            ? { ...a, avatarUrl: cleanUrl }
            : a
        ),
      }));
      if (targetAccountId) {
        enqueuePersist(async () => {
          await authCacheRepository.updateAccountAvatar(targetAccountId, avatarUrl);
        });
        if (!cur.offline && isSupabaseConfigured) {
          void trySyncAvatarToCloud('user_accounts', targetAccountId, avatarUrl);
        }
      }
      showToast(avatarUrl ? 'Profile photo updated.' : 'Profile photo removed.');
    },
    [enqueuePersist, showToast]
  );

  const handleUpdatePatientNin = useCallback(
    async (patientId: string, rawNin: string): Promise<boolean> => {
      const cur = stateRef.current;
      if (!cur.activePermissions.patients || isAdminRole(cur.position)) {
        showToast('You are not authorized to add or update a patient NIN.');
        return false;
      }

      const cleanNin = normalizeNin(rawNin);
      if (!isValidNin(cleanNin)) {
        showToast('Enter a valid 11-digit NIN.');
        return false;
      }

      const targetPatient = cur.patients.find((p) => p.id === patientId);
      if (!targetPatient) {
        showToast('Patient record not found.');
        return false;
      }

      const existingOwner = cur.patients.find(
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

      const crossFacilityConflict = await checkNinBlindHashAcrossFacilities(
        cleanNin,
        patientId
      );
      if (crossFacilityConflict.conflict) {
        const matched = crossFacilityConflict.match;
        showToast(
          matched
            ? `NIN already registered to ${matched.fullName} (ID ${matched.shortId}) at ${
                matched.originFacilityName || 'another facility'
              }.`
            : 'This NIN is already associated with another MaKSET patient.'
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

      enqueuePersist(async () => {
        await patientRepository.updatePatientNin(patientId, cleanNin, {
          actorId: cur.staffId,
          actorName: cur.staffName,
          facilityId: resolveFacilityId(cur),
        });
        await adminGeoRepository.setSetting(
          cur.offline ? 'pendingCount' : 'syncedCount',
          cur.offline ? cur.pendingCount + 1 : cur.syncedCount + 1
        );
      });

      showToast(
        cur.offline
          ? `Patient NIN ${actionVerb} locally. Will sync when online.`
          : `Patient NIN ${actionVerb} on profile.`
      );
      return true;
    },
    [enqueuePersist, resolveFacilityId, showToast]
  );

  const handleToggleNinGate = useCallback(() => {
    const cur = stateRef.current;
    const nextGate = !cur.ninGateEnabled;
    const isSupreme = cur.position === 'supreme_admin';

    setState((prev) => ({
      ...prev,
      ninGateEnabled: nextGate,
      pendingCount: isSupreme && prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
    }));

    enqueuePersist(async () => {
      if (isSupreme) {
        await adminGeoRepository.setGlobalSetting('ninGateEnabled', nextGate, {
          enqueueSync: cur.offline,
        });
        if (!cur.offline && isSupabaseConfigured) {
          const res = await pushGlobalSystemSettingToCloud('ninGateEnabled', nextGate);
          if (!res.synced) {
            await adminGeoRepository.setGlobalSetting('ninGateEnabled', nextGate, {
              enqueueSync: true,
            });
            if (res.error) {
              showToast(res.error);
            }
          } else {
            await adminGeoRepository.setSetting('syncedCount', cur.syncedCount + 1);
          }
        }
      } else {
        await adminGeoRepository.setSetting('ninGateEnabled', nextGate);
      }
    });

    showToast(
      nextGate
        ? 'NIN biometric verification gate enabled'
        : 'NIN biometric verification gate disabled'
    );
  }, [enqueuePersist, showToast]);

  const handleRetrySyncIssue = useCallback(
    (outboxId: number) => {
      enqueuePersist(async () => {
        await outboxRepository.resetConflictToPending(outboxId);
        const remaining = await outboxRepository.listIssues().catch(() => []);
        setSyncIssues(remaining);
      });
      showToast(
        offlineRef.current
          ? 'Re-queued locally. Will sync automatically when online.'
          : 'Re-queued for automatic cloud sync.'
      );
    },
    [enqueuePersist, showToast]
  );

  const handleRetryAllSyncIssues = useCallback(() => {
    enqueuePersist(async () => {
      await outboxRepository.resetAllIssuesToPending();
      setSyncIssues([]);
    });
    showToast(
      offlineRef.current
        ? 'All blocked records re-queued for automatic sync when online.'
        : 'All blocked records re-queued for automatic cloud sync.'
    );
  }, [enqueuePersist, showToast]);

  const handleDismissSyncIssue = useCallback(
    (outboxId: number) => {
      enqueuePersist(async () => {
        await outboxRepository.removeById(outboxId);
        const remaining = await outboxRepository.listIssues().catch(() => []);
        setSyncIssues(remaining);
      });
      showToast('Sync alert dismissed. Local record remains preserved on this device.');
    },
    [enqueuePersist, showToast]
  );

  if (currentScreen === 'splash') {
    return (
      <SplashScreen
        onContinue={() => {
          void (async () => {
            if (inviteCheckPromiseRef.current) {
              await inviteCheckPromiseRef.current.catch(() => false);
            }
            if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
              await sqliteStartupPromiseRef.current.catch(() => {});
            }
            if (inviteDetectedRef.current) {
              return;
            }
            setStack((prev) => {
              if (prev[0] !== 'splash') return prev;
              return [getPostSplashRoute(stateRef.current.facilityConfig)];
            });
          })();
        }}
      />
    );
  }

  if (currentScreen === 'onboarding') {
    return (
      <>
        <FacilityOnboardingScreen
          darkMode={darkMode}
          staffList={state.staffList}
          initialNotice={onboardingNotice}
          inviteContext={inviteContext}
          onToggleDark={() => setDarkMode((d) => !d)}
          onVerifyOnboarding={handleVerifyOnboarding}
          onVerifyInviteFacility={verifyStaffFacilityInSupabase}
          onCompleteInviteOnboarding={handleCompleteInviteOnboarding}
          onGoToAdminLogin={() => {
            setInviteContext(null);
            setOnboardingNotice(null);
            setStack(['login']);
          }}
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

  if (currentScreen === 'login') {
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
          pendingPasswordSetup={pendingPasswordSetup}
          onToggleDark={() => setDarkMode((d) => !d)}
          onSignIn={handleSignIn}
          onRequestPasswordReset={handleRequestPasswordReset}
          onCompletePendingPassword={handleCompletePendingPassword}
          onCancelPendingPassword={handleCancelPendingPassword}
          onOpenOnboarding={
            !state.facilityConfig.configured
              ? () => {
                  setOnboardingNotice(null);
                  setStack(['onboarding']);
                }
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
      title: currentPatient?.name || 'Patient Profile',
      subtitle: currentPatient
        ? `MaKSET ID: ${getDisplayPatientId(currentPatient)}`
        : 'No patient selected',
    },
    hist: {
      title: 'Patient History',
      subtitle: currentPatient
        ? `${currentPatient.name} · ID ${getDisplayPatientId(currentPatient)}`
        : 'No patient selected',
    },
    shr: {
      title: 'Share History',
      subtitle: currentPatient
        ? `${currentPatient.name} · ID ${getDisplayPatientId(currentPatient)}`
        : 'No patient selected',
    },
    sel: { title: 'New Encounter', subtitle: currentPatient?.name || 'No patient selected' },
    encounter: {
      title: `${draftEncounter?.type || 'Clinical'} Encounter`,
      subtitle: currentPatient
        ? `${currentPatient.name} · ID ${getDisplayPatientId(currentPatient)}`
        : 'No patient selected',
    },
    tasks: {
      title: taskAccess.canFulfillPharm
        ? 'Pharmacy Queue'
        : taskAccess.canFulfillLab
          ? 'Lab Queue'
          : 'Laboratory Queue',
      subtitle: taskAccess.canFulfillPharm
        ? 'Prescriptions to dispense'
        : taskAccess.canFulfillLab
          ? 'Lab investigations waiting'
          : 'View only · Laboratory staff enter results',
    },
    tdet: {
      title: activeTask?.kind === 'lab' ? 'Enter Results' : 'Dispense Medicines',
      subtitle:
        (activeTask?.kind === 'lab'
          ? state.labQueue.find((t) => t.uid === activeTask?.uid)?.patientName
          : state.pharmQueue.find((t) => t.uid === activeTask?.uid)?.patientName) || '',
    },
    notif: { title: 'Notifications', subtitle: 'Lab, pharmacy & referral updates' },
    ref: { title: 'Refer Patient', subtitle: currentPatient?.name || 'No patient selected' },
    note: { title: 'Referral Note', subtitle: currentPatient?.name || '' },
    refs: { title: 'Referrals', subtitle: `Sent from ${state.activeFacility}` },
    rfo: { title: 'Referral Outcome', subtitle: 'Send feedback to referring PHC' },
    reports: { title: 'Reports', subtitle: 'Automated monthly facility summary' },
    dash: { title: 'Facility Dashboard', subtitle: state.activeFacility },
    surv: { title: 'Surveillance', subtitle: 'IDSR early-warning signals' },
    cs: {
      title: 'Case Notification',
      subtitle: currentPatient
        ? `${currentPatient.name} · ID ${getDisplayPatientId(currentPatient)}`
        : 'No patient selected',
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
    setOnboardingNotice(null);
    setDraftEncounter(null);
    enqueuePersist(async () => {
      const fresh = await resetSqliteDemoDatabase(offlineRef.current);
      setState(fresh);
      setSelectedPatientId(fresh.patients[0]?.id || '');
      setActiveReferralId(fresh.referrals[0]?.id || '');
      setStack([getPostSplashRoute(fresh.facilityConfig)]);
    });
    showToast('Local SQLite database restored to initial unconfigured state');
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
      onToggleMute={() => {
        const nextMute = !stateRef.current.muteSound;
        setState((prev) => ({ ...prev, muteSound: !prev.muteSound }));
        enqueuePersist(() => adminGeoRepository.setSetting('muteSound', nextMute));
        showToast(nextMute ? 'Alert sound muted' : 'Alert sound enabled');
      }}
      onToggleNinGate={handleToggleNinGate}
      onToggleDark={() => setDarkMode((d) => !d)}
      onUpdateMyAvatar={handleUpdateMyAvatar}
      needsCloudReconnect={needsCloudReconnect}
      onOpenCloudReconnect={() => {
        setReconnectError(null);
        setReconnectPassword('');
        setReconnectModalOpen(true);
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
          onDeleteFacility={handleDeleteFacility}
          onCreateAdminAccount={handleCreateAdminAccount}
          onUpdateAdminAccount={handleUpdateAdminAccount}
          onDeleteAdminAccount={handleDeleteAdminAccount}
          onSetAdminStatus={handleSetAdminStatus}
          onResendInvite={handleResendAccountInvite}
          onResetAccountPassword={handleResetAccountPassword}
          onSetStaffStatus={async (staffId, status) => {
            const cur = stateRef.current;
            if (!cur.offline && isSupabaseConfigured) {
              const res = await syncStaffAccountProvisioning({
                action: 'set_status',
                accountId: staffId,
                status,
              });
              if (!res.synced && res.error) {
                showToast(res.error);
                return;
              }
            }
            setState((prev) => ({
              ...prev,
              staffList: prev.staffList.map((s) =>
                s.id === staffId ? { ...s, status } : s
              ),
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
            }));
            enqueuePersist(() =>
              authCacheRepository.setAccountStatus(
                staffId,
                status,
                {
                  actorId: cur.staffId,
                  actorName: cur.staffName,
                },
                { enqueueSync: cur.offline }
              )
            );
            const target = cur.staffList.find((s) => s.id === staffId);
            showToast(`${target?.name || 'Account'}: ${status}`);
          }}
          onBindDeviceFacility={handleAdminSaveFacilityConfig}
          onClearDeviceFacility={handleClearDeviceFacility}
          onToggleNinGate={handleToggleNinGate}
          onToggleMute={() => {
            const nextMute = !stateRef.current.muteSound;
            setState((prev) => ({ ...prev, muteSound: !prev.muteSound }));
            enqueuePersist(() => adminGeoRepository.setSetting('muteSound', nextMute));
            showToast(nextMute ? 'Alert sound muted' : 'Alert sound enabled');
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
            onSetStaffStatus={async (staffId, status) => {
              const cur = stateRef.current;
              if (!cur.offline && isSupabaseConfigured) {
                const res = await syncStaffAccountProvisioning({
                  action: 'set_status',
                  accountId: staffId,
                  status,
                });
                if (!res.synced && res.error) {
                  showToast(res.error);
                  return;
                }
              }
              setState((prev) => ({
                ...prev,
                staffList: prev.staffList.map((s) =>
                  s.id === staffId ? { ...s, status } : s
                ),
                pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
              }));
              enqueuePersist(() =>
                authCacheRepository.setAccountStatus(
                  staffId,
                  status,
                  {
                    actorId: cur.staffId,
                    actorName: cur.staffName,
                  },
                  { enqueueSync: cur.offline }
                )
              );
              const target = cur.staffList.find((s) => s.id === staffId);
              showToast(`${target?.name || 'Account'}: ${status}`);
            }}
          />
        )}

      {!isAdmin && currentScreen === 'home' && (
        <HomeView
          state={state}
          onNavigate={(r, reset) => navigate(r, reset)}
          onSelectService={() => navigate('search')}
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
            const cur = stateRef.current;
            if (!cur.offline && isSupabaseConfigured && !isAdminRole(cur.position)) {
              void hydratePatientLongitudinalFromCloud(pid).then(async (res) => {
                if (!res.ok) return;
                const latest = stateRef.current;
                const hydrated = await loadCareSyncStateFromSqlite(offlineRef.current, {
                  position: latest.position,
                  effectiveRole: latest.effectiveRole,
                  activePermissions: latest.activePermissions,
                  staffName: latest.staffName,
                  staffId: latest.staffId,
                  activeAdminAccountId: latest.activeAdminAccountId,
                  viewingFacilityId: latest.viewingFacilityId,
                  adminViewContext: latest.adminViewContext,
                  activeFacility: latest.activeFacility,
                  assistantGranted: latest.assistantGranted,
                });
                setState((prev) =>
                  scopeCareSyncStateForSession({
                    ...hydrated.state,
                    offline: prev.offline,
                    pendingCount: prev.pendingCount,
                    syncedCount: prev.syncedCount,
                    lastSyncedLabel: prev.lastSyncedLabel,
                    verifiedPatients: prev.verifiedPatients,
                    emergencyOverrides: prev.emergencyOverrides,
                    muteSound: prev.muteSound,
                    ninGateEnabled: hydrated.state.ninGateEnabled,
                  })
                );
              });
            }
          }}
          onRegisterNew={() => navigate('register')}
          onSearchOtherFacilities={handleSearchOtherFacilities}
          onOpenRemoteCrossFacilityPatient={handleOpenCrossFacilityPatient}
        />
      )}

      {currentScreen === 'register' && (
        <RegisterPatientView
          existingPatients={state.patients}
          ninGateEnabled={state.ninGateEnabled}
          states={state.states}
          lgas={state.lgas}
          defaultFacilityConfig={state.facilityConfig}
          onSavePatient={(patientData) => {
            const cur = stateRef.current;
            const ids = createNewPatientIdentifiers(cur.patients);
            const cleanNin = normalizeNin(patientData.nin);
            const facilityId = resolveFacilityId(cur);
            const newPatient: CareSyncState['patients'][number] = {
              ...patientData,
              id: ids.id,
              uuid: ids.uuid,
              shortId: ids.shortId,
              shortIdStatus: ids.shortIdStatus,
              facilityId,
              nin: cleanNin || undefined,
              createdAt: patientData.createdAt || new Date().toISOString(),
            };

            setState((prev) => ({
              ...prev,
              patients: [...prev.patients, newPatient],
              verifiedPatients: { ...prev.verifiedPatients, [ids.id]: true },
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
              syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
              auditLog: [
                `${prev.staffName} registered ${newPatient.name} (ID ${ids.shortId})${
                  cleanNin ? ` · NIN ${maskNin(cleanNin)}` : ''
                }`,
                ...prev.auditLog,
              ],
            }));

            enqueuePersist(async () => {
              await patientRepository.registerPatient({
                id: ids.id,
                shortId: ids.shortId,
                shortIdStatus: ids.shortIdStatus,
                originFacilityId: facilityId,
                name: newPatient.name,
                sex: newPatient.sex,
                age: newPatient.age,
                dob: newPatient.dob,
                phone: newPatient.phone,
                ward: newPatient.ward,
                address: newPatient.address,
                allergies: newPatient.allergies,
                bloodGroup: newPatient.bloodGroup,
                nin: cleanNin || undefined,
                pin: patientData.pin,
                avatarUrl: newPatient.avatarUrl,
                actorId: cur.staffId,
                actorName: cur.staffName,
              });
              if (newPatient.avatarUrl && !cur.offline && isSupabaseConfigured) {
                void trySyncAvatarToCloud('patients', ids.id, newPatient.avatarUrl);
              }
              await adminGeoRepository.setSetting('verifiedPatients', {
                ...cur.verifiedPatients,
                [ids.id]: true,
              });
              await adminGeoRepository.setSetting(
                cur.offline ? 'pendingCount' : 'syncedCount',
                cur.offline ? cur.pendingCount + 1 : cur.syncedCount + 1
              );
            });

            setSelectedPatientId(ids.id);
            setProfileTab('Summary');
            showToast(
              cur.offline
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
          onCheckNinConflict={(rawNin) => checkNinBlindHashAcrossFacilities(rawNin)}
          onOpenRemoteMatchedPatient={handleOpenRemoteMatchedPatient}
          onToast={showToast}
        />
      )}

      {currentScreen === 'verify' && currentPatient && (
        <PatientVerifyView
          patient={currentPatient}
          offline={state.offline}
          onVerified={(method, emergencyReason) => {
            const cur = stateRef.current;
            const nextVerified = { ...cur.verifiedPatients, [currentPatient.id]: true };
            const nextOverrides = emergencyReason
              ? { ...cur.emergencyOverrides, [currentPatient.id]: emergencyReason }
              : cur.emergencyOverrides;

            setState((prev) => ({
              ...prev,
              verifiedPatients: nextVerified,
              emergencyOverrides: nextOverrides,
              auditLog: [
                `${emergencyReason ? 'EMERGENCY override: ' : ''}${prev.staffName} opened ${
                  currentPatient.name
                } (${method})${emergencyReason ? `. Reason: ${emergencyReason}` : ''}`,
                ...prev.auditLog,
              ],
            }));

            enqueuePersist(async () => {
              await patientRepository.recordVerificationEvent({
                patientId: currentPatient.id,
                facilityId: resolveFacilityId(cur),
                staffId: cur.staffId,
                staffName: cur.staffName,
                method,
                emergencyReason,
              });
              await adminGeoRepository.setSetting('verifiedPatients', nextVerified);
              if (emergencyReason) {
                await adminGeoRepository.setSetting('emergencyOverrides', nextOverrides);
              }
            });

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

      {currentScreen === 'profile' && currentPatient && (
        <PatientProfileView
          state={state}
          patient={currentPatient}
          activeTab={profileTab}
          canEditNin={state.activePermissions.patients && !isAdmin}
          onTabChange={setProfileTab}
          onNavigate={(r) => navigate(r)}
          onContinueEncounter={handleOpenReadyEncounter}
          onUpdatePatientNin={handleUpdatePatientNin}
          onCheckNinConflict={(rawNin, excludePatientId) =>
            checkNinBlindHashAcrossFacilities(rawNin, excludePatientId)
          }
          onOpenRemoteMatchedPatient={handleOpenRemoteMatchedPatient}
          onOpenLocalPatient={(pid) => {
            setSelectedPatientId(pid);
            setProfileTab('Summary');
            navigate('profile', false, pid);
          }}
          onUpdatePatientAvatar={handleUpdatePatientAvatar}
        />
      )}

      {currentScreen === 'hist' && currentPatient && (
        <PatientHistoryView
          state={state}
          patient={currentPatient}
          onStartEncounter={() => navigate('sel')}
          onShareHistory={() => navigate('shr')}
          onContinueEncounter={handleOpenReadyEncounter}
        />
      )}

      {currentScreen === 'shr' && currentPatient && (
        <ShareHistoryView
          state={state}
          patient={currentPatient}
          onShare={(channel, target, reason) => {
            const cur = stateRef.current;
            const displayTime = nowTimeLabel();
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
                  time: displayTime,
                },
                ...prev.shareLog,
              ],
            }));
            enqueuePersist(() =>
              auditRepository
                .recordShare({
                  patientId: currentPatient.id,
                  patientName: currentPatient.name,
                  facilityId: resolveFacilityId(cur),
                  channel,
                  target,
                  reason,
                  displayTime,
                  actorId: cur.staffId,
                  actorName: cur.staffName,
                })
                .then(() => undefined)
            );
            showToast(`Shared by ${channel}. Recorded in the audit log.`);
          }}
        />
      )}

      {currentScreen === 'sel' && currentPatient && (
        <EncounterSelectView
          state={state}
          patient={currentPatient}
          onSelectType={handleStartEncounterType}
          onViewHistory={() => navigate('hist')}
        />
      )}

      {currentScreen === 'encounter' && draftEncounter && currentPatient && (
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
            if (!getTaskCenterAccess(stateRef.current).canFulfillLab) {
              showToast('Only Laboratory staff can open orders and enter test values.');
              return;
            }
            setActiveTask({ kind: 'lab', uid });
            navigate('tdet');
          }}
          onOpenPharmTask={(uid) => {
            if (!getTaskCenterAccess(stateRef.current).canFulfillPharm) {
              showToast('Only Pharmacy staff can open and dispense pharmacy orders.');
              return;
            }
            setActiveTask({ kind: 'ph', uid });
            navigate('tdet');
          }}
        />
      )}

      {currentScreen === 'tdet' &&
        activeTask &&
        ((activeTask.kind === 'lab' && taskAccess.canFulfillLab) ||
          (activeTask.kind === 'ph' && taskAccess.canFulfillPharm)) && (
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
          recordedBy={state.staffName}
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

      {currentScreen === 'ref' && currentPatient && (
        <ReferPatientView
          state={state}
          patient={currentPatient}
          onCreateReferral={({ to, reason, urgency, treatmentGiven }) => {
            const cur = stateRef.current;
            const fromFacilityId = resolveFacilityId(cur);
            const toFacilityId = resolveFacilityId(cur, to);
            const summaryLines = buildSummaryLines(currentPatient, cur.encounters);
            const refCode = `REF-${1001 + cur.referrals.length}-${String(Date.now()).slice(-4)}`;
            const displayTime = nowTimeLabel();
            const initialStatus: Referral['status'] = cur.offline ? 'Queued' : 'Delivered';

            const newRef: Referral = {
              id: refCode,
              patientId: currentPatient.id,
              patientName: currentPatient.name,
              from: cur.activeFacility,
              fromFacilityId,
              to,
              toFacilityId,
              reason,
              urgency,
              treatmentGiven,
              summaryLines,
              status: initialStatus,
              time: displayTime,
              feedback: '',
            };
            setState((prev) => ({
              ...prev,
              referrals: [newRef, ...prev.referrals],
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
              syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
            }));

            enqueuePersist(() =>
              referralRepository
                .createReferral({
                  id: refCode,
                  referralCode: refCode,
                  patient: currentPatient,
                  fromFacilityId,
                  fromFacilityName: cur.activeFacility,
                  toFacilityId,
                  toFacilityName: to,
                  reason,
                  urgency,
                  treatmentGiven,
                  summaryLines,
                  displayTime,
                  initialStatus,
                  actorId: cur.staffId,
                  actorName: cur.staffName,
                })
                .then(() => undefined)
            );

            setActiveReferralId(newRef.id);
            showToast(
              cur.offline
                ? 'Saved offline. Referral will send automatically when online.'
                : `Referral delivered to ${to}. Prompt auto-accept if immediate confirmation is needed.`
            );
            navigate('note');
          }}
          onToast={showToast}
        />
      )}

      {currentScreen === 'note' && activeReferral && (() => {
        const activeFacId = state.facilityConfig.facilityId;
        const isReceiving = Boolean(
          activeFacId && activeReferral.toFacilityId
            ? activeReferral.toFacilityId === activeFacId
            : activeReferral.to === state.activeFacility
        );
        const linkedPatient = state.patients.find((p) => p.id === activeReferral.patientId);
        return (
          <ReferralNoteView
            referral={activeReferral}
            patientDisplayId={getDisplayPatientId(linkedPatient)}
            isRegisteredFacility={isRegisteredReferralDest}
            isReceivingFacility={isReceiving}
            hasLocalPatientRecord={Boolean(linkedPatient)}
            onPromptAutoAccept={handlePromptAutoAccept}
            onAcceptIncoming={handleAcceptIncomingReferral}
            onRecordOutcome={(id) => {
              setActiveReferralId(id);
              navigate('rfo');
            }}
            onOpenPatient={(patientId) => {
              setSelectedPatientId(patientId);
              setProfileTab('Summary');
              navigate('profile');
            }}
            onViewAllReferrals={() => navigate('refs', true)}
            onToast={showToast}
          />
        );
      })()}

      {currentScreen === 'refs' && (
        <ReferralsListView
          state={state}
          onPromptAutoAccept={handlePromptAutoAccept}
          onAcceptIncoming={handleAcceptIncomingReferral}
          onRecordOutcome={(id) => {
            setActiveReferralId(id);
            navigate('rfo');
          }}
          onOpenPatient={(patientId) => {
            setSelectedPatientId(patientId);
            setProfileTab('Summary');
            navigate('profile');
          }}
          onViewNote={(id) => {
            setActiveReferralId(id);
            navigate('note');
          }}
        />
      )}

      {currentScreen === 'rfo' && activeReferral && (() => {
        const activeFacId = state.facilityConfig.facilityId;
        const isReceiving = Boolean(
          activeFacId && activeReferral.toFacilityId
            ? activeReferral.toFacilityId === activeFacId
            : activeReferral.to === state.activeFacility
        );
        return (
          <ReferralOutcomeView
            referral={activeReferral}
            mode={isReceiving ? 'receiving' : 'referring'}
            onSubmitFeedback={(outcome, note) => {
              const cur = stateRef.current;
              const fbText = note ? `${outcome} — ${note}` : outcome;
              const stamp = nowTimeLabel();
              setState((prev) => ({
                ...prev,
                referrals: prev.referrals.map((r) =>
                  r.id === activeReferral.id
                    ? { ...r, status: 'Completed', feedback: fbText, completedAt: stamp }
                    : r
                ),
                notifications: [
                  {
                    uid: `notif-${Date.now()}`,
                    kind: 'ref',
                    patientId: activeReferral.patientId,
                    patientName: activeReferral.patientName,
                    text: isReceiving
                      ? `Referral feedback from ${activeReferral.to}: ${fbText}`
                      : `Referral closed (${activeReferral.to}): ${fbText}`,
                    read: false,
                    time: stamp,
                  },
                  ...prev.notifications,
                ],
              }));
              enqueuePersist(() =>
                referralRepository.submitReferralFeedback(activeReferral.id, outcome, note, {
                  actorId: cur.staffId,
                  actorName: cur.staffName,
                  facilityId: resolveFacilityId(
                    cur,
                    isReceiving ? activeReferral.to : activeReferral.from
                  ),
                  displayTime: stamp,
                  closedByRole: isReceiving ? 'receiving' : 'referring',
                })
              );
              showToast(
                isReceiving
                  ? `Feedback sent to ${activeReferral.from} and referral completed`
                  : `Referral closed and marked completed`
              );
              goBack();
            }}
          />
        );
      })()}

      {currentScreen === 'reports' && (
        <ReportsView
          state={state}
          onNavigate={(r) => navigate(r)}
          onToast={showToast}
        />
      )}

      {currentScreen === 'dash' && (
        <DashboardsView
          state={state}
          onNavigateSurveillance={() => navigate('surv')}
        />
      )}

      {currentScreen === 'surv' && (
        <SurveillanceView state={state} onNotifyCase={() => navigate('cs')} />
      )}

      {currentScreen === 'cs' && currentPatient && (
        <CaseNotificationView
          patient={currentPatient}
          onSubmitCase={({ disease, onsetDate, symptoms, sampleTaken, notes }) => {
            const cur = stateRef.current;
            const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
            const displayTime = nowTimeLabel();
            const matchedFac =
              cur.facilities.find(
                (f) =>
                  f.id === cur.facilityConfig.facilityId ||
                  f.name === cur.activeFacility
              ) || cur.facilities[0];
            const facilityId = matchedFac?.id || cur.facilityConfig.facilityId || '';
            const lgaId = matchedFac?.lgaId || cur.facilityConfig.lgaId || '';
            const stateId = matchedFac?.stateId || cur.facilityConfig.stateId || '';
            const caseId = `cn-${Date.now()}`;
            const survId = `SURV-${100 + cur.surveillanceNotifications.length + 1}-${String(Date.now()).slice(-4)}`;
            const patientLabel = `${currentPatient.name.split(' ')[0]} · ID ${getDisplayPatientId(currentPatient)}`;
            const normalizedSymptoms =
              symptoms.length > 0 ? symptoms : ['Clinical suspicion'];

            const newSurv: SurveillanceNotification = {
              id: survId,
              disease,
              onsetDate,
              reportedAt: stamp,
              facilityId,
              lgaId,
              stateId,
              patientId: currentPatient.id,
              patientLabel,
              ageGroup: currentPatient.age,
              sex: currentPatient.sex,
              symptoms: normalizedSymptoms,
              sampleTaken,
              caseClassification: 'Suspected',
              investigationStatus:
                sampleTaken === 'Yes' ? 'Sample Collected' : 'Pending Investigation',
              confirmationStatus: 'Pending Lab',
              isNewAlert: true,
              reportedBy: cur.staffName,
              notes: notes || 'Reported directly from clinical consultation.',
              isSampleData: false,
              history: [
                {
                  time: stamp,
                  actor: `${cur.staffName} (${matchedFac?.name || cur.activeFacility})`,
                  action: `Submitted suspected ${disease} notification`,
                },
              ],
            };

            setState((prev) => ({
              ...prev,
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
              syncedCount: prev.offline ? prev.syncedCount : prev.syncedCount + 1,
              caseNotifications: [
                {
                  uid: caseId,
                  patientId: currentPatient.id,
                  patientName: currentPatient.name,
                  facilityId,
                  disease,
                  onsetDate,
                  symptoms: normalizedSymptoms,
                  sampleTaken,
                  notes,
                  time: displayTime,
                  synced: !prev.offline,
                },
                ...prev.caseNotifications,
              ],
              surveillanceNotifications: [newSurv, ...prev.surveillanceNotifications],
            }));

            enqueuePersist(() =>
              surveillanceRepository
                .submitCaseNotification({
                  caseId,
                  surveillanceId: survId,
                  patientId: currentPatient.id,
                  patientName: currentPatient.name,
                  patientLabel,
                  ageGroup: currentPatient.age,
                  sex: currentPatient.sex,
                  facilityId,
                  lgaId,
                  stateId,
                  disease,
                  onsetDate,
                  symptoms: normalizedSymptoms,
                  sampleTaken,
                  notes: notes || 'Reported directly from clinical consultation.',
                  displayTime,
                  actorId: cur.staffId,
                  actorName: cur.staffName,
                })
                .then(() => undefined)
            );

            showToast(
              cur.offline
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
          syncIssues={syncIssues}
          needsCloudReconnect={needsCloudReconnect}
          onOpenCloudReconnect={() => {
            setReconnectError(null);
            setReconnectPassword('');
            setReconnectModalOpen(true);
          }}
          onRetrySyncIssue={handleRetrySyncIssue}
          onRetryAllSyncIssues={handleRetryAllSyncIssues}
          onDismissSyncIssue={handleDismissSyncIssue}
          onUpdateMyAvatar={handleUpdateMyAvatar}
          onNavigate={(r) => navigate(r)}
          onResetDemoData={resetDemoDataHandler}
          onLogout={handleLogout}
        />
      )}

      {currentScreen === 'stf' && (
        <StaffManagementView
          state={state}
          onSetStaffStatus={async (staffId: string, status: StaffStatus) => {
            const cur = stateRef.current;
            if (!cur.offline && isSupabaseConfigured) {
              const res = await syncStaffAccountProvisioning({
                action: 'set_status',
                accountId: staffId,
                status,
              });
              if (!res.synced && res.error) {
                showToast(res.error);
                return;
              }
            }
            setState((prev) => ({
              ...prev,
              staffList: prev.staffList.map((s) =>
                s.id === staffId ? { ...s, status } : s
              ),
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
            }));
            enqueuePersist(async () => {
              await authCacheRepository.setAccountStatus(
                staffId,
                status,
                {
                  actorId: cur.staffId,
                  actorName: cur.staffName,
                },
                { enqueueSync: cur.offline }
              );
            });
            const target = cur.staffList.find((s) => s.id === staffId);
            showToast(`${target?.name || 'Staff'}: ${status}`);
          }}
          onUpdateStaffPermissions={(staffId: string, permissions: AccessPermissions) => {
            const cur = stateRef.current;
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
            enqueuePersist(async () => {
              await authCacheRepository.updateStaffPermissions(
                staffId,
                permissions,
                {
                  actorId: cur.staffId,
                  actorName: cur.staffName,
                },
                { enqueueSync: cur.offline }
              );
              if (!cur.offline && isSupabaseConfigured) {
                const permRes = await syncStaffAccountProvisioning({
                  action: 'update_permissions',
                  accountId: staffId,
                  permissions,
                });
                if (!permRes.synced && permRes.error) {
                  showToast(`Permissions saved locally; cloud sync warning: ${permRes.error}`);
                }
              }
            });
            showToast('Access control permissions updated');
          }}
          onEnrollStaff={async ({
            name,
            username,
            password,
            email,
            role,
            permissions,
          }): Promise<{ ok: true } | { ok: false; error: string }> => {
            if (!sqliteReadyRef.current && sqliteStartupPromiseRef.current) {
              await sqliteStartupPromiseRef.current;
            }

            const cur = stateRef.current;
            const cleanName = name.trim();
            const cleanUsername = username.trim().toLowerCase();
            const cleanEmail = email.trim().toLowerCase();
            const cleanPass = password.trim();

            if (!cleanName) {
              return { ok: false, error: 'Enter the staff full name.' };
            }
            if (!cleanUsername) {
              return { ok: false, error: 'Enter a valid login username.' };
            }
            if (!cleanEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
              return { ok: false, error: 'Enter a valid staff email address.' };
            }
            if (!cleanPass || cleanPass.length < 6) {
              return {
                ok: false,
                error: 'Set an initial password of at least 6 characters.',
              };
            }

            const duplicateUsername =
              cur.staffList.some((s) => s.username.trim().toLowerCase() === cleanUsername) ||
              cur.adminAccounts.some((a) => a.username.trim().toLowerCase() === cleanUsername);
            if (duplicateUsername) {
              return {
                ok: false,
                error: `Username "@${cleanUsername}" is already in use. Choose a different username.`,
              };
            }

            const duplicateEmail =
              cur.staffList.some((s) => (s.email || '').trim().toLowerCase() === cleanEmail) ||
              cur.adminAccounts.some((a) => (a.email || '').trim().toLowerCase() === cleanEmail);
            if (duplicateEmail) {
              return {
                ok: false,
                error: `Email "${cleanEmail}" is already registered to another account.`,
              };
            }

            const prefix = { nurse: 'NRS', lab: 'LAB', pharm: 'PHM', asst: 'AST' }[role];
            let id = `${prefix}-${String(Date.now()).slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
            while (cur.staffList.some((s) => s.id === id)) {
              id = `${prefix}-${String(Date.now()).slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
            }

            const facId = cur.facilityConfig.facilityId || resolveFacilityId(cur);
            const facName = cur.facilityConfig.name || cur.activeFacility;
            const matchedFac = cur.facilities.find((f) => f.id === facId);
            const assignedStateId = matchedFac?.stateId || cur.facilityConfig.stateId;
            const assignedLgaId = matchedFac?.lgaId || cur.facilityConfig.lgaId;
            const authLoginEmail = deriveCanonicalStaffAuthEmail({
              contactEmail: cleanEmail,
              username: cleanUsername,
              staffCode: id,
              id,
            });
            const nowIso = new Date().toISOString();

            let cloudInviteRes: Awaited<ReturnType<typeof syncStaffAccountProvisioning>> | null =
              null;

            if (!cur.offline && isSupabaseConfigured) {
              cloudInviteRes = await syncStaffAccountProvisioning({
                action: 'provision',
                accountId: id,
                staffCode: id,
                username: cleanUsername,
                fullName: cleanName,
                contactEmail: cleanEmail,
                authLoginEmail,
                password: cleanPass,
                sendInvite: true,
                inviteRedirectTo: getInviteRedirectUrl(),
                role,
                status: 'Active',
                assignedStateId,
                assignedLgaId,
                assignedFacilityId: facId,
                facilityName: facName,
                permissions,
              });

              if (!cloudInviteRes.synced) {
                return {
                  ok: false,
                  error:
                    cloudInviteRes.error ||
                    'Unable to save staff to Supabase and send the invitation email.',
                };
              }
            }

            setState((prev) => ({
              ...prev,
              staffList: [
                ...prev.staffList,
                {
                  id,
                  username: cleanUsername,
                  password: '',
                  name: cleanName,
                  email: cleanEmail,
                  role,
                  fac: facName,
                  facilityId: facId,
                  status: 'Active',
                  permissions,
                },
              ],
              auditLog: [
                `${prev.staffName} enrolled ${cleanName} (@${cleanUsername}, ${id}) with custom access control`,
                ...prev.auditLog,
              ],
              pendingCount: prev.offline ? prev.pendingCount + 1 : prev.pendingCount,
            }));

            enqueuePersist(async () => {
              await authCacheRepository.upsertAccount(
                {
                  id,
                  authUserId: cloudInviteRes?.authUserId || null,
                  authLoginEmail,
                  staffCode: id,
                  username: cleanUsername,
                  fullName: cleanName,
                  contactEmail: cleanEmail,
                  role,
                  status: 'Active',
                  assignedStateId,
                  assignedLgaId,
                  assignedFacilityId: facId,
                  facilityName: facName,
                  permissions,
                  invitationStatus: cloudInviteRes?.invitationStatus || 'invited',
                  invitedAt: cloudInviteRes?.invitedAt || nowIso,
                  mustChangePassword: cloudInviteRes?.mustChangePassword ?? true,
                },
                cleanPass,
                {
                  actorId: cur.staffId,
                  actorName: cur.staffName,
                  enqueueSync: cur.offline,
                }
              );
            });

            showToast(
              cur.offline
                ? `${cleanName} enrolled offline (${id}). Invitation will sync when online.`
                : `${cleanName} enrolled (${id}) & invitation sent to ${cleanEmail}`
            );
            return { ok: true };
          }}
          onResendInvite={handleResendAccountInvite}
          onResetStaffPassword={handleResetAccountPassword}
          onUpdateMyAvatar={handleUpdateMyAvatar}
          onToast={showToast}
        />
      )}

      {pendingNinConflicts.length > 0 &&
        (() => {
          const conflict = pendingNinConflicts[0];
          const isBusy = ninConflictBusyId === conflict.localPatientId;
          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="nin-conflict-title"
                className="w-full max-w-lg rounded-2xl border border-[#E6B800] dark:border-amber-700 bg-white dark:bg-[#15221B] p-6 space-y-4 shadow-xl"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <span className="inline-block rounded-lg bg-amber-100 dark:bg-amber-950/60 px-2.5 py-0.5 text-[11px] font-bold text-amber-900 dark:text-amber-300">
                      Cross-Facility NIN Reconciliation ({pendingNinConflicts.length} pending)
                    </span>
                    <h3
                      id="nin-conflict-title"
                      className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]"
                    >
                      Duplicate NIN Detected During Sync
                    </h3>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-[#43564B] dark:text-[#AFC3B7]">
                  Offline record{' '}
                  <span className="font-bold text-[#13221A] dark:text-[#EAF2ED]">
                    {conflict.localPatientName}
                  </span>{' '}
                  (<span className="font-mono-tabular">{conflict.localShortId}</span>) cannot sync
                  this NIN because it already belongs to an existing MaKSET patient.
                </p>

                {conflict.remoteMatch && (
                  <div className="rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5 text-xs space-y-1">
                    <div className="font-bold text-[#0B5D34] dark:text-[#39C27A]">
                      Existing Matched Patient
                    </div>
                    <div className="font-semibold text-sm text-[#13221A] dark:text-[#EAF2ED]">
                      {conflict.remoteMatch.fullName} ·{' '}
                      <span className="font-mono-tabular">
                        {conflict.remoteMatch.shortId}
                      </span>
                    </div>
                    <div className="text-[#5D6E64] dark:text-[#98AEA1]">
                      {conflict.remoteMatch.sex} · {conflict.remoteMatch.ageLabel} · Origin:{' '}
                      {conflict.remoteMatch.originFacilityName || 'Registered facility'}
                    </div>
                    {conflict.remoteMatch.ninMasked && (
                      <div className="font-mono-tabular text-[#5D6E64] dark:text-[#98AEA1]">
                        Masked NIN: {conflict.remoteMatch.ninMasked}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-col gap-2 pt-1">
                  {conflict.remoteMatch && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        const match = conflict.remoteMatch;
                        if (!match) return;
                        setNinConflictBusyId(conflict.localPatientId);
                        try {
                          await handleOpenRemoteMatchedPatient(match);
                          dismissedNinConflictIdsRef.current.add(conflict.outboxId);
                          setPendingNinConflicts((prev) =>
                            prev.filter((c) => c.outboxId !== conflict.outboxId)
                          );
                        } finally {
                          setNinConflictBusyId(null);
                        }
                      }}
                      className="min-h-[42px] w-full rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] disabled:opacity-60"
                    >
                      Open Existing Record ({conflict.remoteMatch.shortId})
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={async () => {
                      const cur = stateRef.current;
                      setNinConflictBusyId(conflict.localPatientId);
                      try {
                        await resolveNinConflictClearLocal(
                          conflict.outboxId,
                          conflict.localPatientId,
                          {
                            actorId: cur.staffId,
                            actorName: cur.staffName,
                            facilityId: resolveFacilityId(cur),
                          }
                        );
                        const counts = await outboxRepository.getCounts().catch(() => null);
                        setState((prev) => ({
                          ...prev,
                          patients: prev.patients.map((p) =>
                            p.id === conflict.localPatientId
                              ? { ...p, nin: undefined, ninUpdatedAt: undefined }
                              : p
                          ),
                          pendingCount: counts ? counts.pending : prev.pendingCount,
                          auditLog: [
                            `${prev.staffName} cleared conflicting NIN for ${conflict.localPatientName} (${conflict.localShortId}) to resume sync`,
                            ...prev.auditLog,
                          ],
                        }));
                        setPendingNinConflicts((prev) =>
                          prev.filter((c) => c.outboxId !== conflict.outboxId)
                        );
                        if (!offlineRef.current) {
                          scheduleAutoSync(150, {
                            toastMessage:
                              'Conflicting NIN cleared; patient demographic record synced.',
                          });
                        } else {
                          showToast('Conflicting NIN cleared locally.');
                        }
                      } catch (err) {
                        showToast(
                          err instanceof Error
                            ? err.message
                            : 'Unable to clear conflicting NIN.'
                        );
                      } finally {
                        setNinConflictBusyId(null);
                      }
                    }}
                    className="min-h-[42px] w-full rounded-xl border border-[#C62828] px-4 text-xs font-bold text-[#C62828] dark:text-rose-300 hover:bg-[#FDE4E4] dark:hover:bg-[#381B1B] disabled:opacity-60"
                  >
                    {isBusy
                      ? 'Clearing NIN & Resuming Sync…'
                      : 'Clear Conflicting NIN & Resume Demographic Sync'}
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      dismissedNinConflictIdsRef.current.add(conflict.outboxId);
                      setPendingNinConflicts((prev) =>
                        prev.filter((c) => c.outboxId !== conflict.outboxId)
                      );
                    }}
                    className="min-h-[38px] w-full rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-4 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
                  >
                    Dismiss for Now
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {reconnectModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Verify password to resume automatic cloud sync"
        >
          <form
            onSubmit={handleConfirmCloudReconnect}
            className="w-full max-w-md rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 shadow-2xl space-y-4"
          >
            <div>
              <h3 className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                Resume Automatic Cloud Sync
              </h3>
              <p className="mt-1 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                You signed in offline as{' '}
                <strong className="text-[#13221A] dark:text-[#EAF2ED]">
                  {state.staffName}
                </strong>
                . Re-enter your password once to activate your cloud session so queued records sync automatically without losing your current work.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Account Password
              </label>
              <input
                type="password"
                autoFocus
                value={reconnectPassword}
                onChange={(e) => setReconnectPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
              />
            </div>

            {reconnectError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] px-3 py-2 text-xs font-medium text-[#C62828] dark:text-rose-200"
              >
                {reconnectError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={reconnectingCloud}
                onClick={() => {
                  setReconnectModalOpen(false);
                  setReconnectPassword('');
                  setReconnectError(null);
                }}
                className="min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-4 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reconnectingCloud || !reconnectPassword.trim()}
                className="min-h-[42px] rounded-xl bg-[#0B5D34] px-5 text-xs font-bold text-white hover:bg-[#094D2B] disabled:opacity-60"
              >
                {reconnectingCloud ? 'Verifying…' : 'Verify & Resume Auto-Sync'}
              </button>
            </div>
          </form>
        </div>
      )}

      <PWAInstallPromptBanner
        mode="modal"
        open={postInviteInstallOpen}
        staffName={state.staffName}
        onClose={() => setPostInviteInstallOpen(false)}
        onToast={showToast}
      />
    </AppShell>
  );
}
