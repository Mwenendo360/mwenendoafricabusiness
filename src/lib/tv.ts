// Mwenendo TV desk: browser-safe helpers for the embedded player.
// The desk origin can be overridden with VITE_TV_DESK_URL.

export const TV_DESK_ORIGIN = (
  (import.meta.env.VITE_TV_DESK_URL as string | undefined) || "https://tv.mwenendoafrica.business"
).replace(/\/+$/, "");

export type TvShape = "reel" | "tall" | "wide";

export const TV_ASPECT: Record<TvShape, string> = {
  reel: "1 / 1.18",
  tall: "9 / 16",
  wide: "16 / 9",
};

export type TvItem = {
  id: string;
  title: string;
  embedPath: string;
  shape: TvShape;
  thumbnail?: string | null;
  /** Direct public .mp4 of the finished cut, when the desk has one. */
  videoUrl?: string | null;
  /** Separate narration track, played in sync with the video. */
  voiceUrl?: string | null;
  kicker?: string | null;
  subtitle?: string | null;
  format?: string | null;
  dateLabel?: string | null;
  publishedAt?: string | null;
  /** Length in seconds, when known. */
  seconds?: number | null;
  /** The article this video tells, when it is live. */
  storySlug?: string | null;
  /** The shelf this sits on when it is not a story video or an upload. */
  section?: "podcast" | "chart";
  /** True when an admin pinned this video to the featured place. */
  pinned?: boolean;
};

export type TvEmbed = { path: string; shape: TvShape; title: string };

/** Only desk-relative paths (or full desk URLs) are ever embedded. */
export function normaliseEmbedPath(raw: string): string | null {
  const v = (raw || "").trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) {
    try {
      const u = new URL(v);
      if (u.origin !== TV_DESK_ORIGIN) return null;
      return `${u.pathname}${u.search}`;
    } catch {
      return null;
    }
  }
  return v.startsWith("/") ? v : `/${v}`;
}

export function embedSrc(path: string): string {
  return /^https?:\/\//i.test(path) ? path : `${TV_DESK_ORIGIN}${path}`;
}

export function shapeFrom(raw: unknown): TvShape {
  const v = String(raw ?? "").toLowerCase();
  if (v.includes("9 / 16") || v.includes("9/16") || v.includes("tall") || v.includes("vertical"))
    return "tall";
  if (v.includes("16 / 9") || v.includes("16/9") || v.includes("wide") || v.includes("landscape"))
    return "wide";
  return "reel";
}

// Article marker: [[tv:/embed/abc|reel|Headline]]
const TV_MARKER = /\[\[tv:([^\]\n]*)\]\]/g;
// Pasted desk iframe snippet.
const TV_IFRAME = /<iframe\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/iframe>/gi;

function iframeToMarker(html: string, src: string): string {
  const path = normaliseEmbedPath(src);
  if (!path) return "";
  const title = /\btitle="([^"]*)"/i.exec(html)?.[1] ?? "Mwenendo TV";
  const ratio = /aspect-ratio:\s*([0-9.\s/]+)/i.exec(html)?.[1] ?? "";
  return `\n\n[[tv:${path}|${shapeFrom(ratio)}|${title.replace(/[|\]]/g, " ")}]]\n\n`;
}

export function splitByTv(
  body: string,
): Array<{ type: "md"; value: string } | { type: "tv"; embed: TvEmbed }> {
  const src = body.replace(TV_IFRAME, (m, s: string) => iframeToMarker(m, s));
  const out: Array<{ type: "md"; value: string } | { type: "tv"; embed: TvEmbed }> = [];
  const re = new RegExp(TV_MARKER.source, "g");
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const text = src.slice(last, m.index);
    if (text.trim()) out.push({ type: "md", value: text });
    const [p = "", shape = "", title = ""] = (m[1] ?? "").split("|");
    const path = normaliseEmbedPath(p);
    if (path)
      out.push({
        type: "tv",
        embed: { path, shape: shapeFrom(shape), title: title.trim() || "Mwenendo TV" },
      });
    last = m.index + m[0].length;
  }
  const tail = src.slice(last);
  if (tail.trim() || out.length === 0) out.push({ type: "md", value: tail });
  return out;
}

/** Ids the TV page gives its videos: a story video or an editor upload. */
export const TV_VIDEO_ID = /^(story|upload|podcast|chart)-[\w-]{1,80}$/;
