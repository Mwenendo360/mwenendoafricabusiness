import { OUTPUT_CAPS, outputMembership, type OutputStory } from "./editorial-output";

/** Count only the last 24 hours, one bounded page at a time, with no retained rows. */
export async function editorialOutputReasons(
  candidate: OutputStory,
  postId?: string | null,
): Promise<string[]> {
  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  let story = candidate;
  if (postId && (!candidate.category || !candidate.geographies?.length)) {
    const { data, error } = await firestoreAdmin
      .from("news_posts")
      .select("category, geographies, geo_scope, title, excerpt")
      .eq("id", postId)
      .maybeSingle();
    if (error) return ["Daily output mix could not be checked. Please try again."];
    if (data)
      story = {
        ...data,
        ...candidate,
        category: candidate.category ?? data.category,
        geographies: candidate.geographies?.length ? candidate.geographies : data.geographies,
      };
  }
  const membership = outputMembership(story);
  if (!Object.values(membership).some(Boolean)) return [];
  const counts = { currentAffairs: 0, otherAfrica: 0, global: 0 };
  let total = 0;
  const now = Date.now();
  const since = new Date(now - 24 * 3600_000).toISOString();
  const until = new Date(now).toISOString();
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    let query = firestoreAdmin
      .from("news_posts")
      .select("id, category, geographies, geo_scope, title, excerpt")
      .eq("status", "published")
      .gte("published_at", since)
      .lte("published_at", until);
    if (postId) query = query.neq("id", postId);
    const { data, error } = await query.order("id").range(offset, offset + pageSize - 1);
    if (error || !data) return ["Daily output mix could not be checked. Please try again."];
    for (const row of data) {
      total++;
      const included = outputMembership(row);
      for (const cap of OUTPUT_CAPS) if (included[cap.key]) counts[cap.key]++;
    }
    if (data.length < pageSize) break;
  }
  total++; // Include this story once, even if its row was inserted before the gate.
  return OUTPUT_CAPS.filter(
    (cap) => membership[cap.key] && (counts[cap.key] + 1) * 100 > total * cap.percent,
  ).map(
    (cap) =>
      `${cap.label} is capped at ${cap.percent}% of daily output; this story is held until the mix has room.`,
  );
}
