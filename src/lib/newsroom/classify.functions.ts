// Editorial control over filing. Manual decisions always beat the machine.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
import { normalizeCategory } from "@/lib/news-categories";
import {
  defaultSectionFor,
  isValidSection,
  isValidSubsection,
  GEO_SCOPES,
} from "@/lib/news-taxonomy";
import { normalizeSectors } from "@/lib/news-sectors";
import { normalizePlaces, geoScopeFromPlaces } from "@/lib/news-geography";

/** Re-read an article and refile it. Used after a rewrite or a big update. */
export const reclassifyArticle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().trim().min(1), force: z.boolean().optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { reclassifyPost } = await import("./classify.server");
    const filing = await reclassifyPost(data.id, { force: data.force === true, db });
    if (!filing)
      return { ok: false as const, reason: "This article's filing is locked by an editor." };
    return { ok: true as const, filing };
  });

/** An editor's decision. Optionally locks the article against re-filing. */
export const setArticleFiling = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().trim().min(1),
        category: z.string().min(1),
        secondary: z.array(z.string()).max(2).optional(),
        section: z.string().optional().nullable(),
        subsection: z.string().optional().nullable(),
        geo: z.enum(GEO_SCOPES).optional(),
        sectors: z.array(z.string()).max(3).optional(),
        places: z.array(z.string()).max(4).optional(),
        locked: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const category = normalizeCategory(data.category, "general");
    const section = isValidSection(category, data.section)
      ? data.section!
      : defaultSectionFor(category).slug;
    const subsection = isValidSubsection(category, section, data.subsection)
      ? (data.subsection ?? null)
      : null;
    const secondary = Array.from(
      new Set(
        (data.secondary ?? [])
          .map((s) => normalizeCategory(s, ""))
          .filter((s) => s && s !== category),
      ),
    ).slice(0, 2);

    const sectors = normalizeSectors(data.sectors ?? []).slice(0, 3);
    const places = normalizePlaces(data.places ?? []).slice(0, 4);
    const geo = data.geo ?? (places.length ? geoScopeFromPlaces(places) : "kenya");

    const { error } = await db
      .from("news_posts")
      .update({
        category,
        extra_categories: [], // house rule: one article, one category
        section,
        subsection,
        geo_scope: geo,
        sectors,
        geographies: places,
        classification_confidence: 100,
        classification_needs_review: false,
        classification_locked: data.locked ?? true,
        classification_meta: { method: "editor", classified_at: new Date().toISOString() } as never,
      } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const, category, section, subsection, secondary, sectors, places };
  });

/** Articles the system was not confident enough to file on its own. */
export const listFilingReviewQueue = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    const { data, error } = await db
      .from("news_posts")
      .select(
        "id, title, slug, category, section, subsection, classification_confidence, classification_meta, published_at",
      )
      .eq("classification_needs_review", true)
      .eq("classification_locked", false)
      .order("published_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return data ?? [];
  });
