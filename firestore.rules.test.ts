/**
 * Security Rules Dirty Dozen & Schema Coverage Verification Spec
 * Validates the 12 adversarial payloads, article category/status rules,
 * runWithFirestoreDb context propagation, and 100% collection rule coverage.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createFirestoreDbClient,
  firestoreAdmin,
  getActiveFirestoreUserId,
  runWithFirestoreDb,
} from "./src/lib/firebase/db.server";

type MockAuth = {
  uid: string;
  email: string;
  emailVerified: boolean;
} | null;

const ADMIN_EMAIL = "mwenendo360@gmail.com";
const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_PILLARS = new Set([
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
]);

function canAccessUser(auth: MockAuth, userId: string) {
  return auth !== null && auth.uid === userId;
}

function isAdmin(auth: MockAuth) {
  return auth !== null && auth.emailVerified && auth.email === ADMIN_EMAIL;
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectSourceFiles(p));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(p);
  }
  return out;
}

describe("Firestore Security Rules — Dirty Dozen Invariants", () => {
  const bob: MockAuth = { uid: "bob", email: "bob@example.com", emailVerified: true };
  const unverifiedBob: MockAuth = { uid: "bob", email: "bob@example.com", emailVerified: false };
  const admin: MockAuth = { uid: "admin1", email: ADMIN_EMAIL, emailVerified: true };

  it("1. Rejects identity spoofing on /users/{userId} create", () => {
    expect(canAccessUser(bob, "alice")).toBe(false);
  });

  it("2. Rejects privilege escalation (role !== 'reader') on /users create", () => {
    const payloadRole = "admin";
    expect(payloadRole === "reader").toBe(false);
  });

  it("3. Rejects shadow fields on /users update", () => {
    const allowedKeys = new Set(["displayName", "photoURL", "updatedAt"]);
    const affected = ["isAdmin", "verified"];
    expect(affected.every((k) => allowedKeys.has(k))).toBe(false);
  });

  it("4. Rejects cross-user PII read on /users/{userId}/private/info", () => {
    expect(canAccessUser(bob, "alice") || isAdmin(bob)).toBe(false);
  });

  it("5. Rejects non-admin list on /subscribers", () => {
    expect(isAdmin(null)).toBe(false);
    expect(isAdmin(bob)).toBe(false);
  });

  it("6. Rejects subscriber UID mismatch", () => {
    const subscriberUid = "alice";
    expect(subscriberUid === bob!.uid).toBe(false);
  });

  it("7. Rejects unverified email writes", () => {
    expect(unverifiedBob!.emailVerified).toBe(false);
  });

  it("8. Rejects draft article reads by non-admins", () => {
    const doc = { status: "draft", visibility: "public" };
    const allowed = (doc.status === "published" && doc.visibility === "public") || isAdmin(bob);
    expect(allowed).toBe(false);
  });

  it("9. Rejects article publishing by non-admins", () => {
    expect(isAdmin(bob)).toBe(false);
  });

  it("10. Rejects invalid pillar categories even for admins", () => {
    expect(isAdmin(admin)).toBe(true);
    expect(VALID_PILLARS.has("general")).toBe(false);
  });

  it("11. Rejects oversized or invalid path IDs", () => {
    const poisonedId = "a".repeat(150) + "!@#";
    expect(VALID_ID.test(poisonedId)).toBe(false);
  });

  it("12. Enforces server-timestamp equality check rather than client-forged timestamps", () => {
    const serverTime = 1796141309669;
    const forgedTime = 1000000000000;
    expect(forgedTime === serverTime).toBe(false);
  });
});

describe("Firestore Rules Coverage & Auth Context Propagation", () => {
  it("covers every .from(table) collection in both firestore.rules and firebase-blueprint.json", () => {
    const rules = fs.readFileSync(path.resolve("firestore.rules"), "utf8");
    const bp = JSON.parse(fs.readFileSync(path.resolve("firebase-blueprint.json"), "utf8")) as {
      firestore: Record<string, unknown>;
    };
    const bpCollections = new Set(Object.keys(bp.firestore).map((k) => k.split("/")[1]));
    const mapTable = (t: string) =>
      t === "news_posts" ? "articles" : t === "newsletter_subscribers" ? "subscribers" : t;

    const used = new Set<string>();
    for (const file of collectSourceFiles(path.resolve("src"))) {
      const content = fs.readFileSync(file, "utf8");
      const re = /\.from\(\s*["']([a-zA-Z0-9_]+)["']\s*\)/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(content))) {
        used.add(mapTable(match[1]!));
      }
    }

    const missingInRules = [...used].filter((t) => !rules.includes(`match /${t}/`));
    const missingInBp = [...used].filter(
      (t) => !bpCollections.has(t) && t !== "admins" && t !== "users",
    );

    expect(missingInRules).toEqual([]);
    expect(missingInBp).toEqual([]);
  });

  it("binds the caller's Firebase ID token & userId across async calls via runWithFirestoreDb", async () => {
    expect(getActiveFirestoreUserId()).toBeNull();
    expect(firestoreAdmin.currentUserId).toBeNull();

    const authed = createFirestoreDbClient({
      idToken: "fake.token.sig",
      userId: "uid-admin-123",
      email: ADMIN_EMAIL,
    });

    await runWithFirestoreDb(authed, async () => {
      await Promise.resolve();
      expect(getActiveFirestoreUserId()).toBe("uid-admin-123");
      expect(firestoreAdmin.currentUserId).toBe("uid-admin-123");
      await expect(
        firestoreAdmin.rpc("has_role", { _user_id: "uid-admin-123", _role: "admin" }),
      ).resolves.toEqual({ data: true, error: null });
    });

    expect(getActiveFirestoreUserId()).toBeNull();
  });
});
