// Mwenendo editorial taxonomy.
//
//   Category  ->  Subcategory (Section)  ->  Shelf (Subsection)  ->  tags
//
// Categories are the five pillars in news-categories.ts. Sections are the
// subcategories readers see in the navigation dropdown and on category pages.
// Subsections are optional, more specific shelves.
//
// Sector (news-sectors.ts) and geography (news-geography.ts) are SEPARATE
// dimensions. Never add a sector or a country as a category or a section.
//
// Rules baked into this file:
//   * No two sections in a pillar share an editorial purpose.
//   * `cues` describe what a story is ABOUT, never a single stray keyword.
//     The classifier weights them; it does not treat them as switches.
//   * Every category has exactly one default section so nothing is orphaned.
//
// Pure constants: safe to import from client and server.

import { NEWS_CATEGORIES, normalizeCategory } from "@/lib/news-categories";

export type Subsection = {
  slug: string;
  label: string;
  /** Phrases that describe the subject matter of this shelf. */
  cues: string[];
};

export type Section = {
  slug: string;
  label: string;
  /** The editorial purpose. No other section may duplicate it. */
  intent: string;
  cues: string[];
  subsections: Subsection[];
};

export type CategoryNode = {
  category: string; // slug from NEWS_CATEGORIES
  sections: Section[];
};

const S = (
  slug: string,
  label: string,
  intent: string,
  cues: string[],
  subsections: Array<[string, string, string[]]> = [],
): Section => ({
  slug,
  label,
  intent,
  cues,
  subsections: subsections.map(([s, l, c]) => ({ slug: s, label: l, cues: c })),
});

export const TAXONOMY: CategoryNode[] = [
  // ── AFRICAN BUSINESS ──────────────────────────────────────────────────────
  {
    category: "african-business",
    sections: [
      S(
        "companies",
        "Companies",
        "How a specific company is performing and behaving",
        [
          "company",
          "firm",
          "group",
          "plc",
          "limited",
          "results",
          "profit",
          "revenue",
          "turnover",
          "board",
          "chief executive",
          "trading update",
          "annual report",
        ],
        [
          [
            "results",
            "Company Results",
            [
              "profit after tax",
              "half-year results",
              "full-year results",
              "revenue rose",
              "loss widened",
            ],
          ],
          [
            "governance",
            "Corporate Governance",
            ["board", "governance", "shareholder meeting", "audit", "regulatory filing"],
          ],
        ],
      ),
      S(
        "corporate-strategy",
        "Corporate Strategy",
        "How a company plans to grow, shrink or reinvent itself",
        [
          "strategy",
          "restructuring",
          "turnaround",
          "expansion plan",
          "exit from the market",
          "new chief executive",
          "reorganisation",
          "cost cutting",
        ],
      ),
      S("industries", "Industries", "How a whole sector works, not one company", [
        "industry",
        "sector",
        "producers",
        "value chain",
        "capacity",
        "association",
        "supply chain",
      ]),
      S("banking", "Banking", "Banks as businesses and the banking industry", [
        "bank",
        "lender",
        "tier one bank",
        "loan book",
        "branch network",
        "deposits",
        "banking sector",
        "microfinance",
        "sacco",
      ]),
      S("insurance", "Insurance", "Insurers, underwriting and claims", [
        "insurer",
        "insurance",
        "underwriting",
        "premiums",
        "claims ratio",
        "reinsurance",
      ]),
      S("financial-services", "Financial Services", "Non-bank finance providers and payments", [
        "financial services",
        "payments",
        "lender",
        "credit provider",
        "mobile money operator",
        "remittance company",
        "wealth manager",
      ]),
      S("fintech", "Fintech", "Technology companies rebuilding financial services", [
        "fintech",
        "digital lender",
        "payments startup",
        "wallet",
        "neobank",
        "mobile money platform",
      ]),
      S(
        "property",
        "Real Estate & Property",
        "Buildings, land and the property market as business",
        [
          "real estate",
          "developer",
          "office space",
          "land prices",
          "housing project",
          "rental yields",
          "property market",
        ],
      ),
      S("construction", "Construction", "Contractors and building projects", [
        "construction",
        "contractor",
        "tender awarded",
        "groundbreaking",
        "civil works",
      ]),
      S("agriculture", "Agriculture & Agribusiness", "Farming and agro-processing as business", [
        "tea",
        "coffee",
        "avocado",
        "horticulture",
        "agro-processing",
        "farmers earnings",
        "agribusiness",
        "fertiliser",
        "sugar millers",
      ]),
      S("energy", "Energy", "Power, fuel and energy companies", [
        "electricity",
        "power producer",
        "kplc",
        "geothermal",
        "solar",
        "fuel prices",
        "petroleum",
        "oil and gas",
        "refinery",
      ]),
      S("mining", "Mining", "Extraction and mineral companies", [
        "mining",
        "mineral",
        "quarry",
        "exploration licence",
        "titanium",
        "gold mine",
      ]),
      S("manufacturing", "Manufacturing", "Factories and industrial production", [
        "factory",
        "plant",
        "manufacturers",
        "production line",
        "industrial park",
        "assembly",
      ]),
      S("telecoms", "Telecommunications", "Operators, networks and connectivity", [
        "telco",
        "mobile operator",
        "network",
        "spectrum",
        "fibre",
        "data bundles",
        "subscribers",
      ]),
      S(
        "technology",
        "Technology & AI",
        "Technology companies and artificial intelligence in business",
        [
          "technology company",
          "software",
          "artificial intelligence",
          "data centre",
          "cloud",
          "cybersecurity",
          "platform",
          "digital service",
        ],
      ),
      S("healthcare", "Healthcare", "Hospitals, clinics and health businesses", [
        "hospital",
        "clinic",
        "health provider",
        "medical scheme",
        "health insurance provider",
      ]),
      S("pharmaceuticals", "Pharmaceuticals", "Drug makers and distribution", [
        "pharmaceutical",
        "drug maker",
        "vaccine manufacturer",
        "medicine supply",
      ]),
      S("education-business", "Education", "Education providers as businesses", [
        "school chain",
        "university funding",
        "edtech",
        "tuition fees",
        "training provider",
      ]),
      S("retail-consumer", "Retail & Consumer", "Shops, brands and what households buy", [
        "supermarket",
        "retail chain",
        "shopper",
        "fmcg",
        "product launch",
        "price cut",
        "brand",
      ]),
      S("tourism", "Tourism & Hospitality", "Travel, hotels and visitor economy businesses", [
        "hotel",
        "tourism",
        "safari",
        "lodge",
        "visitor arrivals",
        "hospitality",
      ]),
      S("transport-logistics", "Transport & Logistics", "Moving goods and people", [
        "logistics",
        "freight",
        "port",
        "shipping",
        "cargo",
        "trucking",
        "railway",
        "sgr",
      ]),
      S("aviation", "Aviation", "Airlines and airports", [
        "airline",
        "airport",
        "aircraft",
        "route launch",
        "passenger numbers",
        "kenya airways",
      ]),
      S("automotive", "Automotive", "Vehicles, dealers and mobility businesses", [
        "car maker",
        "vehicle assembly",
        "dealership",
        "electric vehicle",
        "motorbike",
      ]),
      S(
        "media-entertainment",
        "Media & Entertainment",
        "Media houses, content and entertainment business",
        ["media house", "broadcaster", "streaming", "advertising revenue", "film industry"],
      ),
      S("infrastructure", "Infrastructure", "Roads, ports, power lines and big projects", [
        "infrastructure project",
        "road project",
        "public private partnership",
        "pipeline",
        "transmission line",
        "dam",
      ]),
      S("startups", "Startups & Scaleups", "Building a new venture and scaling it", [
        "startup",
        "scaleup",
        "accelerator",
        "pivot",
        "startup layoffs",
        "expansion",
      ]),
      S("smes", "SMEs", "Small and medium businesses", [
        "sme",
        "small business",
        "traders",
        "kiosk",
        "micro enterprise",
        "informal trader",
      ]),
      S("deals", "Mergers & Acquisitions", "Ownership changing hands", [
        "acquisition",
        "merger",
        "takeover",
        "buyout",
        "stake sale",
        "divestment",
      ]),
      S("partnerships", "Deals & Partnerships", "Commercial agreements and joint ventures", [
        "partnership",
        "joint venture",
        "memorandum of understanding",
        "contract awarded",
        "supply deal",
      ]),
      S("investment-funding", "Investment & Funding", "Money raised by companies", [
        "funding round",
        "seed",
        "series a",
        "series b",
        "raised",
        "investors backed",
        "valuation",
      ]),
      S("business-regulation", "Business Regulation", "Rules that govern how companies operate", [
        "regulator",
        "licence",
        "compliance",
        "competition authority",
        "fine imposed",
        "court ruling",
      ]),
      S("jobs", "Jobs & Employment", "Hiring, layoffs and workplaces at company level", [
        "hiring",
        "layoffs",
        "redundancy",
        "recruitment",
        "staff",
        "workplace",
        "salaries at",
      ]),
    ],
  },

  // ── AFRICAN MARKETS ───────────────────────────────────────────────────────
  {
    category: "african-markets",
    sections: [
      S(
        "stocks",
        "Stocks Market",
        "Share prices and listed company valuations",
        [
          "share price",
          "shares",
          "equities",
          "stock",
          "counter",
          "gainers",
          "losers",
          "market capitalisation",
          "rally",
          "sell-off",
        ],
        [
          [
            "earnings",
            "Earnings & Dividends",
            ["dividend", "payout", "earnings per share", "profit warning"],
          ],
        ],
      ),
      S("nse", "NSE", "The Nairobi Securities Exchange", [
        "nairobi securities exchange",
        "nse",
        "nse 20",
        "nasi",
        "bourse",
        "turnover at the exchange",
      ]),
      S("african-exchanges", "African Stock Exchanges", "Exchanges across the continent", [
        "johannesburg stock exchange",
        "jse",
        "nigerian exchange",
        "ngx",
        "egyptian exchange",
        "ghana stock exchange",
        "casablanca",
        "african bourse",
      ]),
      S("global-markets", "Global Markets", "World markets and their African impact", [
        "wall street",
        "s&p 500",
        "nasdaq",
        "ftse",
        "federal reserve decision",
        "global investors",
        "emerging markets",
        "risk-off",
      ]),
      S("forex", "Forex", "Currency trading and exchange rates", [
        "exchange rate",
        "forex",
        "dollar",
        "currency market",
        "depreciation",
        "appreciation",
      ]),
      S("african-currencies", "African Currencies", "The shilling, naira, rand and their peers", [
        "shilling",
        "naira",
        "rand",
        "cedi",
        "birr",
        "franc",
        "currency weakened",
      ]),
      S("bonds", "Bonds & Fixed Income", "Government and corporate debt paper", [
        "bond",
        "treasury bill",
        "infrastructure bond",
        "eurobond",
        "yield",
        "coupon",
        "auction",
      ]),
      S("rates-markets", "Interest Rates", "Rates as a market signal", [
        "benchmark rate",
        "yield curve",
        "interbank rate",
        "rate expectations",
      ]),
      S("commodities", "Commodities", "Raw materials and soft commodities", [
        "commodity",
        "coffee prices",
        "tea auction",
        "wheat",
        "maize prices",
        "copper",
      ]),
      S("gold", "Gold & Precious Metals", "Bullion and precious metals", [
        "gold price",
        "bullion",
        "platinum",
        "silver",
        "precious metals",
      ]),
      S("oil-markets", "Oil & Energy Markets", "Crude, gas and energy pricing", [
        "brent",
        "crude",
        "opec",
        "oil price",
        "gas price",
        "energy market",
      ]),
      S("agri-commodities", "Agriculture Commodities", "Traded farm produce", [
        "tea prices",
        "coffee auction",
        "sugar prices",
        "cocoa",
        "grain market",
      ]),
      S("crypto", "Crypto & Digital Assets", "Digital assets and tokens", [
        "crypto",
        "bitcoin",
        "ethereum",
        "stablecoin",
        "token",
        "digital assets",
        "exchange listing",
      ]),
      S("investment", "Investment", "How investors put money to work", [
        "investor",
        "portfolio",
        "returns",
        "allocation",
        "unit trust",
        "money market fund",
      ]),
      S("asset-management", "Asset Management", "Managing other people's money", [
        "asset manager",
        "assets under management",
        "fund manager",
        "mandate",
      ]),
      S("private-equity", "Private Equity", "Buyout and growth capital", [
        "private equity",
        "buyout fund",
        "growth capital",
        "limited partners",
      ]),
      S("venture-capital", "Venture Capital", "Startup investors and funds", [
        "venture capital",
        "vc fund",
        "term sheet",
        "portfolio company",
      ]),
      S("ipos", "IPOs & Listings", "Companies joining or leaving the market", [
        "ipo",
        "listing",
        "cross-listing",
        "delisting",
        "prospectus",
        "public offer",
      ]),
      S("capital-markets", "Capital Markets", "How capital is raised and regulated", [
        "capital markets authority",
        "rights issue",
        "bond issue",
        "market regulation",
        "circuit breaker",
      ]),
      S("market-data", "Market Data", "The numbers behind the session", [
        "market report",
        "index closed",
        "trading volumes",
        "market data",
      ]),
    ],
  },

  // ── AFRICAN ECONOMY ───────────────────────────────────────────────────────
  {
    category: "african-economy",
    sections: [
      S("growth", "GDP & Economic Growth", "How fast the economy is expanding", [
        "gdp",
        "economic growth",
        "expanded by",
        "contracted",
        "output",
        "recession",
      ]),
      S("inflation", "Inflation", "The pace of price increases", [
        "inflation",
        "consumer price index",
        "cpi",
        "food inflation",
        "price pressure",
      ]),
      S("interest-rates", "Interest Rates", "The cost of borrowing", [
        "central bank rate",
        "cbr",
        "interest rate",
        "lending rate",
        "rate cut",
        "rate hike",
      ]),
      S("monetary-policy", "Monetary Policy", "Central bank decisions and stance", [
        "central bank",
        "monetary policy committee",
        "cbk",
        "policy stance",
        "liquidity",
      ]),
      S("fiscal-policy", "Fiscal Policy", "How the state raises and steers money", [
        "fiscal policy",
        "treasury",
        "austerity",
        "supplementary budget",
        "fiscal consolidation",
      ]),
      S("government-spending", "Government Spending", "Where public money goes", [
        "government spending",
        "expenditure",
        "allocation",
        "development budget",
        "wage bill",
      ]),
      S("public-debt", "Public Debt", "Borrowing and repayment", [
        "public debt",
        "debt ceiling",
        "debt service",
        "external borrowing",
        "default risk",
      ]),
      S("tax", "Tax & Revenue", "What the state collects and from whom", [
        "tax",
        "kra",
        "revenue collection",
        "levy",
        "vat",
        "tax proposals",
        "finance bill",
      ]),
      S("budget", "Budget", "The national budget cycle", [
        "budget statement",
        "budget estimates",
        "budget policy statement",
        "appropriation",
      ]),
      S(
        "trade",
        "Trade",
        "Cross-border commerce and trade policy",
        ["trade deal", "tariff", "trade balance", "customs", "export ban", "trade agreement"],
        [
          [
            "trade-policy",
            "Trade Policy",
            ["trade policy", "trade agreement", "trade deal", "trade negotiations", "trade pact"],
          ],
          [
            "tariffs-customs",
            "Tariffs & Customs",
            ["tariff", "customs duty", "import duty", "customs clearance", "excise on imports"],
          ],
          [
            "trade-balance",
            "Trade Balance",
            ["trade balance", "trade deficit", "trade surplus", "current account trade"],
          ],
          [
            "cross-border-trade",
            "Cross-Border Trade",
            ["cross-border trade", "border post", "transit cargo", "informal cross-border"],
          ],
          [
            "export-markets",
            "Export Markets",
            ["export market", "new export destination", "market access", "export earnings from"],
          ],
          [
            "trade-disputes",
            "Trade Disputes",
            ["trade dispute", "export ban", "import ban", "anti-dumping", "retaliatory tariff"],
          ],
        ],
      ),
      S("imports-exports", "Imports & Exports", "Goods moving in and out", [
        "exports rose",
        "imports",
        "shipment",
        "export earnings",
        "import bill",
      ]),
      S("foreign-investment", "Foreign Investment", "Capital coming in from abroad", [
        "foreign direct investment",
        "fdi",
        "development finance",
        "dfi",
        "investor confidence",
      ]),
      S("foreign-exchange", "Foreign Exchange", "Reserves and currency management", [
        "foreign exchange reserves",
        "import cover",
        "dollar shortage",
        "currency policy",
      ]),
      S("employment", "Employment & Labour", "Jobs, unemployment and the labour market", [
        "unemployment",
        "jobs created",
        "labour market",
        "hiring intentions",
        "unions",
        "strike",
        "layoffs across",
        "employment data",
        "careers",
        "future of work",
      ]),
      S("wages", "Wages & Salaries", "What people earn", [
        "minimum wage",
        "salary review",
        "pay rise",
        "wage bill",
        "earnings of workers",
      ]),
      S("cost-of-living", "Cost of Living", "What households pay to get by", [
        "cost of living",
        "food prices",
        "fuel prices",
        "rent",
        "electricity tariff",
        "school fees",
        "household budget",
        "shopping basket",
      ]),
      S("household-money", "Household Money", "Personal finance, saving and borrowing", [
        "personal finance",
        "savings",
        "sacco",
        "loan repayment",
        "credit score",
        "budgeting",
        "mobile money",
        "m-pesa",
        "remittances",
        "pension",
        "insurance cover",
      ]),
      S("poverty-inequality", "Poverty & Inequality", "Who is left behind", [
        "poverty",
        "inequality",
        "income gap",
        "social protection",
        "cash transfer",
      ]),
      S("demographics", "Population & Demographics", "People and the economy", [
        "population",
        "census",
        "urbanisation",
        "youth bulge",
        "migration",
      ]),
      S("productivity", "Productivity", "How efficiently the economy works", [
        "productivity",
        "output per worker",
        "efficiency",
        "competitiveness ranking",
      ]),
      S("development", "Infrastructure & Development", "Building the economy's base", [
        "development plan",
        "infrastructure spending",
        "world bank project",
        "donor funding",
      ]),
      S("energy-economy", "Energy Economy", "Energy costs and supply as an economic force", [
        "power tariff",
        "fuel levy",
        "energy subsidy",
        "electricity supply",
        "epra",
      ]),
      S("agriculture-economy", "Agriculture Economy", "Farming's weight in the economy", [
        "harvest",
        "crop production",
        "food security",
        "drought impact",
        "farm output",
      ]),
      S("industrialisation", "Industrialisation", "Building industrial capacity", [
        "industrialisation",
        "special economic zone",
        "local manufacturing push",
        "value addition",
      ]),
      S("digital-economy", "Digital Economy", "Digital services and the economy", [
        "digital economy",
        "e-commerce",
        "digital tax",
        "internet penetration",
        "gig platforms",
      ]),
      S("informal-economy", "Informal Economy", "Jua kali and the untaxed majority", [
        "informal sector",
        "jua kali",
        "hawkers",
        "unregistered business",
      ]),
      S("regional-integration", "Regional Integration", "Working together across borders", [
        "east african community",
        "eac",
        "regional bloc",
        "common market",
        "border post",
      ]),
      S("afcfta", "AfCFTA", "The continental free trade area", [
        "afcfta",
        "continental free trade",
        "intra-african trade",
      ]),
      S("economic-policy", "Economic Policy", "The rules steering the economy", [
        "economic policy",
        "reform programme",
        "imf",
        "world bank",
        "structural reform",
      ]),
      S("outlook", "Economic Outlook", "What comes next for the economy", [
        "forecast",
        "outlook",
        "projection",
        "growth estimate",
        "downgrade",
        "upgrade",
      ]),
    ],
  },

  // ── AFRICAN ENTREPRENEURS ─────────────────────────────────────────────────
  {
    category: "african-entrepreneurs",
    sections: [
      S("founders", "Founders", "The people who started the business", [
        "founder",
        "co-founder",
        "started the company",
        "founded in",
        "first customer",
      ]),
      S("startup-founders", "Startup Founders", "Founders building young ventures", [
        "startup founder",
        "young company",
        "first funding",
        "founding team",
      ]),
      S("business-leaders", "Business Leaders", "People running established businesses", [
        "business leader",
        "managing director",
        "group chief executive",
        "chairman",
      ]),
      S("ceos", "CEOs & Executives", "Chief executives and the C-suite", [
        "chief executive",
        "ceo",
        "executive appointment",
        "leadership change",
        "cfo",
      ]),
      S("sme-entrepreneurs", "SME Entrepreneurs", "Owners of small and medium businesses", [
        "small business owner",
        "shop owner",
        "trader built",
        "sme owner",
      ]),
      S("women-entrepreneurs", "Women Entrepreneurs", "Women building African business", [
        "woman entrepreneur",
        "female founder",
        "women-led business",
        "she founded",
      ]),
      S("young-entrepreneurs", "Young Entrepreneurs", "Under-35 business builders", [
        "young entrepreneur",
        "youth-led business",
        "student founder",
        "under 30",
      ]),
      S("family-businesses", "Family Businesses", "Businesses passed down and run by families", [
        "family business",
        "second generation",
        "succession",
        "family-owned",
      ]),
      S("success-stories", "Business Success Stories", "How a business was built", [
        "success story",
        "grew from",
        "built the business",
        "milestone",
        "from nothing",
      ]),
      S("journeys", "Entrepreneurial Journeys", "The road, including the failures", [
        "journey",
        "started with",
        "failed first",
        "lessons from failure",
        "comeback",
      ]),
      S("leadership", "Leadership", "How leaders lead", [
        "leadership style",
        "management approach",
        "culture",
        "decision making",
      ]),
      S("innovation", "Innovation", "New products, models and ideas", [
        "innovation",
        "invented",
        "new model",
        "patent",
        "prototype",
        "breakthrough",
      ]),
      S("business-ideas", "Business Ideas", "Opportunities worth building", [
        "business idea",
        "opportunity",
        "market gap",
        "niche",
      ]),
      S("company-building", "Company Building", "Turning an idea into an organisation", [
        "hiring the first",
        "building the team",
        "operations",
        "systems",
        "scaling up",
      ]),
      S("startup-funding", "Startup Funding", "Money raised by founders", [
        "raised",
        "seed round",
        "angel investor",
        "term sheet",
        "bootstrapped",
      ]),
      S("business-growth", "Business Growth", "Expanding revenue and reach", [
        "growth",
        "new market",
        "expansion",
        "doubled revenue",
        "franchise",
      ]),
      S("business-strategy", "Business Strategy", "Founder-level strategic choices", [
        "strategy",
        "pivot",
        "positioning",
        "competitive advantage",
      ]),
      S("innovators", "African Innovators", "Inventors and technologists", [
        "innovator",
        "inventor",
        "engineer built",
        "research spin-off",
      ]),
      S("social-entrepreneurs", "Social Entrepreneurs", "Business built for impact", [
        "social enterprise",
        "impact business",
        "community business",
      ]),
      S("next-generation", "Next Generation Leaders", "Who is coming next", [
        "next generation",
        "rising leader",
        "successor",
        "young executive",
      ]),
      S("profiles", "Entrepreneur Profiles", "A portrait of one business person", [
        "profile",
        "portrait",
        "meet the",
        "who is",
      ]),
      S("interviews", "Interviews", "In their own words", [
        "interview",
        "in conversation",
        "tells mwenendo",
        "q&a",
      ]),
      S("lessons", "Lessons & Insights", "What other builders can use", [
        "lessons",
        "takeaways",
        "advice",
        "what worked",
        "playbook",
      ]),
    ],
  },

  // ── AFRICAN CURRENT AFFAIRS ───────────────────────────────────────────────
  {
    category: "african-current-affairs",
    sections: [
      S(
        "governance",
        "Governance and Policy",
        "How decisions in government reach households and firms",
        [
          "governance",
          "public policy",
          "policy shift",
          "public service",
          "corruption",
          "cabinet",
          "executive order",
          "devolution",
        ],
      ),
      S("politics", "Politics", "Power, parties and coalitions, and what they mean for business", [
        "opposition",
        "political party",
        "coalition",
        "odm",
        "wiper",
        "azimio",
        "uda",
        "president",
        "politician",
      ]),
      S("elections", "Elections", "Voting, the electoral body and campaign rules", [
        "election",
        "iebc",
        "by-election",
        "ballot",
        "voter registration",
        "electoral",
        "campaign",
      ]),
      S("parliament", "Parliament", "Bills, committees and the people's representatives", [
        "parliament",
        "national assembly",
        "senate",
        "bill",
        "mps",
        "senators",
        "committee",
        "speaker",
      ]),
      S("courts", "Judiciary and Courts", "Rulings, prosecutions and the justice system", [
        "court",
        "ruling",
        "judge",
        "lawsuit",
        "petition",
        "judiciary",
        "indictment",
        "charged",
        "law society",
        "lsk",
      ]),
      S("education", "Education", "Schools, universities, exams and funding", [
        "school",
        "university",
        "education",
        "students",
        "teachers",
        "tsc",
        "kcse",
        "capitation",
        "helb",
      ]),
      S("health", "Health", "Public health, hospitals and health financing", [
        "health",
        "hospital",
        "sha",
        "doctors",
        "nurses",
        "outbreak",
        "ministry of health",
        "patients",
      ]),
      S("environment", "Environment and Climate", "Climate, weather, land and natural resources", [
        "climate",
        "drought",
        "floods",
        "environment",
        "nema",
        "rainfall",
        "forest",
        "emissions",
        "wildlife",
      ]),
      S(
        "geopolitics",
        "Geopolitics",
        "Diplomacy, conflict and world powers, and their African consequences",
        [
          "diplomatic",
          "summit",
          "bilateral",
          "african union",
          "sanctions",
          "conflict",
          "ceasefire",
          "trump",
          "xi jinping",
          "putin",
          "security",
        ],
      ),
    ],
  },

  // ── AFRICAN BILLIONAIRES ──────────────────────────────────────────────────
  {
    category: "african-billionaires",
    sections: [
      S(
        "kenyan-billionaires",
        "Kenyan Billionaires",
        "Kenya's richest business families and individuals",
        [
          "kenyan billionaire",
          "richest in kenya",
          "kenyan tycoon",
          "kenyatta family",
          "ndegwa family",
        ],
      ),
      S("nigerian-billionaires", "Nigerian Billionaires", "Nigeria's wealthiest", [
        "nigerian billionaire",
        "dangote",
        "richest in nigeria",
        "elumelu",
        "adenuga",
      ]),
      S("south-african-billionaires", "South African Billionaires", "South Africa's wealthiest", [
        "south african billionaire",
        "rupert",
        "oppenheimer",
        "richest in south africa",
      ]),
      S("egyptian-billionaires", "Egyptian Billionaires", "Egypt's wealthiest", [
        "egyptian billionaire",
        "sawiris",
        "richest in egypt",
      ]),
      S(
        "other-african-billionaires",
        "Other African Billionaires",
        "Wealth elsewhere on the continent",
        ["african billionaire", "richest in africa", "moroccan billionaire", "ghanaian tycoon"],
      ),
      S("rankings", "Billionaire Rankings", "Who ranks where", [
        "rich list",
        "ranking",
        "forbes list",
        "wealth index",
        "top ten richest",
      ]),
      S("wealth", "Billionaire Wealth", "How big the fortune is and why it moved", [
        "fortune",
        "wealth rose",
        "wealth fell",
        "worth",
        "billion dollar fortune",
      ]),
      S("net-worth", "Billionaire Net Worth", "Valuing the fortune", [
        "net worth",
        "valued at",
        "estimated wealth",
        "paper wealth",
      ]),
      S("businesses", "Billionaire Businesses", "The companies behind the money", [
        "empire",
        "conglomerate",
        "his company",
        "her company",
        "group controlled by",
      ]),
      S("investments", "Billionaire Investments", "Where the wealthy put money", [
        "invested in",
        "backing",
        "stake bought",
        "portfolio of the",
      ]),
      S("ownership", "Ownership & Stakes", "Who owns what", [
        "shareholding",
        "stake",
        "majority owner",
        "controlling interest",
        "beneficial owner",
      ]),
      S("wealth-creation", "Wealth Creation", "How fortunes are made", [
        "how they made it",
        "built the fortune",
        "wealth creation",
        "self-made",
      ]),
      S("family-fortunes", "Family Fortunes", "Dynastic wealth", [
        "family fortune",
        "dynasty",
        "inheritance",
        "family trust",
        "estate",
      ]),
      S("billionaire-deals", "Billionaire Deals", "Big-ticket transactions", [
        "bought",
        "sold",
        "deal worth",
        "transaction valued",
      ]),
      S("acquisitions", "Billionaire Acquisitions", "Buying companies and assets", [
        "acquired",
        "takeover by",
        "purchase of the stake",
      ]),
      S("philanthropy", "Billionaire Philanthropy", "Giving and foundations", [
        "philanthropy",
        "foundation",
        "donated",
        "pledge",
        "charitable",
      ]),
      S("lifestyle", "Billionaire Lifestyle", "How wealth is spent, with business relevance", [
        "private jet",
        "mansion",
        "art collection",
        "yacht",
        "property portfolio",
      ]),
      S("billionaire-profiles", "Billionaire Profiles", "A portrait of one fortune", [
        "profile of",
        "who is the billionaire",
        "portrait",
      ]),
      S("wealth-rankings", "Forbes & Wealth Rankings", "The lists and their methodology", [
        "forbes",
        "bloomberg billionaires index",
        "hurun",
        "ranking methodology",
      ]),
      S("rising", "Rising Billionaires", "The next fortunes", [
        "rising billionaire",
        "new entrant",
        "fast-growing fortune",
        "millionaire on the rise",
      ]),
      S("new-billionaires", "New African Billionaires", "Newly minted wealth", [
        "new billionaire",
        "joined the list",
        "crossed the billion mark",
      ]),
    ],
  },

  // ── Fallback ──────────────────────────────────────────────────────────────
  {
    category: "general",
    sections: [
      S(
        "newsdesk",
        "Newsdesk",
        "Business news that has not yet earned a dedicated desk",
        [],
        [["briefs", "Briefs", []]],
      ),
    ],
  },
];

// ── Formats that own their own shelf regardless of subject ─────────────────
export const OPINION_TYPES = new Set(["opinion", "editorial", "oped"]);
export const ANALYSIS_TYPES = new Set(["analysis", "explainer", "fact_check"]);

// ── Legacy geo scope (kept for the existing `geo_scope` column) ─────────────
// The live geography dimension is news-geography.ts.
export const GEO_SCOPES = ["kenya", "east-africa", "africa", "global"] as const;
export type GeoScope = (typeof GEO_SCOPES)[number];

export const GEO_LABEL: Record<GeoScope, string> = {
  kenya: "Kenya",
  "east-africa": "East Africa",
  africa: "Africa",
  global: "Global",
};

/**
 * Geography is no longer a category, so there are no gateway categories.
 * Kept so older call sites keep compiling.
 */
export function geoGateways(_scope: string | null | undefined): string[] {
  return [];
}

const NODE_BY_CATEGORY = new Map(TAXONOMY.map((n) => [n.category, n]));

export function sectionsFor(category: string): Section[] {
  const node = NODE_BY_CATEGORY.get(normalizeCategory(category, "general"));
  return node?.sections ?? NODE_BY_CATEGORY.get("general")!.sections;
}

export function sectionFor(
  category: string,
  sectionSlug: string | null | undefined,
): Section | null {
  if (!sectionSlug) return null;
  return sectionsFor(category).find((s) => s.slug === sectionSlug) ?? null;
}

export function subsectionsFor(
  category: string,
  sectionSlug: string | null | undefined,
): Subsection[] {
  return sectionFor(category, sectionSlug)?.subsections ?? [];
}

export function defaultSectionFor(category: string): Section {
  return sectionsFor(category)[0]!;
}

export function sectionLabel(category: string, sectionSlug: string | null | undefined): string {
  return sectionFor(category, sectionSlug)?.label ?? defaultSectionFor(category).label;
}

export function subsectionLabel(
  category: string,
  sectionSlug: string | null | undefined,
  subsectionSlug: string | null | undefined,
): string | null {
  if (!subsectionSlug) return null;
  return (
    subsectionsFor(category, sectionSlug).find((s) => s.slug === subsectionSlug)?.label ?? null
  );
}

/** Full breadcrumb: Category > Subcategory > Shelf. */
export function taxonomyPath(
  category: string,
  sectionSlug?: string | null,
  subsectionSlug?: string | null,
): string[] {
  const cat = normalizeCategory(category, "general");
  const label = NEWS_CATEGORIES.find((c) => c.slug === cat)?.label ?? cat;
  const out = [label];
  const sec = sectionFor(cat, sectionSlug);
  if (sec) out.push(sec.label);
  const sub = subsectionLabel(cat, sectionSlug, subsectionSlug);
  if (sub) out.push(sub);
  return out;
}

export function isValidSection(category: string, sectionSlug: string | null | undefined): boolean {
  return !!sectionFor(category, sectionSlug);
}

export function isValidSubsection(
  category: string,
  sectionSlug: string | null | undefined,
  subsectionSlug: string | null | undefined,
): boolean {
  if (!subsectionSlug) return true;
  return subsectionsFor(category, sectionSlug).some((s) => s.slug === subsectionSlug);
}

/**
 * Best-effort mapping of an old section slug onto the new taxonomy.
 * Returns null when the shelf no longer exists under the given category.
 */
export function remapLegacySection(
  category: string,
  sectionSlug: string | null | undefined,
): string | null {
  if (!sectionSlug) return null;
  const cat = normalizeCategory(category, "general");
  if (isValidSection(cat, sectionSlug)) return sectionSlug;
  const alias: Record<string, string> = {
    "personal-finance": "household-money",
    banking: "household-money",
    "cost-of-living": "cost-of-living",
    saving: "household-money",
    borrowing: "household-money",
    "jobs-hiring": "employment",
    careers: "employment",
    workplace: "employment",
    labour: "employment",
    "kenya-business": "companies",
    "kenya-economy": "outlook",
    "kenya-markets": "nse",
    "africa-business": "companies",
    "africa-economy": "outlook",
    "africa-markets": "african-exchanges",
    "africa-investment": "foreign-investment",
    "africa-startups": "startups",
    "africa-trade": "trade",
    "africa-technology": "technology",
    "africa-billionaires": "other-african-billionaires",
    "property-construction": "property",
    "transport-logistics": "transport-logistics",
    agribusiness: "agriculture",
    "market-data": "market-data",
    policy: "economic-policy",
  };
  const mapped = alias[sectionSlug];
  return mapped && isValidSection(cat, mapped) ? mapped : null;
}
