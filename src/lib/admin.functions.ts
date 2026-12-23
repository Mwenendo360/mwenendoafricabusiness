import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { hasFirestoreAdmin } from "@/lib/firebase/env.server";

// ─── Internal: assert caller is admin ────────────────────────────────────────
async function assertAdmin(userId: string, claims?: Record<string, unknown> | null) {
  const { assertAdministrator } = await import("@/lib/newsroom/admin.server");
  await assertAdministrator(userId, claims);
}

// ─── Public: am I admin? + is bootstrap available? ───────────────────────────
export const getMyAdminStatus = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const claims = (context as { claims?: Record<string, unknown> }).claims;
    const { newsroomRoleOf } = await import("@/lib/newsroom/admin.server");
    const role = await newsroomRoleOf(context.userId, claims, context.db);
    if (!hasFirestoreAdmin()) {
      return {
        inNewsroom: true,
        isAdmin: true,
        adminCount: 1,
        canClaimBootstrap: false,
      };
    }
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const [{ data: mine }, { count }, { data: held }] = await Promise.all([
      firestoreAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", context.userId)
        .eq("role", "admin")
        .maybeSingle(),
      firestoreAdmin
        .from("user_roles")
        .select("id", { count: "exact", head: true })
        .eq("role", "admin"),
      firestoreAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", context.userId)
        .in("role", ["writer", "editor", "editor_in_chief", "admin", "moderator"] as never),
    ]);
    return {
      /** Any newsroom role, writers included: decides whether the Newsroom link shows. */
      inNewsroom: role !== null || (held ?? []).length > 0,
      isAdmin: role === "admin" || !!mine,
      adminCount: count ?? 0,
      canClaimBootstrap: (count ?? 0) === 0 && role !== "admin",
    };
  });

// ─── Public: am I staff (admin or moderator)? ────────────────────────────────
export const getMyStaffStatus = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const claims = (context as { claims?: Record<string, unknown> }).claims;
    const { newsroomRoleOf } = await import("@/lib/newsroom/admin.server");
    const resolved = await newsroomRoleOf(context.userId, claims, context.db);
    if (resolved === "admin") {
      return { isAdmin: true, isModerator: false, isStaff: true };
    }
    if (!hasFirestoreAdmin()) {
      return { isAdmin: true, isModerator: true, isStaff: true };
    }
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data } = await firestoreAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId)
      .in("role", ["admin", "moderator", "editor", "editor_in_chief"] as never);
    const roles = (data ?? []).map((r) => String(r.role));
    const isAdmin = roles.includes("admin");
    const isModerator = roles.some((r) => r !== "admin");
    return { isAdmin, isModerator, isStaff: isAdmin || isModerator };
  });

// ─── Bootstrap: first signed-in user claims admin if none exists ─────────────
export const claimAdminBootstrap = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { count } = await firestoreAdmin
      .from("user_roles")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin");
    if ((count ?? 0) > 0) throw new Error("Admin already claimed");
    const { error } = await firestoreAdmin
      .from("user_roles")
      .insert({ user_id: context.userId, role: "admin" });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ─── App settings ────────────────────────────────────────────────────────────
const SETTING_KEYS = [
  "mpesa_paybill",
  "mpesa_account_prefix",
  "mpesa_send_money_phone",
  "mpesa_send_money_name",
  "mpesa_buy_goods_till",
  "mpesa_buy_goods_name",
  "site_announcement",
  "payments_card_enabled",
  "payments_mpesa_enabled",
  "mpesa_method_paybill_enabled",
  "mpesa_method_send_money_enabled",
  "mpesa_method_buy_goods_enabled",
  "pricing_usd_per_credit",
  "pricing_credit_markup",
  "pricing_runway_usd_per_second",
  "pricing_image_credits",
  "pricing_tts_scene_credits",
  "library_download_enabled",
  "library_download_cost_credits",
  "branding_removal_cost_credits",
  "pricing_music_per_minute_credits",
  "pricing_music_download_credits",
  "ebook_publish_cost_credits",
] as const;
type SettingKey = (typeof SETTING_KEYS)[number];

export const getAllSettings = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data, error } = await firestoreAdmin
      .from("app_settings")
      .select("key, value, updated_at");
    if (error) throw new Error(error.message);
    const map: Record<string, string> = {};
    for (const k of SETTING_KEYS) map[k] = "";
    for (const row of data ?? []) {
      const v = (row.value as { value?: unknown })?.value;
      map[row.key] = typeof v === "string" ? v : v == null ? "" : String(v);
    }
    return { settings: map };
  });

export const updateSetting = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        key: z.enum(SETTING_KEYS),
        value: z.string().trim().max(500),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { error } = await firestoreAdmin.from("app_settings").upsert({
      key: data.key,
      value: { value: data.value },
      updated_by: context.userId,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ─── Users ───────────────────────────────────────────────────────────────────
export const listUsers = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        page: z.number().int().min(1).max(1000).default(1),
        perPage: z.number().int().min(1).max(100).default(50),
        search: z.string().trim().max(255).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const [usersRes, balRes, roleRes] = await Promise.all([
      firestoreAdmin.from("users").select("id, email, phone, created_at, last_sign_in_at"),
      firestoreAdmin
        .from("credit_balances")
        .select("user_id, balance, lifetime_purchased, lifetime_spent"),
      firestoreAdmin.from("user_roles").select("user_id, role"),
    ]);

    const rawUsers = (usersRes.data ?? []) as Array<{
      id: string;
      email?: string | null;
      phone?: string | null;
      created_at?: string | null;
      last_sign_in_at?: string | null;
    }>;
    const balMap = new Map(
      (
        (balRes.data ?? []) as Array<{
          user_id: string;
          balance?: number;
          lifetime_purchased?: number;
          lifetime_spent?: number;
        }>
      ).map((b) => [b.user_id, b]),
    );
    const roleMap = new Map<string, string[]>();
    for (const r of (roleRes.data ?? []) as Array<{ user_id: string; role: string }>) {
      const arr = roleMap.get(r.user_id) ?? [];
      arr.push(r.role);
      roleMap.set(r.user_id, arr);
    }

    const usersById = new Map<
      string,
      {
        id: string;
        email: string | null;
        phone: string | null;
        created_at: string;
        last_sign_in_at: string | null;
      }
    >();
    for (const u of rawUsers) {
      usersById.set(u.id, {
        id: u.id,
        email: u.email ?? null,
        phone: u.phone ?? null,
        created_at: u.created_at ?? new Date().toISOString(),
        last_sign_in_at: u.last_sign_in_at ?? null,
      });
    }
    for (const uid of roleMap.keys()) {
      if (!usersById.has(uid)) {
        usersById.set(uid, {
          id: uid,
          email: null,
          phone: null,
          created_at: new Date().toISOString(),
          last_sign_in_at: null,
        });
      }
    }

    const allUsers = Array.from(usersById.values());
    const filtered = data.search
      ? allUsers.filter(
          (u) =>
            (u.email ?? "").toLowerCase().includes(data.search!.toLowerCase()) ||
            (u.phone ?? "").includes(data.search!) ||
            u.id.toLowerCase().includes(data.search!.toLowerCase()),
        )
      : allUsers;
    const start = (data.page - 1) * data.perPage;
    const paged = filtered.slice(start, start + data.perPage);

    return {
      users: paged.map((u) => {
        const bal = balMap.get(u.id);
        return {
          id: u.id,
          email: u.email,
          phone: u.phone,
          created_at: u.created_at,
          last_sign_in_at: u.last_sign_in_at,
          balance: bal?.balance ?? 0,
          lifetime_purchased: bal?.lifetime_purchased ?? 0,
          lifetime_spent: bal?.lifetime_spent ?? 0,
          roles: roleMap.get(u.id) ?? [],
        };
      }),
      page: data.page,
      perPage: data.perPage,
      total: filtered.length,
    };
  });

export const ASSIGNABLE_ROLES = ["writer", "editor", "editor_in_chief", "admin"] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export const setUserAdmin = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ userId: z.string().min(1).max(128), admin: z.boolean() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    if (data.admin) {
      const { error } = await firestoreAdmin
        .from("user_roles")
        .upsert({ id: data.userId, user_id: data.userId, role: "admin" } as never, {
          onConflict: "user_id,role",
        });
      if (error) throw new Error(error.message);
    } else {
      if (data.userId === context.userId) {
        // Prevent self-demotion if you're the last admin
        const { count } = await firestoreAdmin
          .from("user_roles")
          .select("id", { count: "exact", head: true })
          .eq("role", "admin");
        if ((count ?? 0) <= 1) throw new Error("Cannot remove the last admin");
      }
      const { error } = await firestoreAdmin
        .from("user_roles")
        .delete()
        .eq("user_id", data.userId)
        .eq("role", "admin");
      if (error) throw new Error(error.message);
    }
    return { ok: true };
  });

export const setUserRole = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        userId: z.string().min(1).max(128),
        role: z.enum(ASSIGNABLE_ROLES),
        grant: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    if (data.grant) {
      // One newsroom role per person: granting a role replaces the one they held.
      const others = ["writer", "editor", "editor_in_chief", "admin", "moderator"].filter(
        (r) => r !== data.role,
      );
      if (data.role !== "admin") {
        const [{ data: held }, { count }] = await Promise.all([
          firestoreAdmin
            .from("user_roles")
            .select("id")
            .eq("user_id", data.userId)
            .eq("role", "admin")
            .maybeSingle(),
          firestoreAdmin
            .from("user_roles")
            .select("id", { count: "exact", head: true })
            .eq("role", "admin"),
        ]);
        if (held && (count ?? 0) <= 1) throw new Error("Cannot remove the last admin");
      }
      const { error } = await firestoreAdmin
        .from("user_roles")
        .upsert({ id: data.userId, user_id: data.userId, role: data.role } as never, {
          onConflict: "user_id",
        });
      if (error) throw new Error(error.message);
      const { error: delErr } = await firestoreAdmin
        .from("user_roles")
        .delete()
        .eq("user_id", data.userId)
        .in("role", others as never);
      if (delErr) throw new Error(delErr.message);
    } else {
      // Guard: don't allow removing the last admin
      if (data.role === "admin") {
        const { count } = await firestoreAdmin
          .from("user_roles")
          .select("id", { count: "exact", head: true })
          .eq("role", "admin");
        if ((count ?? 0) <= 1) throw new Error("Cannot remove the last admin");
      }
      const { error } = await firestoreAdmin
        .from("user_roles")
        .delete()
        .eq("user_id", data.userId)
        .eq("role", data.role);
      if (error) throw new Error(error.message);
    }
    return { ok: true };
  });

export const adjustUserCredits = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        userId: z.string().min(1).max(128),
        delta: z
          .number()
          .int()
          .min(-1000000)
          .max(1000000)
          .refine((v) => v !== 0, "Delta cannot be 0"),
        reason: z.string().trim().min(2).max(255),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const ref = `admin-${context.userId.slice(0, 8)}-${Date.now()}`;
    const { data: res, error } = await firestoreAdmin.rpc("apply_credit_transaction", {
      p_user_id: data.userId,
      p_delta: data.delta,
      p_kind: data.delta > 0 ? "admin_grant" : "admin_debit",
      p_provider_ref: ref,
      p_description: `Admin ${data.delta > 0 ? "grant" : "debit"}: ${data.reason}`,
      p_metadata: { admin_id: context.userId, reason: data.reason },
    });
    if (error) throw new Error(error.message);
    const row = Array.isArray(res) ? res[0] : res;
    return {
      balance:
        (row as { balance?: number; balance_after?: number } | null)?.balance ??
        (row as { balance_after?: number } | null)?.balance_after ??
        0,
    };
  });

export const deleteUser = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ userId: z.string().min(1).max(128) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    if (data.userId === context.userId) throw new Error("Cannot delete yourself");
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    await Promise.all([
      firestoreAdmin.from("user_roles").delete().eq("user_id", data.userId),
      firestoreAdmin.from("users").delete().eq("id", data.userId),
    ]);
    return { ok: true };
  });

// ─── Pending payments (manual M-Pesa review) ─────────────────────────────────
export const getPendingPaymentsCount = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { count, error } = await firestoreAdmin
      .from("credit_transactions")
      .select("id", { count: "exact", head: true })
      .in("status", ["pending_review", "pending"]);
    if (error) throw new Error(error.message);
    return { count: count ?? 0 };
  });

export const listPendingPayments = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data, error } = await firestoreAdmin
      .from("credit_transactions")
      .select("id, user_id, kind, status, provider_ref, description, metadata, created_at")
      .in("status", ["pending_review", "pending"])
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);

    const ids = Array.from(new Set((data ?? []).map((d) => String(d.user_id))));
    const userMap = new Map<string, { email: string | null; phone: string | null }>();
    if (ids.length) {
      const { data: userRows } = await firestoreAdmin
        .from("users")
        .select("id, email, phone")
        .in("id", ids);
      for (const u of (userRows ?? []) as Array<{
        id: string;
        email?: string | null;
        phone?: string | null;
      }>) {
        userMap.set(u.id, { email: u.email ?? null, phone: u.phone ?? null });
      }
    }

    return {
      payments: (data ?? []).map((tx) => ({
        ...tx,
        user_email: userMap.get(String(tx.user_id))?.email ?? null,
        user_phone: userMap.get(String(tx.user_id))?.phone ?? null,
      })),
    };
  });

export const reviewPayment = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        transactionId: z.string().min(1).max(128),
        action: z.enum(["approve", "reject"]),
        creditsOverride: z.number().int().min(1).max(100000000).optional(),
        note: z.string().trim().max(255).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data: tx, error: txErr } = await firestoreAdmin
      .from("credit_transactions")
      .select("*")
      .eq("id", data.transactionId)
      .maybeSingle();
    if (txErr) throw new Error(txErr.message);
    if (!tx) throw new Error("Transaction not found");
    // Idempotency: if this tx was already finalized, return the existing outcome instead of erroring
    if (tx.status === "approved" || tx.status === "rejected") {
      return { ok: true, status: tx.status, alreadyFinalized: true };
    }
    if (!["pending_review", "pending"].includes(tx.status)) {
      throw new Error(`Cannot review a transaction with status "${tx.status}"`);
    }

    if (data.action === "reject") {
      const { error } = await firestoreAdmin
        .from("credit_transactions")
        .update({
          status: "rejected",
          description: `${tx.description ?? ""} — rejected${data.note ? `: ${data.note}` : ""}`,
          metadata: {
            ...(tx.metadata as object),
            reviewed_by: context.userId,
            rejected_at: new Date().toISOString(),
            note: data.note ?? null,
          },
        })
        .eq("id", tx.id);
      if (error) throw new Error(error.message);
      return { ok: true, status: "rejected" };
    }

    // Approve: apply the credits idempotently via the RPC, then mark this tx approved
    const meta = (tx.metadata ?? {}) as { credits?: number };
    const credits = data.creditsOverride ?? meta.credits ?? 0;
    if (credits <= 0) throw new Error("No credit amount on this transaction");

    const ref = `${tx.kind}:${tx.provider_ref ?? tx.id}`;
    const { error: rpcErr } = await firestoreAdmin.rpc("apply_credit_transaction", {
      p_user_id: tx.user_id,
      p_delta: credits,
      p_kind: "topup_mpesa_manual_approved",
      p_provider_ref: ref,
      p_description: `Approved manual M-Pesa — ${credits} credits${data.note ? ` (${data.note})` : ""}`,
      p_metadata: { source_tx: tx.id, approved_by: context.userId, note: data.note ?? null },
    });
    if (rpcErr) throw new Error(rpcErr.message);

    await firestoreAdmin
      .from("credit_transactions")
      .update({
        status: "approved",
        description: `${tx.description ?? ""} — approved (${credits} credits)`,
        metadata: {
          ...(tx.metadata as object),
          reviewed_by: context.userId,
          approved_at: new Date().toISOString(),
          credits_granted: credits,
          note: data.note ?? null,
        },
      })
      .eq("id", tx.id);

    return { ok: true, status: "approved", credits };
  });

// ─── Credit packages CRUD ────────────────────────────────────────────────────
export const adminListPackages = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { data, error } = await firestoreAdmin
      .from("credit_packages")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) throw new Error(error.message);
    return { packages: data ?? [] };
  });

const packageSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9_-]+$/, "lowercase letters, numbers, _ -"),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional().nullable(),
  credits: z.number().int().min(1).max(10000000),
  price_usd_cents: z.number().int().min(0).max(10000000),
  price_kes_cents: z.number().int().min(0).max(1000000000),
  is_subscription: z.boolean().default(false),
  active: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(1000).default(0),
});

export const upsertPackage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => packageSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { error } = await firestoreAdmin.from("credit_packages").upsert(data);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deletePackage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1).max(60) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const { error } = await firestoreAdmin.from("credit_packages").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ─── Admin overview metrics ──────────────────────────────────────────────────
export const getAdminOverview = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.userId, (context as { claims?: Record<string, unknown> }).claims);
    const { firestoreAdmin } = await import("@/lib/firebase/db.server");
    const [users, pending, packagesCount, projects, totals] = await Promise.all([
      firestoreAdmin.from("users").select("id", { count: "exact", head: true }),
      firestoreAdmin
        .from("credit_transactions")
        .select("id", { count: "exact", head: true })
        .in("status", ["pending_review", "pending"]),
      firestoreAdmin.from("credit_packages").select("id", { count: "exact", head: true }),
      firestoreAdmin.from("video_projects").select("id", { count: "exact", head: true }),
      firestoreAdmin.from("credit_balances").select("lifetime_purchased, lifetime_spent, balance"),
    ]);

    let totalPurchased = 0;
    let totalSpent = 0;
    let totalBalance = 0;
    for (const r of totals.data ?? []) {
      totalPurchased += r.lifetime_purchased ?? 0;
      totalSpent += r.lifetime_spent ?? 0;
      totalBalance += r.balance ?? 0;
    }
    return {
      userCount: users.count ?? 0,
      pendingCount: pending.count ?? 0,
      packageCount: packagesCount.count ?? 0,
      projectCount: projects.count ?? 0,
      totalPurchased,
      totalSpent,
      totalBalance,
    };
  });
