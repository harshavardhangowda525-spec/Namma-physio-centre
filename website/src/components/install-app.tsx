"use client";

import { Download, Share, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/** Chrome / Edge / Samsung Internet fire this when the site can be installed. */
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const DISMISS_KEY = "npc_install_dismissed_at";
const DISMISS_DAYS = 14;
const SHOW_AFTER_MS = 12_000;

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isIosSafari = () => isIos() && /safari/i.test(navigator.userAgent) && !/crios|fxios|edgios|gsa/i.test(navigator.userAgent);
const recentlyDismissed = () => {
  try {
    const t = Number(localStorage.getItem(DISMISS_KEY) || 0);
    return t > 0 && Date.now() - t < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
};

/**
 * Registers the service worker and shows a friendly "Install our app" card on phones:
 * - Android / Chrome: one tap opens the browser's install dialog.
 * - iPhone (Safari): shows Share → "Add to Home Screen" steps (iOS has no install button for websites).
 * Hidden on private pages, once installed, or for 14 days after "Not now".
 */
export function InstallAppPrompt() {
  const pathname = usePathname();
  const [deferred, setDeferred] = useState<InstallPromptEvent | null>(null);
  const [mode, setMode] = useState<"none" | "android" | "ios">("none");
  const [visible, setVisible] = useState(false);
  const [iosSteps, setIosSteps] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator && window.isSecureContext && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }
    if (isStandalone()) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as InstallPromptEvent);
      setMode("android");
    };
    const onInstalled = () => {
      setVisible(false);
      setDeferred(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if (isIosSafari()) setMode("ios");
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  useEffect(() => {
    if (mode === "none" || recentlyDismissed()) return;
    const t = setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    return () => clearTimeout(t);
  }, [mode]);

  const privatePage = /^\/(admin|appointments)(\/|$)/.test(pathname ?? "");
  if (!visible || mode === "none" || privatePage) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* private mode */
    }
    setVisible(false);
  };

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice.catch(() => null);
    setDeferred(null);
    if (choice?.outcome === "accepted") setVisible(false);
    else dismiss();
  };

  return (
    <div
      role="dialog"
      aria-label="Install the Namma Physio app"
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-3 right-[5.25rem] z-40 sm:left-6 sm:right-auto sm:w-[360px]"
    >
      <div className="relative rounded-2xl border border-line bg-white/95 p-4 shadow-[var(--shadow-lift)] backdrop-blur">
        <button
          type="button"
          onClick={dismiss}
          aria-label="Not now"
          className="absolute top-2 right-2 grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-cream"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
        <div className="flex items-center gap-3 pr-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-xl ring-1 ring-line" />
          <p className="text-[15px] leading-snug font-semibold text-navy-900">Add Namma Physio to your home screen</p>
        </div>
        <p className="mt-0.5 text-sm text-muted">Book appointments, call or get directions in one tap — opens like an app.</p>
        {mode === "android" ? (
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => void install()}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-navy-900 px-4 text-sm font-semibold text-white"
            >
              <Download className="h-4 w-4" aria-hidden /> Install app
            </button>
            <button type="button" onClick={dismiss} className="h-11 rounded-full px-4 text-sm font-semibold text-navy-800">
              Not now
            </button>
          </div>
        ) : iosSteps ? (
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-navy-800">
            <li>
              Tap the <b>Share</b> button <Share className="inline h-4 w-4 align-[-3px] text-teal-700" aria-label="Share" /> at the bottom of Safari.
            </li>
            <li>
              Scroll down and tap <b>Add to Home Screen</b>.
            </li>
            <li>
              Tap <b>Add</b>.
            </li>
          </ol>
        ) : (
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setIosSteps(true)}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-navy-900 px-4 text-sm font-semibold text-white"
            >
              <Download className="h-4 w-4" aria-hidden /> Show me how
            </button>
            <button type="button" onClick={dismiss} className="h-11 rounded-full px-4 text-sm font-semibold text-navy-800">
              Not now
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
