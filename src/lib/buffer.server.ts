// Server-only Buffer client (GraphQL API at api.buffer.com). Used as the
// automatic fallback when Publer refuses a social post. Never import from
// client code.
const BUFFER_API = "https://api.buffer.com";

export function bufferConfigured(): boolean {
  return Boolean(process.env.BUFFER_API_KEY);
}

export async function bufferQuery<T = any>(
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const key = process.env.BUFFER_API_KEY;
  if (!key) throw new Error("BUFFER_API_KEY is not configured");
  const res = await fetch(BUFFER_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) throw new Error(`Buffer API error (${res.status}): ${String(text).slice(0, 400)}`);
  if (json?.errors?.length) {
    throw new Error(
      `Buffer API error: ${json.errors
        .map((e: any) => e?.message ?? String(e))
        .join("; ")
        .slice(0, 400)}`,
    );
  }
  return json?.data as T;
}

export type BufferChannel = {
  id: string;
  service: string;
  name: string;
  displayName: string | null;
  isDisconnected: boolean;
  isLocked: boolean;
};

let channelCache: { at: number; list: BufferChannel[] } | null = null;

export async function bufferChannels(): Promise<BufferChannel[]> {
  if (channelCache && Date.now() - channelCache.at < 10 * 60_000) return channelCache.list;
  const acct = await bufferQuery<{ account: { organizations: Array<{ id: string }> } }>(
    `query { account { organizations { id } } }`,
  );
  const list: BufferChannel[] = [];
  for (const org of acct?.account?.organizations ?? []) {
    const data = await bufferQuery<{ channels: BufferChannel[] }>(
      `query Channels($input: ChannelsInput!) { channels(input: $input) { id service name displayName isDisconnected isLocked } }`,
      { input: { organizationId: org.id } },
    );
    list.push(...(data?.channels ?? []));
  }
  channelCache = { at: Date.now(), list };
  return list;
}

/** YouTube accepts a Short of up to three minutes. */
const YOUTUBE_SHORT_MAX_SECONDS = 180;

const SERVICE_FOR: Record<string, string[]> = {
  facebook: ["facebook"],
  x: ["twitter", "x"],
  twitter: ["twitter", "x"],
  linkedin: ["linkedin"],
  youtube: ["youtube"],
};

/** The connected, unlocked Buffer channel for a Mwenendo platform, if any. */
export async function bufferChannelFor(platform: string): Promise<BufferChannel | null> {
  const services = SERVICE_FOR[String(platform).toLowerCase()];
  if (!services) return null;
  const list = await bufferChannels();
  return (
    list.find(
      (c) => services.includes(String(c.service).toLowerCase()) && !c.isDisconnected && !c.isLocked,
    ) ?? null
  );
}

/**
 * Builds the createPost input so a Buffer post matches the Publer format:
 * same caption, same card image, and the article link as the first comment
 * (Facebook/LinkedIn) or a reply in a thread (X).
 */
export function buildBufferPostInput(args: {
  channelId: string;
  platform: string;
  text: string;
  imageUrl: string;
  firstComment: string | null;
  /** When set, the post goes out as a video instead of the picture. */
  videoUrl?: string | null;
  /** How long the video runs; YouTube takes up to three minutes as a Short and anything longer as a regular video. */
  videoSeconds?: number;
  /** A wide (16:9) video is never a Short, whatever its length. */
  videoWide?: boolean;
  title?: string;
}): Record<string, unknown> {
  const p = args.platform.toLowerCase();
  const assets = args.videoUrl
    ? [{ video: { url: args.videoUrl } }]
    : [{ image: { url: args.imageUrl } }];
  let metadata: Record<string, unknown> | undefined;
  if (p === "facebook") {
    metadata = {
      facebook: { type: "post", ...(args.firstComment ? { firstComment: args.firstComment } : {}) },
    };
  } else if (p === "linkedin") {
    metadata = args.firstComment ? { linkedin: { firstComment: args.firstComment } } : undefined;
  } else if ((p === "x" || p === "twitter") && args.firstComment) {
    metadata = { twitter: { thread: [{ text: args.text, assets }, { text: args.firstComment }] } };
  } else if (p === "youtube") {
    if (!args.videoUrl) throw new Error("YouTube publishing requires a saved video.");
    metadata = {
      youtube: {
        title: (args.title || args.text.split("\n")[0] || "Mwenendo News").slice(0, 100),
        type:
          args.videoWide || (args.videoSeconds ?? 0) > YOUTUBE_SHORT_MAX_SECONDS
            ? "regularVideo"
            : "short",
        privacy: "public",
        madeForKids: false,
        categoryId: "25",
      },
    };
  }
  return {
    channelId: args.channelId,
    text: args.text,
    assets,
    schedulingType: "automatic",
    mode: "shareNow",
    needsApproval: false,
    ...(metadata ? { metadata } : {}),
  };
}

export async function bufferPublishNow(
  input: Record<string, unknown>,
): Promise<{ id: string; status: string | null; link: string | null }> {
  const data = await bufferQuery<{ createPost: any }>(
    `mutation Create($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess { post { id status externalLink } }
        ... on MutationError { message }
      }
    }`,
    { input },
  );
  const r = data?.createPost;
  if (!r?.post?.id) throw new Error(`Buffer refused the post: ${r?.message ?? "no post returned"}`);
  return {
    id: String(r.post.id),
    status: r.post.status ?? null,
    link: r.post.externalLink ?? null,
  };
}

/** True when Buffer refused a post only because first comments need a paid plan. */
export function isFirstCommentPlanError(message: string): boolean {
  return /first comment/i.test(message) && /(paid plan|upgrade|plan)/i.test(message);
}

/** Swap any "link in comments" prompt for the article link inside the caption. */
export function inlineLinkBody(text: string, link: string): string {
  const cleaned = text
    .split("\n")
    .filter((l) => !/(in (the )?comments?|link (is )?(below|in comment)|comment below)/i.test(l))
    .join("\n")
    .replace(/[^\S\n]*(full story|read more|link)[^.\n]*in (the )?comments?\.?/gi, "")
    .trimEnd();
  if (cleaned.includes(link)) return cleaned;
  return `${cleaned}\n\nFull story: ${link}`;
}
