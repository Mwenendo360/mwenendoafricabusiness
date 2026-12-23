// Fast-Track Multi-Source Stories
// ─────────────────────────────────────────────────────────────────────────────
// A story already carried by several genuinely independent, credible outlets is
// established fact-gathering-wise: the newsroom can skip the Research desk and
// go straight to Writing. Fact-checking and verification still run afterwards,
// always.
//
// Pure module: safe on client and server.

import { fingerprint, similarity } from "./dedupe";

export type SourceLike = {
  url: string;
  title: string;
  publisher?: string;
  domain: string;
  published_at?: string | null;
  snippet?: string;
  tier?: number;
  primary_source?: boolean;
};

/**
 * A story needs this many independent credible sources to be fast-tracked.
 * Two genuinely independent credible outlets are enough: breaking news must not
 * sit in the research desk while the facts are already corroborated.
 */
export const FAST_TRACK_MIN_SOURCES = 2;

/** Outlets that share an owner or a syndication feed are not independent. */
const OWNER_GROUPS: Record<string, string> = {
  "nation.africa": "nation-media",
  "businessdailyafrica.com": "nation-media",
  "businessdaily.co.ke": "nation-media",
  "theeastafrican.co.ke": "nation-media",
  "nationmedia.com": "nation-media",
  "standardmedia.co.ke": "standard-group",
  "ktnnews.com": "standard-group",
  "the-star.co.ke": "radio-africa",
  "citizen.digital": "royal-media",
  "bbc.com": "bbc",
  "bbc.co.uk": "bbc",
  "news.yahoo.com": "yahoo",
  "msn.com": "msn",
};

/** Wire services: many outlets republish one wire report; that is one source. */
const WIRES: Array<{ id: string; match: RegExp }> = [
  { id: "reuters", match: /\breuters\b/i },
  { id: "ap", match: /\b(associated press|ap news)\b/i },
  { id: "afp", match: /\bafp\b/i },
  { id: "bloomberg", match: /\bbloomberg\b/i },
  { id: "pa media", match: /\bpa media\b/i },
  { id: "xinhua", match: /\bxinhua\b/i },
  { id: "kna", match: /\b(kenya news agency|kna)\b/i },
];

function baseDomain(domain: string): string {
  const d = (domain || "").toLowerCase().replace(/^www\./, "");
  const parts = d.split(".");
  if (parts.length <= 2) return d;
  // handle co.ke / co.uk / go.ke style suffixes
  const twoLevel = /^(co|go|ac|or|com|net|gov|org)\.[a-z]{2}$/.test(parts.slice(-2).join("."));
  return parts.slice(twoLevel ? -3 : -2).join(".");
}

function ownerOf(domain: string): string {
  const base = baseDomain(domain);
  return OWNER_GROUPS[base] ?? base;
}

/** Which wire (if any) this report appears to be a copy of. */
function wireOf(s: SourceLike): string | null {
  const hay = `${s.publisher ?? ""} ${s.snippet ?? ""} ${s.title ?? ""}`;
  for (const w of WIRES) if (w.match.test(hay)) return w.id;
  const owner = ownerOf(s.domain);
  const direct = WIRES.find((w) => w.match.test(owner));
  return direct?.id ?? null;
}

export type IndependenceResult = {
  independent: SourceLike[];
  /** Sources dropped, with the reason, so the decision is auditable. */
  dropped: Array<{ url: string; domain: string; reason: string }>;
  count: number;
  fastTrack: boolean;
};

/**
 * Reduce a coverage cluster to genuinely INDEPENDENT credible reports.
 * Excluded: low-credibility outlets, duplicate publications, republished
 * syndicated copies, sibling titles under one owner, and multiple outlets
 * carrying the same original wire report.
 */
export function independentCredibleSources(
  sources: SourceLike[],
  opts?: { minTier?: number },
): IndependenceResult {
  const minTier = opts?.minTier ?? 2; // tier 1 = primary/official, 2 = reputable
  const dropped: IndependenceResult["dropped"] = [];
  const seenUrl = new Set<string>();
  const seenOwner = new Set<string>();
  const seenWire = new Set<string>();
  const keptPrints: string[] = [];
  const independent: SourceLike[] = [];

  for (const s of sources) {
    if (!s?.url || !s.domain) continue;
    const tier = s.tier ?? 3;
    if (tier > minTier) {
      dropped.push({ url: s.url, domain: s.domain, reason: "not a credible tier-1/2 outlet" });
      continue;
    }
    if (seenUrl.has(s.url)) {
      dropped.push({ url: s.url, domain: s.domain, reason: "duplicate URL" });
      continue;
    }
    const owner = ownerOf(s.domain);
    if (seenOwner.has(owner)) {
      dropped.push({ url: s.url, domain: s.domain, reason: `same publisher group (${owner})` });
      continue;
    }
    const wire = wireOf(s);
    if (wire && seenWire.has(wire)) {
      dropped.push({
        url: s.url,
        domain: s.domain,
        reason: `syndicated copy of the same ${wire} report`,
      });
      continue;
    }
    const print = fingerprint(s.title ?? "");
    const echo =
      keptPrints.some((p) => p === print) ||
      independent.some((k) => similarity(k.title ?? "", s.title ?? "") >= 0.85);
    if (echo) {
      dropped.push({
        url: s.url,
        domain: s.domain,
        reason: "republication of an already counted report",
      });
      continue;
    }

    seenUrl.add(s.url);
    seenOwner.add(owner);
    if (wire) seenWire.add(wire);
    keptPrints.push(print);
    independent.push(s);
  }

  return {
    independent,
    dropped,
    count: independent.length,
    fastTrack: independent.length >= FAST_TRACK_MIN_SOURCES,
  };
}
