// Geography — a classification dimension of its own.
//
// Kenya, Africa and World are NEVER categories. They are geography values
// attached to a story alongside its pillar, so a Kenyan banking story files
// under African Business and stays findable by country.
//
// A story may carry more than one place (country, region, continent, world).
//
// Pure constants: safe to import from client and server.

export type GeoKind = "country" | "region" | "continent" | "world";

export type Place = {
  slug: string;
  label: string;
  kind: GeoKind;
  /** Region slug for countries. */
  region?: string;
  cues?: string[];
};

export const REGIONS: Place[] = [
  {
    slug: "east-africa",
    label: "East Africa",
    kind: "region",
    cues: ["east africa", "east african community", "eac"],
  },
  { slug: "west-africa", label: "West Africa", kind: "region", cues: ["west africa", "ecowas"] },
  { slug: "central-africa", label: "Central Africa", kind: "region", cues: ["central africa"] },
  {
    slug: "southern-africa",
    label: "Southern Africa",
    kind: "region",
    cues: ["southern africa", "sadc"],
  },
  {
    slug: "north-africa",
    label: "North Africa",
    kind: "region",
    cues: ["north africa", "maghreb"],
  },
];

const C = (slug: string, label: string, region: string, cues: string[] = []): Place => ({
  slug,
  label,
  kind: "country",
  region,
  cues: [label.toLowerCase(), ...cues],
});

export const COUNTRIES: Place[] = [
  // East Africa
  C("kenya", "Kenya", "east-africa", [
    "kenyan",
    "kenyans",
    "nairobi",
    "mombasa",
    "kisumu",
    "nakuru",
    "eldoret",
    "kra",
    "kenya revenue authority",
    "cbk",
    "central bank of kenya",
    "epra",
    "ketraco",
    "kplc",
    "kenya power",
    "kengen",
    "odpp",
    "dci",
    "eacc",
    "nse",
    "nairobi securities exchange",
    "safaricom",
    "m-pesa",
    "mpesa",
    "knbs",
    "ntsa",
    "matatu",
    "matatus",
    "kenya pipeline",
    "kpa",
    "kebs",
    "ruto",
    "gachagua",
    "mbadi",
    "nhif",
    "sha",
    "nssf",
    "helb",
    "equity bank",
    "kcb",
    "co-op bank",
    "ncba",
    "absa kenya",
    "eldoret",
    "thika",
    "kiambu",
    "machakos",
    "nyeri",
    "kakamega",
  ]),
  C("tanzania", "Tanzania", "east-africa", ["tanzanian", "dar es salaam", "dodoma"]),
  C("uganda", "Uganda", "east-africa", ["ugandan", "kampala"]),
  C("rwanda", "Rwanda", "east-africa", ["rwandan", "kigali"]),
  C("burundi", "Burundi", "east-africa", ["burundian", "bujumbura"]),
  C("south-sudan", "South Sudan", "east-africa", ["juba"]),
  C("ethiopia", "Ethiopia", "east-africa", ["ethiopian", "addis ababa"]),
  C("somalia", "Somalia", "east-africa", ["somali", "mogadishu"]),
  C("djibouti", "Djibouti", "east-africa"),
  C("eritrea", "Eritrea", "east-africa", ["asmara"]),
  C("sudan", "Sudan", "east-africa", ["khartoum"]),
  C("seychelles", "Seychelles", "east-africa"),
  C("mauritius", "Mauritius", "east-africa", ["port louis"]),
  C("madagascar", "Madagascar", "east-africa", ["antananarivo"]),
  C("comoros", "Comoros", "east-africa"),
  // West Africa
  C("nigeria", "Nigeria", "west-africa", [
    "nigerian",
    "nigerians",
    "lagos",
    "abuja",
    "dangote",
    "nnpc",
    "central bank of nigeria",
    "ngx",
    "naira",
    "tinubu",
  ]),
  C("ghana", "Ghana", "west-africa", ["ghanaian", "accra"]),
  C("senegal", "Senegal", "west-africa", ["senegalese", "dakar"]),
  C("cote-divoire", "Côte d'Ivoire", "west-africa", ["ivory coast", "ivorian", "abidjan"]),
  C("mali", "Mali", "west-africa", ["bamako"]),
  C("burkina-faso", "Burkina Faso", "west-africa", ["ouagadougou"]),
  C("niger", "Niger", "west-africa", ["niamey"]),
  C("guinea", "Guinea", "west-africa", ["conakry"]),
  C("guinea-bissau", "Guinea-Bissau", "west-africa"),
  C("sierra-leone", "Sierra Leone", "west-africa", ["freetown"]),
  C("liberia", "Liberia", "west-africa", ["monrovia"]),
  C("togo", "Togo", "west-africa", ["lome"]),
  C("benin", "Benin", "west-africa", ["cotonou"]),
  C("gambia", "The Gambia", "west-africa", ["gambia", "banjul"]),
  C("cape-verde", "Cape Verde", "west-africa", ["cabo verde"]),
  C("mauritania", "Mauritania", "west-africa", ["nouakchott"]),
  // Central Africa
  C("cameroon", "Cameroon", "central-africa", ["douala", "yaounde"]),
  C("drc", "DR Congo", "central-africa", ["democratic republic of congo", "kinshasa", "congolese"]),
  C("congo", "Republic of Congo", "central-africa", ["brazzaville"]),
  C("gabon", "Gabon", "central-africa", ["libreville"]),
  C("chad", "Chad", "central-africa", ["ndjamena"]),
  C("central-african-republic", "Central African Republic", "central-africa", ["bangui"]),
  C("equatorial-guinea", "Equatorial Guinea", "central-africa", ["malabo"]),
  C("sao-tome", "São Tomé and Príncipe", "central-africa", ["sao tome"]),
  // Southern Africa
  C("south-africa", "South Africa", "southern-africa", [
    "south african",
    "johannesburg",
    "cape town",
    "pretoria",
    "jse",
    "rand",
    "eskom",
    "sarb",
    "ramaphosa",
  ]),
  C("zambia", "Zambia", "southern-africa", ["zambian", "lusaka"]),
  C("zimbabwe", "Zimbabwe", "southern-africa", ["zimbabwean", "harare", "mthuli ncube"]),
  C("botswana", "Botswana", "southern-africa", ["gaborone"]),
  C("namibia", "Namibia", "southern-africa", ["windhoek"]),
  C("mozambique", "Mozambique", "southern-africa", ["maputo"]),
  C("angola", "Angola", "southern-africa", ["luanda"]),
  C("malawi", "Malawi", "southern-africa", ["lilongwe"]),
  C("lesotho", "Lesotho", "southern-africa", ["maseru"]),
  C("eswatini", "Eswatini", "southern-africa", ["swaziland"]),
  // North Africa
  C("egypt", "Egypt", "north-africa", ["egyptian", "cairo"]),
  C("morocco", "Morocco", "north-africa", ["moroccan", "casablanca", "rabat"]),
  C("algeria", "Algeria", "north-africa", ["algiers"]),
  C("tunisia", "Tunisia", "north-africa", ["tunis"]),
  C("libya", "Libya", "north-africa", ["tripoli"]),
];

export const CONTINENTAL: Place[] = [
  {
    slug: "africa",
    label: "Africa",
    kind: "continent",
    cues: ["africa", "african", "continental", "pan-african", "afcfta"],
  },
];

export const WORLD: Place = {
  slug: "world",
  label: "World",
  kind: "world",
  cues: [
    "united states",
    "washington",
    "federal reserve",
    "china",
    "europe",
    "european union",
    "united kingdom",
    "india",
    "global markets",
    "imf",
    "world bank",
    "opec",
  ],
};

export const PLACES: Place[] = [...COUNTRIES, ...REGIONS, ...CONTINENTAL, WORLD];

const PLACE_BY_SLUG = new Map(PLACES.map((p) => [p.slug, p]));

const PLACE_ALIASES: Record<string, string> = {
  global: "world",
  international: "world",
  "rest of the world": "world",
  "ivory coast": "cote-divoire",
  "cabo verde": "cape-verde",
  "democratic republic of congo": "drc",
  swaziland: "eswatini",
  "east african community": "east-africa",
  eac: "east-africa",
  ecowas: "west-africa",
  sadc: "southern-africa",
};

export function placeLabel(slug: string): string {
  return PLACE_BY_SLUG.get(slug)?.label ?? slug;
}

export function isValidPlace(slug: string | null | undefined): boolean {
  return !!slug && PLACE_BY_SLUG.has(slug);
}

export function normalizePlace(input: string | null | undefined): string | null {
  if (!input) return null;
  const key = String(input).trim().toLowerCase();
  if (PLACE_BY_SLUG.has(key)) return key;
  const dashed = key.replace(/\s+/g, "-");
  if (PLACE_BY_SLUG.has(dashed)) return dashed;
  if (PLACE_ALIASES[key]) return PLACE_ALIASES[key]!;
  const byLabel = PLACES.find((p) => p.label.toLowerCase() === key);
  return byLabel ? byLabel.slug : null;
}

export function normalizePlaces(
  list: Array<string | null | undefined> | null | undefined,
): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const item of list) {
    const p = normalizePlace(item);
    if (p) out.add(p);
  }
  return Array.from(out).slice(0, 5);
}

export function regionOf(countrySlug: string): string | null {
  return PLACE_BY_SLUG.get(countrySlug)?.region ?? null;
}

/** Legacy `geo_scope` value -> geography list. */
export function placesFromGeoScope(scope: string | null | undefined): string[] {
  switch (scope) {
    case "kenya":
      return ["kenya", "east-africa", "africa"];
    case "east-africa":
      return ["east-africa", "africa"];
    case "africa":
      return ["africa"];
    case "global":
      return ["world"];
    default:
      return [];
  }
}

/** Best-fit legacy scope for a geography list, so `geo_scope` stays in step. */
export function geoScopeFromPlaces(
  places: string[],
): "kenya" | "east-africa" | "africa" | "global" {
  if (places.includes("kenya")) return "kenya";
  if (places.some((p) => regionOf(p) === "east-africa") || places.includes("east-africa"))
    return "east-africa";
  if (places.includes("africa") || places.some((p) => !!regionOf(p))) return "africa";
  return "global";
}

/** Deterministic place detection from article text. Cheap, no AI. */
export function detectPlaces(text: string, limit = 3): string[] {
  // Normalise punctuation and line breaks to spaces so "(KRA)" or a cue at
  // the start of a new paragraph still matches; cues match whole words
  // (optionally possessive or plural) so "kra" never matches "krakow".
  const norm = (v: string) =>
    ` ${v
      .toLowerCase()
      .replace(/[’']s\b/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()} `;
  const hay = norm(String(text ?? ""));
  const scored: Array<{ slug: string; score: number }> = [];
  for (const place of PLACES) {
    let score = 0;
    for (const raw of place.cues ?? []) {
      const cue = norm(raw).trim();
      if (!cue) continue;
      if (hay.includes(` ${cue} `) || hay.includes(` ${cue}s `)) score += cue.includes(" ") ? 3 : 2;
    }
    if (score > 0)
      scored.push({ slug: place.slug, score: place.kind === "country" ? score + 1 : score });
  }
  scored.sort((a, b) => b.score - a.score);
  const out: string[] = [];
  for (const s of scored) {
    if (out.length >= limit) break;
    out.push(s.slug);
    const region = regionOf(s.slug);
    if (region && !out.includes(region) && out.length < limit) out.push(region);
  }
  if (
    out.length &&
    out.some((s) => regionOf(s) || REGIONS.some((r) => r.slug === s)) &&
    !out.includes("africa") &&
    out.length < limit
  ) {
    out.push("africa");
  }
  return out;
}

/** Card label when no specific country can be named (tier 1, global, multi-country stories). */
export const WORLD_NEWS_LABEL = "World News";

/**
 * Country printed on picture posts. House rule: name the country the news
 * originates in or is about; where no specific country can be named, the
 * card reads WORLD NEWS. Explicit country geography wins, then the story's own
 * words; never the legacy `geo_scope` default, which is "kenya" for every row.
 */
/**
 * Remove dual-currency conversion notes ("Conversions use the Central Bank of
 * Kenya's rate...") so the house KSh footnote never makes a story Kenyan.
 */
export function stripConversionNotes(text: string): string {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .filter(
      (s) =>
        !/\b(conversions?|converted|exchange rates?|indicative rates?|per (us )?dollar|per rand|shilling conversion)\b/i.test(
          s,
        ),
    )
    .join(" ");
}

export function cardCountryLabel(post: {
  geographies?: string[] | null;
  title?: string | null;
  excerpt?: string | null;
  body?: string | null;
}): string {
  const geos = Array.isArray(post.geographies) ? post.geographies : [];
  const explicit = geos.find((s) => COUNTRIES.some((c) => c.slug === s));
  if (explicit) return placeLabel(explicit);
  const isCountry = (s: string) => COUNTRIES.some((c) => c.slug === s);
  // Headline first (where the story happens), then standfirst, then the
  // opening of the body. The "KSh" dual-currency figure is never a cue.
  const titleCountries = detectPlaces(stripConversionNotes(String(post.title ?? "")), 6).filter(
    isCountry,
  );
  // Several countries named in the headline: no single country can be named.
  if (titleCountries.length > 1) return WORLD_NEWS_LABEL;
  for (const text of [
    post.title,
    `${post.title ?? ""} ${post.excerpt ?? ""}`,
    String(post.body ?? "").slice(0, 2000),
  ]) {
    const country = detectPlaces(stripConversionNotes(String(text ?? "")), 5).find(isCountry);
    if (country) return placeLabel(country);
  }
  return WORLD_NEWS_LABEL;
}
