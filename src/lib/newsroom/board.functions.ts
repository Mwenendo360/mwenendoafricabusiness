import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { newsroomRoleOf } from "./admin.server";
import {
  clearBoardStage,
  clearDraftColumn,
  loadBoard,
  moveCard,
  recallPublished,
  removeDraft,
} from "./board.server";
import { loadRegistry } from "./registry.server";

/** The signed-in person's newsroom role, or null when they have none. */
export const getMyNewsroomRole = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => ({
    role: (await newsroomRoleOf(context.userId, context.claims, context.db)) ?? null,
  }));

export const getBoard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ onlyMine: z.boolean().default(false) }).parse(d ?? {}))
  .handler(async ({ context, data }) => {
    const role = await newsroomRoleOf(context.userId, context.claims, context.db);
    if (!role) throw new Error("You need a newsroom role to see the board. Ask the administrator.");
    return loadBoard(context.userId, role, data.onlyMine, context.db);
  });

export const moveBoardCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().min(1),
        to: z.enum(["draft", "in_work", "ready"]),
        kind: z.enum(["post", "lead"]).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const role = await newsroomRoleOf(context.userId, context.claims, context.db);
    if (!role) throw new Error("You need a newsroom role to move articles.");
    return moveCard(context.userId, role, data.id, data.to, data.kind);
  });

export const removeBoardDraft = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const role = await newsroomRoleOf(context.userId, context.claims, context.db);
    if (!role) throw new Error("You need a newsroom role to remove articles.");
    return removeDraft(context.userId, role, data.id, context.db);
  });

export const clearBoardDrafts = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ onlyMine: z.boolean().default(false) }).parse(d ?? {}))
  .handler(async ({ context, data }) => {
    const role = await newsroomRoleOf(context.userId, context.claims, context.db);
    if (!role) throw new Error("You need a newsroom role to clear drafts.");
    return clearDraftColumn(context.userId, role, data.onlyMine);
  });

export const clearBoardColumn = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        stage: z.enum(["draft", "in_work", "ready", "scheduled"]),
        onlyMine: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const role = await newsroomRoleOf(context.userId, context.claims, context.db);
    if (!role) throw new Error("You need a newsroom role to clear board stages.");
    return clearBoardStage(context.userId, role, data.stage, data.onlyMine);
  });

export const recallBoardArticle = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const role = await newsroomRoleOf(context.userId, context.claims, context.db);
    if (!role) throw new Error("You need a newsroom role to recall articles.");
    return recallPublished(role, data.id, context.db);
  });

export const getArticleRegistry = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        q: z.string().max(120).default(""),
        stage: z
          .enum(["all", "draft", "in_work", "ready", "scheduled", "published"])
          .default("all"),
        pillar: z.string().max(60).default(""),
        onlyMine: z.boolean().default(false),
        page: z.number().int().min(0).max(100000).default(0),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    const role = await newsroomRoleOf(context.userId, context.claims, context.db);
    if (!role)
      throw new Error("You need a newsroom role to see the articles. Ask the administrator.");
    return loadRegistry(context.userId, role, data, context.db);
  });
