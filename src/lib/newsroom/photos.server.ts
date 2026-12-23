// ── Top Stories photo harvesting ───────────────────────────────────────────
// When a story is detected, we also try to recover the photograph the original
// outlets published with it, together with its caption and its ownership
// (photographer, agency or outlet).
//
// Editorial rule: a source photograph is only usable when its ownership can be
// reasonably established. If we cannot name an owner, or the page carries no
// usable attribution, the photo is rejected and the article falls back to an
// approved AI-generated illustration.

import { firestoreAdmin } from "@/lib/firebase/db.server";

import { newsMediaUrl } from "./media-url";
const BUCKET = "news-media";

const SIGNED_URL_TTL = 60 * 60 * 24 * 365;
const FETCH_TIMEOUT = 8000;
const MAX_BYTES = 8 * 1024 * 1024;

export type SourcePhoto = {
  /** Original (remote) image URL as published by the source. */
  source_url: string;
  /** Page the photo was published on. */
  page_url: string;
  publisher: string;
  domain: string;
  caption: string | null;
  /** Photographer / agency / rights owner as printed by the source. */
  owner: string | null;
  /** Full credit line for display, e.g. "Photo: Reuters/Jane Doe via BBC". */
  credit: string;
  /** Why the photo was accepted (audit trail kept with the lead). */
  rights_basis: "open_license" | "official_source" | "credited_outlet";
  width: number | null;
};

/** Hosts whose material carries an explicit reusable licence. */
const OPEN_LICENSE_HOSTS = [
  "upload.wikimedia.org",
  "commons.wikimedia.org",
  "wikimedia.org",
  "images.unsplash.com",
  "unsplash.com",
  "flickr.com",
  "nasa.gov",
];

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x27;/g, "'");
}

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function metaContent(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name|itemprop)\\s*=\\s*["']${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`,
      "i",
    );
    const tag = html.match(re)?.[0];
    if (!tag) continue;
    const content = tag.match(/content\s*=\s*["']([^"']+)["']/i)?.[1];
    if (content) return decodeEntities(content).trim();
  }
  return null;
}

/** Pull the first figcaption / caption block, plus any credit fragment in it. */
function captionAndCredit(html: string): { caption: string | null; owner: string | null } {
  const figcap = html.match(/<figcaption[^>]*>([\s\S]{0,900}?)<\/figcaption>/i)?.[1];
  const capBlock =
    figcap ??
    html.match(
      /<[^>]+class\s*=\s*["'][^"']*(?:caption|media-caption|image-caption)[^"']*["'][^>]*>([\s\S]{0,900}?)<\//i,
    )?.[1] ??
    null;

  let owner: string | null = null;
  const creditBlock = html.match(
    /<[^>]+class\s*=\s*["'][^"']*(?:credit|copyright|byline-image|photo-credit|source)[^"']*["'][^>]*>([\s\S]{0,300}?)<\//i,
  )?.[1];
  if (creditBlock) owner = stripTags(creditBlock).slice(0, 160) || null;

  let caption = capBlock ? stripTags(capBlock).slice(0, 400) : null;
  if (!owner && caption) {
    const inline = caption.match(
      /\b(?:Photo|Photograph|Image|Picture|Credit)\s*[:/]\s*([^.|]{2,90})/i,
    )?.[1];
    if (inline) owner = inline.trim();
  }
  if (caption && owner && caption.toLowerCase().endsWith(owner.toLowerCase())) {
    caption =
      caption
        .slice(0, caption.length - owner.length)
        .replace(/[\s:|/-]+$/, "")
        .trim() || null;
  }
  if (owner)
    owner =
      owner.replace(/^(?:Photo|Photograph|Image|Picture|Credit)\s*[:/]\s*/i, "").trim() || null;
  return { caption: caption || null, owner: owner || null };
}

async function fetchText(url: string): Promise<string | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MwenendoBot/1.0)" },
    });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("html")) return null;
    return (await res.text()).slice(0, 400_000);
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/**
 * Read one source article page and, when the rights are reasonably clear,
 * return its lead photograph with caption and credit.
 */
export async function extractSourcePhoto(source: {
  url: string;
  publisher: string;
  domain: string;
  tier: 1 | 2 | 3;
  primary_source?: boolean;
}): Promise<SourcePhoto | null> {
  const html = await fetchText(source.url);
  if (!html) return null;

  const image =
    metaContent(html, [
      "og:image:secure_url",
      "og:image",
      "twitter:image",
      "twitter:image:src",
      "image",
    ]) ?? null;
  if (!image || !/^https?:\/\//i.test(image)) return null;
  // Ignore logos, spacers and social share badges.
  if (/(logo|sprite|placeholder|default[-_]?share|favicon|1x1)/i.test(image)) return null;

  const { caption, owner: pageOwner } = captionAndCredit(html);
  const metaOwner = metaContent(html, [
    "copyrightHolder",
    "article:publisher_credit",
    "image:credit",
    "dc.rights",
  ]);
  const owner = pageOwner ?? metaOwner ?? null;

  const imgHost = hostOf(image);
  const openLicense = OPEN_LICENSE_HOSTS.some((h) => imgHost === h || imgHost.endsWith(`.${h}`));
  const official = source.tier === 1 || source.primary_source === true;

  // Rights gate. Anything we cannot attribute to a nameable owner is dropped.
  let basis: SourcePhoto["rights_basis"] | null = null;
  if (openLicense) basis = "open_license";
  else if (official) basis = "official_source";
  else if (source.tier <= 2 && owner) basis = "credited_outlet";
  if (!basis) return null;

  const credit = owner
    ? owner.toLowerCase().includes(source.publisher.toLowerCase())
      ? `Photo: ${owner}`
      : `Photo: ${owner} via ${source.publisher}`
    : `Photo: ${source.publisher}`;

  const width = Number(metaContent(html, ["og:image:width"]) ?? "") || null;

  return {
    source_url: image,
    page_url: source.url,
    publisher: source.publisher,
    domain: source.domain,
    caption: caption ? caption.slice(0, 300) : null,
    owner: owner ? owner.slice(0, 160) : null,
    credit: credit.slice(0, 200),
    rights_basis: basis,
    width,
  };
}

/**
 * Walk the cluster's most credible sources and return the first photograph
 * whose ownership can be reasonably established.
 */
export async function harvestClusterPhoto(
  sources: Array<{
    url: string;
    publisher: string;
    domain: string;
    tier: 1 | 2 | 3;
    primary_source?: boolean;
  }>,
  limit = 5,
): Promise<SourcePhoto | null> {
  const ordered = [...sources].filter((s) => s.tier <= 2).slice(0, limit);
  if (!ordered.length) return null;
  const results = await Promise.all(ordered.map((s) => extractSourcePhoto(s).catch(() => null)));
  const found = results.filter(Boolean) as SourcePhoto[];
  if (!found.length) return null;
  // Prefer an explicitly licensed or official image over an outlet credit.
  const rank = { open_license: 0, official_source: 1, credited_outlet: 2 } as const;
  found.sort((a, b) => rank[a.rights_basis] - rank[b.rights_basis]);
  return found[0]!;
}

/**
 * Download an approved source photograph into Mwenendo storage so the article does
 * not hotlink the original outlet, and return a stable signed URL.
 */
export async function storeSourcePhoto(args: {
  ownerId: string;
  storyId: string;
  photo: SourcePhoto;
}): Promise<{ url: string; path: string } | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT + 4000);
  try {
    const res = await fetch(args.photo.source_url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MwenendoBot/1.0)" },
    });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.startsWith("image/")) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!buf.byteLength || buf.byteLength > MAX_BYTES) return null;

    const ext = ct.includes("png")
      ? "png"
      : ct.includes("webp")
        ? "webp"
        : ct.includes("gif")
          ? "gif"
          : "jpg";
    const path = `${args.ownerId}/${args.storyId}/source-photo-${Date.now()}.${ext}`;
    const { error } = await firestoreAdmin.storage
      .from(BUCKET)
      .upload(path, new Blob([new Uint8Array(buf)], { type: ct }), {
        contentType: ct,
        upsert: false,
      });
    if (error) return null;
    return { url: newsMediaUrl(path), path };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
