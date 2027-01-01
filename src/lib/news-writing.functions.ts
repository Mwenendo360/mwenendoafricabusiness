import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import {
  GEMINI_MODELS,
  geminiJson,
  geminiMultimodalJson,
  type MultimodalInputPart,
} from "@/lib/gemini/server";

const ToneEnum = z.enum([
  "neutral-newsroom",
  "explanatory",
  "punchy-tabloid",
  "analytical",
  "conversational",
]);

const LengthEnum = z.enum(["short", "standard", "long"]);

const CategoryEnum = z.enum([
  // Mwenendo pillars
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
  // Mwenendo business sections
  "business",
  "money",
  "markets",
  "economy",
  "work",
  "billionaires",
  "kenya",
  "africa",
  // previous destinations kept so historical rows keep validating
  "hustle",
  "tech",
  "brands",
  "trends",
  "property",
  "power",
  // legacy slugs kept so existing rows keep validating
  "general",
  "politics",
  "technology",
  "science",
  "health",
  "sports",
  "entertainment",
  "world",
  "climate",
  "education",
]);

// AI requests run through `@/lib/gemini/server` (`GEMINI_MODELS.text`, free-tier with lite fallback).

async function styleGuideText(
  tone: z.infer<typeof ToneEnum>,
  styleGuide?: string,
  formatHint?: string,
): Promise<string> {
  const {
    VOICE_DIRECTIVE,
    PLAIN_LANGUAGE_DIRECTIVE,
    PUNCTUATION_DIRECTIVE,
    HEADLINE_DIRECTIVE,
    KEY_HIGHLIGHTS_DIRECTIVE,
    STRUCTURE_DIRECTIVE,
    ATTRIBUTION_POLICY_DIRECTIVE,
    INTERNAL_LINKING_DIRECTIVE,
    CONVERSATIONAL_EXPLAINER_DIRECTIVE,
    isConversationalFormat,
    currencyDirective,
  } = await import("@/lib/newsroom/style-guide.server");

  const toneMap: Record<z.infer<typeof ToneEnum>, string> = {
    "neutral-newsroom":
      "Mwenendo newsroom voice: calm, authoritative, active voice, clear British English, zero editorialising.",
    explanatory:
      "Explanatory voice: define jargon and acronyms on first use, short paragraphs, everyday Kenyan/African stakes.",
    "punchy-tabloid":
      "Crisp, energetic headline-led business prose: strong verbs, concrete nouns, strictly verified.",
    analytical:
      "Analytical, evidence-led, measured prose separating confirmed facts from claims and Mwenendo analysis.",
    conversational:
      "Conversational explainer voice: smart, plain-spoken British English with relatable local prices and direct reader address.",
  };

  const currency = await currencyDirective();
  const conversational =
    tone === "conversational" || isConversationalFormat(formatHint)
      ? CONVERSATIONAL_EXPLAINER_DIRECTIVE
      : "";

  return [
    `Tone: ${toneMap[tone]}`,
    VOICE_DIRECTIVE,
    PLAIN_LANGUAGE_DIRECTIVE,
    PUNCTUATION_DIRECTIVE,
    HEADLINE_DIRECTIVE,
    KEY_HIGHLIGHTS_DIRECTIVE,
    STRUCTURE_DIRECTIVE,
    ATTRIBUTION_POLICY_DIRECTIVE,
    INTERNAL_LINKING_DIRECTIVE,
    currency,
    conversational,
    styleGuide?.trim() ? `Additional desk direction:\n${styleGuide.trim()}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
}

async function scrubEditorialOutput(fields: {
  headline?: string;
  lead?: string;
  body?: string;
  summary?: string;
  key_points?: string[];
  kind?: string;
}) {
  const [
    {
      scrubHouseStyle,
      limitEditorialDecimals,
      opensWithQuestionWord,
      repairQuestionHeadline,
      stripAsteriskEmphasis,
      stripLabelPrefix,
    },
    { normaliseBritishSpelling },
    { reviewArticleBody },
    { formatArticleBody },
  ] = await Promise.all([
    import("@/lib/newsroom/style-guide.server"),
    import("@/lib/newsroom/editorial-text"),
    import("@/lib/newsroom/prepublish-review"),
    import("@/lib/newsroom/format"),
  ]);

  const cleanLine = (v: string) =>
    normaliseBritishSpelling(limitEditorialDecimals(scrubHouseStyle(v))).trim();

  let headline = fields.headline;
  if (headline !== undefined && headline !== "INSUFFICIENT_SOURCES") {
    headline = stripLabelPrefix(cleanLine(headline)).replace(/[.]+$/, "").trim();
    if (opensWithQuestionWord(headline, fields.kind)) {
      headline = repairQuestionHeadline(headline);
    }
  }

  const lead =
    fields.lead !== undefined ? stripAsteriskEmphasis(cleanLine(fields.lead)) : undefined;

  const body =
    fields.body !== undefined
      ? formatArticleBody(reviewArticleBody(cleanLine(fields.body)).body)
      : undefined;

  const summary = fields.summary !== undefined ? cleanLine(fields.summary) : undefined;
  const key_points =
    fields.key_points !== undefined
      ? fields.key_points.map((p) => stripAsteriskEmphasis(cleanLine(p))).filter(Boolean)
      : undefined;

  return { headline, lead, body, summary, key_points };
}

// ── Headlines ──────────────────────────────────────────────────────────────

const HeadlinesSchema = z.object({
  headlines: z
    .array(
      z.object({
        headline: z.string(),
        lead: z.string(),
      }),
    )
    .min(1)
    .max(8),
});

export const generateHeadlines = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        brief: z.string().trim().min(10).max(4000),
        tone: ToneEnum.default("neutral-newsroom"),
        styleGuide: z.string().max(2000).optional(),
        count: z.number().int().min(3).max(8).default(5),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const system = `You are a senior Mwenendo news editor. Generate distinct headline + lead pairs for a story brief.

Rules:
- Headlines: 8 to 16 words, declarative, NEVER open with a question word (Why, How, What, When, Where, Who, Which), zero em dashes, zero jargon, KSh first if amounts appear, no clickbait, no ALL CAPS, no emoji.
- Leads: single-sentence Key Highlight teaser (12 to 18 words) that draws the reader in without summarising away the story or repeating the headline.
- Vary angle across variants (straight news, wallet/business impact, market signal, regional context).
- Never invent facts not present in the brief.

${await styleGuideText(data.tone, data.styleGuide)}`;

    const raw = await geminiJson<z.infer<typeof HeadlinesSchema>>({
      model: GEMINI_MODELS.text,
      thinkingLevel: "minimal",
      system,
      user: `Brief:\n${data.brief}\n\nReturn exactly ${data.count} variants as JSON: { "headlines": [{ "headline": string, "lead": string }] }.`,
      schema: {
        type: "object",
        properties: {
          headlines: {
            type: "array",
            items: {
              type: "object",
              properties: {
                headline: { type: "string" },
                lead: { type: "string" },
              },
              required: ["headline", "lead"],
            },
          },
        },
        required: ["headlines"],
      },
    });

    const parsed = HeadlinesSchema.parse(raw);
    const cleaned = await Promise.all(
      parsed.headlines.map(async (item) => {
        const res = await scrubEditorialOutput({ headline: item.headline, lead: item.lead });
        return {
          headline: res.headline ?? item.headline,
          lead: res.lead ?? item.lead,
        };
      }),
    );
    return { headlines: cleaned };
  });

// ── Article ────────────────────────────────────────────────────────────────

const ArticleSchema = z.object({
  headline: z.string(),
  lead: z.string(),
  body: z.string(),
});

const FormatEnum = z.enum([
  "breaking", // ≥300 words
  "standard", // ≥350 words (developing / standard news)
  "feature", // ≥500 words (features, analysis, explainers, special)
]);

export const generateArticle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        brief: z.string().trim().min(10).max(4000),
        headline: z.string().max(300).optional(),
        lead: z.string().max(1000).optional(),
        tone: ToneEnum.default("neutral-newsroom"),
        length: LengthEnum.default("standard"),
        format: FormatEnum.optional(),
        styleGuide: z.string().max(2000).optional(),
        sources: z
          .array(
            z.object({
              title: z.string().max(300),
              url: z.string().url().max(2048),
            }),
          )
          .max(20)
          .optional(),
        internal_links: z
          .array(
            z.object({
              title: z.string().max(300),
              url: z.string().max(2048),
            }),
          )
          .max(10)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    // Map length to format if format not given
    const format: z.infer<typeof FormatEnum> =
      data.format ??
      (data.length === "short" ? "breaking" : data.length === "long" ? "feature" : "standard");

    const minWords: Record<z.infer<typeof FormatEnum>, number> = {
      breaking: 300,
      standard: 350,
      feature: 500,
    };
    const wordTarget: Record<z.infer<typeof FormatEnum>, string> = {
      breaking: "minimum 300 words; tight inverted-pyramid breaking-news style.",
      standard: "minimum 350 words; developing / standard news article.",
      feature: "minimum 500 words; feature, analysis, or explainer with depth.",
    };

    const sourcesBlock =
      data.sources && data.sources.length > 0
        ? `Credible sources (attribute in sentence from paragraph two onward as inline Markdown links [source name](url)):\n${data.sources.map((s) => `- ${s.title} — ${s.url}`).join("\n")}`
        : "No external sources were provided. You MUST still include at least 2 hyperlinks to credible original sources you can cite reliably from the brief; if you cannot, return an error in the headline field saying 'INSUFFICIENT_SOURCES' and leave body empty.";

    const internalBlock =
      data.internal_links && data.internal_links.length > 0
        ? `Internal links to related Mwenendo articles (weave 2 as natural 2 to 6 word descriptive inline links where topically relevant):\n${data.internal_links.map((s) => `- ${s.title} — ${s.url}`).join("\n")}`
        : "";

    const system = `You are a senior Mwenendo staff writer. Produce a publish-ready news article from the brief in clear British English.

STRUCTURE RULES (non-negotiable):
- Length: ${wordTarget[format]} (hard floor: at least 300 words across at least 3 prose paragraphs; never write a thin brief under 300 words without verified background, context, and what led to the development).
- Headline: 8 to 16 words, declarative, NEVER open with a question word (Why, How, What, When, Where, Who, Which), zero em dashes.
- Lead field: a sharp single-sentence teaser Key Highlight (12 to 18 words) that complements the headline without repeating the opening paragraph or attributing any source.
- Inverted pyramid (mandatory): order facts from most to least important — (1) lead with core verified news (what, who, where, when) with zero source citation in paragraph 1; (2) supporting facts, figures and exact inline source attribution woven naturally inside the clause ("[Reuters](url) reported that...", "Figures from [the Treasury](url) show...", ", [Bloomberg](url) noted.") from paragraph 2 onward (never tack ", according to [Source]." onto sentence ends or use vague wording like "Recent reporting via Google News"); (3) significance and practical impact for ordinary readers; (4) context and background; (5) what happens next.
- Insert a story-specific Markdown H2 subheading (## …) every 250 to 300 words: two to four words (four words or fewer), catchy, descriptive, SEO-friendly, plain sentence case, never generic labels like "What happened?" or "The details".
- Never insert tables, charts or infographics before the opening intro or the second paragraph; keep the first two paragraphs clean prose.
- Include inline Markdown hyperlinks to credible primary sources (never link local media outlets; name them in plain prose) and no trailing "## Sources" or "## In Summary" block.
- Every money amount puts Kenya Shillings (KSh) first, with the foreign figure in brackets, max two decimal places.
- Write with genuine human reporter rhythm and everyday common-person words: vary sentence length, replace finance/policy jargon ("monetary policy stance", "fiscal consolidation", "yield curve", "basis points", "YoY") with plain everyday English, and make sure someone without a business degree gets the human stake immediately.
- Plain Markdown only. Do not include the headline or a "Kicker:" line inside the body field.
- Do not invent quotes, names, statistics, or sources. Zero AI fluff, zero throat-clearing, zero em dashes, zero emoji, zero canned AI phrases ("this matters because", "it is important/worth noting", "delve", "landscape", "underscore", "crucial", "tapestry", "testament to", "in conclusion", "only time will tell").

${sourcesBlock}

${internalBlock}

${await styleGuideText(data.tone, data.styleGuide, format)}`;

    const userParts = [
      `Brief:\n${data.brief}`,
      data.headline ? `Use this headline (you may refine slightly): ${data.headline}` : null,
      data.lead
        ? `Use this lead as the teaser highlight (you may refine slightly): ${data.lead}`
        : null,
    ]
      .filter(Boolean)
      .join("\n\n");

    const raw = await geminiJson<z.infer<typeof ArticleSchema>>({
      model: GEMINI_MODELS.text,
      thinkingLevel: "low",
      system,
      user: `${userParts}\n\nReturn JSON: { "headline": string, "lead": string, "body": string }.`,
      schema: {
        type: "object",
        properties: {
          headline: { type: "string" },
          lead: { type: "string" },
          body: { type: "string" },
        },
        required: ["headline", "lead", "body"],
      },
    });

    const parsedRaw = ArticleSchema.parse(raw);

    if (parsedRaw.headline === "INSUFFICIENT_SOURCES") {
      throw new Error("Add at least 2 credible source URLs to the brief before generating.");
    }

    const scrubbed = await scrubEditorialOutput({
      headline: parsedRaw.headline,
      lead: parsedRaw.lead,
      body: parsedRaw.body,
    });
    const parsed = {
      headline: scrubbed.headline ?? parsedRaw.headline,
      lead: scrubbed.lead ?? parsedRaw.lead,
      body: scrubbed.body ?? parsedRaw.body,
    };

    // Soft validation — surfaced to caller so the UI can warn
    const wordCount = parsed.body.trim().split(/\s+/).length;
    const linkCount = (parsed.body.match(/\]\(https?:\/\//g) ?? []).length;
    const subheadCount = (parsed.body.match(/^##\s+/gm) ?? []).length;

    return {
      ...parsed,
      meta: {
        format,
        wordCount,
        minWords: minWords[format],
        linkCount,
        subheadCount,
        meetsLength: wordCount >= minWords[format],
        meetsLinks: linkCount >= 2,
        meetsSubheads: subheadCount >= 1,
      },
    };
  });

// ── Trending headlines (Firecrawl-backed, credible sources only) ───────────

const CREDIBLE_SOURCES: { domain: string; name: string }[] = [
  { domain: "reuters.com", name: "Reuters" },
  { domain: "apnews.com", name: "Associated Press" },
  { domain: "bbc.com", name: "BBC" },
  { domain: "bbc.co.uk", name: "BBC" },
  { domain: "bloomberg.com", name: "Bloomberg" },
  { domain: "ft.com", name: "Financial Times" },
  { domain: "nytimes.com", name: "The New York Times" },
  { domain: "wsj.com", name: "The Wall Street Journal" },
  { domain: "washingtonpost.com", name: "The Washington Post" },
  { domain: "theguardian.com", name: "The Guardian" },
  { domain: "aljazeera.com", name: "Al Jazeera" },
  { domain: "npr.org", name: "NPR" },
  { domain: "economist.com", name: "The Economist" },
  { domain: "cnbc.com", name: "CNBC" },
  { domain: "axios.com", name: "Axios" },
  { domain: "politico.com", name: "Politico" },
  { domain: "nature.com", name: "Nature" },
  { domain: "sciencemag.org", name: "Science" },
  { domain: "nation.africa", name: "Daily Nation" },
  { domain: "standardmedia.co.ke", name: "The Standard" },
  { domain: "businessdaily.co.ke", name: "Business Daily" },
  { domain: "theeastafrican.co.ke", name: "The East African" },
];

function sourceLabel(url: string): { domain: string; name: string } {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    const match = CREDIBLE_SOURCES.find((s) => host === s.domain || host.endsWith(`.${s.domain}`));
    return match ?? { domain: host, name: host };
  } catch {
    return { domain: "", name: "Unknown" };
  }
}

function extractDate(meta: Record<string, unknown> | undefined, url: string): string | null {
  if (meta) {
    const candidates = [
      "publishedDate",
      "publishedTime",
      "published_time",
      "datePublished",
      "article:published_time",
      "og:article:published_time",
      "date",
    ];
    for (const k of candidates) {
      const v = meta[k];
      if (typeof v === "string" && v.trim()) {
        const d = new Date(v);
        if (!isNaN(d.getTime())) return d.toISOString();
      }
    }
  }
  // Fallback: try to extract YYYY/MM/DD from URL path
  const m = url.match(/\/(\d{4})\/(\d{1,2})\/(\d{1,2})\//);
  if (m) {
    const d = new Date(`${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`);
    if (!isNaN(d.getTime())) return d.toISOString();
  }
  return null;
}

const FRESHNESS: Record<string, string> = {
  h1: "qdr:h1",
  h3: "qdr:h3",
  h6: "qdr:h6",
  h12: "qdr:h12",
  h24: "qdr:d",
  h48: "qdr:d2",
  day: "qdr:d",
  week: "qdr:w",
  month: "qdr:m",
};

const FreshnessEnum = z.enum([
  "h1",
  "h3",
  "h6",
  "h12",
  "h24",
  "h48",
  "week",
  "month",
  "custom",
  "day",
]);

function mmddyyyy(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) throw new Error("Invalid custom date");
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

// ── Google News RSS (no key required, ranks by virality) ──────────────────

const GOOGLE_NEWS_TOPIC: Record<string, string> = {
  general: "",
  world: "WORLD",
  politics: "NATION",
  business: "BUSINESS",
  technology: "TECHNOLOGY",
  entertainment: "ENTERTAINMENT",
  sports: "SPORTS",
  science: "SCIENCE",
  health: "HEALTH",
  climate: "",
};

// Loose mapping of region label → Google News locale (hl, gl, ceid)
const GN_LOCALES: Record<string, { hl: string; gl: string; ceid: string }> = {
  global: { hl: "en-US", gl: "US", ceid: "US:en" },
  "united states": { hl: "en-US", gl: "US", ceid: "US:en" },
  us: { hl: "en-US", gl: "US", ceid: "US:en" },
  "united kingdom": { hl: "en-GB", gl: "GB", ceid: "GB:en" },
  uk: { hl: "en-GB", gl: "GB", ceid: "GB:en" },
  canada: { hl: "en-CA", gl: "CA", ceid: "CA:en" },
  australia: { hl: "en-AU", gl: "AU", ceid: "AU:en" },
  india: { hl: "en-IN", gl: "IN", ceid: "IN:en" },
  kenya: { hl: "en-KE", gl: "KE", ceid: "KE:en" },
  nigeria: { hl: "en-NG", gl: "NG", ceid: "NG:en" },
  "south africa": { hl: "en-ZA", gl: "ZA", ceid: "ZA:en" },
  germany: { hl: "de", gl: "DE", ceid: "DE:de" },
  france: { hl: "fr", gl: "FR", ceid: "FR:fr" },
  spain: { hl: "es", gl: "ES", ceid: "ES:es" },
  brazil: { hl: "pt-BR", gl: "BR", ceid: "BR:pt-419" },
  japan: { hl: "ja", gl: "JP", ceid: "JP:ja" },
};

function gnLocale(region: string) {
  return GN_LOCALES[region.trim().toLowerCase()] ?? GN_LOCALES.global;
}

function gnWhen(freshness: string): string | null {
  // Google News supports `when:` operator in search queries
  switch (freshness) {
    case "h1":
      return "1h";
    case "h3":
      return "3h";
    case "h6":
      return "6h";
    case "h12":
      return "12h";
    case "h24":
    case "day":
      return "1d";
    case "h48":
      return "2d";
    case "week":
      return "7d";
    case "month":
      return "30d";
    default:
      return null;
  }
}

type GNItem = {
  headline: string;
  url: string;
  snippet: string;
  source: string;
  domain: string;
  publishedAt: string | null;
};

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, "")
    .trim();
}

function parseGoogleNewsRss(xml: string): GNItem[] {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  const out: GNItem[] = [];
  for (const b of blocks) {
    const titleRaw = b.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    const linkRaw = b.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? "";
    const pub = b.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] ?? "";
    const srcMatch = b.match(/<source[^>]*url=["']([^"']+)["'][^>]*>([\s\S]*?)<\/source>/i);
    const desc = b.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1] ?? "";

    const url = decodeXml(linkRaw);
    const fullTitle = decodeXml(titleRaw);
    if (!url || !fullTitle) continue;

    // Google formats titles as "Headline - Source"; strip trailing source if present
    const sourceName = srcMatch ? decodeXml(srcMatch[2]) : "";
    let headline = fullTitle;
    if (sourceName && headline.endsWith(` - ${sourceName}`)) {
      headline = headline.slice(0, -1 * (sourceName.length + 3)).trim();
    }

    let domain = "";
    try {
      const sourceHomeUrl = srcMatch?.[1];
      if (sourceHomeUrl) domain = new URL(sourceHomeUrl).hostname.replace(/^www\./, "");
      else domain = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      /* noop */
    }

    let publishedAt: string | null = null;
    if (pub) {
      const d = new Date(pub);
      if (!isNaN(d.getTime())) publishedAt = d.toISOString();
    }

    out.push({
      headline,
      url,
      snippet: decodeXml(desc).slice(0, 320),
      source: sourceName || domain || "Primary publication",
      domain,
      publishedAt,
    });
  }
  return out;
}

const GENERIC_TOPIC_RE =
  /^(top stories?|top news|breaking(?: news)?|trending|latest(?: news)?|headlines?|news)$/i;

async function fetchGoogleNews(opts: {
  region: string;
  category: string;
  topic?: string;
  freshness: string;
}): Promise<GNItem[]> {
  const loc = gnLocale(opts.region);
  const params = `hl=${loc.hl}&gl=${loc.gl}&ceid=${loc.ceid}`;
  const topicSection = GOOGLE_NEWS_TOPIC[opts.category] ?? "";
  const rawUserTopic = opts.topic?.trim();
  // Ignore generic topic strings like "Top stories" that pollute regional results.
  const userTopic = rawUserTopic && !GENERIC_TOPIC_RE.test(rawUserTopic) ? rawUserTopic : "";
  const when = gnWhen(opts.freshness);
  const isGlobal = opts.region.trim().toLowerCase() === "global";
  const regionQualifier = !isGlobal ? opts.region.trim() : "";

  // Try the most specific URL first, then broader fallbacks so the selected
  // region always returns something rather than an empty list.
  const urls: string[] = [];

  if (userTopic) {
    const qBase = regionQualifier ? `${userTopic} ${regionQualifier}` : userTopic;
    urls.push(
      `https://news.google.com/rss/search?q=${encodeURIComponent(when ? `${qBase} when:${when}` : qBase)}&${params}`,
    );
    urls.push(`https://news.google.com/rss/search?q=${encodeURIComponent(qBase)}&${params}`);
    // Final fallback: category/topic section for the locale
    if (topicSection) {
      urls.push(`https://news.google.com/rss/headlines/section/topic/${topicSection}?${params}`);
    }
  } else if (topicSection) {
    // Topic sections honour hl/gl/ceid, so this already returns regional headlines.
    urls.push(`https://news.google.com/rss/headlines/section/topic/${topicSection}?${params}`);
    urls.push(`https://news.google.com/rss?${params}`);
  } else {
    // No topic + general category → true "top stories" for the locale.
    urls.push(`https://news.google.com/rss?${params}`);
    if (when) {
      const qBase = regionQualifier ? `news ${regionQualifier}` : "news";
      urls.push(
        `https://news.google.com/rss/search?q=${encodeURIComponent(`${qBase} when:${when}`)}&${params}`,
      );
    }
  }

  for (const url of urls) {
    try {
      const r = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; Mwenendo-Studio/1.0; +https://mwenendoafrica.business)",
          Accept: "application/rss+xml,application/xml,text/xml,*/*",
        },
      });
      if (!r.ok) continue;
      const xml = await r.text();
      const items = parseGoogleNewsRss(xml);
      if (items.length > 0) return items;
    } catch {
      // try next url
    }
  }
  return [];
}

/**
 * Top Stories discovery.
 *
 *   Enabled sources → parallel fetch → aggregate → deduplicate → cluster →
 *   rank → top stories
 *
 * The engine lives in `@/lib/newsroom/top-stories.server`; this function is a
 * thin, authenticated wrapper. It never throws on an empty desk: it returns
 * the precise reason plus full discovery diagnostics so the picker can explain
 * what happened.
 */
export const fetchTrendingHeadlines = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        region: z.string().trim().min(1).max(120).default("Global"),
        category: CategoryEnum.default("general"),
        topic: z.string().trim().max(200).optional(),
        freshness: FreshnessEnum.default("h24"),
        customFrom: z.string().trim().optional(),
        customTo: z.string().trim().optional(),
        count: z.number().int().min(3).max(10).default(10),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { discoverTopStories } = await import("@/lib/newsroom/top-stories.server");
    const { headlines, diagnostics, cached } = await discoverTopStories({
      region: data.region,
      category: data.category,
      topic: data.topic,
      freshness: data.freshness,
      customFrom: data.customFrom,
      customTo: data.customTo,
      count: data.count,
      curated: CREDIBLE_SOURCES,
    });

    return {
      headlines,
      cached,
      diagnostics,
      reason: diagnostics.reason,
      region: data.region,
      category: data.category,
      topic: data.topic ?? null,
      freshness: data.freshness,
    };
  });

// ── Video → Article ────────────────────────────────────────────────────────

const VideoArticleSchema = z.object({
  headline: z.string(),
  lead: z.string(),
  body: z.string(),
  summary: z.string(),
  key_points: z.array(z.string()).max(12).default([]),
});

const VideoArticleKind = z.enum(["news", "feature", "analysis"]);

function isYouTubeUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return /(^|\.)youtube\.com$/.test(u.hostname) || u.hostname === "youtu.be";
  } catch {
    return false;
  }
}

async function fetchPageContext(url: string): Promise<string | null> {
  try {
    const { extractUrl } = await import("@/lib/newsroom/extract.server");
    const r = await extractUrl(url, { maxChars: 8000 });
    if (!r) return null;
    const combined = [
      r.title && `TITLE: ${r.title}`,
      r.publishedAt && `PUBLISHED: ${r.publishedAt}`,
      r.text && `PAGE CONTENT:\n${r.text}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    return combined || null;
  } catch {
    return null;
  }
}

export const analyzeVideoToArticle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        video_url: z.string().url().max(2048),
        kind: VideoArticleKind.default("news"),
        transcript: z.string().max(40000).optional(),
        notes: z.string().max(4000).optional(),
        tone: ToneEnum.default("neutral-newsroom"),
        length: LengthEnum.default("standard"),
        styleGuide: z.string().max(2000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const kindGuide: Record<z.infer<typeof VideoArticleKind>, string> = {
      news: "Straight news article in inverted-pyramid style. Lead with the most important facts (who/what/when/where/why). Neutral, sourced, no opinion.",
      feature:
        "Feature story with a strong narrative arc — scene-setting opener, human angle, context, supporting voices, and a reflective close. Vivid but factual.",
      analysis:
        "Analytical article that explains what the video reveals, why it matters, the broader context, competing perspectives, and likely implications. Evidence-led, never speculative.",
    };

    const lengthTarget: Record<z.infer<typeof LengthEnum>, string> = {
      short: "≥350 words",
      standard: "≥600 words",
      long: "≥900 words",
    };

    const youTube = isYouTubeUrl(data.video_url);
    const pageContext = data.transcript?.trim() ? null : await fetchPageContext(data.video_url);

    const contextBlock = data.transcript?.trim()
      ? `VIDEO TRANSCRIPT (verbatim — use this as the primary source of truth):\n${data.transcript.trim().slice(0, 30000)}`
      : pageContext
        ? `VIDEO PAGE CONTEXT (scraped from the video page — title, description, captions excerpt; treat as secondary):\n${pageContext}`
        : `No transcript or page context was retrievable for this video. Work from the URL, the video platform (${youTube ? "YouTube" : new URL(data.video_url).hostname}), and the reporter's notes. Do NOT invent specifics (names, quotes, numbers, dates). If a detail is unverifiable, write generally or omit it.`;

    const system = `You are a senior Mwenendo multimedia journalist. You will analyse a video and produce a publish-ready ${data.kind} article based on its content in British English.

ARTICLE TYPE: ${data.kind.toUpperCase()}
${kindGuide[data.kind]}

STRUCTURE RULES (non-negotiable):
- Length target: ${lengthTarget[data.length]}.
- Headline: 8 to 16 words, declarative, NEVER open with a question word (Why, How, What, When, Where, Who, Which), zero em dashes.
- Lead field: a single-sentence Key Highlight teaser (12 to 18 words) that draws the reader in without repeating the opening paragraph or citing sources.
- Inverted pyramid (mandatory): core verified news first (paragraph 1, zero source citation), then supporting evidence/figures and seamless active-verb attribution from paragraph 2 onward (never tacking ", according to [Source]." onto sentence ends or vague wording like "via Google News"), then significance/impact for ordinary readers, context/background, and what happens next.
- Insert a story-specific Markdown H2 (## …) subheading every 250 to 300 words: two to four words (four words or fewer), catchy, descriptive, SEO-friendly, plain sentence case, never generic labels like "What happened?" or "The details".
- Never place tables, charts or infographics before the introduction or the second paragraph.
- Cite the video itself as a source with a concise inline Markdown link inside the sentence from paragraph two onward: [video descriptor](${data.video_url}).
- Plain Markdown only. Do not include the headline, "Kicker:", "# Key highlights", or trailing "## Sources" / "## In Summary" in the body field.
- Attribute claims smoothly in human journalistic prose ("[Speaker] said in the clip…", "the footage shows…") and write in plain common-person English with zero unexplained finance or policy jargon. Put money figures in KSh first with foreign amounts in brackets.
- NEVER fabricate quotes, statistics, names, or facts not supported by the provided context.
- Zero AI fluff, zero throat-clearing, zero em dashes, zero emoji, zero banned AI phrases ("it is worth/important to note", "in conclusion", "this matters because", "delve", "landscape", "underscore", "crucial", "tapestry").

Also return:
- A 2–3 sentence summary of what the video covers (for the brief).
- 4–8 key_points the video makes (short bullet phrases).

${await styleGuideText(data.tone, data.styleGuide, data.kind)}`;

    const userParts = [
      `VIDEO URL: ${data.video_url}`,
      `PLATFORM: ${youTube ? "YouTube" : new URL(data.video_url).hostname}`,
      data.notes?.trim() ? `REPORTER NOTES:\n${data.notes.trim()}` : null,
      contextBlock,
      `Produce the ${data.kind} article now.`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const raw = await geminiJson<z.infer<typeof VideoArticleSchema>>({
      model: GEMINI_MODELS.text,
      thinkingLevel: "low",
      system,
      user: `${userParts}\n\nReturn JSON: { "headline": string, "lead": string, "body": string, "summary": string, "key_points": [string] }.`,
      schema: {
        type: "object",
        properties: {
          headline: { type: "string" },
          lead: { type: "string" },
          body: { type: "string" },
          summary: { type: "string" },
          key_points: { type: "array", items: { type: "string" } },
        },
        required: ["headline", "lead", "body", "summary", "key_points"],
      },
    });

    const parsedRaw = VideoArticleSchema.parse(raw);
    const scrubbed = await scrubEditorialOutput({
      headline: parsedRaw.headline,
      lead: parsedRaw.lead,
      body: parsedRaw.body,
      summary: parsedRaw.summary,
      key_points: parsedRaw.key_points,
      kind: data.kind,
    });
    const parsed = {
      headline: scrubbed.headline ?? parsedRaw.headline,
      lead: scrubbed.lead ?? parsedRaw.lead,
      body: scrubbed.body ?? parsedRaw.body,
      summary: scrubbed.summary ?? parsedRaw.summary,
      key_points: scrubbed.key_points ?? parsedRaw.key_points,
    };

    const wordCount = parsed.body.trim().split(/\s+/).length;
    const linkCount = (parsed.body.match(/\]\(https?:\/\//g) ?? []).length;
    const subheadCount = (parsed.body.match(/^##\s+/gm) ?? []).length;

    return {
      ...parsed,
      meta: {
        kind: data.kind,
        wordCount,
        linkCount,
        subheadCount,
        usedTranscript: Boolean(data.transcript?.trim()),
        usedPageContext: Boolean(pageContext),
        video_url: data.video_url,
      },
    };
  });

// ── Social Post → Article ──────────────────────────────────────────────────

const SocialArticleSchema = z.object({
  headline: z.string(),
  lead: z.string(),
  body: z.string(),
  summary: z.string(),
  key_points: z.array(z.string()).max(12).default([]),
});

const SocialArticleKind = z.enum(["news", "feature", "analysis"]);

function detectSocialPlatform(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    if (host.includes("twitter.com") || host === "x.com" || host.endsWith(".x.com"))
      return "X (Twitter)";
    if (host.includes("instagram.com")) return "Instagram";
    if (host.includes("tiktok.com")) return "TikTok";
    if (host.includes("facebook.com") || host.includes("fb.watch")) return "Facebook";
    if (host.includes("linkedin.com")) return "LinkedIn";
    if (host.includes("reddit.com")) return "Reddit";
    if (host.includes("threads.net")) return "Threads";
    if (host.includes("youtube.com") || host === "youtu.be") return "YouTube";
    if (host.includes("bsky.app")) return "Bluesky";
    if (host.includes("mastodon")) return "Mastodon";
    return host;
  } catch {
    return "Unknown";
  }
}

export const analyzeSocialPostToArticle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        post_url: z.string().url().max(2048),
        kind: SocialArticleKind.default("news"),
        length: LengthEnum.default("standard"),
        tone: ToneEnum.default("neutral-newsroom"),
        post_text: z.string().max(20000).optional(),
        video_url: z.string().url().max(2048).optional(),
        video_transcript: z.string().max(40000).optional(),
        notes: z.string().max(4000).optional(),
        styleGuide: z.string().max(2000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const kindGuide: Record<z.infer<typeof SocialArticleKind>, string> = {
      news: "Straight news article in inverted-pyramid style. Lead with the most important facts (who/what/when/where/why). Neutral and sourced.",
      feature:
        "Feature story with a strong narrative arc — scene-setting opener, human angle, context, supporting voices. Vivid but factual.",
      analysis:
        "Analytical article that explains what the post reveals, why it matters, broader context, competing perspectives, and likely implications.",
    };

    const lengthTarget: Record<z.infer<typeof LengthEnum>, string> = {
      short: "≥350 words",
      standard: "≥600 words",
      long: "≥900 words",
    };

    const platform = detectSocialPlatform(data.post_url);
    const postPage = await fetchPageContext(data.post_url);
    const videoPage =
      data.video_url && !data.video_transcript?.trim()
        ? await fetchPageContext(data.video_url)
        : null;

    const blocks: string[] = [];
    if (data.post_text?.trim()) {
      blocks.push(
        `SOCIAL POST CONTENT (provided verbatim by the reporter — primary source of truth):\n${data.post_text.trim().slice(0, 15000)}`,
      );
    }
    if (postPage) {
      blocks.push(
        `SOCIAL POST PAGE CONTEXT (scraped from the post URL — author, caption, engagement, comments):\n${postPage}`,
      );
    }
    if (data.video_transcript?.trim()) {
      blocks.push(
        `EMBEDDED VIDEO TRANSCRIPT (verbatim — use for direct quotes):\n${data.video_transcript.trim().slice(0, 25000)}`,
      );
    } else if (videoPage) {
      blocks.push(`EMBEDDED VIDEO PAGE CONTEXT (scraped):\n${videoPage}`);
    }
    if (!blocks.length) {
      blocks.push(
        `No transcript, paste, or scraped context was available. Work from the URL and reporter notes only. Do NOT invent specifics. If a detail is unverifiable, write generally or omit it.`,
      );
    }

    const system = `You are a senior Mwenendo social-media journalist. You will analyse a social media post (and any embedded video/media) and produce a publish-ready ${data.kind} article in British English.

ARTICLE TYPE: ${data.kind.toUpperCase()}
${kindGuide[data.kind]}

STRUCTURE RULES (non-negotiable):
- Length target: ${lengthTarget[data.length]}.
- Headline: 8 to 16 words, declarative, NEVER open with a question word (Why, How, What, When, Where, Who, Which), zero em dashes.
- Lead field: a single-sentence Key Highlight teaser (12 to 18 words) without repeating the opening paragraph or attributing sources.
- Inverted pyramid (mandatory): lead sharply with the core development in paragraph 1 (zero source citation), then supporting evidence and natural active-verb attribution from paragraph 2 onward, then practical impact for ordinary readers, context, and what happens next.
- Insert a story-specific Markdown H2 (## …) subheading every 250 to 300 words: two to four words (four words or fewer), catchy, descriptive, SEO-friendly, plain sentence case, never generic labels.
- Never insert tables, charts or infographics before the opening intro or second paragraph.
- Cite the post itself inside paragraph two onward with a concise inline link: [${platform} post](${data.post_url}).
${data.video_url ? `- Also cite the embedded video: [embedded video](${data.video_url}).` : ""}
- Attribute claims naturally in active journalistic prose ("In the ${platform} update, X wrote…", "Footage shared alongside the post shows…") and write in plain common-person English with zero unexplained finance/policy jargon. Put money figures in KSh first with foreign amounts in brackets.
- Treat social posts as claims, not verified fact. Note clearly what remains unconfirmed.
- NEVER fabricate quotes, statistics, names, dates, or facts not supported by the provided context.
- Plain Markdown only. Zero AI fluff, zero throat-clearing, zero em dashes, zero emoji, zero banned AI phrases, no trailing "## Sources" or "## In Summary".

Also return:
- A 2–3 sentence summary of what the post (and any video) shows.
- 4–8 key_points (short bullet phrases) of the claims/facts the post conveys.

${await styleGuideText(data.tone, data.styleGuide, data.kind)}`;

    const userParts = [
      `POST URL: ${data.post_url}`,
      `PLATFORM: ${platform}`,
      data.video_url ? `EMBEDDED VIDEO: ${data.video_url}` : null,
      data.notes?.trim() ? `REPORTER NOTES:\n${data.notes.trim()}` : null,
      ...blocks,
      `Produce the ${data.kind} article now.`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const raw = await geminiJson<z.infer<typeof SocialArticleSchema>>({
      model: GEMINI_MODELS.text,
      thinkingLevel: "low",
      system,
      user: `${userParts}\n\nReturn JSON: { "headline": string, "lead": string, "body": string, "summary": string, "key_points": [string] }.`,
      schema: {
        type: "object",
        properties: {
          headline: { type: "string" },
          lead: { type: "string" },
          body: { type: "string" },
          summary: { type: "string" },
          key_points: { type: "array", items: { type: "string" } },
        },
        required: ["headline", "lead", "body", "summary", "key_points"],
      },
    });

    const parsedRaw = SocialArticleSchema.parse(raw);
    const scrubbed = await scrubEditorialOutput({
      headline: parsedRaw.headline,
      lead: parsedRaw.lead,
      body: parsedRaw.body,
      summary: parsedRaw.summary,
      key_points: parsedRaw.key_points,
      kind: data.kind,
    });
    const parsed = {
      headline: scrubbed.headline ?? parsedRaw.headline,
      lead: scrubbed.lead ?? parsedRaw.lead,
      body: scrubbed.body ?? parsedRaw.body,
      summary: scrubbed.summary ?? parsedRaw.summary,
      key_points: scrubbed.key_points ?? parsedRaw.key_points,
    };

    const wordCount = parsed.body.trim().split(/\s+/).length;
    const linkCount = (parsed.body.match(/\]\(https?:\/\//g) ?? []).length;
    const subheadCount = (parsed.body.match(/^##\s+/gm) ?? []).length;

    return {
      ...parsed,
      meta: {
        kind: data.kind,
        platform,
        wordCount,
        linkCount,
        subheadCount,
        usedPostText: Boolean(data.post_text?.trim()),
        usedPostPage: Boolean(postPage),
        usedVideoTranscript: Boolean(data.video_transcript?.trim()),
        usedVideoPage: Boolean(videoPage),
        post_url: data.post_url,
        video_url: data.video_url ?? null,
      },
    };
  });

// ── Trending Social Posts (X / Facebook via Firecrawl) ────────────────────

const SocialPlatformEnum = z.enum(["x", "facebook", "both"]);

export type SocialPost = {
  platform: "x" | "facebook";
  url: string;
  author: string; // real display name of the page or person
  handle: string; // path segment / @handle
  snippet: string;
  publishedAt: string | null;
  domain: string;
  hasVideo: boolean;
  hasImage: boolean;
  monitored: boolean; // author is on our enabled social accounts list
  verified?: boolean; // author is a verified account of a real page or person
  accountType?: string; // government, agency, spokesperson, official, company, public_figure
};

function socialDomain(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function isXPostUrl(u: string): boolean {
  const d = socialDomain(u);
  if (!(d === "x.com" || d === "twitter.com" || d.endsWith(".x.com") || d.endsWith(".twitter.com")))
    return false;
  try {
    return /\/status\/\d+/.test(new URL(u).pathname);
  } catch {
    return false;
  }
}

function isFacebookPostUrl(u: string): boolean {
  const d = socialDomain(u);
  if (!(d === "facebook.com" || d.endsWith(".facebook.com") || d === "fb.watch")) return false;
  try {
    const p = new URL(u).pathname;
    return (
      /\/posts\/|\/videos\/|\/photos\/|\/reel\/|\/story\.php|^\/watch\//.test(p) || d === "fb.watch"
    );
  } catch {
    return false;
  }
}

const RESERVED_SOCIAL_SEGMENTS = new Set([
  "share",
  "sharer",
  "reel",
  "reels",
  "watch",
  "story.php",
  "permalink.php",
  "photo",
  "photo.php",
  "photos",
  "videos",
  "video",
  "posts",
  "groups",
  "events",
  "marketplace",
  "profile.php",
  "search",
  "hashtag",
  "i",
  "intent",
  "home",
  "explore",
  "p",
  "pages",
]);

function isGenericSocialAuthor(name: string): boolean {
  const n = name
    .replace(/^@+/, "")
    .trim()
    .toLowerCase();
  if (!n || n.length < 2) return true;
  if (RESERVED_SOCIAL_SEGMENTS.has(n)) return true;
  return /^(x user|x post|twitter user|facebook user|facebook page|facebook post|unknown|anonymous|story php|permalink php|profile php|photo php)$/i.test(
    n,
  );
}

function cleanSocialDisplayName(name: string): string {
  return name
    .replace(/\s*\((?:facebook|x|twitter|fb)\)\s*$/i, "")
    .replace(/\s*[|\-–]\s*(?:facebook|x|twitter)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseXHandle(u: string): { handle: string; author: string } {
  try {
    const path = new URL(u).pathname.replace(/^\/+/, "");
    const first = path.split("/")[0] ?? "";
    if (!first || RESERVED_SOCIAL_SEGMENTS.has(first.toLowerCase())) {
      return { handle: "", author: "" };
    }
    return { handle: first.replace(/^@/, ""), author: "" };
  } catch {
    return { handle: "", author: "" };
  }
}

function parseFacebookHandle(u: string): { handle: string; author: string } {
  try {
    const path = new URL(u).pathname.replace(/^\/+/, "");
    const parts = path.split("/").filter(Boolean);
    const first = parts[0] ?? "";
    if (!first || RESERVED_SOCIAL_SEGMENTS.has(first.toLowerCase())) {
      return { handle: "", author: "" };
    }
    const author = titleCaseSlug(first);
    return { handle: first, author: isGenericSocialAuthor(author) ? "" : author };
  } catch {
    return { handle: "", author: "" };
  }
}

/**
 * Search results usually carry the poster's real display name in the title or
 * OpenGraph metadata ("Jane Doe (@jane) on X: ...", "Kenya News Agency | Facebook").
 * Pull it out so the picker shows a human name, not just the URL slug.
 */
function authorFromResult(
  platform: "x" | "facebook",
  r: { title?: string; description?: string; metadata?: Record<string, unknown> },
): { name: string; handle: string } {
  const meta = r.metadata ?? {};
  const pick = (k: string) => (typeof meta[k] === "string" ? (meta[k] as string).trim() : "");
  const candidates = [pick("ogTitle"), pick("title"), (r.title ?? "").trim()].filter(Boolean);
  const metaAuthor =
    [pick("author"), pick("ogSiteName") === "X (formerly Twitter)" ? "" : ""].filter(Boolean)[0] ??
    "";

  for (const raw of candidates) {
    if (platform === "x") {
      const m =
        raw.match(/^(.{1,80}?)\s*\(@([A-Za-z0-9_]{1,20})\)\s*on\s*X/i) ||
        raw.match(/^(.{1,80}?)\s*on\s*X:/i);
      if (m) {
        return { name: (m[1] ?? "").trim(), handle: (m[2] ?? "").trim() };
      }
    } else {
      const m =
        raw.match(/^(.{1,80}?)\s*[|\-–]\s*Facebook\s*$/i) ||
        raw.match(/^(.{1,80}?)\s*[|\-–]\s*Facebook\b/i);
      if (m) return { name: (m[1] ?? "").trim(), handle: "" };
    }
  }
  if (metaAuthor) return { name: metaAuthor.replace(/^@/, ""), handle: "" };
  return { name: "", handle: "" };
}

function titleCaseSlug(slug: string): string {
  return slug
    .replace(/[-_.]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

type SocialSearchResult = {
  url: string;
  title?: string;
  description?: string;
  metadata?: Record<string, unknown>;
};

/**
 * Rate-limit tolerant provider call: exponential backoff with jitter on 429 /
 * 5xx, a short circuit breaker so a throttled provider is not hammered, and a
 * warm cache that serves the last good results while we wait. It never throws.
 */
async function jinaSocialSearch(opts: {
  apiKey?: string;
  query: string;
  tbs?: string;
  limit: number;
}): Promise<{ results: SocialSearchResult[]; rateLimited: boolean; fromCache: boolean }> {
  const health = await import("@/lib/newsroom/social-health.server");
  const key = health.cacheKey(["jina", opts.query, opts.tbs, opts.limit]);

  const cached = () => (health.getCachedSocial(key) as SocialSearchResult[] | null) ?? [];

  if (health.isSocialSearchBlocked()) {
    return { results: cached(), rateLimited: false, fromCache: true };
  }
  if (health.isSocialSearchThrottled()) {
    return { results: cached(), rateLimited: true, fromCache: true };
  }
  health.recordSocialAttempt();

  const maxAttempts = 2;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await fetch(
        `https://s.jina.ai/?q=${encodeURIComponent(opts.query.slice(0, 380))}`,
        {
          headers: {
            Accept: "application/json",
            "X-Respond-With": "no-content",
            ...(opts.apiKey ? { Authorization: `Bearer ${opts.apiKey}` } : {}),
          },
        },
      );

      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get("retry-after")) || 0;
        if (attempt < maxAttempts - 1) {
          const wait =
            Math.min(retryAfter * 1000 || 800 * 2 ** attempt, 6000) + Math.random() * 250;
          await new Promise((r) => setTimeout(r, wait));
          continue;
        }
        if (res.status === 429) health.recordSocialRateLimit(retryAfter);
        else health.recordSocialError(`Social search provider error ${res.status}`);
        return { results: cached(), rateLimited: res.status === 429, fromCache: true };
      }

      if (res.status === 401 || res.status === 402 || res.status === 403) {
        health.recordSocialAuthFailure(res.status, await res.text().catch(() => ""));
        return { results: cached(), rateLimited: false, fromCache: true };
      }

      if (!res.ok) {
        health.recordSocialError(`Social search provider error ${res.status}`);
        return { results: cached(), rateLimited: false, fromCache: true };
      }

      const body = await res.json();
      const list: unknown[] = Array.isArray(body?.data) ? body.data : [];
      const mapped = list.slice(0, opts.limit).map((r: any) => ({
        url: String(r?.url ?? ""),
        title: String(r?.title ?? ""),
        description: String(r?.description ?? r?.content ?? ""),
      }));
      health.recordSocialSuccess();
      health.setCachedSocial(key, mapped);
      return { results: mapped, rateLimited: false, fromCache: false };
    } catch (e) {
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
        continue;
      }
      health.recordSocialError(e instanceof Error ? e.message : "Social search request failed");
      return { results: cached(), rateLimited: false, fromCache: true };
    }
  }
  return { results: cached(), rateLimited: false, fromCache: true };
}

/**
 * Google News wraps results in a news.google.com redirect that many networks
 * (and Google itself) block. Recover the original post URL from the encoded
 * article id; if that fails, fall back to a search on the platform itself so
 * "View post" never lands on a blocked page.
 */
function unwrapIndexedUrl(
  rawUrl: string,
  platform: "x" | "facebook",
  headline: string,
  accountHandle?: string,
): string {
  let host = "";
  try {
    host = new URL(rawUrl).hostname;
  } catch {
    return rawUrl;
  }
  if (!/(^|\.)news\.google\.com$/i.test(host)) return rawUrl;

  try {
    const parsed = new URL(rawUrl);
    const direct = parsed.searchParams.get("url");
    if (direct && /^https?:\/\//i.test(direct)) return direct;

    const id = parsed.pathname.split("/").filter(Boolean).pop() ?? "";
    if (id.length > 16) {
      const b64 = id.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
      const found = bin.match(/https?:\/\/[^\s"'<>\\]+/);
      if (found) {
        let clean = "";
        for (const ch of found[0]) {
          if (ch.charCodeAt(0) < 32) break;
          clean += ch;
        }
        if (/^https?:\/\/.+/.test(clean)) return clean;
      }
    }
  } catch {
    /* fall through to platform search */
  }

  const cleanHandle = (accountHandle ?? "").replace(/^@/, "").trim();
  const cleanHead = headline.replace(/\s*[-–|]\s*(X|Twitter|Facebook)\s*$/i, "").trim();
  const q = encodeURIComponent(
    (platform === "x" && cleanHandle ? `from:${cleanHandle} ${cleanHead}` : cleanHead).slice(
      0,
      120,
    ),
  );
  if (platform === "x") {
    return `https://x.com/search?q=${q}&f=live`;
  }
  const fbQuery = encodeURIComponent(
    (cleanHandle ? `${cleanHandle} ${cleanHead}` : cleanHead).slice(0, 120),
  );
  return `https://www.facebook.com/search/posts?q=${fbQuery}`;
}

async function indexedSocialSearch(opts: {
  query: string;
  region: string;
  platform: "x" | "facebook";
  freshness: string;
  limit: number;
  siteOverride?: string;
  accountHandle?: string;
  accountName?: string;
}): Promise<
  Array<{ url: string; title?: string; description?: string; metadata?: Record<string, unknown> }>
> {
  const loc = gnLocale(opts.region);
  const site =
    opts.siteOverride || (opts.platform === "x" ? "site:x.com" : "site:facebook.com");
  const when = gnWhen(opts.freshness);
  const q = [opts.query, site, when ? `when:${when}` : ""].filter(Boolean).join(" ");
  const url = `https://news.google.com/rss/search?${new URLSearchParams({
    q,
    hl: loc.hl,
    gl: loc.gl,
    ceid: loc.ceid,
  }).toString()}`;

  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mwenendo/1.0" } });
    if (!res.ok) return [];
    const items = parseGoogleNewsRss(await res.text()).slice(0, opts.limit);
    return items.map((item) => {
      const cleanedTitle = item.headline
        .replace(/\s*[-–|]\s*(X|Twitter|Facebook)\s*$/i, "")
        .trim();
      const cleanedSnippet = (item.snippet || cleanedTitle)
        .replace(/\s*[-–|]\s*(X|Twitter|Facebook)\s*$/i, "")
        .trim();
      return {
        url: unwrapIndexedUrl(item.url, opts.platform, cleanedTitle, opts.accountHandle),
        title: cleanedTitle,
        description: cleanedSnippet,
        metadata: {
          publishedDate: item.publishedAt,
          indexedPlatform: opts.platform,
          sourceDomain: item.domain,
          ...(opts.accountHandle ? { accountHandle: opts.accountHandle } : {}),
          ...(opts.accountName ? { accountName: opts.accountName } : {}),
        },
      };
    });
  } catch {
    return [];
  }
}

export const fetchTrendingSocialPosts = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        platform: SocialPlatformEnum.default("both"),
        region: z.string().trim().max(120).default("Global"),
        topic: z.string().trim().max(200).optional(),
        freshness: FreshnessEnum.default("h24"),
        customFrom: z.string().trim().optional(),
        customTo: z.string().trim().optional(),
        viralOnly: z.boolean().default(true),
        verifiedOnly: z.boolean().default(true),
        count: z.number().int().min(3).max(20).default(10),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    // Direct Jina search requires JINA_API_KEY on shared cloud IPs (anonymous
    // requests return HTTP 401). Without a key we go straight to per-account
    // indexed search so verified posts load cleanly with zero false auth errors.
    const apiKey = (process.env.JINA_API_KEY ?? "").trim();
    const liveEnabled = Boolean(apiKey);
    const connectorUnavailable = false;

    let tbs: string | undefined = FRESHNESS[data.freshness];
    if (data.freshness === "custom") {
      if (data.customFrom && data.customTo) {
        tbs = `cdr:1,cd_min:${mmddyyyy(data.customFrom)},cd_max:${mmddyyyy(data.customTo)}`;
      } else {
        tbs = FRESHNESS.h24;
      }
    }

    const isGlobal = !data.region || data.region.trim().toLowerCase() === "global";
    const topicTerm = data.topic?.trim();
    const viralTerms = data.viralOnly ? "(viral OR trending OR breaking)" : "";
    const parts = [topicTerm || "", isGlobal ? "" : data.region.trim(), viralTerms].filter(Boolean);
    const baseQuery = parts.join(" ").trim() || "news";

    const wantX = data.platform === "x" || data.platform === "both";
    const wantFb = data.platform === "facebook" || data.platform === "both";

    const perPlatformLimit = Math.min(
      20,
      Math.max(6, data.platform === "both" ? Math.ceil(data.count / 2) + 4 : data.count + 4),
    );

    // Our own enabled social accounts are the freshest, most trusted roster:
    // use them both to resolve display names and to sweep for new posts.
    const { loadSourceRegistry } = await import("@/lib/newsroom/source-registry.server");
    let roster: Awaited<ReturnType<typeof loadSourceRegistry>>["social"] = [];
    try {
      roster = (await loadSourceRegistry()).social;
    } catch {
      roster = [];
    }
    type RosterEntry = {
      name: string;
      handle: string;
      platform: "x" | "facebook";
      verified: boolean;
      accountType?: string;
    };
    const rosterByHandle = new Map<string, RosterEntry>();
    const rosterByName = new Map<string, RosterEntry>();
    for (const s of roster) {
      if (s.platform !== "x" && s.platform !== "facebook") continue;
      const entry: RosterEntry = {
        name: cleanSocialDisplayName(s.name),
        handle: s.handle.replace(/^@/, "").trim(),
        platform: s.platform,
        verified: Boolean(s.verified),
        accountType: s.accountType,
      };
      rosterByHandle.set(`${s.platform}:${entry.handle.toLowerCase()}`, entry);
      const normName = entry.name.toLowerCase();
      if (normName.length >= 3 && !isGenericSocialAuthor(normName)) {
        rosterByName.set(`${s.platform}:${normName}`, entry);
      }
    }
    const matchRoster = (
      platform: "x" | "facebook",
      handle: string,
      parsedName = "",
      haystack = "",
    ): RosterEntry | undefined => {
      const cleanHandle = handle.replace(/^@/, "").trim().toLowerCase();
      if (cleanHandle) {
        const hit = rosterByHandle.get(`${platform}:${cleanHandle}`);
        if (hit) return hit;
      }
      const normParsed = cleanSocialDisplayName(parsedName).toLowerCase();
      if (normParsed) {
        const byName = rosterByName.get(`${platform}:${normParsed}`);
        if (byName) return byName;
      }
      if (haystack) {
        const lowerHay = haystack.toLowerCase();
        for (const entry of rosterByHandle.values()) {
          if (entry.platform !== platform) continue;
          if (entry.name.length >= 5 && lowerHay.includes(entry.name.toLowerCase())) {
            return entry;
          }
          if (
            entry.handle.length >= 4 &&
            new RegExp(`@${entry.handle.toLowerCase()}\\b`).test(lowerHay)
          ) {
            return entry;
          }
        }
      }
      return undefined;
    };

    const verifiedRoster = roster.filter(
      (s) => (s.platform === "x" || s.platform === "facebook") && s.verified,
    );
    const activeRoster = data.verifiedOnly ? verifiedRoster : roster;

    const posts: SocialPost[] = [];
    const seen = new Set<string>();
    const seenText = new Set<string>();
    let connectorRateLimited = false;
    let usedCache = false;
    let skippedUnverified = 0;

    const addFromX = (r: {
      url: string;
      title?: string;
      description?: string;
      metadata?: Record<string, unknown>;
    }) => {
      if (!isXPostUrl(r.url) || seen.has(r.url)) return;
      const urlHandle = parseXHandle(r.url).handle;
      const parsed = authorFromResult("x", r);
      const handle = urlHandle || parsed.handle;
      const snippet = (r.description || r.title || "").toString().trim().slice(0, 320);
      const matched = matchRoster("x", handle, parsed.name, `${r.title ?? ""} ${snippet}`);
      if (data.verifiedOnly && !matched?.verified) {
        skippedUnverified++;
        return;
      }
      const resolvedName = cleanSocialDisplayName(matched?.name || parsed.name);
      if (isGenericSocialAuthor(resolvedName) && (!handle || data.verifiedOnly)) {
        skippedUnverified++;
        return;
      }
      seen.add(r.url);
      posts.push({
        platform: "x",
        url: r.url,
        author: !isGenericSocialAuthor(resolvedName) ? resolvedName : `@${handle}`,
        handle: matched?.handle || handle,
        snippet,
        publishedAt: extractDate(r.metadata, r.url),
        domain: socialDomain(r.url),
        hasVideo: /\/video\b|\/status\/\d+\/video/.test(r.url) || /video/i.test(snippet),
        hasImage: /photo|image|\/status\/\d+\/photo/i.test(r.url) || /photo/i.test(snippet),
        monitored: Boolean(matched),
        verified: Boolean(matched?.verified),
        accountType: matched?.accountType,
      });
    };

    const addFromFb = (r: {
      url: string;
      title?: string;
      description?: string;
      metadata?: Record<string, unknown>;
    }) => {
      if (!isFacebookPostUrl(r.url) || seen.has(r.url)) return;
      const urlParsed = parseFacebookHandle(r.url);
      const parsed = authorFromResult("facebook", r);
      const handle = urlParsed.handle || parsed.handle;
      const snippet = (r.description || r.title || "").toString().trim().slice(0, 320);
      const matched = matchRoster("facebook", handle, parsed.name, `${r.title ?? ""} ${snippet}`);
      if (data.verifiedOnly && !matched?.verified) {
        skippedUnverified++;
        return;
      }
      const resolvedName = cleanSocialDisplayName(
        matched?.name || parsed.name || urlParsed.author,
      );
      if (isGenericSocialAuthor(resolvedName)) {
        skippedUnverified++;
        return;
      }
      seen.add(r.url);
      posts.push({
        platform: "facebook",
        url: r.url,
        author: resolvedName,
        handle: matched?.handle || handle,
        snippet,
        publishedAt: extractDate(r.metadata, r.url),
        domain: socialDomain(r.url),
        hasVideo: /\/videos\/|\/reel\/|fb\.watch/.test(r.url),
        hasImage: /\/photos\//.test(r.url),
        monitored: Boolean(matched),
        verified: Boolean(matched?.verified),
        accountType: matched?.accountType,
      });
    };

    const addIndexed = (
      platform: "x" | "facebook",
      r: { url: string; title?: string; description?: string; metadata?: Record<string, unknown> },
    ) => {
      if (seen.has(r.url)) return;
      const snippet = (r.description || r.title || "").toString().trim().slice(0, 320);
      const sourceDomain =
        socialDomain(r.url) ||
        (typeof r.metadata?.sourceDomain === "string" ? r.metadata.sourceDomain : "") ||
        (platform === "x" ? "x.com" : "facebook.com");
      const metaHandle =
        typeof r.metadata?.accountHandle === "string" ? r.metadata.accountHandle : "";
      const urlHandle =
        platform === "x" ? parseXHandle(r.url).handle : parseFacebookHandle(r.url).handle;
      const parsed = authorFromResult(platform, r);
      const handle = metaHandle || urlHandle || parsed.handle;
      const matched = matchRoster(platform, handle, parsed.name, `${r.title ?? ""} ${snippet}`);
      if (data.verifiedOnly && !matched?.verified) {
        skippedUnverified++;
        return;
      }
      const resolvedName = cleanSocialDisplayName(matched?.name || parsed.name);
      if (isGenericSocialAuthor(resolvedName)) {
        skippedUnverified++;
        return;
      }
      const textKey = `${platform}:${(matched?.handle || handle).toLowerCase()}:${snippet
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .slice(0, 72)}`;
      if (textKey.length > 16 && seenText.has(textKey)) return;
      seen.add(r.url);
      if (textKey.length > 16) seenText.add(textKey);
      posts.push({
        platform,
        url: r.url,
        author: resolvedName,
        handle: matched?.handle || handle,
        snippet,
        publishedAt: extractDate(r.metadata, r.url),
        domain: sourceDomain,
        hasVideo: /video|watch|reel/i.test(snippet),
        hasImage: /photo|image|picture/i.test(snippet),
        monitored: Boolean(matched),
        verified: Boolean(matched?.verified),
        accountType: matched?.accountType,
      });
    };

    // Sweep verified/enabled accounts first so real, attributed pages and people
    // always populate the feed. When verifiedOnly is true, stay strictly within
    // verified accounts (never pulling unverified random accounts from open search).
    const rosterHandles = (p: "x" | "facebook") =>
      activeRoster
        .filter((s) => s.platform === p)
        .slice(0, 16)
        .map((s) => s.handle.replace(/^@/, "").trim())
        .filter(Boolean);
    const sweep = async (p: "x" | "facebook") => {
      const handles = rosterHandles(p);
      if (handles.length === 0) return;
      const host = p === "x" ? "x.com" : "facebook.com";
      const chunks: string[][] = [];
      for (let i = 0; i < handles.length; i += 8) chunks.push(handles.slice(i, i + 8));
      for (const chunk of chunks) {
        const q = [topicTerm || "", `(${chunk.map((h) => `site:${host}/${h}`).join(" OR ")})`]
          .filter(Boolean)
          .join(" ");
        const res = await jinaSocialSearch({ apiKey, query: q, tbs, limit: perPlatformLimit });
        connectorRateLimited ||= res.rateLimited;
        usedCache ||= res.fromCache && res.results.length > 0;
        for (const r of res.results) if (r.url) (p === "x" ? addFromX : addFromFb)(r);
        if (connectorRateLimited) break;
      }
    };
    if (liveEnabled) {
      await Promise.all([wantX ? sweep("x") : null, wantFb ? sweep("facebook") : null]);
    }

    // Open web search only runs when the editor explicitly turns off "Verified accounts only".
    const widerTbs: Array<string | undefined> = [
      tbs,
      tbs === "qdr:w" ? "qdr:m" : "qdr:w",
      undefined,
    ];
    const queries = [
      baseQuery,
      [topicTerm || "", isGlobal ? "" : data.region.trim()].filter(Boolean).join(" ").trim() ||
        "news",
      topicTerm || (isGlobal ? "news" : data.region.trim()),
    ];

    const attempts: Array<{ query: string; tbs: string | undefined }> = [];
    if (!data.verifiedOnly) {
      for (const q of Array.from(new Set(queries))) {
        for (const t of Array.from(new Set(widerTbs))) attempts.push({ query: q, tbs: t });
      }
    }

    for (const attempt of liveEnabled ? attempts : []) {
      const [xRaw, fbRaw] = await Promise.all([
        wantX
          ? jinaSocialSearch({
              apiKey,
              query: `${attempt.query} (site:x.com OR site:twitter.com)`,
              tbs: attempt.tbs,
              limit: perPlatformLimit,
            })
          : Promise.resolve({
              results: [] as SocialSearchResult[],
              rateLimited: false,
              fromCache: false,
            }),
        wantFb
          ? jinaSocialSearch({
              apiKey,
              query: `${attempt.query} (site:facebook.com OR site:fb.watch)`,
              tbs: attempt.tbs,
              limit: perPlatformLimit,
            })
          : Promise.resolve({
              results: [] as SocialSearchResult[],
              rateLimited: false,
              fromCache: false,
            }),
      ]);

      connectorRateLimited ||= xRaw.rateLimited || fbRaw.rateLimited;
      usedCache ||=
        (xRaw.fromCache && xRaw.results.length > 0) ||
        (fbRaw.fromCache && fbRaw.results.length > 0);
      for (const r of xRaw.results) if (r.url) addFromX(r);
      for (const r of fbRaw.results) if (r.url) addFromFb(r);

      if (connectorRateLimited) break;
      if (posts.length >= Math.min(data.count, 4)) break;
    }

    // Indexed fallback queries each verified account individually so Google
    // News RSS results are attributed accurately to the real page or person.
    const indexedPass = async (query: string, freshness: string) => {
      const perAccountLimit = Math.max(2, Math.ceil(perPlatformLimit / 3));
      const regionOnly =
        query.trim().toLowerCase() === "news" ||
        (!topicTerm && !isGlobal && query.trim().toLowerCase() === data.region.trim().toLowerCase());
      const accountQuery = regionOnly ? "" : query;

      const sweepIndexedPlatform = async (platform: "x" | "facebook") => {
        const host = platform === "x" ? "x.com" : "facebook.com";
        const accounts = activeRoster
          .filter((s) => s.platform === platform)
          .slice(0, 6);
        if (data.verifiedOnly || accounts.length > 0) {
          if (accounts.length === 0) return;
          const batches = await Promise.all(
            accounts.map((acc) => {
              const handle = acc.handle.replace(/^@/, "").trim();
              if (!handle) return Promise.resolve([]);
              return indexedSocialSearch({
                query: accountQuery,
                region: data.region,
                platform,
                freshness,
                limit: perAccountLimit,
                siteOverride: `site:${host}/${handle}`,
                accountHandle: handle,
                accountName: acc.name,
              });
            }),
          );
          for (const batch of batches) {
            for (const r of batch) {
              (platform === "x"
                ? isXPostUrl(r.url)
                  ? addFromX
                  : addIndexed.bind(null, "x")
                : isFacebookPostUrl(r.url)
                  ? addFromFb
                  : addIndexed.bind(null, "facebook"))(r);
            }
          }
          if (data.verifiedOnly || posts.length > 0) return;
        }
        const openResults = await indexedSocialSearch({
          query,
          region: data.region,
          platform,
          freshness,
          limit: perPlatformLimit,
        });
        for (const r of openResults) {
          (platform === "x"
            ? isXPostUrl(r.url)
              ? addFromX
              : addIndexed.bind(null, "x")
            : isFacebookPostUrl(r.url)
              ? addFromFb
              : addIndexed.bind(null, "facebook"))(r);
        }
      };

      await Promise.all([
        wantX ? sweepIndexedPlatform("x") : Promise.resolve(),
        wantFb ? sweepIndexedPlatform("facebook") : Promise.resolve(),
      ]);
    };

    if (posts.length < Math.min(data.count, 4)) {
      const fallbackQuery = [topicTerm || "", isGlobal ? "" : data.region.trim()]
        .filter(Boolean)
        .join(" ");
      await indexedPass(fallbackQuery || "news", data.freshness);
    }
    if (posts.length === 0 && (!data.verifiedOnly || activeRoster.length > 0)) {
      await indexedPass(topicTerm || (isGlobal ? "news" : data.region.trim()) || "news", "w1");
    }

    // Interleave platforms when both were requested so the feed feels balanced.
    if (data.platform === "both") {
      const xs = posts.filter((p) => p.platform === "x");
      const fs = posts.filter((p) => p.platform === "facebook");
      const merged: SocialPost[] = [];
      const max = Math.max(xs.length, fs.length);
      for (let i = 0; i < max; i++) {
        if (xs[i]) merged.push(xs[i]);
        if (fs[i]) merged.push(fs[i]);
      }
      posts.length = 0;
      posts.push(...merged);
    }

    const trimmed = posts.slice(0, data.count);
    const { socialSearchStatus } = await import("@/lib/newsroom/social-health.server");
    const status = socialSearchStatus(liveEnabled);
    const degraded =
      connectorUnavailable ||
      connectorRateLimited ||
      status.throttled ||
      (liveEnabled && status.blocked);
    const resumeHint = status.cooldown_seconds_remaining
      ? ` Live monitoring resumes automatically in about ${status.cooldown_seconds_remaining}s.`
      : "";
    // "No social signals found", "indexed backup active without a Jina key",
    // and "configured credentials were rejected" are distinct facts.
    const unavailableReason =
      status.state === "unconfigured"
        ? "no JINA_API_KEY is configured for direct Jina search"
        : status.state === "disconnected"
          ? "the social-search provider (Jina) rejected the API key"
          : status.state === "rate_limited"
            ? "the social-search provider (Jina) is rate limiting us"
            : "the social-search provider (Jina) returned an error";
    const notice =
      data.verifiedOnly && verifiedRoster.length === 0
        ? "No verified social accounts are enabled yet. Add verified pages and people under Monitored social accounts below, or turn off Verified accounts only."
        : degraded || (liveEnabled && status.state === "error")
          ? trimmed.length === 0
            ? `Social Pulse temporarily unavailable, ${unavailableReason}. Other newsroom monitoring remains active.${resumeHint}${status.action_required ? ` Fix: ${status.action_required}` : ""}`
            : `Social Pulse degraded, ${unavailableReason}. These are cached or indexed backup results, and other newsroom monitoring remains active.${resumeHint}`
          : status.state === "unconfigured"
            ? trimmed.length > 0
              ? "Showing live indexed posts from verified accounts. Add JINA_API_KEY in server secrets for direct Jina search."
              : data.verifiedOnly && skippedUnverified > 0
                ? `No recent indexed posts from verified pages or people matched these filters (${skippedUnverified} unverified or unnamed result${skippedUnverified === 1 ? "" : "s"} filtered out).`
                : "No publicly indexed posts from verified pages or people matched these filters. Try widening the freshness window or topic."
            : trimmed.length === 0
              ? data.verifiedOnly && skippedUnverified > 0
                ? `No recent posts from verified pages or people matched these filters (${skippedUnverified} unverified or unnamed result${skippedUnverified === 1 ? "" : "s"} filtered out).`
                : "No publicly indexed posts from verified pages or people matched these filters."
              : null;

    return {
      posts: trimmed,
      notice,
      degraded,
      usedCache,
      status,

      region: data.region,
      topic: data.topic ?? null,
      platform: data.platform,
      freshness: data.freshness,
    };
  });

// ── Uploaded media (screenshots, images, audio) → Article notes ────────────

const UploadArticleSchema = z.object({
  headline: z.string(),
  lead: z.string(),
  body: z.string(),
  summary: z.string(),
  key_points: z.array(z.string()).max(12).default([]),
  transcript: z.string().default(""),
  extracted_text: z.string().default(""),
});

const UploadKind = z.enum(["news", "feature", "analysis"]);

const AUDIO_FORMATS: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/ogg": "ogg",
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
};

export const analyzeUploadsToArticle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        files: z
          .array(
            z.object({
              name: z.string().max(300),
              mime: z.string().max(120),
              /** Raw base64 (no data: prefix). */
              data: z.string().min(16).max(28_000_000),
            }),
          )
          .min(1)
          .max(6),
        kind: UploadKind.default("news"),
        length: LengthEnum.default("standard"),
        tone: ToneEnum.default("neutral-newsroom"),
        notes: z.string().max(4000).optional(),
        source_url: z.string().url().max(2048).optional(),
        styleGuide: z.string().max(2000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const lengthTarget: Record<z.infer<typeof LengthEnum>, string> = {
      short: "≥350 words",
      standard: "≥600 words",
      long: "≥900 words",
    };
    const kindGuide: Record<z.infer<typeof UploadKind>, string> = {
      news: "Straight news article in inverted-pyramid style. Neutral, sourced, no opinion.",
      feature: "Feature story with a narrative arc, human angle and context. Vivid but factual.",
      analysis:
        "Analytical article explaining what the material reveals, why it matters and likely implications.",
    };

    const content: MultimodalInputPart[] = [];
    let imageCount = 0;
    let audioCount = 0;
    let docCount = 0;

    for (const f of data.files) {
      const mime = (f.mime || "").split(";")[0].toLowerCase();
      if (mime.startsWith("image/")) {
        imageCount++;
        content.push({ type: "image", data: f.data, mime_type: mime });
      } else if (mime.startsWith("audio/") || AUDIO_FORMATS[mime]) {
        audioCount++;
        const audioMime = mime.startsWith("audio/")
          ? mime
          : `audio/${AUDIO_FORMATS[mime] ?? "webm"}`;
        content.push({ type: "audio", data: f.data, mime_type: audioMime });
      } else if (mime === "application/pdf") {
        docCount++;
        content.push({ type: "document", data: f.data, mime_type: "application/pdf" });
      } else {
        throw new Error(
          `Unsupported file type: ${f.mime || f.name}. Upload an image, screenshot, audio file or PDF.`,
        );
      }
    }

    const system = `You are a senior Mwenendo multimedia journalist working from RAW UPLOADED MATERIAL (screenshots, photographs, audio recordings or documents). Decode the material carefully and produce a publish-ready ${data.kind} article draft plus newsroom notes in British English.

DECODING RULES:
- For images and screenshots: transcribe ALL legible on-screen text verbatim into extracted_text (posts, captions, chyrons, documents, charts, handles, timestamps). Describe what the image shows factually.
- For audio: transcribe the speech verbatim into transcript, with speaker labels where distinguishable.
- For documents: pull the key passages verbatim into extracted_text.
- Never guess at illegible text; write [illegible] instead.

ARTICLE TYPE: ${data.kind.toUpperCase()}
${kindGuide[data.kind]}

STRUCTURE RULES (non-negotiable):
- Length target: ${lengthTarget[data.length]}.
- Headline: 8 to 16 words, declarative, NEVER open with a question word (Why, How, What, When, Where, Who, Which), zero em dashes.
- Lead field: a single-sentence Key Highlight teaser (12 to 18 words) without repeating the opening paragraph or citing sources.
- Inverted pyramid (mandatory): core news first (paragraph 1, zero source citation), then supporting evidence and natural active-verb attribution from paragraph 2 onward, then practical impact for ordinary readers, context, and what happens next.
- Insert a story-specific Markdown H2 (## …) subheading every 250 to 300 words: two to four words (four words or fewer), catchy, descriptive, SEO-friendly, plain sentence case, never generic labels.
- Never insert tables, charts or infographics before the opening intro or second paragraph.
- Plain Markdown only. Do not include headline, "Kicker:", "# Key highlights", or trailing "## Sources" / "## In Summary" in the body.
- Attribute evidence naturally in human journalistic prose ("A filing reviewed by Mwenendo shows…", "In the recording, X told listeners…") and write in plain common-person English with zero unexplained finance/policy jargon. Put money figures in KSh first with foreign amounts in brackets.
- NEVER fabricate quotes, names, numbers or dates that are not in the material.
- Treat all claims in the material as UNVERIFIED until confirmed by reporting.
- Zero AI fluff, zero throat-clearing, zero em dashes, zero emoji, zero banned AI phrases.

Also return a 2–3 sentence neutral summary and 4–8 short key_points.

${await styleGuideText(data.tone, data.styleGuide, data.kind)}`;

    content.unshift({
      type: "text",
      text: [
        `UPLOADED MATERIAL: ${imageCount} image(s), ${audioCount} audio file(s), ${docCount} document(s).`,
        data.source_url ? `Reference link supplied by the reporter: ${data.source_url}` : null,
        data.notes?.trim() ? `REPORTER NOTES:\n${data.notes.trim()}` : null,
        `Decode the material, then produce the ${data.kind} article draft and notes now. Return JSON with keys: headline, lead, body, summary, key_points, transcript, extracted_text.`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    });

    const raw = await geminiMultimodalJson<z.infer<typeof UploadArticleSchema>>({
      model: GEMINI_MODELS.text,
      thinkingLevel: "low",
      system,
      parts: content,
      schema: {
        type: "object",
        properties: {
          headline: { type: "string" },
          lead: { type: "string" },
          body: { type: "string" },
          summary: { type: "string" },
          key_points: { type: "array", items: { type: "string" } },
          transcript: { type: "string" },
          extracted_text: { type: "string" },
        },
        required: [
          "headline",
          "lead",
          "body",
          "summary",
          "key_points",
          "transcript",
          "extracted_text",
        ],
      },
    });

    const parsedRaw = UploadArticleSchema.parse(raw);
    const scrubbed = await scrubEditorialOutput({
      headline: parsedRaw.headline,
      lead: parsedRaw.lead,
      body: parsedRaw.body,
      summary: parsedRaw.summary,
      key_points: parsedRaw.key_points,
      kind: data.kind,
    });
    const parsed = {
      ...parsedRaw,
      headline: scrubbed.headline ?? parsedRaw.headline,
      lead: scrubbed.lead ?? parsedRaw.lead,
      body: scrubbed.body ?? parsedRaw.body,
      summary: scrubbed.summary ?? parsedRaw.summary,
      key_points: scrubbed.key_points ?? parsedRaw.key_points,
    };

    return {
      ...parsed,
      meta: {
        kind: data.kind,
        imageCount,
        audioCount,
        docCount,
        fileNames: data.files.map((f) => f.name),
        wordCount: parsed.body.trim().split(/\s+/).length,
      },
    };
  });

/** Live health of the social search connector for the Admin console. */
export const getSocialSearchStatus = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async () => {
    const { socialSearchStatus } = await import("@/lib/newsroom/social-health.server");
    const configured = Boolean((process.env.JINA_API_KEY ?? "").trim());
    return socialSearchStatus(configured);
  });

/**
 * Admin probe: clears any latched credential block and makes ONE live call to
 * the provider when JINA_API_KEY is configured so the console can report
 * accurately without triggering false 401 blocks on anonymous cloud IPs.
 */
export const testSocialConnection = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async () => {
    const health = await import("@/lib/newsroom/social-health.server");
    const apiKey = (process.env.JINA_API_KEY ?? "").trim();

    health.clearSocialBlock();

    if (!apiKey) {
      const status = health.socialSearchStatus(false);
      return { ok: false, message: status.reason, status };
    }

    health.recordSocialAttempt();

    try {
      const res = await fetch("https://s.jina.ai/?q=site%3Ax.com%20news", {
        headers: {
          Accept: "application/json",
          "X-Respond-With": "no-content",
          Authorization: `Bearer ${apiKey}`,
        },
      });
      const bodyText = await res.text().catch(() => "");
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        health.recordSocialAuthFailure(res.status, bodyText);
      } else if (res.status === 429) {
        health.recordSocialRateLimit(Number(res.headers.get("retry-after")) || 0);
      } else if (!res.ok) {
        health.recordSocialError(
          `Social search provider (Jina) error ${res.status}: ${bodyText.slice(0, 200)}`,
        );
      } else {
        health.recordSocialSuccess();
      }
      const status = health.socialSearchStatus(true);
      return {
        ok: res.ok,
        message: res.ok ? "Direct Jina social search is connected and responding." : status.reason,
        status,
      };
    } catch (e) {
      health.recordSocialError(
        e instanceof Error ? e.message : "Could not reach the social-search provider (Jina)",
      );
      const status = health.socialSearchStatus(true);
      return { ok: false, message: status.reason, status };
    }
  });
