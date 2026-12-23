import { createFileRoute } from "@tanstack/react-router";
import { decodeNewsMediaKey } from "@/lib/newsroom/media-url";
import { NEWS_SITE_ORIGIN } from "@/lib/social-url";
import firebaseConfig from "../../../../../firebase-applet-config.json";

const STORAGE_BUCKET = firebaseConfig.storageBucket;

function contentTypeForPath(path: string, fallback: string | null): string {
  const clean = path.split(/[?#]/)[0]?.toLowerCase() ?? "";
  if (clean.endsWith(".svg")) return "image/svg+xml; charset=utf-8";
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "image/jpeg";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".gif")) return "image/gif";
  if (clean.endsWith(".mp4")) return "video/mp4";
  if (clean.endsWith(".webm")) return "video/webm";
  if (clean.endsWith(".wav")) return "audio/wav";
  if (clean.endsWith(".mp3")) return "audio/mpeg";
  return fallback || "application/octet-stream";
}

export const Route = createFileRoute("/api/public/news-image/$")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const splat = params._splat ?? "";
        const reqUrl = new URL(request.url);
        const download = reqUrl.searchParams.get("download");

        const storagePath = decodeNewsMediaKey(splat);

        if (storagePath) {
          const cleanPath = storagePath.replace(/^\/+/, "");
          const buildHeaders = (rawType: string | null) => {
            const headers = new Headers();
            headers.set("Content-Type", contentTypeForPath(cleanPath, rawType));
            headers.set("Cache-Control", "public, max-age=3600");
            if (download) {
              const safeName = download.replace(/[^A-Za-z0-9._-]/g, "-");
              headers.set("Content-Disposition", `attachment; filename="${safeName}"`);
            }
            return headers;
          };

          let manifestToken: string | null = null;
          try {
            const { readMediaManifestAndBytes } = await import("@/lib/firebase/db.server");
            const manifest = await readMediaManifestAndBytes(cleanPath, null);
            if (manifest?.storageBackend === "firestore_chunks" && manifest.bytes) {
              return new Response(new Uint8Array(manifest.bytes), {
                status: 200,
                headers: buildHeaders(manifest.contentType),
              });
            }
            manifestToken = manifest?.downloadToken ?? null;
          } catch {
            // Continue to Firebase Storage / legacy CDN fallback
          }

          if (STORAGE_BUCKET) {
            try {
              const fbUrl = new URL(
                `https://firebasestorage.googleapis.com/v0/b/${STORAGE_BUCKET}/o/${encodeURIComponent(cleanPath)}`,
              );
              fbUrl.searchParams.set("alt", "media");
              if (manifestToken) fbUrl.searchParams.set("token", manifestToken);
              const fbRes = await fetch(fbUrl.toString(), {
                redirect: "follow",
                signal: AbortSignal.timeout(10_000),
              });
              if (fbRes.ok) {
                return new Response(await fbRes.arrayBuffer(), {
                  status: 200,
                  headers: buildHeaders(fbRes.headers.get("content-type")),
                });
              }
            } catch {
              // Fall through to canonical origin if asset lives on legacy CDN
            }
          }
        }

        try {
          const upstream = new URL(`/api/public/news-image/${splat}`, NEWS_SITE_ORIGIN);
          if (download) upstream.searchParams.set("download", download);
          const res = await fetch(upstream.toString(), {
            redirect: "follow",
            signal: AbortSignal.timeout(12_000),
          });
          if (!res.ok) {
            return new Response("Image not found", { status: res.status });
          }
          const headers = new Headers();
          headers.set(
            "Content-Type",
            contentTypeForPath(storagePath ?? splat, res.headers.get("content-type")),
          );
          headers.set("Cache-Control", "public, max-age=3600");
          if (download) {
            const safeName = download.replace(/[^A-Za-z0-9._-]/g, "-");
            headers.set("Content-Disposition", `attachment; filename="${safeName}"`);
          }
          const body = await res.arrayBuffer();
          return new Response(body, { status: 200, headers });
        } catch {
          return new Response("Image unavailable", { status: 502 });
        }
      },
    },
  },
});
