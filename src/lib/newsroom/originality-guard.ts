/**
 * Originality guard (browser-safe, deterministic, zero AI cost).
 * Compares an article against source texts using word shingles. Text inside
 * quotation marks is excluded: attributed direct quotes may be verbatim.
 */

export const ORIGINALITY_SHINGLE = 7;
/** Max share of the article's 7-word shingles that may appear in any one source. */
export const ORIGINALITY_MAX_OVERLAP = 0.12;
/** Longest allowed run of copied words outside quotation marks. */
export const ORIGINALITY_MAX_RUN = 20;

export type OriginalitySource = { label: string; text: string };
export type OriginalityReport = {
  uniqueness: number; // 0-100
  worst: { label: string; overlap: number; longestRun: number; sample: string } | null;
  violations: string[];
};

const QUOTED = /"[^"\n]{0,600}"|“[^”\n]{0,600}”/g;

export function stripQuotes(text: string): string {
  return text.replace(QUOTED, " ");
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[’']/g, "")
    .split(/[^\p{L}\p{N}.]+/u)
    .map((w) => w.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);
}

function shingles(words: string[], n = ORIGINALITY_SHINGLE): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + n <= words.length; i++) out.add(words.slice(i, i + n).join(" "));
  return out;
}

function longestRun(article: string[], source: Set<string>, n = ORIGINALITY_SHINGLE) {
  let best = 0;
  let bestStart = 0;
  let run = 0;
  let start = 0;
  for (let i = 0; i + n <= article.length; i++) {
    if (source.has(article.slice(i, i + n).join(" "))) {
      if (run === 0) start = i;
      run++;
      if (run > best) {
        best = run;
        bestStart = start;
      }
    } else run = 0;
  }
  const words = best ? best + n - 1 : 0;
  return { words, sample: article.slice(bestStart, bestStart + Math.min(words, 25)).join(" ") };
}

export function checkOriginality(
  articleText: string,
  sources: OriginalitySource[],
): OriginalityReport {
  const words = tokenize(stripQuotes(articleText));
  const mine = shingles(words);
  let worst: OriginalityReport["worst"] = null;
  const violations: string[] = [];
  if (!mine.size) return { uniqueness: 100, worst, violations };
  for (const s of sources) {
    const theirs = shingles(tokenize(s.text));
    if (!theirs.size) continue;
    let hit = 0;
    for (const sh of mine) if (theirs.has(sh)) hit++;
    const overlap = hit / mine.size;
    const run = longestRun(words, theirs);
    if (!worst || overlap > worst.overlap)
      worst = { label: s.label, overlap, longestRun: run.words, sample: run.sample };
    if (overlap > ORIGINALITY_MAX_OVERLAP) {
      violations.push(
        `${Math.round(overlap * 100)}% of the article's wording matches ${s.label} (limit ${Math.round(ORIGINALITY_MAX_OVERLAP * 100)}%). Rewrite in Mwenendo's own words.`,
      );
    }
    if (run.words > ORIGINALITY_MAX_RUN) {
      violations.push(
        `A ${run.words}-word passage is copied from ${s.label} without quotation marks: "${run.sample}…". Rewrite it, or quote and attribute it.`,
      );
    }
  }
  const uniqueness = Math.max(0, Math.round((1 - (worst?.overlap ?? 0)) * 100));
  return { uniqueness, worst, violations: [...new Set(violations)] };
}

export const ORIGINALITY_RULES = `ANTI-PLAGIARISM (mandatory): every Mwenendo article, including rewrites and revisions, must be 100% original wording. Never copy or lightly paraphrase sentences from a source, press release or another outlet. Read the material, close it, then write the story in your own structure and words. Only direct quotes may be verbatim, and they must sit inside quotation marks with the speaker named in the sentence. Articles are compared against their source pages before filing: more than ${Math.round(ORIGINALITY_MAX_OVERLAP * 100)}% shared wording, or any unquoted run longer than ${ORIGINALITY_MAX_RUN} words, is refused.`;
