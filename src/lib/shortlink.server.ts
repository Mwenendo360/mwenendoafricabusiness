/**
 * Mwenendo short-URL service (go.mwenendoafrica.business).
 *
 * Fully deterministic and AI-independent: codes are random base62 strings,
 * stored against their exact destination article URL. One article keeps one
 * permanent code, so reposts reuse the same short link forever.
 */

import { clickPlatform } from "@/lib/link-labels";

export { platformFromReferrer } from "@/lib/link-labels";

export const SHORT_LINK_HOST = "go.mwenendoafrica.business";
export const SHORT_LINK_ORIGIN = `https://${SHORT_LINK_HOST}`;

const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 5;

/** Collision-resistant, opaque code. Never derived from a database id. */
function makeCode(length = CODE_LENGTH): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

export function shortUrlForCode(code: string): string {
  return `${SHORT_LINK_ORIGIN}/${code}`;
}

function isNewsArticleUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    // Must be a real article path, never a homepage or a section index.
    return (
      /^\/(news\/)?[a-z0-9][a-z0-9-]*\/?$/i.test(u.pathname) &&
      !/^\/(news|about|terms|privacy|editorial-policy|category|newsroom|admin|auth)\/?$/i.test(
        u.pathname,
      )
    );
  } catch {
    return false;
  }
}

type CreateArgs = {
  destinationUrl: string;
  articleId?: string | null;
  slug?: string | null;
  platform?: string | null;
};

/**
 * Returns the permanent short URL for an article, creating it on first use.
 * Returns null when the destination is not a valid article URL — callers then
 * fall back to the long URL rather than risking a wrong redirect.
 */
export async function getOrCreateShortLink(
  args: CreateArgs,
): Promise<{ code: string; shortUrl: string } | null> {
  const destination = (args.destinationUrl ?? "").trim();
  if (!isNewsArticleUrl(destination)) return null;

  const { firestoreAdmin } = await import("@/lib/firebase/db.server");

  const { data: existing } = await firestoreAdmin
    .from("short_links")
    .select("code, status")
    .eq("destination_url", destination)
    .eq("status", "active")
    .maybeSingle();
  if (existing?.code) return { code: existing.code, shortUrl: shortUrlForCode(existing.code) };

  for (let attempt = 0; attempt < 6; attempt++) {
    const code = makeCode();
    const { data, error } = await firestoreAdmin
      .from("short_links")
      .insert({
        id: code,
        code,
        destination_url: destination,
        article_id: args.articleId ?? null,
        slug: args.slug ?? null,
        platform: args.platform ?? null,
        status: "active",
      } as never)
      .select("code")
      .maybeSingle();
    if (data?.code) return { code: data.code, shortUrl: shortUrlForCode(data.code) };
    if (error && (error as { code?: string }).code === "23505") {
      const { data: raced } = await firestoreAdmin
        .from("short_links")
        .select("code")
        .eq("destination_url", destination)
        .maybeSingle();
      if (raced?.code) return { code: raced.code, shortUrl: shortUrlForCode(raced.code) };
      continue;
    }
    if (error) return null;
  }
  return null;
}

/** Resolve a code to its destination. Never falls back to the homepage. */
export async function resolveShortCode(
  code: string,
): Promise<{ id: string; destinationUrl: string } | null> {
  const clean = (code ?? "").trim();
  if (!/^[A-Za-z0-9]{3,16}$/.test(clean)) return null;
  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  const { data } = await firestoreAdmin
    .from("short_links")
    .select("id, destination_url, status")
    .eq("code", clean)
    .maybeSingle();
  if (!data || data.status !== "active") return null;
  if (!isNewsArticleUrl(data.destination_url)) return null;
  return { id: data.id, destinationUrl: data.destination_url };
}

/** Best-effort click analytics. Never blocks or breaks the redirect. */
export async function recordShortLinkClick(args: {
  id: string;
  code: string;
  destinationUrl: string;
  referrer?: string | null;
  userAgent?: string | null;
  /** Platform label on the clicked link (utm_source). */
  source?: string | null;
  /** Post type label on the clicked link (utm_campaign). */
  postKind?: string | null;
}): Promise<void> {
  try {
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    await firestoreAdmin.from("short_link_clicks").insert({
      short_link_id: args.id,
      code: args.code,
      destination_url: args.destinationUrl,
      referrer: args.referrer ?? null,
      platform: clickPlatform(args.source ?? null, args.referrer),
      post_kind: args.postKind ?? null,
      user_agent: (args.userAgent ?? "").slice(0, 400) || null,
    } as never);
    await firestoreAdmin.rpc("increment_short_link_click" as never, { _id: args.id } as never);
  } catch {
    // analytics is never allowed to break a redirect
  }
}

/**
 * Verify a short URL really resolves to the intended article before it goes
 * out to Publer. Purely a database lookup, so it works with no network and no
 * AI services available.
 */
export async function verifyShortLink(code: string, expectedDestination: string): Promise<boolean> {
  const resolved = await resolveShortCode(code);
  return !!resolved && resolved.destinationUrl === expectedDestination;
}

/**
 * The link that goes out on social: the short URL when it is created and
 * verified, otherwise the original article URL. Distribution never fails
 * because of the shortener.
 */
export async function distributionUrlFor(args: CreateArgs): Promise<string> {
  try {
    const link = await getOrCreateShortLink(args);
    if (!link) return args.destinationUrl;
    const ok = await verifyShortLink(link.code, args.destinationUrl.trim());
    return ok ? link.shortUrl : args.destinationUrl;
  } catch {
    return args.destinationUrl;
  }
}
