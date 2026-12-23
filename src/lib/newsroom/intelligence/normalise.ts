// Mwenendo Story Intelligence — normalisation layer (pure, no I/O).
//
// Every discovered item, whatever channel it arrived on, is converted into one
// structured Story Signal: entities, key numbers, currency, event type,
// geography and a clustering fingerprint. Discovery never fetches article
// bodies — normalisation works on what the machine-readable source gave us.

export type KeyNumber = {
  raw: string;
  value: number | null;
  unit: string | null;
  currency: string | null;
  kind: "money" | "percent" | "count" | "index";
};

export type Entities = {
  companies: string[];
  people: string[];
  institutions: string[];
  industries: string[];
  topics: string[];
};

export type NormalisedSignal = {
  headline: string;
  url: string;
  summary: string;
  publishedAt: string | null;
  author: string | null;
  country: string | null;
  region: string;
  language: string;
  entities: Entities;
  keyNumbers: KeyNumber[];
  currency: string | null;
  eventType: string | null;
  fingerprint: string;
  clusterKey: string;
};

const STOP = new Set([
  "the",
  "a",
  "an",
  "of",
  "in",
  "on",
  "for",
  "to",
  "and",
  "as",
  "at",
  "by",
  "with",
  "from",
  "after",
  "over",
  "into",
  "amid",
  "says",
  "said",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "its",
  "his",
  "her",
  "their",
  "new",
  "how",
  "why",
  "what",
  "will",
  "has",
  "have",
  "up",
  "down",
  "more",
  "than",
  "that",
  "this",
  "it",
  "but",
  "not",
  "you",
  "your",
  "we",
  "our",
]);

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter(
    (t) => t.length > 2 && !STOP.has(t),
  );
}

/** Order-independent identity of a headline; two outlets on one event match. */
export function signalFingerprint(title: string): string {
  return Array.from(new Set(tokens(title)))
    .sort()
    .slice(0, 10)
    .join("-");
}

/** Loose grouping key: the most distinctive terms, in order. */
export function eventKeyFor(title: string): string {
  return tokens(title).slice(0, 6).sort().join("-") || title.toLowerCase().slice(0, 40);
}

export function jaccard(a: string, b: string): number {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const t of A) if (B.has(t)) hit++;
  return hit / (A.size + B.size - hit);
}

// ── Entities ───────────────────────────────────────────────────────────────

const COMPANY_SUFFIX =
  /\b([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,4}\s+(?:Ltd|Limited|PLC|Plc|Inc|Corp|Corporation|Group|Holdings|Bank|Bancorp|Insurance|Sacco|Telecom|Telkom|Airlines|Motors|Energy|Capital|Partners|Ventures|Technologies|Labs|Foods|Breweries|Mills|Cement|Properties|Investments))\b/g;

const KNOWN_COMPANIES = [
  "Safaricom",
  "M-Pesa",
  "Equity Bank",
  "KCB",
  "Co-operative Bank",
  "Absa",
  "Stanbic",
  "NCBA",
  "DTB",
  "I&M",
  "Britam",
  "Jubilee",
  "Kenya Airways",
  "KenGen",
  "Kenya Power",
  "EABL",
  "BAT Kenya",
  "Bamburi",
  "Nation Media",
  "Standard Group",
  "Naivas",
  "Quickmart",
  "Carrefour",
  "Jumia",
  "Twiga Foods",
  "Sendy",
  "Cellulant",
  "Wasoko",
  "M-Kopa",
  "Flutterwave",
  "Paystack",
  "MTN",
  "Airtel",
  "Vodacom",
  "Dangote",
  "Access Bank",
  "GTBank",
  "Shoprite",
  "Starlink",
  "Google",
  "Microsoft",
  "OpenAI",
  "Apple",
  "Amazon",
  "Meta",
  "Nvidia",
  "Tesla",
  "Visa",
  "Mastercard",
];

const INSTITUTIONS = [
  "Central Bank of Kenya",
  "CBK",
  "KNBS",
  "Kenya National Bureau of Statistics",
  "KRA",
  "Kenya Revenue Authority",
  "Capital Markets Authority",
  "CMA",
  "Nairobi Securities Exchange",
  "NSE",
  "National Treasury",
  "Parliament",
  "IMF",
  "World Bank",
  "African Development Bank",
  "AfDB",
  "Afreximbank",
  "COMESA",
  "EAC",
  "African Union",
  "WTO",
  "OPEC",
  "Federal Reserve",
  "European Central Bank",
  "EPRA",
  "Communications Authority",
  "Competition Authority",
];

const PERSON_TITLE =
  /\b(?:CEO|Chief Executive|Chairman|Chairperson|Governor|President|Minister|Cabinet Secretary|CS|CFO|Managing Director|MD|Founder|Co-founder|Dr|Prof)\.?\s+([A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+){0,2})/g;

const INDUSTRY_MAP: Record<string, string[]> = {
  banking: ["bank", "lender", "loan", "credit", "deposit", "sacco", "microfinance"],
  fintech: ["fintech", "mobile money", "m-pesa", "payments", "wallet", "digital lending"],
  telecoms: ["telecom", "network", "spectrum", "broadband", "sim", "data bundle"],
  energy: ["fuel", "petrol", "diesel", "electricity", "power", "solar", "oil", "gas", "epra"],
  agriculture: ["farmer", "tea", "coffee", "maize", "avocado", "agri", "harvest", "fertiliser"],
  manufacturing: ["factory", "manufactur", "plant", "cement", "assembly"],
  retail: ["supermarket", "retail", "shopper", "store", "consumer goods"],
  property: ["property", "real estate", "housing", "rent", "land", "mortgage"],
  transport: ["airline", "aviation", "logistics", "shipping", "port", "matatu", "railway"],
  technology: ["startup", "software", "ai ", "artificial intelligence", "cloud", "app", "platform"],
  markets: ["shares", "stock", "bond", "index", "yield", "ipo", "listing", "investor"],
  macro: ["inflation", "gdp", "shilling", "budget", "tax", "debt", "deficit", "interest rate"],
  jobs: ["jobs", "hiring", "layoff", "salary", "wage", "employment", "workers", "strike"],
};

function uniq(list: string[], cap = 8): string[] {
  return Array.from(new Set(list.map((s) => s.trim()).filter(Boolean))).slice(0, cap);
}

export function extractEntities(text: string): Entities {
  const companies: string[] = [];
  for (const m of text.matchAll(COMPANY_SUFFIX)) companies.push(m[1]);
  for (const name of KNOWN_COMPANIES)
    if (new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text))
      companies.push(name);

  const people: string[] = [];
  for (const m of text.matchAll(PERSON_TITLE)) people.push(m[1]);

  const institutions = INSTITUTIONS.filter((i) =>
    new RegExp(`\\b${i.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, i.length <= 4 ? "" : "i").test(
      text,
    ),
  );

  const lower = ` ${text.toLowerCase()} `;
  const industries = Object.entries(INDUSTRY_MAP)
    .filter(([, kws]) => kws.some((k) => lower.includes(k)))
    .map(([id]) => id);

  return {
    companies: uniq(companies),
    people: uniq(people, 6),
    institutions: uniq(institutions, 6),
    industries: uniq(industries, 6),
    topics: [],
  };
}

// ── Numbers ────────────────────────────────────────────────────────────────

const SCALES: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  mn: 1e6,
  million: 1e6,
  bn: 1e9,
  b: 1e9,
  billion: 1e9,
  tn: 1e12,
  trillion: 1e12,
};

const MONEY =
  /(KSh|Ksh|KES|Sh|\$|USD|US\$|€|EUR|£|GBP|R|ZAR|₦|NGN|TSh|USh)\s?([\d,]+(?:\.\d+)?)\s?(trillion|billion|million|thousand|tn|bn|mn|[kmb]n?)?/gi;
const PERCENT =
  /([\d,]+(?:\.\d+)?)\s?(?:%|per cent|percent|percentage points?|bps|basis points?)/gi;

function num(raw: string): number | null {
  const n = Number(raw.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function extractKeyNumbers(text: string): KeyNumber[] {
  const out: KeyNumber[] = [];
  for (const m of text.matchAll(MONEY)) {
    const scale = m[3] ? (SCALES[m[3].toLowerCase()] ?? 1) : 1;
    const base = num(m[2]);
    out.push({
      raw: m[0].trim(),
      value: base == null ? null : base * scale,
      unit: m[3] ? m[3].toLowerCase() : null,
      currency: m[1].toUpperCase().replace("US$", "USD").replace("$", "USD"),
      kind: "money",
    });
  }
  for (const m of text.matchAll(PERCENT)) {
    out.push({ raw: m[0].trim(), value: num(m[1]), unit: "%", currency: null, kind: "percent" });
  }
  return out.slice(0, 6);
}

export function primaryCurrency(numbers: KeyNumber[]): string | null {
  return numbers.find((n) => n.currency)?.currency ?? null;
}

// ── Event type ─────────────────────────────────────────────────────────────

const EVENT_TYPES: Array<[string, RegExp]> = [
  ["monetary-policy", /\b(central bank|mpc|monetary policy|benchmark rate|base rate|repo rate)\b/i],
  ["inflation-data", /\b(inflation|consumer price|cpi|cost of living index)\b/i],
  ["statistics", /\b(gdp|economic survey|statistics bureau|knbs|census|unemployment rate)\b/i],
  [
    "earnings",
    /\b(profit|earnings|half-year|full-year|results|revenue rose|net income|loss after tax)\b/i,
  ],
  ["funding", /\b(raises?|funding round|seed round|series [a-e]\b|investment of|backed by)\b/i],
  ["merger", /\b(acquir|merger|takeover|buys? stake|divest|sells? unit)\b/i],
  ["ipo", /\b(ipo|initial public offering|lists? on the|cross-list|rights issue)\b/i],
  ["layoffs", /\b(layoff|job cuts|redundanc|retrench|sacks? staff|hiring freeze)\b/i],
  [
    "regulation",
    /\b(regulator|licence|license|approval|bans?|directive|gazette|compliance|fined)\b/i,
  ],
  ["tax-policy", /\b(tax|levy|duty|finance bill|kra|vat|excise)\b/i],
  [
    "market-move",
    /\b(shares? (rose|fell|gained|dropped)|index|shilling (weakens|strengthens)|bond yield|stock)\b/i,
  ],
  ["price-change", /\b(fuel prices|price (increase|cut|hike)|tariff|cost of|hiked|slashed)\b/i],
  ["launch", /\b(launch|unveils?|rolls? out|opens? new|introduces?)\b/i],
  ["labour", /\b(strike|union|minimum wage|salary review|workers protest)\b/i],
];

export function detectEventType(text: string): string | null {
  for (const [id, re] of EVENT_TYPES) if (re.test(text)) return id;
  return null;
}

// ── Geography ──────────────────────────────────────────────────────────────

const COUNTRIES: Array<[string, RegExp]> = [
  ["KE", /\b(kenya|kenyan|nairobi|mombasa|kisumu|nakuru|shilling|ksh)\b/i],
  ["TZ", /\b(tanzania|dar es salaam|tanzanian)\b/i],
  ["UG", /\b(uganda|kampala|ugandan)\b/i],
  ["RW", /\b(rwanda|kigali)\b/i],
  ["ET", /\b(ethiopia|addis ababa)\b/i],
  ["NG", /\b(nigeria|lagos|abuja|naira)\b/i],
  ["ZA", /\b(south africa|johannesburg|cape town|rand)\b/i],
  ["GH", /\b(ghana|accra|cedi)\b/i],
  ["EG", /\b(egypt|cairo)\b/i],
];

export function detectCountry(text: string): string | null {
  for (const [code, re] of COUNTRIES) if (re.test(text)) return code;
  return null;
}

export function regionFor(country: string | null): string {
  if (!country) return "WORLD";
  if (country === "KE") return "KE";
  if (["TZ", "UG", "RW", "BI", "SS", "ET"].includes(country)) return "EA";
  if (["NG", "ZA", "GH", "EG", "MA", "SN", "CI"].includes(country)) return "AF";
  return "WORLD";
}

// ── Main entry ─────────────────────────────────────────────────────────────

export function normaliseItem(input: {
  title: string;
  url: string;
  snippet?: string | null;
  publishedAt?: string | null;
  author?: string | null;
  country?: string | null;
  region?: string | null;
  language?: string | null;
}): NormalisedSignal {
  const headline = (input.title ?? "").replace(/\s+/g, " ").trim();
  const summary = (input.snippet ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
  const text = `${headline}. ${summary}`;
  const keyNumbers = extractKeyNumbers(text);
  const country = input.country ?? detectCountry(text);
  const entities = extractEntities(text);
  return {
    headline,
    url: input.url,
    summary,
    publishedAt: input.publishedAt ?? null,
    author: input.author ?? null,
    country,
    region: input.region ?? regionFor(country),
    language: input.language ?? "en",
    entities,
    keyNumbers,
    currency: primaryCurrency(keyNumbers),
    eventType: detectEventType(text),
    fingerprint: signalFingerprint(headline),
    clusterKey: eventKeyFor(headline),
  };
}
