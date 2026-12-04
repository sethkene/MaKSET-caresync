import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { Preferences } from '@capacitor/preferences';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

export function isNativeMobile(): boolean {
  return Capacitor.isNativePlatform();
}

export async function initNativeShell(darkMode: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setStyle({ style: Style.Dark });
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({
        color: darkMode ? '#0D1510' : '#0B5D34',
      });
    }
  } catch {
    // Ignore unsupported platform errors
  }
  try {
    await SplashScreen.hide();
  } catch {
    // Ignore if already hidden
  }
}

export async function syncNativeStatusBar(darkMode: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: Style.Dark });
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({
        color: darkMode ? '#0D1510' : '#0B5D34',
      });
    }
  } catch {
    // Ignore unsupported platform errors
  }
}

export async function getInitialNetworkConnected(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await Network.getStatus();
      return status.connected;
    } catch {
      // Fall back to navigator.onLine
    }
  }
  return typeof navigator !== 'undefined' ? navigator.onLine : true;
}

export function subscribeNetworkStatus(
  onChange: (connected: boolean) => void
): () => void {
  const handleOnline = () => onChange(true);
  const handleOffline = () => onChange(false);

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  let capHandle: { remove: () => Promise<void> } | null = null;
  if (Capacitor.isNativePlatform()) {
    Network.addListener('networkStatusChange', (status) => {
      onChange(status.connected);
    })
      .then((handle) => {
        capHandle = handle;
      })
      .catch(() => {});
  }

  return () => {
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    if (capHandle) {
      capHandle.remove().catch(() => {});
    }
  };
}

export function subscribeNativeBackButton(onBack: () => boolean): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let capHandle: { remove: () => Promise<void> } | null = null;

  CapApp.addListener('backButton', ({ canGoBack }) => {
    const handled = onBack();
    if (!handled && !canGoBack) {
      CapApp.exitApp().catch(() => {});
    }
  })
    .then((handle) => {
      capHandle = handle;
    })
    .catch(() => {});

  return () => {
    if (capHandle) {
      capHandle.remove().catch(() => {});
    }
  };
}

export async function readNativeStorage(key: string): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const { value } = await Preferences.get({ key });
    return value;
  } catch {
    return null;
  }
}

export async function writeNativeStorage(key: string, value: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Preferences.set({ key, value });
  } catch {
    // Ignore native preference write errors
  }
}

export async function removeNativeStorage(key: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Preferences.remove({ key });
  } catch {
    // Ignore native preference remove errors
  }
}

export const MAKSET_APP_DEEP_LINK_BASE = 'ng.makset.phc://onboarding';
export const MAKSET_ANDROID_STORE_URL =
  import.meta.env.VITE_ANDROID_STORE_URL?.trim() ||
  'https://play.google.com/store/apps/details?id=ng.makset.phc';
export const MAKSET_IOS_STORE_URL =
  import.meta.env.VITE_IOS_STORE_URL?.trim() ||
  'https://apps.apple.com/search?term=MaKSET';

export function detectMobileBrowserPlatform(): 'android' | 'ios' | null {
  if (Capacitor.isNativePlatform() || typeof navigator === 'undefined') {
    return null;
  }
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  return null;
}

export function buildInviteDeepLinkUrl(currentHref: string): string | null {
  try {
    const parsed = new URL(currentHref);
    const out = new URL(MAKSET_APP_DEEP_LINK_BASE);
    const allowedKeys = [
      'code',
      'token_hash',
      'type',
      'access_token',
      'refresh_token',
      'expires_in',
      'expires_at',
      'token_type',
    ];
    for (const k of allowedKeys) {
      const qVal = parsed.searchParams.get(k);
      if (qVal) out.searchParams.set(k, qVal);
    }
    if (parsed.hash && parsed.hash.startsWith('#')) {
      const hashParams = new URLSearchParams(parsed.hash.slice(1));
      const cleanHash = new URLSearchParams();
      for (const k of allowedKeys) {
        const hVal = hashParams.get(k);
        if (hVal) cleanHash.set(k, hVal);
      }
      const hashStr = cleanHash.toString();
      if (hashStr) out.hash = hashStr;
    }
    return out.toString();
  } catch {
    return null;
  }
}

export function getInviteRedirectUrl(): string | undefined {
  const configured = import.meta.env.VITE_MAKSET_PUBLIC_APP_URL?.trim();
  if (configured && configured.startsWith('https://')) {
    return `${configured.replace(/\/+$/, '')}/invite`;
  }
  if (typeof window !== 'undefined' && window.location.origin.startsWith('https://')) {
    if (window.location.hostname !== 'localhost') {
      return `${window.location.origin}/invite`;
    }
  }
  return undefined;
}

export function subscribeAppUrlOpen(onUrl: (url: string) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let capHandle: { remove: () => Promise<void> } | null = null;
  let active = true;

  CapApp.getLaunchUrl()
    .then((launch) => {
      if (active && launch?.url) {
        onUrl(launch.url);
      }
    })
    .catch(() => {});

  CapApp.addListener('appUrlOpen', ({ url }) => {
    if (active && url) {
      onUrl(url);
    }
  })
    .then((handle) => {
      capHandle = handle;
    })
    .catch(() => {});

  return () => {
    active = false;
    if (capHandle) {
      capHandle.remove().catch(() => {});
    }
  };
}

