/**
 * Labels carried by Mwenendo social links: which platform a post went out on
 * (utm_source) and which kind of post it was (utm_campaign). Browser-safe and
 * pure, shared by the link composer, the short-link redirect and the Short
 * links summary so all three agree on names.
 */

const LABEL = /^[a-z0-9_-]{1,40}$/;
const CARRIED = ["utm_source", "utm_medium", "utm_campaign"] as const;

export const POST_KIND_LABEL: Record<string, string> = {
  picture: "Picture post",
  link: "Link post",
  video: "Video",
  data: "Data card",
  quote: "Quote card",
};

export const PLATFORM_LABEL: Record<string, string> = {
  facebook: "Facebook",
  twitter: "X",
  linkedin: "LinkedIn",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  threads: "Threads",
  telegram: "Telegram",
  other: "Other websites",
};

function clean(value: string | null): string | null {
  const v = (value ?? "").trim().toLowerCase();
  return LABEL.test(v) ? v : null;
}

export type LinkLabels = { source: string | null; medium: string | null; kind: string | null };

/** Read the labels on a link. Anything that is not a plain label is ignored. */
export function readLinkLabels(rawUrl: string): LinkLabels {
  try {
    const p = new URL(rawUrl).searchParams;
    return {
      source: clean(p.get("utm_source")),
      medium: clean(p.get("utm_medium")),
      kind: clean(p.get("utm_campaign")),
    };
  } catch {
    return { source: null, medium: null, kind: null };
  }
}

/**
 * Copy the labels from the short link a reader clicked onto the article
 * address they are sent to, so the visit keeps its platform and post type.
 */
export function carryLinkLabels(destination: string, clickedUrl: string): string {
  try {
    const from = new URL(clickedUrl).searchParams;
    const to = new URL(destination);
    for (const key of CARRIED) {
      const value = clean(from.get(key));
      if (value && !to.searchParams.has(key)) to.searchParams.set(key, value);
    }
    return to.href;
  } catch {
    return destination;
  }
}

export function platformFromReferrer(referrer?: string | null): string | null {
  const r = (referrer ?? "").toLowerCase();
  if (!r) return null;
  if (/facebook|fb\.me|fbclid/.test(r)) return "facebook";
  if (/twitter|t\.co|x\.com/.test(r)) return "twitter";
  if (/linkedin|lnkd\.in/.test(r)) return "linkedin";
  if (/whatsapp|wa\.me/.test(r)) return "whatsapp";
  if (/instagram/.test(r)) return "instagram";
  if (/t\.me|telegram/.test(r)) return "telegram";
  return "other";
}

/**
 * The platform a click came from. The label on the link wins, because apps
 * such as Facebook, X and WhatsApp often pass no referring page at all.
 */
export function clickPlatform(source: string | null, referrer?: string | null): string | null {
  if (source) return source === "x" ? "twitter" : source;
  return platformFromReferrer(referrer);
}

const AUTOMATED =
  /bot|crawl|spider|slurp|facebookexternalhit|preview|curl|wget|python|newspaper|headless|scrap|monitor|go-http|okhttp|axios|node-fetch|java\/|libwww|feed/i;

/** Search engines, link-preview fetchers and scripts: visits, but not readers. */
export function isAutomatedVisitor(userAgent?: string | null): boolean {
  const ua = (userAgent ?? "").trim();
  return !ua || AUTOMATED.test(ua);
}

export type ClickRow = {
  platform: string | null;
  post_kind: string | null;
  user_agent: string | null;
};
export type ClickSummary = {
  readers: number;
  automated: number;
  rows: { platform: string | null; kind: string | null; readers: number }[];
};

/** Count reader clicks by platform and post type, leaving automated visits out. */
export function summariseClicks(clicks: ClickRow[]): ClickSummary {
  const counts = new Map<
    string,
    { platform: string | null; kind: string | null; readers: number }
  >();
  let automated = 0;
  for (const c of clicks) {
    if (isAutomatedVisitor(c.user_agent)) {
      automated += 1;
      continue;
    }
    const key = `${c.platform ?? ""}|${c.post_kind ?? ""}`;
    const entry = counts.get(key) ?? { platform: c.platform, kind: c.post_kind, readers: 0 };
    entry.readers += 1;
    counts.set(key, entry);
  }
  const rows = [...counts.values()].sort((a, b) => b.readers - a.readers);
  return { readers: rows.reduce((n, r) => n + r.readers, 0), automated, rows };
}
