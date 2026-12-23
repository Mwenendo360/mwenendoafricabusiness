// Autonomous Newsroom — intelligent infographics.
//
// Panel copy quality rules live in ./panel-text so the composer, the pipeline
// and the manual editor apply identical standards.
// Shared (client-safe) types, marker helpers and the integrity rules that keep
// every figure in a graphic traceable to the article's verified sources.

import {
  isGenericPanelCopy,
  isPunchyPanelLabel,
  isPunchyPanelTitle,
  tidyPanelFigure,
  tidyPanelLabel,
  tidyPanelText,
} from "./panel-text";

export const INFOGRAPHIC_KINDS = [
  "bar",
  "column",
  "line",
  "donut",
  "comparison",
  "timeline",
  "ranking",
  "stat_summary",
  "process",
  "map",
] as const;

export type InfographicKind = (typeof INFOGRAPHIC_KINDS)[number];

export type InfographicDatum = {
  label: string;
  /** Numeric magnitude used to size the bar/slice/point. */
  value: number;
  /** Exactly how the figure appears in the article, e.g. "KSh 1.2bn", "4.8%". */
  display: string;
  /** Optional short qualifier (date, region, caveat). */
  note?: string | null;
  /** Source for this exact figure. Falls back to the graphic source list. */
  source?: InfographicSource | null;
};

export type InfographicSource = { label: string; url: string };

export type Infographic = {
  id: string;
  kind: InfographicKind;
  title: string;
  subtitle?: string | null;
  items: InfographicDatum[];
  /** Where the graphic sits in the body — the marker is inserted after this text. */
  footnote?: string | null;
  sources: InfographicSource[];
};

/**
 * Keep verified figures compact enough for narrow preview panels without
 * changing their value. Only written magnitude suffixes are shortened.
 */
export function compactInfographicDisplay(display: string): string {
  return tidyPanelFigure(display)
    .replace(/\d+(?:\.\d{3,})/g, (value) =>
      Number(value)
        .toFixed(2)
        .replace(/\.0+$|(?<=\.[0-9])0+$/g, ""),
    )
    .replace(/(\d(?:[\d,.]*\d)?)\s*(?:per cent|percent)\b/gi, "$1%")
    .replace(/(\d(?:[\d,.]*\d)?)\s*(?:trillion|tn)\b/gi, "$1T")
    .replace(/(\d(?:[\d,.]*\d)?)\s*(?:billion|bn)\b/gi, "$1B")
    .replace(/(\d(?:[\d,.]*\d)?)\s*(?:million|mn)\b/gi, "$1M")
    .replace(/(\d(?:[\d,.]*\d)?)\s*(?:thousand)\b/gi, "$1K")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Labels on a data graphic are compact, complete noun phrases, never clauses
 * lifted out of the article's prose.
 */
export function isConciseInfographicLabel(value: string): boolean {
  return isPunchyPanelLabel(value);
}

export function sourceForInfographicItem(
  graphic: Infographic,
  item: InfographicDatum,
): InfographicSource | null {
  return item.source?.label ? item.source : (graphic.sources[0] ?? null);
}

/**
 * Preview panels are reserved for figures that carry genuine numerical
 * meaning. A year on its own, an empty chart or decorative labels must never
 * turn a photograph into a collage.
 */
export function infographicHasMeaningfulData(
  graphic: Infographic | null | undefined,
): graphic is Infographic {
  if (!graphic?.items?.length) return false;
  const usable = graphic.items
    .filter((item) => item.label.trim() && item.display.trim() && Number.isFinite(item.value))
    .filter((item) => {
      const display = item.display.replace(/,/g, "").trim();
      const isBareYear = /^(?:19|20)\d{2}$/.test(display);
      return !isBareYear && /\d/.test(display);
    });
  return usable.length > 0;
}

export const INFOGRAPHIC_MARKER = /\[\[infographic:([a-zA-Z0-9_-]{1,40})\]\]/g;

export function infographicMarker(id: string) {
  return `[[infographic:${id}]]`;
}

/** Split article markdown into text chunks and infographic slots, in order. */
export function splitByInfographics(
  body: string,
): Array<{ type: "md"; value: string } | { type: "graphic"; id: string }> {
  const out: Array<{ type: "md"; value: string } | { type: "graphic"; id: string }> = [];
  let last = 0;
  const re = new RegExp(INFOGRAPHIC_MARKER.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const text = body.slice(last, m.index);
    if (text.trim()) out.push({ type: "md", value: text });
    out.push({ type: "graphic", id: m[1] });
    last = m.index + m[0].length;
  }
  const tail = body.slice(last);
  if (tail.trim()) out.push({ type: "md", value: tail });
  return out;
}

// ── Raw data rescue: markdown tables become designed figures ───────────────

function parseNumeric(text: string): number | null {
  const m = text.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  let n = Number(m[0]);
  if (!Number.isFinite(n)) return null;
  if (/(?:tn|trillion)\b/i.test(text)) n *= 1_000_000_000_000;
  else if (/(?:bn|billion)\b/i.test(text)) n *= 1_000_000_000;
  else if (/(?:mn?|million)\b/i.test(text)) n *= 1_000_000;
  else if (/(?:k|thousand)\b/i.test(text)) n *= 1_000;
  return n;
}

function tableRow(line: string): string[] | null {
  const t = line.trim();
  if (!t.startsWith("|")) return null;
  return t
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Pull GFM tables out of article markdown and turn each one into a designed
 * figure. Business copy should never leave a grid of raw numbers on the page.
 */
export function harvestMarkdownTables(
  body: string,
  opts: { idPrefix?: string; sources?: InfographicSource[] } = {},
): { body: string; graphics: Infographic[] } {
  const lines = body.split("\n");
  const out: string[] = [];
  const graphics: Infographic[] = [];
  let i = 0;
  while (i < lines.length) {
    const head = tableRow(lines[i]);
    const sep = i + 1 < lines.length ? tableRow(lines[i + 1]) : null;
    const isTable = head && sep && sep.every((c) => /^:?-{2,}:?$/.test(c)) && head.length >= 2;
    if (!isTable) {
      out.push(lines[i]);
      i += 1;
      continue;
    }
    let j = i + 2;
    const rows: string[][] = [];
    while (j < lines.length) {
      const r = tableRow(lines[j]);
      if (!r) break;
      rows.push(r);
      j += 1;
    }

    // Choose the first column that reads as numbers.
    let valueCol = -1;
    for (let c = 1; c < head!.length; c += 1) {
      const hits = rows.filter((r) => r[c] && parseNumeric(r[c]) !== null).length;
      if (hits >= Math.max(2, Math.ceil(rows.length * 0.6))) {
        valueCol = c;
        break;
      }
    }

    const items: InfographicDatum[] = [];
    if (valueCol > 0) {
      for (const r of rows) {
        const label = (r[0] ?? "").replace(/\*\*/g, "").trim();
        const cell = (r[valueCol] ?? "").replace(/\*\*/g, "").trim();
        const value = parseNumeric(cell);
        if (!label || !cell || value === null) continue;
        const extras = head!
          .map((h, c) =>
            c !== 0 && c !== valueCol && r[c] ? `${h}: ${r[c].replace(/\*\*/g, "")}` : "",
          )
          .filter(Boolean)
          .join(" · ");
        if (label.length > 120 || cell.length > 40) continue;
        items.push({
          label,
          value,
          display: cell,
          note: extras && extras.length <= 120 ? extras : null,
        });
      }
    }

    if (items.length >= 2) {
      const id = `${opts.idPrefix ?? "tbl"}-${graphics.length + 1}`;
      graphics.push({
        id,
        kind: items.length <= 4 ? "comparison" : "bar",
        title: (head![valueCol] || head![0] || "By the numbers").replace(/\*\*/g, "").trim(),
        subtitle: head![0] ? `By ${head![0].replace(/\*\*/g, "").toLowerCase()}` : null,
        items: items.slice(0, 10),
        footnote: null,
        sources: opts.sources ?? [],
      });
      out.push(infographicMarker(id));
    } else {
      // Not a data table (or unreadable): keep the original markdown table.
      for (let k = i; k < j; k += 1) out.push(lines[k]);
    }
    i = j;
  }
  return { body: out.join("\n"), graphics };
}

const LABEL_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "but",
  "or",
  "so",
  "that",
  "this",
  "these",
  "those",
  "it",
  "its",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "for",
  "with",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "has",
  "have",
  "had",
  "will",
  "would",
  "can",
  "could",
  "which",
  "while",
  "also",
  "however",
  "meanwhile",
  "according",
  "said",
  "says",
  "then",
  "than",
  "about",
]);

/** Content words used to judge whether two labels say the same thing. */
function contentTokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !LABEL_STOPWORDS.has(w)),
  );
}

function tooSimilar(candidate: string, existing: string[]): boolean {
  const a = contentTokens(candidate);
  if (a.size === 0) return true;
  for (const other of existing) {
    const b = contentTokens(other);
    if (b.size === 0) continue;
    let shared = 0;
    for (const token of a) if (b.has(token)) shared += 1;
    if (shared / Math.min(a.size, b.size) >= 0.5) return true;
  }
  return false;
}

/**
 * Turn a reported sentence into a short, self-contained caption for one figure.
 * A graphic row must never be a copy-paste of the article's prose.
 */
function conciseLabel(sentence: string, display: string): string {
  let text = sentence
    .replace(display, "\u0000")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[*_`>#"“”]/g, " ")
    // Drop the preposition that led into the figure, so the caption still reads.
    .replace(/\b(to|at|by|of|from|around|about|near|just over|just under)\s*\u0000/gi, "\u0000")
    .replace(/\u0000/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Keep the clause that carries the figure, not the whole reported sentence.
  const clause = text.split(/,|;|:| but | while | although | after | because /i)[0] ?? text;
  if (clause.replace(/\s+/g, " ").trim().split(" ").length >= 3) text = clause;
  const words = tidyPanelLabel(text).split(" ").filter(Boolean);
  while (words.length && LABEL_STOPWORDS.has(words[0]!.toLowerCase().replace(/[^a-z]/g, "")))
    words.shift();
  while (
    words.length &&
    LABEL_STOPWORDS.has(words[words.length - 1]!.toLowerCase().replace(/[^a-z]/g, ""))
  )
    words.pop();

  // A panel label is written, not lifted. Trim the clause down to its last
  // few content words and print it only when it still stands on its own;
  // anything that still reads as broken prose is dropped so an editor writes
  // the line instead of a fragment reaching the page.
  for (let start = 0; start < words.length; start += 1) {
    const candidate = tidyPanelLabel(words.slice(start, start + 7).join(" "));
    if (isPunchyPanelLabel(candidate)) return candidate;
  }
  return "";
}

/**
 * A panel title when none was written for the graphic: the strongest verified
 * figure stated with what it measures, never a stock phrase.
 */
export function fallbackGraphicTitle(items: InfographicDatum[]): string {
  const lead = items[0];
  if (!lead) return "Mwenendo verified figures";
  const display = tidyPanelFigure(lead.display);
  const label = tidyPanelLabel(lead.label);
  const subject =
    label && !isGenericPanelCopy(label) ? label.charAt(0).toLowerCase() + label.slice(1) : "";
  const title = subject ? `${display} ${subject}` : `${display} confirmed in this story`;
  return title.length <= 80 ? title : `${display} confirmed in this story`;
}

export function isCompleteInfographicSentence(value: string): boolean {
  const text = value.replace(/\s+/g, " ").trim();
  return (
    text.length >= 12 &&
    /[.!?]$/.test(text) &&
    !/\.{3}$/.test(text) &&
    !/\b(and|or|but|with|to|of|for|from|as|because|while)[.!?]?$/i.test(text)
  );
}

export function infographicCopyIsOriginal(
  value: string,
  references: Array<string | null | undefined>,
): boolean {
  const normalise = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const candidate = normalise(value);
  return (
    candidate.length > 0 &&
    references.every((reference) => {
      const compared = normalise(reference ?? "");
      return (
        !compared ||
        (candidate !== compared && !compared.includes(candidate) && !candidate.includes(compared))
      );
    })
  );
}

/**
 * Last-resort figure for a data-rich story the visuals editor left bare: the
 * strongest headline numbers already reported in the copy, each summarised in
 * its own short caption. No two rows may repeat the same point.
 */
export function deriveStatSummary(args: {
  bodyMd: string;
  id: string;
  title: string;
  sources?: InfographicSource[];
}): Infographic | null {
  const cleanedBody = args.bodyMd
    .replace(/\[\[[^\]]+\]\]/g, " ")
    .replace(/^#{1,6}.*$/gm, " ")
    .replace(/(\d)\.\s*\n+\s*(\d)/g, "$1.$2")
    .replace(/\s+/g, " ")
    .trim();
  // A full stop inside a decimal is not a sentence boundary. Splitting only
  // before a likely new sentence prevents 47.1 from becoming “47.” and “1”.
  const sentences = cleanedBody.split(/(?<=[.!?])\s+(?=[A-Z])/);
  const items: InfographicDatum[] = [];
  const seen = new Set<string>();
  for (const s of sentences) {
    const m = s.match(
      /(?:KSh|Ksh|KES|USD|\$|€|£)\s?\d[\d,.]*\s?(?:trillion|billion|million|tn|bn|mn|m)?|\d[\d,.]*\s?(?:per cent|percent|%)|\d[\d,.]*\s?(?:trillion|billion|million|tn|bn|mn)/,
    );
    if (!m) continue;
    const display = m[0].replace(/\s+/g, " ").trim();
    const value = parseNumeric(display);
    if (value === null) continue;
    const key = display.toLowerCase();
    if (seen.has(key)) continue;
    const label = conciseLabel(s, display);
    if (label.length < 12 || label.length > 120) continue;
    // Every row must make a distinct point, never the same sentence reworded.
    if (
      tooSimilar(
        label,
        items.map((i) => i.label),
      )
    )
      continue;
    seen.add(key);
    if (display.length > 40) continue;
    items.push({
      label: label.replace(/[.!?]+$/, ""),
      value,
      display: compactInfographicDisplay(display),
      note: null,
    });
    if (items.length === 2) break;
  }
  if (items.length < 1) return null;
  return {
    id: args.id,
    kind: "stat_summary",
    title: fallbackGraphicTitle(items),
    subtitle: null,
    items,
    footnote: null,
    sources: args.sources ?? [],
  };
}

/** Drop rows that repeat another row's figure or point, keeping the first. */
export function uniqueInfographicItems(items: InfographicDatum[]): InfographicDatum[] {
  const out: InfographicDatum[] = [];
  const displays = new Set<string>();
  for (const item of items) {
    const display = (item.display ?? "").trim().toLowerCase();
    if (!display || displays.has(display)) continue;
    if (
      tooSimilar(
        item.label ?? "",
        out.map((i) => i.label),
      )
    )
      continue;
    displays.add(display);
    out.push(item);
  }
  return out;
}

// ── Integrity: no new claims, no invented numbers ──────────────────────────

/** All digit runs in a text, normalised (commas/spaces stripped). */
function numberTokens(text: string): Set<string> {
  const out = new Set<string>();
  const re = /\d[\d,\s]*(?:\.\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const raw = m[0].replace(/[,\s]/g, "");
    if (!raw) continue;
    out.add(raw);
    const n = Number(raw);
    if (Number.isFinite(n)) {
      out.add(String(n));
      if (Number.isInteger(n)) out.add(n.toFixed(1));
      else out.add(String(Math.round(n)));
    }
  }
  return out;
}

/** True when a figure genuinely appears in the sourced material. */
export function figureIsTraceable(display: string, value: number, corpusNumbers: Set<string>) {
  const candidates = numberTokens(display);
  if (candidates.size === 0) return false;
  for (const c of candidates) if (corpusNumbers.has(c)) return true;
  const v = String(value);
  return corpusNumbers.has(v) || corpusNumbers.has(String(Math.round(value)));
}

/**
 * Enforce the editorial contract on an AI-proposed graphic: real figures only,
 * real source links only, enough data points to be worth showing.
 */
export function sanitizeInfographic(
  raw: Infographic,
  opts: { corpus: string; allowedUrls: string[]; headline?: string; standfirst?: string },
): Infographic | null {
  const kind = (INFOGRAPHIC_KINDS as readonly string[]).includes(raw.kind) ? raw.kind : "bar";
  const corpusNumbers = numberTokens(opts.corpus);
  const allowed = new Set(opts.allowedUrls.filter(Boolean));

  const items = (raw.items ?? [])
    .filter((i) => i && typeof i.label === "string" && i.label.trim().length > 0)
    .map((i) => ({
      label: tidyPanelLabel(String(i.label)),
      value: Number(i.value),
      display: tidyPanelFigure(String(i.display ?? "")),
      note: i.note ? tidyPanelText(String(i.note)) : null,
      source:
        i.source &&
        typeof i.source.label === "string" &&
        typeof i.source.url === "string" &&
        allowed.has(i.source.url)
          ? { label: i.source.label.trim(), url: i.source.url.trim() }
          : null,
    }))
    .filter(
      (i) =>
        Number.isFinite(i.value) &&
        i.display.length > 0 &&
        i.display.length <= 40 &&
        i.label.length <= 120 &&
        (!i.note || i.note.length <= 120),
    )
    // Every row reads as a written label, never a clause pasted from the copy.
    .filter((i) => isConciseInfographicLabel(i.label))
    // Timelines and process diagrams carry labels/dates rather than magnitudes,
    // so their "figures" are checked against the corpus too but may repeat.
    .filter((i) => figureIsTraceable(i.display, i.value, corpusNumbers))
    .slice(0, 2);

  // A graphic must carry real rows: an empty or single-row chart shell never
  // publishes (only a stat summary may stand on one figure).
  const minItems = kind === "stat_summary" ? 1 : 2;
  if (items.length < minItems) return null;

  // Proportional charts must not misrepresent shares.
  if (kind === "donut") {
    const sum = items.reduce((a, b) => a + Math.max(0, b.value), 0);
    if (sum <= 0) return null;
  }
  if (items.some((i) => i.value < 0) && kind !== "line" && kind !== "column") return null;

  const sources = (raw.sources ?? [])
    .filter((s) => s && typeof s.url === "string" && allowed.has(s.url))
    .map((s) => ({ label: String(s.label ?? "").trim() || s.url, url: s.url }))
    .filter((s) => s.label.length <= 120)
    .slice(0, 4);
  if (sources.length === 0) return null;

  const proposedTitle = tidyPanelText(String(raw.title ?? ""));
  const title =
    isPunchyPanelTitle(proposedTitle) &&
    infographicCopyIsOriginal(proposedTitle, [opts.headline, opts.standfirst])
      ? proposedTitle
      : fallbackGraphicTitle(items);
  if (!title) return null;

  // Generic filler under the title adds nothing beside the figures.
  const proposedSubtitle = raw.subtitle ? tidyPanelText(String(raw.subtitle)) : "";
  const subtitle =
    proposedSubtitle &&
    !isGenericPanelCopy(proposedSubtitle) &&
    isCompleteInfographicSentence(proposedSubtitle) &&
    infographicCopyIsOriginal(proposedSubtitle, [opts.headline, opts.standfirst])
      ? proposedSubtitle
      : null;

  return {
    id:
      String(raw.id ?? "")
        .replace(/[^a-zA-Z0-9_-]/g, "")
        .slice(0, 40) || `fig-${items.length}`,
    kind: kind as InfographicKind,
    title,
    subtitle: subtitle && subtitle.length <= 160 ? subtitle : null,
    items,
    footnote:
      raw.footnote && String(raw.footnote).trim().length <= 200
        ? String(raw.footnote).trim()
        : null,
    sources,
  };
}
