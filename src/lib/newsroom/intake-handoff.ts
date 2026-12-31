/**
 * Shared commissioning handoff contract so every discovery entry point
 * (News brief, Radar, Developing now, Follow-ups, Trending headlines,
 * Social pulse, and Agent Brief) sends one standardised story package
 * straight into Write from sources without losing facts, sources, or context.
 */
export type IntakeOrigin =
  | "news_brief"
  | "radar"
  | "developing"
  | "follow_up"
  | "trending_headline"
  | "trending_social"
  | "agent_brief"
  | "handover";

export type IntakeSourceRef = {
  url: string;
  name?: string;
  domain?: string;
  headline?: string;
  official?: boolean;
  published_at?: string | null;
};

export type IntakeHandoff = {
  origin?: IntakeOrigin;
  origin_label?: string;
  title?: string;
  angle?: string;
  notes: string;
  urls: string[];
  sources?: IntakeSourceRef[];
  meta?: { source_name?: string; platform?: string; captured_at?: string };
  format?: string;
  category?: string;
  region?: "KE" | "AF" | "WORLD";
  breaking?: boolean;
  verification_status?: string;
  /** Replace any previous form contents instead of appending (default true for Discover handoffs). */
  replace?: boolean;
  /** Exported from the Mwenendo Media Agent Brief: facts and links verified. */
  agent_brief?: boolean;
};

export const INTAKE_ORIGIN_LABELS: Record<IntakeOrigin, string> = {
  news_brief: "News brief",
  radar: "Radar",
  developing: "Developing now",
  follow_up: "Follow-ups",
  trending_headline: "Trending headlines",
  trending_social: "Social pulse",
  agent_brief: "Agent Brief",
  handover: "Editorial desk",
};

/** Discovery strongly recommends at least two independent credible sources per idea. */
export const RECOMMENDED_CREDIBLE_SOURCES = 2;

export function hasRecommendedSources(count: number): boolean {
  return Number.isFinite(count) && count >= RECOMMENDED_CREDIBLE_SOURCES;
}

/**
 * Shared concise editorial and verification guidance per format slug,
 * consumed by both Write from Source UI and the server-side drafting prompt.
 */
export const INTAKE_FORMAT_GUIDANCE: Record<string, string> = {
  "breaking-news":
    "Lead with confirmed facts only (what, who, where, when) in inverted pyramid order; keep updates tight, flag unconfirmed claims explicitly, and never speculate.",
  "news-story":
    "Inverted pyramid news report: verified core development first, supporting data and inline source links next, then business impact, context, and next steps.",
  "feature-story":
    "Lead with the strongest verified human or market moment, then widen into stakes, documented evidence, voices from sources, and broader context.",
  analysis:
    "Separate verified facts from analytical interpretation. Lead with the central takeaway, back every claim with data and inline sources, and weigh competing risks.",
  explainer:
    "Answer what happened, why it matters, and how it works in plain British English. Ground every figure in supplied sources and define technical terms briefly.",
  opinion:
    "State a clear, argued editorial thesis anchored in verified facts. Separate commentary from reported fact and engage fairly with the strongest counterargument.",
  review:
    "Evaluate clearly against practical reader criteria (cost, utility, risks, alternatives) backed only by verifiable details and transparent disclosures.",
  listicle:
    "Lead with the overarching news takeaway, then deliver distinct, scannable points ordered by impact, each supported by concrete facts and inline attribution.",
  "fact-check":
    "Quote the exact claim being tested, verify against primary records or official statements, state a clear verdict, and explain the evidence transparently.",
  editorial:
    "Present Mwenendo's institutional view grounded in documented reporting. Keep the argument crisp, proportionate, and tied to reader or market stakes.",
  commentary:
    "Offer informed perspective grounded in the supplied reporting without inventing facts, quotes, or insider claims.",
};

export const INTAKE_HANDOFF_EVENT = "mwenendo:intake-handoff";

/** Deduplicate and keep only non-empty HTTP(S) URLs, preserving order (primary first). */
export function dedupeIntakeUrls(urls: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const u = String(raw ?? "").trim();
    if (!u || !/^https?:\/\//i.test(u)) continue;
    const key = u.replace(/#.*$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u);
  }
  return out;
}

/** Deduplicate structured source references by normalized URL while preserving official flags. */
export function dedupeIntakeSources(refs: Array<IntakeSourceRef | null | undefined>): IntakeSourceRef[] {
  const map = new Map<string, IntakeSourceRef>();
  for (const ref of refs) {
    if (!ref?.url) continue;
    const u = String(ref.url).trim();
    if (!/^https?:\/\//i.test(u)) continue;
    const key = u.replace(/#.*$/, "");
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...ref, url: u });
    } else {
      map.set(key, {
        ...existing,
        name: existing.name || ref.name,
        domain: existing.domain || ref.domain,
        headline: existing.headline || ref.headline,
        official: Boolean(existing.official || ref.official),
        published_at: existing.published_at || ref.published_at,
      });
    }
  }
  return Array.from(map.values());
}

/** Normalize a format string (or suggested format) against known Write from Source format slugs. */
export function normalizeIntakeFormat(raw: string | null | undefined): string {
  const slug = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  if (!slug) return "";
  const allowed = new Set([
    "breaking-news",
    "news-story",
    "feature-story",
    "analysis",
    "explainer",
    "opinion",
    "review",
    "listicle",
    "fact-check",
    "editorial",
    "commentary",
  ]);
  if (allowed.has(slug)) return slug;
  if (slug === "breaking") return "breaking-news";
  if (slug === "news") return "news-story";
  if (slug === "feature") return "feature-story";
  if (slug === "factcheck") return "fact-check";
  return "";
}

/** Normalize free-form geography/region strings to KE, AF, or WORLD. */
export function normalizeIntakeRegion(raw: string | null | undefined): "KE" | "AF" | "WORLD" | undefined {
  const s = String(raw ?? "")
    .trim()
    .toUpperCase();
  if (!s) return undefined;
  if (s === "KE" || s === "KENYA") return "KE";
  if (s === "AF" || s === "AFRICA" || s === "PAN-AFRICA" || s === "EAST AFRICA") return "AF";
  if (s === "WORLD" || s === "GLOBAL" || s === "INTERNATIONAL") return "WORLD";
  return undefined;
}

let pending: IntakeHandoff | null = null;

export function sendToIntake(payload: IntakeHandoff) {
  const normalizedSources = dedupeIntakeSources(payload.sources ?? []);
  const normalizedUrls = dedupeIntakeUrls([
    ...payload.urls,
    ...normalizedSources.map((s) => s.url),
  ]);
  pending = {
    ...payload,
    origin_label:
      payload.origin_label ?? (payload.origin ? INTAKE_ORIGIN_LABELS[payload.origin] : undefined),
    urls: normalizedUrls,
    sources: normalizedSources.length ? normalizedSources : undefined,
    format: normalizeIntakeFormat(payload.format) || undefined,
    region: normalizeIntakeRegion(payload.region),
  };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(INTAKE_HANDOFF_EVENT));
  }
}

export function consumeIntakeHandoff(): IntakeHandoff | null {
  const p = pending;
  pending = null;
  return p;
}
