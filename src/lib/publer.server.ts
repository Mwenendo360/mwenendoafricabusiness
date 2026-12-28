import { NEWS_SITE_ORIGIN } from "@/lib/social-url";

// Server-only Publer HTTP helpers. Never import from client code.
const PUBLER_BASE = "https://app.publer.com/api/v1";

export type PublerCallInit = {
  method?: "GET" | "POST" | "DELETE" | "PUT";
  body?: unknown;
  query?: Record<string, string | number | undefined>;
};

export function publerHeaders(): Record<string, string> {
  const apiKey = process.env.PUBLER_API_KEY;
  const workspaceId = process.env.PUBLER_WORKSPACE_ID;
  if (!apiKey) throw new Error("PUBLER_API_KEY is not configured");
  if (!workspaceId) throw new Error("PUBLER_WORKSPACE_ID is not configured");
  return {
    Authorization: `Bearer-API ${apiKey}`,
    "Publer-Workspace-Id": workspaceId,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

export async function publerFetch(path: string, init: PublerCallInit = {}): Promise<any> {
  const url = new URL(`${PUBLER_BASE}${path}`);
  if (init.query) {
    for (const [k, v] of Object.entries(init.query)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url.toString(), {
    method: init.method ?? "GET",
    headers: publerHeaders(),
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON body
  }
  if (!res.ok) {
    const message =
      (json && (json.message || json.error || json.error_message)) ||
      text ||
      `Publer ${res.status} ${res.statusText}`;
    throw new Error(`Publer API error (${res.status}): ${String(message).slice(0, 400)}`);
  }
  // Publer answers 200 with an `error` body for several validation failures.
  if (json && typeof json === "object" && json.error && !json.job_id) {
    throw new Error(`Publer API error: ${String(json.error).slice(0, 400)}`);
  }
  return json;
}

/**
 * Our own newsroom images are addressed through the token-free proxy path
 * `/api/public/news-image/<key>` on the canonical site origin. That origin is
 * not always reachable from the worker (preview deployments, DNS not yet live),
 * so fetching it can 404 and the whole upload silently failed. Resolve those
 * URLs straight out of private storage with a short-lived signed link instead.
 */
export async function resolveFetchableUrl(sourceUrl: string): Promise<string> {
  try {
    const { pathname } = new URL(sourceUrl);
    const marker = "/api/public/news-image/";
    if (!pathname.startsWith(marker)) return sourceUrl;
    const raw = pathname.slice(marker.length);
    const { decodeNewsMediaKey, NEWS_MEDIA_BUCKET } = await import("@/lib/newsroom/media-url");
    const path = decodeNewsMediaKey(decodeURIComponent(raw));
    if (!path) return sourceUrl;
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data } = await firestoreAdmin.storage
      .from(NEWS_MEDIA_BUCKET)
      .createSignedUrl(path, 600);
    return data?.signedUrl && /^https?:\/\//i.test(data.signedUrl) ? data.signedUrl : sourceUrl;
  } catch {
    return sourceUrl;
  }
}

/**
 * Publer will not accept a remote image URL inside a post — media must first be
 * uploaded to the workspace (multipart, field name `file`) and referenced by the
 * returned `id` / `path`. Throws with a readable reason so callers can log it.
 */
export async function publerUploadMedia(
  sourceUrl: string,
): Promise<{ id: string | null; path: string } | null> {
  let type = "image/jpeg";
  let bytes: ArrayBuffer;

  const parsed = (() => {
    try {
      return new URL(sourceUrl, NEWS_SITE_ORIGIN);
    } catch {
      return null;
    }
  })();

  const marker = "/api/public/news-image/";
  if (parsed?.pathname.startsWith(marker)) {
    const raw = parsed.pathname.slice(marker.length);
    const { decodeNewsMediaKey, NEWS_MEDIA_BUCKET } = await import("@/lib/newsroom/media-url");
    const path = decodeNewsMediaKey(decodeURIComponent(raw));
    if (path) {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      const { data: blob } = await firestoreAdmin.storage.from(NEWS_MEDIA_BUCKET).download(path);
      if (blob) {
        type = blob.type || "image/jpeg";
        bytes = await blob.arrayBuffer();
        const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
        const form = new FormData();
        form.append("file", new Blob([bytes], { type }), `mwenendo-card.${ext}`);
        const headers = publerHeaders();
        delete headers["Content-Type"]; // let fetch set the multipart boundary
        const res = await fetch(`${PUBLER_BASE}/media`, {
          method: "POST",
          headers,
          body: form,
        });
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok) {
          const msg =
            (data?.errors as string[] | undefined)?.join("; ") ??
            (data?.error as string | undefined) ??
            `Publer media upload HTTP ${res.status}`;
          throw new Error(msg);
        }
        const id = data?.id ? String(data.id) : null;
        const upPath =
          (data?.path as string | undefined) ?? (data?.url as string | undefined) ?? "";
        return upPath ? { id, path: upPath } : null;
      }
    }
  }

  const fetchUrl = await resolveFetchableUrl(sourceUrl);
  const resolvedUrl = fetchUrl.startsWith("/") ? `${NEWS_SITE_ORIGIN}${fetchUrl}` : fetchUrl;
  const src = await fetch(resolvedUrl);
  if (!src.ok) {
    throw new Error(
      `Could not read the image (HTTP ${src.status}) from ${resolvedUrl.split("?")[0]}`,
    );
  }
  const rawType = src.headers.get("content-type") ?? "image/jpeg";
  type = rawType.split(";")[0]!.trim() || "image/jpeg";
  bytes = await src.arrayBuffer();
  if (!type.startsWith("image/") || bytes.byteLength < 1024) {
    throw new Error(`The image is not usable (type ${type}, ${bytes.byteLength} bytes)`);
  }
  const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";

  const form = new FormData();
  form.append("file", new Blob([bytes], { type }), `cover.${ext}`);

  const headers = publerHeaders();
  delete headers["Content-Type"]; // let fetch set the multipart boundary

  const res = await fetch(`${PUBLER_BASE}/media`, { method: "POST", headers, body: form });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON body */
  }
  if (!res.ok || !json || json.error || !json.path) {
    const reason =
      (json && (json.error || json.message)) || text || `Publer ${res.status} ${res.statusText}`;
    throw new Error(`Publer media upload failed: ${String(reason).slice(0, 300)}`);
  }
  return { id: json.id ? String(json.id) : null, path: String(json.path) };
}

// Map our high-level network keys → Publer provider strings.
export const NETWORK_PROVIDERS: Record<string, string[]> = {
  facebook: ["facebook"],
  twitter: ["twitter", "x"],
  linkedin: ["linkedin"],
  instagram: ["instagram"],
};
