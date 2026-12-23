// Topics an editor can start an animated chart from. Each one names a World
// Bank series, so the figures are fetched from the public source, never typed
// or generated. Browser-safe: the studio lists these and the server fetches them.
import { marketDatasetSchema, type MarketDataset, type MarketUnit } from "./market-race";

export type MarketTopic = {
  id: string;
  label: string;
  title: string;
  metric: string;
  indicator: string;
  unit: MarketUnit;
  caution: string;
};

export const MARKET_TOPICS: MarketTopic[] = [
  {
    id: "gdp",
    label: "Size of the economy (GDP)",
    title: "Africa’s largest economies",
    metric: "Nominal GDP, current US Dollars",
    indicator: "NY.GDP.MKTP.CD",
    unit: "usd",
    caution: "Current US Dollars: exchange rates, inflation and GDP revisions affect rankings.",
  },
  {
    id: "gdp-per-person",
    label: "Income per person (GDP per capita)",
    title: "Africa’s richest economies per person",
    metric: "GDP per capita, current US Dollars",
    indicator: "NY.GDP.PCAP.CD",
    unit: "usd",
    caution: "An average per resident in current US Dollars, not a measure of household income.",
  },
  {
    id: "population",
    label: "Population",
    title: "Africa’s most populous countries",
    metric: "Total population",
    indicator: "SP.POP.TOTL",
    unit: "number",
    caution: "Mid-year estimates of all residents.",
  },
  {
    id: "exports",
    label: "Exports of goods and services",
    title: "Africa’s biggest exporters",
    metric: "Exports of goods and services, current US Dollars",
    indicator: "NE.EXP.GNFS.CD",
    unit: "usd",
    caution: "Current US Dollars: commodity prices and exchange rates move the rankings.",
  },
  {
    id: "remittances",
    label: "Money sent home (remittances)",
    title: "Where Africa’s diaspora sends the most money",
    metric: "Personal remittances received, current US Dollars",
    indicator: "BX.TRF.PWKR.CD.DT",
    unit: "usd",
    caution: "Recorded transfers only; money sent through informal channels is not counted.",
  },
  {
    id: "external-debt",
    label: "External debt",
    title: "Africa’s biggest external debts",
    metric: "External debt stocks, current US Dollars",
    indicator: "DT.DOD.DECT.CD",
    unit: "usd",
    caution:
      "Debt owed to non-residents, public and private; high-income economies are not reported in this series.",
  },
  {
    id: "reserves",
    label: "Foreign reserves",
    title: "Africa’s largest foreign reserves",
    metric: "Total reserves including gold, current US Dollars",
    indicator: "FI.RES.TOTL.CD",
    unit: "usd",
    caution: "Gold is valued at year-end London prices.",
  },
  {
    id: "mobile",
    label: "Mobile phone subscriptions",
    title: "Africa’s biggest mobile markets",
    metric: "Mobile cellular subscriptions",
    indicator: "IT.CEL.SETS",
    unit: "number",
    caution: "Subscriptions, not people: one person may hold several lines.",
  },
  {
    id: "internet",
    label: "People using the internet",
    title: "Africa’s most connected countries",
    metric: "Individuals using the internet, share of population",
    indicator: "IT.NET.USER.ZS",
    unit: "percent",
    caution: "Survey-based estimates of people who used the internet in the last three months.",
  },
  {
    id: "electricity",
    label: "Access to electricity",
    title: "Where most Africans have electricity",
    metric: "Access to electricity, share of population",
    indicator: "EG.ELC.ACCS.ZS",
    unit: "percent",
    caution: "Share of the population with access, from household surveys and modelled estimates.",
  },
];

export const marketTopic = (id: string) => MARKET_TOPICS.find((t) => t.id === id) ?? null;

/** African economies by World Bank country code, under the names Mwenendo uses. */
export const AFRICAN_ECONOMIES: Record<string, string> = {
  AGO: "Angola",
  BDI: "Burundi",
  BEN: "Benin",
  BFA: "Burkina Faso",
  BWA: "Botswana",
  CAF: "Central African Republic",
  CIV: "Côte d’Ivoire",
  CMR: "Cameroon",
  COD: "DR Congo",
  COG: "Republic of Congo",
  COM: "Comoros",
  CPV: "Cabo Verde",
  DJI: "Djibouti",
  DZA: "Algeria",
  EGY: "Egypt",
  ERI: "Eritrea",
  ETH: "Ethiopia",
  GAB: "Gabon",
  GHA: "Ghana",
  GIN: "Guinea",
  GMB: "The Gambia",
  GNB: "Guinea-Bissau",
  GNQ: "Equatorial Guinea",
  KEN: "Kenya",
  LBR: "Liberia",
  LBY: "Libya",
  LSO: "Lesotho",
  MAR: "Morocco",
  MDG: "Madagascar",
  MLI: "Mali",
  MOZ: "Mozambique",
  MRT: "Mauritania",
  MUS: "Mauritius",
  MWI: "Malawi",
  NAM: "Namibia",
  NER: "Niger",
  NGA: "Nigeria",
  RWA: "Rwanda",
  SDN: "Sudan",
  SEN: "Senegal",
  SLE: "Sierra Leone",
  SOM: "Somalia",
  SSD: "South Sudan",
  STP: "Sao Tome and Principe",
  SWZ: "Eswatini",
  SYC: "Seychelles",
  TCD: "Chad",
  TGO: "Togo",
  TUN: "Tunisia",
  TZA: "Tanzania",
  UGA: "Uganda",
  ZAF: "South Africa",
  ZMB: "Zambia",
  ZWE: "Zimbabwe",
};

export const MARKET_FIRST_YEAR = 2000;
/** A year needs this many reporting economies to be charted, so a ranking is never drawn from a handful. */
export const MARKET_MIN_ECONOMIES = 10;

/** Keeps only the years enough economies report, so a ranking is never drawn from a handful of them. */
export function wellReportedRows(rows: MarketDataset["rows"]): MarketDataset["rows"] {
  const perYear = new Map<number, number>();
  for (const row of rows) perYear.set(row.year, (perYear.get(row.year) ?? 0) + 1);
  const most = Math.max(0, ...perYear.values());
  const need = Math.max(MARKET_MIN_ECONOMIES, Math.ceil(most * 0.6));
  return rows
    .filter((r) => (perYear.get(r.year) ?? 0) >= need)
    .sort((a, b) => a.year - b.year || a.country.localeCompare(b.country));
}

export function worldBankUrl(topic: MarketTopic, lastYear: number): string {
  return `https://api.worldbank.org/v2/country/${Object.keys(AFRICAN_ECONOMIES).join(";")}/indicator/${topic.indicator}?format=json&per_page=5000&date=${MARKET_FIRST_YEAR}:${lastYear}`;
}

/**
 * Turns the World Bank's answer into a chart dataset. Only reported
 * observations are kept: a missing figure is left out, never set to zero, and
 * years reported by too few economies (usually the newest) are dropped.
 */
export function worldBankDataset(
  topic: MarketTopic,
  payload: unknown,
  today: string,
): MarketDataset {
  const [meta, list] = Array.isArray(payload) ? payload : [];
  if (!Array.isArray(list))
    throw new Error("The World Bank returned no figures for this topic. Try again shortly.");
  const rows: MarketDataset["rows"] = [];
  for (const item of list as Record<string, unknown>[]) {
    const code = String(item["countryiso3code"] ?? "");
    const country = AFRICAN_ECONOMIES[code];
    const year = Number(item["date"]);
    const value = item["value"];
    if (
      !country ||
      !Number.isInteger(year) ||
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < 0
    )
      continue;
    rows.push({ year, country, code, value });
  }
  const kept = wellReportedRows(rows);
  const years = [...new Set(kept.map((r) => r.year))];
  if (years.length < 2)
    throw new Error("Too few African economies report this series to chart it over time.");
  const economies = new Set(kept.map((r) => r.country)).size;
  const updated =
    typeof (meta as Record<string, unknown> | null)?.["lastupdated"] === "string"
      ? String((meta as Record<string, unknown>)["lastupdated"])
      : "Not stated";
  return marketDatasetSchema.parse({
    title: topic.title,
    metric: topic.metric,
    unit: topic.unit,
    sourceName: "World Bank · World Development Indicators",
    sourceUrl: `https://data.worldbank.org/indicator/${topic.indicator}`,
    sourceUpdated: updated,
    capturedAt: today,
    note: `${topic.caution} Missing observations are excluded, never treated as zero. Movement between years is visual interpolation, not additional observations. ${economies} African economies covered, ${years[0]} to ${years.at(-1)}.`,
    rows: kept,
  });
}
