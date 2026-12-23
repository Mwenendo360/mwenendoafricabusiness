// Canonical Mwenendo editorial architecture.
//
// Mwenendo is an independent African business publication. The masthead has
// exactly six editorial pillars, and nothing else:
//
//   AFRICAN BUSINESS | AFRICAN MARKETS | AFRICAN ECONOMY |
//   AFRICAN ENTREPRENEURS | AFRICAN BILLIONAIRES |
//   AFRICAN CURRENT AFFAIRS
//
// Four strictly separate classification dimensions:
//   1. CATEGORY   (this file)          — what the story is primarily about.
//   2. SUBCATEGORY (news-taxonomy.ts)  — what specific type of story it is.
//   3. SECTOR     (news-sectors.ts)    — which industry it concerns.
//   4. GEOGRAPHY  (news-geography.ts)  — where it happens / who it affects.
//
// Geography is NEVER a category. Kenya, Africa and World are geography values
// carried alongside the pillar, so a Kenyan banking story files under African
// Business and stays findable by country.
//
// Formats (news-placement.ts) and franchises (news-franchises.ts) are layered
// on top and never replace the pillar.

export type NewsCategory = {
  slug: string; // canonical slug stored in DB
  label: string; // user-facing label
  shortLabel: string; // compact label for navigation and cards
  blurb: string; // reader-facing promise, used on category pages
  primary: boolean; // exposed in the primary navigation
  /** Retained for compatibility. No category is geographic any more. */
  geographic?: boolean;
  aliases: string[]; // alternate spellings that normalize to `slug`
};

export const NEWS_CATEGORIES: NewsCategory[] = [
  {
    slug: "african-business",
    label: "Corporate Watch",
    shortLabel: "Corporate Watch",
    blurb: "Companies, industries, deals and corporate activity across Africa.",
    primary: true,
    aliases: [
      "african business",
      "african-business",
      "business",
      "africa business",
      "africa-business",
      "kenya business",
      "kenya-business",
      "kenyan business",
      "local business",
      "business news",
      "companies",
      "company",
      "corporate",
      "corporates",
      "industry",
      "industries",
      "sector",
      "brands",
      "brand",
      "manufacturing",
      "retail",
      "fmcg",
      "airlines",
      "aviation",
      "telco",
      "telecoms",
      "telecommunications",
      "logistics",
      "transport",
      "agribusiness",
      "agriculture",
      "energy",
      "mining",
      "healthcare",
      "pharmaceuticals",
      "education",
      "tourism",
      "hospitality",
      "property",
      "real estate",
      "housing",
      "construction",
      "infrastructure",
      "insurance",
      "banking",
      "banks",
      "financial services",
      "fintech",
      "technology",
      "tech",
      "ai",
      "artificial intelligence",
      "software",
      "cybersecurity",
      "digital",
      "internet",
      "platforms",
      "deals",
      "mergers",
      "m&a",
      "acquisitions",
      "corporate strategy",
      "strategy",
      "marketing",
      "advertising",
      "business regulation",
      "media",
      "entertainment",
      "automotive",
      "jobs",
      "employment",
      "work",
      "careers",
      "jobs and employment",
      // Money desk was retired: consumer banking and financial products file here
      // when the story is about the institution or product provider.
      "money",
      "banking products",
    ],
  },
  {
    slug: "african-markets",
    label: "African Markets",
    shortLabel: "Markets",
    blurb: "The NSE, African exchanges, stocks, bonds, currencies, commodities and crypto.",
    primary: true,
    aliases: [
      "african markets",
      "african-markets",
      "markets",
      "market",
      "africa markets",
      "kenya markets",
      "kenyan markets",
      "nse",
      "nairobi securities exchange",
      "stocks",
      "shares",
      "equities",
      "bonds",
      "fixed income",
      "treasury bills",
      "commodities",
      "currencies",
      "forex",
      "foreign exchange",
      "shilling",
      "capital markets",
      "crypto",
      "cryptocurrency",
      "digital assets",
      "bitcoin",
      "global markets",
      "market data",
      "investment",
      "investing",
      "finance_markets",
      "earnings",
      "results",
      "dividends",
      "ipo",
      "listings",
      "asset management",
      "fund management",
      "private equity",
      "venture capital",
      "trading",
      "market movers",
      "gold",
      "precious metals",
      "oil markets",
    ],
  },
  {
    slug: "african-economy",
    label: "African Economy",
    shortLabel: "Economy",
    blurb: "Growth, inflation, rates, tax, debt, trade, jobs and the cost of living.",
    primary: true,
    aliases: [
      "african economy",
      "african-economy",
      "economy",
      "africa economy",
      "kenya economy",
      "kenyan economy",
      "global-economy",
      "global economy",
      "macro",
      "inflation",
      "interest rates",
      "monetary policy",
      "fiscal policy",
      "taxation",
      "tax",
      "public finance",
      "public debt",
      "debt",
      "government spending",
      "budget",
      "policy",
      "regulation",
      "regulators",
      "trade",
      "tariffs",
      "gdp",
      "growth",
      "imf",
      "world bank",
      "business climate",
      "climate",
      "environment",
      "world",
      "international",
      "global",
      "cost of living",
      "personal finance",
      "finance",
      "savings",
      "saving",
      "pensions",
      "remittances",
      "credit",
      "lending",
      "loans",
      "consumer",
      "consumer prices",
      "mpesa",
      "m-pesa",
      "mobile money",
      "financial literacy",
      "your money",
      "wages",
      "salaries",
      "labour",
      "labor",
      "unemployment",
      "employment trends",
      "afcfta",
      "digital economy",
      "informal economy",
      "regional integration",
      "economic policy",
      "economic outlook",
      "kenya",
      "kenyan",
      "africa",
      "african",
      "east africa",
      "eac",
      "nairobi",
      "counties",
      "county",
      "devolution",
      "pan-african",
      "continental",
    ],
  },
  {
    slug: "african-entrepreneurs",
    label: "African Entrepreneurs",
    shortLabel: "Entrepreneurs",
    blurb: "The founders, chief executives and innovators building African business.",
    primary: true,
    aliases: [
      "african entrepreneurs",
      "african-entrepreneurs",
      "entrepreneurs",
      "entrepreneur",
      "entrepreneurship",
      "founders",
      "founder",
      "co-founder",
      "startups",
      "startup",
      "startups and scaleups",
      "scaleups",
      "sme",
      "smes",
      "small business",
      "hustle",
      "side hustle",
      "creators",
      "creator economy",
      "freelancing",
      "self employment",
      "leadership",
      "business leaders",
      "ceos",
      "ceo",
      "executives",
      "innovation",
      "innovators",
      "business ideas",
      "business growth",
      "business strategy",
      "women entrepreneurs",
      "young entrepreneurs",
      "family businesses",
      "social entrepreneurs",
      "profiles",
      "interviews",
      "success stories",
      "funding",
      "startup funding",
    ],
  },
  {
    slug: "african-billionaires",
    label: "African Billionaires",
    shortLabel: "Billionaires",
    blurb: "African wealth, ownership, fortunes and the empires behind them.",
    primary: true,
    aliases: [
      "african billionaires",
      "african-billionaires",
      "billionaires",
      "billionaire",
      "kenyan billionaires",
      "nigerian billionaires",
      "south african billionaires",
      "egyptian billionaires",
      "power",
      "wealth",
      "rich list",
      "richest",
      "net worth",
      "tycoons",
      "tycoon",
      "family fortunes",
      "dynasties",
      "wealth rankings",
      "forbes",
      "philanthropy",
      "boardroom",
      "moguls",
      "ultra wealthy",
      "ownership",
      "stakes",
      "wealth creation",
      "millionaires",
      "millionaire",
      "self-made millionaire",
      "new millionaires",
      "millionaire status",
      "dollar millionaire",
      "how they made it",
      "wealth stories",
      "centi-millionaire",
      "multi-millionaire",
    ],
  },
  {
    slug: "african-current-affairs",
    label: "African Current Affairs",
    shortLabel: "Current Affairs",
    blurb:
      "Politics, governance, security and public life that shape African livelihoods and business.",
    primary: true,
    aliases: [
      "african current affairs",
      "african-current-affairs",
      "current affairs",
      "current-affairs",
      "politics",
      "political",
      "government",
      "governance",
      "elections",
      "election",
      "parliament",
      "security",
      "conflict",
      "diplomacy",
      "public affairs",
      "protests",
      "courts",
      "judiciary",
      "public policy",
      "society",
      "national news",
      "breaking news",
    ],
  },
  // ── Fallback bucket. Never shown in the masthead. ──────────────────────────
  {
    slug: "general",
    label: "Mwenendo",
    shortLabel: "Mwenendo",
    blurb: "Business stories that explain how Africa is changing.",
    primary: false,
    aliases: [
      "general",
      "news",
      "uncategorized",
      "health",
      "opinion",
      "editorial",
      "oped",
      "features",
      "feature",
      "explainers",
      "explainer",
      "analysis",
      "video",
      "videos",
      "audio",
      "podcast",
      "podcasts",
      "sports",
      "sport",
      "celebrity",
      "culture",
      "lifestyle",
      "science",
    ],
  },
];

export const PRIMARY_CATEGORIES = NEWS_CATEGORIES.filter((c) => c.primary);
/** The six editorial pillars. Geography is no longer a category. */
export const SUBJECT_CATEGORIES = PRIMARY_CATEGORIES;
export const GEO_CATEGORIES: NewsCategory[] = [];
export const SECONDARY_CATEGORIES = NEWS_CATEGORIES.filter(
  (c) => !c.primary && c.slug !== "general",
);

/** Legacy slug -> new pillar. Used by the remap and by normalizeCategory. */
export const LEGACY_CATEGORY_MAP: Record<string, string> = {
  business: "african-business",
  money: "african-economy",
  markets: "african-markets",
  economy: "african-economy",
  work: "african-economy",
  billionaires: "african-billionaires",
  kenya: "african-economy",
  africa: "african-economy",
};

const ALIAS_TO_SLUG: Record<string, string> = (() => {
  const m: Record<string, string> = {};
  for (const c of NEWS_CATEGORIES) {
    for (const a of c.aliases) if (!(a.toLowerCase() in m)) m[a.toLowerCase()] = c.slug;
  }
  for (const [legacy, slug] of Object.entries(LEGACY_CATEGORY_MAP)) m[legacy] = slug;
  // A canonical slug always wins over any alias claim on the same string.
  for (const c of NEWS_CATEGORIES) m[c.slug.toLowerCase()] = c.slug;
  return m;
})();

/** Normalize any free-text / AI-suggested category to a canonical slug. */
export function normalizeCategory(input: string | null | undefined, fallback = "general"): string {
  if (!input) return fallback;
  const key = String(input).trim().toLowerCase();
  if (!key) return fallback;
  return ALIAS_TO_SLUG[key] ?? fallback;
}

/** Normalize an array of categories, dropping duplicates and falsy values. */
export function normalizeCategories(
  list: Array<string | null | undefined> | null | undefined,
): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const item of list) {
    if (!item) continue;
    const slug = normalizeCategory(item, "");
    if (slug) out.add(slug);
  }
  return Array.from(out);
}

export function resolveCategory(slug: string): NewsCategory | undefined {
  return NEWS_CATEGORIES.find((c) => c.slug === normalizeCategory(slug));
}

export function categoryLabel(slug: string): string {
  const found = NEWS_CATEGORIES.find((c) => c.slug === slug)?.label;
  if (found) return found;
  // "general" / uncategorised is never a public label.
  return !slug || ["general", "uncategorized", "uncategorised"].includes(String(slug).toLowerCase())
    ? ""
    : slug;
}

export function categoryShortLabel(slug: string): string {
  return NEWS_CATEGORIES.find((c) => c.slug === slug)?.shortLabel ?? categoryLabel(slug);
}

export function categoryBlurb(slug: string): string {
  return NEWS_CATEGORIES.find((c) => c.slug === slug)?.blurb ?? "";
}

export function isGeographicCategory(_slug: string): boolean {
  return false;
}
