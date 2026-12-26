// Mwenendo Billionaire Index: reading the public ranking and keeping our copy.
import {
  pickAfricans,
  type BillionaireIndexResult,
  type IndexEntry,
  type IndexRegion,
} from "./billionaire-index";

const FORBES_FEED =
  "https://www.forbes.com/forbesapi/person/rtb/0/position/true.json?fields=rank,uri,personName,finalWorth,estWorthPrev,countryOfCitizenship,source,industries,timestamp";

/** A short or thin answer is treated as a failed read, so it can never empty the index. */
const MIN_WORLD_ROWS = 500;
const MIN_AFRICAN_ROWS = 10;

async function fetchForbesList(): Promise<unknown[]> {
  const res = await fetch(FORBES_FEED, {
    headers: {
      accept: "application/json",
      "user-agent": "Mozilla/5.0 (compatible; MwenendoIndex/1.0; +https://mwenendoafrica.business)",
    },
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`Ranking answered ${res.status}`);
  const body = (await res.json()) as { personList?: { personsLists?: unknown } };
  const list = body.personList?.personsLists;
  if (!Array.isArray(list) || list.length < MIN_WORLD_ROWS)
    throw new Error("Ranking came back incomplete");
  return list;
}

/** Pulls the latest ranking and replaces our copy. A failed or thin read leaves the previous figures in place. */
export async function refreshBillionaireIndex(): Promise<{ count: number }> {
  const entries = pickAfricans(await fetchForbesList());
  if (entries.length < MIN_AFRICAN_ROWS) throw new Error("Too few African names in the ranking");
  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  const now = new Date().toISOString();
  const { error } = await firestoreAdmin.from("billionaire_index").upsert(
    entries.map((e) => ({
      slug: e.slug,
      name: e.name,
      country: e.country,
      region: e.region,
      africa_rank: e.africaRank,
      world_rank: e.worldRank,
      net_worth_musd: e.netWorthMusd,
      prev_worth_musd: e.prevWorthMusd,
      wealth_source: e.wealthSource,
      industry: e.industry,
      data_source: "forbes",
      source_updated_at: e.sourceUpdatedAt,
      updated_at: now,
    })),
    { onConflict: "slug" },
  );
  if (error) throw new Error(error.message);
  // Names that have left the ranking leave the index too.
  const keep = entries.map((e) => e.slug);
  const gone = await firestoreAdmin
    .from("billionaire_index")
    .delete()
    .eq("data_source", "forbes")
    .not("slug", "in", keep);
  if (gone.error) throw new Error(gone.error.message);
  dbResultCache = null;
  dbQuotaBackoffUntil = 0;
  return { count: entries.length };
}

const COLUMNS =
  "slug, name, country, region, africa_rank, world_rank, net_worth_musd, prev_worth_musd, wealth_source, industry, source_updated_at, updated_at";

const DB_CACHE_TTL_MS = 5 * 60 * 1000;
const DB_QUOTA_BACKOFF_MS = 5 * 60 * 1000;
const FALLBACK_TTL_MS = 15 * 60 * 1000;

let dbResultCache: { at: number; result: BillionaireIndexResult } | null = null;
let liveFallbackCache: { at: number; result: BillionaireIndexResult } | null = null;
let liveFallbackInFlight: Promise<BillionaireIndexResult | null> | null = null;
let dbQuotaBackoffUntil = 0;
let lastFallbackWarnAt = 0;

export function resetBillionaireIndexCacheForTests(): void {
  dbResultCache = null;
  liveFallbackCache = null;
  liveFallbackInFlight = null;
  dbQuotaBackoffUntil = 0;
  lastFallbackWarnAt = 0;
}

function isQuotaError(err: { code?: string; message?: string } | unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; message?: string };
  if (e.code === "429") return true;
  const msg = e.message ?? "";
  return /\b429\b|RESOURCE_EXHAUSTED|Quota exceeded/i.test(msg);
}

async function readLivePublicFallback(): Promise<BillionaireIndexResult | null> {
  if (liveFallbackCache && Date.now() - liveFallbackCache.at < FALLBACK_TTL_MS) {
    return liveFallbackCache.result;
  }
  if (liveFallbackInFlight) return liveFallbackInFlight;

  liveFallbackInFlight = (async () => {
    try {
      const entries = pickAfricans(await fetchForbesList());
      if (entries.length >= MIN_AFRICAN_ROWS) {
        const updatedAt = entries[0]?.sourceUpdatedAt ?? new Date().toISOString();
        const result: BillionaireIndexResult = { entries, updatedAt, unavailable: false };
        liveFallbackCache = { at: Date.now(), result };
        return result;
      }
    } catch (err) {
      if (Date.now() - lastFallbackWarnAt > 60_000) {
        lastFallbackWarnAt = Date.now();
        console.warn(
          "[billionaire-index] live feed fallback failed:",
          err instanceof Error ? err.message : String(err),
        );
      }
    } finally {
      liveFallbackInFlight = null;
    }
    return liveFallbackCache?.result ?? null;
  })();

  return liveFallbackInFlight;
}

/** The index as readers see it. Caches DB reads and degrades cleanly on 429 quota limits. */
export async function readBillionaireIndex(): Promise<BillionaireIndexResult> {
  const now = Date.now();
  if (dbResultCache && now - dbResultCache.at < DB_CACHE_TTL_MS) {
    return dbResultCache.result;
  }

  const { hasFirestoreAdmin } = await import("@/lib/firebase/env.server");
  if (hasFirestoreAdmin() && now >= dbQuotaBackoffUntil) {
    try {
      const { firestoreAdmin, isFirestoreQuotaCooldownActive } =
        await import("@/lib/firebase/db.server");
      if (!isFirestoreQuotaCooldownActive()) {
        const { data, error } = await firestoreAdmin
          .from("billionaire_index")
          .select(COLUMNS)
          .order("africa_rank", { ascending: true })
          .limit(200);
        if (error) {
          if (isQuotaError(error)) {
            dbQuotaBackoffUntil = Date.now() + DB_QUOTA_BACKOFF_MS;
          } else {
            throw new Error(error.message);
          }
        } else {
          let updatedAt: string | null = null;
          const entries: IndexEntry[] = (data ?? []).map((r) => {
            if (!updatedAt || r.updated_at > updatedAt) updatedAt = r.updated_at;
            return {
              slug: r.slug,
              name: r.name,
              country: r.country,
              region: r.region as IndexRegion,
              africaRank: r.africa_rank,
              worldRank: r.world_rank,
              netWorthMusd: Number(r.net_worth_musd),
              prevWorthMusd: r.prev_worth_musd === null ? null : Number(r.prev_worth_musd),
              wealthSource: r.wealth_source,
              industry: r.industry,
              sourceUpdatedAt: r.source_updated_at,
            };
          });
          if (entries.length > 0) {
            const result: BillionaireIndexResult = { entries, updatedAt, unavailable: false };
            dbResultCache = { at: Date.now(), result };
            return result;
          }
        }
      }
    } catch (e) {
      if (isQuotaError(e) || /\b429\b|RESOURCE_EXHAUSTED|Quota exceeded/i.test(String(e))) {
        dbQuotaBackoffUntil = Date.now() + DB_QUOTA_BACKOFF_MS;
      } else if (Date.now() - lastFallbackWarnAt > 60_000) {
        lastFallbackWarnAt = Date.now();
        console.warn(
          "[billionaire-index] db read failed, falling back to live feed:",
          e instanceof Error ? e.message.slice(0, 120) : String(e).slice(0, 120),
        );
      }
    }
  }

  if (dbResultCache?.result) {
    return dbResultCache.result;
  }

  const live = await readLivePublicFallback();
  if (live) return live;
  return { entries: [], updatedAt: null, unavailable: true };
}
