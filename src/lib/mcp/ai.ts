// Small server-side AI helper for MCP tools powered natively by Gemini and Firebase Firestore.
import { GEMINI_MODELS, geminiJson } from "@/lib/gemini/server";

/** Ask Gemini for a JSON object. Throws a readable error on failure. */
export async function askJson<T>(system: string, user: string): Promise<T> {
  return geminiJson<T>({
    model: GEMINI_MODELS.lite,
    taskName: "mcp_ask_json",
    routine: true,
    system: `${system}\n\nReturn ONLY valid JSON. No prose. No code fences.`,
    user,
  });
}

/** House rules shared by the idea-generation tools. */
export const HOUSE_RULES = [
  "Mwenendo is an independent Kenya and Africa business publication: clear, evidence-led, no hype, no corporate jargon, no generic AI phrasing.",
  "British English. Never use an em dash. Never open a headline with Why, How, What or any question word.",
  "The six editorial pillars are african-business, african-markets, african-economy, african-entrepreneurs, african-billionaires, african-current-affairs. One category and one subcategory per story.",
  "Every figure must be attributable to a named source with a period and a unit. Never invent numbers.",
].join("\n");

export type RecentPost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  category: string;
  subsection: string | null;
  tags: string[] | null;
  published_at: string | null;
  content_type: string;
};

const POST_COLUMNS =
  "id, slug, title, excerpt, category, subsection, tags, published_at, content_type";

/** Recent published Mwenendo coverage, newest first. */
export async function loadRecentPosts(
  db: { from: (table: string) => any },
  days: number,
  limit: number,
): Promise<RecentPost[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data } = await db
    .from("news_posts")
    .select(POST_COLUMNS)
    .eq("status", "published")
    .gte("published_at", since)
    .order("published_at", { ascending: false })
    .limit(limit);
  return ((data ?? []) as RecentPost[]).filter((p) => p?.slug && p?.title);
}

/** Compact digest of coverage for a prompt. */
export function coverageDigest(posts: RecentPost[], max = 70): string {
  return posts
    .slice(0, max)
    .map((p) =>
      `- [${p.id}] ${p.title} (${p.category}${p.subsection ? `/${p.subsection}` : ""}, ${
        p.published_at?.slice(0, 10) ?? "undated"
      })${p.excerpt ? `: ${p.excerpt.slice(0, 150)}` : ""}`.replace(/—/g, ":"),
    )
    .join("\n");
}
