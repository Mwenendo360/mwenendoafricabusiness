import { createFirestoreDbClient } from "@/lib/firebase/db.server";
import type { ToolContext } from "./framework";

/** Returns a Firestore client scoped to the caller's verified Firebase bearer token. */
export function dbForUser(ctx: ToolContext) {
  const token = ctx.getToken();
  if (!token) throw new Error("A verified Firebase bearer token is required");
  return createFirestoreDbClient({
    idToken: token,
    userId: ctx.userId ?? null,
    email: ctx.email ?? null,
  });
}

export const SITE_ORIGIN = "https://mwenendoafrica.business";

export function articleUrl(slug: string): string {
  return `${SITE_ORIGIN}/${slug}`;
}
