/**
 * What counts as a publishable Mwenendo photograph when the connected agent
 * files a story. The agent may attach a suitable existing photograph. The picture
 * must be a permanent, hotlinkable, text-free editorial image.
 */

/**
 * Hosts whose picture links rot: they expire, block hotlinking or sit behind
 * a login, leaving a published story with a blank space.
 */
const FRAGILE_IMAGE_HOSTS = [
  "licdn.com",
  "fbcdn.net",
  "cdninstagram.com",
  "pbs.twimg.com",
  "twimg.com",
  "lookaside.facebook.com",
  "googleusercontent.com",
  "gstatic.com",
  "encrypted-tbn0",
  "bing.net",
  "wp.com/wp-content/uploads/sites",
  "blob.core.windows.net",
  "oaidalleapiprodscus.blob.core.windows.net",
  "files.oaiusercontent.com",
  "video.twimg.com",
];

/** True when the link is from a host that will not serve the picture for long. */
export function isFragileImageHost(url: string | null | undefined): boolean {
  if (!url) return false;
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return true;
  }
  const full = url.toLowerCase();
  return FRAGILE_IMAGE_HOSTS.some((h) => host.endsWith(h) || host.includes(h) || full.includes(h));
}

/** The picture brief handed to the agent's own image engine. */
export const AGENT_IMAGE_BRIEF = [
  "Mwenendo picture standard, for ChatGPT or Grok image generation:",
  "- 1600x900 landscape, high resolution, sharp focus, publication quality.",
  "- Never blurry, soft, motion-smeared, noisy, pixelated or over-compressed; reject any such picture, including gallery or uploaded photos.",
  "- Prefer people in action (working, trading, building, serving customers) with authentic, context-appropriate emotion over static objects, empty rooms or still-lifes.",
  "- Documentary editorial photography of African business life: trading floors, ports, factories, farms, banking halls, city skylines, boardrooms, market traders, mobile money counters.",
  "- Natural light, realistic skin tones, authentic African settings and people, real clothing and real equipment.",
  "- No text, no captions, no logos, no watermarks, no charts and no numbers anywhere in the picture.",
  "- No cartoon, no 3D render, no glossy AI look, no surreal composition, no stock-photo handshakes.",
  "- Never depict a named real person unless the picture is a genuine photograph of them.",
  "- Host the finished picture at a permanent public URL that serves the image directly.",
].join("\n");

export const PAID_IMAGE_EDITOR_ONLY =
  "Paid picture generation is editor-only. Ask an editor to use Generate image on the desk. Agents may attach suitable existing pictures or upload supplied pictures, but must not request paid generation or a paid fallback.";

/** The exact instruction the agent receives when a filing has no usable picture. */
export const AGENT_IMAGE_INSTRUCTION = [
  "Every Mwenendo article must carry a real editorial photograph. Get one in this order:",
  "1. Call `search_image_library` with the company, person, sector or country and reuse a photograph marked reusable. This costs nothing and is always the first choice.",
  "2. If nothing suitable exists, leave the picture for an editor. Do not request paid picture generation from any engine or fallback.",
  PAID_IMAGE_EDITOR_ONLY,
  "Never copy a picture link from the source article, a social network or a search result: those links expire and leave the story blank. Never file the Mwenendo placeholder card as the picture.",
  "",
  AGENT_IMAGE_BRIEF,
].join("\n");
