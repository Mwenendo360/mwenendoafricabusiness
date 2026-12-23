// The picture picker's view of the newsroom gallery: every picture an editor
// may reuse (uploads, collages, AI pictures and source photographs), newest
// first, with the details saved alongside it. Retired pictures never appear.
import { newsMediaUrl } from "./media-url";

export type PickerImage = {
  id: string;
  url: string;
  /** What the article records as the picture's type when it is used as the preview. */
  type: "ai" | "photo" | "collage";
  kind: string;
  alt: string;
  caption: string;
  credit: string;
  created_at: string;
};

const clean = (q: string) =>
  q
    .replace(/[,()%*\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);

export async function loadImagePicker(query: string): Promise<PickerImage[]> {
  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  const q = clean(query);
  const like = `%${q}%`;

  let uploads = firestoreAdmin
    .from("news_media_gallery")
    .select(
      "id, kind, storage_path, caption, photo_credit, alt_text, subject_name, retired, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(120);
  if (q)
    uploads = uploads.or(
      `caption.ilike.${like},alt_text.ilike.${like},subject_name.ilike.${like},photo_credit.ilike.${like}`,
    );

  // Finished Picture Post cards carry their own headline, and source photographs
  // repeat the preview made from them, so only article previews are listed.
  let assets = firestoreAdmin
    .from("newsroom_visual_assets")
    .select("id, purpose, source, asset_url, alt_text, article_id, retired, created_at")
    .eq("purpose", "article_cover")
    .order("created_at", { ascending: false })
    .limit(q ? 120 : 150);

  if (q) {
    // A picture is also found through the headline of the story it was made for.
    const { data: stories } = await firestoreAdmin
      .from("news_posts")
      .select("id")
      .ilike("title", like)
      .order("created_at", { ascending: false })
      .limit(40);
    const ids = ((stories ?? []) as Array<{ id: string }>).map((s) => s.id);
    assets = ids.length
      ? assets.or(`alt_text.ilike.${like},article_id.in.(${ids.join(",")})`)
      : assets.ilike("alt_text", like);
  }

  // A search also looks through the preview pictures of our own stories, which
  // carry the fullest details: headline, alternative text, caption and credit.
  const covers = q
    ? firestoreAdmin
        .from("news_posts")
        .select(
          "id, title, cover_image_url, cover_alt, image_caption, image_credit, image_type, created_at",
        )
        .not("cover_image_url", "is", null)
        .or(`title.ilike.${like},cover_alt.ilike.${like},image_caption.ilike.${like}`)
        .order("created_at", { ascending: false })
        .limit(60)
    : Promise.resolve({ data: [] as unknown[], error: null });

  const [{ data: ups, error: upErr }, { data: as, error: asErr }, { data: cv }] = await Promise.all(
    [uploads, assets, covers],
  );
  if (upErr && asErr) throw new Error("The gallery could not be loaded. Please try again.");

  type Up = {
    id: string;
    kind: string | null;
    storage_path: string;
    caption: string | null;
    photo_credit: string | null;
    alt_text: string | null;
    subject_name: string | null;
    retired?: boolean | null;
    created_at: string;
  };
  type As = {
    id: string;
    purpose: string;
    source: string | null;
    asset_url: string;
    alt_text: string | null;
    article_id: string | null;
    retired?: boolean | null;
    created_at: string;
  };
  type Story = {
    id: string;
    title: string | null;
    cover_image_url: string | null;
    cover_alt: string | null;
    image_caption: string | null;
    image_credit: string | null;
    image_type: string | null;
  };
  const activeUps = ((ups ?? []) as unknown as Up[]).filter(
    (r) => !Boolean(r.retired) && Boolean(r.storage_path),
  );
  const activeAssets = ((as ?? []) as unknown as As[]).filter(
    (r) => !Boolean(r.retired) && Boolean(r.asset_url),
  );
  const stories = new Map<string, Story>();
  const articleIds = [
    ...new Set(activeAssets.map((r) => r.article_id).filter((id): id is string => !!id)),
  ];
  if (articleIds.length) {
    const { data: rows } = await firestoreAdmin
      .from("news_posts")
      .select("id, title, cover_image_url, cover_alt, image_caption, image_credit, image_type")
      .in("id", articleIds);
    for (const r of (rows ?? []) as unknown as Story[]) stories.set(r.id, r);
  }
  // One story's picture is often stored more than once: keep the copy the story
  // uses, else the one with a description.
  const best = new Map<string, As>();
  const rank = (r: As) =>
    stories.get(r.article_id ?? "")?.cover_image_url === r.asset_url ? 2 : r.alt_text ? 1 : 0;
  const kept: As[] = [];
  for (const r of activeAssets) {
    if (!r.article_id) {
      kept.push(r);
      continue;
    }
    const cur = best.get(r.article_id);
    if (!cur || rank(r) > rank(cur)) best.set(r.article_id, r);
  }
  kept.push(...best.values());
  // A generated picture is saved again seconds later as a bare copy with no
  // description: the described one stands for both.
  const described = kept.filter((r) => r.alt_text).map((r) => Date.parse(r.created_at));
  const unique = kept.filter(
    (r) => r.alt_text || !described.some((t) => Math.abs(t - Date.parse(r.created_at)) < 90_000),
  );
  kept.length = 0;
  kept.push(...unique);
  const items: PickerImage[] = [
    ...activeUps.slice(0, 60).map((r) => ({
      id: r.id,
      url:
        r.storage_path.startsWith("http") || r.storage_path.startsWith("/")
          ? r.storage_path
          : newsMediaUrl(r.storage_path),
      type: r.kind === "collage" ? ("collage" as const) : ("photo" as const),
      kind: r.kind === "collage" ? "Collage" : "Uploaded photo",
      alt: r.alt_text ?? r.subject_name ?? "",
      caption: r.caption ?? "",
      credit: r.photo_credit ?? "",
      created_at: r.created_at ?? "",
    })),
    ...kept
      .filter((r) => r.asset_url)
      .map((r) => {
        // Only the story a picture was used on knows whether it is a real photograph;
        // without that record it is treated as an AI image, never passed off as real.
        const story = r.article_id ? stories.get(r.article_id) : undefined;
        const known = story && story.cover_image_url === r.asset_url ? story : undefined;
        const type: PickerImage["type"] =
          known?.image_type === "photo" || known?.image_type === "collage"
            ? known.image_type
            : "ai";
        return {
          id: r.id,
          url: r.asset_url,
          type,
          kind: type === "photo" ? "Photo" : type === "collage" ? "Collage" : "AI image",
          alt: known?.cover_alt || r.alt_text || story?.title || "",
          caption: known?.image_caption ?? "",
          credit: known?.image_credit ?? "",
          created_at: r.created_at ?? "",
        };
      }),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));

  type Cv = {
    id: string;
    title: string | null;
    cover_image_url: string;
    cover_alt: string | null;
    image_caption: string | null;
    image_credit: string | null;
    image_type: string | null;
    created_at: string;
  };
  const fromStories: PickerImage[] = ((cv ?? []) as unknown as Cv[])
    .filter((r) => r.cover_image_url && !r.cover_image_url.includes("mwenendo-social-card"))
    .map((r) => {
      const type: PickerImage["type"] =
        r.image_type === "photo" || r.image_type === "collage" ? r.image_type : "ai";
      return {
        id: `story-${r.id}`,
        url: r.cover_image_url,
        type,
        kind: type === "photo" ? "Photo" : type === "collage" ? "Collage" : "AI image",
        alt: r.cover_alt || r.title || "",
        caption: r.image_caption ?? "",
        credit: r.image_credit ?? "",
        created_at: r.created_at,
      };
    });
  // A story's own record of its picture is richer than the bare gallery entry, so it leads.
  items.unshift(...fromStories);
  const retired = new Set<string>();
  if (fromStories.length) {
    const { data: gone } = await firestoreAdmin
      .from("newsroom_visual_assets")
      .select("asset_url")
      .eq("retired", true)
      .in("asset_url", fromStories.map((f) => f.url).slice(0, 60));
    for (const g of (gone ?? []) as Array<{ asset_url: string }>) retired.add(g.asset_url);
  }

  const seen = new Set<string>(retired);
  return items.filter((i) => (seen.has(i.url) ? false : (seen.add(i.url), true))).slice(0, 120);
}
