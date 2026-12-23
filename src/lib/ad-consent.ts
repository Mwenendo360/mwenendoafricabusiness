// Browser-safe advertising consent + Meta Pixel helpers. Call only from effects/handlers.
export const META_PIXEL_ID = "946250778229935";
export const CONSENT_NOTICE_VERSION = "2026-10-30";
export const CONSENT_NOTICES: Record<string, string> = {
  "2026-10-24":
    "With your permission, Mwenendo uses the Meta Pixel to measure visits from our Facebook and Instagram ads. Meta receives your page visits and device details for ad measurement and optimisation. You can change this anytime under Cookie settings in our privacy policy. Choices: Accept advertising tracking; Reject advertising tracking.",
  "2026-10-30":
    "With your permission, Mwenendo uses the Meta Pixel to measure visits from our Facebook and Instagram ads. Meta receives your page visits, device details and Meta cookie identifiers for ad measurement and optimisation. We keep your choices, their dates and the notice shown on this device, including when you withdraw. You can change this anytime under Cookie settings in our privacy policy. Choices: Accept advertising tracking; Reject advertising tracking.",
};
const KEY = "mwenendo_ad_consent";
export const CONSENT_EVENT = "mwenendo:ad-consent";
export const OPEN_SETTINGS_EVENT = "mwenendo:open-cookie-settings";

// Regions where advertising tracking needs prior consent (EEA, UK, Switzerland).
export const CONSENT_REGIONS = new Set([
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
  "IS",
  "LI",
  "NO",
  "GB",
  "CH",
]);

export type ConsentRecord = {
  advertising: "granted" | "denied";
  at: string;
  notice: string;
  region: string;
  visitorId?: string;
  noticeText?: string;
};
type ConsentHistory = { visitorId: string; choices: ConsentRecord[] };

function validRecord(value: unknown): value is ConsentRecord {
  if (!value || typeof value !== "object") return false;
  const rec = value as Partial<ConsentRecord>;
  return (
    (rec.advertising === "granted" || rec.advertising === "denied") &&
    typeof rec.at === "string" &&
    typeof rec.notice === "string" &&
    typeof rec.region === "string"
  );
}

function readHistory(): ConsentHistory | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (validRecord(value)) return { visitorId: value.visitorId ?? "", choices: [value] };
    if (!value || typeof value !== "object") return null;
    const history = value as Partial<ConsentHistory>;
    if (
      typeof history.visitorId !== "string" ||
      !Array.isArray(history.choices) ||
      !history.choices.length ||
      !history.choices.every(validRecord)
    )
      return null;
    return { visitorId: history.visitorId, choices: history.choices };
  } catch {
    return null;
  }
}

export function readConsent(): ConsentRecord | null {
  return readHistory()?.choices.at(-1) ?? null;
}

export function saveConsent(advertising: "granted" | "denied", region: string) {
  const history = readHistory();
  const visitorId = history?.visitorId || window.crypto.randomUUID();
  const rec: ConsentRecord = {
    advertising,
    at: new Date().toISOString(),
    notice: CONSENT_NOTICE_VERSION,
    region,
    visitorId,
    noticeText: CONSENT_NOTICES[CONSENT_NOTICE_VERSION],
  };
  const choices = (history?.choices ?? []).map((choice) => ({
    ...choice,
    visitorId,
    noticeText: choice.noticeText ?? CONSENT_NOTICES[choice.notice],
  }));
  window.localStorage.setItem(KEY, JSON.stringify({ visitorId, choices: [...choices, rec] }));
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT));
}

/** True when the region needs a banner (unknown, Tor, failed lookup count as needing consent). */
export function requiresConsent(region: string): boolean {
  return !region || region === "XX" || region === "T1" || CONSENT_REGIONS.has(region);
}

let regionPromise: Promise<string> | null = null;
export function parseTraceRegion(trace: string, host: string): string {
  const fields = Object.fromEntries(
    trace.split(/\r?\n/).map((line) => {
      const split = line.indexOf("=");
      return split < 0 ? [line, ""] : [line.slice(0, split), line.slice(split + 1)];
    }),
  );
  if (fields.h?.toLowerCase() !== host.toLowerCase()) return "";
  return /^[A-Z0-9]{2}$/.test(fields.loc ?? "") ? fields.loc : "";
}
function supportsCfTraceHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return Boolean(
    h && h !== "localhost" && h !== "127.0.0.1" && !h.endsWith(".run.app") && !h.endsWith(".local"),
  );
}

export function lookupRegion(): Promise<string> {
  if (!regionPromise) {
    regionPromise = (async () => {
      try {
        if (
          typeof window === "undefined" ||
          !supportsCfTraceHost(window.location?.hostname ?? "")
        ) {
          return "";
        }
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        try {
          const res = await fetch("/cdn-cgi/trace", { signal: ctrl.signal });
          if (!res.ok) return "";
          return parseTraceRegion(await res.text(), window.location.host);
        } finally {
          clearTimeout(t);
        }
      } catch {
        return "";
      }
    })();
  }
  return regionPromise;
}

/** Whether advertising tracking may run now, read fresh each time. */
export function advertisingAllowed(region: string): boolean {
  const rec = readConsent();
  if (rec?.advertising === "denied") return false;
  if (rec?.advertising === "granted") return true;
  return !requiresConsent(region);
}

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[][];
  push?: unknown;
  loaded?: boolean;
  version?: string;
};
declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

function call(...args: unknown[]) {
  const f = window.fbq;
  if (!f) return;
  if (f.callMethod) f.callMethod(...args);
  else f.queue?.push(args);
}

let initialised = false;
export function loadPixel() {
  if (initialised) {
    call("consent", "grant");
    return;
  }
  initialised = true;
  if (!window.fbq) {
    const f = function (...args: unknown[]) {
      call(...args);
    } as Fbq;
    f.queue = [];
    f.push = f;
    f.loaded = true;
    f.version = "2.0";
    window.fbq = f;
    if (!window._fbq) window._fbq = f;
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(s);
  }
  call("consent", "grant");
  call("init", META_PIXEL_ID, {}, { agent: "mwenendo" });
}

export function revokePixel() {
  if (initialised) call("consent", "revoke");
}

export function trackPageView() {
  if (initialised) call("track", "PageView");
}
