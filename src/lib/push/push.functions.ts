import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const tokenSchema = z.object({
  token: z.string().min(20).max(4096),
  platform: z.string().min(1).max(32).default("web"),
  topic: z.string().min(1).max(32).default("breaking"),
  userAgent: z.string().max(512).optional(),
});

/** Register (or refresh) a device for Mwenendo breaking-news alerts. */
export const registerPushToken = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => tokenSchema.parse(input))
  .handler(async ({ data }) => {
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { error } = await firestoreAdmin.from("news_push_subscriptions").upsert(
      {
        token: data.token,
        platform: data.platform,
        topic: data.topic,
        user_agent: data.userAgent ?? null,
        active: true,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "token" },
    );
    if (error) return { ok: false as const, error: "Could not save this device" };
    return { ok: true as const };
  });

/** Turn alerts off for a device. */
export const unregisterPushToken = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ token: z.string().min(20).max(4096) }).parse(input),
  )
  .handler(async ({ data }) => {
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    await firestoreAdmin
      .from("news_push_subscriptions")
      .update({ active: false })
      .eq("token", data.token);
    return { ok: true as const };
  });
