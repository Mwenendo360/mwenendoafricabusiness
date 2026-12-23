// Turns Mwenendo picture URLs into MCP content blocks so connected agents can
// actually see a picture inside the tool result, instead of receiving a URL
// their own network policy or robots rules may refuse to fetch.

const RASTER = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_BYTES = 3_000_000; // keep tool responses small
const MAX_SVG_CHARS = 6_000;

export type McpBlock =
  { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function loadBytes(url: string): Promise<{ type: string; buf: ArrayBuffer } | null> {
  try {
    const { decodeNewsMediaKey, NEWS_MEDIA_BUCKET } = await import("@/lib/newsroom/media-url");
    const m = url.match(/\/api\/public\/news-image\/([^/?#]+)/);
    const path = m ? decodeNewsMediaKey(m[1]!) : null;
    if (path) {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      const { data } = await firestoreAdmin.storage.from(NEWS_MEDIA_BUCKET).download(path);
      if (data)
        return {
          type: data.type || (path.endsWith(".svg") ? "image/svg+xml" : ""),
          buf: await data.arrayBuffer(),
        };
    }
    if (!/^https:\/\//.test(url)) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    return {
      type: (res.headers.get("content-type") ?? "").split(";")[0]!.trim(),
      buf: await res.arrayBuffer(),
    };
  } catch {
    return null;
  }
}

/** Content blocks letting the agent see one picture. Never throws. */
export async function imageBlocks(
  url: string | null | undefined,
  label: string,
): Promise<McpBlock[]> {
  if (!url) return [{ type: "text", text: `${label}: no picture attached.` }];
  const loaded = await loadBytes(url);
  if (!loaded) return [{ type: "text", text: `${label}: picture could not be loaded (${url}).` }];
  if (loaded.type === "image/svg+xml" || url.toLowerCase().includes(".svg")) {
    const svg = new TextDecoder().decode(loaded.buf).slice(0, MAX_SVG_CHARS);
    return [{ type: "text", text: `${label} (SVG source, read as text):\n${svg}` }];
  }
  if (!RASTER.has(loaded.type) || loaded.buf.byteLength > MAX_BYTES) {
    return [
      {
        type: "text",
        text: `${label}: picture is ${loaded.type || "unknown type"}, ${Math.round(loaded.buf.byteLength / 1024)} KB, too large or unsupported to embed (${url}).`,
      },
    ];
  }
  return [
    { type: "text", text: `${label}:` },
    { type: "image", data: toBase64(loaded.buf), mimeType: loaded.type },
  ];
}

/** Embeds several pictures with a total cap. */
export async function imageBlocksFor(
  items: Array<{ url: string | null | undefined; label: string }>,
  cap = 6,
): Promise<McpBlock[]> {
  const chosen = items.slice(0, cap);
  const all = await Promise.all(chosen.map((i) => imageBlocks(i.url, i.label)));
  const out = all.flat();
  if (items.length > cap)
    out.push({
      type: "text",
      text: `${items.length - cap} further pictures not embedded; request a smaller limit to see them.`,
    });
  return out;
}
