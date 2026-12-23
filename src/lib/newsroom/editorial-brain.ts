import { normalizeCategory } from "@/lib/news-categories";
// ─────────────────────────────────────────────────────────────────────────────
// MWENENDO EDITORIAL BRAIN
//
// The single machine-readable model of the new Mwenendo editorial direction:
// a business-first, mobile-native, Kenya-rooted African business publication.
//
// Every automation engine (ideation, discovery, monitoring, research,
// verification, story selection, writing, visuals, packaging, distribution,
// learning) reads its priorities from this module. Prompt wording lives in
// style-guide.server.ts; the structured logic lives here.
// ─────────────────────────────────────────────────────────────────────────────

import { FRANCHISES, type Franchise } from "@/lib/news-franchises";

// ── Mission ──────────────────────────────────────────────────────────────────

export const MWENENDO_PROMISE = "Mwenendo makes business make sense.";

export const MWENENDO_MISSION =
  "Business stories that explain how the world is changing, and what it means for you. Kenya first, Africa focused, globally aware.";

export const MWENENDO_AUDIENCE =
  "Young, digitally native Kenyans and Africans (Gen Z and Millennials) first, while staying useful and understandable to everyone else: consumers, workers, entrepreneurs, investors, executives and policymakers.";

// ── Beats ────────────────────────────────────────────────────────────────────

export type BeatId =
  | "money"
  | "hustle"
  | "work"
  | "tech"
  | "brands"
  | "markets"
  | "economy"
  | "africa"
  | "trends"
  | "property"
  | "power";

export type Beat = {
  id: BeatId;
  label: string;
  /** What this beat is for, in one line. Used inside prompts. */
  brief: string;
  /** Ideation surface: the subjects this beat is expected to produce stories on. */
  subjects: string[];
  /** Lowercase keywords used by deterministic scoring and classification. */
  keywords: string[];
  /** Search phrases used by the discovery/monitoring engines. */
  queries: string[];
};

export const BEATS: Beat[] = [
  {
    id: "money",
    label: "Money",
    brief: "Personal financial intelligence: what a change costs or saves an ordinary person.",
    subjects: [
      "cost of living",
      "saving",
      "investing",
      "banking",
      "M-Pesa and mobile money",
      "loans and credit",
      "insurance",
      "personal finance",
      "taxes on households",
    ],
    keywords: [
      "cost of living",
      "m-pesa",
      "mpesa",
      "mobile money",
      "savings",
      "sacco",
      "loan",
      "borrower",
      "credit",
      "interest on loans",
      "insurance",
      "pension",
      "salary deduction",
      "shif",
      "nssf",
      "housing levy",
      "personal finance",
      "household budget",
      "food prices",
      "fuel prices",
      "rent",
      "school fees",
      "transport fare",
    ],
    queries: [
      "Kenya cost of living households",
      "M-Pesa transaction fees Kenya",
      "Kenya loan interest rates borrowers",
      "Kenya savings sacco returns",
      "Kenya fuel price review EPRA",
    ],
  },
  {
    id: "hustle",
    label: "Hustle",
    brief: "Startups, side hustles, small businesses, creators and young founders.",
    subjects: [
      "startups",
      "side hustles",
      "small businesses and SMEs",
      "creators and the creator economy",
      "freelancing",
      "new business models",
      "young entrepreneurs",
    ],
    keywords: [
      "startup",
      "founder",
      "side hustle",
      "small business",
      "sme",
      "msme",
      "entrepreneur",
      "creator economy",
      "freelance",
      "gig",
      "seed round",
      "pre-seed",
      "accelerator",
      "incubator",
      "bootstrapped",
      "franchise business",
      "informal sector",
      "jua kali",
    ],
    queries: [
      "Kenya startup funding round",
      "Kenyan founder business growth",
      "Kenya SME financing",
      "African creator economy business",
      "side hustle Kenya income",
    ],
  },
  {
    id: "work",
    label: "Work",
    brief: "Jobs, pay, careers, skills and how AI is reshaping employment.",
    subjects: [
      "jobs",
      "salaries",
      "careers",
      "AI and employment",
      "workplace culture",
      "skills",
      "remote work",
      "future of work",
    ],
    keywords: [
      "jobs",
      "hiring",
      "layoff",
      "retrenchment",
      "salary",
      "wage",
      "unemployment",
      "recruitment",
      "career",
      "skills",
      "internship",
      "remote work",
      "hybrid work",
      "labour",
      "workforce",
      "trade union",
      "workplace",
      "graduate",
    ],
    queries: [
      "Kenya jobs hiring layoffs",
      "Kenya salaries wage survey",
      "AI jobs Africa employment impact",
      "remote work Kenya employers",
      "Kenya youth unemployment data",
    ],
  },
  {
    id: "tech",
    label: "Tech & AI",
    brief: "AI, fintech, digital businesses and technology disruption with a business lens.",
    subjects: [
      "artificial intelligence",
      "fintech",
      "digital businesses",
      "emerging technologies",
      "technology disruption",
      "data and connectivity",
    ],
    keywords: [
      "artificial intelligence",
      " ai ",
      "machine learning",
      "chatgpt",
      "openai",
      "fintech",
      "digital lender",
      "data centre",
      "data center",
      "cloud",
      "software",
      "app",
      "platform",
      "semiconductor",
      "broadband",
      "connectivity",
      "cybersecurity",
      "digital payments",
      "automation",
    ],
    queries: [
      "Kenya fintech licence launch",
      "AI adoption African business",
      "Kenya data centre investment",
      "African tech company product launch",
      "digital lending regulation Kenya",
    ],
  },
  {
    id: "brands",
    label: "Brands",
    brief: "Companies, consumer brands, corporate strategy, competition and expansion.",
    subjects: [
      "companies",
      "consumer brands",
      "corporate strategy",
      "competition",
      "marketing",
      "expansion",
      "product launches",
      "results and earnings",
    ],
    keywords: [
      "company",
      "brand",
      "retailer",
      "supermarket",
      "consumer goods",
      "merger",
      "acquisition",
      "market share",
      "expansion",
      "product launch",
      "rebrand",
      "advertising",
      "chief executive",
      "board",
      "profit",
      "revenue",
      "earnings",
      "restructuring",
    ],
    queries: [
      "Kenyan company results profit revenue",
      "Kenya brand expansion new stores",
      "African company acquisition deal",
      "consumer brand price change Kenya",
      "Kenya corporate restructuring",
    ],
  },
  {
    id: "markets",
    label: "Markets",
    brief: "Stocks, currencies, commodities, crypto and where money is being invested.",
    subjects: ["stocks", "currencies", "commodities", "crypto", "bonds", "investment trends"],
    keywords: [
      "nairobi securities exchange",
      "nse",
      "share price",
      "shares",
      "stock",
      "index",
      "bond",
      "treasury bill",
      "eurobond",
      "shilling",
      "exchange rate",
      "dollar",
      "commodity",
      "oil price",
      "gold",
      "crypto",
      "bitcoin",
      "investor",
      "yield",
      "ipo",
      "dividend",
    ],
    queries: [
      "Nairobi Securities Exchange trading shares",
      "Kenya shilling exchange rate dollar",
      "Kenya treasury bond yields auction",
      "African markets investor flows",
      "commodity prices Africa exporters",
    ],
  },
  {
    id: "economy",
    label: "Economy",
    brief: "Inflation, rates, tax, policy, debt, trade and growth, always translated into impact.",
    subjects: [
      "inflation",
      "interest rates",
      "taxes",
      "government policy",
      "public debt",
      "trade",
      "economic growth",
      "budget",
    ],
    keywords: [
      "inflation",
      "central bank",
      "cbk",
      "monetary policy",
      "interest rate",
      "central bank rate",
      "knbs",
      "gdp",
      "economic growth",
      "budget",
      "treasury",
      "public debt",
      "tax",
      "kra",
      "finance bill",
      "imf",
      "world bank",
      "trade deficit",
      "exports",
      "imports",
      "subsidy",
      "fiscal",
    ],
    queries: [
      "Central Bank of Kenya monetary policy rate",
      "Kenya inflation KNBS data",
      "Kenya public debt Treasury report",
      "Kenya tax KRA revenue collection",
      "Kenya IMF programme review",
    ],
  },
  {
    id: "africa",
    label: "Africa",
    brief: "African companies, founders, investment and regional economic transformation.",
    subjects: [
      "African companies",
      "African founders",
      "investment into Africa",
      "regional markets",
      "economic transformation",
      "intra-African trade",
    ],
    keywords: [
      "africa",
      "african",
      "nigeria",
      "ghana",
      "egypt",
      "south africa",
      "ethiopia",
      "tanzania",
      "uganda",
      "rwanda",
      "afcfta",
      "east african community",
      "regional trade",
      "african development bank",
      "pan-african",
    ],
    queries: [
      "African startup funding round",
      "AfCFTA intra-African trade business",
      "Nigeria Ghana Egypt economy business",
      "African Development Bank investment",
      "East African Community trade business",
    ],
  },
  {
    id: "trends",
    label: "Trends",
    brief:
      "Emerging consumer behaviour, spending shifts and what people are actually doing with money.",
    subjects: ["consumer behaviour", "spending shifts", "new habits", "viral business moments"],
    keywords: [
      "consumer trend",
      "spending habits",
      "gen z",
      "millennial",
      "subscription",
      "delivery",
      "e-commerce",
      "social commerce",
      "lifestyle spending",
      "demand shift",
    ],
    queries: [
      "Kenya consumer spending trend survey",
      "Gen Z spending Africa report",
      "e-commerce growth Kenya consumers",
    ],
  },
  {
    id: "property",
    label: "Property",
    brief: "Housing, rent, land, construction and the cost of where people live and work.",
    subjects: ["housing", "rent", "land", "construction", "mortgages", "commercial property"],
    keywords: [
      "housing",
      "rent",
      "mortgage",
      "real estate",
      "property market",
      "land prices",
      "construction",
      "affordable housing",
      "developer",
    ],
    queries: [
      "Kenya housing rent prices report",
      "Kenya mortgage affordable housing",
      "Nairobi commercial property market",
    ],
  },
  {
    id: "power",
    label: "Power",
    brief:
      "The people, institutions and decisions that move money, covered through consequences only.",
    subjects: ["regulators", "boardroom power", "policy decisions", "state corporations"],
    keywords: [
      "regulator",
      "regulatory",
      "parliament committee",
      "cabinet secretary",
      "state corporation",
      "governance",
      "licence",
      "competition authority",
      "watchdog",
    ],
    queries: [
      "Kenya regulator decision business",
      "Kenya parliament finance committee business",
      "competition authority Kenya ruling",
    ],
  },
];

export const PRIMARY_BEAT_IDS: BeatId[] = [
  "money",
  "hustle",
  "work",
  "tech",
  "brands",
  "markets",
  "economy",
  "africa",
];

export const BEAT_IDS: BeatId[] = BEATS.map((b) => b.id);

export function beat(id: string): Beat | undefined {
  return BEATS.find((b) => b.id === id);
}

/** Every ideation/discovery query across the beats, Kenya-weighted first. */
export function beatQueries(ids?: string[]): string[] {
  if (!ids?.length) return BEATS.flatMap((b) => b.queries);
  // Callers pass either a beat id or one of the five category slugs. Beats are
  // matched against the pillar they belong to so a category always yields real
  // ideation queries instead of an empty sweep.
  const wanted = new Set(ids.map((id) => normalizeCategory(id, id)));
  const pool = BEATS.filter((b) => ids.includes(b.id) || wanted.has(normalizeCategory(b.id, b.id)));
  return pool.flatMap((b) => b.queries);
}

/** Deterministic beat guess from raw text. Cheap, runs before any AI call. */
export function guessBeat(text: string): { beat: BeatId; score: number } | null {
  const hay = ` ${text.toLowerCase().replace(/\s+/g, " ")} `;
  let best: { beat: BeatId; score: number } | null = null;
  for (const b of BEATS) {
    let score = 0;
    for (const kw of b.keywords) if (hay.includes(kw)) score += kw.length > 12 ? 3 : 2;
    if (score && (!best || score > best.score)) best = { beat: b.id, score };
  }
  return best;
}

// ── Business relevance gate ──────────────────────────────────────────────────

const MONEY_SIGNALS = [
  "ksh",
  "kes",
  "shilling",
  "usd",
  "dollar",
  "billion",
  "million",
  "per cent",
  "percent",
  "%",
  "profit",
  "loss",
  "revenue",
  "price",
  "cost",
  "tax",
  "funding",
  "investment",
  "loan",
  "salary",
  "market",
  "economy",
  "business",
  "company",
  "trade",
];

const NON_BUSINESS_SIGNALS = [
  "goal",
  "match",
  "fixture",
  "striker",
  "premier league",
  "celebrity",
  "gossip",
  "wedding",
  "murder",
  "arrested",
  "accident",
  "funeral",
  "concert",
  "actress",
  "musician",
  "beauty pageant",
];

/**
 * Is this item a business/economy/markets story at all? Returns a 0..1 score
 * plus the reason, so monitoring can reject general news before spending AI.
 */
export function businessRelevance(text: string): {
  score: number;
  beat: BeatId | null;
  reason: string;
} {
  const hay = ` ${text.toLowerCase()} `;
  const guess = guessBeat(text);
  const money = MONEY_SIGNALS.filter((s) => hay.includes(s)).length;
  const noise = NON_BUSINESS_SIGNALS.filter((s) => hay.includes(s)).length;
  let score = 0;
  if (guess) score += Math.min(0.55, guess.score / 12);
  score += Math.min(0.35, money * 0.07);
  score -= Math.min(0.6, noise * 0.25);
  score = Math.max(0, Math.min(1, score));
  const reason = !guess
    ? "no business beat keywords"
    : noise > 0 && score < 0.4
      ? `beat ${guess.beat} but strong non-business signals`
      : `beat ${guess.beat}, ${money} money signals`;
  return { score, beat: guess?.beat ?? null, reason };
}

/** Below this, an item is not a Mwenendo story regardless of how big the news is. */
export const BUSINESS_RELEVANCE_FLOOR = 0.28;

// ── Story angles ─────────────────────────────────────────────────────────────

export type AngleId =
  | "straight-news"
  | "consumer"
  | "money"
  | "business"
  | "young-audience"
  | "opportunity"
  | "risk"
  | "explainer"
  | "bigger-picture";

export const ANGLES: Array<{ id: AngleId; label: string; question: string }> = [
  { id: "straight-news", label: "Straight news", question: "What happened?" },
  { id: "consumer", label: "Consumer angle", question: "How does this affect ordinary people?" },
  { id: "money", label: "Money angle", question: "What does this mean financially, in shillings?" },
  {
    id: "business",
    label: "Business angle",
    question: "Which companies or industries are affected?",
  },
  {
    id: "young-audience",
    label: "Young audience angle",
    question: "Why should a 25-year-old care?",
  },
  { id: "opportunity", label: "Opportunity angle", question: "Where could opportunities emerge?" },
  { id: "risk", label: "Risk angle", question: "What could go wrong?" },
  { id: "explainer", label: "Explainer angle", question: "What does this actually mean?" },
  {
    id: "bigger-picture",
    label: "Bigger picture",
    question: "What does this tell us about the economy?",
  },
];

// ── Story scoring ────────────────────────────────────────────────────────────

export type StoryScoreInput = Partial<Record<StoryScoreDimension, number>>;

export type StoryScoreDimension =
  | "relevance"
  | "businessSignificance"
  | "economicSignificance"
  | "audienceImpact"
  | "youthRelevance"
  | "africanRelevance"
  | "originality"
  | "dataAvailability"
  | "visualPotential"
  | "explainerPotential"
  | "evergreenPotential"
  | "searchPotential"
  | "socialPotential"
  | "sourceCredibility";

/**
 * Reader value, not recency, drives selection. A quiet development with major
 * economic implications outranks a viral corporate announcement.
 */
export const SCORE_WEIGHTS: Record<StoryScoreDimension, number> = {
  relevance: 12,
  businessSignificance: 12,
  economicSignificance: 11,
  audienceImpact: 12,
  youthRelevance: 8,
  africanRelevance: 8,
  originality: 8,
  dataAvailability: 5,
  visualPotential: 4,
  explainerPotential: 5,
  evergreenPotential: 5,
  searchPotential: 4,
  socialPotential: 3,
  sourceCredibility: 3,
};

export const SCORE_DIMENSION_LABELS: Record<StoryScoreDimension, string> = {
  relevance: "Relevance to a Kenyan/African business audience",
  businessSignificance: "Business significance",
  economicSignificance: "Economic significance",
  audienceImpact: "Audience impact, how many people it touches",
  youthRelevance: "Youth relevance (Gen Z / Millennial)",
  africanRelevance: "African relevance",
  originality: "Originality, is this ours or everyone's",
  dataAvailability: "Data availability",
  visualPotential: "Visual potential",
  explainerPotential: "Explainer potential",
  evergreenPotential: "Evergreen potential",
  searchPotential: "Search potential",
  socialPotential: "Social potential",
  sourceCredibility: "Source credibility",
};

/** Weighted 0..100 score from per-dimension 0..10 ratings. */
export function scoreStory(input: StoryScoreInput): number {
  let total = 0;
  let weight = 0;
  for (const [k, w] of Object.entries(SCORE_WEIGHTS) as Array<[StoryScoreDimension, number]>) {
    const v = input[k];
    if (typeof v !== "number" || Number.isNaN(v)) continue;
    total += Math.max(0, Math.min(10, v)) * w;
    weight += w;
  }
  if (!weight) return 0;
  return Math.round((total / (weight * 10)) * 100);
}

// ── Visual formats ───────────────────────────────────────────────────────────

export type VisualFormat =
  | "chart"
  | "infographic"
  | "timeline"
  | "comparison"
  | "map"
  | "flow-diagram"
  | "quote-card"
  | "stat-card"
  | "explainer-graphic"
  | "short-video";

export const VISUAL_FORMATS: Array<{ id: VisualFormat; label: string; useWhen: string }> = [
  {
    id: "chart",
    label: "Chart",
    useWhen: "a number moves over time (prices, rates, index, revenue)",
  },
  { id: "infographic", label: "Infographic", useWhen: "several related numbers need one picture" },
  { id: "timeline", label: "Timeline", useWhen: "the story is a sequence of decisions or events" },
  {
    id: "comparison",
    label: "Comparison graphic",
    useWhen: "before/after, us/them, this year/last year",
  },
  { id: "map", label: "Map", useWhen: "geography carries the meaning (counties, markets, routes)" },
  {
    id: "flow-diagram",
    label: "Flow diagram",
    useWhen: "money or a decision travels through a system (CBK to banks to borrowers)",
  },
  { id: "quote-card", label: "Quote card", useWhen: "one statement is the story" },
  {
    id: "stat-card",
    label: "Stat card",
    useWhen: "one number is the story and needs a comparison to land",
  },
  {
    id: "explainer-graphic",
    label: "Explainer graphic",
    useWhen: "a concept or business model needs unpacking",
  },
  {
    id: "short-video",
    label: "Short video",
    useWhen: "the explanation works better spoken over motion",
  },
];

/** Deterministic visual recommendation from the story text, no AI needed. */
export function recommendVisuals(text: string): VisualFormat[] {
  const hay = text.toLowerCase();
  const out = new Set<VisualFormat>();
  if (
    /\b\d[\d,.]*\s*(%|per cent|percent)/.test(hay) ||
    /\b(rose|fell|climbed|dropped|up|down)\b/.test(hay)
  )
    out.add("chart");
  if (/(ksh|kes|\$)\s?\d/.test(hay)) out.add("stat-card");
  if (/(compared|versus|vs\.?|than last year|year-on-year|higher than|lower than)/.test(hay))
    out.add("comparison");
  if (/(since \d{4}|in \d{4}|timeline|history|first announced|has been)/.test(hay))
    out.add("timeline");
  if (/(county|counties|region|nairobi|mombasa|kisumu|corridor|route|border)/.test(hay))
    out.add("map");
  if (
    /(central bank rate|monetary policy|supply chain|value chain|business model|how it works|flows)/.test(
      hay,
    )
  )
    out.add("flow-diagram");
  if (/["“][^"”]{25,}["”]/.test(text)) out.add("quote-card");
  if (/(what is|explained|means for|how does)/.test(hay)) out.add("explainer-graphic");
  if (out.size === 0) out.add("stat-card");
  return [...out].slice(0, 4);
}

// ── Content packaging ────────────────────────────────────────────────────────

export type PackageComponent =
  "article" | "quick-take" | "key-numbers" | "so-what" | "visual" | "video" | "audio" | "social";

export const PACKAGE_COMPONENTS: Array<{ id: PackageComponent; label: string; brief: string }> = [
  { id: "article", label: "Article", brief: "the full story" },
  { id: "quick-take", label: "Quick Take", brief: "the essential information in under 40 words" },
  {
    id: "key-numbers",
    label: "Key Numbers",
    brief: "three to five figures with what each one means",
  },
  {
    id: "so-what",
    label: "So What?",
    brief: "what happened, why it matters, who is affected, what happens next",
  },
  { id: "visual", label: "Visual", brief: "chart, infographic or explainer graphic" },
  { id: "video", label: "Video", brief: "short vertical explainer" },
  { id: "audio", label: "Audio", brief: "listen-to-story narration" },
  { id: "social", label: "Social", brief: "platform-native packaging" },
];

// ── Distribution ─────────────────────────────────────────────────────────────

export type PlatformId = "x" | "facebook" | "whatsapp" | "instagram" | "tiktok" | "linkedin";

export const PLATFORM_BRIEFS: Record<PlatformId, string> = {
  x: "Sharp, information-rich, discussion-oriented. Lead with the number or the development. No hype, no CTA padding.",
  facebook:
    "Accessible and context-driven. One intriguing sentence of setup, then the plain-language why-it-matters.",
  whatsapp:
    "Extremely concise and useful. Two lines maximum: what happened, what it means for the reader.",
  instagram:
    "Visual-first. The caption supports the graphic; the key number or contrast carries the post.",
  tiktok:
    "Fast spoken explanation. Strong hook in the first three seconds, then the explanation, then the so-what.",
  linkedin:
    "Professional business insight. Lead with the implication for companies, workers or investors.",
};

/**
 * Distribution follows the story, never one-size-fits-all.
 * Returns the recommended package components and platforms for a story shape.
 */
export function recommendDistribution(args: {
  beat?: string | null;
  franchise?: string | null;
  breaking?: boolean;
  dataRich?: boolean;
  hasPerson?: boolean;
  complex?: boolean;
}): { components: PackageComponent[]; platforms: PlatformId[] } {
  const components = new Set<PackageComponent>(["article", "quick-take", "so-what", "social"]);
  const platforms = new Set<PlatformId>(["x"]);

  if (args.breaking) {
    platforms.add("whatsapp");
  }
  if (args.dataRich || args.beat === "markets" || args.beat === "economy") {
    components.add("visual");
    components.add("key-numbers");
    platforms.add("x");
    platforms.add("linkedin");
  }
  if (args.complex || args.franchise === "explain-it" || args.beat === "money") {
    components.add("visual");
    components.add("audio");
    platforms.add("whatsapp");
    platforms.add("facebook");
  }
  if (args.hasPerson || args.beat === "hustle" || args.franchise === "built-from-zero") {
    components.add("video");
    platforms.add("instagram");
    platforms.add("tiktok");
  }
  if (args.beat === "work" || args.beat === "brands") platforms.add("linkedin");
  if (args.beat === "trends") {
    platforms.add("instagram");
    platforms.add("tiktok");
  }
  return { components: [...components], platforms: [...platforms] };
}

// ── Franchises ───────────────────────────────────────────────────────────────

export type FranchiseTrigger = {
  slug: string;
  label: string;
  promise: string;
  triggerWhen: string;
};

const FRANCHISE_TRIGGERS: Record<string, string> = {
  "how-much": "the story turns on a single price, cost or amount a reader would want benchmarked",
  "money-moves": "a decision changes what a reader should do with their money",
  "hustle-files": "a small business, side hustle or creator business is the subject",
  "built-from-zero": "a founder or company origin story with a clear before and after",
  "first-million": "wealth building, saving or the road to a first big milestone",
  "ai-changed-this": "AI or automation has visibly changed a job, industry or product",
  "explain-it": "the subject needs unpacking before the news makes sense",
  "whos-winning": "a change creates clear beneficiaries",
  "whos-losing": "a change creates clear losers or new costs",
  "inside-business": "how a company actually makes money, or an inside view of an industry",
  "so-what": "context module attached to a story rather than a standalone format",
};

export const FRANCHISE_TRIGGER_LIST: FranchiseTrigger[] = FRANCHISES.map((f: Franchise) => ({
  slug: f.slug,
  label: f.label,
  promise: f.promise,
  triggerWhen: FRANCHISE_TRIGGERS[f.slug] ?? f.promise,
}));

// ── Prompt fragments assembled from the model above ──────────────────────────

function bullet(lines: string[]): string {
  return lines.map((l) => `- ${l}`).join("\n");
}

/** Beat map for ideation, discovery and classification prompts. */
export const BEAT_MAP_PROMPT = [
  "MWENENDO BEATS (file every story into exactly one):",
  bullet(BEATS.map((b) => `${b.label} (${b.id}): ${b.brief} Subjects: ${b.subjects.join(", ")}.`)),
  `PRIMARY beats, which carry the homepage: ${PRIMARY_BEAT_IDS.join(", ")}.`,
].join("\n");

/** Angle discipline, used by ideation, selection and writing. */
export const ANGLE_PROMPT = [
  "STORY ANGLES (generate several, then pick the one with the highest reader value, never the most sensational):",
  bullet(ANGLES.map((a) => `${a.label}: ${a.question}`)),
  'Ideation produces ANGLES, not topics. Not "CBK changes interest rates" but "CBK cuts rates: what it means for your loan, your savings and your rent".',
].join("\n");

/** Scoring rubric shared by selection engines. */
export const SCORING_PROMPT = [
  "STORY SCORING (rate each 0-10; reader value decides, not recency):",
  bullet(
    (Object.keys(SCORE_WEIGHTS) as StoryScoreDimension[]).map(
      (k) => `${SCORE_DIMENSION_LABELS[k]} [weight ${SCORE_WEIGHTS[k]}]`,
    ),
  ),
  "A quiet development with major economic implications can outrank a viral corporate announcement. Breaking alone is not a high score.",
].join("\n");

/** Franchise recognition for the pipeline. */
export const FRANCHISE_PROMPT = [
  "MWENENDO EDITORIAL FRANCHISES (recognise when a story fits one; leave empty if none genuinely fits):",
  bullet(
    FRANCHISE_TRIGGER_LIST.map(
      (f) => `${f.label} (${f.slug}): ${f.promise}. Use when ${f.triggerWhen}.`,
    ),
  ),
].join("\n");

/** Visual commissioning brief. */
export const VISUAL_PROMPT = [
  "VISUAL STORYTELLING (a core part of the story, not a decoration):",
  bullet(VISUAL_FORMATS.map((v) => `${v.label}: use when ${v.useWhen}.`)),
  "Every visual must be factually accurate, clearly labelled, easy to understand at phone size, brand consistent and source attributed. Never decorate in a way that distorts data.",
  "Turn big raw numbers into meaning: a KSh 1 trillion figure needs a comparison, a per-person breakdown or a trend, not just a bold font.",
].join("\n");

/** Packaging brief. */
export const PACKAGING_PROMPT = [
  "MOBILE-FIRST PACKAGING (one story becomes a package, not one article copied around):",
  bullet(PACKAGE_COMPONENTS.map((c) => `${c.label}: ${c.brief}.`)),
].join("\n");

/** Distribution brief. */
export const DISTRIBUTION_PROMPT = [
  "PLATFORM-NATIVE DISTRIBUTION (never post the same headline plus link everywhere):",
  bullet(
    (Object.keys(PLATFORM_BRIEFS) as PlatformId[]).map(
      (p) => `${p.toUpperCase()}: ${PLATFORM_BRIEFS[p]}`,
    ),
  ),
].join("\n");

/** The one question every engine answers. */
export const AUTOMATION_PRINCIPLE_PROMPT = [
  "THE MWENENDO AUTOMATION PRINCIPLE:",
  `Every decision answers one question: "How can we make this business story more useful, understandable, relevant and engaging to a modern African audience?" Not "how quickly can we publish this?". Speed matters, value matters more.`,
  `Mission: ${MWENENDO_MISSION}`,
  `Promise: ${MWENENDO_PROMISE}`,
  `Audience: ${MWENENDO_AUDIENCE}`,
].join("\n");
