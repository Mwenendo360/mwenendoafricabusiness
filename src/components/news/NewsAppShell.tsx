import { useEffect, useState, type ReactNode } from "react";
import { Download, Share, X } from "lucide-react";
import { useNewsInstall } from "./InstallNewsApp";
import { InstallAdBanner } from "./InstallAdBanner";

/**
 * Mwenendo runs as its own installable product and surfaces an install prompt
 * on supported browsers. Document head identity lives declaratively in __root.tsx.
 */

export function NewsAppShell({ children }: { children: ReactNode }) {
  const { canInstall, canPromptInstall, isIos, dismissed, dismiss, install } = useNewsInstall();
  const [ready, setReady] = useState(false);

  // First-visit prompt: appears shortly after load even when the browser has
  // not fired beforeinstallprompt (iOS Safari gets manual instructions).
  // Readers arriving on a phone from a social post are the highest-intent
  // install audience, so they see it almost immediately.
  useEffect(() => {
    let delay = 2500;
    try {
      const phone =
        window.matchMedia("(max-width: 820px)").matches ||
        /android|iphone|ipad|ipod|mobile/i.test(window.navigator.userAgent);
      const ref = document.referrer || "";
      const social =
        /facebook|fb\.|instagram|twitter|t\.co|x\.com|linkedin|lnkd\.in|whatsapp|telegram|tiktok|threads|pinterest|reddit/i.test(
          ref,
        ) ||
        /(^|[?&])(fbclid|utm_source=(facebook|instagram|twitter|x|linkedin|whatsapp|tiktok|telegram))/i.test(
          window.location.search,
        );
      if (phone && social) delay = 400;
    } catch {
      /* ignore */
    }
    const t = setTimeout(() => setReady(true), delay);
    return () => clearTimeout(t);
  }, []);

  const show = ready && canInstall && !dismissed;

  return (
    <>
      <InstallAdBanner />
      {children}
      {show && (
        <aside
          aria-label="Install Mwenendo"
          className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto grid max-w-md grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border bg-background/95 p-3 shadow-lg backdrop-blur sm:inset-x-auto sm:right-4"
        >
          <img
            src="/news-app-icon-192.png"
            alt=""
            width={44}
            height={44}
            className="h-11 w-11 shrink-0 object-contain"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Install Mwenendo</p>
            <p className="text-xs leading-snug text-muted-foreground">
              {canPromptInstall
                ? "Breaking stories, one tap away."
                : isIos
                  ? "Tap Share, then Add to Home Screen."
                  : "Open your browser menu, then tap Install app."}
            </p>
          </div>
          {canPromptInstall ? (
            <button
              type="button"
              onClick={async () => {
                await install();
                dismiss();
              }}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-brand-foreground hover:bg-brand/90"
            >
              <Download className="h-4 w-4" /> Install
            </button>
          ) : (
            <span
              aria-hidden="true"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-md bg-brand/10 text-brand"
            >
              <Share className="h-5 w-5" />
            </span>
          )}
          <button
            type="button"
            aria-label="Dismiss install prompt"
            onClick={dismiss}
            className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground sm:-right-9 sm:top-2 sm:bg-background/95 sm:shadow"
          >
            <X className="h-4 w-4" />
          </button>
        </aside>
      )}
    </>
  );
}
