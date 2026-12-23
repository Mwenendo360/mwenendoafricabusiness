// Server-only: in-built publishing for a single social_posts row across
// every platform on its campaign. LinkedIn uses our native publisher;
// other networks fall back to Publer when an account is connected.
import { publishToLinkedIn } from "./linkedin.server";
import { publerFetch, NETWORK_PROVIDERS } from "./publer.server";

type Platform =
  "facebook" | "twitter" | "linkedin" | "instagram" | "threads" | "tiktok" | "whatsapp" | "youtube";

export type PlatformResult = {
  ok: boolean;
  via?: "linkedin-native" | "publer" | "none";
  id?: string;
  /** Direct URL to the published post when the provider returns one. */
  postUrl?: string;
  /** Fallback URL pointing at the connected account's profile/page. */
  profileUrl?: string;
  /** Handle/username of the connected account (display only). */
  handle?: string;
  error?: string;
  skipped?: boolean;
};

export type PublishOutcome = {
  status: "published" | "failed" | "partial";
  results: Record<string, PlatformResult>;
};

export async function publishSocialPost(
  admin: any,
  postId: string,
  scheduleAt?: string | null,
): Promise<PublishOutcome> {
  const { data: post, error } = await admin
    .from("social_posts")
    .select("id, user_id, campaign_id, master_text, media_url, media_type, link_url")
    .eq("id", postId)
    .single();
  if (error || !post) throw new Error(error?.message ?? "Post not found");

  const { data: campaign } = await admin
    .from("social_campaigns")
    .select("platforms, target_urls, name")
    .eq("id", post.campaign_id)
    .maybeSingle();
  const platforms: Platform[] = (campaign?.platforms ?? []) as Platform[];
  if (platforms.length === 0) {
    return { status: "failed", results: {} };
  }

  const { data: variants } = await admin
    .from("social_post_variants")
    .select("platform, text, hashtags")
    .eq("post_id", postId);

  const textFor = (pl: Platform) => {
    const v = (variants ?? []).find((x: any) => x.platform === pl);
    const base = (v?.text || post.master_text || "").toString().trim();
    const tags: string[] = Array.isArray(v?.hashtags) ? v.hashtags : [];
    return tags.length
      ? `${base}\n\n${tags.map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ")}`
      : base;
  };

  // Try to load Publer accounts for fallback (user-scoped via publer_accounts table)
  const { data: publerAccounts } = await admin
    .from("publer_accounts")
    .select("publer_account_id, provider, name, raw")
    .eq("user_id", post.user_id);

  const profileUrlFor = (pl: Platform, handle: string | null): string | null => {
    if (!handle) return null;
    const h = String(handle).replace(/^@/, "").trim();
    if (!h) return null;
    switch (pl) {
      case "twitter":
        return `https://twitter.com/${h}`;
      case "instagram":
        return `https://instagram.com/${h}`;
      case "facebook":
        return `https://facebook.com/${h}`;
      case "threads":
        return `https://www.threads.net/@${h}`;
      case "tiktok":
        return `https://www.tiktok.com/@${h}`;
      case "youtube":
        return `https://www.youtube.com/@${h}`;
      default:
        return null;
    }
  };

  const accountFor = (
    pl: Platform,
  ): { id: string; handle: string | null; profileUrl: string | null } | null => {
    const providers = NETWORK_PROVIDERS[pl] ?? [pl];
    const row = (publerAccounts ?? []).find((a: any) =>
      providers.includes(String(a.provider).toLowerCase()),
    );
    if (!row) return null;
    const raw = (row as any).raw ?? {};
    const handle =
      raw.username || raw.handle || raw.screen_name || raw.user_name || (row as any).name || null;
    return {
      id: (row as any).publer_account_id,
      handle: handle ? String(handle) : null,
      profileUrl: profileUrlFor(pl, handle),
    };
  };

  const results: Record<string, PlatformResult> = {};

  for (const pl of platforms) {
    const text = textFor(pl);
    if (!text) {
      results[pl] = { ok: false, via: "none", error: "Empty text" };
      continue;
    }

    try {
      if (pl === "linkedin") {
        const r = await publishToLinkedIn({
          text,
          share_url: post.link_url ?? null,
          image_url: post.media_type === "image" ? post.media_url : null,
        });
        const liUrl =
          typeof r.id === "string" && r.id.startsWith("urn:li:")
            ? `https://www.linkedin.com/feed/update/${r.id}/`
            : undefined;
        results[pl] = { ok: true, via: "linkedin-native", id: r.id, postUrl: liUrl };
        continue;
      }

      // Fallback: Publer
      const account = accountFor(pl);
      if (!account) {
        results[pl] = {
          ok: false,
          via: "none",
          skipped: true,
          error: `No connected ${pl} account. Connect via Publer or natively first.`,
        };
        continue;
      }
      const accountId = account.id;

      const media = post.media_url
        ? [
            {
              path: post.media_url,
              type:
                post.media_type === "video"
                  ? "video"
                  : post.media_type === "audio"
                    ? "audio"
                    : "image",
            },
          ]
        : [];
      const scheduledAt = scheduleAt ?? new Date(Date.now() + 60_000).toISOString();
      const payload = {
        bulk: {
          state: "scheduling",
          posts: [
            {
              networks: [accountId],
              text,
              media,
              scheduled_at: scheduledAt,
              type: "post",
            },
          ],
        },
      };
      const r = await publerFetch("/posts/schedule/publish", { method: "POST", body: payload });
      const jobId = r?.job_id ?? r?.id ?? r?.data?.job_id ?? null;
      // Publer's bulk endpoint usually only returns a job id; the per-network
      // post URL is not available synchronously. Surface the connected account's
      // profile URL so the UI can still offer a meaningful "View" action.
      const postUrl: string | undefined =
        r?.posts?.[0]?.url ?? r?.posts?.[0]?.permalink ?? r?.data?.post_url ?? undefined;
      results[pl] = {
        ok: true,
        via: "publer",
        id: jobId ?? undefined,
        postUrl,
        profileUrl: account.profileUrl ?? undefined,
        handle: account.handle ?? undefined,
      };
    } catch (e) {
      results[pl] = {
        ok: false,
        via: pl === "linkedin" ? "linkedin-native" : "publer",
        error: e instanceof Error ? e.message : "Failed",
      };
    }
  }

  const successes = Object.values(results).filter((r) => r.ok).length;
  const failures = Object.values(results).filter((r) => !r.ok && !r.skipped).length;
  const status =
    successes === platforms.length ? "published" : successes === 0 ? "failed" : "partial";

  return { status, results };
}

/**
 * Polls Publer's /job_status/{job_id} endpoint for every Publer-published
 * platform entry on a social_posts row that's still missing a direct postUrl,
 * extracts the per-network post URL when available, and writes the merged
 * publish_results back. Returns counts for observability.
 */
export async function refreshPublerLinksForPosts(
  admin: any,
  postIds: string[],
): Promise<{ scanned: number; resolved: number }> {
  if (postIds.length === 0) return { scanned: 0, resolved: 0 };

  const { data: rows } = await admin
    .from("social_posts")
    .select("id, publish_results")
    .in("id", postIds);

  let resolved = 0;
  let scanned = 0;

  for (const row of rows ?? []) {
    const results = (row.publish_results ?? {}) as Record<string, PlatformResult>;
    if (!results || typeof results !== "object") continue;

    let dirty = false;
    for (const [pl, r] of Object.entries(results)) {
      if (!r || r.via !== "publer" || !r.ok || !r.id || r.postUrl) continue;
      scanned++;
      try {
        const status: any = await publerFetch(`/job_status/${r.id}`);
        const candidatePosts: any[] =
          (Array.isArray(status?.posts) && status.posts) ||
          (Array.isArray(status?.data?.posts) && status.data.posts) ||
          (Array.isArray(status?.payload?.posts) && status.payload.posts) ||
          [];
        const providers = (NETWORK_PROVIDERS[pl] ?? [pl]).map((x) => x.toLowerCase());
        const match =
          candidatePosts.find((p) => {
            const prov = String(
              p?.provider ?? p?.network ?? p?.account?.provider ?? p?.account?.type ?? "",
            ).toLowerCase();
            return prov && providers.includes(prov);
          }) ?? candidatePosts[0];
        const url: string | undefined =
          match?.url ??
          match?.permalink ??
          match?.post_url ??
          match?.share_url ??
          match?.link ??
          status?.url ??
          undefined;
        if (url) {
          results[pl] = { ...r, postUrl: String(url) };
          dirty = true;
          resolved++;
        }
      } catch {
        // ignore per-job errors; retried next sweep
      }
    }

    if (dirty) {
      await admin
        .from("social_posts")
        .update({ publish_results: results as never })
        .eq("id", row.id);
    }
  }

  return { scanned, resolved };
}
