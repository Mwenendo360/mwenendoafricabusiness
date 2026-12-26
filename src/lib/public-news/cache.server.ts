import { FRESH_MS, RETAIN_MS, LIVE_TIMEOUT_MS, RETRY_MS } from "./cache-policy";

/** How long a server trusts its own copy before checking the shared store. */
const RECHECK_MS = 30_000;

export type SavedValue<T> = { savedAt: number; value: T };
export type CacheStore = {
  read(key: string): Promise<SavedValue<unknown> | undefined>;
  write(key: string, value: SavedValue<unknown>): Promise<void>;
  /** Present when the store is shared between servers and can drop a copy. */
  remove?(key: string): Promise<void>;
};
export type CacheResult<T> = {
  value: T;
  source: "live" | "fresh" | "stale" | "snapshot" | "unavailable";
};

/** Storage is independent of the newsroom DB. Cache API is local and evictable,
 * so explicit timestamps, stale fallback and a bundled snapshot are required.
 * Cloudflare does NOT implement stale-if-error on cache.match/put. */
export function edgeStore(): CacheStore {
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const url = (key: string) =>
    new Request(`https://mwenendoafrica.business/__public_snapshot/v1/${encodeURIComponent(key)}`);
  if (!cache) return { read: async () => undefined, write: async () => {} };
  return {
    async remove(key) {
      await cache.delete(url(key));
    },
    async read(key) {
      const response = await cache.match(url(key));
      return response ? ((await response.json()) as SavedValue<unknown>) : undefined;
    },
    async write(key, saved) {
      await cache.put(
        url(key),
        Response.json(saved, {
          headers: { "cache-control": `public, max-age=${RETAIN_MS / 1000}` },
        }),
      );
    },
  };
}

export function createPublicCache(options: {
  store: CacheStore;
  now?: () => number;
  freshMs?: number;
  timeoutMs?: number;
  maxEntries?: number;
}) {
  const memory = new Map<string, SavedValue<unknown>>();
  const pending = new Map<string, Promise<CacheResult<unknown>>>();
  const now = options.now ?? Date.now;
  let retryAt = 0;
  const remember = (key: string, saved: SavedValue<unknown>) => {
    memory.delete(key);
    memory.set(key, saved);
    if (memory.size > (options.maxEntries ?? 500)) {
      const first = memory.keys().next().value;
      if (first !== undefined) memory.delete(first);
    }
  };
  const timeout = async <T>(operation: Promise<T>, ms: number): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Public read timed out")), ms);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  return {
    async read<T>(
      key: string,
      live: (signal: AbortSignal) => Promise<T>,
      fallback: () => T | undefined,
      empty: () => T,
    ): Promise<CacheResult<T>> {
      const work = pending.get(key);
      if (work) return (await work) as CacheResult<T>;
      const run = async (): Promise<CacheResult<T>> => {
        let saved = memory.get(key) as SavedValue<T> | undefined;
        // Another server may have dropped this copy after an edit: a copy held
        // here for a while is confirmed against the shared store before reuse.
        let dropped = false;
        if (!saved || (options.store.remove && now() - saved.savedAt > RECHECK_MS)) {
          try {
            const shared = (await timeout(options.store.read(key), 300)) as
              SavedValue<T> | undefined;
            if (shared) {
              saved = shared;
              remember(key, shared);
            } else dropped = saved !== undefined;
          } catch {
            /* cache outage must not block the news */
          }
        }
        if (saved && now() - saved.savedAt > RETAIN_MS) saved = undefined;
        if (saved && !dropped && now() - saved.savedAt < (options.freshMs ?? FRESH_MS))
          return { value: saved.value, source: "fresh" };
        const recover = (): CacheResult<T> => {
          if (saved) return { value: saved.value, source: "stale" };
          const snapshot = fallback();
          return snapshot !== undefined
            ? { value: snapshot, source: "snapshot" }
            : { value: empty(), source: "unavailable" };
        };
        if (now() < retryAt) return recover();
        const controller = new AbortController();
        try {
          const value = await timeout(
            live(controller.signal),
            options.timeoutMs ?? LIVE_TIMEOUT_MS,
          );
          const next = { savedAt: now(), value };
          remember(key, next);
          try {
            await timeout(options.store.write(key, next), 300);
          } catch {
            /* memory copy remains available */
          }
          retryAt = 0;
          return { value, source: "live" };
        } catch {
          controller.abort();
          retryAt = now() + RETRY_MS;
          return recover();
        }
      };
      const promise = run();
      pending.set(key, promise as Promise<CacheResult<unknown>>);
      try {
        return await promise;
      } finally {
        pending.delete(key);
      }
    },
    /** Drops the saved copy so the next read fetches the edited version. */
    async forget(key: string): Promise<void> {
      memory.delete(key);
      try {
        await timeout(options.store.remove?.(key) ?? Promise.resolve(), 300);
      } catch {
        /* the copy expires on its own */
      }
    },
    /** Clears all cached entries in memory and clears the retry timer. */
    clear(): void {
      memory.clear();
      retryAt = 0;
    },
  };
}

export const publicNewsCache = createPublicCache({ store: edgeStore() });

/** Call after any change to a published article so readers get the new version. */
export async function forgetPublicArticle(slug: string | null | undefined): Promise<void> {
  if (slug) await publicNewsCache.forget(`article:${slug}`);
}

/** Clears the entire public news in-memory cache after bulk article operations. */
export function clearPublicNewsCache(): void {
  publicNewsCache.clear();
}
