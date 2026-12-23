// Front-page rules shared by the public page and the newsroom rotation.
// Browser-safe: no server imports.

/** Hours a story may hold Breaking, counted from its publication. */
export const BREAKING_WINDOW_HOURS = 12;

/** True while a story is still inside its Breaking window. */
export function breakingLive(
  p: { published_at?: string | null },
  now: number = Date.now(),
): boolean {
  const at = p.published_at ? Date.parse(p.published_at) : NaN;
  if (!Number.isFinite(at)) return false;
  const age = now - at;
  return age >= 0 && age <= BREAKING_WINDOW_HOURS * 3_600_000;
}

export type Shelf<T> = { key: string; items: T[]; take: number };

/**
 * Fill the front-page shelves in order so no story is shown twice: a story
 * already used higher up (the lead, the stories beside it, the trending list
 * or an earlier shelf) is skipped and the next one takes its place.
 */
export function planShelves<T extends { id: string }>(
  taken: Array<T | null | undefined>,
  shelves: Shelf<T>[],
): Record<string, T[]> {
  const seen = new Set<string>();
  for (const p of taken) if (p) seen.add(p.id);
  const out: Record<string, T[]> = {};
  for (const shelf of shelves) {
    const picked: T[] = [];
    for (const p of shelf.items) {
      if (picked.length >= shelf.take) break;
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      picked.push(p);
    }
    out[shelf.key] = picked;
  }
  return out;
}
