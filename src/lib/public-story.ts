// What a reader sees around a story: tags and the byline. Browser-safe.
import { EDITOR_PLACED_TAG } from "@/lib/news-local";
import { normalizeCategory } from "@/lib/news-categories";

/** Tags the newsroom uses to run the desk. They are never shown to readers. */
const NEWSROOM_TAGS = new Set([
  EDITOR_PLACED_TAG,
  "editor-locked",
  "duplicate-cleared",
  "breaking-placed",
]);

/** The tags a reader may see: newsroom markers and repeats are dropped. */
export function publicTags(tags: Array<string | null | undefined> | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const tag = String(raw ?? "")
      .trim()
      .replace(/^#+/, "");
    const key = tag.toLowerCase();
    if (!tag || NEWSROOM_TAGS.has(key) || key.startsWith("_") || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

const DESKS: Record<string, string> = {
  "african-markets": "Mwenendo Markets Desk",
  "african-economy": "Mwenendo Economy Desk",
  "african-business": "Mwenendo Business Desk",
  "african-entrepreneurs": "Mwenendo Enterprise Desk",
  "african-billionaires": "Mwenendo Wealth Desk",
  "african-current-affairs": "Mwenendo Current Affairs Desk",
};
export const NEWS_DESKS = DESKS;

const HOUSE_NAMES = new Set([
  "",
  "mwenendo",
  "mwenendo team",
  "mwenendo news",
  "mwenendo africa",
  "staff",
  "staff writer",
]);

/** A named writer keeps their name; house copy is credited to the desk that filed it. */
export function storyByline(
  author: string | null | undefined,
  category: string | null | undefined,
): string {
  const name = String(author ?? "")
    .replace(/^\s*by\s+/i, "")
    .trim();
  if (!HOUSE_NAMES.has(name.toLowerCase())) return name;
  return DESKS[normalizeCategory(category, "")] ?? "Mwenendo News Desk";
}
