/**
 * Editorial relevance gate for the writing desk.
 *
 * Mwenendo's limited publishing capacity goes to fresh Kenyan and African
 * commercial developments: companies, markets, entrepreneurs and wealth.
 * Global wire copy only earns a slot when it carries a clear African reader
 * angle. These helpers are deterministic, so they cost nothing to run.
 */

import { COUNTRIES, REGIONS, CONTINENTAL } from "@/lib/news-geography";

const AFRICAN_CUES: string[] = [
  ...CONTINENTAL.flatMap((p) => p.cues ?? []),
  ...REGIONS.flatMap((p) => p.cues ?? []),
  ...COUNTRIES.flatMap((p) => p.cues ?? []),
  "afdb",
  "afreximbank",
  "nse",
  "nairobi securities exchange",
  "jse",
  "ngx",
  "shilling",
  "naira",
  "cedi",
  "rand",
  "birr",
  "sub-saharan",
];

const AFRICAN_REGION_CODES = new Set([
  "ke",
  "kenya",
  "af",
  "africa",
  "ea",
  "east africa",
  "east-africa",
  "west africa",
  "west-africa",
  "southern africa",
  "southern-africa",
  "north africa",
  "north-africa",
  "central africa",
  "central-africa",
]);

/** True when the region label on a lead already places it in Africa. */
export function isAfricanRegion(region: string | null | undefined): boolean {
  const raw = String(region ?? "")
    .toLowerCase()
    .trim();
  if (!raw) return false;
  return raw
    .split(/[;,/]+/)
    .map((part) => part.trim())
    .some(
      (part) => AFRICAN_REGION_CODES.has(part) || AFRICAN_CUES.some((cue) => part.includes(cue)),
    );
}

/**
 * Does this text give an African reader a reason to care? Either it is about
 * Africa, or it names an African market, currency, country or institution.
 */
export function hasAfricanAngle(text: string): boolean {
  const hay = ` ${String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")} `;
  return AFRICAN_CUES.some((cue) => hay.includes(` ${cue}`));
}

/**
 * Generic global macro themes that keep arriving as near-identical explainers:
 * bond yields, Treasury yields, the dollar, stock-bond correlation and so on.
 * Each theme collapses to a single key so the desk is offered one task, not six.
 */
const MACRO_THEMES: Array<{ key: string; cues: string[] }> = [
  {
    key: "macro-bonds-yields",
    cues: [
      "bond yield",
      "bond price",
      "treasury yield",
      "treasuries",
      "government bonds",
      "yield curve",
      "10-year",
      "correlation between bonds",
      "bonds and stocks",
      "stocks and bonds",
    ],
  },
  {
    key: "macro-dollar-fx",
    cues: [
      "the dollar",
      "dollar index",
      "euro's expense",
      "greenback",
      "currency markets",
      "dollar rise",
      "dollar fall",
    ],
  },
  {
    key: "macro-rates",
    cues: [
      "interest rate decision",
      "rate cut",
      "rate hike",
      "federal reserve",
      "fed officials",
      "ecb",
      "bank of england",
      "monetary policy meeting",
    ],
  },
  {
    key: "macro-equities",
    cues: [
      "shares inch",
      "stocks close",
      "wall street",
      "nasdaq",
      "s&p 500",
      "ftse",
      "nikkei",
      "shares rise",
      "shares fall",
      "stock futures",
    ],
  },
  { key: "macro-oil", cues: ["oil prices", "crude prices", "brent", "wti", "opec+"] },
  { key: "macro-gold", cues: ["gold prices", "bullion", "safe haven"] },
];

/**
 * A canonical theme key for generic global macro copy, or null when the item
 * is a specific development rather than a recurring market wrap.
 */
export function macroThemeKey(text: string): string | null {
  const hay = ` ${String(text ?? "").toLowerCase()} `;
  for (const theme of MACRO_THEMES) {
    if (theme.cues.some((cue) => hay.includes(cue))) return theme.key;
  }
  return null;
}

export type DeskRelevance = { keep: boolean; reason: string };

/**
 * The writing-desk gate. Keeps African commercial developments, keeps global
 * stories that carry an explicit African angle, drops everything else.
 */
export function deskRelevance(input: {
  title: string;
  summary?: string | null;
  angle?: string | null;
  region?: string | null;
}): DeskRelevance {
  const text = [input.title, input.summary ?? "", input.angle ?? ""].join(" ");
  if (isAfricanRegion(input.region) || hasAfricanAngle(text)) {
    return { keep: true, reason: "African development or clear African angle" };
  }
  const macro = macroThemeKey(text);
  if (macro)
    return {
      keep: false,
      reason: `generic global ${macro.replace("macro-", "")} copy with no African angle`,
    };
  return { keep: false, reason: "no Kenyan or African reader angle" };
}
