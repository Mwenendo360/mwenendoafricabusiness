// Shared duplicate guard for the MCP tools.
//
// Two assistants (ChatGPT, Claude) can be working the same news day. The
// newsroom, not the assistant, is the referee: every suggestion and every
// filed lead is checked against published articles, leads already in the
// queue, stories in production, and what the other assistant suggested in
// the last 72 hours.

import { fingerprint, similarity } from "@/lib/newsroom/dedupe";
import { articleUrl } from "./firebase";
import { sameStory } from "@/lib/newsroom/story-match";

type Db = { from: (table: string) => any };

export type WorkItem = {
  kind: "published" | "lead" | "story" | "suggestion";
  title: string;
  url: string | null;
  /** Primary source the item was written from, when known. */
  source_url?: string | null;
  status: string | null;
  when: string | null;
};

/** Lead statuses that are finished: they no longer block a new lead. */
const CLOSED_LEAD_STATUSES = [
  "published",
  "dismissed",
  "rejected",
  "spiked",
  "duplicate",
  "discarded",
];

/** Everything the newsroom already has in hand: published, queued and in production. */
export async function loadWorkInHand(db: Db, days = 45): Promise<WorkItem[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const items: WorkItem[] = [];

  const [posts, leads, stories] = await Promise.all([
    db
      .from("news_posts")
      .select("title, slug, published_at, source_article_url")
      .eq("status", "published")
      .gte("published_at", since)
      .order("published_at", { ascending: false })
      .limit(200),
    db
      .from("newsroom_leads")
      .select("title, url, status, created_at")
      .not("status", "in", `(${CLOSED_LEAD_STATUSES.join(",")})`)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(200),
    db
      .from("news_stories")
      .select("title, status, slug, created_at")
      .neq("status", "published")
      .eq("archived", false)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(120),
  ]);

  for (const p of (posts?.data ?? []) as Array<{
    title: string;
    slug: string;
    published_at: string | null;
    source_article_url: string | null;
  }>) {
    if (p?.title)
      items.push({
        kind: "published",
        title: p.title,
        url: articleUrl(p.slug),
        source_url: p.source_article_url ?? null,
        status: "published",
        when: p.published_at,
      });
  }
  for (const l of (leads?.data ?? []) as Array<{
    title: string;
    url: string | null;
    status: string;
    created_at: string;
  }>) {
    if (l?.title)
      items.push({
        kind: "lead",
        title: l.title,
        url: l.url ?? null,
        status: l.status,
        when: l.created_at,
      });
  }
  for (const s of (stories?.data ?? []) as Array<{
    title: string;
    status: string;
    created_at: string;
  }>) {
    if (s?.title)
      items.push({
        kind: "story",
        title: s.title,
        url: null,
        status: s.status,
        when: s.created_at,
      });
  }

  return items;
}

/** Ideas the assistants suggested recently, so neither re-pitches the other's idea. */
export async function loadRecentSuggestions(db: Db, hours = 72): Promise<WorkItem[]> {
  const since = new Date(Date.now() - hours * 3_600_000).toISOString();
  const { data } = await db
    .from("newsroom_lead_suggestions")
    .select("title, client, created_at")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(200);
  return ((data ?? []) as Array<{ title: string; client: string | null; created_at: string }>)
    .filter((r) => r?.title)
    .map((r) => ({
      kind: "suggestion" as const,
      title: r.title,
      url: null,
      status: r.client ?? "assistant",
      when: r.created_at,
    }));
}

/** Record what an assistant just proposed, so the other one sees it. */
export async function recordSuggestions(
  db: Db,
  titles: string[],
  client: string | null,
  kind: "lead" | "opinion",
): Promise<void> {
  const rows = titles
    .map((t) => String(t ?? "").trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((title) => ({
      title: title.slice(0, 300),
      fingerprint: fingerprint(title),
      client,
      kind,
    }));
  if (rows.length === 0) return;
  try {
    await db.from("newsroom_lead_suggestions").insert(rows);
  } catch {
    // Memory is an optimisation, never a reason to fail a suggestion call.
  }
}

export const CLOSE_MATCH = 0.55;
export const NEAR_MATCH = 0.42;

export type Overlap = { item: WorkItem; score: number; level: "close" | "near" };

/** The strongest overlap between a proposed title and work already in hand. */
export function findOverlap(
  title: string,
  items: WorkItem[],
  sourceUrl: string | null = null,
): Overlap | null {
  let best: Overlap | null = null;
  const weekAgo = Date.now() - 7 * 86_400_000;
  for (const item of items) {
    let score = similarity(title, item.title);
    // Same primary link, same tracked indicator, or the same distinctive
    // figure about the same subject inside a week: the same story, however
    // the headline was rewritten.
    if (score < CLOSE_MATCH) {
      const recent = !item.when || Date.parse(item.when) >= weekAgo;
      const itemSource = item.source_url ?? (item.kind === "lead" ? item.url : null);
      if (sameStory({ title, url: sourceUrl }, { title: item.title, url: itemSource }, recent))
        score = Math.max(score, 0.9);
    }
    if (score < NEAR_MATCH) continue;
    if (!best || score > best.score) {
      best = { item, score, level: score >= CLOSE_MATCH ? "close" : "near" };
    }
  }
  return best;
}

/** Compact list of work in hand for a prompt. */
export function workInHandDigest(items: WorkItem[], max = 60): string {
  return items
    .slice(0, max)
    .map(
      (i) => `- (${i.kind}${i.status && i.kind !== "published" ? `, ${i.status}` : ""}) ${i.title}`,
    )
    .join("\n");
}

/** Drop proposals that repeat anything already published, queued, in production or suggested. */
export function filterProposals<T extends { title: string }>(
  proposals: T[],
  items: WorkItem[],
): { kept: T[]; dropped: Array<{ title: string; reason: string }> } {
  const kept: T[] = [];
  const dropped: Array<{ title: string; reason: string }> = [];
  const accepted: WorkItem[] = [];

  for (const p of proposals) {
    const overlap = findOverlap(p.title, [...items, ...accepted]);
    if (overlap && overlap.level === "close") {
      dropped.push({
        title: p.title,
        reason:
          overlap.item.kind === "suggestion"
            ? `already suggested by ${overlap.item.status ?? "another assistant"}: "${overlap.item.title}"`
            : `already ${overlap.item.kind === "published" ? "published" : `in hand (${overlap.item.kind})`}: "${overlap.item.title}"`,
      });
      continue;
    }
    kept.push(p);
    accepted.push({
      kind: "suggestion",
      title: p.title,
      url: null,
      status: "this batch",
      when: null,
    });
  }

  return { kept, dropped };
}

/** Short label for the connected assistant, from the OAuth client id. */
export function clientLabel(ctx: { getClientId?: () => string | undefined | null }): string | null {
  try {
    const id = ctx.getClientId?.();
    return id ? String(id).slice(0, 120) : null;
  } catch {
    return null;
  }
}
