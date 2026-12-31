// ─────────────────────────────────────────────────────────────────────────────
// ENTITY & TITLE VERIFICATION
//
// "Kithure Kindiki, Interior Cabinet Secretary" is the class of error that must
// never reach publication. This module establishes the CURRENT role of every
// person named in a story before it is written, and audits the finished draft
// again before it is published.
//
// Cost discipline: the deterministic roster (officials.ts) answers first and
// costs nothing. Only names it does not know trigger a live lookup, and that
// lookup is cached by name.
// ─────────────────────────────────────────────────────────────────────────────

import { aiJsonOptional, googleWebSearch, webSearch } from "./ai.server";
import {
  auditTitles,
  findHolder,
  repairTitles,
  rosterBriefing,
  type TitleIssue,
} from "./officials";

export type EntityFact = {
  name: string;
  current_title: string;
  former_titles: string[];
  as_of: string | null;
  source_url: string | null;
  confidence: "verified" | "probable" | "unknown";
};

const TITLE_WORDS =
  "President|Deputy President|Prime Cabinet Secretary|Cabinet Secretary|Principal Secretary|Chief Justice|Governor|Senator|Speaker|Minister|Chairperson|Chairman|Chief Executive|CEO|Director General|Commissioner|Ambassador|Attorney General|Inspector General|Judge|Justice|MP|Member of Parliament|Secretary General|Spokesperson";

/** Capitalised person names that appear next to a title word. */
export function candidateEntities(text: string): string[] {
  const out = new Set<string>();
  const re = new RegExp(
    `(?:${TITLE_WORDS})[a-z ]*\\s+((?:[A-Z][\\p{L}'’-]+\\s+){1,3}[A-Z][\\p{L}'’-]+)`,
    "gu",
  );
  for (const m of text.matchAll(re)) out.add(m[1].trim());
  const re2 = new RegExp(
    `((?:[A-Z][\\p{L}'’-]+\\s+){1,2}[A-Z][\\p{L}'’-]+)\\s*,\\s*(?:the\\s+)?(?:${TITLE_WORDS})`,
    "gu",
  );
  for (const m of text.matchAll(re2)) out.add(m[1].trim());
  return [...out]
    .map((n) => n.replace(/\s+/g, " ").trim())
    .filter((n) => n.split(" ").length >= 2 && n.length <= 60)
    .slice(0, 8);
}

/**
 * Establish the current role of a person the roster does not know, using
 * official/primary sources where possible. Returns `unknown` rather than a
 * guess: an unverified title is omitted, never invented.
 */
async function lookupTitle(name: string): Promise<EntityFact> {
  const query = `"${name}" current position official title 2026`;
  const grounded = await googleWebSearch(query, 6).catch(() => ({ results: [], summary: "" }));
  const results = grounded.results.length
    ? grounded.results
    : await webSearch(query, 6).catch(() => []);
  if (!results.length) {
    return {
      name,
      current_title: "",
      former_titles: [],
      as_of: null,
      source_url: null,
      confidence: "unknown",
    };
  }
  const verdict = await aiJsonOptional<{
    current_title: string;
    former_titles: string[];
    as_of: string;
    source_url: string;
    confidence: string;
  }>({
    name: "emit_entity_title",
    complex: false,
    dedupeKey: `entity-title:${name.toLowerCase()}`,
    cacheTtlMinutes: 60 * 24,
    system: `You establish the CURRENT official role of a named person from supplied search results only.
- Prefer official/primary sources (government, court, regulator, company, institution) over news write-ups.
- current_title must be the role the person holds NOW. If the results only show an old role, or they conflict, return confidence "unknown" and an empty current_title.
- former_titles: earlier roles the results explicitly describe as past.
- Never guess, never infer from a name, never fill a gap.
- confidence: verified | probable | unknown.`,
    user: `PERSON: ${name}\n\nSEARCH RESULTS:\n${results
      .map(
        (r, i) => `[${i + 1}] ${r.domain} ${r.url}\n${r.title}\n${(r.snippet ?? "").slice(0, 400)}`,
      )
      .join("\n\n")}`,
    schema: {
      type: "object",
      properties: {
        current_title: { type: "string" },
        former_titles: { type: "array", items: { type: "string" } },
        as_of: { type: "string" },
        source_url: { type: "string" },
        confidence: { type: "string" },
      },
      required: ["current_title", "former_titles", "as_of", "source_url", "confidence"],
      additionalProperties: false,
    },
  });

  const conf = String(verdict?.confidence ?? "unknown").toLowerCase();
  return {
    name,
    current_title: verdict?.current_title?.trim() ?? "",
    former_titles: verdict?.former_titles ?? [],
    as_of: verdict?.as_of || null,
    source_url: verdict?.source_url || null,
    confidence:
      conf === "verified" || conf === "probable" ? (conf as EntityFact["confidence"]) : "unknown",
  };
}

/**
 * Pre-write briefing: the verified current title of everyone the source
 * material names, so the writer never inherits a stale role from an old story.
 */
export async function entityBriefing(sourceText: string): Promise<{
  brief: string;
  facts: EntityFact[];
}> {
  const roster = rosterBriefing(sourceText);
  const unknown = candidateEntities(sourceText).filter((n) => !findHolder(n));
  const facts: EntityFact[] = [];
  // Cap the live lookups: three per story keeps this affordable.
  for (const name of unknown.slice(0, 3)) {
    const fact = await lookupTitle(name).catch(() => null);
    if (fact && fact.confidence !== "unknown" && fact.current_title) facts.push(fact);
  }

  const lines: string[] = [];
  if (roster) lines.push(roster);
  if (facts.length) {
    lines.push(
      "VERIFIED TITLES FROM PRIMARY/OFFICIAL SOURCES:",
      ...facts.map(
        (f) =>
          `- ${f.name}: ${f.current_title}${f.as_of ? ` (as of ${f.as_of})` : ""}${
            f.source_url ? ` [${f.source_url}]` : ""
          }${f.former_titles.length ? `. Former roles: ${f.former_titles.slice(0, 3).join(", ")}` : ""}`,
      ),
    );
  }
  if (lines.length) {
    lines.push(
      "TITLE RULE: use the verified current title on first mention. A former role may only appear when the story concerns that period and it is explicitly labelled as a former role. If a title cannot be verified, name the person without a title rather than guessing.",
    );
  }
  return { brief: lines.join("\n"), facts };
}

/**
 * Post-write audit: correct outdated titles in the finished draft and report
 * anything that could not be fixed automatically.
 */
export function auditDraftTitles(body: string): {
  body: string;
  repaired: TitleIssue[];
  unresolved: TitleIssue[];
} {
  const { body: fixed, repaired } = repairTitles(body);
  const unresolved = auditTitles(fixed);
  return { body: fixed, repaired, unresolved };
}
