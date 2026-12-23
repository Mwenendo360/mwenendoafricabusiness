import { useEffect, useState } from "react";
import { Download, Smartphone, X } from "lucide-react";
import { useNewsInstall } from "./InstallNewsApp";

const BANNER_DISMISS_KEY = "mwenendo-install-banner-dismissed-v2";

/**
 * Temporary ad-style banner at the very top of the Mwenendo site,
 * promoting the installable app. Uses the same install latch as the
 * rest of the PWA surfaces; dismisses independently of them.
 */
export function InstallAdBanner() {
  const { canInstall, canPromptInstall, isIos, install } = useNewsInstall();
  const [ready, setReady] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [hint, setHint] = useState(false);

  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(BANNER_DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
    const t = setTimeout(() => setReady(true), 600);
    return () => clearTimeout(t);
  }, []);

  if (!ready || dismissed || !canInstall) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(BANNER_DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  const onInstall = () => {
    if (canPromptInstall) {
      void install();
      dismiss();
    } else {
      setHint(true);
    }
  };

  return (
    <aside
      aria-label="Install the Mwenendo app"
      className="relative overflow-hidden bg-brand text-brand-foreground"
    >
      {/* subtle green accent edge */}
      <div aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] bg-brand-accent/80" />
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-3 py-2.5 sm:px-6">
        <img
          src="/news-app-icon-192.png"
          alt=""
          width={40}
          height={40}
          className="h-10 w-10 shrink-0 rounded-md bg-background/15 p-0.5 ring-1 ring-background/30"
        />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[13px] font-bold leading-tight sm:text-sm">
            Mwenendo, in your pocket
            <Smartphone className="hidden h-3.5 w-3.5 opacity-70 sm:inline" aria-hidden />
          </p>
          <p className="truncate text-[11px] leading-snug text-brand-foreground/85 sm:text-xs">
            Breaking news, one tap away. Free on your home screen.
          </p>
        </div>
        <button
          type="button"
          onClick={onInstall}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-background px-3 py-2 text-xs font-bold text-brand shadow-sm transition hover:bg-background/90 sm:px-4"
        >
          <Download className="h-3.5 w-3.5" />
          {canPromptInstall ? "Install app" : isIos ? "How to install" : "Install app"}
        </button>
        <button
          type="button"
          aria-label="Dismiss install banner"
          onClick={dismiss}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-brand-foreground/70 transition hover:bg-background/10 hover:text-brand-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {hint && (
        <p className="border-t border-background/15 px-3 pb-2 pt-1.5 text-center text-[11px] text-brand-foreground/90 sm:px-6 sm:text-left">
          {isIos
            ? "Tap the Share icon at the bottom of Safari, then choose Add to Home Screen."
            : "Open your browser menu (⋮), then tap Install app or Add to Home screen."}
        </p>
      )}
    </aside>
  );
}
