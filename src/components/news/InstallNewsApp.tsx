import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";

export type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};

const DISMISS_KEY = "mwenendo-install-dismissed";

/**
 * Module-level capture. `beforeinstallprompt` often fires before any React
 * component mounts, so listening only inside an effect loses the event and the
 * install button never appears. We latch it globally and notify subscribers.
 */
let latched: InstallEvent | null = null;
const subscribers = new Set<(e: InstallEvent | null) => void>();

const INSTALL_RECORDED_KEY = "mwenendo-install-recorded";

/** Persist the install server-side, exactly once per device/browser. */
function reportInstall() {
  try {
    if (localStorage.getItem(INSTALL_RECORDED_KEY) === "1") return;
    localStorage.setItem(INSTALL_RECORDED_KEY, "1");
  } catch {
    /* ignore */
  }
  const visitor_id = (() => {
    try {
      return localStorage.getItem("mwenendo_visitor_id") ?? localStorage.getItem("m360_visitor_id");
    } catch {
      return null;
    }
  })();
  void import("@/lib/analytics.functions")
    .then(({ recordAppInstall }) => recordAppInstall({ data: { app: "news", visitor_id } }))
    .catch(() => {});
}

if (
  typeof window !== "undefined" &&
  !(window as unknown as { __mwenendoInstall?: boolean }).__mwenendoInstall
) {
  (window as unknown as { __mwenendoInstall?: boolean }).__mwenendoInstall = true;
  window.addEventListener("beforeinstallprompt", (e: Event) => {
    e.preventDefault();
    latched = e as InstallEvent;
    subscribers.forEach((fn) => fn(latched));
  });
  window.addEventListener("appinstalled", () => {
    latched = null;
    subscribers.forEach((fn) => fn(null));
    reportInstall();
  });
  // Already running installed: if we never recorded it (e.g. installed before
  // tracking existed), count it once on first standalone launch.
  if (window.matchMedia("(display-mode: standalone)").matches) reportInstall();
}

/**
 * Shared install state for the Mwenendo PWA.
 * Install is direct: clicking fires the browser install flow immediately —
 * no how-to dialogs, no confirmation prompts. When the browser cannot install
 * (or the app already is), the install UI simply isn't shown.
 */
export function useNewsInstall() {
  const [deferred, setDeferred] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [isIos, setIsIos] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
    try {
      const ios =
        /iphone|ipad|ipod/i.test(window.navigator.userAgent) ||
        (window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1);
      setIsIos(ios);
      const mobileQuery = window.matchMedia("(max-width: 820px)");
      setIsMobile(
        mobileQuery.matches || /android|iphone|ipad|ipod|mobile/i.test(window.navigator.userAgent),
      );
      setInstalled(
        window.matchMedia("(display-mode: standalone)").matches ||
          (window.navigator as unknown as { standalone?: boolean }).standalone === true,
      );
    } catch {
      /* ignore */
    }
    // Pick up an event that fired before this component mounted.
    setDeferred(latched);
    const sub = (e: InstallEvent | null) => {
      setDeferred(e);
      if (!e && latched === null) setInstalled((v) => v);
    };
    subscribers.add(sub);
    const onInstalled = () => setInstalled(true);
    const mobileQuery = window.matchMedia("(max-width: 820px)");
    const onViewportChange = (event: MediaQueryListEvent) => {
      setIsMobile(
        event.matches || /android|iphone|ipad|ipod|mobile/i.test(window.navigator.userAgent),
      );
    };
    mobileQuery.addEventListener("change", onViewportChange);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      subscribers.delete(sub);
      mobileQuery.removeEventListener("change", onViewportChange);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    const evt = deferred ?? latched;
    if (!evt) return;
    try {
      await evt.prompt();
      await evt.userChoice;
    } finally {
      latched = null;
      setDeferred(null);
    }
  }, [deferred]);

  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
  }, []);

  return {
    deferred,
    canInstall: (!!deferred || isIos || isMobile) && !installed,
    canPromptInstall: !!deferred,
    isIos,
    installed,
    dismissed,
    dismiss,
    install,
  };
}

/** Sidebar / inline call-to-action to install the Mwenendo app. */
export function InstallNewsAppButton({ className }: { className?: string }) {
  const { canInstall, canPromptInstall, isIos, install } = useNewsInstall();
  const [hint, setHint] = useState(false);
  if (!canInstall) return null;
  const onClick = () => {
    if (canPromptInstall) void install();
    else setHint(true);
  };

  return (
    <div className={`rounded-xl border border-brand/25 bg-brand/5 p-3 ${className ?? ""}`}>
      <div className="flex items-center gap-2.5">
        <img
          src="/news-app-icon-192.png"
          alt="Mwenendo"
          width={36}
          height={36}
          className="h-9 w-9 object-contain"
        />
        <div className="min-w-0">
          <p className="text-[13px] font-bold leading-tight">Install News App</p>
          <p className="text-[11px] leading-tight text-muted-foreground">
            Breaking stories, one tap away.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onClick}
        className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-brand-foreground transition hover:bg-brand/90"
      >
        <Download className="h-3.5 w-3.5" /> Install Mwenendo
      </button>
      {hint && (
        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          {isIos
            ? "Tap the Share button, then Add to Home Screen."
            : "Open your browser menu (⋮), then tap Install app or Add to Home screen."}
        </p>
      )}
    </div>
  );
}

/** Compact masthead install trigger for phones. */
export function InstallNewsAppIcon({ onFallback }: { onFallback: () => void }) {
  const { canInstall, canPromptInstall, install } = useNewsInstall();
  if (!canInstall) return null;
  return (
    <button
      type="button"
      aria-label="Install Mwenendo app"
      onClick={() => (canPromptInstall ? void install() : onFallback())}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-md text-brand hover:bg-brand/10 md:hidden"
    >
      <Download className="h-5 w-5" />
    </button>
  );
}
