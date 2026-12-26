// Run with: bun scripts/capture-public-news-snapshot.ts
// Uses only the read-only public API. No credentials or private exports.
import { writeFile, rename } from "node:fs/promises";
import { resolve } from "node:path";
import type { SnapshotPost } from "../src/lib/public-news/snapshot";

const origin = "https://mwenendoafrica.business";
async function read(path: string) {
  const response = await fetch(`${origin}/api/public/v1/news/${path}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw new Error(
      `Public snapshot capture failed (HTTP ${response.status}). Existing snapshot was not changed.`,
    );
  const payload = await response.json();
  if (payload.success !== true)
    throw new Error("Public news is unavailable. Existing snapshot was not changed.");
  return payload.data;
}

// The snapshot ships inside the app and is held in server memory, so it keeps
// only the newest stories: enough to fill the front page during an outage.
const MAX_POSTS = Math.max(1, Number(process.argv[2] ?? 60) || 60);
const posts: SnapshotPost[] = [];
for (let page = 1; page <= 10 && posts.length < MAX_POSTS; page++) {
  const batch = await read(`latest?limit=50&page=${page}`);
  for (const summary of batch.articles) {
    if (posts.length >= MAX_POSTS) break;
    const detail = await read(`articles/${encodeURIComponent(summary.id)}`);
    const a = detail.article;
    if (
      typeof a.content_markdown !== "string" ||
      !a.id ||
      !a.slug ||
      !a.headline ||
      !a.published_at ||
      Date.parse(a.published_at) > Date.now() ||
      !Number.isFinite(Date.parse(a.published_at))
    ) {
      throw new Error("Invalid public article. Existing snapshot was not changed.");
    }
    // Explicit public fields only: never spread an upstream row into the archive.
    posts.push({
      id: a.id,
      title: a.headline,
      slug: a.slug,
      excerpt: a.summary ?? null,
      body: a.content_markdown,
      infographics: null,
      cover_image_url: a.image_url ?? null,
      cover_alt: a.image_alt ?? null,
      image_caption: a.image_caption ?? null,
      image_credit: a.image_credit ?? null,
      image_subject: null,
      image_type: null,
      category: a.category,
      tags: a.tags ?? [],
      author_name: a.author ?? "Mwenendo",
      published_at: a.published_at,
      visibility: "public",
      surfaces: ["news"],
      content_type: "article",
      placements: [],
      priority: 0,
      extra_categories: [],
      section: a.section ?? null,
      subsection: a.subsection ?? null,
      sectors: a.sectors ?? [],
      geographies: a.geographies ?? [],
      geo_scope: null,
      franchise: a.kicker ?? null,
      so_what: null,
      attribution_class: null,
      attribution_credits: a.sources ?? [],
      original_label: null,
      video_storage_path: null,
      video_thumbnail_path: null,
      video_duration_seconds: null,
      video_width: null,
      video_height: null,
      audio_storage_path: null,
      audio_duration_seconds: null,
      video_url: null,
      video_poster_url: null,
      audio_url: null,
    });
  }
  if (!batch.pagination?.has_more) break;
}
if (!posts.length)
  throw new Error("No public articles returned. Existing snapshot was not changed.");
const destination = resolve(import.meta.dir, "../src/lib/public-news/snapshot.json");
const staging = `${destination}.tmp`;
await writeFile(
  staging,
  JSON.stringify({ version: 1, capturedAt: new Date().toISOString(), posts }),
);
await rename(staging, destination);
console.log(
  `Saved ${posts.length} public articles. Publish this snapshot with the app to protect cold-cache locations.`,
);
