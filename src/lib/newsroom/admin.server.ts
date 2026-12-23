import { firestoreAdmin, type FirestoreDbClient } from "@/lib/firebase/db.server";
import { ADMIN_EMAIL } from "@/lib/firebase/env.server";
import { highestRole, storedRolesAtLeast, atLeast, ROLE_LABEL, type NewsroomRole } from "./roles";

/** The caller's newsroom role, read for an id the Firebase auth middleware has already verified. */
export async function newsroomRoleOf(
  userId: string,
  claims?: Record<string, unknown> | null,
  dbClient?: FirestoreDbClient,
): Promise<NewsroomRole | null> {
  if (!userId) return null;
  const claimRole = String(claims?.["role"] ?? "").toLowerCase();
  const claimEmail = String(claims?.["email"] ?? "").toLowerCase();
  if (claimEmail === ADMIN_EMAIL || claimRole === "admin") return "admin";

  const client = dbClient ?? firestoreAdmin;
  try {
    const { data } = await client.from("user_roles").select("role").eq("user_id", userId);
    const fromRoles = highestRole(((data ?? []) as Array<{ role?: string }>).map((r) => String(r.role)));
    if (fromRoles) return fromRoles;

    const { data: adminDoc } = await client.from("admins").select("id").eq("id", userId).maybeSingle();
    if (adminDoc) return "admin";
  } catch {
    // No role record found or read denied
  }
  return null;
}

async function assertAtLeast(
  userId: string,
  min: NewsroomRole,
  claims?: Record<string, unknown> | null,
  dbClient?: FirestoreDbClient,
): Promise<FirestoreDbClient> {
  if (!userId) {
    throw new Error("Unauthorized: Sign in with Google to access Mwenendo Newsroom");
  }
  const client = dbClient ?? firestoreAdmin;
  const role = await newsroomRoleOf(userId, claims, client);
  if (atLeast(role, min)) return client;

  const { data } = await client
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .in("role", storedRolesAtLeast(min) as never);
  const queried = highestRole(((data ?? []) as Array<{ role?: string }>).map((r) => String(r.role)));
  if (!atLeast(queried, min)) {
    throw new Error(`Forbidden: ${ROLE_LABEL[min]} access required`);
  }
  return client;
}

/** Desk tools: editors, editors-in-chief and administrators. */
export async function assertAdmin(
  userId: string,
  claims?: Record<string, unknown> | null,
  dbClient?: FirestoreDbClient,
) {
  return assertAtLeast(userId, "editor", claims, dbClient);
}

/** Settings, budgets and accounts: the administrator only. */
export async function assertAdministrator(
  userId: string,
  claims?: Record<string, unknown> | null,
  dbClient?: FirestoreDbClient,
) {
  return assertAtLeast(userId, "admin", claims, dbClient);
}

/** Anyone with a newsroom role, writers included. */
export async function assertNewsroomMember(
  userId: string,
  claims?: Record<string, unknown> | null,
  dbClient?: FirestoreDbClient,
) {
  return assertAtLeast(userId, "writer", claims, dbClient);
}
