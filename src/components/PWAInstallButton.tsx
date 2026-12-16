import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

const DISMISS_STORAGE_KEY = 'makset_pwa_banner_dismissed_at';
const DISMISS_COOLOFF_MS = 3 * 24 * 60 * 60 * 1000; // 3 days

function isInlineBannerDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts)) return false;
    return Date.now() - ts < DISMISS_COOLOFF_MS;
  } catch {
    return false;
  }
}

function recordInlineBannerDismissed(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors in restricted WebViews
  }
}

async function copyAppLinkToClipboard(url: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(url);
      return true;
    }
  } catch {
    // Fall back to textarea selection
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = url;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

interface PWAInstallButtonProps {
  variant?: 'drawer' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'drawer',
}) => {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isAndroid,
    isIOSSafari,
    isInAppBrowser,
    install,
  } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleCopy = async () => {
    const url = typeof window !== 'undefined' ? window.location.origin : '';
    if (!url) return;
    const ok = await copyAppLinkToClipboard(url);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  if (isInstallable) {
    if (variant === 'card') {
      return (
        <button
          type="button"
          onClick={() => void install()}
          className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 py-2 text-xs font-bold text-white hover:bg-[#094D2B] transition"
        >
          <Download className="h-4 w-4 shrink-0" />
          Install MaKSET App
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={() => void install()}
        className="flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326]"
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>Install MaKSET App</span>
      </button>
    );
  }

  if (isIOS || isAndroid || isInAppBrowser) {
    const labelCard = isIOS
      ? 'Install on iPhone / iPad'
      : 'Install MaKSET on Phone';
    const labelDrawer = isIOS ? 'Install on iPhone' : 'Install App (Offline)';

    return (
      <>
        {variant === 'card' ? (
          <button
            type="button"
            onClick={() => setShowGuideModal(true)}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] px-4 py-2 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326]"
          >
            <Download className="h-4 w-4 shrink-0" />
            {labelCard}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowGuideModal(true)}
            className="flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326]"
          >
            <Download className="h-4 w-4 shrink-0" />
            <span>{labelDrawer}</span>
          </button>
        )}

        {showGuideModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Install MaKSET App"
          >
            <div className="w-full max-w-sm rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 shadow-2xl space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                  {isIOS ? 'Install MaKSET on iPhone' : 'Install MaKSET on Android'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuideModal(false)}
                  aria-label="Close instructions"
                  className="rounded-lg p-1 text-[#5D6E64] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {isInAppBrowser || (isIOS && !isIOSSafari) ? (
                <div className="space-y-3 text-xs text-[#394A40] dark:text-[#C8DAD0]">
                  <p>
                    {isIOS
                      ? 'To install MaKSET on your iPhone, open this link in Safari (not inside Gmail, WhatsApp, or Chrome).'
                      : 'Open this link in Google Chrome instead of the email or messaging preview to install MaKSET.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC] dark:bg-[#152A1F] px-3 py-2 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]"
                  >
                    {copied ? (
                      <>
                        <Check className="h-4 w-4" />
                        Link Copied! Paste in {isIOS ? 'Safari' : 'Chrome'}
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        Copy MaKSET Link
                      </>
                    )}
                  </button>
                </div>
              ) : isIOSSafari ? (
                <ol className="space-y-2.5 text-xs text-[#394A40] dark:text-[#C8DAD0] list-decimal pl-4">
                  <li>
                    Tap the{' '}
                    <strong className="inline-flex items-center gap-0.5 text-[#13221A] dark:text-[#EAF2ED]">
                      <Share className="inline h-3.5 w-3.5" /> Share
                    </strong>{' '}
                    button at the bottom of Safari.
                  </li>
                  <li>
                    Scroll down and tap{' '}
                    <strong className="text-[#13221A] dark:text-[#EAF2ED]">
                      Add to Home Screen
                    </strong>
                    , then tap <strong className="text-[#13221A] dark:text-[#EAF2ED]">Add</strong>.
                  </li>
                  <li>
                    Open the new <strong className="text-[#13221A] dark:text-[#EAF2ED]">MaKSET</strong> icon on your Home Screen and sign in once while online to enable offline access.
                  </li>
                </ol>
              ) : (
                <ol className="space-y-2.5 text-xs text-[#394A40] dark:text-[#C8DAD0] list-decimal pl-4">
                  <li>
                    Tap the browser menu{' '}
                    <strong className="inline-flex items-center gap-0.5 text-[#13221A] dark:text-[#EAF2ED]">
                      <MoreVertical className="inline h-3.5 w-3.5" /> (3 dots)
                    </strong>{' '}
                    in the top-right corner of Chrome.
                  </li>
                  <li>
                    Tap{' '}
                    <strong className="text-[#13221A] dark:text-[#EAF2ED]">
                      Install app
                    </strong>{' '}
                    or{' '}
                    <strong className="text-[#13221A] dark:text-[#EAF2ED]">
                      Add to Home screen
                    </strong>
                    .
                  </li>
                </ol>
              )}

              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="w-full min-h-[42px] rounded-xl bg-[#0B5D34] text-xs font-bold text-white hover:bg-[#094D2B]"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

interface PWAInstallPromptBannerProps {
  mode: 'inline' | 'modal' | 'in-app-only';
  open?: boolean;
  onClose?: () => void;
  staffName?: string;
  onToast?: (msg: string) => void;
  className?: string;
}

export const PWAInstallPromptBanner: React.FC<PWAInstallPromptBannerProps> = ({
  mode,
  open = true,
  onClose,
  staffName,
  onToast,
  className = '',
}) => {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isAndroid,
    isIOSSafari,
    isInAppBrowser,
    install,
  } = usePWAInstall();

  const [dismissedInline, setDismissedInline] = useState(() =>
    mode === 'inline' ? isInlineBannerDismissed() : false
  );
  const [dismissedInApp, setDismissedInApp] = useState(false);
  const [copied, setCopied] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (mode === 'inline') {
      setDismissedInline(isInlineBannerDismissed());
    }
  }, [mode]);

  if (isInstalled) {
    return null;
  }

  const needsExternalBrowser = isInAppBrowser || (isIOS && !isIOSSafari);
  const isManualAndroid = isAndroid && !isInstallable && !needsExternalBrowser;
  const hasActionablePrompt =
    needsExternalBrowser || isInstallable || isIOSSafari || isManualAndroid;

  if (mode === 'in-app-only') {
    if (!needsExternalBrowser || dismissedInApp) {
      return null;
    }
  } else if (mode === 'inline') {
    if (!hasActionablePrompt) {
      return null;
    }
    if (dismissedInline) {
      return (
        <div className={`flex justify-center ${className}`}>
          <button
            type="button"
            onClick={() => {
              if (isInstallable) {
                void handleInstallClick();
              } else {
                setDismissedInline(false);
              }
            }}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC]/70 dark:bg-[#152A1F]/80 px-3.5 py-2 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326] transition"
          >
            <Download className="h-3.5 w-3.5 shrink-0" />
            <span>Install MaKSET App</span>
          </button>
        </div>
      );
    }
  } else if (mode === 'modal') {
    if (!open) {
      return null;
    }
  }

  const handleCopyUrl = async () => {
    if (typeof window === 'undefined') return;
    // Preserve full invite URL during onboarding in-app notice; otherwise copy clean app origin
    const targetUrl =
      mode === 'in-app-only' ? window.location.href : window.location.origin;
    const ok = await copyAppLinkToClipboard(targetUrl);
    if (ok) {
      setCopied(true);
      onToast?.(
        isIOS
          ? 'Link copied — paste it into Safari to install MaKSET.'
          : 'Link copied — paste it into Chrome to install MaKSET.'
      );
      window.setTimeout(() => setCopied(false), 3000);
    } else {
      onToast?.('Unable to copy automatically. Copy the link from your browser address bar.');
    }
  };

  const handleInstallClick = async () => {
    if (installing) return;
    setInstalling(true);
    try {
      const accepted = await install();
      if (accepted) {
        onToast?.('MaKSET installed to your Home Screen for offline use.');
        onClose?.();
      }
    } finally {
      setInstalling(false);
    }
  };

  const handleDismiss = () => {
    if (mode === 'inline') {
      recordInlineBannerDismissed();
      setDismissedInline(true);
    } else if (mode === 'in-app-only') {
      setDismissedInApp(true);
    } else {
      onClose?.();
    }
  };

  const renderInstallInstructions = () => {
    if (needsExternalBrowser) {
      return (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-[#394A40] dark:text-[#C8DAD0]">
            {isIOS ? (
              <>
                You are viewing MaKSET inside an in-app or non-Safari browser. To install MaKSET as a full-screen offline app on iPhone, open this link in{' '}
                <strong className="text-[#13221A] dark:text-[#EAF2ED]">Safari</strong>.
              </>
            ) : (
              <>
                You opened MaKSET inside an email or messaging app. Tap the menu ({' '}
                <strong className="text-[#13221A] dark:text-[#EAF2ED]">⋮</strong> ) and choose{' '}
                <strong className="text-[#13221A] dark:text-[#EAF2ED]">Open in Chrome</strong>, or copy the link below and open it in Chrome to install.
              </>
            )}
          </p>
          <button
            type="button"
            onClick={() => void handleCopyUrl()}
            className="inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#094D2B] transition"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 shrink-0" />
                <span>Link Copied! Open in {isIOS ? 'Safari' : 'Chrome'}</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 shrink-0" />
                <span>Copy MaKSET Link</span>
              </>
            )}
          </button>
        </div>
      );
    }

    if (isInstallable) {
      return (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-[#394A40] dark:text-[#C8DAD0]">
            Add MaKSET directly to your Home Screen for free. It opens full-screen like a native app and works offline during power or network outages.
          </p>
          <button
            type="button"
            disabled={installing}
            onClick={() => void handleInstallClick()}
            className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#094D2B] active:scale-[0.99] transition disabled:opacity-60"
          >
            <Download className="h-4 w-4 shrink-0" />
            <span>{installing ? 'Opening Install Prompt…' : 'Install MaKSET App'}</span>
          </button>
        </div>
      );
    }

    if (isIOSSafari) {
      return (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-[#394A40] dark:text-[#C8DAD0]">
            Install MaKSET on your iPhone in 3 quick taps — no App Store needed:
          </p>
          <ol className="space-y-2 rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-[#FAFDFB] dark:bg-[#192820] p-3 text-xs text-[#394A40] dark:text-[#C8DAD0]">
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0B5D34] text-[10px] font-bold text-white">
                1
              </span>
              <span>
                Tap the{' '}
                <strong className="inline-flex items-center gap-0.5 text-[#13221A] dark:text-[#EAF2ED]">
                  <Share className="inline h-3.5 w-3.5 text-[#0B5D34] dark:text-[#39C27A]" /> Share
                </strong>{' '}
                button at the bottom of Safari.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0B5D34] text-[10px] font-bold text-white">
                2
              </span>
              <span>
                Scroll down and tap{' '}
                <strong className="inline-flex items-center gap-0.5 text-[#13221A] dark:text-[#EAF2ED]">
                  <PlusSquare className="inline h-3.5 w-3.5 text-[#0B5D34] dark:text-[#39C27A]" /> Add to Home Screen
                </strong>
                , then tap <strong className="text-[#13221A] dark:text-[#EAF2ED]">Add</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0B5D34] text-[10px] font-bold text-white">
                3
              </span>
              <span>
                Open the new <strong className="text-[#13221A] dark:text-[#EAF2ED]">MaKSET</strong> icon on your Home Screen and{' '}
                <strong className="text-[#13221A] dark:text-[#EAF2ED]">sign in once while online</strong> so offline patient records save inside the app.
              </span>
            </li>
          </ol>
        </div>
      );
    }

    if (isManualAndroid) {
      return (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-[#394A40] dark:text-[#C8DAD0]">
            Add MaKSET to your Android Home Screen so it launches full-screen and works offline:
          </p>
          <ol className="space-y-2 rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-[#FAFDFB] dark:bg-[#192820] p-3 text-xs text-[#394A40] dark:text-[#C8DAD0]">
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0B5D34] text-[10px] font-bold text-white">
                1
              </span>
              <span>
                Tap the browser menu{' '}
                <strong className="inline-flex items-center gap-0.5 text-[#13221A] dark:text-[#EAF2ED]">
                  <MoreVertical className="inline h-3.5 w-3.5 text-[#0B5D34] dark:text-[#39C27A]" /> (3 dots)
                </strong>{' '}
                in the top-right corner.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0B5D34] text-[10px] font-bold text-white">
                2
              </span>
              <span>
                Tap <strong className="text-[#13221A] dark:text-[#EAF2ED]">Install app</strong> or{' '}
                <strong className="text-[#13221A] dark:text-[#EAF2ED]">Add to Home screen</strong>.
              </span>
            </li>
          </ol>
        </div>
      );
    }

    // Fallback for desktop browsers in post-invite modal when beforeinstallprompt wasn't offered
    return (
      <div className="space-y-3">
        <p className="text-xs leading-relaxed text-[#394A40] dark:text-[#C8DAD0]">
          To use MaKSET on your clinic phone or tablet offline, open this link in{' '}
          <strong className="text-[#13221A] dark:text-[#EAF2ED]">Chrome</strong> (Android) or{' '}
          <strong className="text-[#13221A] dark:text-[#EAF2ED]">Safari</strong> (iPhone) and add it to your Home Screen.
        </p>
        <button
          type="button"
          onClick={() => void handleCopyUrl()}
          className="inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC] dark:bg-[#152A1F] px-4 py-2 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]"
        >
          {copied ? (
            <>
              <Check className="h-4 w-4 shrink-0" />
              <span>MaKSET Link Copied!</span>
            </>
          ) : (
            <>
              <Copy className="h-4 w-4 shrink-0" />
              <span>Copy MaKSET Link for Phone</span>
            </>
          )}
        </button>
      </div>
    );
  };

  if (mode === 'modal') {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Install MaKSET on Your Device"
      >
        <div className="w-full max-w-md rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 shadow-2xl space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#E6F3EC] dark:bg-[#152A1F] border border-[#C6DED0] dark:border-[#254434]">
                <img
                  src="/pwa-192x192.png"
                  alt="MaKSET App Icon"
                  className="h-9 w-9 rounded-xl object-contain"
                />
              </div>
              <div>
                <div className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-[#0B5D34] dark:text-[#39C27A]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Account Ready</span>
                </div>
                <h3 className="font-display text-base font-extrabold text-[#13221A] dark:text-[#EAF2ED]">
                  {staffName ? `Welcome, ${staffName.split(' ')[0]}!` : 'Install MaKSET on Your Phone'}
                </h3>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Close install prompt"
              className="rounded-lg p-1.5 text-[#5D6E64] hover:bg-[#F2F6F3] dark:text-[#98AEA1] dark:hover:bg-[#1C2D23]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {renderInstallInstructions()}

          <button
            type="button"
            onClick={handleDismiss}
            className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-4 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1] hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23] transition"
          >
            {isInstallable ? "I'll install later" : 'Continue to MaKSET'}
          </button>
        </div>
      </div>
    );
  }

  // Inline card (LoginScreen) or In-App-Only warning card (FacilityOnboardingScreen)
  const heading = needsExternalBrowser
    ? isIOS
      ? 'Open in Safari to Install MaKSET'
      : 'Open in Chrome to Install MaKSET'
    : isIOSSafari
    ? 'Install MaKSET on iPhone'
    : 'Install MaKSET App (Offline Ready)';

  return (
    <div
      className={`rounded-2xl border p-4 shadow-sm space-y-3 ${
        needsExternalBrowser
          ? 'border-amber-300/80 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/35'
          : 'border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC]/85 dark:bg-[#152A1F]/90'
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              needsExternalBrowser
                ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                : 'bg-[#0B5D34] text-white'
            }`}
          >
            {needsExternalBrowser ? (
              <ExternalLink className="h-4 w-4" />
            ) : (
              <Smartphone className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <div
              className={`text-xs font-bold leading-snug ${
                needsExternalBrowser
                  ? 'text-amber-950 dark:text-amber-200'
                  : 'text-[#0B5D34] dark:text-[#39C27A]'
              }`}
            >
              {heading}
            </div>
            <div className="text-[11px] text-[#5D6E64] dark:text-[#98AEA1]">
              Free Home Screen install · Works offline
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss install banner"
          className="rounded-lg p-1 text-[#5D6E64] hover:bg-black/5 dark:text-[#98AEA1] dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {renderInstallInstructions()}
    </div>
  );
};
