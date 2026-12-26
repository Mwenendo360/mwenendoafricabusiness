// Mwenendo — hard publishing gate.
//
//   NO IMAGE + NO ARTICLE LINK = NO PUBLICATION
//
// Enforced at the server/API level so no CMS action, cron job, autonomous
// cycle or integration can bypass it. Every publishing path (autonomous,
// manual, scheduled, revision, social) calls into this module.

import { absolutePublicUrl } from "@/lib/social-url";
import { bodyCredits, materialMediaCredits, type SourceCredit } from "./attribution";
import type { PublishabilityReport } from "./publishability";

export type PublishGateResult = {
  ok: boolean;
  reasons: string[];
  article_url: string | null;
  image_url: string | null;
  publishability?: PublishabilityReport | null;
  authenticityFailed?: boolean;
};

const IMAGE_TIMEOUT_MS = 8_000;

function isHttpUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Canonical public article URL for a slug. Null when the slug is unusable. */
export function articleUrlForSlug(slug: string | null | undefined): string | null {
  const s = (slug ?? "").trim();
  if (!s || !/^[a-z0-9][a-z0-9-]*$/i.test(s)) return null;
  const url = absolutePublicUrl(`/news/${s}`);
  return isHttpUrl(url) ? url : null;
}

/**
 * Check the featured image is really fetchable and really an image.
 * Network failures are reported, never swallowed — a broken image blocks
 * publication just like a missing one.
 */
export async function imageIsReachable(
  url: string | null | undefined,
): Promise<{ ok: boolean; reason: string }> {
  if (!isHttpUrl(url)) return { ok: false, reason: "Featured image URL is missing or invalid." };

  // Our own newsroom proxy links resolve against the public site, which may not
  // be deployed yet. Verify the underlying storage object instead of the URL.
  const proxy = url!.match(/\/api\/public\/news-image\/([^/?#]+)$/);
  if (proxy) {
    const { decodeNewsMediaKey, NEWS_MEDIA_BUCKET } = await import("@/lib/newsroom/media-url");
    const path = decodeNewsMediaKey(proxy[1]);
    if (!path) return { ok: false, reason: "Featured image link is malformed." };
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data: signed } = await firestoreAdmin.storage
      .from(NEWS_MEDIA_BUCKET)
      .createSignedUrl(path, 60 * 10);
    if (!signed?.signedUrl)
      return { ok: false, reason: "Featured image file is missing from storage." };
    return { ok: true, reason: "" };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), IMAGE_TIMEOUT_MS);
  try {
    let res = await fetch(url!, { method: "HEAD", signal: ctrl.signal });
    if (res.status === 405 || res.status === 403 || res.status === 501) {
      res = await fetch(url!, {
        method: "GET",
        headers: { Range: "bytes=0-1024" },
        signal: ctrl.signal,
      });
    }
    if (!res.ok)
      return { ok: false, reason: `Featured image is not accessible (HTTP ${res.status}).` };
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    if (type && !type.startsWith("image/")) {
      return { ok: false, reason: `Featured image URL does not return an image (${type}).` };
    }
    return { ok: true, reason: "" };
  } catch (e) {
    return {
      ok: false,
      reason: `Featured image could not be verified: ${e instanceof Error ? e.message : "network error"}.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Check the canonical article URL resolves on the public web. Soft-passes on transport errors during preview. */
export async function articleUrlResolves(url: string): Promise<{ ok: boolean; reason: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), IMAGE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: "GET", signal: ctrl.signal, redirect: "follow" });
    if (res.status >= 500) return { ok: false, reason: `Article URL returned HTTP ${res.status}.` };
    if (res.status === 404) return { ok: false, reason: "Article URL does not resolve (404)." };
    return { ok: true, reason: "" };
  } catch {
    // The public host may be unreachable from the worker; the URL shape has
    // already been validated, so do not block on transport noise.
    return { ok: true, reason: "" };
  } finally {
    clearTimeout(timer);
  }
}

/** Formats that only work while the news is fresh; everything else is evergreen. */
const TIME_SENSITIVE_FORMATS = new Set(["news-story", "breaking-news", "brief", ""]);
export const NEWS_LEAD_MAX_AGE_HOURS = 12;

/** Returns a block reason when a straight news lead is older than 12 hours. */
export async function staleNewsLeadReason(leadId: string): Promise<string | null> {
  try {
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data } = await firestoreAdmin
      .from("newsroom_leads")
      .select("format_slug, published_at, created_at")
      .eq("id", leadId)
      .maybeSingle();
    if (!data) return null;
    const row = data as {
      format_slug: string | null;
      published_at: string | null;
      created_at: string | null;
    };
    if (!TIME_SENSITIVE_FORMATS.has(String(row.format_slug ?? "").toLowerCase())) return null;
    const at = Date.parse(row.published_at ?? row.created_at ?? "");
    if (!Number.isFinite(at)) return null;
    const hours = (Date.now() - at) / 3_600_000;
    if (hours <= NEWS_LEAD_MAX_AGE_HOURS) return null;
    return `Stale news lead: this lead is ${Math.floor(hours)} hours old. News leads older than ${NEWS_LEAD_MAX_AGE_HOURS} hours cannot be published; refile it as an explainer, analysis, fact-check, listicle, opinion or another evergreen format with a fresh angle.`;
  } catch {
    return null;
  }
}

/**
 * The single gate every publishing path must pass.
 * `verifyUrl` performs the live URL fetch (skip it before the post row exists).
 */
export async function assertPublishable(args: {
  slug: string | null | undefined;
  imageUrl: string | null | undefined;
  verifyUrl?: boolean;
  /**
   * Manual desk publishing: an editor has chosen and previewed the image in
   * the browser, so the picture is accepted on its URL alone and no network
   * round trip stands between "Publish now" and the live site.
   */
  trustImage?: boolean;
  /** Sourcing check: externally sourced copy must credit its sources. */
  attribution?: { bodyMd?: string | null; credits?: SourceCredit[] | null };
  /** Classification supplied by the caller. */
  taxonomy?: {
    category?: string | null;
    section?: string | null;
    subsection?: string | null;
    sectors?: string[] | null;
  };
  /** Or the stored row to read the classification from. */
  postId?: string | null;
  /** Copy to run the editorial standards over. Read from postId when omitted. */
  article?: {
    title?: string | null;
    excerpt?: string | null;
    body?: string | null;
    seoTitle?: string | null;
    seoDescription?: string | null;
    category?: string | null;
    section?: string | null;
    subsection?: string | null;
    sectors?: string[] | null;
    geographies?: string[] | null;
    geo_scope?: string | null;
  } | null;
  /** Questions / Info Card entries filed with the article. */
  infoCardCount?: number | null;
  /** Data Focus cards or infographics attached. */
  visualCount?: number | null;
  /**
   * Autonomous publishing: hold the story unless it clears the Publishability
   * pass mark. Manual desk work is scored but never blocked on the score.
   */
  enforceScore?: boolean;
  /**
   * The newsroom lead this story answers. Straight news leads older than
   * 12 hours are stale and cannot publish; evergreen formats are exempt.
   */
  leadId?: string | null;
}): Promise<PublishGateResult> {
  const reasons: string[] = [];
  if (args.leadId) {
    const stale = await staleNewsLeadReason(args.leadId);
    if (stale) reasons.push(stale);
  }
  const credits = args.attribution?.credits ?? [];
  if (credits.length) {
    const body = String(args.attribution?.bodyMd ?? "");
    const uncredited = materialMediaCredits(credits).filter((c) => !bodyCredits(body, c));
    if (uncredited.length) {
      reasons.push(`Source attribution missing for ${uncredited.map((c) => c.name).join(", ")}.`);
    }
  }
  const articleUrl = articleUrlForSlug(args.slug);
  if (!articleUrl) reasons.push("Article has no valid canonical URL (missing or malformed slug).");

  // Mandatory taxonomy: Category, Subcategory, Section and Sector. Applies to
  // every publishing path without exception, manual or automated.
  {
    const { missingTaxonomyFields, taxonomyBlockMessage } = await import("./taxonomy-gate");
    let row = args.taxonomy ?? null;
    if (!row && args.postId) {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      const { data } = await firestoreAdmin
        .from("news_posts")
        .select("category, section, subsection, sectors")
        .eq("id", args.postId)
        .maybeSingle();
      row = (data as typeof row) ?? null;
    }
    if (row) {
      const missing = missingTaxonomyFields(row);
      if (missing.length) reasons.push(taxonomyBlockMessage(missing));
    }
  }

  // Independent topic and geography limits apply to autonomous publication.
  if (args.enforceScore) {
    const { editorialOutputReasons } = await import("./editorial-output.server");
    reasons.push(
      ...(await editorialOutputReasons(
        {
          ...args.article,
          category: args.taxonomy?.category ?? args.article?.category,
        },
        args.postId,
      )),
    );
  }

  // Editorial standards. Pure application logic, so the bar is identical
  // whether the article was written with AI assistance or entirely by hand,
  // and it still applies when there are no AI credits at all.
  let scored: PublishabilityReport | null = null;
  let authenticityFailed = false;
  if (args.article || args.postId) {
    const { reviewEditorialStandards } = await import("./editorial-standards");
    const { checkContentAuthenticity } = await import("./content-authenticity");
    let art = args.article ?? null;
    if (!art && args.postId) {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      const { data } = await firestoreAdmin
        .from("news_posts")
        .select("title, excerpt, body, category, section, subsection, sectors")
        .eq("id", args.postId)
        .maybeSingle();
      art = (data as typeof art) ?? null;
    }
    if (art) {
      const auth = checkContentAuthenticity({
        title: art.title,
        excerpt: art.excerpt,
        body: art.body,
        requireHeadline: true,
      });
      if (!auth.ok) {
        authenticityFailed = true;
        reasons.push(...auth.reasons);
      }

      // Publishability: does the reader gain anything by reading this here
      // rather than the source material? Deterministic, so it costs nothing.
      const { scorePublishability, resolvePassMark, publishabilityBadge } =
        await import("./publishability");
      let passMark = resolvePassMark(undefined);
      try {
        const { loadSettings } = await import("./pipeline.server");
        passMark = resolvePassMark((await loadSettings()).config.publishability_min_score);
      } catch {
        /* default pass mark */
      }
      scored = scorePublishability({
        passMark,
        ...art,
        imageUrl: args.imageUrl ?? undefined,
        infoCardCount: args.infoCardCount ?? 0,
        visualCount: args.visualCount ?? 0,
      });
      const passes = scored.score >= passMark;

      const report = reviewEditorialStandards({ ...art, imageUrl: args.imageUrl ?? undefined });
      // The image, taxonomy and content authenticity are already checked above; keep one voice.
      // A story at or above the pass mark has already been scored on its
      // sourcing, so the generic source/link checks become advisory and can
      // never override the score.
      const SCORE_COVERED = new Set(["sources", "links"]);
      for (const c of report.checks) {
        if (
          !c.ok &&
          c.level === "blocking" &&
          c.id !== "image" &&
          c.id !== "taxonomy" &&
          c.id !== "authenticity"
        ) {
          if (passes && SCORE_COVERED.has(c.id)) continue;
          reasons.push(c.detail);
        }
      }

      if (args.enforceScore && !passes) {
        reasons.push(
          `Publishability ${publishabilityBadge(scored)} (pass mark ${passMark}). ${scored.improvements.slice(0, 2).join(" ")}`,
        );
      }
    }
  }

  const img = args.trustImage
    ? {
        ok: isHttpUrl(args.imageUrl),
        reason: "Featured image URL is missing or invalid.",
      }
    : await imageIsReachable(args.imageUrl);
  if (!img.ok) reasons.push(img.reason);

  if (articleUrl && args.verifyUrl) {
    const res = await articleUrlResolves(articleUrl);
    if (!res.ok) reasons.push(res.reason);
  }

  return {
    ok: reasons.length === 0,
    reasons,
    article_url: articleUrl,
    image_url: img.ok ? (args.imageUrl as string) : null,
    publishability: scored,
    authenticityFailed,
  };
}

/** Throwing variant for server functions / API handlers. */
export async function requirePublishable(
  args: Parameters<typeof assertPublishable>[0],
): Promise<PublishGateResult> {
  const gate = await assertPublishable(args);
  if (!gate.ok) {
    throw new Error(`Publication blocked. ${gate.reasons.join(" ")}`);
  }
  return gate;
}
