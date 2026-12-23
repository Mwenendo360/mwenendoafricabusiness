import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

export const ADMIN_EMAIL = "mwenendo360@gmail.com";

export const requireFirebaseAuth = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    let token: string | null = null;
    if (typeof window !== "undefined") {
      try {
        const { auth } = await import("@/lib/firebase/client");
        await auth.authStateReady();
        if (auth.currentUser) {
          token = await auth.currentUser.getIdToken();
        }
      } catch {
        token = null;
      }
    }
    return next({
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  })
  .server(async ({ next }) => {
    const { createFirestoreDbClient, runWithFirestoreDb } =
      await import("@/lib/firebase/db.server");
    const request = getRequest();
    const authHeader = request?.headers?.get("authorization") ?? "";

    if (!authHeader.startsWith("Bearer ")) {
      const db = createFirestoreDbClient();
      return runWithFirestoreDb(db, () =>
        next({
          context: {
            db,
            idToken: null as string | null,
            userId: "",
            claims: {} as Record<string, unknown>,
          },
        }),
      );
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      throw new Error("Unauthorized: Missing Firebase ID token");
    }

    const { verifyFirebaseIdToken } = await import("@/lib/firebase/id-token.server");
    const verified = await verifyFirebaseIdToken(token);
    const email = String(verified.email ?? "").toLowerCase();
    const isAdminEmail = Boolean(verified.email_verified) && email === ADMIN_EMAIL;

    const db = createFirestoreDbClient({
      idToken: token,
      userId: verified.sub,
      email,
    });

    const claims: Record<string, unknown> = {
      ...verified,
      email,
      ...(isAdminEmail ? { role: "admin" } : {}),
    };

    return runWithFirestoreDb(db, () =>
      next({
        context: {
          db,
          idToken: token as string | null,
          userId: verified.sub,
          claims,
        },
      }),
    );
  });
