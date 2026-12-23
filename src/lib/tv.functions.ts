import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { isLocalAdminContext } from "@/lib/firebase/env.server";
import { TV_VIDEO_ID, type TvItem } from "@/lib/tv";
import type { UpNextItem } from "@/lib/tv-air";
import { listTvVideos, listUpNext, tvDb, writeTvPin } from "@/lib/tv.server";

/** Public read of the videos on Mwenendo TV: published story videos and editor uploads only. Never throws. */
export const listOnAir = createServerFn({ method: "GET" }).handler(async (): Promise<TvItem[]> => {
  try {
    return await listTvVideos(await tvDb());
  } catch {
    return [];
  }
});

/** Public read for the Mwenendo TV ticker: the next podcast and chart with an air time. Never throws. */
export const listTvUpNext = createServerFn({ method: "GET" }).handler(
  async (): Promise<UpNextItem[]> => {
    try {
      return await listUpNext(await tvDb(), Date.now());
    } catch {
      return [];
    }
  },
);

/** Pins a video to the featured place on Mwenendo TV, or clears the pin with a null id. Admins only. */
export const setTvPin = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d) => z.object({ id: z.string().regex(TV_VIDEO_ID).nullable() }).parse(d))
  .handler(async ({ data, context }) => {
    const claims = (context as { claims?: Record<string, unknown> }).claims;
    if (!context.db) {
      if (!isLocalAdminContext(context.userId, claims)) {
        throw new Error("Only an admin can pin a video.");
      }
      await writeTvPin(null, data.id, context.userId);
      return { ok: true };
    }
    const { data: isAdmin } = await context.db.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Only an admin can pin a video.");
    // Written as the signed-in admin, so the table's own rule refuses anyone else too.
    await writeTvPin(context.db, data.id, context.userId);
    return { ok: true };
  });
