export const PUBLIC_SITE_ORIGIN = "https://mwenendoafrica.business";
// Mwenendo is an independent product on its own domain.
export const NEWS_SITE_ORIGIN = "https://mwenendoafrica.business";
export const DEFAULT_PUBLIC_URL = `${PUBLIC_SITE_ORIGIN}/`;

export function isNewsPath(path: string) {
  return /^\/news(\/|$)/.test(path);
}

export function originForPath(path: string) {
  return isNewsPath(path) ? NEWS_SITE_ORIGIN : PUBLIC_SITE_ORIGIN;
}

/** Absolute public URL. /news/* always resolves on the Mwenendo domain. */
export function absolutePublicUrl(path: string) {
  return new URL(path, originForPath(path.startsWith("/") ? path : `/${path}`)).href;
}

function cleanCandidate(raw: string) {
  let value = raw.trim().replace(/[\u200B-\u200D\uFEFF]/g, "");
  value = value.replace(/^[<({\[]+/, "").replace(/[>)}\].,;!?]+$/, "");

  const protocols = Array.from(value.matchAll(/https?:\/\//gi));
  if (protocols.length > 0) {
    const start = protocols[0].index ?? 0;
    const end = protocols[1]?.index;
    value = value.slice(start, end);
  }

  value = value.split(/\s+/)[0] ?? "";
  if (value.startsWith("/")) return absolutePublicUrl(value);
  if (value && !/^https?:\/\//i.test(value) && /^[a-z0-9.-]+\.[a-z]{2,}([/:?#]|$)/i.test(value)) {
    return `https://${value}`;
  }
  return value;
}

export function normalizeOutboundUrl(raw?: string | null, fallback: string | null = null) {
  if (!raw) return fallback;
  const candidate = cleanCandidate(raw);
  if (!candidate) return fallback;
  try {
    const url = new URL(candidate);
    if (!/^https?:$/.test(url.protocol)) return fallback;
    return url.href;
  } catch {
    return fallback;
  }
}

// Fix patterns like "mwenendoafrica.businesshttps://mwenendoafrica.business/..."
// that occasionally show up when an LLM concatenates a domain with another URL.
export function repairConcatenatedUrls(text: string): string {
  if (!text) return text;
  return (
    text
      // domain.tld + http(s):// → http(s)://
      .replace(/([a-z0-9-]+\.[a-z]{2,})(https?:\/\/)/gi, "$2")
      // duplicated full origin like "https://host/https://host/" → keep one
      .replace(/(https?:\/\/[^\s/]+)\1+/gi, "$1")
  );
}

export function stripUrlsForRichPreview(text: string, urls: Array<string | null | undefined> = []) {
  let output = text;
  for (const url of urls.filter(Boolean) as string[]) {
    const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    output = output
      .replace(new RegExp(`\\s*${escaped}\\s*$`), "")
      .replace(new RegExp(`(^|\\n)\\s*${escaped}\\s*(\\n|$)`, "g"), "$1$2");
  }

  return output
    .replace(
      /^\s*(learn more|watch|listen|read more|see more|view|open|source|link)\s*:?\s*https?:\/\/\S+\s*$/gim,
      "",
    )
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
/**
 * A short, clean display form of an article link for social leads:
 * "mwenendoafrica.business/the-slug" instead of a raw prefixed URL.
 * It is still the real, complete article address, so Facebook, X and
 * WhatsApp linkify it and the destination stays obvious. Never a homepage
 * or an opaque shortener.
 */
export function shortArticleLink(raw?: string | null): string | null {
  const href = normalizeOutboundUrl(raw);
  if (!href) return null;
  try {
    const u = new URL(href);
    const host = u.host.replace(/^www\./i, "");
    const path = u.pathname.replace(/\/+$/, "");
    if (!path || path === "") return href;
    return `${host}${path}${u.search}`;
  } catch {
    return href;
  }
}

/**
 * A link that is guaranteed to be clickable on every network.
 *
 * Facebook and WhatsApp only autolink text that carries an explicit scheme;
 * a bare "mwenendoafrica.business/slug" often ships as plain, unclickable text.
 * So we keep the link short (no "www.", no trailing slash, no tracking) but
 * always retain "https://" so the platform turns it into a real link.
 */
export function clickableArticleLink(raw?: string | null): string | null {
  const href = normalizeOutboundUrl(raw);
  if (!href) return null;
  try {
    const u = new URL(href);
    u.hash = "";
    u.host = u.host.replace(/^www\./i, "");
    u.pathname = u.pathname.replace(/\/+$/, "") || "/";
    return u.href.replace(/\/$/, u.pathname === "/" ? "/" : "");
  } catch {
    return href;
  }
}

const UTM_SOURCE: Record<string, string> = {
  facebook: "facebook",
  twitter: "x",
  x: "x",
  linkedin: "linkedin",
  whatsapp: "whatsapp",
  threads: "threads",
  instagram: "instagram",
};

/**
 * Tag a Mwenendo story link with utm_source=<platform>&utm_medium=social so
 * visits from social posts count as Social, not Direct. When the post type is
 * known it rides along as utm_campaign (picture, link, video, data, quote).
 * Links to other sites are left untouched; existing utm values are kept.
 */
export function tagSocialLink(raw: string, platform: string, postKind?: string | null): string {
  try {
    const u = new URL(raw);
    if (!/(^|\.)(?:mwenendoafrica\.business|mwenendo\.news)$/i.test(u.hostname)) return raw;
    const source = UTM_SOURCE[String(platform).toLowerCase()] ?? String(platform).toLowerCase();
    if (!u.searchParams.has("utm_source")) u.searchParams.set("utm_source", source);
    if (!u.searchParams.has("utm_medium")) u.searchParams.set("utm_medium", "social");
    const kind = String(postKind ?? "")
      .trim()
      .toLowerCase();
    if (/^[a-z0-9_-]{1,40}$/.test(kind) && !u.searchParams.has("utm_campaign")) {
      u.searchParams.set("utm_campaign", kind);
    }
    return u.href;
  } catch {
    return raw;
  }
}
