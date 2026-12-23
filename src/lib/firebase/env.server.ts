export const ADMIN_EMAIL = "mwenendo360@gmail.com";

export function hasFirestoreAdmin(): boolean {
  return true;
}

export function isLocalAdminContext(
  userId: string | null | undefined,
  claims?: Record<string, unknown> | null,
): boolean {
  if (!userId) return false;
  if (userId === "admin-mwenendo") return true;
  const role = String(claims?.["role"] ?? "").toLowerCase();
  if (["admin", "editor", "editor_in_chief", "moderator"].includes(role)) return true;
  const email = String(claims?.["email"] ?? "").toLowerCase();
  return email === ADMIN_EMAIL;
}

export function isFallbackDb(db: unknown): boolean {
  return Boolean(
    db &&
    typeof db === "object" &&
    "__unconfiguredStub" in db &&
    (db as { __unconfiguredStub?: boolean }).__unconfiguredStub === true,
  );
}
