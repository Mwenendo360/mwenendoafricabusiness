import { firestoreAdmin } from "@/lib/firebase/db.server";
import { sameStory } from "./story-match";

/** Statuses that still put a lead on the Write/Triage desk. */
const OPEN_STATUSES = [
  "discovered",
  "triaged",
  "researching",
  "writing",
  "scored",
  "failed",
  "needs_review",
];
const STOP = new Set(
  "the a an and or of in on for to as at by with from its is are be after over into amid us".split(
    " ",
  ),
);

function tokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

function similarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const w of a) if (b.has(w)) hit++;
  return hit / Math.min(a.size, b.size);
}

/**
 * Once a story is published, retire every open lead on the same story so it
 * leaves the Write column. Follow-up leads are kept: they deliberately cover
 * the same story with a new angle.
 */
export async function retireLeadsForPublishedPosts(sinceHours = 48): Promise<number> {
  const since = new Date(Date.now() - sinceHours * 3600_000).toISOString();
  const { data: posts } = await firestoreAdmin
    .from("news_posts")
    .select("id,title,published_at,source_article_url")
    .eq("status", "published")
    .gte("published_at", since)
    .limit(400);
  if (!posts?.length) return 0;
  const { data: leads } = await firestoreAdmin
    .from("newsroom_leads")
    .select("id,title,url,origin,status,post_id")
    .in("status", OPEN_STATUSES)
    .gte("created_at", new Date(Date.now() - 7 * 86400_000).toISOString())
    .limit(1000);
  if (!leads?.length) return 0;

  const postTokens = posts.map((p: any) => ({
    id: p.id as string,
    title: String(p.title ?? ""),
    url: (p.source_article_url as string | null) ?? null,
    t: tokens(String(p.title ?? "")),
  }));
  let retired = 0;
  for (const l of leads as any[]) {
    if (l.origin === "followup") continue;
    const lt = tokens(String(l.title ?? ""));
    if (lt.size < 3) continue;
    const match =
      postTokens.find((p) => p.id === l.post_id) ??
      postTokens.find((p) => p.t.size >= 3 && similarity(lt, p.t) >= 0.6) ??
      postTokens.find((p) =>
        sameStory(
          { title: String(l.title ?? ""), url: l.url ?? null },
          { title: p.title, url: p.url },
        ),
      );
    if (!match) continue;
    const { error } = await firestoreAdmin
      .from("newsroom_leads")
      .update({ status: "published", post_id: match.id } as never)
      .eq("id", l.id)
      .in("status", OPEN_STATUSES);
    if (error) continue;
    retired++;
    await firestoreAdmin.from("newsroom_events").insert({
      lead_id: l.id,
      stage: "publish",
      level: "info",
      message: "Retired automatically: a matching story is already published.",
      payload: { post_id: match.id } as never,
    } as never);
  }
  return retired;
}

/** Dismiss open board intelligence already covered by a recent published story. */
export async function retireIntelligenceForPublishedPosts(sinceHours = 72): Promise<number> {
  const since = new Date(Date.now() - sinceHours * 3600_000).toISOString();
  const { data: posts } = await firestoreAdmin
    .from("news_posts")
    .select("id,title,source_article_url")
    .eq("status", "published")
    .gte("published_at", since)
    .limit(400);
  if (!posts?.length) return 0;
  const { data: items } = await firestoreAdmin
    .from("newsroom_intelligence")
    .select("id,headline,status")
    .in("status", ["new", "triaged"])
    .limit(500);
  if (!items?.length) return 0;
  const pt = posts.map((p: any) => ({
    id: p.id as string,
    title: String(p.title ?? ""),
    url: (p.source_article_url as string | null) ?? null,
    t: tokens(String(p.title ?? "")),
  }));
  let n = 0;
  for (const it of items as any[]) {
    const h = String(it.headline ?? "");
    const ht = tokens(h);
    if (ht.size < 3) continue;
    const m =
      pt.find((p) => p.t.size >= 3 && similarity(ht, p.t) >= 0.5) ??
      pt.find((p) => sameStory({ title: h, url: null }, { title: p.title, url: p.url }));
    if (!m) continue;
    const { error } = await firestoreAdmin
      .from("newsroom_intelligence")
      .update({ status: "dismissed" } as never)
      .eq("id", it.id);
    if (!error) n++;
  }
  return n;
}
