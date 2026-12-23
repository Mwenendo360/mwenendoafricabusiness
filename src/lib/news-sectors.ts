// Sector / industry — a classification dimension of its own.
//
// A sector is NEVER a main category and never a subcategory. It answers:
// which industry or business area does this story concern? A story can carry
// more than one sector.
//
// Pure constants: safe to import from client and server.

export type Sector = {
  slug: string;
  label: string;
  cues: string[];
};

export const SECTORS: Sector[] = [
  {
    slug: "banking",
    label: "Banking",
    cues: ["bank", "lender", "loan book", "deposits", "branch network", "microfinance", "sacco"],
  },
  {
    slug: "insurance",
    label: "Insurance",
    cues: ["insurer", "insurance", "premiums", "underwriting", "claims", "reinsurance"],
  },
  {
    slug: "fintech",
    label: "Fintech",
    cues: ["fintech", "digital lender", "payments platform", "wallet", "neobank", "mobile money"],
  },
  {
    slug: "financial-services",
    label: "Financial Services",
    cues: ["asset manager", "wealth management", "brokerage", "payments company", "remittance"],
  },
  {
    slug: "real-estate",
    label: "Real Estate & Property",
    cues: ["real estate", "property", "developer", "office space", "rental", "land prices"],
  },
  {
    slug: "construction",
    label: "Construction",
    cues: ["construction", "contractor", "civil works", "building project"],
  },
  {
    slug: "agriculture",
    label: "Agriculture",
    cues: ["farmer", "crop", "harvest", "maize", "tea", "coffee", "livestock", "fertiliser"],
  },
  {
    slug: "agribusiness",
    label: "Agribusiness",
    cues: ["agro-processing", "agribusiness", "horticulture exports", "value addition farm"],
  },
  {
    slug: "energy",
    label: "Energy",
    cues: ["electricity", "power", "geothermal", "solar", "grid", "tariff", "kplc", "epra"],
  },
  {
    slug: "oil-gas",
    label: "Oil & Gas",
    cues: ["crude", "petroleum", "refinery", "lpg", "fuel prices", "gas field"],
  },
  {
    slug: "mining",
    label: "Mining",
    cues: ["mining", "mineral", "exploration licence", "quarry", "gold mine", "titanium"],
  },
  {
    slug: "manufacturing",
    label: "Manufacturing",
    cues: ["factory", "plant", "production line", "assembly", "industrial park"],
  },
  {
    slug: "telecommunications",
    label: "Telecommunications",
    cues: ["telco", "mobile operator", "network", "spectrum", "fibre", "subscribers"],
  },
  {
    slug: "technology",
    label: "Technology",
    cues: [
      "software",
      "platform",
      "cloud",
      "data centre",
      "app",
      "cybersecurity",
      "digital service",
    ],
  },
  {
    slug: "artificial-intelligence",
    label: "Artificial Intelligence",
    cues: ["artificial intelligence", "machine learning", "ai model", "automation"],
  },
  {
    slug: "healthcare",
    label: "Healthcare",
    cues: ["hospital", "clinic", "patients", "health scheme", "medical"],
  },
  {
    slug: "pharmaceuticals",
    label: "Pharmaceuticals",
    cues: ["pharmaceutical", "drug", "vaccine", "medicine supply"],
  },
  {
    slug: "education",
    label: "Education",
    cues: ["school", "university", "students", "edtech", "tuition", "curriculum"],
  },
  {
    slug: "retail",
    label: "Retail",
    cues: ["supermarket", "retail chain", "shoppers", "store", "fmcg"],
  },
  { slug: "tourism", label: "Tourism", cues: ["tourism", "visitor arrivals", "safari", "travel"] },
  {
    slug: "hospitality",
    label: "Hospitality",
    cues: ["hotel", "lodge", "restaurant", "hospitality group"],
  },
  {
    slug: "transport",
    label: "Transport",
    cues: ["transport", "matatu", "railway", "sgr", "bus", "road users"],
  },
  {
    slug: "logistics",
    label: "Logistics",
    cues: ["logistics", "freight", "port", "cargo", "warehouse", "shipping"],
  },
  {
    slug: "aviation",
    label: "Aviation",
    cues: ["airline", "airport", "aircraft", "flights", "passenger numbers"],
  },
  {
    slug: "automotive",
    label: "Automotive",
    cues: ["vehicle", "car", "dealership", "electric vehicle", "motorbike"],
  },
  {
    slug: "media",
    label: "Media",
    cues: ["media house", "broadcaster", "newspaper", "advertising"],
  },
  {
    slug: "entertainment",
    label: "Entertainment",
    cues: ["film", "music industry", "streaming", "concert", "creative economy"],
  },
  {
    slug: "infrastructure",
    label: "Infrastructure",
    cues: ["infrastructure", "road project", "dam", "pipeline", "transmission line"],
  },
  {
    slug: "consumer-goods",
    label: "Consumer Goods",
    cues: ["consumer goods", "packaged foods", "beverages", "household products"],
  },
  {
    slug: "public-sector",
    label: "Public Sector",
    cues: ["ministry", "state corporation", "county government", "parastatal"],
  },
  {
    slug: "trade",
    label: "Trade",
    cues: [
      "trade deal",
      "tariff",
      "customs",
      "import duty",
      "export market",
      "cross-border trade",
      "trade balance",
    ],
  },
];

const SECTOR_BY_SLUG = new Map(SECTORS.map((s) => [s.slug, s]));

const SECTOR_ALIASES: Record<string, string> = {
  bank: "banking",
  banks: "banking",
  finance: "financial-services",
  "financial services": "financial-services",
  property: "real-estate",
  housing: "real-estate",
  "real estate": "real-estate",
  agri: "agriculture",
  farming: "agriculture",
  power: "energy",
  electricity: "energy",
  petroleum: "oil-gas",
  "oil and gas": "oil-gas",
  telecom: "telecommunications",
  telecoms: "telecommunications",
  tech: "technology",
  ict: "technology",
  ai: "artificial-intelligence",
  health: "healthcare",
  pharma: "pharmaceuticals",
  shops: "retail",
  travel: "tourism",
  hotels: "hospitality",
  freight: "logistics",
  airlines: "aviation",
  cars: "automotive",
  government: "public-sector",
  state: "public-sector",
};

export function sectorLabel(slug: string): string {
  return SECTOR_BY_SLUG.get(slug)?.label ?? slug;
}

export function isValidSector(slug: string | null | undefined): boolean {
  return !!slug && SECTOR_BY_SLUG.has(slug);
}

export function normalizeSector(input: string | null | undefined): string | null {
  if (!input) return null;
  const key = String(input).trim().toLowerCase().replace(/\s+/g, " ");
  if (SECTOR_BY_SLUG.has(key)) return key;
  const dashed = key.replace(/\s+/g, "-");
  if (SECTOR_BY_SLUG.has(dashed)) return dashed;
  return SECTOR_ALIASES[key] ?? null;
}

export function normalizeSectors(
  list: Array<string | null | undefined> | null | undefined,
): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const item of list) {
    const s = normalizeSector(item);
    if (s) out.add(s);
  }
  return Array.from(out).slice(0, 4);
}

/** Deterministic sector detection from article text. Cheap, no AI. */
export function detectSectors(text: string, limit = 2): string[] {
  const hay = ` ${String(text ?? "").toLowerCase()} `;
  const scored: Array<{ slug: string; score: number }> = [];
  for (const sector of SECTORS) {
    let score = 0;
    for (const cue of sector.cues) if (hay.includes(` ${cue}`)) score += cue.includes(" ") ? 2 : 1;
    if (score > 0) scored.push({ slug: sector.slug, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.slug);
}
