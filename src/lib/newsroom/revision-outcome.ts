/**
 * Classifies what actually happened to a revise_article write. In Assisted
 * mode the database gate reverts live fields and stores the proposal as a
 * pending version, while the parent row stays "published". This keeps the
 * two statuses separate so a held revision is never reported as published.
 */
export type RevisionStatus = "published" | "pending_approval" | "saved_unpublished";

const MATERIAL = ["title", "excerpt", "body", "cover_image_url"] as const;

export function classifyRevision(args: {
  parentStatus: string;
  patch: Record<string, unknown>;
  saved: Record<string, unknown>;
}): { revisionStatus: RevisionStatus; liveChanged: boolean; heldFields: string[] } {
  const heldFields = MATERIAL.filter(
    (k) => k in args.patch && (args.patch[k] ?? null) !== (args.saved[k] ?? null),
  );
  if (args.parentStatus !== "published") {
    return { revisionStatus: "saved_unpublished", liveChanged: false, heldFields };
  }
  if (heldFields.length)
    return { revisionStatus: "pending_approval", liveChanged: false, heldFields };
  return { revisionStatus: "published", liveChanged: true, heldFields };
}
