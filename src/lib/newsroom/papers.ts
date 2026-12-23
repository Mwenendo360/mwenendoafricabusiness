// Curated masthead list for the Mwenendo Daily Newspaper Review.
//
// Only top-tier newspapers, wire services and reputable broadcasters are
// listed here. Obscure, aggregator or low-quality publications are never
// monitored — the review must be trustworthy by construction.
//
// `categories: null` means the masthead is a general newspaper and is eligible
// for every category review; otherwise it is only consulted for the listed
// Mwenendo categories (see src/lib/news-categories.ts).

export type Masthead = {
  name: string;
  domain: string;
  scope: "local" | "international";
  /** null = general newspaper, eligible for all categories */
  categories: string[] | null;
};

export const MASTHEADS: Masthead[] = [
  // ── Kenya / East Africa ────────────────────────────────────────────────
  { name: "Daily Nation", domain: "nation.africa", scope: "local", categories: null },
  { name: "The Standard", domain: "standardmedia.co.ke", scope: "local", categories: null },
  { name: "The Star", domain: "the-star.co.ke", scope: "local", categories: null },
  {
    name: "Business Daily",
    domain: "businessdailyafrica.com",
    scope: "local",
    categories: ["business", "technology", "world"],
  },
  { name: "The EastAfrican", domain: "theeastafrican.co.ke", scope: "local", categories: null },
  { name: "Citizen Digital", domain: "citizen.digital", scope: "local", categories: null },
  { name: "People Daily", domain: "pd.co.ke", scope: "local", categories: null },
  { name: "Capital FM News", domain: "capitalfm.co.ke", scope: "local", categories: null },
  { name: "KBC", domain: "kbc.co.ke", scope: "local", categories: null },

  // ── Africa ─────────────────────────────────────────────────────────────
  {
    name: "Daily Maverick",
    domain: "dailymaverick.co.za",
    scope: "international",
    categories: null,
  },
  { name: "Mail & Guardian", domain: "mg.co.za", scope: "international", categories: null },
  { name: "Premium Times", domain: "premiumtimesng.com", scope: "international", categories: null },
  { name: "Daily Monitor", domain: "monitor.co.ug", scope: "international", categories: null },
  {
    name: "The Citizen (Tanzania)",
    domain: "thecitizen.co.tz",
    scope: "international",
    categories: null,
  },

  // ── Global wires & newspapers of record ────────────────────────────────
  { name: "Reuters", domain: "reuters.com", scope: "international", categories: null },
  { name: "Associated Press", domain: "apnews.com", scope: "international", categories: null },
  { name: "BBC News", domain: "bbc.com", scope: "international", categories: null },
  { name: "The Guardian", domain: "theguardian.com", scope: "international", categories: null },
  { name: "The New York Times", domain: "nytimes.com", scope: "international", categories: null },
  {
    name: "The Washington Post",
    domain: "washingtonpost.com",
    scope: "international",
    categories: null,
  },
  { name: "Al Jazeera", domain: "aljazeera.com", scope: "international", categories: null },
  {
    name: "Financial Times",
    domain: "ft.com",
    scope: "international",
    categories: ["business", "world", "technology"],
  },
  {
    name: "Bloomberg",
    domain: "bloomberg.com",
    scope: "international",
    categories: ["business", "technology", "world"],
  },
  {
    name: "The Wall Street Journal",
    domain: "wsj.com",
    scope: "international",
    categories: ["business", "technology", "world"],
  },
  {
    name: "The Economist",
    domain: "economist.com",
    scope: "international",
    categories: ["business", "world", "politics"],
  },
  { name: "CNN", domain: "cnn.com", scope: "international", categories: null },

  // ── Specialist desks ───────────────────────────────────────────────────
  {
    name: "Nature",
    domain: "nature.com",
    scope: "international",
    categories: ["science", "health", "climate"],
  },
  {
    name: "MIT Technology Review",
    domain: "technologyreview.com",
    scope: "international",
    categories: ["technology", "science"],
  },
  { name: "The Verge", domain: "theverge.com", scope: "international", categories: ["technology"] },
  {
    name: "STAT News",
    domain: "statnews.com",
    scope: "international",
    categories: ["health", "science"],
  },
  { name: "ESPN", domain: "espn.com", scope: "international", categories: ["sports"] },
  { name: "BBC Sport", domain: "bbc.co.uk", scope: "international", categories: ["sports"] },
  {
    name: "Times Higher Education",
    domain: "timeshighereducation.com",
    scope: "international",
    categories: ["education"],
  },
];

/** Category slugs that get their own Daily News Roundup. */
export const REVIEW_CATEGORIES = [
  "politics",
  "business",
  "technology",
  "health",
  "education",
  "sports",
  "world",
  "science",
] as const;
export type ReviewCategory = (typeof REVIEW_CATEGORIES)[number];

/** Search terms used to pull a masthead's coverage for a given category. */
export const CATEGORY_QUERY: Record<string, string> = {
  politics: "politics OR parliament OR government OR election OR policy",
  business: "business OR economy OR markets OR banking OR trade OR inflation",
  technology: "technology OR artificial intelligence OR startup OR cybersecurity OR digital",
  health: "health OR hospital OR disease OR medicine OR public health",
  education: "education OR schools OR university OR students OR curriculum",
  sports: "sports OR football OR athletics OR rugby OR league",
  world: "world OR international OR global OR diplomacy OR conflict",
  science: "science OR research OR climate OR space OR study",
};

export function mastheadsFor(category: string): Masthead[] {
  return MASTHEADS.filter((m) => m.categories === null || m.categories.includes(category));
}
