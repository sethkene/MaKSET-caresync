import { Capacitor } from '@capacitor/core';
import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

// Capture beforeinstallprompt globally as early as possible (even during SplashScreen)
// so components mounted later (LoginScreen, post-invite modal, drawer) never miss it.
let cachedDeferredPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<(event: BeforeInstallPromptEvent | null) => void>();
let globalListenersAttached = false;

function notifyPromptListeners(event: BeforeInstallPromptEvent | null) {
  cachedDeferredPrompt = event;
  promptListeners.forEach((listener) => listener(event));
}

function ensureGlobalPWAListeners() {
  if (typeof window === 'undefined' || globalListenersAttached) return;
  globalListenersAttached = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    notifyPromptListeners(e as BeforeInstallPromptEvent);
  });

  window.addEventListener('appinstalled', () => {
    notifyPromptListeners(null);
  });
}

ensureGlobalPWAListeners();

export interface PWAInstallInfo {
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isIOSSafari: boolean;
  isInAppBrowser: boolean;
  install: () => Promise<boolean>;
}

function detectPlatformSignals() {
  if (typeof window === 'undefined') {
    return {
      isInstalled: false,
      isIOS: false,
      isAndroid: false,
      isIOSSafari: false,
      isInAppBrowser: false,
    };
  }

  const nav = window.navigator;
  const ua = nav.userAgent || '';
  const uaLower = ua.toLowerCase();

  const isNative = Capacitor.isNativePlatform();
  const isStandalone =
    isNative ||
    window.matchMedia('(display-mode: standalone)').matches ||
    (nav as unknown as { standalone?: boolean }).standalone === true ||
    document.referrer.startsWith('android-app://');

  const isIPadOSDesktopMode =
    nav.platform === 'MacIntel' && typeof nav.maxTouchPoints === 'number' && nav.maxTouchPoints > 1;
  const isIOS = /iphone|ipad|ipod/i.test(ua) || isIPadOSDesktopMode;
  const isAndroid = /android/i.test(ua);

  // Common embedded in-app browsers (Gmail, Outlook, WhatsApp, Facebook, Instagram, LinkedIn, Android WebView)
  const knownInAppRegex =
    /gsa\/|fban|fbav|fb_iab|instagram|whatsapp|linkedinapp|micromessenger|line\/|snapchat|twitter|musical_ly|tiktok|outlook|office|teams|yahoo|wv\)/i;

  const isAndroidWebView =
    isAndroid && (/;\s*wv\)/i.test(ua) || (/version\/[\d.]+/i.test(ua) && /chrome\/[\d.]+/i.test(ua) && /mobile/i.test(ua)));

  // On iOS, embedded WKWebViews omit "Safari/" while standalone Safari includes it
  const isThirdPartyIOSBrowser = /crios|fxios|edgios|opios|duckduckgo/i.test(uaLower);
  const hasSafariToken = /safari/i.test(uaLower);
  const isIOSWebView =
    isIOS && !isStandalone && !hasSafariToken && !isThirdPartyIOSBrowser;

  const isInAppBrowser =
    !isStandalone && (knownInAppRegex.test(ua) || isAndroidWebView || isIOSWebView);

  const isIOSSafari =
    isIOS && !isStandalone && !isInAppBrowser && hasSafariToken && !isThirdPartyIOSBrowser;

  return {
    isInstalled: isStandalone,
    isIOS,
    isAndroid,
    isIOSSafari,
    isInAppBrowser,
  };
}

export function usePWAInstall(): PWAInstallInfo {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(() => cachedDeferredPrompt);
  const [signals, setSignals] = useState(() => detectPlatformSignals());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    ensureGlobalPWAListeners();
    setSignals(detectPlatformSignals());
    setDeferredPrompt(cachedDeferredPrompt);

    const onPromptChange = (event: BeforeInstallPromptEvent | null) => {
      setDeferredPrompt(event);
    };
    promptListeners.add(onPromptChange);

    const handleAppInstalled = () => {
      setSignals((prev) => ({ ...prev, isInstalled: true }));
      notifyPromptListeners(null);
    };

    const standaloneMql = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setSignals((prev) => ({ ...prev, isInstalled: true }));
      }
    };

    window.addEventListener('appinstalled', handleAppInstalled);
    standaloneMql.addEventListener?.('change', handleDisplayModeChange);

    return () => {
      promptListeners.delete(onPromptChange);
      window.removeEventListener('appinstalled', handleAppInstalled);
      standaloneMql.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  const install = useCallback(async (): Promise<boolean> => {
    const promptEvent = deferredPrompt || cachedDeferredPrompt;
    if (!promptEvent) return false;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      setSignals((prev) => ({ ...prev, isInstalled: true }));
      notifyPromptListeners(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  return {
    isInstallable: Boolean(deferredPrompt) && !signals.isInstalled,
    isInstalled: signals.isInstalled,
    isIOS: signals.isIOS,
    isAndroid: signals.isAndroid,
    isIOSSafari: signals.isIOSSafari,
    isInAppBrowser: signals.isInAppBrowser,
    install,
  };
}
