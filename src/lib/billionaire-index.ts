// Mwenendo Billionaire Index: the rules for which names appear and how figures read.
// Browser-safe. Figures are US dollars in millions, exactly as the public ranking reports them.

export type IndexRegion = "north" | "west" | "east" | "southern" | "central";

export const INDEX_REGIONS: Array<{ slug: IndexRegion; label: string }> = [
  { slug: "east", label: "East Africa" },
  { slug: "west", label: "West Africa" },
  { slug: "southern", label: "Southern Africa" },
  { slug: "north", label: "North Africa" },
  { slug: "central", label: "Central Africa" },
];

const BY_REGION: Record<IndexRegion, string[]> = {
  north: ["Algeria", "Egypt", "Libya", "Morocco", "Sudan", "Tunisia", "Mauritania"],
  west: [
    "Benin",
    "Burkina Faso",
    "Cape Verde",
    "Ivory Coast",
    "Gambia",
    "Ghana",
    "Guinea",
    "Guinea-Bissau",
    "Liberia",
    "Mali",
    "Niger",
    "Nigeria",
    "Senegal",
    "Sierra Leone",
    "Togo",
  ],
  east: [
    "Burundi",
    "Comoros",
    "Djibouti",
    "Eritrea",
    "Ethiopia",
    "Kenya",
    "Madagascar",
    "Mauritius",
    "Rwanda",
    "Seychelles",
    "Somalia",
    "South Sudan",
    "Tanzania",
    "Uganda",
  ],
  southern: [
    "Angola",
    "Botswana",
    "Eswatini",
    "Lesotho",
    "Malawi",
    "Mozambique",
    "Namibia",
    "South Africa",
    "Zambia",
    "Zimbabwe",
  ],
  central: [
    "Cameroon",
    "Central African Republic",
    "Chad",
    "Republic of the Congo",
    "Democratic Republic of the Congo",
    "Equatorial Guinea",
    "Gabon",
    "Sao Tome and Principe",
  ],
};

/** Spellings the rankings use that differ from the name Mwenendo prints. */
const ALIASES: Record<string, string> = {
  swaziland: "Eswatini",
  "cote d'ivoire": "Ivory Coast",
  "cabo verde": "Cape Verde",
  congo: "Republic of the Congo",
  "dr congo": "Democratic Republic of the Congo",
  "democratic republic of congo": "Democratic Republic of the Congo",
  "the gambia": "Gambia",
};

const tidy = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const COUNTRY: Map<string, { country: string; region: IndexRegion }> = new Map(
  (Object.entries(BY_REGION) as Array<[IndexRegion, string[]]>).flatMap(([region, names]) =>
    names.map((country) => [tidy(country), { country, region }] as const),
  ),
);

/** The African country and region for a citizenship as a ranking prints it, or null when it is not African. */
export function africanCountry(raw: unknown): { country: string; region: IndexRegion } | null {
  if (typeof raw !== "string") return null;
  // "Eswatini (Swaziland)" carries an older name in brackets.
  const name = tidy(raw.replace(/\s*\(.*?\)\s*/g, " "));
  if (!name) return null;
  const alias = ALIASES[name];
  return COUNTRY.get(alias ? tidy(alias) : name) ?? null;
}

export interface IndexEntry {
  slug: string;
  name: string;
  country: string;
  region: IndexRegion;
  africaRank: number;
  worldRank: number | null;
  netWorthMusd: number;
  prevWorthMusd: number | null;
  wealthSource: string;
  industry: string;
  sourceUpdatedAt: string | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const capitalise = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * The African names in a public ranking list, richest first, ranked 1, 2, 3 within Africa.
 * A row with no usable name, address or net worth is left out, never shown as zero.
 */
export function pickAfricans(list: unknown): IndexEntry[] {
  if (!Array.isArray(list)) return [];
  const rows: Array<Omit<IndexEntry, "africaRank">> = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const p = item as Record<string, unknown>;
    const place = africanCountry(p["countryOfCitizenship"]);
    if (!place) continue;
    const slug = typeof p["uri"] === "string" ? p["uri"].trim().toLowerCase() : "";
    const name =
      typeof p["personName"] === "string" ? p["personName"].replace(/\s+/g, " ").trim() : "";
    const worth = num(p["finalWorth"]);
    if (
      !/^[a-z0-9][a-z0-9-]{1,120}$/.test(slug) ||
      !name ||
      worth === null ||
      worth <= 0 ||
      seen.has(slug)
    )
      continue;
    seen.add(slug);
    const industries = Array.isArray(p["industries"]) ? p["industries"] : [];
    const stamp = num(p["timestamp"]);
    rows.push({
      slug,
      name,
      country: place.country,
      region: place.region,
      worldRank: num(p["rank"]),
      netWorthMusd: worth,
      prevWorthMusd: num(p["estWorthPrev"]),
      wealthSource: capitalise(
        typeof p["source"] === "string" ? p["source"].replace(/\s+/g, " ").trim() : "",
      ),
      industry: typeof industries[0] === "string" ? industries[0].trim() : "",
      sourceUpdatedAt: stamp ? new Date(stamp).toISOString() : null,
    });
  }
  rows.sort((a, b) => b.netWorthMusd - a.netWorthMusd);
  return rows.map((row, i) => ({ ...row, africaRank: i + 1 }));
}

/** At most two decimal places, with trailing zeros dropped. */
const short = (n: number) => String(Number(n.toFixed(2)));

/** US$ millions as house notation: $53.89B, $950M. */
export function formatWorth(musd: number): string {
  const v = Math.abs(musd);
  return v >= 1000 ? `$${short(v / 1000)}B` : `$${short(v)}M`;
}

export interface DayChange {
  direction: "up" | "down";
  amount: string;
  percent: string;
}

/** The move since the previous close, or null when there is none to report. */
export function dayChange(
  entry: Pick<IndexEntry, "netWorthMusd" | "prevWorthMusd">,
): DayChange | null {
  const prev = entry.prevWorthMusd;
  if (prev === null || prev <= 0) return null;
  const diff = entry.netWorthMusd - prev;
  // Rounding noise in the source is not a move.
  if (Math.abs(diff) < 0.1) return null;
  const sign = diff > 0 ? "+" : "-";
  return {
    direction: diff > 0 ? "up" : "down",
    amount: `${sign}${formatWorth(diff)}`,
    percent: `${sign}${short(Math.abs((diff / prev) * 100))}%`,
  };
}

export interface BillionaireIndexResult {
  entries: IndexEntry[];
  updatedAt: string | null;
  unavailable: boolean;
}
