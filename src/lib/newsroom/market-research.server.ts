// Research for animated charts: searches the public catalogues of the World Bank and the IMF and
// fetches a chosen series. No key and no AI; only on an editor's request.
import { AFRICAN_ECONOMIES, MARKET_FIRST_YEAR } from "./market-topics";
import {
  rankResearch,
  researchAbout,
  researchDataset,
  researchScale,
  researchUnit,
  type ResearchRecord,
  type ResearchScope,
  type ResearchSeries,
} from "./market-research";
import type { MarketDataset } from "./market-race";

type Json = Record<string, unknown>;
const WB = "https://api.worldbank.org/v2";
const IMF = "https://www.imf.org/external/datamapper/api/v1";
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

async function getJson(url: string, ms = 25_000): Promise<unknown> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(ms),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}

async function worldBankRecords(): Promise<ResearchRecord[]> {
  const payload = await getJson(`${WB}/source/2/indicator?format=json&per_page=3000`);
  const list = Array.isArray(payload) && Array.isArray(payload[1]) ? (payload[1] as Json[]) : [];
  return list
    .filter((i) => text(i["id"]) && text(i["name"]))
    .map((i) => ({
      key: `wb:${text(i["id"])}`,
      source: "World Bank" as const,
      collection: "World Development Indicators",
      name: text(i["name"]),
      about: researchAbout(text(i["sourceNote"])),
      unit: researchUnit(text(i["name"])),
    }));
}

type ImfIndicator = {
  label: string;
  description: string;
  unit: string;
  source: string;
  dataset: string;
  updated: string;
};
async function imfIndicators(): Promise<Record<string, ImfIndicator>> {
  const payload = (await getJson(`${IMF}/indicators`)) as Json | null;
  const all = (payload?.["indicators"] ?? {}) as Record<string, Json>;
  const out: Record<string, ImfIndicator> = {};
  for (const [id, i] of Object.entries(all)) {
    if (!id || !text(i?.["label"])) continue;
    out[id] = {
      label: text(i["label"]),
      description: text(i["description"]),
      unit: text(i["unit"]),
      source: text(i["source"]),
      dataset: text(i["dataset"]),
      updated: text(i["last-modified"]),
    };
  }
  return out;
}
// A label that already states its unit is not given it twice.
const imfName = (i: ImfIndicator) =>
  i.unit && !/[(%]/.test(i.label) ? `${i.label} (${i.unit})` : i.label;
const imfRecord = (id: string, i: ImfIndicator): ResearchRecord => ({
  key: `imf:${id}`,
  source: "IMF",
  collection: i.source || "IMF DataMapper",
  name: imfName(i),
  about: researchAbout(i.description),
  unit: researchUnit(i.label, i.unit),
});

/** Records matching the editor's words. A source that does not answer is named, and the other is still searched. */
export async function searchMarketResearch(
  query: string,
): Promise<{ records: ResearchRecord[]; unavailable: string[] }> {
  const [bank, fund] = await Promise.allSettled([
    worldBankRecords(),
    imfIndicators().then((all) => Object.entries(all).map(([id, i]) => imfRecord(id, i))),
  ]);
  const unavailable: string[] = [];
  if (bank.status === "rejected") {
    console.error("World Bank catalogue failed", bank.reason);
    unavailable.push("World Bank");
  }
  if (fund.status === "rejected") {
    console.error("IMF catalogue failed", fund.reason);
    unavailable.push("IMF");
  }
  if (unavailable.length === 2)
    throw new Error(
      "Neither the World Bank nor the IMF data service answered. Try again in a minute.",
    );
  const records = [
    ...(bank.status === "fulfilled" ? bank.value : []),
    ...(fund.status === "fulfilled" ? fund.value : []),
  ];
  return { records: rankResearch(query, records), unavailable };
}

/** Every economy by its three-letter code, under the name the flags know; regional groupings are left out. */
async function economiesFor(scope: ResearchScope): Promise<Record<string, string>> {
  if (scope === "africa") return AFRICAN_ECONOMIES;
  const payload = await getJson(`${WB}/country?format=json&per_page=400`);
  const list = Array.isArray(payload) && Array.isArray(payload[1]) ? (payload[1] as Json[]) : [];
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(["en-GB"], { type: "region" });
  } catch {
    /* the source's own names are used */
  }
  const out: Record<string, string> = {};
  for (const c of list) {
    const code = text(c["id"]);
    const two = text(c["iso2Code"]);
    if (!code || text((c["region"] as Json | undefined)?.["id"]) === "NA") continue;
    let name = "";
    try {
      name = /^[A-Z]{2}$/.test(two) ? (names?.of(two) ?? "") : "";
    } catch {
      name = "";
    }
    out[code] = AFRICAN_ECONOMIES[code] ?? (name && name !== two ? name : text(c["name"]));
  }
  if (Object.keys(out).length < 50)
    throw new Error("The list of economies could not be read. Try again in a minute.");
  return out;
}

async function worldBankSeries(
  id: string,
  scope: ResearchScope,
  lastYear: number,
): Promise<ResearchSeries> {
  const where = scope === "africa" ? Object.keys(AFRICAN_ECONOMIES).join(";") : "all";
  const [meta, data] = await Promise.all([
    getJson(`${WB}/indicator/${encodeURIComponent(id)}?format=json`),
    getJson(
      `${WB}/country/${where}/indicator/${encodeURIComponent(id)}?format=json&per_page=20000&date=${MARKET_FIRST_YEAR}:${lastYear}`,
      40_000,
    ),
  ]);
  const about =
    Array.isArray(meta) && Array.isArray(meta[1]) ? (meta[1][0] as Json | undefined) : undefined;
  const [head, list] = Array.isArray(data) ? data : [];
  if (!about || !Array.isArray(list))
    throw new Error("The World Bank returned no figures for this record. Try another one.");
  const name = text(about["name"]) || id;
  return {
    record: {
      key: `wb:${id}`,
      source: "World Bank",
      collection: "World Development Indicators",
      name,
      about: researchAbout(text(about["sourceNote"])),
      unit: researchUnit(name),
    },
    sourceName: "World Bank · World Development Indicators",
    sourceUrl: `https://data.worldbank.org/indicator/${encodeURIComponent(id)}`,
    updated: text((head as Json | null)?.["lastupdated"]) || "Not stated",
    caution: researchAbout(text(about["sourceNote"])),
    scale: 1,
    observations: (list as Json[]).map((item) => ({
      code: text(item["countryiso3code"]),
      year: Number(item["date"]),
      value: typeof item["value"] === "number" ? item["value"] : null,
    })),
  };
}

async function imfSeries(id: string, lastYear: number): Promise<ResearchSeries> {
  const [all, data] = await Promise.all([
    imfIndicators(),
    getJson(`${IMF}/${encodeURIComponent(id)}`, 40_000),
  ]);
  const about = all[id];
  const values = (
    (data as Json | null)?.["values"] as
      Record<string, Record<string, Record<string, unknown>>> | undefined
  )?.[id];
  if (!about || !values)
    throw new Error("The IMF returned no figures for this record. Try another one.");
  const observations: ResearchSeries["observations"] = [];
  for (const [code, byYear] of Object.entries(values))
    for (const [year, value] of Object.entries(byYear ?? {}))
      observations.push({
        code,
        year: Number(year),
        value: typeof value === "number" ? value : null,
      });
  const collection = about.source || "IMF DataMapper";
  return {
    record: imfRecord(id, about),
    sourceName: `IMF · ${collection}`,
    sourceUrl: `https://www.imf.org/external/datamapper/${encodeURIComponent(id)}${about.dataset ? `@${encodeURIComponent(about.dataset)}` : ""}`,
    updated: about.updated.slice(0, 10) || "Not stated",
    caution:
      `${researchAbout(about.description)} Figures for ${lastYear} and other recent years may be IMF staff estimates; the IMF's forecasts for later years are not used.`.trim(),
    scale: researchScale(about.unit),
    observations,
  };
}

/** Fetches a researched record's figures and returns them as a chart dataset. */
export async function fetchMarketResearch(
  key: string,
  scope: ResearchScope,
): Promise<{ dataset: MarketDataset; negatives: number }> {
  const now = new Date();
  const lastYear = now.getUTCFullYear();
  const at = key.indexOf(":");
  const source = key.slice(0, at);
  const id = key.slice(at + 1);
  let series: ResearchSeries;
  let economies: Record<string, string>;
  try {
    [series, economies] = await Promise.all([
      source === "imf" ? imfSeries(id, lastYear) : worldBankSeries(id, scope, lastYear),
      economiesFor(scope),
    ]);
  } catch (e) {
    console.error("Research fetch failed", key, e);
    if (e instanceof Error && /^(The |Too few)/.test(e.message)) throw e;
    throw new Error(
      `${source === "imf" ? "The IMF" : "The World Bank"} data service did not answer. Try again in a minute.`,
    );
  }
  return researchDataset(series, economies, scope, now.toISOString().slice(0, 10));
}

export type VerifiedMacroBrief = {
  countryCode: string;
  countryName: string;
  indicatorId: string;
  indicatorName: string;
  unit: string;
  latestYear: number;
  latestValue: number;
  lookbackYear: number;
  lookbackValue: number;
  fiveYearChangePct: number;
  forecastYear: number;
  forecastValue: number;
  sourceName: string;
  sourceUrl: string;
};

const DATA_DESK_INDICATORS = [
  { id: "NY.GDP.MKTP.KD.ZG", name: "GDP Growth (Annual %)", unit: "%" },
  { id: "FP.CPI.TOTL.ZG", name: "Consumer Price Inflation (%)", unit: "%" },
  { id: "SL.UEM.TOTL.ZS", name: "Total Unemployment Rate (%)", unit: "%" },
  { id: "GC.DOD.TOTL.GD.ZS", name: "Central Government Debt (% of GDP)", unit: "%" },
] as const;

export async function buildVerifiedMacroBrief(
  countryCode = "KEN",
  indicatorIndex?: number,
): Promise<VerifiedMacroBrief> {
  const code = countryCode.trim().toUpperCase();
  const pick =
    indicatorIndex !== undefined
      ? DATA_DESK_INDICATORS[Math.abs(indicatorIndex) % DATA_DESK_INDICATORS.length]!
      : DATA_DESK_INDICATORS[new Date().getUTCDay() % DATA_DESK_INDICATORS.length]!;
  const currentYear = new Date().getUTCFullYear();
  const startYear = currentYear - 10;
  const payload = await getJson(
    `${WB}/country/${encodeURIComponent(code)}/indicator/${encodeURIComponent(pick.id)}?format=json&date=${startYear}:${currentYear}&per_page=30`,
    20_000,
  );
  const rawList = Array.isArray(payload) && Array.isArray(payload[1]) ? (payload[1] as Json[]) : [];
  const points = rawList
    .map((item) => ({
      year: Number(item["date"]),
      value: typeof item["value"] === "number" ? item["value"] : null,
      countryName: text((item["country"] as Json | undefined)?.["value"]),
    }))
    .filter((p): p is { year: number; value: number; countryName: string } =>
      Boolean(Number.isFinite(p.year) && p.value !== null && Number.isFinite(p.value)),
    )
    .sort((a, b) => a.year - b.year);

  if (points.length < 2) {
    throw new Error(`Not enough World Bank observations for ${code} (${pick.id}).`);
  }

  const latest = points[points.length - 1]!;
  const targetLookbackYear = latest.year - 5;
  const lookback = points.reduce((best, p) =>
    Math.abs(p.year - targetLookbackYear) < Math.abs(best.year - targetLookbackYear) ? p : best,
  );
  const spanYears = Math.max(1, latest.year - lookback.year);
  const annualSlope = (latest.value - lookback.value) / spanYears;
  const fiveYearChangePct =
    lookback.value !== 0
      ? Number((((latest.value - lookback.value) / Math.abs(lookback.value)) * 100).toFixed(1))
      : Number((latest.value - lookback.value).toFixed(1));
  const forecastYear = latest.year + 2;
  const forecastValue = Number((latest.value + annualSlope * 2).toFixed(2));

  return {
    countryCode: code,
    countryName: AFRICAN_ECONOMIES[code] ?? latest.countryName ?? code,
    indicatorId: pick.id,
    indicatorName: pick.name,
    unit: pick.unit,
    latestYear: latest.year,
    latestValue: Number(latest.value.toFixed(2)),
    lookbackYear: lookback.year,
    lookbackValue: Number(lookback.value.toFixed(2)),
    fiveYearChangePct,
    forecastYear,
    forecastValue,
    sourceName: "World Bank · World Development Indicators",
    sourceUrl: `https://data.worldbank.org/indicator/${encodeURIComponent(pick.id)}?locations=${encodeURIComponent(code)}`,
  };
}
