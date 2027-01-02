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
  kind?: "post" | "lead";
  lead_status?: string | null;
  lead_origin?: string | null;
  needs_review?: boolean;
  last_error?: string | null;
};

export type BoardData = {
  role: NewsroomRole;
  columns: Record<BoardColumn, { total: number; cards: BoardCard[] }>;
  activeLeadCount?: number;
};

const COLS =
  "id, title, slug, status, desk_stage, priority, author_name, category, user_id, updated_at, published_at";
const PER_COLUMN = 30;

const ACTIVE_LEAD_STATUSES = [
  "discovered",
  "shortlisted",
  "researching",
  "fact_checking",
  "writing",
  "written",
  "scored",
  "needs_review",
  "failed",
  "publishing",
] as const;

type LeadRow = {
  id: string;
  title: string;
  status: string;
  priority?: number | null;
  domain?: string | null;
  topic?: string | null;
  origin?: string | null;
  needs_review?: boolean | null;
  last_error?: string | null;
  discovered_at?: string | null;
  post_id?: string | null;
};

function leadToBoardColumn(status: string): "draft" | "in_work" | "ready" | null {
  if (status === "discovered" || status === "shortlisted") return "draft";
  if (
    status === "researching" ||
    status === "fact_checking" ||
    status === "writing" ||
    status === "written" ||
    status === "scored" ||
    status === "publishing"
  ) {
    return "in_work";
  }
  if (status === "needs_review" || status === "failed") return "ready";
  return null;
}

function mergeActiveLeadsIntoColumns(
  columns: BoardData["columns"],
  leads: LeadRow[],
  existingPostIds: Set<string>,
): number {
  const addedByCol: Record<"draft" | "in_work" | "ready", BoardCard[]> = {
    draft: [],
    in_work: [],
    ready: [],
  };
  let activeLeadCount = 0;

  for (const lead of leads) {
    const col = leadToBoardColumn(lead.status);
    if (!col) continue;
    if (lead.post_id && existingPostIds.has(lead.post_id)) continue;
    activeLeadCount += 1;
    addedByCol[col].push({
      id: lead.id,
      title: lead.title || "Untitled lead",
      slug: null,
      status: lead.status,
      desk_stage: col,
      priority: lead.priority ?? null,
      author_name: lead.domain || "Pipeline",
      category: lead.topic ?? null,
      mine: false,
      updated_at: lead.discovered_at ?? null,
      published_at: null,
      kind: "lead",
      lead_status: lead.status,
      lead_origin: lead.origin ?? null,
      needs_review: Boolean(lead.needs_review),
      last_error: lead.last_error ?? null,
    });
  }

  for (const col of ["draft", "in_work", "ready"] as const) {
    const extras = addedByCol[col];
    if (!extras.length) continue;
    const merged = [...columns[col].cards, ...extras].sort((a, b) => {
      const ta = a.updated_at ? Date.parse(a.updated_at) : 0;
      const tb = b.updated_at ? Date.parse(b.updated_at) : 0;
      return tb - ta;
    });
    columns[col] = {
      total: columns[col].total + extras.length,
      cards: merged.slice(0, PER_COLUMN),
    };
  }

  return activeLeadCount;
}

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
      const toCards = (
        rows: Array<Omit<BoardCard, "mine"> & { user_id: string | null }>,
      ): BoardCard[] =>
        rows.map(({ user_id, ...r }) => ({
          ...r,
          mine: user_id === userId,
          kind: "post",
        }));

      const [pubRes, pubCountRes, schedRes, schedCountRes, readyRes, readyCountRes, draftAllRes] =
        await Promise.all([
          (() => {
            let q = firestoreAdmin.from("news_posts").select(COLS).eq("status", "published");
            if (own) q = q.eq("user_id", userId);
            return q
              .order("published_at", { ascending: false, nullsFirst: false })
              .limit(PER_COLUMN);
          })(),
          (() => {
            let q = firestoreAdmin
              .from("news_posts")
              .select("id", { count: "exact", head: true })
              .eq("status", "published");
            if (own) q = q.eq("user_id", userId);
            return q;
          })(),
          (() => {
            let q = firestoreAdmin.from("news_posts").select(COLS).eq("status", "scheduled");
            if (own) q = q.eq("user_id", userId);
            return q
              .order("published_at", { ascending: true, nullsFirst: false })
              .limit(PER_COLUMN);
          })(),
          (() => {
            let q = firestoreAdmin
              .from("news_posts")
              .select("id", { count: "exact", head: true })
              .eq("status", "scheduled");
            if (own) q = q.eq("user_id", userId);
            return q;
          })(),
          (() => {
            let q = firestoreAdmin.from("news_posts").select(COLS).eq("status", "review");
            if (own) q = q.eq("user_id", userId);
            return q.order("updated_at", { ascending: false, nullsFirst: false }).limit(PER_COLUMN);
          })(),
          (() => {
            let q = firestoreAdmin
              .from("news_posts")
              .select("id", { count: "exact", head: true })
              .eq("status", "review");
            if (own) q = q.eq("user_id", userId);
            return q;
          })(),
          (() => {
            let q = firestoreAdmin.from("news_posts").select(COLS).eq("status", "draft");
            if (own) q = q.eq("user_id", userId);
            return q.order("updated_at", { ascending: false, nullsFirst: false }).limit(300);
          })(),
        ]);

      type RawBoardRow = Omit<BoardCard, "mine"> & { user_id: string | null };
      const pubRows = (pubRes.data ?? []) as unknown as RawBoardRow[];
      const schedRows = (schedRes.data ?? []) as unknown as RawBoardRow[];
      const readyRows = (readyRes.data ?? []) as unknown as RawBoardRow[];
      const draftAllRows = (draftAllRes.data ?? []) as unknown as RawBoardRow[];

      const inWorkRows = draftAllRows.filter(
        (r) => r.desk_stage === "in_work" || r.desk_stage === "produce",
      );
      const draftRows = draftAllRows.filter(
        (r) => r.desk_stage === "draft" || !r.desk_stage || r.desk_stage === "plan",
      );

      columns.published = {
        total: pubCountRes.count ?? pubRows.length,
        cards: toCards(pubRows),
      };
      columns.scheduled = {
        total: schedCountRes.count ?? schedRows.length,
        cards: toCards(schedRows),
      };
      columns.ready = {
        total: readyCountRes.count ?? readyRows.length,
        cards: toCards(readyRows),
      };
      columns.in_work = {
        total: inWorkRows.length,
        cards: toCards(inWorkRows.slice(0, PER_COLUMN)),
      };
      columns.draft = {
        total: draftRows.length,
        cards: toCards(draftRows.slice(0, PER_COLUMN)),
      };
      let activeLeadCount = 0;
      if (!own) {
        try {
          const { data: leadRows } = await firestoreAdmin
            .from("newsroom_leads")
            .select(
              "id, title, status, priority, domain, topic, origin, needs_review, last_error, discovered_at, post_id",
            )
            .in("status", [...ACTIVE_LEAD_STATUSES])
            .order("discovered_at", { ascending: false })
            .limit(120);
          const existingPostIds = new Set<string>();
          for (const { id } of BOARD_COLUMNS) {
            for (const c of columns[id].cards) existingPostIds.add(c.id);
          }
          activeLeadCount = mergeActiveLeadsIntoColumns(
            columns,
            (leadRows ?? []) as unknown as LeadRow[],
            existingPostIds,
          );
        } catch {
          // Keep board usable even if leads collection is temporarily unavailable
        }
      }
      return { role, columns, activeLeadCount };
    } catch {
      // Fall through to memory / Firestore board
    }
  }

  // Fallback to local memory / starter data
  initInMemoryCardsIfNeeded(userId);

  const allCards = Array.from(inMemoryCards.values()).map((c) => ({
    ...c,
    kind: "post" as const,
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

  let activeLeadCount = 0;
  if (!own) {
    try {
      const { getFallbackActiveLeads } = await import("./commandcentre.functions");
      const existingPostIds = new Set<string>(allCards.map((c) => c.id));
      activeLeadCount = mergeActiveLeadsIntoColumns(
        columns,
        getFallbackActiveLeads() as LeadRow[],
        existingPostIds,
      );
    } catch {
      // Best-effort fallback merge
    }
  }

  return { role, columns, activeLeadCount };
}

export type ClearableBoardStage = "draft" | "in_work" | "ready" | "scheduled";

const STAGE_LABEL: Record<ClearableBoardStage, string> = {
  draft: "Draft",
  in_work: "In work",
  ready: "Ready",
  scheduled: "Scheduled",
};

const STAGE_LEAD_STATUSES: Partial<Record<ClearableBoardStage, string[]>> = {
  draft: ["discovered", "shortlisted"],
  in_work: ["researching", "fact_checking", "writing", "written", "scored", "publishing"],
  ready: ["needs_review", "failed"],
};

class BoardRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BoardRuleError";
  }
}

/** Moves an article between Draft, In work, Ready, and back from Scheduled. Published articles must be recalled. */
export async function moveCard(
  userId: string,
  role: NewsroomRole,
  id: string,
  to: "draft" | "in_work" | "ready",
  kind?: "post" | "lead",
) {
  const staff = atLeast(role, "editor");

  if (kind === "lead") {
    if (!staff) {
      throw new Error("Only an editor, editor-in-chief or administrator can move pipeline leads.");
    }
    if (to === "ready") {
      throw new Error("Pipeline leads can only be returned to In work or Draft.");
    }
    const { hasFirestoreAdmin } = await import("@/lib/firebase/env.server");
    if (hasFirestoreAdmin()) {
      try {
        const { firestoreAdmin } = await import("@/lib/firebase/db.server");
        const nextStatus = to === "draft" ? "shortlisted" : "writing";
        await firestoreAdmin
          .from("newsroom_leads")
          .update({
            status: nextStatus,
            needs_review: false,
            last_error: null,
          } as never)
          .eq("id", id);
        await firestoreAdmin.from("newsroom_events").insert([
          {
            lead_id: id,
            stage: "human",
            level: "info",
            message: `Editor action: returned lead to ${to === "draft" ? "Draft" : "In work"} on board`,
            payload: { by: userId } as never,
          },
        ] as never);
        return { ok: true as const, column: to };
      } catch (e) {
        if (e instanceof BoardRuleError) throw e;
        // Fall through to memory
      }
    }
    try {
      const { moveFallbackLeadBack } = await import("./commandcentre.functions");
      moveFallbackLeadBack(id, to, userId);
    } catch {
      // Best-effort fallback update
    }
    return { ok: true as const, column: to };
  }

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
        if (!staff && cur.user_id !== userId) {
          throw new BoardRuleError("You can only move your own articles.");
        }
        if (cur.status === "published") {
          throw new BoardRuleError("Published articles must be recalled instead of moved.");
        }
        if (!staff && (cur.status === "scheduled" || cur.status === "review")) {
          throw new BoardRuleError(
            "Only an editor, editor-in-chief or administrator can return articles from Ready or Scheduled.",
          );
        }
        const patch =
          to === "ready"
            ? { status: "review", desk_stage: "ready", published_at: null }
            : { status: "draft", desk_stage: to, published_at: null };
        await firestoreAdmin
          .from("news_posts")
          .update(patch as never)
          .eq("id", id);
        return { ok: true as const, column: to };
      }
    } catch (e) {
      if (e instanceof BoardRuleError) throw e;
      // Fall through to memory
    }
  }

  initInMemoryCardsIfNeeded(userId);
  const card = inMemoryCards.get(id);
  if (card) {
    if (!staff && card.user_id !== userId) {
      throw new Error("You can only move your own articles.");
    }
    if (card.status === "published") {
      throw new Error("Published articles must be recalled instead of moved.");
    }
    if (!staff && (card.status === "scheduled" || card.status === "review")) {
      throw new Error(
        "Only an editor, editor-in-chief or administrator can return articles from Ready or Scheduled.",
      );
    }
    if (to === "ready") {
      card.status = "review";
      card.desk_stage = "ready";
      card.published_at = null;
    } else {
      card.status = "draft";
      card.desk_stage = to;
      card.published_at = null;
    }
    card.updated_at = new Date().toISOString();
  }
  return { ok: true as const, column: to };
}

/** Deletes an article that is still in the Draft column. A writer may remove only their own. */
export async function removeDraft(userId: string, role: NewsroomRole, id: string) {
  const staff = atLeast(role, "editor");
  const { hasFirestoreAdmin } = await import("@/lib/firebase/env.server");
  if (hasFirestoreAdmin()) {
    try {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      let q = firestoreAdmin.from("news_posts").delete().eq("id", id).eq("status", "draft");
      if (!staff) q = q.eq("user_id", userId);
      await q;
      return { ok: true as const };
    } catch {
      // Fall through
    }
  }

  initInMemoryCardsIfNeeded(userId);
  const card = inMemoryCards.get(id);
  if (card && !staff && card.user_id !== userId) {
    throw new Error("You can only remove your own drafts.");
  }
  inMemoryCards.delete(id);
  return { ok: true as const };
}

function cardMatchesStage(card: BoardCard, stage: ClearableBoardStage): boolean {
  if (stage === "scheduled") return card.status === "scheduled";
  if (stage === "ready") return card.status === "review" || card.desk_stage === "ready";
  if (stage === "in_work") {
    return (
      card.status === "draft" && (card.desk_stage === "in_work" || card.desk_stage === "produce")
    );
  }
  return (
    card.status === "draft" &&
    (card.desk_stage === "draft" || !card.desk_stage || card.desk_stage === "plan")
  );
}

/** Clears all items in Draft, In work, Ready, or Scheduled (articles deleted, stage leads archived). */
export async function clearBoardStage(
  userId: string,
  role: NewsroomRole,
  stage: ClearableBoardStage,
  onlyMine: boolean,
): Promise<{ ok: true; clearedPosts: number; archivedLeads: number; cleared: number }> {
  const staff = atLeast(role, "editor");
  if (!staff && (stage === "ready" || stage === "scheduled")) {
    throw new Error(
      `Only an editor, editor-in-chief or administrator can clear the ${STAGE_LABEL[stage]} stage.`,
    );
  }
  const own = onlyMine || !staff;
  const leadStatuses = STAGE_LEAD_STATUSES[stage];
  const { hasFirestoreAdmin } = await import("@/lib/firebase/env.server");

  if (hasFirestoreAdmin()) {
    try {
      const { firestoreAdmin } = await import("@/lib/firebase/db.server");
      let postDel = firestoreAdmin.from("news_posts").delete();
      if (stage === "scheduled") {
        postDel = postDel.eq("status", "scheduled");
      } else if (stage === "ready") {
        postDel = postDel.eq("status", "review");
      } else {
        postDel = postDel.eq("status", "draft").eq("desk_stage" as never, stage as never);
      }
      if (own) postDel = postDel.eq("user_id", userId);
      const { data: deletedRows, error: postErr } = await postDel.select("id");
      if (postErr) throw new Error(postErr.message);
      const clearedPosts = Array.isArray(deletedRows) ? deletedRows.length : 0;

      let archivedLeads = 0;
      if (!own && leadStatuses && leadStatuses.length > 0) {
        const { data: leadRows, error: leadErr } = await firestoreAdmin
          .from("newsroom_leads")
          .update({
            status: "archived",
            needs_review: false,
            review_hold_until: null,
            write_deadline_at: null,
            last_error: null,
          } as never)
          .in("status", leadStatuses)
          .select("id");
        if (leadErr) throw new Error(leadErr.message);
        const ids = ((leadRows ?? []) as Array<{ id: string }>).map((r) => r.id);
        archivedLeads = ids.length;
        if (ids.length) {
          await firestoreAdmin.from("newsroom_events").insert(
            ids.map((leadId) => ({
              lead_id: leadId,
              stage: "human",
              level: "info",
              message: `Editor action: clear ${STAGE_LABEL[stage]} column on board (archived)`,
              payload: { by: userId } as never,
            })) as never,
          );
        }
      }

      return {
        ok: true as const,
        clearedPosts,
        archivedLeads,
        cleared: clearedPosts + archivedLeads,
      };
    } catch {
      // Fall through to in-memory board when Firestore is unavailable in local fallback
    }
  }

  initInMemoryCardsIfNeeded(userId);
  let clearedPosts = 0;
  for (const [id, card] of inMemoryCards.entries()) {
    if (!cardMatchesStage(card, stage)) continue;
    if (own && card.user_id !== userId) continue;
    inMemoryCards.delete(id);
    clearedPosts += 1;
  }

  let archivedLeads = 0;
  if (!own && stage !== "scheduled") {
    try {
      const { clearFallbackStageLeads } = await import("./commandcentre.functions");
      archivedLeads = clearFallbackStageLeads(stage, userId);
    } catch {
      // Best-effort fallback lead cleanup
    }
  }

  return {
    ok: true as const,
    clearedPosts,
    archivedLeads,
    cleared: clearedPosts + archivedLeads,
  };
}

/** Clears all items in the Draft column (draft articles + Draft-stage pipeline leads). */
export async function clearDraftColumn(
  userId: string,
  role: NewsroomRole,
  onlyMine: boolean,
): Promise<{ ok: true; clearedPosts: number; archivedLeads: number; cleared: number }> {
  return clearBoardStage(userId, role, "draft", onlyMine);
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
