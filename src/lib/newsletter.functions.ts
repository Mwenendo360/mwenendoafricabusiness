import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const emailSchema = z.object({
  email: z.string().trim().email().max(254),
  source: z.string().trim().max(40).optional(),
});

/** Public newsletter / breaking-alert sign-up. */
export const subscribeToAlerts = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => emailSchema.parse(input))
  .handler(async ({ data }) => {
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const email = data.email.toLowerCase();

    const { data: existing } = await firestoreAdmin
      .from("news_email_subscribers")
      .select("id, active")
      .eq("email", email)
      .maybeSingle();

    if (existing?.id) {
      if (!existing.active) {
        await firestoreAdmin
          .from("news_email_subscribers")
          .update({ active: true, unsubscribed_at: null } as never)
          .eq("id", existing.id);
      }
      return { ok: true as const, already: true as const };
    }

    const { error } = await firestoreAdmin
      .from("news_email_subscribers")
      .insert({
        email,
        source: data.source ?? "footer",
        active: true,
        unsubscribe_token: crypto.randomUUID(),
      } as never);
    if (error)
      return { ok: false as const, error: "We could not save that address. Please try again." };
    return { ok: true as const, already: false as const };
  });

/** One-click unsubscribe from the link in every alert. */
export const unsubscribeFromAlerts = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ token: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    await firestoreAdmin
      .from("news_email_subscribers")
      .update({ active: false, unsubscribed_at: new Date().toISOString() } as never)
      .eq("unsubscribe_token", data.token);
    return { ok: true as const };
  });
