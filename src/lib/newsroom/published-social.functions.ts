// Read-only history of social posts that have gone live, for the Published desk.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";

/** One network's live copy of a published picture post or video. */
export type PublishedSocialRow = {
  id: string;
  post_id: string | null;
  /** Rows sharing this key are the same post on different networks. */
  asset_key: string;
  platform: string;
  headline: string | null;
  text: string | null;
  slug: string | null;
  link_url: string | null;
  permalink: string | null;
  published_at: string | null;
  image_url: string | null;
  video_url: string | null;
  poster_url: string | null;
};

const LIVE_STATUSES = ["published", "sent"];

export const listPublishedSocial = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        kind: z.enum(["picture", "video"]),
        offset: z.number().int().min(0).max(100_000).default(0),
        limit: z.number().int().min(1).max(120).default(60),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    // One extra row tells the desk whether older posts remain.
    const { data: rows, error } = await db
      .from("newsroom_social_queue")
      .select(
        "id, post_id, slug, headline, platform, text, image_url, link_url, permalink, published_at, updated_at, repost_seq, card_spec",
      )
      .eq("post_kind", data.kind)
      .in("status", LIVE_STATUSES)
      .order("published_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .range(data.offset, data.offset + data.limit);
    if (error) throw new Error(error.message);
    const list = rows ?? [];
    const out: PublishedSocialRow[] = list.slice(0, data.limit).map((row) => {
      const spec = (row.card_spec ?? null) as {
        videoUrl?: string;
        videoPosterUrl?: string;
        videoAssetId?: string;
      } | null;
      const video = data.kind === "video";
      return {
        id: row.id,
        post_id: row.post_id ?? null,
        asset_key: video
          ? `video:${spec?.videoAssetId ?? spec?.videoUrl ?? row.id}`
          : `picture:${row.post_id ?? row.slug ?? row.headline ?? row.id}:${row.repost_seq ?? 0}`,
        platform: row.platform,
        headline: row.headline,
        text: row.text,
        slug: row.slug,
        link_url: row.link_url,
        permalink: row.permalink,
        published_at: row.published_at ?? row.updated_at,
        image_url: row.image_url,
        video_url: video ? (spec?.videoUrl ?? null) : null,
        poster_url: video ? (spec?.videoPosterUrl ?? null) : null,
      };
    });
    return { rows: out, more: list.length > data.limit };
  });
