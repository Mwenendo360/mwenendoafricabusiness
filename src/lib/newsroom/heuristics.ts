import { normalizeCategory } from "@/lib/news-categories";
import { BEATS } from "./editorial-brain";

// Deterministic, zero-cost newsroom logic.
//
// Everything here replaces work the engine used to buy from the AI gateway:
// junk filtering, topic filing and internal-link anchoring. The AI is only
// called when these rules are genuinely unsure, which keeps quality intact
// while removing the bulk of routine spend.

const JUNK_PATTERNS: RegExp[] = [
  /\bhoroscope|zodiac|astrolog/i,
  /\b(quiz|listicle)\b/i,
  /^\s*\d{1,2}\s+(best|worst|things|ways|reasons|tips|photos|pictures)\b/i,
  /\b(top|best)\s+\d{1,2}\s+(things|ways|reasons|tips|gifts|deals|casinos|betting)/i,
  /\b(betting|bet365|odds|jackpot|casino|aviator)\b/i,
  /\b(coupon|promo code|discount code|deal of the day|black friday deal)\b/i,
  /\bsponsored( content| post)?\b/i,
  /\b(porn|xxx|escort|nudes)\b/i,
  /\bwin (a|an|big)\b.*\b(prize|giveaway)\b/i,
  /\b(sign up now|click here|subscribe now)\b/i,
  /\b(live scores?|fixtures? and results|match preview odds)\b/i,
  /\bhoroscope|numerolog|tarot\b/i,
  // Statistical reference tables are data look-ups, not developments. The World
  // Bank / WITS trade tables kept arriving on the desk as writing assignments.
  /\b(imports?|exports?)\s+(by country|from|to)\b.*\b(world bank|wits)\b/i,
  /\bworld bank group\s*$/i,
  /\b(imports?|exports?)\s+by country\b/i,
  /\bhs\s?\d{4,6}\b.*\b(imports?|exports?)\b/i,
  /\|\s*\d{4}\s*-\s*world bank/i,
];

/** True when a candidate is obvious junk that never deserves an AI call. */
export function isObviousJunk(title: string, snippet = ""): boolean {
  const t = `${title}`.trim();
  if (!t || t.length < 12) return true;
  const blob = `${t} ${snippet}`.slice(0, 400);
  return JUNK_PATTERNS.some((re) => re.test(blob));
}

// ── Source substance ───────────────────────────────────────────────────────
//
// Aggregators (Google News, Yahoo, MSN, NewsNow, Feedly...) are discovery
// channels. An aggregator headline is acceptable when backed by a credible
// news source (direct publisher link, credible publisher domain, or named
// non-aggregator outlet). Unattributed aggregator-only or source-less
// headlines still fail.

const AGGREGATOR_HOSTS = [
  "news.google.com",
  "google.com",
  "news.yahoo.com",
  "yahoo.com",
  "flipboard.com",
  "msn.com",
  "newsnow.co.uk",
  "newsnow.com",
  "feedly.com",
  "smartnews.com",
  "ground.news",
  "newsbreak.com",
  "inoreader.com",
  "buzzsumo.com",
  "allafrica.com",
  "newsnow.co.ke",
  "opera.com",
  "squid-app.co",
  "t.co",
  "bit.ly",
  "lnkd.in",
  "ow.ly",
];

const AGGREGATOR_NAMES = new Set([
  "google news",
  "google",
  "yahoo news",
  "yahoo",
  "flipboard",
  "msn",
  "msn news",
  "newsnow",
  "feedly",
  "smartnews",
  "ground news",
  "ground.news",
  "newsbreak",
  "inoreader",
  "buzzsumo",
  "allafrica",
  "opera news",
  "opera",
  "squid",
  "newsroom source",
  "unknown",
  "aggregator",
]);

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function isHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** True when the URL is an aggregator, shortener or wrapper rather than a publisher. */
export function isAggregatorHost(url: string | null | undefined): boolean {
  if (!url) return true;
  const h = hostOf(url);
  return !h || AGGREGATOR_HOSTS.some((a) => h === a || h.endsWith(`.${a}`));
}

/** True when a display name refers only to an aggregator or placeholder, not a publisher. */
export function isAggregatorName(name: string | null | undefined): boolean {
  const clean = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (!clean || clean.length < 2) return true;
  if (AGGREGATOR_NAMES.has(clean)) return true;
  const normalized = clean.replace(/^www\./, "");
  return AGGREGATOR_HOSTS.some((a) => normalized === a || normalized.endsWith(`.${a}`));
}

/** A publisher article page: non-aggregator host and a real article path. */
function isSubstantiveUrl(url: string | null | undefined): boolean {
  if (!url || isAggregatorHost(url)) return false;
  try {
    return new URL(url).pathname.replace(/\/+$/, "").length > 1;
  } catch {
    return false;
  }
}

function normalizeDomain(domain: string | null | undefined): string {
  return String(domain ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function isCredibleDomain(domain: string | null | undefined, allowlist?: Set<string>): boolean {
  const clean = normalizeDomain(domain);
  if (!clean || !clean.includes(".")) return false;
  if (AGGREGATOR_HOSTS.some((a) => clean === a || clean.endsWith(`.${a}`))) return false;
  if (allowlist && allowlist.size > 0) {
    for (const d of allowlist) {
      if (clean === d || clean.endsWith(`.${d}`)) return true;
    }
    return false;
  }
  return true;
}

type SourceEntryLike = {
  url?: unknown;
  domain?: unknown;
  source?: unknown;
  publisher?: unknown;
  sourceUrl?: unknown;
  credible?: unknown;
};

function evidenceEntries(evidence: unknown): SourceEntryLike[] {
  const raw = Array.isArray(evidence)
    ? evidence
    : evidence &&
        typeof evidence === "object" &&
        Array.isArray((evidence as { items?: unknown }).items)
      ? (evidence as { items: unknown[] }).items
      : [];
  return raw.filter((e): e is SourceEntryLike => Boolean(e) && typeof e === "object");
}

function hasCredibleEntry(entry: SourceEntryLike, allowlist?: Set<string>): boolean {
  if (entry.credible === false) return false;
  const url = typeof entry.url === "string" ? entry.url : null;
  if (isSubstantiveUrl(url)) {
    if (!allowlist || allowlist.size === 0) return true;
    const h = hostOf(url!);
    if (isCredibleDomain(h, allowlist)) return true;
  }
  if (!isHttpUrl(url)) return false;

  // Aggregator URL: acceptable when backed by a credible publisher source.
  const sourceUrl = typeof entry.sourceUrl === "string" ? entry.sourceUrl : null;
  if (sourceUrl && !isAggregatorHost(sourceUrl) && isCredibleDomain(hostOf(sourceUrl), allowlist)) {
    return true;
  }
  const domain = typeof entry.domain === "string" ? entry.domain : null;
  if (isCredibleDomain(domain, allowlist)) return true;

  // When an explicit credible domain allowlist is provided, require a domain
  // match above. Otherwise accept named non-aggregator publishers.
  if (!allowlist || allowlist.size === 0) {
    const name =
      (typeof entry.publisher === "string" && entry.publisher) ||
      (typeof entry.source === "string" && entry.source) ||
      null;
    if (name && !isAggregatorName(name)) {
      return entry.credible === true || name.trim().length >= 3;
    }
  }
  return false;
}

/**
 * True when a lead carries a credible news source: either a direct substantive
 * publisher/primary URL, or an aggregator headline attributed to a credible
 * non-aggregator source. Source-less and unattributed aggregator headlines fail.
 */
export function hasSubstantiveSource(lead: {
  url?: string | null;
  source?: string | null;
  domain?: string | null;
  sourceUrl?: string | null;
  credible?: boolean | null;
  evidence?: unknown;
  signals?: unknown;
  credibleDomains?: Iterable<string>;
}): boolean {
  const allowlist = lead.credibleDomains
    ? new Set([...lead.credibleDomains].map(normalizeDomain).filter(Boolean))
    : undefined;
  if (
    hasCredibleEntry(
      {
        url: lead.url,
        source: lead.source,
        domain: lead.domain,
        sourceUrl: lead.sourceUrl,
        credible: lead.credible,
      },
      allowlist,
    )
  ) {
    return true;
  }
  return [...evidenceEntries(lead.evidence), ...evidenceEntries(lead.signals)].some((e) =>
    hasCredibleEntry(e, allowlist),
  );
}

// ── Topic filing ───────────────────────────────────────────────────────────
//
// Mwenendo files stories into business destinations only. The keyword lists
// come straight from the editorial brain so ideation, monitoring, filing and
// the homepage all speak the same taxonomy.

// Beat ids are editorial working names, not categories. Their keywords are
// merged onto the canonical pillar each beat belongs to, so filing can only
// ever produce one of the five Mwenendo categories.
const TOPIC_TERMS: Record<string, string[]> = (() => {
  const out: Record<string, string[]> = {};
  for (const b of BEATS) {
    const slug = normalizeCategory(b.id, "african-business");
    const terms = b.keywords.map((k) => k.trim()).filter(Boolean);
    out[slug] = Array.from(new Set([...(out[slug] ?? []), ...terms]));
  }
  return out;
})();

export type TopicGuess = { slug: string; confidence: number };

/**
 * Keyword-scored topic filing. Confidence is 0-1; anything below ~0.45 should
 * fall back to the AI classifier.
 */
export function guessTopic(text: string, allowed?: string[]): TopicGuess {
  const blob = ` ${text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")} `;
  const allow = allowed && allowed.length ? new Set(allowed) : null;

  const scores: Array<{ slug: string; score: number }> = [];
  for (const [slug, terms] of Object.entries(TOPIC_TERMS)) {
    if (allow && !allow.has(slug)) continue;
    let score = 0;
    for (const term of terms) {
      const t = term.trim();
      if (!t) continue;
      const hits = blob.split(` ${t}`).length - 1;
      if (hits > 0) score += Math.min(3, hits);
    }
    if (score > 0) scores.push({ slug, score });
  }
  if (!scores.length) return { slug: "general", confidence: 0 };

  scores.sort((a, b) => b.score - a.score);
  const top = scores[0];
  const runnerUp = scores[1]?.score ?? 0;
  // Confident when the leader is clear and has real signal behind it.
  const margin = (top.score - runnerUp) / Math.max(1, top.score);
  const strength = Math.min(1, top.score / 6);
  return { slug: top.slug, confidence: Number((strength * 0.6 + margin * 0.4).toFixed(2)) };
}

// ── Internal link anchors ──────────────────────────────────────────────────

const ANCHOR_STOP = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "in",
  "on",
  "to",
  "for",
  "with",
  "at",
  "by",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "after",
  "over",
  "into",
  "new",
  "says",
  "said",
  "how",
  "why",
  "what",
  "amid",
  "its",
  "his",
  "her",
  "their",
  "this",
  "that",
  "news",
  "kenya",
]);

/**
 * Candidate anchors from a headline, longest first: descriptive phrases of up
 * to five words that describe the destination. Small joining words are allowed
 * inside a phrase ("Kenya's latest inflation figures") but never at its edges,
 * so the anchor always reads as a noun phrase.
 */
function significantPhrases(title: string): string[] {
  const words = title
    .replace(/[^A-Za-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  const weak = (w: string) => ANCHOR_STOP.has(w.toLowerCase()) || w.length < 3;
  for (let n = 5; n >= 2; n--) {
    for (let i = 0; i + n <= words.length; i++) {
      const parts = words.slice(i, i + n);
      if (weak(parts[0]) || weak(parts[parts.length - 1])) continue;
      // At least half of the phrase must carry meaning, never a run of glue.
      const strong = parts.filter((w) => !weak(w)).length;
      if (strong * 2 < parts.length) continue;
      out.push(parts.join(" "));
    }
  }
  for (const w of words) {
    if (w.length > 5 && !ANCHOR_STOP.has(w.toLowerCase())) out.push(w);
  }
  return Array.from(new Set(out));
}

/**
 * Choose internal-link anchors without an AI call: a phrase from a related
 * article's headline that also appears verbatim in this body.
 */
export function pickInternalAnchors(
  body: string,
  related: Array<{ slug: string; title: string }>,
  max = 3,
): Array<{ phrase: string; slug: string }> {
  const lower = body.toLowerCase();
  const picks: Array<{ phrase: string; slug: string }> = [];
  const usedSlugs = new Set<string>();
  const usedPhrases = new Set<string>();

  for (const r of related) {
    if (picks.length >= max) break;
    if (!r.slug || usedSlugs.has(r.slug)) continue;
    for (const phrase of significantPhrases(r.title)) {
      const key = phrase.toLowerCase();
      if (usedPhrases.has(key)) continue;
      const at = lower.indexOf(key);
      if (at < 0) continue;
      // Skip matches inside an existing markdown link or a heading line.
      const lineStart = body.lastIndexOf("\n", at) + 1;
      if (/^\s{0,3}#{1,6}\s/.test(body.slice(lineStart, at))) continue;
      if (/\]\([^)]*$/.test(body.slice(Math.max(0, at - 200), at))) continue;
      picks.push({ phrase: body.slice(at, at + phrase.length), slug: r.slug });
      usedSlugs.add(r.slug);
      usedPhrases.add(key);
      break;
    }
  }
  return picks;
}
