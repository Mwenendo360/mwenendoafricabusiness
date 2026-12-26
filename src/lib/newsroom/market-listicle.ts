// The listicle article written from an animated chart's own figures. Every number in the
// draft is read or worked out from the chart's dataset; nothing is added from outside it
// and no AI is involved. Browser-safe: the card shows the draft before anything is saved.
import { marketValue, type MarketDataset, type MarketUnit } from "./market-race";
import type { MarketProject } from "./market-social";
import {
  MAX_HIGHLIGHT_WORDS,
  MIN_HIGHLIGHT_WORDS,
  highlightSentences,
  wordCount,
} from "./key-highlights";

export type RankedEntry = {
  rank: number;
  name: string;
  value: number;
  /** The first year's figure and position; null when none was reported for that year. */
  startValue: number | null;
  startRank: number | null;
  /** The entry's highest figure in the period. */
  peak: { year: number; value: number };
};
export type MarketRanking = {
  title: string;
  metric: string;
  unit: MarketUnit;
  start: number;
  end: number;
  top: number;
  source: string;
  sourceUrl: string | null;
  caution: string;
  /** The top entries in the last year, in order. */
  entries: RankedEntry[];
  /** How many entries have a reported figure for the last year. */
  reported: number;
  /** Entries that were in the top group in the first year and are not in it now, with where they stand today. */
  dropped: Array<{ name: string; startRank: number; rank: number | null }>;
  leaderAtStart: string | null;
  kenya: RankedEntry | null;
};
export type ListicleQuestion = {
  dimension: "who" | "what" | "when" | "where" | "why" | "how";
  question: string;
  answer: string;
};
export type ListicleDraft = {
  title: string;
  excerpt: string;
  body: string;
  category: string;
  geoScope: "kenya" | "africa" | "global";
  tags: string[];
  questions: ListicleQuestion[];
  issues: string[];
};

const ORDINALS = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
];
const ordinal = (n: number) =>
  ORDINALS[n - 1] ??
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const two = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const places = (n: number) => (n === 1 ? "one place" : `${NUMBERS[n - 1] ?? n} places`);
const lowerFirst = (s: string) =>
  /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
const SMALL = new Set(["a", "an", "and", "by", "for", "in", "of", "on", "per", "the", "to", "vs"]);
const titleCase = (s: string) =>
  s
    .split(/\s+/)
    .map((w, i) =>
      i > 0 && SMALL.has(w.toLowerCase())
        ? w.toLowerCase()
        : /^[a-z]/.test(w)
          ? w.charAt(0).toUpperCase() + w.slice(1)
          : w,
    )
    .join(" ");

/** A figure as the article prints it: shillings when the chart measures shillings, otherwise as the chart shows it. Two decimal places at most. */
export function listicleValue(value: number, unit: MarketUnit, metric: string): string {
  if (unit === "number" && /\b(KSh|KES)\b/i.test(metric))
    return marketValue(value, "usd").replace("$", "KSh ");
  return marketValue(value, unit);
}

/** The final-year ranking of a chart with each entry's first-year figure, position and peak. */
export function marketRanking(project: MarketProject): MarketRanking {
  const data: MarketDataset = project.dataset;
  const { start, end, top } = project;
  const ranked = (year: number) =>
    data.rows
      .filter((r) => r.year === year)
      .sort((a, b) => b.value - a.value || a.country.localeCompare(b.country));
  const first = ranked(start);
  const last = ranked(end);
  const startRank = new Map(first.map((r, i) => [r.country, { rank: i + 1, value: r.value }]));
  const entry = (name: string, value: number, rank: number): RankedEntry => {
    const span = data.rows.filter((r) => r.country === name && r.year >= start && r.year <= end);
    const best = span.reduce(
      (a, b) => (b.value > a.value ? b : a),
      span[0] ?? { year: end, value },
    );
    return {
      rank,
      name,
      value,
      startValue: startRank.get(name)?.value ?? null,
      startRank: startRank.get(name)?.rank ?? null,
      peak: { year: best.year, value: best.value },
    };
  };
  const all = last.map((r, i) => entry(r.country, r.value, i + 1));
  const entries = all.slice(0, top);
  const kept = new Set(entries.map((e) => e.name));
  const dropped = first
    .slice(0, top)
    .filter((r) => !kept.has(r.country))
    .map((r) => ({
      name: r.country,
      startRank: startRank.get(r.country)?.rank ?? 0,
      rank: all.find((e) => e.name === r.country)?.rank ?? null,
    }));
  const url = /^https:\/\/(?:www\.)?(?:mwenendoafrica\.business|mwenendo\.(?:news|today))\/?$/i.test(
    data.sourceUrl,
  )
    ? null
    : data.sourceUrl;
  const caution = highlightSentences(data.note)
    .filter((s) => !/^(Missing observations|Movement between years|Figures supplied)/i.test(s))
    .slice(0, 2)
    .join(" ");
  return {
    title: data.title.trim().replace(/[.:]+$/, ""),
    metric: data.metric.trim().replace(/[.]+$/, ""),
    unit: data.unit,
    start,
    end,
    top,
    source: (data.sourceName.split("·")[0] ?? data.sourceName).trim(),
    sourceUrl: url,
    caution,
    entries,
    reported: last.length,
    dropped,
    leaderAtStart: first[0]?.country ?? null,
    kenya: all.find((e) => e.name === "Kenya") ?? null,
  };
}

/** How an entry's figure changed over the period, in the chart's own unit; null when the first year has no figure. */
function change(r: MarketRanking, e: RankedEntry): string | null {
  if (e.startValue === null) return null;
  const was = listicleValue(e.startValue, r.unit, r.metric);
  if (e.value === e.startValue) return `Its ${r.start} figure was the same, ${was}.`;
  const up = e.value > e.startValue;
  if (r.unit === "percent")
    return `That is ${up ? "up" : "down"} from ${was} in ${r.start}, a ${up ? "rise" : "fall"} of ${two.format(Math.abs(e.value - e.startValue))} percentage points.`;
  if (e.startValue === 0) return `Its ${r.start} figure was ${was}.`;
  const ratio = e.value / e.startValue;
  if (ratio >= 2) return `That is ${two.format(ratio)} times its ${r.start} figure of ${was}.`;
  return `That is ${up ? "up" : "down"} from ${was} in ${r.start}, a ${up ? "rise" : "fall"} of ${two.format(Math.abs(ratio - 1) * 100)}%.`;
}

function movement(r: MarketRanking, e: RankedEntry): string {
  if (e.startRank === null) return `No figure was reported for it in ${r.start}.`;
  if (e.startRank > r.top)
    return `It stood ${ordinal(e.startRank)} in ${r.start}, outside the top ${r.top}.`;
  if (e.startRank === e.rank) return `It held the same position in ${r.start}.`;
  const moved = Math.abs(e.startRank - e.rank);
  return `It ranked ${ordinal(e.startRank)} in ${r.start}, so it has ${e.startRank > e.rank ? "climbed" : "slipped"} ${places(moved)}.`;
}

/** The entry that gained the most places, and the one that lost the most, among those ranked in both years. */
function movers(r: MarketRanking) {
  const both = r.entries.filter((e) => e.startRank !== null);
  const gain = (e: RankedEntry) => (e.startRank ?? e.rank) - e.rank;
  const climber = both.reduce<RankedEntry | null>(
    (a, b) => (gain(b) > (a ? gain(a) : 0) ? b : a),
    null,
  );
  const faller = both.reduce<RankedEntry | null>(
    (a, b) => (gain(b) < (a ? gain(a) : 0) ? b : a),
    null,
  );
  return { climber, faller };
}

/** Up to three hooks of 12 to 18 words, one sentence each, that raise a question the ranking answers. */
export function listicleHooks(r: MarketRanking): string[] {
  const leader = r.entries[0];
  const { climber } = movers(r);
  const out: string[] = [];
  const add = (s: string) => {
    const w = wordCount(s);
    if (
      out.length < 3 &&
      w >= MIN_HIGHLIGHT_WORDS &&
      w <= MAX_HIGHLIGHT_WORDS &&
      highlightSentences(s).length === 1
    )
      out.push(s);
  };
  if (!leader) return out;
  if (r.leaderAtStart && r.leaderAtStart !== leader.name)
    add(
      `${r.leaderAtStart} led this ranking in ${r.start}, but by ${r.end} first place belonged to someone else.`,
    );
  else if (r.dropped.length || r.entries.some((e) => e.startRank !== e.rank))
    add(
      `${leader.name} has kept first place since ${r.start}, yet the order below it looks very different today.`,
    );
  const arrivals = r.entries.filter((e) => e.startRank !== null && e.startRank > r.top);
  const newcomer = arrivals.find((e) => e.name === "Kenya") ?? arrivals[0];
  if (newcomer)
    add(
      `${newcomer.name} sat outside the top ${r.top} in ${r.start}, and it now ranks ${ordinal(newcomer.rank)} on the list.`,
    );
  else if (climber)
    add(
      `${climber.name} has climbed ${places((climber.startRank ?? climber.rank) - climber.rank)} since ${r.start}, the biggest rise of any name on the list.`,
    );
  const gone = r.dropped[0];
  if (gone)
    add(
      `${gone.name} ranked ${ordinal(gone.startRank)} in ${r.start} and has since dropped out of the top ${r.top} altogether.`,
    );
  const still = r.entries.filter((e) => e.startRank === e.rank).length;
  if (still > 0 && still < r.entries.length)
    add(
      `Only ${NUMBERS[still - 1] ?? still} of the names in today's top ${r.entries.length} held the same position back in ${r.start}.`,
    );
  return out;
}

const PILLARS: Array<[RegExp, string]> = [
  [/billionaire|richest (people|men|women|person)|net worth/i, "african-billionaires"],
  [
    /market cap|stock|share price|bourse|\bNSE\b|\bJSE\b|bond|currenc|exchange rate|commodit|listed/i,
    "african-markets",
  ],
  [
    /compan|bank|ceo|executive|profit|revenue|employer|taxpayer|brand|startup|airline|telco/i,
    "african-business",
  ],
];
/** The pillar a chart's listicle most likely belongs to; the editor can change it before saving. */
export function listiclePillar(title: string, metric: string): string {
  const text = `${title} ${metric}`;
  return PILLARS.find(([re]) => re.test(text))?.[1] ?? "african-economy";
}

/** Writes the listicle for a chart: headline, hooks, the ranked body and the summary questions. */
export function draftMarketListicle(project: MarketProject): ListicleDraft {
  const r = marketRanking(project);
  const leader = r.entries[0];
  const issues: string[] = [];
  if (!leader)
    return {
      title: "",
      excerpt: "",
      body: "",
      category: "african-economy",
      geoScope: "africa",
      tags: [],
      questions: [],
      issues: [`No figures are reported for ${r.end}, so there is nothing to rank.`],
    };
  const val = (n: number) => listicleValue(n, r.unit, r.metric);
  const count = r.entries.length;
  const second = r.entries[1];
  const src = r.sourceUrl ? `[${r.source}](${r.sourceUrl})` : r.source;
  if (!r.sourceUrl)
    issues.push(
      "The chart has no web address for its source. Add the source link to the article before publishing.",
    );
  if (count < r.top)
    issues.push(
      `Only ${count} entries have a figure for ${r.end}, so the list is shorter than the top ${r.top}.`,
    );
  const total = r.unit === "percent" ? null : r.entries.reduce((sum, e) => sum + e.value, 0);
  const { climber, faller } = movers(r);

  const parts: string[] = [];
  parts.push(`${leader.name} leads the ${r.end} ranking of ${r.title} at ${val(leader.value)}.`);
  parts.push(
    `${second ? `${second.name} follows at ${val(second.value)}${r.entries[2] ? `, with ${r.entries[2].name} third at ${val(r.entries[2].value)}` : ""}. ` : ""}The measure used is ${lowerFirst(r.metric)}, according to data from ${src}, and the list below sets each ${r.end} figure against the same entry's figure in ${r.start}.`,
  );
  if (total)
    parts.push(
      `Together, the top ${count} add up to ${val(total)}. ${leader.name} alone accounts for ${two.format((leader.value / total) * 100)}% of that.`,
    );
  for (const e of r.entries) {
    parts.push(`## ${e.rank}. ${e.name}: ${val(e.value)}`);
    const lines = [
      `${e.name} ${e.rank === 1 ? "tops the list" : `is ${ordinal(e.rank)}`} in ${r.end} with ${val(e.value)}${total && e.rank > 1 ? `, or ${two.format((e.value / total) * 100)}% of the top ${count}'s combined total` : ""}.`,
    ];
    const moved = change(r, e);
    if (moved) lines.push(moved);
    lines.push(movement(r, e));
    if (e.peak.year !== r.end && e.peak.value > e.value)
      lines.push(`Its highest figure in the period was ${val(e.peak.value)}, in ${e.peak.year}.`);
    parts.push(lines.join(" "));
  }
  const moves: string[] = [];
  if (climber)
    moves.push(
      `${climber.name} made the biggest climb among the names ranked in both years, moving from ${ordinal(climber.startRank ?? climber.rank)} in ${r.start} to ${ordinal(climber.rank)} in ${r.end}.`,
    );
  if (faller)
    moves.push(
      `${faller.name} lost the most ground while staying on the list, going from ${ordinal(faller.startRank ?? faller.rank)} to ${ordinal(faller.rank)}.`,
    );
  for (const d of r.dropped.slice(0, 3))
    moves.push(
      `${d.name}, ${ordinal(d.startRank)} in ${r.start}, is no longer in the top ${r.top}: ${d.rank ? `it now stands ${ordinal(d.rank)}` : `no figure is reported for it in ${r.end}`}.`,
    );
  if (moves.length) parts.push(`## Biggest moves since ${r.start}`, moves.join(" "));
  if (r.kenya && r.kenya.rank > r.top && !/^kenya/i.test(r.title)) {
    const k = r.kenya;
    const was = change(r, k);
    parts.push(
      "## Where Kenya stands",
      `Kenya ranks ${ordinal(k.rank)} of the ${r.reported} entries with a reported figure for ${r.end}, at ${val(k.value)}.${was ? ` ${was}` : ""} ${movement(r, k)}`,
    );
  }
  if (second) {
    const gap =
      r.unit === "percent"
        ? `${two.format(leader.value - second.value)} percentage points`
        : val(leader.value - second.value);
    parts.push(
      "## What to watch",
      `The gap between ${leader.name} and ${second.name} is ${gap}. The next release of the source data will show whether it has narrowed or widened, and whether any of the names just outside the top ${r.top} have moved into it.`,
    );
  }
  parts.push(
    "## How rankings were compiled",
    `The figures are ${lowerFirst(r.metric)}, for ${r.start} to ${r.end}, as published by ${r.source}. An entry with no reported figure for a year is left out of that year, never counted as zero.${r.caution ? ` ${r.caution}` : ""} The animated version of this ranking, year by year, is on [Mwenendo TV](/news/tv).`,
  );

  const questions: ListicleQuestion[] = [
    {
      dimension: "what",
      question: `Which name leads the ranking in ${r.end}?`,
      answer: `${leader.name}, at ${val(leader.value)}${second ? `, ahead of ${second.name} at ${val(second.value)}` : ""}.`,
    },
    {
      dimension: "when",
      question: "What period does the ranking cover?",
      answer: `${r.start} to ${r.end}, using ${r.source} data.`,
    },
    ...(climber
      ? [
          {
            dimension: "who" as const,
            question: `Which name climbed the most since ${r.start}?`,
            answer: `${climber.name}, from ${ordinal(climber.startRank ?? climber.rank)} to ${ordinal(climber.rank)}.`,
          },
        ]
      : []),
    ...(r.kenya
      ? [
          {
            dimension: "where" as const,
            question: "Where does Kenya rank?",
            answer: `${ordinal(r.kenya.rank).replace(/^./, (c) => c.toUpperCase())} of ${r.reported}, at ${val(r.kenya.value)}.`,
          },
        ]
      : []),
    {
      dimension: "how",
      question: "How was the ranking compiled?",
      answer: `From ${lowerFirst(r.metric)} as published by ${r.source}. Entries with no reported figure for a year are left out of that year.`,
    },
  ];
  const scope = /kenya/i.test(r.title)
    ? "kenya"
    : /world|global/i.test(r.title)
      ? "global"
      : "africa";
  return {
    title: `${titleCase(r.title)}: ${leader.name} Leads the Top ${count} in ${r.end}`.slice(0, 200),
    excerpt: listicleHooks(r).join("\n"),
    body: parts.join("\n\n"),
    category: listiclePillar(r.title, r.metric),
    geoScope: scope,
    tags: [
      ...new Set(["Data Focus", "Rankings", ...r.entries.slice(0, 3).map((e) => e.name), r.source]),
    ].map((t) => t.slice(0, 40)),
    questions,
    issues,
  };
}
