// The Picture Post queue and the video queue each receive every published
// story on their own. Browser-safe: no database access here.

export type QueueKind = "picture" | "video";

type QueueRef = { post_id: string | null; post_kind?: string | null };

const kindOf = (ref: QueueRef): string => ref.post_kind ?? "picture";

/**
 * An editor's deletion only counts in the queue it was made in. Deletions
 * recorded before the queues were separated carry no kind and belong to the
 * Picture Post queue.
 */
export function deletionCovers(kind: QueueKind, deletedKind: string | null | undefined): boolean {
  return kind === "video" ? deletedKind === "video" : deletedKind !== "video";
}

/** Published stories one queue has not received yet, whatever the other queue holds. */
export function storiesMissingFromQueue<T extends { id: string }>(
  kind: QueueKind,
  stories: T[],
  queued: QueueRef[],
  deleted: QueueRef[],
): T[] {
  const have = new Set(queued.filter((r) => kindOf(r) === kind).map((r) => r.post_id));
  const removed = new Set(
    deleted.filter((r) => deletionCovers(kind, r.post_kind)).map((r) => r.post_id),
  );
  return stories.filter((s) => !have.has(s.id) && !removed.has(s.id));
}
