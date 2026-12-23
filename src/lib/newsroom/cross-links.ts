/**
 * In-story links to earlier Mwenendo coverage (browser-safe, no AI).
 *
 * A name in the story (a company, institution or person) becomes a link to
 * the newest other story filed under that name, so a reader always has a
 * relevant next step inside the text. Names come from the tags editors and
 * writers already put on stories; nothing is guessed.
 */
export type CrossLink = { phrase: string; slug: string; title: string };
export type CrossLinkStory = { slug: string; title: string; tags?: string[] | null };

/** Automatic links per story: enough to offer a way on, never a wall of blue. */
export const MAX_CROSS_LINKS = 3;

/** Too broad to say anything about where the link leads. */
const GENERIC = new Set([
  "kenya",
  "kenyan",
  "kenyans",
  "africa",
  "african",
  "africans",
  "east africa",
  "nairobi",
  "business",
  "economy",
  "markets",
  "news",
  "government",
  "companies",
  "investors",
  "mwenendo",
]);
/** A country says where, not what: a link from one leads nowhere in particular. */
const COUNTRIES = new Set(
  "algeria angola benin botswana burundi cameroon chad congo drc djibouti egypt eritrea eswatini ethiopia gabon gambia ghana guinea lesotho liberia libya madagascar malawi mali mauritania mauritius morocco mozambique namibia niger nigeria rwanda senegal seychelles somalia sudan tanzania togo tunisia uganda zambia zimbabwe china india france germany japan russia britain america europe asia".split(
    " ",
  ),
);
const CONNECTORS = new Set(["of", "the", "and", "for", "de", "du", "van", "al", "&"]);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isAcronym = (s: string) => /^[A-Z][A-Z0-9&]{2,7}$/.test(s);

/** A company, institution or person, not a topic word such as "Mining". */
export function nameLike(tag: string): boolean {
  const t = tag.trim();
  if (
    t.length < 3 ||
    t.length > 48 ||
    GENERIC.has(t.toLowerCase()) ||
    COUNTRIES.has(t.toLowerCase())
  )
    return false;
  if (isAcronym(t)) return true;
  const words = t.split(/\s+/);
  if (words.length === 1) return /^\p{Lu}[\p{L}\p{N}'’.-]{3,}$/u.test(t);
  return words.every((w) => CONNECTORS.has(w.toLowerCase()) || /^[\p{Lu}\p{N}]/u.test(w));
}

/**
 * Where the name stands in running text. A single word must sit mid-sentence
 * with its capital, so "Lending rose" at the start of a sentence is not
 * mistaken for a name.
 */
function nameMatcher(phrase: string): RegExp {
  const single = !/\s/.test(phrase) && !isAcronym(phrase);
  const before = single ? "(?<=[\\p{Ll},;:]\\s)" : "(?<![\\p{L}\\p{N}])";
  return new RegExp(`${before}${escape(phrase)}(?![\\p{L}\\p{N}])`, "u");
}

const PROTECTED = /(!?\[[^\]]*\]\([^)]*\)|\[\[[^\]]*\]\]|`[^`]*`|<[^>]+>|https?:\/\/\S+)/g;
const SKIP_LINE = /^\s*(#|>|\||!\[|\[\[|[-*_]{3,}\s*$)/;

/** Text positions a link may go: never headings, quotes, tables, pictures or existing links. */
function linkFirst(markdown: string, link: CrossLink): string | null {
  const re = nameMatcher(link.phrase);
  const lines = markdown.split("\n");
  let fenced = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || SKIP_LINE.test(line)) continue;
    const pieces = line.split(PROTECTED);
    for (let p = 0; p < pieces.length; p += 2) {
      const piece = pieces[p] ?? "";
      const m = re.exec(piece);
      if (!m) continue;
      const title = link.title.replace(/["\\\n]/g, "").trim();
      pieces[p] =
        `${piece.slice(0, m.index)}[${m[0]}](/news/${link.slug} "${title}")${piece.slice(m.index + m[0].length)}`;
      lines[i] = pieces.join("");
      return lines.join("\n");
    }
  }
  return null;
}

/** True when the name appears in the story's linkable text. */
function appears(markdown: string, phrase: string): boolean {
  return linkFirst(markdown, { phrase, slug: "x", title: "" }) !== null;
}

/**
 * Names in this story that another story is filed under, newest story first
 * and stories that carry the name in their headline ahead of the rest.
 */
export function crossLinkCandidates(body: string, pool: CrossLinkStory[], limit = 12): CrossLink[] {
  const seen = new Set<string>();
  const out: CrossLink[] = [];
  const inTitle = (story: CrossLinkStory, phrase: string) =>
    new RegExp(`(?<![\\p{L}\\p{N}])${escape(phrase)}(?![\\p{L}\\p{N}])`, "iu").test(story.title);
  for (const titled of [true, false]) {
    for (const story of pool) {
      if (!story.slug || !story.title) continue;
      for (const tag of story.tags ?? []) {
        const phrase = String(tag ?? "").trim();
        const key = phrase.toLowerCase();
        if (seen.has(key) || !nameLike(phrase) || inTitle(story, phrase) !== titled) continue;
        if (!appears(body, phrase)) continue;
        seen.add(key);
        out.push({ phrase, slug: story.slug, title: story.title });
      }
    }
  }
  // Longer names first, so "Dangote Refinery" is linked before "Dangote".
  return out.sort((a, b) => b.phrase.length - a.phrase.length).slice(0, limit);
}

/** Link each chosen name once, one link per destination, leaving editors' own links alone. */
export function applyCrossLinks(
  markdown: string,
  links: CrossLink[] | null | undefined,
  max = MAX_CROSS_LINKS,
): string {
  let out = markdown;
  let made = 0;
  const used = new Set<string>();
  for (const link of links ?? []) {
    if (made >= max) break;
    if (used.has(link.slug)) continue;
    // An editor already sends readers to that story from this text.
    if (
      new RegExp(
        `\\]\\((?:https?://(?:www\\.)?mwenendo\\.news)?/(?:news/)?${escape(link.slug)}[)\\s?#"]`,
      ).test(out)
    ) {
      used.add(link.slug);
      continue;
    }
    const next = linkFirst(out, link);
    if (!next) continue;
    out = next;
    used.add(link.slug);
    made += 1;
  }
  return out;
}
