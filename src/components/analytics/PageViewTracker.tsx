import { useEffect, useRef } from "react";
import { useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { recordPageView } from "@/lib/analytics.functions";
import { beaconDue } from "@/lib/analytics-filter";

const SESSION_KEY = "mwenendo_session";
const VISITOR_KEY = "mwenendo_visitor_id";
const SESSION_WINDOW_MS = 30 * 60_000; // GA-style 30 minute inactivity window

function uuid(): string {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Durable, anonymous visitor id — the only way to see returning readers. */
function getVisitorId(): string {
  if (typeof window === "undefined") return "ssr";
  try {
    let vid = localStorage.getItem(VISITOR_KEY);
    if (!vid) {
      vid = uuid();
      localStorage.setItem(VISITOR_KEY, vid);
    }
    return vid;
  } catch {
    return "anon";
  }
}

/**
 * Session id that survives navigation *and* reloads, expiring after 30 minutes
 * of inactivity. The old sessionStorage-only id started a brand new session on
 * every tab, which alone made the reported bounce rate look catastrophic.
 */
function getSessionId(): string {
  if (typeof window === "undefined") return "ssr";
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const now = Date.now();
    if (raw) {
      const parsed = JSON.parse(raw) as { id: string; ts: number };
      if (parsed?.id && now - parsed.ts < SESSION_WINDOW_MS) {
        localStorage.setItem(SESSION_KEY, JSON.stringify({ id: parsed.id, ts: now }));
        return parsed.id;
      }
    }
    const id = uuid();
    localStorage.setItem(SESSION_KEY, JSON.stringify({ id, ts: now }));
    return id;
  } catch {
    return uuid();
  }
}

function sendBeacon(body: Record<string, unknown>) {
  const payload = JSON.stringify(body);
  try {
    if (navigator.sendBeacon) {
      navigator.sendBeacon(
        "/api/public/engagement",
        new Blob([payload], { type: "application/json" }),
      );
      return;
    }
  } catch {
    /* fall through */
  }
  void fetch("/api/public/engagement", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
    keepalive: true,
  }).catch(() => {});
}

/**
 * Measures *engaged* time (visible tab + recent interaction), scroll depth and
 * article completion for the current page view, and flushes it to the beacon.
 */
function trackEngagement(viewId: number): () => void {
  let engaged = 0;
  let maxScroll = 0;
  let completed = false;
  let internalClicks = 0;
  let lastInteraction = Date.now();
  // Nothing is reported until the visitor does something only a person does
  // (scrolls, moves the pointer, touches or types). A crawler that just opens
  // the page stays a visit with no sign of a reader.
  let human = false;
  let sent = { engaged: -1, maxScroll: -1, completed: false, clicks: -1 };

  const touch = () => {
    lastInteraction = Date.now();
  };
  const onInteract = () => {
    human = true;
    touch();
  };
  const measureScroll = () => {
    const doc = document.documentElement;
    const scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.round(((window.scrollY || 0) / scrollable) * 100));
    if (pct > maxScroll) maxScroll = pct;
    if (maxScroll >= 85) completed = true;
  };
  const onScroll = () => {
    measureScroll();
    onInteract();
  };

  const tick = window.setInterval(() => {
    const active = document.visibilityState === "visible" && Date.now() - lastInteraction < 30_000;
    if (!active) return;
    engaged += 1;
    // Early reports at 3, 10 and 30 seconds, then every 15: a short visit on
    // a phone is measured instead of being recorded as no time at all.
    if (beaconDue(engaged)) flush();
  }, 1000);

  const flush = () => {
    if (!human) return;
    if (
      engaged === sent.engaged &&
      maxScroll === sent.maxScroll &&
      completed === sent.completed &&
      internalClicks === sent.clicks
    )
      return;
    sent = { engaged, maxScroll, completed, clicks: internalClicks };
    sendBeacon({
      id: viewId,
      engaged_seconds: engaged,
      max_scroll: maxScroll,
      completed,
      internal_clicks: internalClicks,
    });
  };

  // Count clicks that lead to another page on this site. Without this we
  // cannot tell a real bounce from a reader who kept browsing.
  const onClick = (e: MouseEvent) => {
    onInteract();
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute("href") || "";
    if (href.startsWith("#") || /^(mailto:|tel:|javascript:)/i.test(href)) return;
    try {
      const url = new URL(anchor.href, window.location.origin);
      if (url.origin === window.location.origin) {
        internalClicks += 1;
        flush();
      }
    } catch {
      /* ignore */
    }
  };

  const onHide = () => {
    if (document.visibilityState === "hidden") flush();
  };

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("pointerdown", onInteract, { passive: true });
  window.addEventListener("pointermove", onInteract, { passive: true });
  window.addEventListener("touchstart", onInteract, { passive: true });
  document.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onInteract);
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", flush);
  measureScroll();

  return () => {
    flush();
    window.clearInterval(tick);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("pointerdown", onInteract);
    window.removeEventListener("pointermove", onInteract);
    window.removeEventListener("touchstart", onInteract);
    document.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onInteract);
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", flush);
  };
}

export function PageViewTracker() {
  const recordFn = useServerFn(recordPageView);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;

    // Skip noisy / internal paths
    if (pathname.startsWith("/_serverFn") || pathname.startsWith("/api/")) return;
    // A browser driven by a script is not a reader.
    if (navigator.webdriver) return;

    const referrer = document.referrer || null;
    const session_id = getSessionId();
    const visitor_id = getVisitorId();
    let stop: (() => void) | null = null;
    let cancelled = false;

    (async () => {
      try {
        const res = (await recordFn({
          data: { path: pathname, referrer, session_id, visitor_id, user_id: null },
        })) as { id?: number | null };
        if (!cancelled && res?.id) stop = trackEngagement(Number(res.id));
      } catch {
        // best-effort
      }
    })();

    return () => {
      cancelled = true;
      stop?.();
    };
  }, [pathname, recordFn]);

  return null;
}
