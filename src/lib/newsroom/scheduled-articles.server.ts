// Mwenendo — release of hand-scheduled articles.
//
// The Manual Desk can park a finished article with status "scheduled" and a
// future published_at. This sweep flips those rows to "published" once their
// moment arrives. Pure application logic: no AI, no credits.

export type ReleaseOutcome = {
  id: string;
  slug: string;
  released: boolean;
  reason?: string;
};

export async function releaseScheduledArticles(limit = 25): Promise<{
  released: number;
  outcomes: ReleaseOutcome[];
}> {
  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  const nowIso = new Date().toISOString();

  const { data: due, error } = await firestoreAdmin
    .from("news_posts")
    .select("id, slug, cover_image_url, category, section, subsection, sectors")
    .eq("status", "scheduled")
    .lte("published_at", nowIso)
    .order("published_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  if (!due?.length) return { released: 0, outcomes: [] };

  const { requirePublishable } = await import("@/lib/newsroom/publish-guard.server");
  const outcomes: ReleaseOutcome[] = [];

  for (const row of due) {
    const r = row as {
      id: string;
      slug: string;
      cover_image_url: string | null;
      category: string | null;
      section: string | null;
      subsection: string | null;
      sectors: string[] | null;
    };
    try {
      await requirePublishable({
        slug: r.slug,
        imageUrl: r.cover_image_url,
        postId: r.id,
        taxonomy: {
          category: r.category,
          section: r.section,
          subsection: r.subsection,
          sectors: r.sectors,
        },
      });
      const { error: upErr } = await firestoreAdmin
        .from("news_posts")
        .update({ status: "published", published_at: nowIso } as never)
        .eq("id", r.id);
      if (upErr) throw new Error(upErr.message);
      outcomes.push({ id: r.id, slug: r.slug, released: true });
    } catch (e) {
      // A scheduled article that no longer meets the standards stays on the
      // desk rather than going live half-finished.
      outcomes.push({
        id: r.id,
        slug: r.slug,
        released: false,
        reason: e instanceof Error ? e.message : "Could not release",
      });
    }
  }

  return { released: outcomes.filter((o) => o.released).length, outcomes };
}
