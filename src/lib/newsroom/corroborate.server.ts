// ── Corroboration & Verification Engine ────────────────────────────────────
// Editors pick ONE source to discover a story. This engine then sweeps the
// wider ENABLED-source ecosystem for other reporting on the exact same event,
// promotes the primary/original source where one exists, compares the facts,
// records agreements, conflicts and unverified claims, and recommends who
// should actually be cited in the published article.
//
// Disabled sources never enter this process: everything passes through the
// source-access policy first.

import {
  googleNews,
  googleWebSearch,
  webSearch,
  scrapePage,
  domainOf,
  type FeedItem,
} from "./ai.server";
import { isGoogleNewsLink, resolveGoogleNewsUrls } from "./gnews-resolve.server";
import { tokenise } from "./dedupe";
import { sameStory, storySignature, type MatchVerdict } from "./corroboration";
import {
  accessDecision,
  isPrimaryOfficialHost,
  registryName,
  registryTier,
  sourcePolicy,
  decide,
} from "./source-policy.server";

export type CorroSource = {
  url: string;
  title: string;
  publisher: string;
  domain: string;
  excerpt: string;
  published_at: string | null;
  tier: number;
  primary_source: boolean;
  match: number;
  matched_on: string[];
  role: "selected" | "primary" | "corroborating";
};

export type VerificationSummary = {
  selected: { url: string; publisher: string; title: string } | null;
  primary: { url: string; publisher: string; why: string } | null;
  corroborating: Array<{ url: string; publisher: string; match: number; matched_on: string[] }>;
  agreement: string[];
  conflicts: Array<{ fact: string; positions: Array<{ publisher: string; value: string }> }>;
  unverified: string[];
  recommended_attribution: Array<{ publisher: string; url: string; why: string }>;
  classification:
    | "primary_source_reporting"
    | "mwenendo_original_reporting"
    | "corroborated_reporting"
    | "based_on_another_newsroom"
    | "aggregated_reporting";
  excluded_disabled: Array<{ domain: string; reason: string }>;
  independent_publishers: number;
  checked_at: string;
};

export type CorroborateInput = {
  title: string;
  url?: string | null;
  publisher?: string | null;
  excerpt?: string;
  region?: string | null;
  /** Evidence the pipeline already holds (cluster sources, intake notes). */
  known?: Array<{
    url: string;
    title?: string;
    publisher?: string;
    excerpt?: string;
    published_at?: string | null;
  }>;
  /** True when Mwenendo obtained the material itself (intake notes, own reporting). */
  selfObtained?: boolean;
  maxSources?: number;
};

const MAX_SOURCES = 10;

function searchPhrase(title: string): string {
  const words = tokenise(title);
  return (
    [...new Set(words)]
      .sort((a, b) => b.length - a.length)
      .slice(0, 6)
      .join(" ") || title.slice(0, 80)
  );
}

function regionCode(region?: string | null): string {
  const r = String(region ?? "").toLowerCase();
  if (!r || r === "global" || r === "world") return "WORLD";
  if (r.length === 2) return r.toUpperCase();
  if (r.includes("kenya")) return "KE";
  if (r.includes("africa")) return "AF";
  return "WORLD";
}

/** Numbers and dates, keyed by their unit, so like is compared with like. */
function factsOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const money =
    text.match(/\b(?:ksh|kes|usd|\$|€|£)\s?\d[\d,.]*\s?(?:billion|million|trillion|bn|m)?/gi) ?? [];
  for (const v of money)
    out.set(`amount:${v.replace(/[\d,. ]/g, "").toLowerCase() || "value"}`, v.trim());
  const pct = text.match(/\b\d[\d.]*\s?(?:%|per cent|percent)/gi) ?? [];
  if (pct[0]) out.set("percentage", pct[0].trim());
  const people =
    text.match(/\b\d[\d,]*\s+(?:people|deaths|killed|injured|jobs|students|patients|voters)\b/gi) ??
    [];
  for (const v of people) out.set(`count:${v.replace(/[\d,\s]/g, "").toLowerCase()}`, v.trim());
  return out;
}

function normaliseValue(v: string): string {
  return v.toLowerCase().replace(/[\s,]/g, "");
}

export async function corroborateStory(input: CorroborateInput): Promise<{
  sources: CorroSource[];
  summary: VerificationSummary;
}> {
  const title = String(input.title ?? "").trim();
  const seedText = [title, input.excerpt ?? ""].filter(Boolean).join(". ");
  const seedSig = storySignature(seedText);
  const policy = await sourcePolicy();
  const excluded: Array<{ domain: string; reason: string }> = [];
  const region = regionCode(input.region);
  const phrase = searchPhrase(title);

  // 1. Sweep the enabled ecosystem for other reporting on the same story,
  //    including deliberate passes for the original/official statement,
  //    press release, report or institutional document.
  const [gnMain, gnQuoted, gnOfficial, web, webPrimary, gWeb] = await Promise.all([
    googleNews({ query: phrase, region, withinHours: 96 }).catch(() => []),
    googleNews({ query: `"${title.slice(0, 90)}"`, region, withinHours: 240 }).catch(() => []),
    googleNews({
      query: `${phrase} statement OR official OR ministry OR government OR parliament OR "press release"`,
      region,
      withinHours: 336,
    }).catch(() => []),
    webSearch(`${phrase} official statement`, 10).catch(() => []),
    webSearch(`${phrase} ("press release" OR announcement OR report OR filing OR speech)`, 8).catch(
      () => [],
    ),
    googleWebSearch(`${phrase} official statement OR "press release" OR announcement`, 8).catch(
      () => ({ results: [], summary: "" }),
    ),
  ]);

  type Raw = {
    url: string;
    title: string;
    publisher: string;
    excerpt: string;
    published_at: string | null;
  };
  const raw: Raw[] = [
    ...(input.known ?? []).map((k) => ({
      url: k.url,
      title: k.title ?? title,
      publisher: k.publisher ?? domainOf(k.url),
      excerpt: k.excerpt ?? "",
      published_at: k.published_at ?? null,
    })),
    ...([...gnMain, ...gnQuoted, ...gnOfficial] as FeedItem[]).map((i) => ({
      url: i.url,
      title: i.title,
      publisher: i.source || domainOf(i.url),
      excerpt: i.snippet ?? "",
      published_at: i.publishedAt ?? null,
    })),
    ...[...gWeb.results, ...web, ...webPrimary].map((w) => ({
      url: w.url,
      title: w.title,
      publisher: w.domain,
      excerpt: w.snippet ?? "",
      published_at: w.publishedAt ?? null,
    })),
  ];

  // Unwrap Google News wrapper URLs before source policy drops them as transport links.
  const gnewsToResolve = raw
    .map((r) => r.url)
    .filter((u) => Boolean(u) && isGoogleNewsLink(u))
    .slice(0, 10);
  if (gnewsToResolve.length) {
    const resolvedMap = await resolveGoogleNewsUrls(gnewsToResolve, {
      concurrency: 5,
      timeoutMs: 3_500,
      deadline: Date.now() + 4_000,
    }).catch(() => new Map<string, string | null>());
    for (const r of raw) {
      const next = resolvedMap.get(r.url);
      if (next) r.url = next;
    }
  }

  const selectedDomain = input.url ? domainOf(input.url) : "";
  const seen = new Set<string>([selectedDomain].filter(Boolean));
  const candidates: CorroSource[] = [];

  for (const r of raw) {
    if (!r.url || !r.title) continue;
    const access = decide(policy, r.url);
    if (!access.allowed) {
      // 8. Source contamination guard — disabled and unapproved sources never
      // reach the writer, the fact-checker or the attribution list.
      if (!excluded.some((e) => e.domain === access.domain)) {
        excluded.push({ domain: access.domain, reason: access.reason });
      }
      continue;
    }
    if (access.reason === "transport") continue;
    if (seen.has(access.domain)) continue;

    const verdict: MatchVerdict = sameStory(
      seedSig,
      storySignature([r.title, r.excerpt].join(". ")),
    );
    if (!verdict.sameStory) continue;

    seen.add(access.domain);
    candidates.push({
      url: r.url,
      title: r.title.slice(0, 280),
      publisher: (await registryName(r.url)) ?? r.publisher ?? access.domain,
      domain: access.domain,
      excerpt: r.excerpt.slice(0, 600),
      published_at: r.published_at,
      tier: access.primary ? 1 : ((await registryTier(r.url)) ?? 3),
      primary_source: access.primary,
      match: verdict.score,
      matched_on: verdict.matched,
      role: access.primary ? "primary" : "corroborating",
    });
    if (candidates.length >= (input.maxSources ?? MAX_SOURCES)) break;
  }

  // 4. Primary sources first, then registry tier, then match strength.
  candidates.sort((a, b) => {
    if (a.primary_source !== b.primary_source) return a.primary_source ? -1 : 1;
    if (a.tier !== b.tier) return a.tier - b.tier;
    return b.match - a.match;
  });

  // Read the primary source properly: an official statement is worth more than
  // a dozen reports repeating it.
  const primary = candidates.find((c) => c.primary_source) ?? null;
  if (primary && primary.excerpt.length < 400) {
    const text = await scrapePage(primary.url, 4000).catch(() => null);
    if (text) primary.excerpt = text.slice(0, 4000);
  }

  // 5. Compare the facts.
  const seedFacts = factsOf(seedText);
  const agreement: string[] = [];
  const conflicts: VerificationSummary["conflicts"] = [];
  const unverified: string[] = [];

  for (const [key, value] of seedFacts) {
    const positions: Array<{ publisher: string; value: string }> = [];
    for (const c of candidates) {
      const other = factsOf([c.title, c.excerpt].join(". ")).get(key);
      if (!other) continue;
      positions.push({ publisher: c.publisher, value: other });
    }
    const confirming = positions.filter((p) => normaliseValue(p.value) === normaliseValue(value));
    const differing = positions.filter((p) => normaliseValue(p.value) !== normaliseValue(value));
    if (differing.length) {
      conflicts.push({
        fact: `${key} — selected source reports ${value}`,
        positions: [
          { publisher: input.publisher ?? selectedDomain ?? "selected source", value },
          ...differing,
        ],
      });
    } else if (confirming.length) {
      agreement.push(
        `${key}: ${value} confirmed by ${confirming.map((p) => p.publisher).join(", ")}`,
      );
    } else {
      unverified.push(`${key}: ${value} — not independently confirmed`);
    }
  }

  // Named actors that no other enabled source mentions stay flagged.
  for (const person of seedSig.people.slice(0, 6)) {
    const backed = candidates.some((c) =>
      [c.title, c.excerpt].join(" ").toLowerCase().includes(person),
    );
    if (!backed) unverified.push(`Reference to "${person}" appears only in the selected source`);
  }

  const independentPublishers = new Set(candidates.map((c) => c.domain)).size;

  // 6/7. Attribution and classification.
  const recommended: VerificationSummary["recommended_attribution"] = [];
  if (primary) {
    recommended.push({
      publisher: primary.publisher,
      url: primary.url,
      why: "Primary/original source of the announcement — cite this first",
    });
  }
  if (input.url) {
    recommended.push({
      publisher: input.publisher ?? selectedDomain,
      url: input.url,
      why: primary
        ? `Secondary report — do NOT cite for facts already in ${primary.publisher}; cite only unique independent reporting or exclusive details`
        : "Selected source — trace to the original statement/document before citing; otherwise attribute clearly",
    });
  }
  for (const c of candidates.filter((c) => !c.primary_source).slice(0, 3)) {
    const unique = factsOf([c.title, c.excerpt].join(". "));
    const exclusive = [...unique.keys()].some((k) => !seedFacts.has(k));
    if (exclusive) {
      recommended.push({
        publisher: c.publisher,
        url: c.url,
        why: "Provides an additional detail Mwenendo could not verify elsewhere — attribute and link this fact only",
      });
    }
  }

  const classification: VerificationSummary["classification"] = primary
    ? input.selfObtained
      ? "primary_source_reporting"
      : "primary_source_reporting"
    : input.selfObtained
      ? "mwenendo_original_reporting"
      : independentPublishers >= 2
        ? "corroborated_reporting"
        : input.url
          ? "based_on_another_newsroom"
          : "aggregated_reporting";

  const summary: VerificationSummary = {
    selected: input.url
      ? { url: input.url, publisher: input.publisher ?? selectedDomain, title: title.slice(0, 220) }
      : null,
    primary: primary
      ? {
          url: primary.url,
          publisher: primary.publisher,
          why: isPrimaryOfficialHost(primary.domain)
            ? "Official/institutional source of the statement"
            : "Earliest and most authoritative enabled source",
        }
      : null,
    corroborating: candidates
      .filter((c) => !c.primary_source)
      .map((c) => ({
        url: c.url,
        publisher: c.publisher,
        match: c.match,
        matched_on: c.matched_on,
      })),
    agreement: agreement.slice(0, 20),
    conflicts: conflicts.slice(0, 10),
    unverified: [...new Set(unverified)].slice(0, 12),
    recommended_attribution: recommended,
    classification,
    excluded_disabled: excluded.slice(0, 12),
    independent_publishers: independentPublishers,
    checked_at: new Date().toISOString(),
  };

  const sources: CorroSource[] = [
    ...(input.url
      ? [
          {
            url: input.url,
            title: title.slice(0, 280),
            publisher: input.publisher ?? selectedDomain,
            domain: selectedDomain,
            excerpt: (input.excerpt ?? "").slice(0, 4000),
            published_at: null,
            tier: (await accessDecision(input.url)).primary ? 1 : 2,
            primary_source: (await accessDecision(input.url)).primary,
            match: 1,
            matched_on: ["selected"],
            role: "selected" as const,
          },
        ]
      : []),
    ...candidates,
  ];

  return { sources, summary };
}

/** Compact, writer-facing brief derived from the verification summary. */
export function verificationDirective(s: VerificationSummary): string {
  const lines: string[] = ["VERIFICATION BRIEF (internal, do not quote verbatim):"];
  if (s.primary) {
    lines.push(
      `- Primary source: ${s.primary.publisher} (${s.primary.url}). Link directly to this original source for the core statement, document or announcement rather than attributing it to a secondary outlet.`,
    );
  } else {
    lines.push(
      "- No primary source URL confirmed yet: check official websites, press releases, reports, speeches or verified social accounts before attributing to another media outlet. Cite secondary media only if the original cannot be found or their independent reporting is itself the story.",
    );
  }
  if (s.corroborating.length) {
    lines.push(
      `- Independently reported by: ${s.corroborating.map((c) => c.publisher).join(", ")}. Do not stack "according to X, Y and Z" when the primary source carries the fact.`,
    );
  }
  if (s.agreement.length) lines.push(`- Confirmed facts: ${s.agreement.slice(0, 6).join("; ")}`);
  if (s.conflicts.length) {
    lines.push(
      `- CONFLICTS, resolve or state the uncertainty explicitly: ${s.conflicts
        .map(
          (c) => `${c.fact} vs ${c.positions.map((p) => `${p.publisher} ${p.value}`).join(" / ")}`,
        )
        .join("; ")}`,
    );
  }
  if (s.unverified.length)
    lines.push(`- Unverified, attribute clearly or omit: ${s.unverified.slice(0, 6).join("; ")}`);
  if (s.recommended_attribution.length) {
    lines.push(
      `- Attribution plan: ${s.recommended_attribution.map((r) => `${r.publisher} (${r.why})`).join("; ")}`,
    );
  }
  lines.push(
    "- Claims vs facts: distinguish official claims/statements from independently verified facts. Never attribute a claim to an organisation unless its original material supports it. Do not reproduce press releases; add context, verification and independent value.",
  );
  lines.push(`- Story classification: ${s.classification.replace(/_/g, " ")}.`);
  return lines.join("\n");
}
