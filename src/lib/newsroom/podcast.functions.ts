import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
import { speakTurns, writePodcastConversation, writePodcastTitles } from "./podcast.server";
import { REEL_VOICES } from "./reel-narration";
import {
  MAX_PODCAST_SPEAKERS,
  PODCAST_DELIVERIES,
  PODCAST_FORMAT_IDS,
  PODCAST_LENGTH_IDS,
  PODCAST_SEAT_IDS,
  PODCAST_SHAPE_IDS,
  podcastReadiness,
  readSpeakers,
  type PodcastSpeaker,
} from "./podcast-script";
import { cleanNewsMediaUrl } from "./media-url";
import {
  podcastCleared,
  podcastDeliveries,
  type PodcastDelivery,
  type PodcastPostRow,
} from "./podcast-social";
import { airTimeIssue } from "@/lib/tv-air";

const voiceIds = REEL_VOICES.map((v) => v.id) as [
  (typeof REEL_VOICES)[number]["id"],
  ...Array<(typeof REEL_VOICES)[number]["id"]>,
];
const YEAR = 60 * 60 * 24 * 365;

export type PodcastCharacter = {
  id: string;
  name: string;
  title: string;
  seat: PodcastSpeaker["seat"];
  voice: PodcastSpeaker["voice"];
  portraitUrl: string | null;
};
import { repeatSummaryOf, type RepeatSummary } from "./repost-cadence";
export type PodcastEpisode = {
  id: string;
  postId: string | null;
  storyTitle: string | null;
  title: string;
  topicNotes: string;
  format: string;
  shape: string;
  length: string;
  speakers: PodcastSpeaker[];
  script: string;
  status: "draft" | "ready" | "published";
  videoUrl: string | null;
  posterUrl: string | null;
  seconds: number | null;
  publishedAt: string | null;
  updatedAt: string;
  /** An editor has cleared the episode for the social pages and nothing is held or expired. */
  cleared: boolean;
  /** Where the episode stands on each social page. */
  social: PodcastDelivery[];
  /** The planned air time shown on the Mwenendo TV ticker, when an editor has set one. */
  airAt: string | null;
  /** The live repeat schedule that sends the published episode out again, if any. */
  repeat: RepeatSummary | null;
};

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" ? v : "");
/** The air time on an episode's cleared, unsent posts. */
const airOf = (posts: Row[]): string | null => {
  for (const p of posts) {
    const at = (p["card_spec"] as Row | null)?.["airAt"];
    if (
      p["status"] === "pending" &&
      p["approval_state"] === "approved" &&
      typeof at === "string" &&
      at
    )
      return at;
  }
  return null;
};
const characterOf = (r: Row): PodcastCharacter => {
  const [speaker] = readSpeakers([
    {
      id: r["id"],
      name: r["name"],
      title: r["title"],
      seat: r["seat"],
      voice: r["voice"],
      portraitUrl: r["portrait_url"],
    },
  ]);
  return {
    id: String(r["id"]),
    name: speaker?.name ?? text(r["name"]),
    title: speaker?.title ?? "",
    seat: speaker?.seat ?? "guest",
    voice: speaker?.voice ?? "onyx",
    portraitUrl: speaker?.portraitUrl ?? null,
  };
};
const episodeOf = (
  r: Row,
  stories: Map<string, string>,
  posts: Row[] = [],
  repeat: RepeatSummary | null = null,
): PodcastEpisode => ({
  id: String(r["id"]),
  postId: r["post_id"] ? String(r["post_id"]) : null,
  storyTitle: r["post_id"] ? (stories.get(String(r["post_id"])) ?? null) : null,
  title: text(r["title"]),
  topicNotes: text(r["topic_notes"]),
  format: text(r["format"]),
  shape: text(r["shape"]),
  length: text(r["length"]),
  speakers: readSpeakers(r["speakers"]),
  script: text(r["script"]),
  status: r["status"] === "published" ? "published" : r["status"] === "ready" ? "ready" : "draft",
  videoUrl: text(r["video_url"]) || null,
  posterUrl: text(r["poster_url"]) || null,
  seconds: typeof r["seconds"] === "number" ? r["seconds"] : null,
  publishedAt: text(r["published_at"]) || null,
  updatedAt: text(r["updated_at"]),
  cleared: podcastCleared(podcastDeliveries(posts as PodcastPostRow[])),
  social: podcastDeliveries(posts as PodcastPostRow[]),
  airAt: airOf(posts),
  repeat,
});

const speakerSchema = z.object({
  id: z.string().max(80),
  name: z.string().trim().min(2).max(60),
  title: z.string().trim().max(90),
  seat: z.enum(PODCAST_SEAT_IDS),
  voice: z.enum(voiceIds),
  portraitUrl: z.string().max(600).nullable().optional(),
});
const speakersSchema = z.array(speakerSchema).max(MAX_PODCAST_SPEAKERS);
const toSpeakers = (list: z.infer<typeof speakersSchema>): PodcastSpeaker[] =>
  list.map((s) => ({
    id: s.id,
    name: s.name,
    title: s.title,
    seat: s.seat,
    voice: s.voice,
    portraitUrl: s.portraitUrl ?? null,
  }));

/** Everything the Podcast section shows: the episodes and the characters to cast them from. */
export const listPodcastDesk = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const [{ data: episodes, error }, { data: characters, error: castError }] = await Promise.all([
      db.from("podcast_episodes").select("*").order("updated_at", { ascending: false }).limit(120),
      db.from("podcast_characters").select("*").order("created_at", { ascending: true }).limit(200),
    ]);
    if (error || castError) throw new Error("The podcast list could not be loaded.");
    const rows = (episodes ?? []) as Row[];
    const postIds = [
      ...new Set(
        rows
          .map((r) => r["post_id"])
          .filter(Boolean)
          .map(String),
      ),
    ];
    const stories = new Map<string, string>();
    if (postIds.length) {
      const { data: posts } = await db.from("news_posts").select("id, title").in("id", postIds);
      for (const p of (posts ?? []) as Row[]) stories.set(String(p["id"]), text(p["title"]));
    }
    const { podcastPosts } = await import("./podcast-social.server");
    const [posts, schedules] = await Promise.all([
      podcastPosts(
        db,
        rows.map((r) => String(r["id"])),
      ),
      db
        .from("newsroom_repost_schedules")
        .select(
          "id, podcast_episode_id, frequency, custom_every, custom_unit, run_dates, next_run_at, status",
        )
        .not("podcast_episode_id", "is", null)
        .in("status", ["active", "paused"]),
    ]);
    const repeats = new Map<string, RepeatSummary>();
    for (const s of (schedules.data ?? []) as Row[])
      repeats.set(String(s["podcast_episode_id"]), repeatSummaryOf(s));
    return {
      episodes: rows.map((r) =>
        episodeOf(
          r,
          stories,
          posts.get(String(r["id"])) ?? [],
          repeats.get(String(r["id"])) ?? null,
        ),
      ),
      characters: ((characters ?? []) as Row[]).map(characterOf),
    };
  });

/** Published stories an episode can be made from, newest first, optionally matching a few words of the headline. */
export const searchPodcastStories = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ q: z.string().trim().max(80).optional() }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    let query = db
      .from("news_posts")
      .select("id, title, published_at")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(12);
    const q = (data.q ?? "").replace(/[%_,()]/g, " ").trim();
    if (q) query = query.ilike("title", `%${q}%`);
    const { data: posts, error } = await query;
    if (error) throw new Error("Stories could not be loaded.");
    return {
      stories: ((posts ?? []) as Row[]).map((p) => ({
        id: String(p["id"]),
        title: text(p["title"]),
        publishedAt: text(p["published_at"]) || null,
      })),
    };
  });

/** Adds a character or changes one. A portrait is a picture the editor has just uploaded to their own folder. */
export const savePodcastCharacter = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().trim().min(1).optional(),
        name: z.string().trim().min(2).max(60),
        title: z.string().trim().max(90),
        seat: z.enum(PODCAST_SEAT_IDS),
        voice: z.enum(voiceIds),
        portrait_path: z
          .string()
          .max(300)
          .regex(/^[\w-]+\/podcast\/portraits\/[\w-]+\.(jpg|jpeg|png|webp)$/)
          .optional(),
        remove_portrait: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const row: Row = {
      name: data.name,
      title: data.title,
      seat: data.seat,
      voice: data.voice,
      updated_at: new Date().toISOString(),
    };
    if (data.remove_portrait) row["portrait_url"] = null;
    if (data.portrait_path) {
      if (!data.portrait_path.startsWith(`${context.userId}/podcast/portraits/`))
        throw new Error("That picture is not in your own folder. Upload it again.");
      const { data: signed, error } = await db.storage
        .from("news-media")
        .createSignedUrl(data.portrait_path, YEAR);
      if (error || !signed?.signedUrl)
        throw new Error("The portrait could not be saved. Upload it again.");
      row["portrait_url"] = cleanNewsMediaUrl(signed.signedUrl);
    }
    const saved = data.id
      ? await db
          .from("podcast_characters")
          .update(row as never)
          .eq("id", data.id)
          .select("*")
          .maybeSingle()
      : await db
          .from("podcast_characters")
          .insert({ ...row, created_by: context.userId } as never)
          .select("*")
          .maybeSingle();
    if (saved.error || !saved.data) throw new Error("The character could not be saved.");
    return { character: characterOf(saved.data as Row) };
  });

export const deletePodcastCharacter = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { error } = await db.from("podcast_characters").delete().eq("id", data.id);
    if (error) throw new Error("The character could not be removed.");
    return { ok: true };
  });

const episodeFields = {
  post_id: z.string().trim().min(1).nullable(),
  title: z.string().trim().min(3).max(200),
  topic_notes: z.string().max(12_000),
  format: z.enum(PODCAST_FORMAT_IDS),
  shape: z.enum(PODCAST_SHAPE_IDS),
  length: z.enum(PODCAST_LENGTH_IDS),
  speakers: speakersSchema,
};

/** Saves an episode in production. Changing an episode whose video is made sends it back to production, because the video no longer matches. */
export const savePodcastEpisode = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().trim().min(1).optional(),
        ...episodeFields,
        script: z.string().max(30_000),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const now = new Date().toISOString();
    const fields: Row = {
      post_id: data.post_id,
      title: data.title,
      topic_notes: data.topic_notes,
      format: data.format,
      shape: data.shape,
      length: data.length,
      speakers: toSpeakers(data.speakers),
      script: data.script,
      updated_at: now,
    };
    if (!data.id) {
      const { data: made, error } = await db
        .from("podcast_episodes")
        .insert({ ...fields, created_by: context.userId } as never)
        .select("id")
        .maybeSingle();
      if (error || !made) throw new Error("The episode could not be saved.");
      return { id: String((made as Row)["id"]), status: "draft" as const };
    }
    const { data: stored } = await db
      .from("podcast_episodes")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!stored) throw new Error("This episode no longer exists.");
    const old = stored as Row;
    if (old["status"] === "published")
      throw new Error("This episode is published. Take it off Mwenendo TV before changing it.");
    const same =
      ["title", "format", "shape", "script"].every((k) => old[k] === fields[k]) &&
      JSON.stringify(readSpeakers(old["speakers"])) ===
        JSON.stringify(readSpeakers(fields["speakers"]));
    const reset = old["status"] === "ready" && !same;
    const { error } = await db
      .from("podcast_episodes")
      .update({
        ...fields,
        ...(reset ? { status: "draft", video_url: null, poster_url: null, seconds: null } : {}),
      } as never)
      .eq("id", data.id);
    if (error) throw new Error("The episode could not be saved.");
    // The cleared video is gone, so its waiting social posts go with it.
    if (reset) {
      const { dropUnsentPodcastPosts } = await import("./podcast-social.server");
      await dropUnsentPodcastPosts(db, data.id);
    }
    return {
      id: data.id,
      status: reset
        ? ("draft" as const)
        : old["status"] === "ready"
          ? ("ready" as const)
          : ("draft" as const),
    };
  });

export const deletePodcastEpisode = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { dropUnsentPodcastPosts } = await import("./podcast-social.server");
    await dropUnsentPodcastPosts(db, data.id);
    // A removed episode must not keep going out on a schedule.
    await db
      .from("newsroom_repost_schedules")
      .update({ status: "cancelled", next_run_at: null } as never)
      .eq("podcast_episode_id", data.id)
      .in("status", ["active", "paused"]);
    const { error } = await db.from("podcast_episodes").delete().eq("id", data.id);
    if (error) throw new Error("The episode could not be removed.");
    return { ok: true };
  });

/** Writes the conversation from the chosen story, or from the editor's own topic and notes. Saves nothing: the editor sees it in the script box. */
export const draftPodcastScript = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object(episodeFields).omit({ shape: true }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    let source = { title: data.title, excerpt: "", body: data.topic_notes };
    if (data.post_id) {
      const { data: post } = await db
        .from("news_posts")
        .select("title, excerpt, body")
        .eq("id", data.post_id)
        .maybeSingle();
      if (!post)
        return { ok: false as const, message: "That story could not be found. Choose another." };
      const story = post as Row;
      // Notes the editor adds to a story steer the talk; the story stays the source of the facts.
      source = {
        title: data.title || text(story["title"]),
        excerpt: text(story["excerpt"]),
        body: `${text(story["body"])}${data.topic_notes.trim() ? `\n\nEditor's notes:\n${data.topic_notes.trim()}` : ""}`,
      };
    }
    return writePodcastConversation({
      source,
      format: data.format,
      length: data.length,
      speakers: toSpeakers(data.speakers),
    });
  });

/** Offers short, punchy titles for an episode, written from its story or the editor's notes. Saves nothing: the editor picks one. */
export const rewritePodcastTitle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        post_id: z.string().trim().min(1).nullable(),
        title: z.string().trim().max(200),
        topic_notes: z.string().max(12_000),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!data.post_id)
      return writePodcastTitles({ title: data.title, excerpt: "", body: data.topic_notes });
    const { data: post } = await db
      .from("news_posts")
      .select("title, excerpt, body")
      .eq("id", data.post_id)
      .maybeSingle();
    if (!post)
      return { ok: false as const, message: "That story could not be found. Choose another." };
    const story = post as Row;
    return writePodcastTitles({
      title: text(story["title"]),
      excerpt: text(story["excerpt"]),
      body: `${text(story["body"])}${data.topic_notes.trim() ? `\n\nEditor's notes:\n${data.topic_notes.trim()}` : ""}`,
    });
  });

/** Keeps a profile picture an editor has just uploaded for a speaker, and puts it on the saved character when there is one. */
export const setPodcastPortrait = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        character_id: z.string().trim().min(1).optional(),
        portrait_path: z
          .string()
          .max(300)
          .regex(/^[\w-]+\/podcast\/portraits\/[\w-]+\.(jpg|jpeg|png|webp)$/),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!data.portrait_path.startsWith(`${context.userId}/podcast/portraits/`))
      throw new Error("That picture is not in your own folder. Upload it again.");
    const { data: signed, error } = await db.storage
      .from("news-media")
      .createSignedUrl(data.portrait_path, YEAR);
    if (error || !signed?.signedUrl)
      throw new Error("The picture could not be saved. Upload it again.");
    const portraitUrl = cleanNewsMediaUrl(signed.signedUrl);
    // A speaker whose character has since been removed keeps the picture on the episode only.
    if (data.character_id)
      await db
        .from("podcast_characters")
        .update({ portrait_url: portraitUrl, updated_at: new Date().toISOString() } as never)
        .eq("id", data.character_id);
    return { portraitUrl };
  });

/** Reads a few turns aloud, each in its speaker's voice. The studio sends the script a few turns at a time. */
export const voicePodcastTurns = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        topic: z.string().max(200).optional(),
        turns: z
          .array(
            z.object({
              text: z.string().trim().min(1).max(1500),
              voice: z.enum(voiceIds),
              seat: z.enum(PODCAST_SEAT_IDS),
              delivery: z.enum(PODCAST_DELIVERIES),
              tone: z.string().max(60).optional(),
            }),
          )
          .min(1)
          .max(6),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    return speakTurns(data.turns, data.topic ?? "");
  });

/** Attaches the finished video the editor has just uploaded. The episode then waits for clearance. */
export const savePodcastVideo = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().trim().min(1),
        video_path: z
          .string()
          .max(300)
          .regex(/^[\w-]+\/podcast\/[\w-]+\/episode-\d+\.(mp4|webm)$/),
        poster_base64: z.string().min(100).max(4_000_000),
        seconds: z.number().int().min(1).max(330),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (!data.video_path.startsWith(`${context.userId}/podcast/${data.id}/`))
      throw new Error("That video file is not in your own folder. Make the episode again.");
    const { data: stored } = await db
      .from("podcast_episodes")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!stored) throw new Error("This episode no longer exists.");
    const episode = stored as Row;
    if (episode["status"] === "published")
      throw new Error("This episode is published. Take it off Mwenendo TV before making it again.");
    // Checked again here, so an episode is never saved with a script the studio would refuse.
    const issue = podcastReadiness(
      readSpeakers(episode["speakers"]),
      text(episode["format"]),
      text(episode["script"]),
    );
    if (issue) throw new Error(issue);
    const store = db.storage.from("news-media");
    const { data: signed, error: signError } = await store.createSignedUrl(data.video_path, YEAR);
    if (signError || !signed?.signedUrl)
      throw new Error("The video could not be saved. Make the episode again.");
    const posterPath = data.video_path.replace(/\.(mp4|webm)$/, "-cover.jpg");
    const posterBytes = Uint8Array.from(
      atob(data.poster_base64.replace(/^data:[^;]+;base64,/, "")),
      (c) => c.charCodeAt(0),
    );
    const { error: posterError } = await store.upload(
      posterPath,
      new Blob([posterBytes], { type: "image/jpeg" }),
      { contentType: "image/jpeg", upsert: true },
    );
    const { data: posterSigned } = posterError
      ? { data: null }
      : await store.createSignedUrl(posterPath, YEAR);
    const videoUrl = cleanNewsMediaUrl(signed.signedUrl);
    const posterUrl = posterSigned?.signedUrl ? cleanNewsMediaUrl(posterSigned.signedUrl) : null;
    const { error } = await db
      .from("podcast_episodes")
      .update({
        status: "ready",
        video_url: videoUrl,
        poster_url: posterUrl,
        seconds: data.seconds,
        updated_at: new Date().toISOString(),
      } as never)
      .eq("id", data.id);
    if (error) throw new Error("The episode could not be saved.");
    // A new video has to be cleared again before it goes anywhere.
    const { dropUnsentPodcastPosts } = await import("./podcast-social.server");
    await dropUnsentPodcastPosts(db, data.id);
    return { videoUrl, posterUrl };
  });

/** Clears a finished episode for the social pages. Nothing goes out until an editor presses Publish now. */
export const clearPodcastEpisode = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: stored } = await db
      .from("podcast_episodes")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!stored) throw new Error("This episode no longer exists.");
    const episode = stored as Row;
    if (episode["status"] === "draft")
      throw new Error("Make and save the episode's video before clearing it.");
    const { clearPodcastForSocial } = await import("./podcast-social.server");
    const { loadSettings } = await import("./pipeline.server");
    const { config } = await loadSettings();
    const ids = await clearPodcastForSocial(db, config, episode);
    // Signed as the editor, so the queue records who cleared it; the database ignores this for anyone it does not let sign off.
    if (ids.length)
      await db
        .from("newsroom_social_queue")
        .update({ approval_state: "approved" } as never)
        .in("id", ids);
    return { ok: true, pages: ids.length };
  });

/** Publish now: puts a cleared episode on Mwenendo TV and sends it to every social page it has not reached. */
export const publishPodcastEpisode = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data: stored } = await db
      .from("podcast_episodes")
      .select("id, status, video_url")
      .eq("id", data.id)
      .maybeSingle();
    if (!stored) throw new Error("This episode no longer exists.");
    const episode = stored as Row;
    if (!/^https:\/\//i.test(text(episode["video_url"])))
      throw new Error("Make and save the episode's video before publishing it.");
    const { podcastPosts, podcastPostsToSend } = await import("./podcast-social.server");
    const sendIds = podcastPostsToSend((await podcastPosts(db, [data.id])).get(data.id) ?? []);
    if (episode["status"] !== "published") {
      const now = new Date().toISOString();
      const { error } = await db
        .from("podcast_episodes")
        .update({ status: "published", published_at: now, updated_at: now } as never)
        .eq("id", data.id);
      if (error) throw new Error("The episode could not be published.");
    }
    if (!sendIds.length) return { status: "published" as const, pages: [] as PodcastDelivery[] };
    const { runCreditFree } = await import("./ai-intent.server");
    return runCreditFree("publishing a cleared podcast episode", async () => {
      const { processAutoPostQueue } = await import("./autopost.server");
      const { loadSettings } = await import("./pipeline.server");
      const { config } = await loadSettings();
      await processAutoPostQueue(config, {
        ids: sendIds,
        limit: sendIds.length,
        force: true,
        manualVideo: true,
      });
      const after = (await podcastPosts(db, [data.id])).get(data.id) ?? [];
      return { status: "published" as const, pages: podcastDeliveries(after as PodcastPostRow[]) };
    });
  });

/** Takes a published episode off Mwenendo TV. Posts already on the social pages stay where they are. */
export const unpublishPodcastEpisode = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().trim().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { error } = await db
      .from("podcast_episodes")
      .update({
        status: "ready",
        published_at: null,
        updated_at: new Date().toISOString(),
      } as never)
      .eq("id", data.id)
      .eq("status", "published");
    if (error) throw new Error("The episode could not be updated.");
    return { status: "ready" as const };
  });

const airTimeInput = (d: unknown) => {
  const data = z
    .object({ id: z.string().trim().min(1), air_at: z.string().datetime().nullable() })
    .parse(d);
  const issue = data.air_at ? airTimeIssue(data.air_at, Date.now()) : null;
  if (issue) throw new Error(issue);
  return data;
};

/** Sets or removes a cleared episode's planned air time, shown on the Mwenendo TV ticker. Nothing is posted when the time arrives. */
export const setPodcastAirTime = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator(airTimeInput)
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { podcastPosts } = await import("./podcast-social.server");
    const { stampAirTime } = await import("./air-time.server");
    await stampAirTime(db, (await podcastPosts(db, [data.id])).get(data.id) ?? [], data.air_at);
    return { airAt: data.air_at };
  });
