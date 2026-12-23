// Same-story matching that survives rewritten headlines. Browser-safe.
//
// Headline Jaccard alone misses repeats: "Kenya's Economy Grows 5.1% in Q2"
// and "Kenya's Growth Slows to 5.1%" share few words but report one release.
// A story repeats when it cites the same primary link, or when it carries the
// same distinctive figure about the same subject within a recent window.

import { sameCoveredStory, similarity, tokenise } from "./dedupe";

export type StoryRef = { title: string; url?: string | null; when?: string | null };

export function normaliseUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, "").toLowerCase();
    if (!path || path === "") return null; // a bare homepage proves nothing
    return `${u.hostname.replace(/^www\./, "").toLowerCase()}${path}`;
  } catch {
    return null;
  }
}

/** Distinctive figures: decimals and percentages, never bare years. */
export function storyFigures(title: string): Set<string> {
  const out = new Set<string>();
  const re = /(\d+(?:[.,]\d+)?)\s*(%|percent|per cent|bps|basis points)?/gi;
  for (const m of String(title).matchAll(re)) {
    const n = m[1].replace(",", ".");
    const unit = m[2] ? "%" : "";
    if (!unit && /^(19|20)\d{2}$/.test(n)) continue;
    if (!unit && !n.includes(".")) continue; // round counts are too common
    out.add(`${n}${unit}`);
  }
  return out;
}

/** Subject words: capitalised names and acronyms, excluding the first word. */
const ALIASES: Array<[RegExp, string]> = [
  [/central bank of kenya/gi, "CBK"],
  [/kenya national bureau of statistics/gi, "KNBS"],
  [/kenya revenue authority/gi, "KRA"],
  [/energy and petroleum regulatory authority/gi, "EPRA"],
  [/\bKenya\b/g, "Kenya"],
];

function subjects(raw: string): Set<string> {
  let title = String(raw);
  for (const [re, to] of ALIASES) title = title.replace(re, to);
  if (/\bCBK\b/.test(title)) title += " Kenya";
  const words = String(title)
    .replace(/[’']s\b/g, "")
    .split(/[^A-Za-z0-9-]+/)
    .filter(Boolean);
  const out = new Set<string>();
  words.forEach((w, i) => {
    if (i === 0 && !/^[A-Z]{2,}$/.test(w)) {
      if (/^[A-Z]/.test(w) && w.length > 3) out.add(w.toLowerCase());
      return;
    }
    if (/^[A-Z][a-zA-Z-]{2,}$/.test(w) || /^[A-Z]{2,}$/.test(w)) out.add(w.toLowerCase());
  });
  // Headline Case capitalises everything, so keep only names the tokeniser keeps too.
  const toks = new Set(tokenise(title.toLowerCase()));
  return new Set([...out].filter((w) => toks.has(w) || toks.has(w.replace(/s$/, ""))));
}

const GENERIC = new Set([
  "africa",
  "african",
  "economy",
  "market",
  "markets",
  "business",
  "billion",
  "million",
  "rate",
  "rates",
  "growth",
  "price",
  "prices",
  "bank",
]);

/** True when two items report the same story. `recent` enables the figure rule. */
export function sameStory(a: StoryRef, b: StoryRef, recent = true): boolean {
  const ua = normaliseUrl(a.url);
  if (ua && ua === normaliseUrl(b.url)) return true;
  if (similarity(a.title, b.title) >= 0.55) return true;
  if (sameCoveredStory(a.title, b.title)) return true;
  if (!recent) return false;
  const fa = storyFigures(a.title);
  if (!fa.size) return false;
  const fb = storyFigures(b.title);
  if (![...fa].some((f) => fb.has(f))) return false;
  const sb = subjects(b.title);
  const sharedSubjects = [...subjects(a.title)].filter((w) => sb.has(w) && !GENERIC.has(w));
  return sharedSubjects.length >= 1;
}
