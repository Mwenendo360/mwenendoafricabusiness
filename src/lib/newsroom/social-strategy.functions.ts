// Admin-only read/write of the Social Media Strategy module.
import { createServerFn } from "@tanstack/react-start";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin, assertAdministrator } from "./admin.server";
import { DEFAULT_SOCIAL_STRATEGY, type SocialStrategy } from "./social-strategy";

export const getSocialStrategy = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { loadSocialStrategy } = await import("./social-strategy.server");
    return await loadSocialStrategy(true);
  });

export const saveSocialStrategyFn = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((input: { strategy: unknown }) => input)
  .handler(async ({ data, context }) => {
    await assertAdministrator(context.userId, context.claims, context.db);
    const { saveSocialStrategy } = await import("./social-strategy.server");
    return await saveSocialStrategy(data.strategy);
  });

export const resetSocialStrategy = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.userId, context.claims, context.db);
    const { saveSocialStrategy } = await import("./social-strategy.server");
    return await saveSocialStrategy(DEFAULT_SOCIAL_STRATEGY as SocialStrategy);
  });
