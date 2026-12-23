import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import type { FirestoreDbClient } from "@/lib/firebase/db.server";
import { isLocalAdminContext } from "@/lib/firebase/env.server";

async function assertAdmin(
  db: FirestoreDbClient,
  userId: string,
  claims?: Record<string, unknown>,
) {
  if (!userId) throw new Error("Unauthorized");
  if (isLocalAdminContext(userId, claims)) return db;
  const { data } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .eq("role", "admin")
    .maybeSingle();
  if (!data) throw new Error("Forbidden: admin access required");
  return db;
}

export const listShortLinks = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        search: z.string().max(200).optional(),
        limit: z.number().min(1).max(200).optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const admin = await assertAdmin(context.db, context.userId, context.claims);
    let q = admin
      .from("short_links")
      .select(
        "id, code, destination_url, slug, platform, status, click_count, last_clicked_at, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(data.limit ?? 100);
    const term = (data.search ?? "").trim();
    if (term) q = q.or(`code.ilike.%${term}%,slug.ilike.%${term}%,destination_url.ilike.%${term}%`);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const { SHORT_LINK_ORIGIN } = await import("@/lib/shortlink.server");
    return (rows ?? []).map((r: any) => ({ ...r, short_url: `${SHORT_LINK_ORIGIN}/${r.code}` }));
  });

/**
 * Reader clicks on social links over the last seven days, by platform and
 * post type. Search engines and link-preview fetchers are counted apart.
 */
export const getShortLinkSummary = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const admin = await assertAdmin(context.db, context.userId, context.claims);
    const { summariseClicks } = await import("@/lib/link-labels");
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const PAGE = 1000;
    const MAX_PAGES = 20;
    const clicks: {
      platform: string | null;
      post_kind: string | null;
      user_agent: string | null;
    }[] = [];
    let complete = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const { data: rows, error } = await admin
        .from("short_link_clicks")
        .select("platform, post_kind, user_agent")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw new Error(error.message);
      clicks.push(...(rows ?? []));
      if ((rows ?? []).length < PAGE) {
        complete = true;
        break;
      }
    }
    return { ...summariseClicks(clicks), complete };
  });

export const getShortLinkClicks = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().min(1).max(128) }).parse(input))
  .handler(async ({ data, context }) => {
    const admin = await assertAdmin(context.db, context.userId, context.claims);
    const { data: rows, error } = await admin
      .from("short_link_clicks")
      .select("id, created_at, platform, referrer, destination_url")
      .eq("short_link_id", data.id)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const setShortLinkStatus = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().min(1).max(128), status: z.enum(["active", "disabled"]) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const admin = await assertAdmin(context.db, context.userId, context.claims);
    const { error } = await admin
      .from("short_links")
      .update({ status: data.status } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Verify a short link still resolves to its exact article. */
export const verifyShortLinkById = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().min(1).max(128) }).parse(input))
  .handler(async ({ data, context }) => {
    const admin = await assertAdmin(context.db, context.userId, context.claims);
    const { data: row } = await admin
      .from("short_links")
      .select("code, destination_url")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Short link not found");
    const { verifyShortLink } = await import("@/lib/shortlink.server");
    const ok = await verifyShortLink(row.code, row.destination_url);
    return { ok, destination: row.destination_url };
  });
