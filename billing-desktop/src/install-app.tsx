import { Download, Share, X } from "lucide-react";
import { useEffect, useState } from "react";

/** Chrome/Edge/Samsung Internet fire this before showing their own install prompt. */
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

const isElectron = () => typeof navigator !== "undefined" && /Electron/i.test(navigator.userAgent);
export const isInstalled = () =>
  typeof window !== "undefined" &&
  (window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Register the service worker (makes the app installable) and listen for the install prompt. Call once at startup. */
export function setupInstallableApp() {
  if (typeof window === "undefined" || isElectron()) return;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
  if ("serviceWorker" in navigator && window.isSecureContext) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
    });
  }
}

function useInstallState() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  if (typeof window === "undefined" || isElectron() || isInstalled()) return { kind: "none" as const };
  if (deferred) return { kind: "prompt" as const };
  if (isIos()) return { kind: "ios" as const };
  return { kind: "none" as const };
}

async function runPrompt() {
  if (!deferred) return;
  const ev = deferred;
  await ev.prompt();
  await ev.userChoice.catch(() => null);
  deferred = null;
  notify();
}

/** "Install app" card. Hidden once the app is installed, inside the Windows desktop app, or on browsers that can't install. */
export function InstallAppCard({ compact = false, className = "" }: { compact?: boolean; className?: string }) {
  const state = useInstallState();
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem("npb_install_dismissed") === "1");
  const [iosHelp, setIosHelp] = useState(false);
  if (state.kind === "none" || (compact && dismissed)) return null;

  return (
    <div className={`no-print relative rounded-2xl ${className} border border-teal-200 bg-teal-50/90 p-3.5 text-sm text-teal-950`}>
      {compact && (
        <button
          type="button"
          aria-label="Hide"
          onClick={() => {
            sessionStorage.setItem("npb_install_dismissed", "1");
            setDismissed(true);
          }}
          className="absolute top-2 right-2 grid h-8 w-8 place-items-center rounded-full text-teal-800 hover:bg-teal-100"
        >
          <X className="h-4 w-4" />
        </button>
      )}
      <p className="pr-8 font-semibold">Install the billing app on this phone</p>
      <p className="mt-0.5 pr-6 text-xs text-teal-900/80">Opens full screen from your home screen, like any other app.</p>
      {state.kind === "prompt" ? (
        <button
          type="button"
          onClick={() => void runPrompt()}
          className="mt-2.5 inline-flex h-11 items-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white shadow-sm active:scale-[.98]"
        >
          <Download className="h-4 w-4" /> Install app
        </button>
      ) : iosHelp ? (
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs">
          <li>Open this page in <b>Safari</b>.</li>
          <li>
            Tap the <b>Share</b> button <Share className="inline h-3.5 w-3.5 align-[-2px]" /> at the bottom.
          </li>
          <li>Scroll and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
        </ol>
      ) : (
        <button
          type="button"
          onClick={() => setIosHelp(true)}
          className="mt-2.5 inline-flex h-11 items-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white shadow-sm"
        >
          <Download className="h-4 w-4" /> How to install
        </button>
      )}
    </div>
  );
}
