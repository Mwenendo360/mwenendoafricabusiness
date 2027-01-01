// ── Mwenendo source attribution ────────────────────────────────────────────
// One module every stage of the workflow uses, so a story is credited the same
// way in discovery, research, writing, verification, editing, publication and
// social repackaging.
//
// House rules encoded here:
//  1. Every story is classified: original, source-based, or based on another
//     newsroom's reporting.
//  2. Externally sourced material must name where it came from at the point the
//     information appears. A detached closing credit is never appended.
//  3. Exact source reports are linked on the source name. Homepages, listings,
//     aggregators and transport URLs are never used as citations.
//  4. "Mwenendo Exclusive" and other original-reporting labels are only allowed
//     on stories Mwenendo genuinely reported itself.
//
// Pure module: no AI, no I/O, safe on client and server.

export type AttributionClass = "original" | "source_based" | "aggregated";

export type SourceTier = "primary" | "tier1_media" | "media" | "social";

export type SourceCredit = {
  name: string;
  domain: string;
  url: string | null;
  tier: SourceTier;
  /** True when house rules allow a clickable link to this exact page. */
  linkable: boolean;
};

export type AttributionState = {
  classification: AttributionClass;
  credits: SourceCredit[];
  /** Label shown to readers on genuinely original work, else null. */
  label: string | null;
};

export const ORIGINAL_LABELS = [
  "Mwenendo Exclusive",
  "Mwenendo Reports",
  "Mwenendo Investigation",
] as const;

// ── Host classification ───────────────────────────────────────────────────

const PRIMARY_HINTS = [
  ".go.ke",
  ".gov",
  ".gov.uk",
  ".govt.nz",
  ".gob.",
  ".int",
  ".edu",
  ".ac.ke",
  ".ac.uk",
  "parliament.",
  "statehouse",
  "judiciary",
  "treasury.",
  "centralbank",
  "who.int",
  "worldbank.org",
  "imf.org",
  "un.org",
  "unicef.org",
  "africanunion.org",
  "au.int",
  "unesco.org",
  "unep.org",
  "afdb.org",
  "knbs.or.ke",
  "cbk.go.ke",
  "iebc.or.ke",
];

/**
 * Tier-1 international news organisations retained for source classification.
 */
const TIER1_MEDIA: Record<string, string> = {
  "reuters.com": "Reuters",
  "apnews.com": "The Associated Press",
  "afp.com": "AFP",
  "bloomberg.com": "Bloomberg",
  "ft.com": "Financial Times",
  "wsj.com": "The Wall Street Journal",
  "nytimes.com": "The New York Times",
  "washingtonpost.com": "The Washington Post",
  "economist.com": "The Economist",
  "bbc.com": "the BBC",
  "bbc.co.uk": "the BBC",
  "cnbc.com": "CNBC",
  "cnn.com": "CNN",
  "theguardian.com": "The Guardian",
  "aljazeera.com": "Al Jazeera",
  "forbes.com": "Forbes",
  "africa.businessinsider.com": "Business Insider Africa",
  "businessinsider.com": "Business Insider",
  "semafor.com": "Semafor",
  "politico.com": "Politico",
  "scmp.com": "South China Morning Post",
};

const SOCIAL_HOSTS = [
  "x.com",
  "twitter.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "threads.net",
  "linkedin.com",
  "youtube.com",
  "reddit.com",
];

/** Aggregators and transport hosts: never a credit, never a link. */
const TRANSPORT_HOSTS = [
  "news.google.com",
  "google.com",
  "news.yahoo.com",
  "yahoo.com",
  "flipboard.com",
  "msn.com",
  "t.co",
  "bit.ly",
  "lnkd.in",
];

export function attributionHost(value: string): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  try {
    return new URL(raw.startsWith("http") ? raw : `https://${raw}`).hostname
      .replace(/^www\./, "")
      .toLowerCase();
  } catch {
    return raw.replace(/^www\./, "").toLowerCase();
  }
}

function hostMatches(host: string, list: string[]): boolean {
  return !!host && list.some((h) => host === h || host.endsWith(`.${h}`));
}

export function isTransportSource(value: string): boolean {
  return hostMatches(attributionHost(value), TRANSPORT_HOSTS);
}

export function isPrimarySource(value: string): boolean {
  const h = attributionHost(value);
  if (!h) return false;
  return PRIMARY_HINTS.some((hint) => h.includes(hint.replace(/^\./, "")) || h.endsWith(hint));
}

export function isSocialSource(value: string): boolean {
  return hostMatches(attributionHost(value), SOCIAL_HOSTS);
}

function tier1Key(host: string): string | null {
  if (!host) return null;
  for (const key of Object.keys(TIER1_MEDIA)) {
    if (host === key || host.endsWith(`.${key}`)) return key;
  }
  return null;
}

export function isTier1Media(value: string): boolean {
  return !!tier1Key(attributionHost(value));
}

/**
 * A publication link is allowed only when it points at a specific report, not
 * the front page, a section index or a tag listing.
 */
export function isSpecificReportUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const path = u.pathname.replace(/\/+$/, "");
  if (!path || path === "/") return false;
  const segments = path.split("/").filter(Boolean);
  if (segments.length < 2) {
    // Single-segment paths are only specific when they read like a story slug.
    return segments.length === 1 && segments[0].length >= 20 && segments[0].includes("-");
  }
  const last = segments[segments.length - 1];
  const sectionish =
    /^(news|business|markets|world|africa|topics?|tag|tags|category|categories|sport|latest|opinion)$/i;
  if (sectionish.test(last)) return false;
  return last.length >= 8 || /\d/.test(last);
}

/**
 * Local media outlets. House rule: they are named in the sentence when the
 * information came from them alone, and never hyperlinked.
 */
const LOCAL_MEDIA: Record<string, string> = {
  "nation.africa": "Nation",
  "businessdailyafrica.com": "Business Daily",
  "standardmedia.co.ke": "The Standard",
  "the-star.co.ke": "The Star",
  "citizen.digital": "Citizen Digital",
  "kbc.co.ke": "KBC",
  "capitalfm.co.ke": "Capital FM",
  "tuko.co.ke": "Tuko",
  "kenyans.co.ke": "Kenyans.co.ke",
  "theeastafrican.co.ke": "The EastAfrican",
  "peopledaily.digital": "People Daily",
  "pd.co.ke": "People Daily",
  "k24tv.co.ke": "K24",
  "ntvkenya.co.ke": "NTV",
  "ktnnews.com": "KTN News",
  "kenyanwallstreet.com": "Kenyan Wall Street",
  "pulselive.co.ke": "Pulse Live",
  "nairobiwire.com": "Nairobi Wire",
  "nairobileo.co.ke": "Nairobi Leo",
  "hapakenya.com": "HapaKenya",
  "mpasho.co.ke": "Mpasho",
  "kahawatungu.com": "Kahawa Tungu",
  "mwakilishi.com": "Mwakilishi",
  "businesstoday.co.ke": "Business Today",
  "bizna.co.ke": "Bizna Kenya",
  "sokodirectory.com": "Soko Directory",
  "khusoko.com": "Khusoko",
};

export function isLocalMedia(value: string): boolean {
  return hostMatches(attributionHost(value), Object.keys(LOCAL_MEDIA));
}

const MEDIA_NAMES = [
  ...Object.values(LOCAL_MEDIA),
  ...Object.values(TIER1_MEDIA),
  "Daily Nation",
  "Nation Media Group",
  "Sunday Nation",
  "Taifa Leo",
  "Citizen TV",
  "Royal Media Services",
  "Standard Group",
  "Radio Africa",
  "KTN",
  "TV47",
  "Mediamax",
  "Kenya Broadcasting Corporation",
  "Associated Press",
  "Agence France-Presse",
  "BBC",
  "TechCabal",
  "Business Insider Africa",
].map((n) => n.replace(/^the\s+/i, "").toLowerCase());

/** True when a name is a news organisation: such names are never turned into links. */
export function isMediaOutletName(name: string): boolean {
  const clean = String(name ?? "")
    .replace(/^the\s+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!clean) return false;
  return MEDIA_NAMES.some(
    (m) =>
      clean === m ||
      (m.includes(" ") && clean.includes(m)) ||
      new RegExp(
        `^${m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (media|group|africa|tv|digital|news|newspapers?|radio)\\b`,
      ).test(clean),
  );
}

/** Removes hyperlinks that point at a local media outlet, keeping the words. */
export function unlinkLocalMedia(body: string): { body: string; removed: number } {
  let removed = 0;
  const out = String(body ?? "").replace(
    /(!?)\[([^\]]+)\]\((https?:\/\/[^)\s]+)[^)]*\)/g,
    (match, bang: string, text: string, url: string) => {
      if (bang || !isLocalMedia(url)) return match;
      removed += 1;
      return text;
    },
  );
  return { body: out, removed };
}

/** House rule gate: may this exact URL carry a hyperlink in an article? */
export function mayHyperlink(url: string): boolean {
  if (!url || isTransportSource(url) || isLocalMedia(url)) return false;
  if (isPrimarySource(url)) return true;
  if (isSocialSource(url)) return false;
  return isSpecificReportUrl(url);
}

/** Readable publisher name for a domain. */
/**
 * House names for sources we cite often. A credit line must read the way a
 * Kenyan reader would say the name, not the way the domain is spelled.
 */
const KNOWN_NAMES: Record<string, string> = {
  "businessdailyafrica.com": "Business Daily",
  "nation.africa": "Nation",
  "standardmedia.co.ke": "The Standard",
  "the-star.co.ke": "The Star",
  "citizen.digital": "Citizen Digital",
  "kbc.co.ke": "KBC",
  "capitalfm.co.ke": "Capital FM",
  "tuko.co.ke": "Tuko",
  "kenyans.co.ke": "Kenyans.co.ke",
  "theeastafrican.co.ke": "The EastAfrican",
  "businessinsider.africa": "Business Insider Africa",
  "africa.businessinsider.com": "Business Insider Africa",
  "techcabal.com": "TechCabal",
  "techpoint.africa": "Techpoint Africa",
  "disruptafrica.com": "Disrupt Africa",
  "businessday.ng": "BusinessDay",
  "dailymaverick.co.za": "Daily Maverick",
  "news24.com": "News24",
  "theconversation.com": "The Conversation",
  "centralbank.go.ke": "the Central Bank of Kenya",
  "cbk.go.ke": "the Central Bank of Kenya",
  "knbs.or.ke": "the Kenya National Bureau of Statistics",
  "treasury.go.ke": "the National Treasury",
  "kra.go.ke": "the Kenya Revenue Authority",
  "cma.or.ke": "the Capital Markets Authority",
  "nse.co.ke": "the Nairobi Securities Exchange",
  "epra.go.ke": "EPRA",
  "safaricom.co.ke": "Safaricom",
  "imf.org": "the IMF",
  "worldbank.org": "the World Bank",
  "afdb.org": "the African Development Bank",
  "un.org": "the United Nations",
  "who.int": "the World Health Organization",
  "parliament.go.ke": "Parliament",
  "statehouse.go.ke": "State House",
};

export function outletName(value: string, fallbackName?: string | null): string {
  const host = attributionHost(value);
  const key = tier1Key(host);
  if (key) return TIER1_MEDIA[key];
  const known = Object.keys(KNOWN_NAMES).find((h) => host === h || host.endsWith(`.${h}`));
  if (known) return KNOWN_NAMES[known];
  const given = String(fallbackName ?? "").trim();
  if (given && !/^https?:/i.test(given)) return given;
  const base = host
    .replace(/\.(com|co|org|net|africa|ke|ng|za|news|info|io|digital)(\.[a-z]{2})?$/i, "")
    .split(".")[0];
  if (!base) return host;
  return base
    .split("-")
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export function tierOf(url: string): SourceTier {
  if (isPrimarySource(url)) return "primary";
  if (isTier1Media(url)) return "tier1_media";
  if (isSocialSource(url)) return "social";
  return "media";
}

// ── Building the credit list ──────────────────────────────────────────────

export type CreditInput = {
  url?: string | null;
  domain?: string | null;
  title?: string | null;
  name?: string | null;
};

/**
 * Turn the verified evidence set and the article's own citations into the list
 * of sources the reader must see credited.
 */
export function buildSourceCredits(
  evidence: CreditInput[] = [],
  citations: Array<{ url?: string | null }> = [],
): SourceCredit[] {
  const cited = new Set(
    (citations ?? []).map((c) => attributionHost(String(c?.url ?? ""))).filter(Boolean),
  );
  const byHost = new Map<string, SourceCredit>();

  for (const item of evidence ?? []) {
    const url = String(item?.url ?? "").trim();
    const host = attributionHost(url || String(item?.domain ?? ""));
    if (!host || isTransportSource(host)) continue;
    const tier = tierOf(url || host);
    const linkable = !!url && mayHyperlink(url);
    const credit: SourceCredit = {
      name: outletName(host, item?.name ?? null),
      domain: host,
      url: linkable ? url : null,
      tier,
      linkable,
    };
    const existing = byHost.get(host);
    // Prefer the entry that can actually be linked, and the one we cited.
    if (!existing || (!existing.linkable && credit.linkable)) byHost.set(host, credit);
  }

  const list = Array.from(byHost.values());
  const rank: Record<SourceTier, number> = { primary: 0, tier1_media: 1, media: 2, social: 3 };
  list.sort((a, b) => {
    const cite = Number(cited.has(b.domain)) - Number(cited.has(a.domain));
    if (cite) return cite;
    return rank[a.tier] - rank[b.tier];
  });
  return list.slice(0, 8);
}

/**
 * Classify how the story was sourced. Primary, direct and authenticated social
 * material is Mwenendo's own reporting; leaning on other newsrooms is not.
 */
export function classifyAttribution(credits: SourceCredit[]): AttributionClass {
  const media = credits.filter((c) => c.tier === "media" || c.tier === "tier1_media");
  const own = credits.filter((c) => c.tier === "primary" || c.tier === "social");
  if (!media.length) return "original";
  if (!own.length) return "aggregated";
  return media.length > own.length ? "aggregated" : "source_based";
}

/** The credits a reader must see named: other publications we relied on. */
export function materialMediaCredits(credits: SourceCredit[]): SourceCredit[] {
  return credits.filter((c) => c.tier === "media" || c.tier === "tier1_media");
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when the body already names this source in words or in a link. */
export function bodyCredits(body: string, credit: SourceCredit): boolean {
  const hay = String(body ?? "");
  // Prefer the clickable citation when an exact source page exists, but a
  // named in-article mention still counts as attribution: the rule is that
  // crediting happens inside the copy, not that a link must be present.
  if (credit.linkable && credit.url) {
    if (hay.includes(credit.url)) return true;
    try {
      const host = new URL(credit.url).hostname.replace(/^www\./, "");
      if (host && hay.includes(host)) return true;
    } catch {
      // Malformed source URL: fall through to the name check.
    }
  }
  const words = credit.name.replace(/^the\s+/i, "").trim();
  if (!words) return false;
  if (new RegExp(`\\b${escapeRe(words)}\\b`, "i").test(hay)) return true;
  // Single distinctive word of a multi-word masthead, e.g. "Reuters" in
  // "Reuters reported" or "Nation" for "Nation Africa".
  const first = words.split(/\s+/)[0];
  return first.length >= 5 && new RegExp(`\\b${escapeRe(first)}\\b`, "i").test(hay);
}

const SAFE_LOWERCASE_STARTERS = new Set([
  "the",
  "a",
  "an",
  "this",
  "that",
  "these",
  "those",
  "its",
  "their",
  "more",
  "fewer",
  "most",
  "some",
  "several",
  "many",
  "new",
  "higher",
  "lower",
  "rising",
  "falling",
  "commercial",
  "local",
  "regional",
  "foreign",
  "official",
  "bankers",
  "lenders",
  "banks",
  "traders",
  "analysts",
  "investors",
  "borrowers",
  "consumers",
  "households",
  "businesses",
  "companies",
  "firms",
  "shoppers",
  "drivers",
  "farmers",
  "workers",
  "officials",
  "policymakers",
  "regulators",
  "taxpayers",
  "prices",
  "costs",
  "rates",
  "sales",
  "borrowing",
  "spending",
  "inflation",
  "demand",
  "supply",
  "exports",
  "imports",
  "revenues",
  "profits",
  "losses",
]);

function alreadyAttributedSentence(sentence: string): boolean {
  return (
    /\]\(https?:\/\//i.test(sentence) ||
    /\b(?:according to|reported(?: by| that)?|noted|said|told|citing|cited|announced|confirmed|revealed|warned|estimated|projected|data from|figures from|(?:figures?|records?|filings?|papers?|data|reports?)\s+(?:from|show|shows|showed|indicate|indicated)|in a statement)\b/i.test(
      sentence,
    )
  );
}

function canLowercaseLeadWord(sentence: string): boolean {
  const first = /^([A-Za-z]+)\b/.exec(sentence.trim())?.[1];
  if (!first) return false;
  return SAFE_LOWERCASE_STARTERS.has(first.toLowerCase());
}

function splitSentencesSafe(paragraph: string): string[] {
  const out: string[] = [];
  let cursor = 0;
  const boundary = /[.!?]["')\]]?\s+(?=[\p{Lu}"'([])/gu;
  let m: RegExpExecArray | null;
  while ((m = boundary.exec(paragraph))) {
    const end = m.index + m[0].length;
    out.push(paragraph.slice(cursor, end));
    cursor = end;
  }
  if (cursor < paragraph.length) out.push(paragraph.slice(cursor));
  return out.filter(Boolean);
}

function formatJournalisticAttribution(
  sentence: string,
  credit: SourceCredit,
  name: string,
  variant: number,
): string {
  const trailingSpace = /\s+$/.exec(sentence)?.[0] ?? "";
  const core = sentence.trimEnd();
  const trimmed = core.replace(/[.!?]+\s*$/, "");
  const punctuation = core.slice(trimmed.length).trim() || ".";
  const isPrimary = credit.tier === "primary";
  const hasFigure = /\d/.test(trimmed);

  // When the sentence opens with an ordinary noun or determiner, lead cleanly
  // with the action verb so the source sits naturally inside the clause.
  if (canLowercaseLeadWord(trimmed) && !/^["'“‘]/.test(trimmed)) {
    const lowered = trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
    const leadFrames = isPrimary
      ? [
          hasFigure
            ? `Figures from ${name} show ${lowered}${punctuation}`
            : `Records published by ${name} show ${lowered}${punctuation}`,
          `In an update, ${name} noted that ${lowered}${punctuation}`,
          `${name} reported that ${lowered}${punctuation}`,
        ]
      : [
          `${name} reported that ${lowered}${punctuation}`,
          `Reporting by ${name} notes that ${lowered}${punctuation}`,
          `${name} noted that ${lowered}${punctuation}`,
        ];
    return leadFrames[variant % leadFrames.length]! + trailingSpace;
  }

  // Sentence starts with a proper noun or acronym: weave the credit cleanly at
  // the end without defaulting to repetitive ", according to".
  const tailFrames = isPrimary
    ? [
        `${trimmed}, ${name} figures show${punctuation}`,
        `${trimmed}, ${name} noted${punctuation}`,
        `${trimmed}, official records from ${name} show${punctuation}`,
      ]
    : [
        `${trimmed}, ${name} reported${punctuation}`,
        `${trimmed}, ${name} noted${punctuation}`,
        `${trimmed}, reporting from ${name} shows${punctuation}`,
      ];
  return tailFrames[variant % tailFrames.length]! + trailingSpace;
}

/**
 * Write missing credits into the body itself, inside the paragraph where the
 * sourced information sits, using varied journalistic phrasing rather than
 * tacked-on boilerplate. Never appends a Sources block.
 */
export function weaveAttribution(
  bodyMd: string,
  credits: SourceCredit[],
): { body: string; added: string[] } {
  let body = String(bodyMd ?? "");
  const added: string[] = [];
  const uncredited = materialMediaCredits(credits).filter((c) => !bodyCredits(body, c));
  if (!uncredited.length) return { body, added };

  const blocks = body.split(/\n{2,}/);
  // Prose paragraphs only: skip headings, lists, quotes, tables and images.
  // Keep punchy intros indexed at 0 so Paragraph 2+ stays eligible.
  const proseIndexes = blocks
    .map((b, i) => ({ b: b.trim(), i }))
    .filter(({ b }) => b.length >= 30 && !/^(#|[-*>|]|!\[|\d+\.)/.test(b))
    .map(({ i }) => i);
  const afterIntro = proseIndexes.slice(1);
  const substantiveTargets = afterIntro.filter((i) => blocks[i]!.trim().length >= 80);
  const targetPool = substantiveTargets.length ? substantiveTargets : afterIntro;
  if (!targetPool.length) return { body, added };

  // Spread credits across distinct paragraphs starting from the second
  // paragraph onward, never in the introduction.
  const used = new Set<number>();
  uncredited.forEach((credit, n) => {
    const candidates = targetPool.filter((i) => !used.has(i));
    if (!candidates.length) return;
    const preferred = targetPool[Math.min(n, targetPool.length - 1)]!;
    const target = candidates.includes(preferred) ? preferred : candidates[0]!;
    const name = credit.linkable && credit.url ? `[${credit.name}](${credit.url})` : credit.name;
    const paragraph = blocks[target]!.trim();
    if (!paragraph) return;

    const sentences = splitSentencesSafe(paragraph);
    if (!sentences.length) return;
    // Prefer an unattributed sentence inside the paragraph so we never double-cite.
    const idx = Math.max(
      0,
      sentences.findIndex((s) => !alreadyAttributedSentence(s)),
    );
    sentences[idx] = formatJournalisticAttribution(sentences[idx]!, credit, name, n);
    blocks[target] = sentences.join("").trim();
    used.add(target);
    added.push(credit.name);
  });

  body = blocks.join("\n\n");
  return { body, added };
}

/**
 * Check that externally sourced copy carries contextual attribution. Missing
 * attribution is left for the publishing gate to block, never patched with a
 * detached credit at the bottom of the article.
 */
export function enforceAttribution(
  bodyMd: string,
  credits: SourceCredit[],
): { body: string; added: string[]; missing: string[] } {
  const body = String(bodyMd ?? "");
  const media = materialMediaCredits(credits);
  const uncredited = media.filter((c) => !bodyCredits(body, c));
  if (!uncredited.length) return { body, added: [], missing: [] };
  return { body, added: [], missing: uncredited.map((c) => c.name) };
}

// ── Original-reporting labels ─────────────────────────────────────────────

const LABEL_PATTERN =
  /^\s*(?:mwenendo\s+)?(exclusive|investigation|mwenendo\s+reports|special\s+report)\s*[:\-–]\s*/i;

/** Strip an original-reporting claim from a headline that has not earned it. */
export function enforceOriginalLabel(
  headline: string,
  classification: AttributionClass,
): { headline: string; stripped: boolean } {
  const text = String(headline ?? "");
  if (classification === "original") return { headline: text, stripped: false };
  const next = text.replace(LABEL_PATTERN, "").trim();
  return { headline: next || text, stripped: next !== text.trim() };
}

/**
 * The reader-facing label for a story. Only genuinely original work is
 * labelled, and "Exclusive" is never applied automatically: publishing first is
 * not the same as reporting it first.
 */
export function labelFor(classification: AttributionClass): string | null {
  return classification === "original" ? "Mwenendo Reports" : null;
}

/** Short credit for social captions and repackaged content. */
export function socialCredit(credits: SourceCredit[], classification: AttributionClass): string {
  if (classification === "original") return "";
  const media = materialMediaCredits(credits)
    .slice(0, 2)
    .map((c) => c.name);
  if (!media.length) return "";
  return `Source: ${media.join(" and ")}`;
}

/** Full attribution state for a story, ready to store on the article. */
export function attributionFor(
  evidence: CreditInput[] = [],
  citations: Array<{ url?: string | null }> = [],
): AttributionState {
  const credits = buildSourceCredits(evidence, citations);
  const classification = classifyAttribution(credits);
  return { classification, credits, label: labelFor(classification) };
}

export type SourceLinkAudit = {
  externalLinks: string[];
  primaryLinks: string[];
  secondaryLinks: string[];
  aggregatorLinks: string[];
  nonSpecificLinks: string[];
  hasPrimary: boolean;
  secondaryOnly: boolean;
};

const OFFICIAL_DOC_PATH_RE =
  /\/(?:press-?releases?|media-?releases?|official-?statements?|statements?|speeches?|publications?|reports?|investor-?relations|investors|filings?|circulars?|notices?|gazette|communications?|announcements?|briefings?)(?:\/|$)|\.pdf(?:[?#]|$)/i;

const OWN_SITE_RE = /^https?:\/\/(?:www\.)?(?:mwenendoafrica\.business|mwenendo\.(?:news|today))(?=[/?#]|$)/i;

function isLikelyPrimaryUrl(url: string): boolean {
  if (!url || isTransportSource(url) || isLocalMedia(url) || isTier1Media(url) || isSocialSource(url)) {
    return false;
  }
  if (isPrimarySource(url)) return true;
  try {
    const u = new URL(url);
    return OFFICIAL_DOC_PATH_RE.test(u.pathname);
  } catch {
    return false;
  }
}

/**
 * Audit external markdown/HTTP links inside an article body against Mwenendo's
 * primary-source-first research and attribution policy.
 */
export function assessSourceLinks(body: string): SourceLinkAudit {
  const text = String(body ?? "");
  const seen = new Set<string>();
  const externalLinks: string[] = [];
  const primaryLinks: string[] = [];
  const secondaryLinks: string[] = [];
  const aggregatorLinks: string[] = [];
  const nonSpecificLinks: string[] = [];

  for (const m of text.matchAll(/(?<!\!)\[[^\]]+\]\((https?:\/\/[^)\s]+)[^)]*\)/gi)) {
    const url = (m[1] ?? "").trim();
    if (!url || OWN_SITE_RE.test(url) || seen.has(url)) continue;
    seen.add(url);
    externalLinks.push(url);

    if (isTransportSource(url)) {
      aggregatorLinks.push(url);
      continue;
    }
    if (isLikelyPrimaryUrl(url)) {
      primaryLinks.push(url);
    } else if (!isSocialSource(url)) {
      secondaryLinks.push(url);
    }
    if (!isSpecificReportUrl(url)) {
      nonSpecificLinks.push(url);
    }
  }

  return {
    externalLinks,
    primaryLinks,
    secondaryLinks,
    aggregatorLinks,
    nonSpecificLinks,
    hasPrimary: primaryLinks.length > 0,
    secondaryOnly: secondaryLinks.length > 0 && primaryLinks.length === 0,
  };
}

