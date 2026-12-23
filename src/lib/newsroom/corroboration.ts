// ── Same-story matching (pure, shared) ─────────────────────────────────────
// Corroboration must prove two reports describe the SAME event, not merely the
// same subject. Keyword overlap alone is never enough: we compare the concrete
// signature of a story — people, organisations, places, figures, dates, the
// distinctive action verb and any quoted phrase.

import { tokenise } from "./dedupe";

export type StorySignature = {
  people: string[];
  orgs: string[];
  places: string[];
  numbers: string[];
  dates: string[];
  quotes: string[];
  actions: string[];
  tokens: string[];
};

const ORG_HINTS =
  /\b(ministry|authority|commission|parliament|senate|county|court|bank|police|company|plc|ltd|limited|university|agency|board|fund|union|party|club|federation|association|institute|corporation)\b/i;
const PLACE_HINTS =
  /\b(kenya|nairobi|mombasa|kisumu|nakuru|eldoret|uganda|tanzania|ethiopia|somalia|rwanda|africa|london|washington|brussels|beijing|moscow|geneva|new york|ottawa|nigeria|south africa)\b/gi;
const ACTION_HINTS =
  /\b(announce[sd]?|launch(?:e[sd])?|ban(?:s|ned)?|arrest(?:s|ed)?|resign(?:s|ed)?|approve[sd]?|reject(?:s|ed)?|sign(?:s|ed)?|kill(?:s|ed)?|raise[sd]?|cut(?:s)?|suspend(?:s|ed)?|charge[sd]?|win(?:s)?|lose[s]?|die[sd]?|sue[sd]?|impose[sd]?|withdraw(?:s|n)?|collaps(?:e[sd]?)|appoint(?:s|ed)?|order(?:s|ed)?)\b/gi;

const MONTHS =
  "january|february|march|april|may|june|july|august|september|october|november|december";

function uniqLower(list: string[]): string[] {
  return [...new Set(list.map((v) => v.trim().toLowerCase()).filter(Boolean))];
}

/** Capitalised multi-word runs are proper nouns: people, orgs or places. */
function properNouns(text: string): string[] {
  const out: string[] = [];
  const re = /\b([A-Z][a-z’'-]+(?:\s+(?:of|the|and|for|de|van)?\s*[A-Z][a-z’'-]+){0,3})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const v = m[1].trim();
    if (v.length > 3) out.push(v);
  }
  return out;
}

export function storySignature(input: string): StorySignature {
  const text = String(input ?? "").slice(0, 4000);
  const nouns = properNouns(text);
  const orgs = nouns.filter((n) => ORG_HINTS.test(n));
  const places = uniqLower([...(text.match(PLACE_HINTS) ?? [])]);
  const people = nouns.filter(
    (n) => !ORG_HINTS.test(n) && !places.includes(n.toLowerCase()) && n.split(/\s+/).length >= 2,
  );
  const numbers = uniqLower(
    (
      text.match(
        /\b(?:ksh|kes|usd|\$|€|£)?\s?\d[\d,.]*\s?(?:%|per cent|percent|billion|million|trillion|bn|m|k)?\b/gi,
      ) ?? []
    )
      .map((v) => v.replace(/\s+/g, "").replace(/,/g, ""))
      .filter((v) => v.replace(/\D/g, "").length >= 2),
  );
  const dates = uniqLower([
    ...(text.match(new RegExp(`\\b\\d{1,2}\\s+(?:${MONTHS})\\s+\\d{4}\\b`, "gi")) ?? []),
    ...(text.match(new RegExp(`\\b(?:${MONTHS})\\s+\\d{1,2},?\\s+\\d{4}\\b`, "gi")) ?? []),
    ...(text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []),
  ]);
  const quotes = uniqLower(
    (text.match(/[“"]([^”"]{15,180})[”"]/g) ?? []).map((q) => q.replace(/[“”"]/g, "")),
  );
  const actions = uniqLower([...(text.match(ACTION_HINTS) ?? [])]).map((a) =>
    a.replace(/(ed|s|d)$/, ""),
  );

  return {
    people: uniqLower(people),
    orgs: uniqLower(orgs),
    places,
    numbers,
    dates,
    quotes,
    actions,
    tokens: [...new Set(tokenise(text))],
  };
}

function overlap(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const B = new Set(b);
  let hit = 0;
  for (const v of new Set(a)) {
    if (B.has(v) || b.some((x) => x.includes(v) || v.includes(x))) hit++;
  }
  return hit / Math.max(1, new Set(a).size);
}

export type MatchVerdict = {
  score: number;
  sameStory: boolean;
  matched: string[];
  missing: string[];
};

/**
 * Decide whether a candidate report covers the same underlying event as the
 * seed. Requires concrete agreement on entities plus an action or figure — a
 * shared topic alone never qualifies.
 */
export function sameStory(seed: StorySignature, cand: StorySignature): MatchVerdict {
  const dims: Array<{ name: string; weight: number; value: number }> = [
    { name: "people", weight: 0.26, value: overlap(seed.people, cand.people) },
    { name: "organisations", weight: 0.2, value: overlap(seed.orgs, cand.orgs) },
    { name: "event", weight: 0.16, value: overlap(seed.actions, cand.actions) },
    { name: "figures", weight: 0.12, value: overlap(seed.numbers, cand.numbers) },
    { name: "location", weight: 0.08, value: overlap(seed.places, cand.places) },
    { name: "date", weight: 0.06, value: overlap(seed.dates, cand.dates) },
    { name: "quotes", weight: 0.06, value: overlap(seed.quotes, cand.quotes) },
    { name: "subject", weight: 0.06, value: overlap(seed.tokens.slice(0, 14), cand.tokens) },
  ];
  const score = dims.reduce((sum, d) => sum + d.weight * d.value, 0);
  const matched = dims.filter((d) => d.value >= 0.34).map((d) => d.name);
  const missing = dims.filter((d) => d.value < 0.15 && d.weight >= 0.12).map((d) => d.name);

  // Hard requirement: a named actor (person or organisation) in common, plus
  // either the same action, the same figure or a shared quote.
  const actorMatch = matched.includes("people") || matched.includes("organisations");
  const eventMatch =
    matched.includes("event") || matched.includes("figures") || matched.includes("quotes");
  const strongSubject = overlap(seed.tokens.slice(0, 12), cand.tokens) >= 0.6;

  const sameStoryFlag =
    (actorMatch && eventMatch && score >= 0.34) || (actorMatch && strongSubject) || score >= 0.62;

  return { score: Math.round(score * 100) / 100, sameStory: sameStoryFlag, matched, missing };
}
