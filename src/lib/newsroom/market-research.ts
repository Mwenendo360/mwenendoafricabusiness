// Research for animated charts: finds a published series in a public statistical source by plain
// words and turns its reported figures into a chart dataset. Browser-safe, no key and no AI:
// matching is by words, and every figure is the source's own.
import { z } from "zod";
import { marketDatasetSchema, type MarketDataset, type MarketUnit } from "./market-race";
import { MARKET_FIRST_YEAR, wellReportedRows } from "./market-topics";

export type ResearchScope = "africa" | "world";
export const RESEARCH_SCOPES: Array<{ id: ResearchScope; label: string }> = [
  { id: "africa", label: "African economies" },
  { id: "world", label: "All economies" },
];

/** A series a source publishes: `key` names the source and its own code for the series. */
export type ResearchRecord = {
  key: string;
  source: "World Bank" | "IMF";
  collection: string;
  name: string;
  about: string;
  unit: MarketUnit;
};

export const researchKeySchema = z
  .string()
  .regex(/^(wb|imf):[A-Za-z0-9._-]{2,60}$/, "That record is not one the research can fetch.");
export const researchQuerySchema = z
  .string()
  .trim()
  .min(2, "Type at least two letters to search.")
  .max(80);

/** How a series is counted, read from its own name and unit: a share, US Dollars, or a plain number. */
export function researchUnit(name: string, unitText = ""): MarketUnit {
  const text = `${name} ${unitText}`;
  if (/%|per ?cent/i.test(text)) return "percent";
  if (/international (dollars|\$)|PPP|purchasing power/i.test(text)) return "number";
  if (/US\$|U\.S\. dollars|US dollars|\bUSD\b/i.test(text)) return "usd";
  return "number";
}

/** Sources that publish in thousands, millions or billions: the multiplier that turns a figure into units. */
export function researchScale(unitText: string): number {
  if (/\btrillions?\b/i.test(unitText)) return 1e12;
  if (/\bbillions?\b/i.test(unitText)) return 1e9;
  if (/\bmillions?\b/i.test(unitText)) return 1e6;
  if (/\bthousands?\b/i.test(unitText)) return 1e3;
  return 1;
}

const STOP = new Set([
  "the",
  "of",
  "and",
  "in",
  "by",
  "for",
  "to",
  "a",
  "an",
  "per",
  "top",
  "most",
  "largest",
  "biggest",
  "highest",
  "africa",
  "african",
  "africas",
  "world",
  "worlds",
  "countries",
  "country",
  "economies",
]);
/** British and American spellings match each other: capitalisation and capitalization, labour and labor. */
const fold = (text: string) =>
  text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/is(ation|ed|ing|e)\b/g, "iz$1")
    .replace(/our\b/g, "or")
    .replace(/\bprogramme/g, "program");
const words = (text: string) =>
  fold(text)
    .split(/[^a-z0-9$%]+/)
    .filter((w) => w.length > 1 && !STOP.has(w));

/** The records that best match the editor's words: every word must appear, words in the name count most. */
export function rankResearch(
  query: string,
  records: ResearchRecord[],
  limit = 12,
): ResearchRecord[] {
  const wanted = [...new Set(words(query))];
  if (!wanted.length) return [];
  const scored: Array<{ record: ResearchRecord; score: number }> = [];
  for (const record of records) {
    const name = fold(record.name);
    const about = fold(record.about);
    const nameWords = new Set(words(record.name));
    let score = 0;
    let inName = 0;
    let missing = false;
    for (const w of wanted) {
      if (nameWords.has(w)) {
        score += 5;
        inName++;
      } else if (name.includes(w)) {
        score += 3;
        inName++;
      } else if (about.includes(w)) score += 1;
      else {
        missing = true;
        break;
      }
    }
    if (missing || inName === 0) continue;
    if (inName === wanted.length) score += 4;
    scored.push({ record, score: score - Math.min(3, record.name.length / 60) });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.record.name.localeCompare(b.record.name))
    .slice(0, limit)
    .map((s) => s.record);
}

const firstSentences = (text: string, max: number) => {
  const tidy = text.replace(/\s+/g, " ").trim();
  if (tidy.length <= max) return tidy;
  const cut = tidy.slice(0, max);
  const stop = cut.lastIndexOf(". ");
  return stop > 60 ? cut.slice(0, stop + 1) : `${cut.replace(/\s+\S*$/, "")}...`;
};
/** A short description of a series for the results list. */
export const researchAbout = (text: string) => firstSentences(text, 220);

export type ResearchSeries = {
  record: ResearchRecord;
  sourceName: string;
  sourceUrl: string;
  updated: string;
  caution: string;
  /** Multiplies each figure into single units (a source may publish in billions). */
  scale: number;
  observations: Array<{ code: string; year: number; value: number | null }>;
};

/**
 * Turns a fetched series into a chart dataset. Only reported figures are kept: a missing one is
 * left out, never set to zero, years after `lastYear` (a source's forecasts) are dropped, and so
 * are years too few economies report. `negatives` counts figures below zero, which the chart
 * cannot draw and leaves out.
 */
export function researchDataset(
  series: ResearchSeries,
  economies: Record<string, string>,
  scope: ResearchScope,
  today: string,
): { dataset: MarketDataset; negatives: number } {
  const lastYear = Number(today.slice(0, 4));
  const rows: MarketDataset["rows"] = [];
  let negatives = 0;
  const seen = new Set<string>();
  for (const o of series.observations) {
    const country = economies[o.code];
    if (
      !country ||
      !Number.isInteger(o.year) ||
      o.year < MARKET_FIRST_YEAR ||
      o.year > lastYear ||
      typeof o.value !== "number" ||
      !Number.isFinite(o.value)
    )
      continue;
    if (o.value < 0) {
      negatives++;
      continue;
    }
    const key = `${o.year}:${country}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      year: o.year,
      country: country.slice(0, 60),
      code: o.code,
      value: o.value * series.scale,
    });
  }
  const kept = wellReportedRows(rows);
  const years = [...new Set(kept.map((r) => r.year))];
  if (years.length < 2)
    throw new Error(
      `Too few ${scope === "africa" ? "African " : ""}economies report this series to chart it over time. Try another record.`,
    );
  const covered = new Set(kept.map((r) => r.country)).size;
  const title =
    series.record.name
      .replace(/\s*\([^)]*\)/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100) || series.record.name.slice(0, 100);
  const note = [
    series.caution,
    negatives
      ? `${negatives} figure${negatives === 1 ? "" : "s"} below zero cannot be drawn on this chart and ${negatives === 1 ? "is" : "are"} left out.`
      : "",
    "Missing observations are excluded, never treated as zero. Movement between years is visual interpolation, not additional observations.",
    `${covered} ${scope === "africa" ? "African economies" : "economies"} covered, ${years[0]} to ${years.at(-1)}.`,
  ]
    .filter(Boolean)
    .join(" ");
  const dataset = marketDatasetSchema.parse({
    title,
    metric: series.record.name.slice(0, 100),
    unit: series.record.unit,
    sourceName: series.sourceName.slice(0, 120),
    sourceUrl: series.sourceUrl,
    sourceUpdated: series.updated.slice(0, 40),
    capturedAt: today,
    note: note.slice(0, 1200),
    rows: kept,
  });
  return { dataset, negatives };
}
