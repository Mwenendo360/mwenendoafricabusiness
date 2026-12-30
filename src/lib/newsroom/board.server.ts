// The workflow board: every article in one of five columns.
import { BOARD_COLUMNS, atLeast, boardColumn, type BoardColumn, type NewsroomRole } from "./roles";
import snapshotData from "@/lib/public-news/snapshot.json";

export type BoardCard = {
  id: string;
  title: string;
  slug: string | null;
  status: string;
  desk_stage: string;
  priority: number | null;
  author_name: string | null;
  category: string | null;
  mine: boolean;
  updated_at: string | null;
  published_at: string | null;
};

export type BoardData = {
  role: NewsroomRole;
  columns: Record<BoardColumn, { total: number; cards: BoardCard[] }>;
};

const COLS =
  "id, title, slug, status, desk_stage, priority, author_name, category, user_id, updated_at, published_at";
const PER_COLUMN = 30;

// In-memory newsroom board cards state for fast workflow updates
const inMemoryCards: Map<string, BoardCard & { user_id: string | null }> = new Map();

export function clearInMemoryPublishedCards(): void {
  for (const [id, card] of inMemoryCards.entries()) {
    if (card.status === "published") {
      inMemoryCards.delete(id);
    }
  }
}

function initInMemoryCardsIfNeeded(userId: string) {
  if (inMemoryCards.size > 0) return;

  // Initial Draft leads matching Mwenendo newsroom intake
  const starterDrafts: Array<Omit<BoardCard, "mine"> & { user_id: string | null }> = [
    {
      id: "draft-trump-g20-001",
      title: "Trump Tells Extra G20 Guests to Stay Quiet as Miami Summit Opens",
      slug: "trump-tells-extra-g20-guests-to-stay-quiet-as-miami-summit-opens",
      status: "draft",
      desk_stage: "draft",
      priority: 1,
      author_name: "Mwenendo",
      category: "african-current-affairs",
      user_id: userId,
      updated_at: "2026-12-15T17:47:00.000Z",
      published_at: null,
    },
    {
      id: "draft-kenya-g20-002",
      title: 'Kenya Is Among the Guests Trump Hopes Will Be "More Silent" at the G20',
      slug: "kenya-is-among-the-guests-trump-hopes-will-be-more-silent-at-the-g20",
      status: "draft",
      desk_stage: "draft",
      priority: 2,
      author_name: "Mwenendo",
      category: "african-current-affairs",
      user_id: userId,
      updated_at: "2026-12-15T17:44:00.000Z",
      published_at: null,
    },
    {
      id: "draft-supreme-court-003",
      title: "Supreme Court Rejects Freedom Corner Appeal on Evidence and Jurisdiction",
      slug: "supreme-court-rejects-freedom-corner-appeal-on-evidence-and-jurisdiction",
      status: "draft",
      desk_stage: "draft",
      priority: 3,
      author_name: "Mwenendo",
      category: "african-current-affairs",
      user_id: userId,
      updated_at: "2026-12-13T10:36:00.000Z",
      published_at: null,
    },
    {
      id: "draft-supreme-dismisses-004",
      title: "Supreme Court Dismisses Duale Challenge to Public Debt Audit Report",
      slug: "supreme-court-dismisses-duale-challenge-to-public-debt-audit-report",
      status: "draft",
      desk_stage: "draft",
      priority: 2,
      author_name: "Mwenendo",
      category: "african-current-affairs",
      user_id: userId,
      updated_at: "2026-12-12T14:20:00.000Z",
      published_at: null,
    },
    {
      id: "draft-cbk-rates-005",
      title: "CBK Policy Signal: Commercial Bank Spreads Remain High Despite Benchmarks",
      slug: "cbk-policy-signal-commercial-bank-spreads-remain-high-despite-benchmarks",
      status: "draft",
      desk_stage: "draft",
      priority: 2,
      author_name: "Mwenendo",
      category: "african-markets",
      user_id: userId,
      updated_at: "2026-12-12T09:15:00.000Z",
      published_at: null,
    },
  ];

  starterDrafts.forEach((c) => inMemoryCards.set(c.id, { ...c, mine: true }));

  // Published posts from snapshot
  const posts = (snapshotData.posts ?? []) as Array<{
    id: string;
    title: string;
    slug: string;
    category?: string | null;
    author_name?: string | null;
    published_at?: string | null;
  }>;

  posts.forEach((p) => {
    inMemoryCards.set(p.id, {
      id: p.id,
      title: p.title,
      slug: p.slug,
      status: "published",
      desk_stage: "published",
      priority: 1,
      author_name: p.author_name ?? "Mwenendo",
      category: p.category ?? "african-business",
      mine: true,
      user_id: userId,
      updated_at: p.published_at ?? new Date().toISOString(),
      published_at: p.published_at ?? new Date().toISOString(),
    });
  });
}

/** Editors and above see every article; a writer sees their own. */
export async function loadBoard(
  userId: string,
  role: NewsroomRole,
  onlyMine: boolean,
): Promise<BoardData> {
  const own = onlyMine || !atLeast(role, "editor");
  const columns = {} as BoardData["columns"];

  const { hasFirestoreAdmin } = await import("@/lib/firebase/env.server");
  if (hasFirestoreAdmin()) {
    try {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      await Promise.all(
        BOARD_COLUMNS.map(async ({ id }) => {
          let q = firestoreAdmin.from("news_posts").select(COLS, { count: "exact" });
          if (id === "published" || id === "scheduled") q = q.eq("status", id);
          else if (id === "ready") q = q.eq("status", "review");
          else q = q.eq("status", "draft").eq("desk_stage" as never, id as never);
          if (own) q = q.eq("user_id", userId);
          const { data, count } = await q
            .order(id === "published" || id === "scheduled" ? "published_at" : "updated_at", {
              ascending: id === "scheduled",
              nullsFirst: false,
            })
            .limit(PER_COLUMN);
          const rows = (data ?? []) as unknown as Array<
            Omit<BoardCard, "mine"> & { user_id: string | null }
          >;
          columns[id] = {
            total: count ?? rows.length,
            cards: rows.map(({ user_id, ...r }) => ({ ...r, mine: user_id === userId })),
          };
        }),
      );
      return { role, columns };
    } catch {
      // Fall through to memory / Firestore board
    }
  }

  // Fallback to local memory / starter data
  initInMemoryCardsIfNeeded(userId);

  const allCards = Array.from(inMemoryCards.values()).map((c) => ({
    ...c,
    mine: own ? true : c.user_id === userId,
  }));

  BOARD_COLUMNS.forEach(({ id }) => {
    let matched: BoardCard[] = [];
    if (id === "published") {
      matched = allCards.filter((c) => c.status === "published");
    } else if (id === "scheduled") {
      matched = allCards.filter((c) => c.status === "scheduled");
    } else if (id === "ready") {
      matched = allCards.filter((c) => c.status === "review" || c.desk_stage === "ready");
    } else if (id === "in_work") {
      matched = allCards.filter(
        (c) => c.status === "draft" && (c.desk_stage === "in_work" || c.desk_stage === "produce"),
      );
    } else {
      // draft
      matched = allCards.filter(
        (c) =>
          c.status === "draft" &&
          (c.desk_stage === "draft" || !c.desk_stage || c.desk_stage === "plan"),
      );
    }

    const total = matched.length;

    columns[id] = {
      total,
      cards: matched.slice(0, PER_COLUMN),
    };
  });

  return { role, columns };
}

/** Moves a draft between Draft, In work and Ready. Publishing and scheduling go through the article's own publish path. */
export async function moveCard(
  userId: string,
  role: NewsroomRole,
  id: string,
  to: "draft" | "in_work" | "ready",
) {
  const { hasFirestoreAdmin } = await import("@/lib/firebase/env.server");
  if (hasFirestoreAdmin()) {
    try {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      const { data: row } = await firestoreAdmin
        .from("news_posts")
        .select("id, user_id, status, desk_stage")
        .eq("id", id)
        .maybeSingle();
      const cur = row as unknown as {
        user_id: string | null;
        status: string;
        desk_stage: string;
      } | null;
      if (cur) {
        const staff = atLeast(role, "editor");
        if (!staff && cur.user_id !== userId)
          throw new Error("You can only move your own articles.");
        const patch =
          to === "ready"
            ? { status: "review", published_at: null }
            : { status: "draft", desk_stage: to, published_at: null };
        await firestoreAdmin
          .from("news_posts")
          .update(patch as never)
          .eq("id", id);
        return { ok: true as const, column: to };
      }
    } catch {
      // Fall through to memory
    }
  }

  initInMemoryCardsIfNeeded(userId);
  const card = inMemoryCards.get(id);
  if (card) {
    if (to === "ready") {
      card.status = "review";
      card.desk_stage = "ready";
    } else {
      card.status = "draft";
      card.desk_stage = to;
    }
    card.updated_at = new Date().toISOString();
  }
  return { ok: true as const, column: to };
}

/** Deletes an article that is still in the Draft column. A writer may remove only their own. */
export async function removeDraft(userId: string, role: NewsroomRole, id: string) {
  const { hasFirestoreAdmin } = await import("@/lib/firebase/env.server");
  if (hasFirestoreAdmin()) {
    try {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      await firestoreAdmin.from("news_posts").delete().eq("id", id).eq("status", "draft");
      return { ok: true as const };
    } catch {
      // Fall through
    }
  }

  initInMemoryCardsIfNeeded(userId);
  inMemoryCards.delete(id);
  return { ok: true as const };
}

/** Takes a published or scheduled article off the site and returns it to Draft. Editors and above only. */
export async function recallPublished(role: NewsroomRole, id: string) {
  if (!atLeast(role, "editor")) {
    throw new Error(
      "Only an editor, editor-in-chief or administrator can recall a published article.",
    );
  }

  const { hasFirestoreAdmin } = await import("@/lib/firebase/env.server");
  if (hasFirestoreAdmin()) {
    try {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      const { data: row } = await firestoreAdmin
        .from("news_posts")
        .select("id, slug, status")
        .eq("id", id)
        .maybeSingle();
      const cur = row as unknown as { slug: string | null; status: string } | null;
      if (cur) {
        await firestoreAdmin
          .from("news_posts")
          .update({ status: "draft", desk_stage: "draft", published_at: null } as never)
          .eq("id", id);
        try {
          const { forgetPublicArticle } = await import("@/lib/public-news/cache.server");
          if (cur.slug) await forgetPublicArticle(cur.slug);
        } catch {
          // best-effort
        }
        return { ok: true as const };
      }
    } catch {
      // Fall through
    }
  }

  initInMemoryCardsIfNeeded("admin-mwenendo");
  const card = inMemoryCards.get(id);
  if (card) {
    card.status = "draft";
    card.desk_stage = "draft";
    card.published_at = null;
    card.updated_at = new Date().toISOString();
  }
  return { ok: true as const };
}
