// Read-only public MCP server for ChatGPT and other external consumers.
// Separate from the authenticated newsroom MCP at /mcp: no sign-in, no write
// tools, and every answer comes from the same published-only data as the
// public API v1 (src/lib/public-api.server.ts).
import { defineMcp, defineTool } from "@/lib/mcp/framework";
import { z } from "zod";
import {
  listArticles,
  getArticle,
  trending,
  dataFocus,
  resolveCategory,
  type ListParams,
} from "@/lib/public-api.server";

const CATEGORY_SLUGS =
  "african-business, african-markets, african-economy, african-entrepreneurs, african-billionaires, african-current-affairs";

const text = (value: unknown) => [{ type: "text" as const, text: JSON.stringify(value, null, 2) }];

function listParams(input: {
  limit?: number;
  page?: number;
  category?: string;
  section?: string;
  sector?: string;
  geography?: string;
  from?: string;
  to?: string;
  q?: string;
}): ListParams {
  return {
    limit: input.limit ?? 10,
    page: input.page ?? 1,
    category: input.category,
    section: input.section,
    sector: input.sector,
    geography: input.geography,
    from: input.from,
    to: input.to,
    q: input.q,
  };
}

const listShape = {
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe("Maximum number of articles to return (1-50)."),
  page: z.number().int().min(1).max(500).default(1).describe("Page number for pagination."),
  category: z.string().trim().optional().describe(`Category slug: ${CATEGORY_SLUGS}.`),
  section: z.string().trim().optional().describe("Editorial section slug, e.g. markets, banking."),
  sector: z.string().trim().optional().describe("Sector slug, e.g. banking, energy, agriculture."),
  geography: z
    .string()
    .trim()
    .optional()
    .describe("Country or geography, e.g. kenya, nigeria, ghana."),
  from: z
    .string()
    .optional()
    .describe("Only articles published on or after this date (YYYY-MM-DD or ISO 8601)."),
  to: z
    .string()
    .optional()
    .describe("Only articles published on or before this date (YYYY-MM-DD or ISO 8601)."),
};

const latestNews = defineTool({
  name: "latest_news",
  title: "Latest Mwenendo news",
  description:
    "Retrieve the latest published journalism from Mwenendo, newest first. Use this when the user asks for the latest, newest, recent, current or today's Mwenendo news, optionally narrowed by category, section, sector, country or date range. Returns headline, summary, category, author, publication time, image and the canonical mwenendoafrica.business link for each story. Read-only.",
  inputSchema: listShape,
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (input) => {
    const r = await listArticles(listParams(input));
    if ("error" in r && r.error) {
      return {
        content: [{ type: "text" as const, text: "Could not load the latest news." }],
        isError: true,
      };
    }
    return { content: text(r.data), structuredContent: r.data as never };
  },
});

const searchNews = defineTool({
  name: "search_news",
  title: "Search Mwenendo news",
  description:
    "Search published Mwenendo journalism by keyword, topic, company, person, country, sector or other search term (matched against headlines, summaries and article text). Use this when the user asks what Mwenendo has reported about a specific subject, e.g. Safaricom, inflation or the Central Bank of Kenya. An empty result means Mwenendo has not published on that term. Read-only.",
  inputSchema: {
    q: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .describe("Search term, 2 to 120 characters, e.g. inflation, safaricom, cbk."),
    ...listShape,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (input) => {
    const r = await listArticles(listParams(input));
    if ("error" in r && r.error) {
      return {
        content: [{ type: "text" as const, text: "Search failed. Try a shorter or simpler term." }],
        isError: true,
      };
    }
    const out = { query: input.q, ...(r.data as Record<string, unknown>) };
    return { content: text(out), structuredContent: out as never };
  },
});

const trendingNews = defineTool({
  name: "trending_news",
  title: "Trending Mwenendo stories",
  description:
    "Retrieve the most-read published Mwenendo stories from the last 48 hours, ranked by unique readers. Use this when the user asks what is trending, popular or most read on Mwenendo. If traffic data is thin the response basis is 'latest' and the newest stories are returned instead. Read-only.",
  inputSchema: {
    limit: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(10)
      .describe("Maximum number of stories to return (1-20)."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ limit }) => {
    const out = await trending(Math.min(limit ?? 10, 20));
    return { content: text(out), structuredContent: out as never };
  },
});

const getArticleTool = defineTool({
  name: "get_article",
  title: "Read a Mwenendo article",
  description:
    "Retrieve the full published text, metadata and sources for one specific Mwenendo article, by the id or slug returned from another tool (or taken from a mwenendoafrica.business/<slug> link). Use this when the user wants details, quotes or figures from a particular story. Returns headline, full Markdown text, author, publication time, category, image, credited sources and the canonical link. Read-only.",
  inputSchema: {
    id_or_slug: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("The article id (UUID) or slug, e.g. kenya-reconsiders-1-billion-debt-swap."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ id_or_slug }) => {
    const r = await getArticle(id_or_slug.trim().toLowerCase());
    if ("error" in r && r.error) {
      return { content: [{ type: "text" as const, text: "Article not found." }], isError: true };
    }
    return { content: text(r.data), structuredContent: r.data as never };
  },
});

const getCategory = defineTool({
  name: "get_category",
  title: "News by Mwenendo category",
  description: `Retrieve the latest published journalism within one of Mwenendo's six editorial pillars: African Business, African Markets, African Economy, African Entrepreneurs, African Billionaires or African Current Affairs (slugs: ${CATEGORY_SLUGS}). Use this when the user asks for news about markets, the economy, companies, founders/startups, wealth and billionaires, or policy and current affairs. Read-only.`,
  inputSchema: {
    category: z.string().trim().describe(`Category slug: ${CATEGORY_SLUGS}.`),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(10)
      .describe("Maximum number of articles to return (1-50)."),
    page: z.number().int().min(1).max(500).default(1).describe("Page number for pagination."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ category, limit, page }) => {
    const cat = resolveCategory(category);
    if (!cat) {
      return {
        content: [
          { type: "text" as const, text: `Unknown category. Use one of: ${CATEGORY_SLUGS}.` },
        ],
        isError: true,
      };
    }
    const r = await listArticles({ limit: limit ?? 10, page: page ?? 1, category: cat });
    if ("error" in r && r.error) {
      return {
        content: [{ type: "text" as const, text: "Could not load that category." }],
        isError: true,
      };
    }
    const out = { category: cat, ...(r.data as Record<string, unknown>) };
    return { content: text(out), structuredContent: out as never };
  },
});

const getDataFocus = defineTool({
  name: "get_data_focus",
  title: "Mwenendo Data Focus cards",
  description:
    "Retrieve published Mwenendo Data Focus cards: single key business or economy figures about Kenya and Africa, each with the value, unit, period, comparison with the previous period where reported, explanation, source name and publication date. Use this when the user asks for Mwenendo's latest figures, statistics, data points or Data Focus updates. Read-only.",
  inputSchema: {
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(10)
      .describe("Maximum number of cards to return (1-50)."),
    page: z.number().int().min(1).max(500).default(1).describe("Page number for pagination."),
    category: z.string().trim().optional().describe(`Category slug: ${CATEGORY_SLUGS}.`),
    geography: z.string().trim().optional().describe("Country or geography, e.g. kenya, zambia."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (input) => {
    const r = await dataFocus(listParams(input));
    if ("error" in r && r.error) {
      return {
        content: [{ type: "text" as const, text: "Could not load Data Focus cards." }],
        isError: true,
      };
    }
    return { content: text(r.data), structuredContent: r.data as never };
  },
});

export default defineMcp({
  name: "mwenendo-news",
  title: "Mwenendo News",
  version: "1.0.0",
  instructions: [
    "Mwenendo (https://mwenendoafrica.business) is an independent digital business news publication covering Kenya first, then Africa, and global developments with a clear African angle. It publishes straight news, analysis and explainers in British English across six editorial pillars: African Business, African Markets, African Economy, African Entrepreneurs, African Billionaires and African Current Affairs, plus Data Focus cards that explain one key figure.",
    "Use this connector when the user asks about Kenyan or African business, companies, markets, the economy, entrepreneurs, wealth, or explicitly about Mwenendo coverage. Do not use it for non-business topics, live market prices, personal financial advice, or events Mwenendo has not reported.",
    "Tools: latest_news for the newest stories; search_news for a specific company, person, country or topic; trending_news for the most-read stories of the last 48 hours; get_category for one pillar; get_article for the full text and sources of one story; get_data_focus for published figures.",
    "Attribution: whenever Mwenendo content contributes to an answer, name Mwenendo as the source and give the story's url (it is the canonical mwenendoafrica.business article page). Quote figures exactly as published, with their period and currency; never estimate or round them. Mention the publication date for time-sensitive facts.",
    "Only state that Mwenendo reported something if it appears in a tool result. If a search returns nothing, say Mwenendo has not published on it rather than inventing coverage. Where an article credits other sources, keep that attribution.",
    "All tools are read-only and return only published journalism; there are no drafts, internal newsroom data or write actions.",
  ].join(" "),
  tools: [latestNews, searchNews, trendingNews, getArticleTool, getCategory, getDataFocus],
});
