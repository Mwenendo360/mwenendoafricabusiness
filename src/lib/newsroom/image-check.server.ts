// Verifies a picture URL. Our own news-image proxy URLs are checked directly in
// storage (no public round-trip); other URLs are fetched, and the real failure
// reason is returned so agents can act on it.

import { NEWS_MEDIA_BUCKET, decodeNewsMediaKey } from "./media-url";

const PROXY_PREFIX = "/api/public/news-image/";

/** Storage path when the URL is one of our proxy URLs, else null. */
export function ownMediaPath(url: string): string | null {
  try {
    const u = new URL(url);
    if (!u.pathname.startsWith(PROXY_PREFIX)) return null;
    return decodeNewsMediaKey(decodeURIComponent(u.pathname.slice(PROXY_PREFIX.length)));
  } catch {
    return null;
  }
}

export async function checkImage(
  url: string,
): Promise<{ ok: boolean; reason: string; own: boolean }> {
  const path = ownMediaPath(url);
  if (path) {
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const slash = path.lastIndexOf("/");
    const dir = path.slice(0, slash);
    const name = path.slice(slash + 1);
    for (let i = 0; i < 3; i++) {
      const { data, error } = await firestoreAdmin.storage
        .from(NEWS_MEDIA_BUCKET)
        .list(dir, { search: name, limit: 5 });
      if (!error && data?.some((f) => f.name === name)) return { ok: true, reason: "", own: true };
      if (i < 2) await new Promise((r) => setTimeout(r, 500));
    }
    return { ok: false, reason: "file not found in Mwenendo storage", own: true };
  }
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}`, own: false };
    if (!type.startsWith("image/"))
      return { ok: false, reason: `content-type ${type || "missing"}, not an image`, own: false };
    return { ok: true, reason: "", own: false };
  } catch (e) {
    return { ok: false, reason: `fetch failed: ${(e as Error).message}`, own: false };
  }
}
