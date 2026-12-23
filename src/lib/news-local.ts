// House rule: Breaking News and the homepage Main/Top slots are reserved for
// local (Kenyan) coverage. A non-local story only reaches those slots when an
// admin explicitly places it there in the publish form, which stamps the
// EDITOR_PLACED_TAG on the post.
//
// Pure constants + helpers — safe on both client and server.

export const EDITOR_PLACED_TAG = "editor-placed";

/** Placements that are reserved for local news unless editor-placed. */
export const RESERVED_PLACEMENTS = ["breaking_banner", "breaking", "main", "top"] as const;

const LOCAL_MARKERS =
  /\b(kenya|kenyan|kenyans|nairobi|mombasa|kisumu|eldoret|nakuru|ruto|gachagua|parliament of kenya|county|counties|ksh|east africa|eac)\b/i;

const LOCAL_CATEGORY_SLUGS = new Set(["kenya", "local", "county", "counties", "national"]);

type LocalPostLike = {
  title?: string | null;
  excerpt?: string | null;
  category?: string | null;
  extra_categories?: string[] | null;
  tags?: string[] | null;
  placements?: string[] | null;
  geo_scope?: string | null;
  geographies?: string[] | null;
};

/** True when the post is Kenyan/local coverage. */
export function isLocalPost(p: LocalPostLike): boolean {
  const geographies = [p.geo_scope, ...((p.geographies ?? []) as string[])]
    .filter(Boolean)
    .map((g) => String(g).toLowerCase());
  if (geographies.some((g) => g === "kenya" || g === "kenyan")) return true;

  const cats = [p.category, ...((p.extra_categories ?? []) as string[])]
    .filter(Boolean)
    .map((c) => String(c).toLowerCase());
  if (cats.some((c) => LOCAL_CATEGORY_SLUGS.has(c))) return true;

  const tags = ((p.tags ?? []) as string[]).map((t) => String(t).toLowerCase());
  if (tags.some((t) => LOCAL_CATEGORY_SLUGS.has(t) || LOCAL_MARKERS.test(t))) return true;

  return LOCAL_MARKERS.test(`${p.title ?? ""} ${p.excerpt ?? ""}`);
}

/** True when an admin manually pinned this post to a reserved slot. */
export function isEditorPlaced(p: LocalPostLike): boolean {
  return ((p.tags ?? []) as string[]).some((t) => String(t).toLowerCase() === EDITOR_PLACED_TAG);
}

/** Eligible for Breaking / Main Story / Top Stories slots. */
export function canHoldReservedSlot(p: LocalPostLike): boolean {
  return isLocalPost(p) || isEditorPlaced(p);
}
