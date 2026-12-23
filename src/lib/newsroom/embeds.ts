// Mwenendo — inline article media: social embeds and inserted images.
// Client-safe. Embeds are stored inside the article body as a compact marker
// so they survive every step of the pipeline (writing, editing, fact-checking,
// distribution) without needing a separate table.

export const EMBED_PLATFORMS = [
  { value: "x", label: "X (Twitter)" },
  { value: "facebook", label: "Facebook" },
  { value: "instagram", label: "Instagram" },
  { value: "tiktok", label: "TikTok" },
  { value: "youtube", label: "YouTube" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "threads", label: "Threads" },
  { value: "other", label: "Other source" },
] as const;

export type EmbedPlatform = (typeof EMBED_PLATFORMS)[number]["value"];

export type SocialEmbed = {
  platform: EmbedPlatform;
  url: string;
  author: string;
  text: string;
};

/** Field separator inside the marker. Values are sanitised of it on write. */
const SEP = "|";
export const EMBED_MARKER = /\[\[embed:([^\]\n]*)\]\]/g;

function clean(v: string): string {
  return v
    .replace(/[|\]\[\n\r]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function embedMarker(e: SocialEmbed): string {
  return `[[embed:${[clean(e.platform), clean(e.url), clean(e.author), clean(e.text).slice(0, 400)].join(SEP)}]]`;
}

export function parseEmbed(raw: string): SocialEmbed | null {
  const [platform = "", url = "", author = "", text = ""] = raw.split(SEP);
  if (!/^https?:\/\//i.test(url.trim())) return null;
  const p = EMBED_PLATFORMS.some((x) => x.value === platform.trim())
    ? (platform.trim() as EmbedPlatform)
    : "other";
  return { platform: p, url: url.trim(), author: author.trim(), text: text.trim() };
}

/** Guess the platform from a pasted post URL so editors rarely pick manually. */
export function platformFromUrl(url: string): EmbedPlatform {
  const u = url.toLowerCase();
  if (/(^|\/\/|\.)x\.com|twitter\.com/.test(u)) return "x";
  if (u.includes("facebook.com") || u.includes("fb.watch")) return "facebook";
  if (u.includes("instagram.com")) return "instagram";
  if (u.includes("tiktok.com")) return "tiktok";
  if (u.includes("youtube.com") || u.includes("youtu.be")) return "youtube";
  if (u.includes("linkedin.com")) return "linkedin";
  if (u.includes("threads.net") || u.includes("threads.com")) return "threads";
  return "other";
}

/** Split markdown into text runs and embed slots, in document order. */
export function splitByEmbeds(
  body: string,
): Array<{ type: "md"; value: string } | { type: "embed"; embed: SocialEmbed }> {
  const out: Array<{ type: "md"; value: string } | { type: "embed"; embed: SocialEmbed }> = [];
  const re = new RegExp(EMBED_MARKER.source, "g");
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const text = body.slice(last, m.index);
    if (text.trim()) out.push({ type: "md", value: text });
    const embed = parseEmbed(m[1] ?? "");
    if (embed) out.push({ type: "embed", embed });
    last = m.index + m[0].length;
  }
  const tail = body.slice(last);
  if (tail.trim() || out.length === 0) out.push({ type: "md", value: tail });
  return out;
}

// ── Media preservation across AI edits ─────────────────────────────────────
// Rewrites, expansions, proof-reads and fact-check corrections all send the
// body to a model. Markers and inserted images are pulled out first, replaced
// with an opaque placeholder the model is told to leave alone, then put back
// verbatim. This also keeps them out of the token bill.

const PROTECT_PATTERNS: RegExp[] = [
  new RegExp(EMBED_MARKER.source, "g"),
  /\[\[infographic:[a-zA-Z0-9_-]{1,40}\]\]/g,
  /!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)/g, // inline markdown images
];

export type MediaTokens = string[];

export function protectMedia(body: string): { text: string; tokens: MediaTokens } {
  const tokens: MediaTokens = [];
  let text = body;
  for (const pattern of PROTECT_PATTERNS) {
    text = text.replace(new RegExp(pattern.source, "g"), (hit) => {
      tokens.push(hit);
      return `«MWENENDOMEDIA${tokens.length - 1}»`;
    });
  }
  return { text, tokens };
}

export function restoreMedia(text: string, tokens: MediaTokens): string {
  if (!tokens.length) return text;
  let out = text.replace(/«MWENENDOMEDIA(\d+)»/g, (_all, i) => tokens[Number(i)] ?? "");
  // A model that dropped a placeholder must not silently lose the media:
  // anything unused is appended at the end so an editor can reposition it.
  const missing = tokens.filter((t) => !out.includes(t));
  if (missing.length) out = `${out.trimEnd()}\n\n${missing.join("\n\n")}\n`;
  return out;
}

export const MEDIA_PLACEHOLDER_RULE =
  "Placeholders shaped like «MWENENDOMEDIA0» are reader-facing media (images, social embeds, charts). Keep every one of them exactly as written, in a sensible position. Never edit, translate, describe or delete them.";

/** Strip media entirely — used for plain-text renderings such as narration. */
export function stripMedia(body: string): string {
  let out = body;
  for (const pattern of PROTECT_PATTERNS) out = out.replace(new RegExp(pattern.source, "g"), " ");
  return out;
}
