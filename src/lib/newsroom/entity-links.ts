// Names as internal links. Browser-safe, deterministic, no network, no AI.
//
// A person, company or organisation named in a draft may link to an earlier
// Mwenendo story that mentions the same name. The name itself is the anchor,
// and the link counts towards the two internal links every story carries.
// Media outlets are never linked: they are named in the sentence only.

import { isMediaOutletName } from "./attribution";

export type LinkDestination = {
  slug: string;
  title: string;
  tags?: string[] | null;
  excerpt?: string | null;
  published_at?: string | null;
};

/** Words that open a sentence or a title and are never part of a name. */
const LEAD_WORDS = new Set([
  "the",
  "a",
  "an",
  "in",
  "on",
  "at",
  "but",
  "and",
  "or",
  "this",
  "that",
  "these",
  "those",
  "he",
  "she",
  "it",
  "they",
  "we",
  "his",
  "her",
  "its",
  "their",
  "our",
  "according",
  "however",
  "meanwhile",
  "after",
  "before",
  "when",
  "while",
  "if",
  "as",
  "for",
  "with",
  "from",
  "by",
  "since",
  "under",
  "over",
  "last",
  "next",
  "both",
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "hon",
  "sir",
  "president",
  "deputy",
  "vice",
  "governor",
  "senator",
  "mp",
  "cs",
  "ps",
  "cabinet",
  "secretary",
  "principal",
  "prime",
  "minister",
  "chief",
  "executive",
  "ceo",
  "cfo",
  "chairman",
  "chairperson",
  "chair",
  "director",
  "managing",
  "general",
  "justice",
  "judge",
  "speaker",
  "former",
  "acting",
  "billionaire",
  "businessman",
  "businesswoman",
  "tycoon",
  "founder",
  "analyst",
  "economist",
]);

const COMPANY_SUFFIX = new Set([
  "plc",
  "ltd",
  "limited",
  "inc",
  "group",
  "holdings",
  "corporation",
  "corp",
  "company",
  "co",
  "sa",
  "ag",
  "llc",
]);

const JOINERS = new Set(["of", "for", "de", "du", "la", "al", "bin", "wa"]);

/** Single words that are capitalised in prose without naming a person or organisation. */
const NOT_A_NAME = new Set([
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "africa",
  "african",
  "kenya",
  "kenyan",
  "kenyans",
  "nairobi",
  "mombasa",
  "kisumu",
  "nakuru",
  "eldoret",
  "uganda",
  "ugandan",
  "tanzania",
  "tanzanian",
  "rwanda",
  "rwandan",
  "burundi",
  "ethiopia",
  "ethiopian",
  "somalia",
  "somali",
  "sudan",
  "sudanese",
  "nigeria",
  "nigerian",
  "ghana",
  "ghanaian",
  "egypt",
  "egyptian",
  "morocco",
  "moroccan",
  "algeria",
  "tunisia",
  "libya",
  "senegal",
  "gambia",
  "mali",
  "niger",
  "chad",
  "congo",
  "congolese",
  "angola",
  "zambia",
  "zimbabwe",
  "malawi",
  "mozambique",
  "namibia",
  "botswana",
  "lesotho",
  "eswatini",
  "madagascar",
  "mauritius",
  "seychelles",
  "cameroon",
  "gabon",
  "togo",
  "benin",
  "liberia",
  "guinea",
  "eritrea",
  "djibouti",
  "china",
  "chinese",
  "india",
  "indian",
  "america",
  "american",
  "europe",
  "european",
  "britain",
  "british",
  "france",
  "french",
  "germany",
  "german",
  "russia",
  "russian",
  "japan",
  "dubai",
  "london",
  "washington",
  "beijing",
  "lagos",
  "abuja",
  "kampala",
  "kigali",
  "addis",
  "cairo",
  "johannesburg",
  "accra",
  "dar",
  "east",
  "west",
  "north",
  "south",
  "central",
  "eastern",
  "western",
  "northern",
  "southern",
  "government",
  "state",
  "parliament",
  "senate",
  "cabinet",
  "county",
  "counties",
  "treasury",
  "court",
  "bill",
  "act",
  "budget",
  "ksh",
  "kes",
  "usd",
  "shilling",
  "shillings",
  "dollar",
  "gdp",
  "ceo",
  "covid",
  "summary",
  "source",
  "photo",
  "note",
  "editor",
]);

const PLACE_PHRASES = new Set([
  "south africa",
  "south sudan",
  "east africa",
  "west africa",
  "north africa",
  "southern africa",
  "central africa",
  "sub-saharan africa",
  "united states",
  "united kingdom",
  "united arab emirates",
  "ivory coast",
  "sierra leone",
  "burkina faso",
  "cape verde",
  "dar es salaam",
  "addis ababa",
  "cape town",
  "middle east",
  "horn of africa",
  "great lakes",
  "state house",
]);

type Token = {
  text: string;
  start: number;
  end: number;
  cap: boolean;
  first: boolean;
  stop: boolean;
};

/** Prose only: headings, pictures, tables and text already inside a link are blanked, positions kept. */
function proseOnly(body: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return body
    .replace(/^[ \t]{0,3}(#{1,6}\s|\||>|!\[|\[\[|<).*$/gm, blank)
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, blank)
    .replace(/https?:\/\/\S+/g, blank);
}

function tokens(text: string): Token[] {
  const out: Token[] = [];
  const re = /[A-Za-z0-9À-ɏ&][A-Za-z0-9À-ɏ&'’.-]*/g;
  let m: RegExpExecArray | null;
  let first = true;
  while ((m = re.exec(text))) {
    let word = m[0];
    // A full stop closing the sentence is not part of the word ("Ltd." stays whole only mid-run).
    const stop = /[.]$/.test(word) && !/^(?:[A-Z]\.)+$/.test(word);
    if (stop) word = word.replace(/[.]+$/, "");
    const possessive = word.replace(/['’]s$/, "");
    const end = m.index + possessive.length;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 2);
    const closes =
      stop ||
      /^[!?:;,)"”]/.test(after) ||
      /\n/.test(text.slice(m.index + m[0].length, re.lastIndex + 1));
    out.push({
      text: possessive,
      start: m.index,
      end,
      cap: /^[A-ZÀ-Þ]/.test(possessive) && /[A-Za-z]/.test(possessive),
      first,
      stop: closes || possessive !== word,
    });
    first =
      stop ||
      /^[!?]/.test(after) ||
      /^\s*\n/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 3));
  }
  return out;
}

export type NameSpan = { name: string; start: number; end: number };

function acceptable(parts: Token[], midSentence: Set<string>): boolean {
  const head = parts[0];
  const tail = parts[parts.length - 1];
  if (!head || !tail || !head.cap || !tail.cap) return false;
  const name = parts.map((p) => p.text).join(" ");
  const lower = name.toLowerCase();
  if (LEAD_WORDS.has(head.text.toLowerCase())) return false;
  if (PLACE_PHRASES.has(lower) || isMediaOutletName(name)) return false;
  if (parts.length === 1) {
    const acronym = /^[A-Z][A-Z&]{2,}$/.test(name);
    if (NOT_A_NAME.has(lower)) return false;
    if (!acronym && name.length < 4) return false;
    // A lone word opening a sentence is a name only if the draft also uses it mid-sentence.
    if (!acronym && head.first && !midSentence.has(name)) return false;
    return true;
  }
  // Every word of a longer name must carry meaning: no run of places or titles alone.
  return parts.some(
    (p) => p.cap && !NOT_A_NAME.has(p.text.toLowerCase()) && !LEAD_WORDS.has(p.text.toLowerCase()),
  );
}

/** Runs of capitalised words in the prose, split at titles and honorifics. */
function nameSegments(body: string): { segments: Token[][]; midSentence: Set<string> } {
  const text = proseOnly(body);
  const all = tokens(text);
  const midSentence = new Set(all.filter((t) => t.cap && !t.first).map((t) => t.text));
  const segments: Token[][] = [];
  let i = 0;
  while (i < all.length) {
    if (!all[i]!.cap) {
      i += 1;
      continue;
    }
    const run: Token[] = [all[i]!];
    let j = i + 1;
    while (j < all.length && !run[run.length - 1]!.stop) {
      const t = all[j]!;
      const gap = text.slice(run[run.length - 1]!.end, t.start);
      if (!/^['’s]*[ \t]+$/.test(gap) && gap !== " ") break;
      if (t.cap) {
        run.push(t);
        j += 1;
        continue;
      }
      const next = all[j + 1];
      if (
        JOINERS.has(t.text.toLowerCase()) &&
        !t.stop &&
        next?.cap &&
        /^[ \t]+$/.test(text.slice(t.end, next.start))
      ) {
        run.push(t, next);
        j += 2;
        continue;
      }
      break;
    }
    // Titles and honorifics split a run: "Safaricom Chief Executive Peter Ndegwa" holds two names.
    let current: Token[] = [];
    for (const t of run) {
      if (
        t.cap &&
        LEAD_WORDS.has(t.text.toLowerCase()) &&
        !(current.length === 0 && t.text.toLowerCase() === "the")
      ) {
        if (current.length) segments.push(current);
        current = [];
      } else current.push(t);
    }
    if (current.length) segments.push(current);
    i = j;
  }
  return { segments, midSentence };
}

const segmentName = (seg: Token[]) => seg.map((p) => p.text).join(" ");

/** Where the draft names a news organisation: no link may sit on or inside these words. */
export function mediaNameRanges(body: string): Array<{ start: number; end: number }> {
  return nameSegments(body)
    .segments.filter((seg) => isMediaOutletName(segmentName(seg)))
    .map((seg) => ({ start: seg[0]!.start, end: seg[seg.length - 1]!.end }));
}

/**
 * Names found in a draft's prose, the fullest reading of each first, in the
 * order they appear.
 */
export function namedSpans(body: string): NameSpan[] {
  const { segments, midSentence } = nameSegments(body);
  const spans: NameSpan[] = [];
  for (const whole of segments) {
    // A news organisation is never linked, in whole or in part.
    if (isMediaOutletName(segmentName(whole))) continue;
    // The full name first, then shorter readings: without a sentence-opening
    // word, and without a company suffix ("Safaricom PLC" also reads "Safaricom").
    const starts =
      whole.length > 1 && (whole[0]!.first || whole[0]!.text.toLowerCase() === "the")
        ? [whole, whole.slice(1)]
        : [whole];
    for (const seg of starts) {
      for (let len = Math.min(seg.length, 6); len >= 1; len--) {
        const parts = seg.slice(0, len);
        // Only a company suffix may be dropped: a first name alone is never a link.
        if (!seg.slice(len).every((t) => COMPANY_SUFFIX.has(t.text.toLowerCase()))) continue;
        if (!acceptable(parts, midSentence)) continue;
        const start = parts[0]!.start;
        const end = parts[parts.length - 1]!.end;
        spans.push({ name: body.slice(start, end), start, end });
      }
    }
  }
  return spans;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (haystack: string, name: string) =>
  new RegExp(`(^|[^A-Za-z0-9])${esc(name)}([^A-Za-z0-9]|$)`, "i").test(haystack);

/** The earlier story that best matches a name: headline first, then tags, then highlights; newest wins a tie. */
function destinationFor(
  name: string,
  pool: LinkDestination[],
  taken: Set<string>,
): LinkDestination | null {
  let best: { dest: LinkDestination; score: number; at: number } | null = null;
  for (const dest of pool) {
    if (!dest.slug || taken.has(dest.slug)) continue;
    const score = mentions(dest.title ?? "", name)
      ? 3
      : (dest.tags ?? []).some((t) => mentions(String(t), name))
        ? 2
        : mentions(dest.excerpt ?? "", name)
          ? 1
          : 0;
    if (!score) continue;
    const at = dest.published_at ? Date.parse(dest.published_at) || 0 : 0;
    if (!best || score > best.score || (score === best.score && at > best.at))
      best = { dest, score, at };
  }
  return best?.dest ?? null;
}

/**
 * Turns names in the draft into links to earlier stories that mention them.
 * Each earlier story is linked once, each name once, and never a media outlet.
 */
export function linkNames(
  body: string,
  pool: LinkDestination[],
  opts: { max?: number; skipSlugs?: Iterable<string> } = {},
): { body: string; links: Array<{ phrase: string; slug: string }> } {
  const max = Math.max(0, opts.max ?? 3);
  const taken = new Set<string>(opts.skipSlugs ?? []);
  const picked: Array<NameSpan & { slug: string }> = [];
  const usedNames = new Set<string>();
  if (!max || !pool.length) return { body, links: [] };

  for (const span of namedSpans(body)) {
    if (picked.length >= max) break;
    const key = span.name.toLowerCase();
    if (usedNames.has(key)) continue;
    if (picked.some((p) => span.start < p.end && p.start < span.end)) continue;
    const dest = destinationFor(span.name, pool, taken);
    if (!dest) continue;
    taken.add(dest.slug);
    usedNames.add(key);
    picked.push({ ...span, slug: dest.slug });
  }

  let out = body;
  for (const p of [...picked].sort((a, b) => b.start - a.start)) {
    out = `${out.slice(0, p.start)}[${p.name}](/news/${p.slug})${out.slice(p.end)}`;
  }
  picked.sort((a, b) => a.start - b.start);
  return { body: out, links: picked.map((p) => ({ phrase: p.name, slug: p.slug })) };
}
