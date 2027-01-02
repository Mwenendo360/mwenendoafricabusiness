import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import firebaseConfig from "../../../firebase-applet-config.json";

const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId || "(default)";
const STORAGE_BUCKET = firebaseConfig.storageBucket;

const FIRESTORE_ROOT = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents`;
const FIRESTORE_BASE = FIRESTORE_ROOT;
const STORAGE_UPLOAD_BASE = `https://firebasestorage.googleapis.com/v0/b/${STORAGE_BUCKET}/o`;

const TIMESTAMP_FIELDS = new Set([
  "created_at_ts",
  "updated_at_ts",
  "createdAt",
  "updatedAt",
  "savedAt",
]);

function collectionForTable(table: string): string {
  switch (table) {
    case "news_posts":
      return "articles";
    case "newsletter_subscribers":
      return "subscribers";
    default:
      return table;
  }
}

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

type FirestoreDocument = {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
};

export function toFirestoreValue(val: unknown, key?: string): FirestoreValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === "string") {
    if (key && TIMESTAMP_FIELDS.has(key) && /^\d{4}-\d{2}-\d{2}T/.test(val)) {
      return { timestampValue: val };
    }
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === "object") {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v, k);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(v: FirestoreValue | undefined): unknown {
  if (!v) return null;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("stringValue" in v) return v.stringValue;
  if ("arrayValue" in v) {
    return (v.arrayValue.values ?? []).map((item) => fromFirestoreValue(item));
  }
  if ("mapValue" in v) {
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(v.mapValue.fields ?? {})) {
      out[k] = fromFirestoreValue(fv);
    }
    return out;
  }
  return null;
}

function docToRow(doc: FirestoreDocument, table: string): Record<string, unknown> {
  const id = doc.name.split("/").pop() ?? "";
  const row: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    row[k] = fromFirestoreValue(v);
  }
  if (!row["created_at"] && (row["created_at_ts"] || doc.createTime)) {
    row["created_at"] = row["created_at_ts"] ?? doc.createTime;
  }
  if (!row["updated_at"] && (row["updated_at_ts"] || doc.updateTime)) {
    row["updated_at"] = row["updated_at_ts"] ?? doc.updateTime;
  }
  if (table === "news_posts") {
    row["visibility"] = row["visibility"] ?? "public";
    row["status"] = row["status"] ?? "draft";
    row["desk_stage"] =
      row["desk_stage"] ?? (row["status"] === "published" ? "published" : "draft");
    row["surfaces"] = Array.isArray(row["surfaces"]) ? row["surfaces"] : ["news"];
    row["tags"] = Array.isArray(row["tags"]) ? row["tags"] : [];
    row["geographies"] = Array.isArray(row["geographies"]) ? row["geographies"] : [];
    row["placements"] = Array.isArray(row["placements"]) ? row["placements"] : [];
    row["extra_categories"] = Array.isArray(row["extra_categories"]) ? row["extra_categories"] : [];
    row["sectors"] = Array.isArray(row["sectors"]) ? row["sectors"] : [];
  }
  return row;
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
  return cleaned || randomUUID();
}

const QUOTA_COOLDOWN_MS = 120_000;
const PUBLIC_TTL_MS = 300_000;
const PUBLIC_ARTICLES_TTL_MS = 120_000;
const AUTH_ARTICLES_TTL_MS = 60_000;
const SEMI_STATIC_AUTH_TTL_MS = 600_000;
const DEFAULT_TTL_MS = 60_000;
const SOURCE_REGISTRY_TTL_MS = 30 * 60_000;
const SOURCE_REGISTRY_STALE_MAX_AGE_MS = 24 * 60 * 60_000;
const STALE_BACKUP_MAX_AGE_MS = 4 * 60 * 60_000;
const MISSING_INDEX_TTL_MS = 30 * 60_000;
const MAX_CACHE_ENTRIES = 400;

const SOURCE_REGISTRY_COLLECTIONS = new Set([
  "newsroom_sources",
  "newsroom_source_feeds",
  "newsroom_social_accounts",
]);

const SEMI_STATIC_COLLECTIONS = new Set([
  "billionaire_index",
  "newsroom_settings",
  "site_settings",
  "app_settings",
  "tv_featured",
  "tv_uploads",
  "ready_video_uploads",
  "short_links",
  "news_slug_redirects",
  "podcast_episodes",
  "market_charts",
  "newsroom_data_cards",
  "user_roles",
  "credit_packages",
  "newsroom_sources",
  "newsroom_source_feeds",
  "newsroom_social_accounts",
  "newsroom_whatsapp_destinations",
]);

type DbError = { message: string; code?: string };
type CachedDocsEntry = {
  collection: string;
  docs: FirestoreDocument[];
  fetchedAt: number;
  expiresAt: number;
};
type CachedSingleDocEntry = {
  collection: string;
  doc: FirestoreDocument | null;
  fetchedAt: number;
  expiresAt: number;
};
type CachedCountEntry = {
  collection: string;
  count: number;
  fetchedAt: number;
  expiresAt: number;
};

const COLLECTION_READ_CACHE = new Map<string, CachedDocsEntry>();
const STALE_BACKUP_CACHE = new Map<string, CachedDocsEntry>();
const IN_FLIGHT_READS = new Map<
  string,
  Promise<{ docs: FirestoreDocument[]; error: DbError | null }>
>();

const DOC_READ_CACHE = new Map<string, CachedSingleDocEntry>();
const STALE_DOC_BACKUP_CACHE = new Map<string, CachedSingleDocEntry>();
const IN_FLIGHT_DOC_READS = new Map<
  string,
  Promise<{ doc: FirestoreDocument | null; error: DbError | null }>
>();

const COUNT_CACHE = new Map<string, CachedCountEntry>();
const IN_FLIGHT_COUNTS = new Map<
  string,
  Promise<{ count: number | null; error: DbError | null; unsupported?: boolean }>
>();

const MISSING_INDEX_COMBOS = new Map<string, number>();

let firestoreQuotaCooldownUntil = 0;

export function isFirestoreQuotaCooldownActive(): boolean {
  return Date.now() < firestoreQuotaCooldownUntil;
}

export function resetFirestoreCacheForTests(): void {
  COLLECTION_READ_CACHE.clear();
  STALE_BACKUP_CACHE.clear();
  IN_FLIGHT_READS.clear();
  DOC_READ_CACHE.clear();
  STALE_DOC_BACKUP_CACHE.clear();
  IN_FLIGHT_DOC_READS.clear();
  COUNT_CACHE.clear();
  IN_FLIGHT_COUNTS.clear();
  MISSING_INDEX_COMBOS.clear();
  firestoreQuotaCooldownUntil = 0;
}

function isKnownMissingIndex(sig: string): boolean {
  const expiresAt = MISSING_INDEX_COMBOS.get(sig);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    MISSING_INDEX_COMBOS.delete(sig);
    return false;
  }
  return true;
}

function markMissingIndex(sig: string): void {
  MISSING_INDEX_COMBOS.set(sig, Date.now() + MISSING_INDEX_TTL_MS);
  if (MISSING_INDEX_COMBOS.size > MAX_CACHE_ENTRIES) {
    const oldest = MISSING_INDEX_COMBOS.keys().next().value;
    if (oldest !== undefined) MISSING_INDEX_COMBOS.delete(oldest);
  }
}

function isQuotaExhaustedResponse(status: number, body: string): boolean {
  return status === 429 || /RESOURCE_EXHAUSTED|Quota exceeded/i.test(body);
}

function triggerQuotaCooldown(): void {
  firestoreQuotaCooldownUntil = Math.max(
    firestoreQuotaCooldownUntil,
    Date.now() + QUOTA_COOLDOWN_MS,
  );
}

function scopeForToken(idToken?: string | null, ownerId?: string | null): string {
  if (!idToken) return "anon";
  if (ownerId) return `uid:${ownerId}`;
  return `tok:${createHash("sha256").update(idToken).digest("hex").slice(0, 16)}`;
}

function ttlForCollection(collection: string, hasAuth: boolean): number {
  if (SOURCE_REGISTRY_COLLECTIONS.has(collection)) {
    return SOURCE_REGISTRY_TTL_MS;
  }
  if (collection === "articles") {
    return hasAuth ? AUTH_ARTICLES_TTL_MS : PUBLIC_ARTICLES_TTL_MS;
  }
  if (SEMI_STATIC_COLLECTIONS.has(collection)) {
    return hasAuth ? SEMI_STATIC_AUTH_TTL_MS : PUBLIC_TTL_MS;
  }
  return DEFAULT_TTL_MS;
}

function setBoundedCacheEntry<T>(map: Map<string, T>, key: string, entry: T): void {
  if (map.has(key)) map.delete(key);
  map.set(key, entry);
  while (map.size > MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function invalidateCollectionCache(collection: string): void {
  for (const [k, v] of COLLECTION_READ_CACHE.entries()) {
    if (v.collection === collection) COLLECTION_READ_CACHE.delete(k);
  }
  for (const [k, v] of DOC_READ_CACHE.entries()) {
    if (v.collection === collection) DOC_READ_CACHE.delete(k);
  }
  for (const [k, v] of COUNT_CACHE.entries()) {
    if (v.collection === collection) COUNT_CACHE.delete(k);
  }
}

export function invalidateArticlesCache(): void {
  invalidateCollectionCache("articles");
  invalidateCollectionCache("news_slug_redirects");
  invalidateCollectionCache("newsroom_leads");
  invalidateCollectionCache("news_stories");
}

function getStaleBackupDocs(key: string): FirestoreDocument[] | null {
  const entry = STALE_BACKUP_CACHE.get(key);
  if (!entry) return null;
  const maxAge = SOURCE_REGISTRY_COLLECTIONS.has(entry.collection)
    ? SOURCE_REGISTRY_STALE_MAX_AGE_MS
    : STALE_BACKUP_MAX_AGE_MS;
  if (Date.now() - entry.fetchedAt > maxAge) {
    STALE_BACKUP_CACHE.delete(key);
    return null;
  }
  return entry.docs;
}

function getStaleBackupSingleDoc(key: string): FirestoreDocument | null | undefined {
  const entry = STALE_DOC_BACKUP_CACHE.get(key);
  if (!entry) return undefined;
  const maxAge = SOURCE_REGISTRY_COLLECTIONS.has(entry.collection)
    ? SOURCE_REGISTRY_STALE_MAX_AGE_MS
    : STALE_BACKUP_MAX_AGE_MS;
  if (Date.now() - entry.fetchedAt > maxAge) {
    STALE_DOC_BACKUP_CACHE.delete(key);
    return undefined;
  }
  return entry.doc;
}

function authHeaders(idToken?: string | null): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (idToken) h["Authorization"] = `Bearer ${idToken}`;
  return h;
}

async function fetchCollectionDocsPage(
  collection: string,
  idToken: string | null | undefined,
  limit: number,
  where: Record<string, unknown> | undefined,
  opts: {
    orderBy?: Array<{ field: { fieldPath: string }; direction: "ASCENDING" | "DESCENDING" }>;
    startAfterName?: string;
    selectFields?: string[];
  } = {},
): Promise<{ docs: FirestoreDocument[]; error: DbError | null; status?: number }> {
  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId: collection }],
    limit,
  };
  if (opts.selectFields && opts.selectFields.length > 0) {
    structuredQuery["select"] = {
      fields: opts.selectFields.map((fieldPath) => ({ fieldPath })),
    };
  }
  if (where) structuredQuery["where"] = where;
  if (opts.orderBy?.length) structuredQuery["orderBy"] = opts.orderBy;
  if (opts.startAfterName) {
    structuredQuery["startAt"] = {
      values: [{ referenceValue: opts.startAfterName }],
      before: false,
    };
  }
  const res = await fetch(`${FIRESTORE_BASE}:runQuery`, {
    method: "POST",
    headers: authHeaders(idToken),
    body: JSON.stringify({ structuredQuery }),
    signal: AbortSignal.timeout(12_000),
  });
  if (res.status === 404) return { docs: [], error: null, status: 404 };
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    if (isQuotaExhaustedResponse(res.status, txt)) {
      triggerQuotaCooldown();
      return {
        docs: [],
        status: 429,
        error: {
          message: `Firestore read failed (${res.status}): ${txt.slice(0, 180)}`,
          code: "429",
        },
      };
    }
    const isIndexErr =
      res.status === 400 && /FAILED_PRECONDITION|requires an index|index/i.test(txt);
    return {
      docs: [],
      status: res.status,
      error: {
        message: `Firestore read failed (${res.status}): ${txt.slice(0, 180)}`,
        code: isIndexErr ? "FAILED_PRECONDITION" : String(res.status),
      },
    };
  }
  const items = (await res.json()) as Array<{ document?: FirestoreDocument }>;
  const docs = items.map((i) => i.document).filter((d): d is FirestoreDocument => Boolean(d));
  return { docs, error: null, status: 200 };
}

async function fetchCollectionDocs(
  collection: string,
  idToken?: string | null,
  pageSize = 300,
  where?: Record<string, unknown>,
  opts?: {
    cacheScope?: string;
    ownerId?: string | null;
    skipCache?: boolean;
    /** When true, continue fetching subsequent pages via __name__ cursor when a page fills up. */
    paginate?: boolean;
    maxTotalDocs?: number;
    orderBy?: Array<{ field: { fieldPath: string }; direction: "ASCENDING" | "DESCENDING" }>;
    selectFields?: string[];
  },
): Promise<{ docs: FirestoreDocument[]; error: DbError | null }> {
  const limit = Math.min(1000, Math.max(1, pageSize));
  const paginate = Boolean(opts?.paginate);
  const maxTotalDocs = paginate
    ? Math.max(limit, Math.min(5000, opts?.maxTotalDocs ?? 2500))
    : limit;
  const scope = opts?.cacheScope ?? scopeForToken(idToken, opts?.ownerId);
  const orderKey = opts?.orderBy?.length
    ? opts.orderBy.map((o) => `${o.field.fieldPath}:${o.direction}`).join(",")
    : "default";
  const selectKey = opts?.selectFields?.length ? opts.selectFields.join(",") : "*";
  const cacheKey = `${collection}|${scope}|${limit}|${paginate ? maxTotalDocs : "1p"}|${orderKey}|${selectKey}|${where ? JSON.stringify(where) : "all"}`;
  const now = Date.now();

  if (!opts?.skipCache) {
    const cached = COLLECTION_READ_CACHE.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return { docs: cached.docs, error: null };
    }
  }

  if (isFirestoreQuotaCooldownActive()) {
    const stale = getStaleBackupDocs(cacheKey);
    if (stale) return { docs: stale, error: null };
    return {
      docs: [],
      error: { message: "Firestore quota cooldown active (429)", code: "429" },
    };
  }

  const existingFlight = !opts?.skipCache ? IN_FLIGHT_READS.get(cacheKey) : undefined;
  if (existingFlight) return existingFlight;

  const runPromise = (async (): Promise<{ docs: FirestoreDocument[]; error: DbError | null }> => {
    try {
      const allDocs: FirestoreDocument[] = [];
      let cursorName: string | undefined;
      let page = 0;
      const customOrder = opts?.orderBy;
      const isNameAscOrder =
        customOrder &&
        customOrder.length === 1 &&
        customOrder[0]?.field.fieldPath === "__name__" &&
        customOrder[0]?.direction === "ASCENDING";
      // Only attach orderBy(__name__) when we need multi-page continuation and
      // there is no custom inequality/composite filter that might reject it.
      const canOrderByName = paginate && !where && (!customOrder || isNameAscOrder);
      const effectiveOrderBy = canOrderByName
        ? [{ field: { fieldPath: "__name__" }, direction: "ASCENDING" as const }]
        : customOrder;

      while (allDocs.length < maxTotalDocs) {
        const remaining = maxTotalDocs - allDocs.length;
        const reqLimit = Math.min(limit, remaining);
        const pageRes = await fetchCollectionDocsPage(collection, idToken, reqLimit, where, {
          ...(effectiveOrderBy?.length ? { orderBy: effectiveOrderBy } : {}),
          ...(cursorName ? { startAfterName: cursorName } : {}),
          ...(opts?.selectFields?.length ? { selectFields: opts.selectFields } : {}),
        });
        if (pageRes.error) {
          if (pageRes.error.code === "429") {
            const stale = getStaleBackupDocs(cacheKey);
            if (stale) return { docs: stale, error: null };
          }
          // If a later continuation page fails with an index error, keep what we already fetched.
          if (page > 0 && pageRes.error.code === "FAILED_PRECONDITION") break;
          return { docs: [], error: pageRes.error };
        }
        allDocs.push(...pageRes.docs);
        page++;
        if (!paginate || !canOrderByName || pageRes.docs.length < reqLimit) break;
        const lastDoc = pageRes.docs[pageRes.docs.length - 1];
        if (!lastDoc?.name || lastDoc.name === cursorName) break;
        cursorName = lastDoc.name;
      }

      const fetchedAt = Date.now();
      const entry: CachedDocsEntry = {
        collection,
        docs: allDocs,
        fetchedAt,
        expiresAt: fetchedAt + ttlForCollection(collection, Boolean(idToken)),
      };
      setBoundedCacheEntry(COLLECTION_READ_CACHE, cacheKey, entry);
      setBoundedCacheEntry(STALE_BACKUP_CACHE, cacheKey, entry);
      return { docs: allDocs, error: null };
    } catch (e) {
      const stale = getStaleBackupDocs(cacheKey);
      if (stale) return { docs: stale, error: null };
      return { docs: [], error: { message: e instanceof Error ? e.message : String(e) } };
    } finally {
      IN_FLIGHT_READS.delete(cacheKey);
    }
  })();

  if (!opts?.skipCache) {
    IN_FLIGHT_READS.set(cacheKey, runPromise);
  }
  return runPromise;
}

async function fetchCountAggregationRest(
  collection: string,
  idToken: string | null | undefined,
  where: Record<string, unknown> | undefined,
  cacheScope: string,
  skipCache?: boolean,
): Promise<{ count: number | null; error: DbError | null; unsupported?: boolean }> {
  const cacheKey = `cnt|${collection}|${cacheScope}|${where ? JSON.stringify(where) : "all"}`;
  const now = Date.now();
  if (!skipCache) {
    const cached = COUNT_CACHE.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return { count: cached.count, error: null };
    }
  }
  if (isFirestoreQuotaCooldownActive()) {
    const cached = COUNT_CACHE.get(cacheKey);
    if (cached) return { count: cached.count, error: null };
    return {
      count: null,
      error: { message: "Firestore quota cooldown active (429)", code: "429" },
    };
  }
  const existing = !skipCache ? IN_FLIGHT_COUNTS.get(cacheKey) : undefined;
  if (existing) return existing;

  const promise = (async (): Promise<{
    count: number | null;
    error: DbError | null;
    unsupported?: boolean;
  }> => {
    try {
      const structuredQuery: Record<string, unknown> = {
        from: [{ collectionId: collection }],
      };
      if (where) structuredQuery["where"] = where;
      const res = await fetch(`${FIRESTORE_BASE}:runAggregationQuery`, {
        method: "POST",
        headers: authHeaders(idToken),
        body: JSON.stringify({
          structuredAggregationQuery: {
            structuredQuery,
            aggregations: [{ alias: "count", count: {} }],
          },
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (res.status === 404) {
        return { count: null, error: null, unsupported: true };
      }
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        if (isQuotaExhaustedResponse(res.status, txt)) {
          triggerQuotaCooldown();
          return {
            count: null,
            error: { message: `Firestore count failed (429): ${txt.slice(0, 180)}`, code: "429" },
          };
        }
        const isIndexErr =
          res.status === 400 && /FAILED_PRECONDITION|requires an index|index/i.test(txt);
        return {
          count: null,
          error: {
            message: `Firestore count failed (${res.status}): ${txt.slice(0, 180)}`,
            code: isIndexErr ? "FAILED_PRECONDITION" : String(res.status),
          },
          unsupported: !isIndexErr && res.status === 400,
        };
      }
      const items = (await res.json().catch(() => null)) as Array<{
        result?: { aggregateFields?: { count?: { integerValue?: string; doubleValue?: number } } };
      }> | null;
      const rawCount = items?.[0]?.result?.aggregateFields?.count;
      const parsed =
        rawCount?.integerValue !== undefined
          ? Number(rawCount.integerValue)
          : rawCount?.doubleValue !== undefined
            ? Number(rawCount.doubleValue)
            : NaN;
      if (!Number.isFinite(parsed)) {
        return { count: null, error: null, unsupported: true };
      }
      const fetchedAt = Date.now();
      setBoundedCacheEntry(COUNT_CACHE, cacheKey, {
        collection,
        count: parsed,
        fetchedAt,
        expiresAt: fetchedAt + ttlForCollection(collection, Boolean(idToken)),
      });
      return { count: parsed, error: null };
    } catch (e) {
      return {
        count: null,
        error: { message: e instanceof Error ? e.message : String(e) },
        unsupported: true,
      };
    } finally {
      IN_FLIGHT_COUNTS.delete(cacheKey);
    }
  })();

  if (!skipCache) IN_FLIGHT_COUNTS.set(cacheKey, promise);
  return promise;
}

async function batchGetDocsRest(
  collection: string,
  docIds: string[],
  idToken?: string | null,
  ownerId?: string | null,
  skipCache?: boolean,
): Promise<{ docs: FirestoreDocument[]; error: DbError | null; unsupported?: boolean }> {
  const uniqueIds = Array.from(new Set(docIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return { docs: [], error: null };
  const scope = scopeForToken(idToken, ownerId);
  const ttl = ttlForCollection(collection, Boolean(idToken));
  const now = Date.now();
  const docs: FirestoreDocument[] = [];
  const missingIds: string[] = [];

  for (const id of uniqueIds) {
    const cacheKey = `${collection}|${id}|${scope}`;
    if (!skipCache) {
      const cached = DOC_READ_CACHE.get(cacheKey);
      if (cached && now < cached.expiresAt) {
        if (cached.doc) docs.push(cached.doc);
        continue;
      }
    }
    if (isFirestoreQuotaCooldownActive()) {
      const stale = getStaleBackupSingleDoc(cacheKey);
      if (stale !== undefined) {
        if (stale) docs.push(stale);
        continue;
      }
      return {
        docs: [],
        error: { message: "Firestore quota cooldown active (429)", code: "429" },
      };
    }
    missingIds.push(id);
  }

  for (let i = 0; i < missingIds.length; i += 100) {
    const chunk = missingIds.slice(i, i + 100);
    const prefix = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${collection}`;
    const res = await fetch(`${FIRESTORE_BASE}:batchGet`, {
      method: "POST",
      headers: authHeaders(idToken),
      body: JSON.stringify({
        documents: chunk.map((id) => `${prefix}/${encodeURIComponent(id)}`),
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (res.status === 404) {
      return { docs: [], error: null, unsupported: true };
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      if (isQuotaExhaustedResponse(res.status, txt)) {
        triggerQuotaCooldown();
        return {
          docs: [],
          error: { message: `Firestore batchGet failed (429): ${txt.slice(0, 180)}`, code: "429" },
        };
      }
      return {
        docs: [],
        error: { message: `Firestore batchGet failed (${res.status}): ${txt.slice(0, 180)}` },
        unsupported: res.status === 400,
      };
    }
    const items = (await res.json().catch(() => null)) as Array<{
      found?: FirestoreDocument;
      missing?: string;
    }> | null;
    if (!Array.isArray(items) || items.length === 0) {
      return { docs: [], error: null, unsupported: true };
    }
    const validShape = items.some((it) => Boolean(it?.found?.name || it?.missing));
    if (!validShape) {
      return { docs: [], error: null, unsupported: true };
    }
    const fetchedAt = Date.now();
    for (const item of items) {
      if (item?.found?.name) {
        const docId = item.found.name.split("/").pop() ?? "";
        if (docId) {
          const entry: CachedSingleDocEntry = {
            collection,
            doc: item.found,
            fetchedAt,
            expiresAt: fetchedAt + ttl,
          };
          const cacheKey = `${collection}|${docId}|${scope}`;
          setBoundedCacheEntry(DOC_READ_CACHE, cacheKey, entry);
          setBoundedCacheEntry(STALE_DOC_BACKUP_CACHE, cacheKey, entry);
        }
        docs.push(item.found);
      }
    }
  }

  return { docs, error: null };
}

async function queryPublishedArticles(limitCount = 300): Promise<FirestoreDocument[]> {
  const { docs } = await fetchCollectionDocs("articles", null, limitCount, {
    compositeFilter: {
      op: "AND",
      filters: [
        {
          fieldFilter: {
            field: { fieldPath: "status" },
            op: "EQUAL",
            value: { stringValue: "published" },
          },
        },
        {
          fieldFilter: {
            field: { fieldPath: "visibility" },
            op: "EQUAL",
            value: { stringValue: "public" },
          },
        },
      ],
    },
  });
  return docs;
}

async function queryPublishedDataCards(limitCount = 200): Promise<FirestoreDocument[]> {
  const { docs } = await fetchCollectionDocs("newsroom_data_cards", null, limitCount, {
    fieldFilter: {
      field: { fieldPath: "status" },
      op: "EQUAL",
      value: { stringValue: "published" },
    },
  });
  return docs;
}

async function queryPublicVideoQueue(
  limitCount = 400,
  skipCache = false,
): Promise<{ docs: FirestoreDocument[]; error: DbError | null }> {
  const [liveRes, upcomingRes] = await Promise.all([
    fetchCollectionDocs(
      "newsroom_social_queue",
      null,
      limitCount,
      {
        compositeFilter: {
          op: "AND",
          filters: [
            {
              fieldFilter: {
                field: { fieldPath: "post_kind" },
                op: "EQUAL",
                value: { stringValue: "video" },
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: "status" },
                op: "IN",
                value: {
                  arrayValue: {
                    values: [{ stringValue: "published" }, { stringValue: "sent" }],
                  },
                },
              },
            },
          ],
        },
      },
      { cacheScope: "anon", skipCache },
    ),
    fetchCollectionDocs(
      "newsroom_social_queue",
      null,
      Math.min(200, limitCount),
      {
        compositeFilter: {
          op: "AND",
          filters: [
            {
              fieldFilter: {
                field: { fieldPath: "post_kind" },
                op: "EQUAL",
                value: { stringValue: "video" },
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: "status" },
                op: "EQUAL",
                value: { stringValue: "pending" },
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: "approval_state" },
                op: "EQUAL",
                value: { stringValue: "approved" },
              },
            },
          ],
        },
      },
      { cacheScope: "anon", skipCache },
    ),
  ]);
  const seen = new Set<string>();
  const docs: FirestoreDocument[] = [];
  for (const doc of [...liveRes.docs, ...upcomingRes.docs]) {
    if (seen.has(doc.name)) continue;
    seen.add(doc.name);
    docs.push(doc);
  }
  return { docs, error: liveRes.error && upcomingRes.error ? liveRes.error : null };
}

async function upsertDocRest(
  collection: string,
  docId: string,
  fields: Record<string, unknown>,
  idToken?: string | null,
): Promise<{ doc: FirestoreDocument | null; error: DbError | null }> {
  if (isFirestoreQuotaCooldownActive()) {
    return {
      doc: null,
      error: { message: "Firestore quota cooldown active (429)", code: "429" },
    };
  }
  const fsFields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && k !== "id") {
      fsFields[k] = toFirestoreValue(v, k);
    }
  }
  const res = await fetch(
    `${FIRESTORE_BASE}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`,
    {
      method: "PATCH",
      headers: authHeaders(idToken),
      body: JSON.stringify({ fields: fsFields }),
      signal: AbortSignal.timeout(12_000),
    },
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    if (isQuotaExhaustedResponse(res.status, txt)) {
      triggerQuotaCooldown();
      return {
        doc: null,
        error: {
          message: `Firestore write failed (429): ${txt.slice(0, 200)}`,
          code: "429",
        },
      };
    }
    return {
      doc: null,
      error: { message: `Firestore write failed (${res.status}): ${txt.slice(0, 200)}` },
    };
  }
  return { doc: (await res.json()) as FirestoreDocument, error: null };
}

async function patchDocRest(
  collection: string,
  docId: string,
  fields: Record<string, unknown>,
  idToken?: string | null,
): Promise<{ doc: FirestoreDocument | null; error: DbError | null }> {
  if (isFirestoreQuotaCooldownActive()) {
    return {
      doc: null,
      error: { message: "Firestore quota cooldown active (429)", code: "429" },
    };
  }
  const fsFields: Record<string, FirestoreValue> = {};
  const maskParams = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && k !== "id") {
      fsFields[k] = toFirestoreValue(v, k);
      maskParams.append("updateMask.fieldPaths", k);
    }
  }
  const res = await fetch(
    `${FIRESTORE_BASE}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}?${maskParams.toString()}`,
    {
      method: "PATCH",
      headers: authHeaders(idToken),
      body: JSON.stringify({ fields: fsFields }),
      signal: AbortSignal.timeout(12_000),
    },
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    if (isQuotaExhaustedResponse(res.status, txt)) {
      triggerQuotaCooldown();
      return {
        doc: null,
        error: {
          message: `Firestore update failed (429): ${txt.slice(0, 200)}`,
          code: "429",
        },
      };
    }
    return {
      doc: null,
      error: {
        message: `Firestore update failed (${res.status}): ${txt.slice(0, 200)}`,
        ...(res.status === 404 ? { code: "NOT_FOUND" } : {}),
      },
    };
  }
  return { doc: (await res.json()) as FirestoreDocument, error: null };
}

async function deleteDocRest(
  collection: string,
  docId: string,
  idToken?: string | null,
): Promise<{ error: DbError | null }> {
  if (isFirestoreQuotaCooldownActive()) {
    return {
      error: { message: "Firestore quota cooldown active (429)", code: "429" },
    };
  }
  const res = await fetch(
    `${FIRESTORE_BASE}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`,
    {
      method: "DELETE",
      headers: authHeaders(idToken),
      signal: AbortSignal.timeout(12_000),
    },
  );
  if (res.status === 404) return { error: null };
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    if (isQuotaExhaustedResponse(res.status, txt)) {
      triggerQuotaCooldown();
      return {
        error: {
          message: `Firestore delete failed (429): ${txt.slice(0, 200)}`,
          code: "429",
        },
      };
    }
    return { error: { message: `Firestore delete failed (${res.status}): ${txt.slice(0, 200)}` } };
  }
  return { error: null };
}

type FilterFn = (row: Record<string, unknown>) => boolean;

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

export function matchesNotFilter(fieldValue: unknown, op: string, value: unknown): boolean {
  if (op === "is" && value === null) return fieldValue !== null && fieldValue !== undefined;
  if (op === "eq") return fieldValue !== value;
  if (op === "in") {
    if (Array.isArray(value)) return !value.includes(fieldValue);
    if (typeof value === "string") {
      const m = value.trim().match(/^\((.*)\)$/s);
      if (m) {
        const items = m[1]!
          .split(",")
          .map((s) => s.trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean);
        if (fieldValue === null || fieldValue === undefined) return true;
        return !items.includes(String(fieldValue));
      }
    }
  }
  return true;
}

function resolveFieldValue(row: Record<string, unknown>, fieldPath: string): unknown {
  if (fieldPath in row) return row[fieldPath];
  if (!fieldPath.includes("->")) return undefined;
  const parts = fieldPath
    .split(/->>|->/)
    .map((p) => p.trim())
    .filter(Boolean);
  let cur: unknown = row;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function splitTopLevelCommas(expr: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (const ch of expr) {
    if (ch === "(" || ch === "{") depth++;
    else if (ch === ")" || ch === "}") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function evalSingleClause(row: Record<string, unknown>, clause: string): boolean {
  const trimmed = clause.trim();
  const andMatch = trimmed.match(/^and\(([\s\S]+)\)$/i);
  if (andMatch) {
    return splitTopLevelCommas(andMatch[1]!).every((sub) => evalSingleClause(row, sub));
  }
  const orMatch = trimmed.match(/^or\(([\s\S]+)\)$/i);
  if (orMatch) {
    return splitTopLevelCommas(orMatch[1]!).some((sub) => evalSingleClause(row, sub));
  }
  const m = trimmed.match(
    /^([a-zA-Z0-9_>-]+)\.(eq|neq|ilike|like|cs|ov|in|gte|lte|gt|lt|is)\.([\s\S]+)$/,
  );
  if (!m) return false;
  const [, field, op, rawVal] = m as [string, string, string, string];
  const v = resolveFieldValue(row, field);
  if (op === "eq") return String(v ?? "") === rawVal;
  if (op === "neq") return String(v ?? "") !== rawVal;
  if (op === "is") return rawVal === "null" ? v === null || v === undefined : Boolean(v);
  if (op === "ilike" || op === "like") {
    const needle = rawVal.replace(/^%|%$/g, "").toLowerCase();
    return String(v ?? "")
      .toLowerCase()
      .includes(needle);
  }
  if (op === "in") {
    const inner = rawVal.replace(/^\(|\)$/g, "");
    const items = inner
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
    return v !== null && v !== undefined && items.includes(String(v));
  }
  if (op === "cs" || op === "ov") {
    const inner = rawVal.replace(/^\{|\}$/g, "").trim();
    const items = inner
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
    if (!Array.isArray(v)) return false;
    const set = new Set(v.map(String));
    return op === "cs" ? items.every((it) => set.has(it)) : items.some((it) => set.has(it));
  }
  if (op === "gte") return compareValues(v, rawVal) >= 0;
  if (op === "lte") return compareValues(v, rawVal) <= 0;
  if (op === "gt") return compareValues(v, rawVal) > 0;
  if (op === "lt") return compareValues(v, rawVal) < 0;
  return false;
}

function parseOrExpression(expr: string): FilterFn {
  const clauses = splitTopLevelCommas(expr);
  return (row) => clauses.some((clause) => evalSingleClause(row, clause));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function objectContains(target: Record<string, unknown>, subset: Record<string, unknown>): boolean {
  for (const [k, expected] of Object.entries(subset)) {
    const actual = target[k];
    if (isPlainObject(expected)) {
      if (!isPlainObject(actual) || !objectContains(actual, expected)) return false;
    } else if (Array.isArray(expected)) {
      if (!Array.isArray(actual) || !expected.every((item) => actual.includes(item))) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function projectCols(row: Record<string, unknown>, cols?: string): Record<string, unknown> {
  if (!cols || cols.trim() === "*") return row;
  const fields = cols
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (fields.length === 0 || fields.includes("*")) return row;
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const colonIdx = f.indexOf(":");
    if (colonIdx !== -1) {
      const alias = f.slice(0, colonIdx).trim();
      const sourcePath = f.slice(colonIdx + 1).trim();
      const val = resolveFieldValue(row, sourcePath);
      if (val !== undefined) out[alias] = val;
      else if (alias in row) out[alias] = row[alias];
    } else {
      const clean = f.trim();
      if (clean in row) out[clean] = row[clean];
    }
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type QueryResult<T = any> = {
  data: T;
  count?: number | null;
  error: { message: string; code?: string } | null;
};

class FirestoreTableQuery implements PromiseLike<QueryResult> {
  private table: string;
  private collection: string;
  private idToken?: string | null;
  private ownerId?: string | null;
  private mode: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: unknown = null;
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  private selectCols = "*";
  private countExact = false;
  private headOnly = false;
  private filters: FilterFn[] = [];
  private pushFilters: Array<Record<string, unknown>> = [];
  private pushFilterFields: string[] = [];
  private eqPushFilters: Array<Record<string, unknown>> = [];
  private hasEmptyInFilter = false;
  private hasUnpushedFilter = false;
  private hasUnpushedOr = false;
  private hasInPushFilter = false;
  private filteredFields = new Set<string>();
  private inFilterCandidates: Array<{ field: string; values: unknown[] }> = [];
  private eqIdFilter: string | null = null;
  private orders: Array<{ field: string; ascending: boolean; nullsFirst?: boolean }> = [];
  private limitVal: number | null = null;
  private rangeVal: [number, number] | null = null;
  private singleMode: "none" | "single" | "maybeSingle" = "none";

  private canPushField(field: string): boolean {
    return (
      Boolean(field) &&
      field !== "id" &&
      !field.includes("->") &&
      !field.includes(" ") &&
      !field.includes("(")
    );
  }

  private addPushFilter(filter: Record<string, unknown>, isEquality = false, fieldName = "") {
    this.pushFilters.push(filter);
    if (fieldName) this.pushFilterFields.push(fieldName);
    if (isEquality) this.eqPushFilters.push(filter);
  }

  private buildWhereFilter(
    filters: Array<Record<string, unknown>>,
  ): Record<string, unknown> | undefined {
    if (filters.length === 0) return undefined;
    if (filters.length === 1) return filters[0];
    return {
      compositeFilter: {
        op: "AND",
        filters,
      },
    };
  }

  private resolveSelectFieldPaths(): string[] | undefined {
    if (!this.selectCols || this.selectCols.trim() === "*" || this.headOnly || this.hasUnpushedOr) {
      return undefined;
    }
    const rawParts = this.selectCols
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawParts.length === 0) return undefined;
    const fieldSet = new Set<string>();
    for (const part of rawParts) {
      if (
        part === "*" ||
        part.includes(":") ||
        part.includes("->") ||
        part.includes(" ") ||
        part.includes("(")
      ) {
        return undefined;
      }
      if (part === "id") continue;
      if (part === "created_at") fieldSet.add("created_at_ts");
      if (part === "updated_at") fieldSet.add("updated_at_ts");
      fieldSet.add(part);
    }
    if (this.table === "news_posts") {
      fieldSet.add("status");
      fieldSet.add("visibility");
      fieldSet.add("desk_stage");
    }
    for (const f of this.pushFilterFields) {
      if (f && f !== "id") fieldSet.add(f);
    }
    for (const f of this.filteredFields) {
      if (f && f !== "id") {
        if (f === "created_at") fieldSet.add("created_at_ts");
        if (f === "updated_at") fieldSet.add("updated_at_ts");
        fieldSet.add(f);
      }
    }
    for (const ord of this.orders) {
      if (ord.field && ord.field !== "id" && this.canPushField(ord.field)) {
        fieldSet.add(ord.field);
      }
    }
    const paths = Array.from(fieldSet).sort();
    return paths.length > 0 ? paths : ["__name__"];
  }

  constructor(table: string, idToken?: string | null, ownerId?: string | null) {
    this.table = table;
    this.collection = collectionForTable(table);
    this.idToken = idToken;
    this.ownerId = ownerId;
  }

  select(cols = "*", opts?: { count?: "exact" | "planned" | "estimated"; head?: boolean }) {
    this.selectCols = cols;
    if (opts?.count) this.countExact = true;
    if (opts?.head) this.headOnly = true;
    return this;
  }

  insert(rows: Record<string, unknown> | Array<Record<string, unknown>>) {
    this.mode = "insert";
    this.payload = rows;
    return this;
  }

  update(patch: Record<string, unknown>) {
    this.mode = "update";
    this.payload = patch;
    return this;
  }

  upsert(
    rows: Record<string, unknown> | Array<Record<string, unknown>>,
    opts?: { onConflict?: string; ignoreDuplicates?: boolean },
  ) {
    this.mode = "upsert";
    this.payload = rows;
    this.upsertOpts = opts ?? {};
    return this;
  }

  delete() {
    this.mode = "delete";
    return this;
  }

  eq(field: string, value: unknown) {
    this.filteredFields.add(field);
    if (field === "id" && typeof value === "string" && value.trim()) {
      this.eqIdFilter = this.eqIdFilter === null ? value : this.eqIdFilter === value ? value : "";
    } else if (this.canPushField(field) && value !== undefined) {
      if (value === null) {
        this.addPushFilter(
          { unaryFilter: { op: "IS_NULL", field: { fieldPath: field } } },
          true,
          field,
        );
      } else {
        this.addPushFilter(
          {
            fieldFilter: {
              field: { fieldPath: field },
              op: "EQUAL",
              value: toFirestoreValue(value, field),
            },
          },
          true,
          field,
        );
      }
    } else {
      this.hasUnpushedFilter = true;
    }
    this.filters.push((row) => resolveFieldValue(row, field) === value);
    return this;
  }

  neq(field: string, value: unknown) {
    this.filteredFields.add(field);
    this.hasUnpushedFilter = true;
    this.filters.push((row) => resolveFieldValue(row, field) !== value);
    return this;
  }

  gt(field: string, value: unknown) {
    if (this.canPushField(field) && value !== undefined && value !== null) {
      this.addPushFilter(
        {
          fieldFilter: {
            field: { fieldPath: field },
            op: "GREATER_THAN",
            value: toFirestoreValue(value, field),
          },
        },
        false,
        field,
      );
    } else {
      this.hasUnpushedFilter = true;
    }
    this.filters.push((row) => compareValues(resolveFieldValue(row, field), value) > 0);
    return this;
  }

  gte(field: string, value: unknown) {
    if (this.canPushField(field) && value !== undefined && value !== null) {
      this.addPushFilter(
        {
          fieldFilter: {
            field: { fieldPath: field },
            op: "GREATER_THAN_OR_EQUAL",
            value: toFirestoreValue(value, field),
          },
        },
        false,
        field,
      );
    } else {
      this.hasUnpushedFilter = true;
    }
    this.filters.push((row) => compareValues(resolveFieldValue(row, field), value) >= 0);
    return this;
  }

  lt(field: string, value: unknown) {
    if (this.canPushField(field) && value !== undefined && value !== null) {
      this.addPushFilter(
        {
          fieldFilter: {
            field: { fieldPath: field },
            op: "LESS_THAN",
            value: toFirestoreValue(value, field),
          },
        },
        false,
        field,
      );
    } else {
      this.hasUnpushedFilter = true;
    }
    this.filters.push((row) => compareValues(resolveFieldValue(row, field), value) < 0);
    return this;
  }

  lte(field: string, value: unknown) {
    if (this.canPushField(field) && value !== undefined && value !== null) {
      this.addPushFilter(
        {
          fieldFilter: {
            field: { fieldPath: field },
            op: "LESS_THAN_OR_EQUAL",
            value: toFirestoreValue(value, field),
          },
        },
        false,
        field,
      );
    } else {
      this.hasUnpushedFilter = true;
    }
    this.filters.push((row) => compareValues(resolveFieldValue(row, field), value) <= 0);
    return this;
  }

  in(field: string, values: unknown[]) {
    this.filteredFields.add(field);
    this.inFilterCandidates.push({ field, values });
    if (values.length === 0) {
      this.hasEmptyInFilter = true;
    } else if (this.canPushField(field) && values.length <= 30 && !this.hasInPushFilter) {
      const cleanVals = values.filter((v) => v !== undefined);
      if (cleanVals.length > 0 && cleanVals.length <= 30) {
        this.hasInPushFilter = true;
        this.addPushFilter(
          {
            fieldFilter: {
              field: { fieldPath: field },
              op: "IN",
              value: {
                arrayValue: {
                  values: cleanVals.map((v) => toFirestoreValue(v, field)),
                },
              },
            },
          },
          true,
          field,
        );
      } else {
        this.hasUnpushedFilter = true;
      }
    }
    const set = new Set(values);
    this.filters.push((row) => set.has(resolveFieldValue(row, field)));
    return this;
  }

  is(field: string, value: null | boolean) {
    this.filteredFields.add(field);
    if (this.canPushField(field)) {
      if (value === null) {
        this.addPushFilter(
          { unaryFilter: { op: "IS_NULL", field: { fieldPath: field } } },
          true,
          field,
        );
      } else {
        this.addPushFilter(
          {
            fieldFilter: {
              field: { fieldPath: field },
              op: "EQUAL",
              value: { booleanValue: value },
            },
          },
          true,
          field,
        );
      }
    } else {
      this.hasUnpushedFilter = true;
    }
    this.filters.push((row) => {
      const val = resolveFieldValue(row, field);
      return value === null ? val === null || val === undefined : val === value;
    });
    return this;
  }

  not(field: string, op: string, value: unknown) {
    this.filteredFields.add(field);
    this.hasUnpushedFilter = true;
    this.filters.push((row) => matchesNotFilter(resolveFieldValue(row, field), op, value));
    return this;
  }

  or(expr: string) {
    this.hasUnpushedFilter = true;
    this.hasUnpushedOr = true;
    this.filters.push(parseOrExpression(expr));
    return this;
  }

  ilike(field: string, pattern: string) {
    this.filteredFields.add(field);
    this.hasUnpushedFilter = true;
    const needle = pattern.replace(/^%|%$/g, "").toLowerCase();
    this.filters.push((row) =>
      String(resolveFieldValue(row, field) ?? "")
        .toLowerCase()
        .includes(needle),
    );
    return this;
  }

  like(field: string, pattern: string) {
    this.filteredFields.add(field);
    this.hasUnpushedFilter = true;
    const needle = pattern.replace(/^%|%$/g, "");
    this.filters.push((row) => String(resolveFieldValue(row, field) ?? "").includes(needle));
    return this;
  }

  contains(field: string, values: unknown) {
    this.filteredFields.add(field);
    this.hasUnpushedFilter = true;
    this.filters.push((row) => {
      const target = resolveFieldValue(row, field);
      if (isPlainObject(values)) {
        return isPlainObject(target) && objectContains(target, values);
      }
      if (!Array.isArray(target)) return false;
      const arr = Array.isArray(values) ? values : [values];
      return arr.every((v) => target.includes(v));
    });
    return this;
  }

  order(field: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.orders.push({
      field,
      ascending: opts?.ascending !== false,
      nullsFirst: opts?.nullsFirst,
    });
    return this;
  }

  limit(n: number) {
    this.limitVal = n;
    return this;
  }

  range(from: number, to: number) {
    this.rangeVal = [from, to];
    return this;
  }

  single() {
    this.singleMode = "single";
    return this;
  }

  maybeSingle() {
    this.singleMode = "maybeSingle";
    return this;
  }

  abortSignal(_signal?: AbortSignal) {
    return this;
  }

  private isAnonRestrictedTable(): boolean {
    return (
      this.table === "news_posts" ||
      this.table === "newsroom_data_cards" ||
      this.table === "podcast_episodes" ||
      this.table === "market_charts" ||
      this.table === "newsroom_social_queue" ||
      this.table === "tv_uploads" ||
      this.table === "short_links"
    );
  }

  private hasUnpushedInCandidate(anonRestrictedTable: boolean): boolean {
    let usedSingleInPush = false;
    for (const c of this.inFilterCandidates) {
      if (c.values.length === 0) continue;
      if (c.field === "id" && (Boolean(this.idToken) || !anonRestrictedTable)) {
        continue;
      }
      if (!usedSingleInPush && this.canPushField(c.field) && c.values.length <= 30) {
        usedSingleInPush = true;
        continue;
      }
      return true;
    }
    return false;
  }

  private async loadRows(opts?: { skipCache?: boolean }): Promise<{
    rows: Record<string, unknown>[];
    error: { message: string; code?: string } | null;
  }> {
    if (this.hasEmptyInFilter) {
      return { rows: [], error: null };
    }

    const anonRestrictedTable = this.isAnonRestrictedTable();
    const cacheScope = scopeForToken(this.idToken, this.ownerId);

    if (this.mode === "select" && this.eqIdFilter !== null) {
      if (this.eqIdFilter === "") return { rows: [], error: null };
      if (this.idToken || !anonRestrictedTable) {
        const { doc, error: docErr } = await fetchDocRest(
          this.collection,
          this.eqIdFilter,
          this.idToken,
          this.ownerId,
          opts?.skipCache,
        );
        if (docErr) return { rows: [], error: docErr };
        return { rows: doc ? [docToRow(doc, this.table)] : [], error: null };
      }
    }

    // Fast path for .in("id", ids) using direct batchGet (zero collection scans).
    const idInCandidate =
      this.mode === "select"
        ? this.inFilterCandidates.find(
            (c) => c.field === "id" && c.values.length > 0 && c.values.length <= 500,
          )
        : undefined;
    if (idInCandidate && (this.idToken || !anonRestrictedTable)) {
      const stringIds = idInCandidate.values.map((v) => String(v ?? "").trim()).filter(Boolean);
      const batchRes = await batchGetDocsRest(
        this.collection,
        stringIds,
        this.idToken,
        this.ownerId,
        opts?.skipCache,
      );
      if (!batchRes.unsupported) {
        if (batchRes.error) return { rows: [], error: batchRes.error };
        return { rows: batchRes.docs.map((d) => docToRow(d, this.table)), error: null };
      }
    }

    // Fast path for .in(field, >30 values) via chunked Firestore IN batches (avoids 2,500-doc scans).
    const largeInCandidate =
      this.mode === "select" &&
      this.inFilterCandidates.length === 1 &&
      !this.hasUnpushedFilter &&
      !this.rangeVal &&
      !this.countExact &&
      this.orders.length === 0
        ? this.inFilterCandidates.find(
            (c) => this.canPushField(c.field) && c.values.length > 30 && c.values.length <= 300,
          )
        : undefined;
    if (largeInCandidate && (this.idToken || !anonRestrictedTable)) {
      const uniqueVals = Array.from(
        new Set(largeInCandidate.values.filter((v) => v !== undefined)),
      );
      const selectFields = this.resolveSelectFieldPaths();
      const chunks: unknown[][] = [];
      for (let i = 0; i < uniqueVals.length; i += 30) {
        chunks.push(uniqueVals.slice(i, i + 30));
      }
      const chunkResults = await Promise.all(
        chunks.map((chunk) => {
          const inFilter: Record<string, unknown> = {
            fieldFilter: {
              field: { fieldPath: largeInCandidate.field },
              op: "IN",
              value: {
                arrayValue: {
                  values: chunk.map((v) => toFirestoreValue(v, largeInCandidate.field)),
                },
              },
            },
          };
          const combinedWhere = this.buildWhereFilter([...this.pushFilters, inFilter]);
          return fetchCollectionDocs(this.collection, this.idToken, 300, combinedWhere, {
            cacheScope,
            ownerId: this.ownerId,
            skipCache: opts?.skipCache,
            paginate: false,
            selectFields,
          });
        }),
      );
      const failedChunk = chunkResults.find((r) => r.error);
      if (!failedChunk) {
        const seen = new Set<string>();
        const mergedDocs: FirestoreDocument[] = [];
        for (const r of chunkResults) {
          for (const d of r.docs) {
            if (seen.has(d.name)) continue;
            seen.add(d.name);
            mergedDocs.push(d);
          }
        }
        return { rows: mergedDocs.map((d) => docToRow(d, this.table)), error: null };
      }
      if (failedChunk.error?.code === "429") {
        return { rows: [], error: failedChunk.error };
      }
    }

    let docs: FirestoreDocument[] = [];
    let error: { message: string; code?: string } | null = null;

    const idFilterHandled =
      this.eqIdFilter !== null && (Boolean(this.idToken) || !anonRestrictedTable);
    const allFiltersPushed =
      !this.hasUnpushedFilter &&
      !this.hasUnpushedInCandidate(anonRestrictedTable) &&
      (this.eqIdFilter === null || idFilterHandled);

    const singleOrder = this.orders.length === 1 ? this.orders[0]! : null;
    const canPushSingleOrder =
      this.mode === "select" &&
      allFiltersPushed &&
      Boolean(singleOrder) &&
      (singleOrder!.field === "id" || this.canPushField(singleOrder!.field)) &&
      singleOrder!.nullsFirst === undefined &&
      this.pushFilters.length === 0;

    const pushedOrderBy = canPushSingleOrder
      ? [
          {
            field: { fieldPath: singleOrder!.field === "id" ? "__name__" : singleOrder!.field },
            direction: singleOrder!.ascending ? ("ASCENDING" as const) : ("DESCENDING" as const),
          },
        ]
      : undefined;

    const canPushLimit =
      this.mode === "select" &&
      allFiltersPushed &&
      (this.orders.length === 0 || canPushSingleOrder) &&
      !this.rangeVal &&
      !this.countExact;

    const minNeededForRange = this.rangeVal ? this.rangeVal[1] + 1 : 0;
    const requestedPageSize = canPushLimit
      ? this.limitVal !== null
        ? Math.min(1000, Math.max(1, this.limitVal))
        : this.singleMode !== "none"
          ? 1
          : 400
      : this.limitVal !== null
        ? this.orders.length === 0 && allFiltersPushed
          ? Math.min(1000, Math.max(1, this.limitVal))
          : Math.min(1000, Math.max(100, Math.min(400, this.limitVal * 3)))
        : Math.min(1000, Math.max(400, minNeededForRange));

    const shouldPaginate =
      this.mode === "select" &&
      !canPushLimit &&
      (Boolean(this.rangeVal && minNeededForRange > requestedPageSize) ||
        this.countExact ||
        (this.limitVal === null && !allFiltersPushed));

    const maxTotalDocs = this.rangeVal
      ? Math.max(500, Math.min(2500, minNeededForRange + 200))
      : this.countExact
        ? 2500
        : this.limitVal !== null
          ? Math.min(1000, Math.max(requestedPageSize, this.limitVal * 2))
          : 1000;

    const selectFields = this.resolveSelectFieldPaths();
    const hasQueryConstraints =
      this.filters.length > 0 ||
      this.orders.length > 0 ||
      Boolean(this.rangeVal) ||
      this.countExact;
    const anonBoundedLimit =
      !hasQueryConstraints && canPushLimit && (this.limitVal !== null || this.singleMode !== "none")
        ? requestedPageSize
        : null;

    if (this.table === "news_posts" && !this.idToken) {
      docs = await queryPublishedArticles(anonBoundedLimit ?? 500);
    } else if (this.table === "newsroom_data_cards" && !this.idToken) {
      docs = await queryPublishedDataCards(
        anonBoundedLimit !== null ? Math.min(200, anonBoundedLimit) : 200,
      );
    } else if (
      (this.table === "podcast_episodes" || this.table === "market_charts") &&
      !this.idToken
    ) {
      const res = await fetchCollectionDocs(
        this.collection,
        null,
        anonBoundedLimit !== null ? Math.min(200, anonBoundedLimit) : 200,
        {
          fieldFilter: {
            field: { fieldPath: "status" },
            op: "EQUAL",
            value: { stringValue: "published" },
          },
        },
        { cacheScope: "anon", skipCache: opts?.skipCache, selectFields },
      );
      docs = res.docs;
      error = res.error;
    } else if (this.table === "newsroom_social_queue" && !this.idToken) {
      const res = await queryPublicVideoQueue(
        anonBoundedLimit !== null ? Math.min(400, anonBoundedLimit) : 400,
        opts?.skipCache,
      );
      docs = res.docs;
      error = res.error;
    } else if (this.table === "tv_uploads" && !this.idToken) {
      const res = await fetchCollectionDocs(
        this.collection,
        null,
        anonBoundedLimit !== null ? Math.min(200, anonBoundedLimit) : 200,
        {
          fieldFilter: {
            field: { fieldPath: "status" },
            op: "EQUAL",
            value: { stringValue: "ready" },
          },
        },
        { cacheScope: "anon", skipCache: opts?.skipCache, selectFields },
      );
      docs = res.docs;
      error = res.error;
    } else if (this.table === "short_links" && !this.idToken) {
      const res = await fetchCollectionDocs(
        this.collection,
        null,
        anonBoundedLimit !== null ? Math.min(300, anonBoundedLimit) : 300,
        {
          fieldFilter: {
            field: { fieldPath: "status" },
            op: "EQUAL",
            value: { stringValue: "active" },
          },
        },
        { cacheScope: "anon", skipCache: opts?.skipCache, selectFields },
      );
      docs = res.docs;
      error = res.error;
    } else {
      const pushedWhere =
        this.mode === "insert" || this.mode === "upsert"
          ? undefined
          : this.buildWhereFilter(this.pushFilters);
      const indexSig = pushedWhere
        ? `${this.collection}|${this.pushFilterFields.slice().sort().join(",")}`
        : "";
      let res: { docs: FirestoreDocument[]; error: DbError | null };
      if (indexSig && this.pushFilters.length > 1 && isKnownMissingIndex(indexSig)) {
        res = {
          docs: [],
          error: { message: "Known missing composite index", code: "FAILED_PRECONDITION" },
        };
      } else {
        res = await fetchCollectionDocs(
          this.collection,
          this.idToken,
          requestedPageSize,
          pushedWhere,
          {
            cacheScope,
            ownerId: this.ownerId,
            skipCache: opts?.skipCache,
            paginate: shouldPaginate,
            maxTotalDocs,
            orderBy: pushedOrderBy,
            selectFields,
          },
        );
      }
      // Graceful fallback when a composite/range index does not exist in Firestore:
      // first try a single equality filter, then a bounded scan.
      if (res.error?.code === "FAILED_PRECONDITION" && pushedWhere) {
        if (indexSig && this.pushFilters.length > 1) {
          markMissingIndex(indexSig);
        }
        if (this.eqPushFilters.length > 0 && this.pushFilters.length > 1) {
          const fallbackLimit =
            this.limitVal !== null && !this.rangeVal
              ? Math.min(1000, Math.max(200, this.limitVal * 4))
              : 1000;
          res = await fetchCollectionDocs(
            this.collection,
            this.idToken,
            fallbackLimit,
            this.eqPushFilters[0],
            {
              cacheScope,
              ownerId: this.ownerId,
              skipCache: opts?.skipCache,
              paginate: false,
              selectFields,
            },
          );
        }
        if (res.error?.code === "FAILED_PRECONDITION") {
          const allowFullPaginate =
            minNeededForRange > 500 || (this.limitVal ?? 0) > 500 || this.countExact;
          res = await fetchCollectionDocs(this.collection, this.idToken, 500, undefined, {
            cacheScope,
            ownerId: this.ownerId,
            skipCache: opts?.skipCache,
            paginate: allowFullPaginate,
            maxTotalDocs,
            selectFields,
          });
        }
      }
      docs = res.docs;
      error = res.error;
      if (error && this.table === "news_posts") {
        docs = await queryPublishedArticles(500);
        if (docs.length > 0) error = null;
      } else if (error && this.table === "newsroom_data_cards") {
        docs = await queryPublishedDataCards(200);
        if (docs.length > 0) error = null;
      } else if (error && (this.table === "podcast_episodes" || this.table === "market_charts")) {
        const pub = await fetchCollectionDocs(
          this.collection,
          null,
          200,
          {
            fieldFilter: {
              field: { fieldPath: "status" },
              op: "EQUAL",
              value: { stringValue: "published" },
            },
          },
          { cacheScope: "anon", selectFields },
        );
        if (!pub.error) {
          docs = pub.docs;
          error = null;
        }
      } else if (error && this.table === "newsroom_social_queue") {
        const pub = await queryPublicVideoQueue(400, opts?.skipCache);
        if (!pub.error) {
          docs = pub.docs;
          error = null;
        }
      } else if (error && this.table === "short_links") {
        const pub = await fetchCollectionDocs(
          this.collection,
          null,
          300,
          {
            fieldFilter: {
              field: { fieldPath: "status" },
              op: "EQUAL",
              value: { stringValue: "active" },
            },
          },
          { cacheScope: "anon", selectFields },
        );
        if (!pub.error) {
          docs = pub.docs;
          error = null;
        }
      }
    }

    const rows = docs.map((d) => docToRow(d, this.table));
    return { rows, error };
  }

  private finalizeSelection(rows: Record<string, unknown>[]): QueryResult {
    const filtered = rows.filter((r) => this.filters.every((fn) => fn(r)));
    const totalCount = filtered.length;

    if (this.orders.length > 0) {
      filtered.sort((a, b) => {
        for (const ord of this.orders) {
          const av = resolveFieldValue(a, ord.field);
          const bv = resolveFieldValue(b, ord.field);
          if (ord.nullsFirst !== undefined) {
            const aNull = av === null || av === undefined;
            const bNull = bv === null || bv === undefined;
            if (aNull !== bNull) return aNull === ord.nullsFirst ? -1 : 1;
          }
          const cmp = compareValues(av, bv);
          if (cmp !== 0) return ord.ascending ? cmp : -cmp;
        }
        return 0;
      });
    }

    let sliced = filtered;
    if (this.rangeVal) {
      sliced = filtered.slice(this.rangeVal[0], this.rangeVal[1] + 1);
    } else if (this.limitVal !== null) {
      sliced = filtered.slice(0, this.limitVal);
    }

    if (this.headOnly) {
      return { data: null, count: this.countExact ? totalCount : undefined, error: null };
    }

    const projected = sliced.map((r) => projectCols(r, this.selectCols));
    if (this.singleMode === "single") {
      if (projected.length === 0) {
        return {
          data: null,
          error: { message: "No rows found", code: "NOT_FOUND" },
        };
      }
      return { data: projected[0], count: this.countExact ? totalCount : undefined, error: null };
    }
    if (this.singleMode === "maybeSingle") {
      return {
        data: projected[0] ?? null,
        count: this.countExact ? totalCount : undefined,
        error: null,
      };
    }

    return { data: projected, count: this.countExact ? totalCount : undefined, error: null };
  }

  private prepareWriteRow(input: Record<string, unknown>): {
    docId: string;
    fields: Record<string, unknown>;
  } {
    const nowIso = new Date().toISOString();
    const fields: Record<string, unknown> = { ...input };
    const docId = sanitizeDocId(
      String(
        fields["id"] ??
          (this.table === "news_posts" && fields["slug"] ? fields["slug"] : undefined) ??
          randomUUID(),
      ),
    );
    if (this.table === "news_posts") {
      fields["author_uid"] = this.ownerId ?? fields["author_uid"] ?? "admin-mwenendo";
      fields["created_at"] = fields["created_at"] ?? nowIso;
      fields["updated_at"] = nowIso;
      fields["created_at_ts"] = fields["created_at_ts"] ?? fields["created_at"];
      fields["updated_at_ts"] = nowIso;
      const allowedStatuses = new Set([
        "draft",
        "review",
        "scheduled",
        "published",
        "archived",
        "rejected",
      ]);
      const rawStatus = String(fields["status"] ?? "draft");
      fields["status"] = allowedStatuses.has(rawStatus) ? rawStatus : "draft";
      const allowedVisibility = new Set(["public", "private", "subscribers"]);
      const rawVisibility = String(fields["visibility"] ?? "public");
      fields["visibility"] = allowedVisibility.has(rawVisibility) ? rawVisibility : "public";
      fields["published_at"] =
        fields["published_at"] !== undefined
          ? fields["published_at"]
          : fields["status"] === "published" || fields["status"] === "scheduled"
            ? nowIso
            : null;
      if (typeof fields["title"] === "string") {
        fields["title"] = fields["title"].slice(0, 240);
      }
      if (typeof fields["body"] === "string") {
        fields["body"] = fields["body"].slice(0, 200000);
      }
      const rawSlug = String(fields["slug"] ?? docId)
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 140);
      fields["slug"] = rawSlug.length >= 2 ? rawSlug : `post-${docId.toLowerCase().slice(0, 16)}`;
      if (typeof fields["excerpt"] === "string") {
        fields["excerpt"] = fields["excerpt"].slice(0, 3500);
      }
      if (typeof fields["cover_image_url"] === "string") {
        fields["cover_image_url"] = fields["cover_image_url"].slice(0, 2048);
      }
      if (typeof fields["cover_alt"] === "string") {
        fields["cover_alt"] = fields["cover_alt"].slice(0, 400);
      }
      if (typeof fields["image_caption"] === "string") {
        fields["image_caption"] = fields["image_caption"].slice(0, 600);
      }
      if (typeof fields["image_credit"] === "string") {
        fields["image_credit"] = fields["image_credit"].slice(0, 240);
      }
      if (fields["image_type"] !== undefined && fields["image_type"] !== null) {
        const imgType = String(fields["image_type"]);
        fields["image_type"] =
          imgType === "ai" || imgType === "photo" || imgType === "collage" ? imgType : null;
      }
      if (fields["priority"] !== undefined && fields["priority"] !== null) {
        const num = Number(fields["priority"]);
        fields["priority"] = Number.isFinite(num) ? Math.max(1, Math.min(5, Math.round(num))) : 3;
      }
      if (typeof fields["section"] === "string") {
        fields["section"] = fields["section"].slice(0, 80);
      }
      if (typeof fields["author_name"] === "string") {
        fields["author_name"] = fields["author_name"].slice(0, 120);
      }
      if (typeof fields["content_type"] === "string") {
        fields["content_type"] = fields["content_type"].slice(0, 40);
      }
      if (Array.isArray(fields["tags"])) {
        fields["tags"] = fields["tags"].slice(0, 20).map((t) => String(t).slice(0, 120));
      }
      if (Array.isArray(fields["geographies"])) {
        fields["geographies"] = fields["geographies"]
          .slice(0, 15)
          .map((g) => String(g).slice(0, 120));
      }
      if (Array.isArray(fields["surfaces"])) {
        fields["surfaces"] = fields["surfaces"].slice(0, 4).map((s) => String(s).slice(0, 120));
      }
    } else if (this.table === "newsroom_media_chunks") {
      // firestore.rules enforces hasOnly(['object_id', 'chunk_index', 'data_b64']).
      delete fields["created_at"];
      delete fields["updated_at"];
    } else if (this.table === "newsroom_media_objects") {
      // firestore.rules forbids created_at on newsroom_media_objects.
      delete fields["created_at"];
      fields["updated_at"] = fields["updated_at"] ?? nowIso;
    } else {
      fields["created_at"] = fields["created_at"] ?? nowIso;
      fields["updated_at"] = nowIso;
      if (this.table === "news_media_gallery" || this.table === "newsroom_visual_assets") {
        fields["retired"] = fields["retired"] ?? false;
      }
      if (this.table === "newsroom_visual_assets") {
        fields["reuse_count"] = fields["reuse_count"] ?? 0;
      }
      if (this.table === "newsroom_leads") {
        if (fields["attempts"] === undefined || fields["attempts"] === null) {
          fields["attempts"] = 0;
        }
        if (fields["needs_review"] === undefined || fields["needs_review"] === null) {
          fields["needs_review"] = false;
        }
        if (fields["discovered_at"] === undefined || fields["discovered_at"] === null) {
          fields["discovered_at"] = fields["created_at"] ?? nowIso;
        }
      }
    }
    return { docId, fields };
  }

  async execute(): Promise<QueryResult> {
    if (this.mode === "select") {
      if (this.hasEmptyInFilter) {
        return this.headOnly
          ? { data: null, count: this.countExact ? 0 : undefined, error: null }
          : this.finalizeSelection([]);
      }
      const anonRestrictedTable = this.isAnonRestrictedTable();
      const canUseAggCount =
        this.headOnly &&
        this.countExact &&
        !this.rangeVal &&
        this.eqIdFilter === null &&
        !this.hasUnpushedFilter &&
        !this.hasUnpushedInCandidate(anonRestrictedTable) &&
        (Boolean(this.idToken) || !anonRestrictedTable);
      if (canUseAggCount) {
        const cacheScope = scopeForToken(this.idToken, this.ownerId);
        const aggWhere = this.buildWhereFilter(this.pushFilters);
        const aggSig = aggWhere
          ? `agg|${this.collection}|${this.pushFilterFields.slice().sort().join(",")}`
          : "";
        if (!aggSig || !isKnownMissingIndex(aggSig)) {
          const agg = await fetchCountAggregationRest(
            this.collection,
            this.idToken,
            aggWhere,
            cacheScope,
          );
          if (!agg.unsupported && !agg.error && agg.count !== null) {
            return { data: null, count: agg.count, error: null };
          }
          if (agg.error?.code === "429") {
            return { data: null, error: agg.error };
          }
          if (agg.error?.code === "FAILED_PRECONDITION" && aggSig && this.pushFilters.length > 1) {
            markMissingIndex(aggSig);
          }
        }
      }
      const { rows, error } = await this.loadRows();
      if (error) return { data: null, error };
      return this.finalizeSelection(rows);
    }

    if (this.mode === "insert" || this.mode === "upsert") {
      const list = Array.isArray(this.payload)
        ? (this.payload as Record<string, unknown>[])
        : [this.payload as Record<string, unknown>];
      const conflictKeys =
        this.mode === "upsert" && this.upsertOpts.onConflict
          ? this.upsertOpts.onConflict
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      const isDirectIdUpsert =
        this.mode === "upsert" &&
        conflictKeys.length === 1 &&
        conflictKeys[0] === "id" &&
        !this.upsertOpts.ignoreDuplicates &&
        this.table !== "news_posts";
      const existingRows =
        conflictKeys.length > 0 && !isDirectIdUpsert
          ? (await this.loadRows({ skipCache: true })).rows
          : [];
      const written: Record<string, unknown>[] = [];
      for (const item of list) {
        const { docId, fields } = this.prepareWriteRow(item);
        if (isDirectIdUpsert) {
          const { doc, error } = await patchDocRest(this.collection, docId, fields, this.idToken);
          if (error) return { data: null, error };
          written.push(doc ? docToRow(doc, this.table) : { id: docId, ...fields });
          continue;
        }
        if (conflictKeys.length > 0 && conflictKeys.every((k) => fields[k] !== undefined)) {
          const existing = existingRows.find((r) => conflictKeys.every((k) => r[k] === fields[k]));
          if (existing) {
            if (this.upsertOpts.ignoreDuplicates) {
              written.push(existing);
              continue;
            }
            const updatePatch = { ...fields };
            if (this.table === "news_posts") {
              if (existing["author_uid"]) delete updatePatch["author_uid"];
              if (existing["created_at_ts"]) delete updatePatch["created_at_ts"];
              if (existing["created_at"]) delete updatePatch["created_at"];
            }
            const { doc, error } = await patchDocRest(
              this.collection,
              String(existing["id"]),
              updatePatch,
              this.idToken,
            );
            if (error) return { data: null, error };
            const updatedRow = doc ? docToRow(doc, this.table) : { ...existing, ...updatePatch };
            written.push(updatedRow);
            continue;
          }
        }
        const { doc, error } = await upsertDocRest(this.collection, docId, fields, this.idToken);
        if (error) return { data: null, error };
        const createdRow = doc ? docToRow(doc, this.table) : { id: docId, ...fields };
        if (conflictKeys.length > 0) existingRows.push(createdRow);
        written.push(createdRow);
      }
      invalidateCollectionCache(this.collection);
      if (this.singleMode === "single" || this.singleMode === "maybeSingle") {
        return { data: written[0] ?? null, error: null };
      }
      return { data: written, error: null };
    }

    if (this.mode === "update") {
      const patch = {
        ...(this.payload as Record<string, unknown>),
        updated_at: new Date().toISOString(),
      };
      if (this.table === "news_posts") {
        patch["updated_at_ts"] = patch["updated_at"];
        // Never clobber immutable ownership or creation timestamps on partial updates.
        delete patch["author_uid"];
        delete patch["created_at"];
        delete patch["created_at_ts"];
        if (patch["status"] !== undefined) {
          const allowedStatuses = new Set([
            "draft",
            "review",
            "scheduled",
            "published",
            "archived",
            "rejected",
          ]);
          const rawStatus = String(patch["status"]);
          patch["status"] = allowedStatuses.has(rawStatus) ? rawStatus : "draft";
        }
        if (patch["visibility"] !== undefined) {
          const allowedVisibility = new Set(["public", "private", "subscribers"]);
          const rawVisibility = String(patch["visibility"]);
          patch["visibility"] = allowedVisibility.has(rawVisibility) ? rawVisibility : "public";
        }
      }

      if (this.filters.length === 1 && this.eqIdFilter) {
        const { doc, error: pErr } = await patchDocRest(
          this.collection,
          this.eqIdFilter,
          patch,
          this.idToken,
        );
        if (pErr) {
          if (pErr.code === "NOT_FOUND") {
            return this.singleMode === "single"
              ? { data: null, error: pErr }
              : this.singleMode === "maybeSingle"
                ? { data: null, error: null }
                : { data: [], error: null };
          }
          return { data: null, error: pErr };
        }
        invalidateCollectionCache(this.collection);
        const updatedRow = doc?.name
          ? docToRow(doc, this.table)
          : { id: this.eqIdFilter, ...patch };
        if (this.singleMode === "single" || this.singleMode === "maybeSingle") {
          return { data: updatedRow, error: null };
        }
        return { data: [updatedRow], error: null };
      }

      const { rows, error } = await this.loadRows({ skipCache: true });
      if (error) return { data: null, error };
      const targets = rows.filter((r) => this.filters.every((fn) => fn(r)));
      const updated: Record<string, unknown>[] = [];
      for (const target of targets) {
        const { doc, error: pErr } = await patchDocRest(
          this.collection,
          String(target["id"]),
          patch,
          this.idToken,
        );
        if (pErr) return { data: null, error: pErr };
        updated.push(doc ? docToRow(doc, this.table) : { ...target, ...patch });
      }
      invalidateCollectionCache(this.collection);
      if (this.singleMode === "single" || this.singleMode === "maybeSingle") {
        return { data: updated[0] ?? null, error: null };
      }
      return { data: updated, error: null };
    }

    if (this.mode === "delete") {
      if (this.filters.length === 1 && this.eqIdFilter) {
        const { error: dErr } = await deleteDocRest(this.collection, this.eqIdFilter, this.idToken);
        if (dErr) return { data: null, error: dErr };
        invalidateCollectionCache(this.collection);
        return { data: [{ id: this.eqIdFilter }], error: null };
      }

      const { rows, error } = await this.loadRows({ skipCache: true });
      if (error) return { data: null, error };
      const targets = rows.filter((r) => this.filters.every((fn) => fn(r)));
      for (const target of targets) {
        const { error: dErr } = await deleteDocRest(
          this.collection,
          String(target["id"]),
          this.idToken,
        );
        if (dErr) return { data: null, error: dErr };
      }
      invalidateCollectionCache(this.collection);
      return { data: targets, error: null };
    }

    return { data: null, error: { message: "Unsupported Firestore operation" } };
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  catch<TResult = never>(
    onrejected?: ((reason: unknown) => TResult | PromiseLike<TResult>) | null,
  ): Promise<QueryResult | TResult> {
    return this.execute().catch(onrejected);
  }

  finally(onfinally?: (() => void) | null): Promise<QueryResult> {
    return this.execute().finally(onfinally);
  }
}

const MEDIA_OBJECTS_COLLECTION = "newsroom_media_objects";
const MEDIA_CHUNKS_COLLECTION = "newsroom_media_chunks";
const MEDIA_CHUNK_B64_LIMIT = 440_000;
const FIRESTORE_MEDIA_MAX_BYTES = 26 * 1024 * 1024;

export function mediaObjectId(path: string): string {
  const cleanPath = path.replace(/^\/+/, "");
  return `m_${createHash("sha256").update(cleanPath).digest("hex").slice(0, 48)}`;
}

async function fetchDocRest(
  collection: string,
  docId: string,
  idToken?: string | null,
  ownerId?: string | null,
  skipCache?: boolean,
): Promise<{ doc: FirestoreDocument | null; error: DbError | null }> {
  const scope = scopeForToken(idToken, ownerId);
  const cacheKey = `${collection}|${docId}|${scope}`;
  const now = Date.now();
  if (!skipCache) {
    const cached = DOC_READ_CACHE.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return { doc: cached.doc, error: null };
    }
  }
  if (isFirestoreQuotaCooldownActive()) {
    const stale = getStaleBackupSingleDoc(cacheKey);
    if (stale !== undefined) {
      return { doc: stale, error: null };
    }
    return {
      doc: null,
      error: { message: "Firestore quota cooldown active (429)", code: "429" },
    };
  }
  const existingFlight = !skipCache ? IN_FLIGHT_DOC_READS.get(cacheKey) : undefined;
  if (existingFlight) return existingFlight;

  const promise = (async (): Promise<{ doc: FirestoreDocument | null; error: DbError | null }> => {
    try {
      const res = await fetch(
        `${FIRESTORE_BASE}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`,
        {
          method: "GET",
          headers: authHeaders(idToken),
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (res.status === 404) return { doc: null, error: null };
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        if (isQuotaExhaustedResponse(res.status, txt)) {
          triggerQuotaCooldown();
          const stale = getStaleBackupSingleDoc(cacheKey);
          if (stale !== undefined) {
            return { doc: stale, error: null };
          }
          return {
            doc: null,
            error: {
              message: `Firestore get failed (429): ${txt.slice(0, 180)}`,
              code: "429",
            },
          };
        }
        return {
          doc: null,
          error: { message: `Firestore get failed (${res.status}): ${txt.slice(0, 180)}` },
        };
      }
      const parsed = (await res.json()) as FirestoreDocument | null;
      if (!parsed || typeof parsed !== "object" || typeof parsed.name !== "string") {
        return { doc: null, error: null };
      }
      const fetchedAt = Date.now();
      const entry: CachedSingleDocEntry = {
        collection,
        doc: parsed,
        fetchedAt,
        expiresAt: fetchedAt + ttlForCollection(collection, Boolean(idToken)),
      };
      setBoundedCacheEntry(DOC_READ_CACHE, cacheKey, entry);
      setBoundedCacheEntry(STALE_DOC_BACKUP_CACHE, cacheKey, entry);
      return { doc: parsed, error: null };
    } catch (e) {
      const stale = getStaleBackupSingleDoc(cacheKey);
      if (stale !== undefined) {
        return { doc: stale, error: null };
      }
      return {
        doc: null,
        error: { message: e instanceof Error ? e.message : String(e) },
      };
    } finally {
      IN_FLIGHT_DOC_READS.delete(cacheKey);
    }
  })();

  if (!skipCache) IN_FLIGHT_DOC_READS.set(cacheKey, promise);
  return promise;
}

export async function readMediaManifestAndBytes(
  path: string,
  idToken?: string | null,
): Promise<{
  storageBackend: "firebase_storage" | "firestore_chunks";
  contentType: string;
  downloadToken: string | null;
  bytes: Buffer | null;
} | null> {
  const cleanPath = path.replace(/^\/+/, "");
  const objectId = mediaObjectId(cleanPath);
  const { doc } = await fetchDocRest(MEDIA_OBJECTS_COLLECTION, objectId, idToken);
  if (!doc) return null;
  const row = docToRow(doc, MEDIA_OBJECTS_COLLECTION);
  const storageBackend =
    row["storage_backend"] === "firestore_chunks" ? "firestore_chunks" : "firebase_storage";
  const contentType = String(row["content_type"] ?? "application/octet-stream");
  const downloadToken = row["download_token"] ? String(row["download_token"]) : null;
  if (storageBackend === "firebase_storage") {
    return { storageBackend, contentType, downloadToken, bytes: null };
  }
  const chunkCount = Math.max(0, Number(row["chunk_count"] ?? 0));
  if (chunkCount <= 0) {
    return { storageBackend, contentType, downloadToken: null, bytes: Buffer.alloc(0) };
  }
  const parts: string[] = new Array(chunkCount).fill("");
  for (let start = 0; start < chunkCount; start += 8) {
    const batch = Array.from({ length: Math.min(8, chunkCount - start) }, (_, offset) => {
      const idx = start + offset;
      return fetchDocRest(MEDIA_CHUNKS_COLLECTION, `${objectId}_${idx}`, idToken).then((r) => ({
        idx,
        doc: r.doc,
      }));
    });
    const results = await Promise.all(batch);
    for (const r of results) {
      if (!r.doc) return null;
      const chunkRow = docToRow(r.doc, MEDIA_CHUNKS_COLLECTION);
      parts[r.idx] = String(chunkRow["data_b64"] ?? "");
    }
  }
  return {
    storageBackend: "firestore_chunks",
    contentType,
    downloadToken: null,
    bytes: Buffer.from(parts.join(""), "base64"),
  };
}

async function writeMediaToFirestoreChunks(args: {
  cleanPath: string;
  bucket: string;
  contentType: string;
  bytes: Uint8Array;
  idToken?: string | null;
}): Promise<{ error: { message: string } | null }> {
  if (args.bytes.byteLength > FIRESTORE_MEDIA_MAX_BYTES) {
    return {
      error: {
        message: `File exceeds the ${FIRESTORE_MEDIA_MAX_BYTES / 1024 / 1024} MB fallback limit`,
      },
    };
  }
  const objectId = mediaObjectId(args.cleanPath);
  const b64 = Buffer.from(args.bytes).toString("base64");
  const chunks: string[] = [];
  for (let offset = 0; offset < b64.length; offset += MEDIA_CHUNK_B64_LIMIT) {
    chunks.push(b64.slice(offset, offset + MEDIA_CHUNK_B64_LIMIT));
  }
  if (chunks.length === 0) chunks.push("");

  for (let start = 0; start < chunks.length; start += 4) {
    const results = await Promise.all(
      chunks.slice(start, start + 4).map((slice, offset) => {
        const idx = start + offset;
        return upsertDocRest(
          MEDIA_CHUNKS_COLLECTION,
          `${objectId}_${idx}`,
          {
            object_id: objectId,
            chunk_index: idx,
            data_b64: slice,
          },
          args.idToken,
        );
      }),
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) return { error: failed.error };
  }

  const { error } = await upsertDocRest(
    MEDIA_OBJECTS_COLLECTION,
    objectId,
    {
      path: args.cleanPath,
      bucket: args.bucket,
      content_type: args.contentType,
      byte_length: args.bytes.byteLength,
      storage_backend: "firestore_chunks",
      download_token: null,
      chunk_count: chunks.length,
      updated_at: new Date().toISOString(),
    },
    args.idToken,
  );
  if (error) return { error };
  invalidateCollectionCache(MEDIA_OBJECTS_COLLECTION);
  return { error: null };
}

function storageAuthHeaders(
  idToken?: string | null,
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (idToken) headers["Authorization"] = `Firebase ${idToken}`;
  return headers;
}

function proxyMediaPath(cleanPath: string, download?: string | boolean): string {
  const b64 = Buffer.from(cleanPath)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const base = `/api/public/news-image/${b64}`;
  if (typeof download === "string" && download) {
    return `${base}?download=${encodeURIComponent(download)}`;
  }
  return base;
}

function createStorageClient(idToken?: string | null) {
  return {
    from(bucket: string) {
      return {
        async upload(
          path: string,
          data: Uint8Array | ArrayBuffer | Blob | string,
          opts?: { contentType?: string; upsert?: boolean },
        ): Promise<{ data: { path: string } | null; error: { message: string } | null }> {
          const cleanPath = path.replace(/^\/+/, "");
          const contentType = opts?.contentType || "application/octet-stream";
          const body =
            typeof data === "string"
              ? Buffer.from(data)
              : data instanceof Uint8Array
                ? data
                : data instanceof ArrayBuffer
                  ? new Uint8Array(data)
                  : new Uint8Array(await data.arrayBuffer());

          let storageErrorMessage = "";
          if (STORAGE_BUCKET) {
            try {
              const res = await fetch(
                `${STORAGE_UPLOAD_BASE}?uploadType=media&name=${encodeURIComponent(cleanPath)}`,
                {
                  method: "POST",
                  headers: storageAuthHeaders(idToken, { "Content-Type": contentType }),
                  body: body as BodyInit,
                  signal: AbortSignal.timeout(30_000),
                },
              );
              if (res.ok) {
                const json = (await res.json().catch(() => null)) as {
                  downloadTokens?: string;
                } | null;
                const downloadToken =
                  String(json?.downloadTokens ?? "")
                    .split(",")
                    .map((s) => s.trim())
                    .find(Boolean) ?? null;
                if (idToken) {
                  await upsertDocRest(
                    MEDIA_OBJECTS_COLLECTION,
                    mediaObjectId(cleanPath),
                    {
                      path: cleanPath,
                      bucket,
                      content_type: contentType,
                      byte_length: body.byteLength,
                      storage_backend: "firebase_storage",
                      download_token: downloadToken,
                      chunk_count: 0,
                      updated_at: new Date().toISOString(),
                    },
                    idToken,
                  ).catch(() => undefined);
                }
                return { data: { path: cleanPath }, error: null };
              }
              const txt = await res.text().catch(() => "");
              storageErrorMessage = `Firebase Storage upload failed (${res.status}): ${txt.slice(0, 180)}`;
            } catch (e) {
              storageErrorMessage = e instanceof Error ? e.message : String(e);
            }
          } else {
            storageErrorMessage = "Firebase Storage bucket is not configured";
          }

          if (idToken && body.byteLength <= FIRESTORE_MEDIA_MAX_BYTES) {
            const fallback = await writeMediaToFirestoreChunks({
              cleanPath,
              bucket,
              contentType,
              bytes: body,
              idToken,
            });
            if (!fallback.error) {
              return { data: { path: cleanPath }, error: null };
            }
            return {
              data: null,
              error: {
                message: `${storageErrorMessage}; Firestore fallback failed: ${fallback.error.message}`,
              },
            };
          }

          return {
            data: null,
            error: { message: storageErrorMessage || "Upload failed" },
          };
        },
        async createSignedUrl(
          path: string,
          _expiresIn: number,
          opts?: { download?: string | boolean },
        ) {
          const cleanPath = path.replace(/^\/+/, "");
          const manifest = await readMediaManifestAndBytes(cleanPath, idToken).catch(() => null);
          if (manifest?.storageBackend === "firebase_storage" && manifest.downloadToken) {
            const encoded = encodeURIComponent(cleanPath);
            const url = new URL(`${STORAGE_UPLOAD_BASE}/${encoded}`);
            url.searchParams.set("alt", "media");
            url.searchParams.set("token", manifest.downloadToken);
            if (typeof opts?.download === "string") {
              url.searchParams.set(
                "response-content-disposition",
                `attachment; filename="${opts.download}"`,
              );
            }
            return { data: { signedUrl: url.toString() }, error: null };
          }
          return { data: { signedUrl: proxyMediaPath(cleanPath, opts?.download) }, error: null };
        },
        async createSignedUploadUrl(path: string) {
          const cleanPath = path.replace(/^\/+/, "");
          return { data: { path: cleanPath, token: "firebase-direct" }, error: null };
        },
        async download(path: string) {
          const cleanPath = path.replace(/^\/+/, "");
          const manifest = await readMediaManifestAndBytes(cleanPath, idToken).catch(() => null);
          if (manifest?.storageBackend === "firestore_chunks" && manifest.bytes) {
            return {
              data: new Blob([new Uint8Array(manifest.bytes)], { type: manifest.contentType }),
              error: null,
            };
          }
          if (STORAGE_BUCKET) {
            const url = new URL(`${STORAGE_UPLOAD_BASE}/${encodeURIComponent(cleanPath)}`);
            url.searchParams.set("alt", "media");
            if (manifest?.downloadToken) url.searchParams.set("token", manifest.downloadToken);
            const res = await fetch(url.toString(), {
              headers: storageAuthHeaders(idToken),
              signal: AbortSignal.timeout(20_000),
            }).catch(() => null);
            if (res?.ok) {
              return { data: await res.blob(), error: null };
            }
            return {
              data: null,
              error: {
                message: `Firebase Storage download failed (${res?.status ?? "network"})`,
              },
            };
          }
          return { data: null, error: { message: "Media object not found" } };
        },
        async remove(paths: string[]) {
          for (const p of paths) {
            const cleanPath = p.replace(/^\/+/, "");
            if (STORAGE_BUCKET) {
              await fetch(`${STORAGE_UPLOAD_BASE}/${encodeURIComponent(cleanPath)}`, {
                method: "DELETE",
                headers: storageAuthHeaders(idToken),
                signal: AbortSignal.timeout(12_000),
              }).catch(() => undefined);
            }
            const objectId = mediaObjectId(cleanPath);
            const manifest = await readMediaManifestAndBytes(cleanPath, idToken).catch(() => null);
            if (manifest?.storageBackend === "firestore_chunks") {
              const { doc } = await fetchDocRest(MEDIA_OBJECTS_COLLECTION, objectId, idToken);
              const count = Number(
                doc ? (docToRow(doc, MEDIA_OBJECTS_COLLECTION)["chunk_count"] ?? 0) : 0,
              );
              for (let i = 0; i < count; i += 1) {
                await deleteDocRest(MEDIA_CHUNKS_COLLECTION, `${objectId}_${i}`, idToken).catch(
                  () => undefined,
                );
              }
            }
            await deleteDocRest(MEDIA_OBJECTS_COLLECTION, objectId, idToken).catch(() => undefined);
          }
          if (paths.length > 0) {
            invalidateCollectionCache(MEDIA_OBJECTS_COLLECTION);
            invalidateCollectionCache(MEDIA_CHUNKS_COLLECTION);
          }
          return { data: paths, error: null };
        },
        getPublicUrl(path: string) {
          const cleanPath = path.replace(/^\/+/, "");
          return {
            data: {
              publicUrl: proxyMediaPath(cleanPath),
            },
          };
        },
        async list(
          prefix = "",
          opts?: { search?: string; limit?: number },
        ): Promise<{ data: Array<{ name: string }> | null; error: { message: string } | null }> {
          const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
          const searchPrefix = opts?.search
            ? cleanPrefix
              ? `${cleanPrefix}/${opts.search.replace(/^\/+/, "")}`
              : opts.search.replace(/^\/+/, "")
            : cleanPrefix
              ? `${cleanPrefix}/`
              : "";
          try {
            if (STORAGE_BUCKET) {
              const url = new URL(STORAGE_UPLOAD_BASE);
              if (searchPrefix) url.searchParams.set("prefix", searchPrefix);
              if (opts?.limit) url.searchParams.set("maxResults", String(opts.limit));
              const res = await fetch(url.toString(), {
                headers: storageAuthHeaders(idToken),
                signal: AbortSignal.timeout(12_000),
              });
              if (res.ok) {
                const json = (await res.json()) as { items?: Array<{ name?: string }> };
                const rows = (json.items ?? [])
                  .map((item) => item.name ?? "")
                  .filter(Boolean)
                  .map((fullName) => ({
                    name:
                      cleanPrefix && fullName.startsWith(`${cleanPrefix}/`)
                        ? fullName.slice(cleanPrefix.length + 1)
                        : (fullName.split("/").pop() ?? fullName),
                  }));
                return { data: rows, error: null };
              }
            }
            const { docs } = await fetchCollectionDocs(MEDIA_OBJECTS_COLLECTION, idToken, 300);
            const rows = docs
              .map((d) => String(docToRow(d, MEDIA_OBJECTS_COLLECTION)["path"] ?? ""))
              .filter((p) => p && (!searchPrefix || p.startsWith(searchPrefix)))
              .slice(0, opts?.limit ?? 100)
              .map((fullName) => ({
                name:
                  cleanPrefix && fullName.startsWith(`${cleanPrefix}/`)
                    ? fullName.slice(cleanPrefix.length + 1)
                    : (fullName.split("/").pop() ?? fullName),
              }));
            return { data: rows, error: null };
          } catch (e) {
            return {
              data: null,
              error: { message: e instanceof Error ? e.message : String(e) },
            };
          }
        },
      };
    },
  };
}

export function createFirestoreDbClient(opts?: {
  idToken?: string | null;
  userId?: string | null;
  email?: string | null;
}) {
  const idToken = opts?.idToken ?? null;
  const userId = opts?.userId ?? null;
  const email = opts?.email?.toLowerCase() ?? null;

  return {
    __firebaseNative: true as const,
    currentUserId: userId,
    from(table: string) {
      return new FirestoreTableQuery(table, idToken, userId);
    },
    storage: createStorageClient(idToken),
    async rpc(fnName: string, args: Record<string, unknown> = {}): Promise<QueryResult> {
      if (fnName === "has_role") {
        const uid = String(args["_user_id"] ?? userId ?? "");
        const wanted = String(args["_role"] ?? "").toLowerCase();
        if (email === "mwenendo360@gmail.com") return { data: true, error: null };
        if (!uid) return { data: false, error: null };
        const { docs } = await fetchCollectionDocs(
          "user_roles",
          idToken,
          20,
          {
            fieldFilter: {
              field: { fieldPath: "user_id" },
              op: "EQUAL",
              value: { stringValue: uid },
            },
          },
          { cacheScope: scopeForToken(idToken, userId) },
        );
        const match = docs
          .map((d) => docToRow(d, "user_roles"))
          .some((r) => r["user_id"] === uid && String(r["role"] ?? "").toLowerCase() === wanted);
        return { data: match, error: null };
      }
      if (fnName === "increment_short_link_click") {
        const id = String(args["_id"] ?? "");
        if (!id) return { data: null, error: null };
        const { docs } = await fetchCollectionDocs("short_links", idToken, 200, undefined, {
          cacheScope: scopeForToken(idToken, userId),
        });
        const existing = docs.map((d) => docToRow(d, "short_links")).find((r) => r["id"] === id);
        if (existing) {
          const nextClicks = Number(existing["clicks"] ?? 0) + 1;
          await patchDocRest("short_links", id, { clicks: nextClicks }, idToken);
          invalidateCollectionCache("short_links");
        }
        return { data: null, error: null };
      }
      if (fnName === "approve_article_publication") {
        const postId = String(args["_post_id"] ?? args["p_post_id"] ?? "");
        if (!postId) return { data: null, error: { message: "Missing post id" } };
        const now = new Date().toISOString();
        const { error } = await patchDocRest(
          "articles",
          postId,
          {
            status: "published",
            desk_stage: "published",
            published_at: now,
            updated_at: now,
            updated_at_ts: now,
          },
          idToken,
        );
        invalidateCollectionCache("articles");
        return { data: null, error };
      }
      if (fnName === "approve_article_revision" || fnName === "reject_article_revision") {
        const versionId = String(args["p_version_id"] ?? args["_version_id"] ?? "");
        const postIdArg = String(args["_post_id"] ?? args["p_post_id"] ?? "");
        if (!versionId && !postIdArg) {
          return { data: null, error: { message: "Missing post or version id" } };
        }
        const approved = fnName === "approve_article_revision";
        const now = new Date().toISOString();
        let targetPostId = postIdArg;
        if (versionId) {
          const { docs } = await fetchCollectionDocs(
            "news_article_versions",
            idToken,
            200,
            undefined,
            {
              cacheScope: scopeForToken(idToken, userId),
              skipCache: true,
            },
          );
          const versionRow = docs
            .map((d) => docToRow(d, "news_article_versions"))
            .find((r) => r["id"] === versionId);
          if (versionRow) {
            targetPostId = targetPostId || String(versionRow["post_id"] ?? "");
            const nextMeta = {
              ...(isPlainObject(versionRow["metadata"]) ? versionRow["metadata"] : {}),
              state: approved ? "approved" : "rejected",
              reviewed_at: now,
            };
            await patchDocRest(
              "news_article_versions",
              versionId,
              { metadata: nextMeta, updated_at: now },
              idToken,
            );
            invalidateCollectionCache("news_article_versions");
          }
        }
        if (targetPostId) {
          const { error } = await patchDocRest(
            "articles",
            targetPostId,
            {
              revision_status: approved ? "approved" : "rejected",
              updated_at: now,
              updated_at_ts: now,
            },
            idToken,
          );
          invalidateCollectionCache("articles");
          return { data: null, error };
        }
        return { data: null, error: null };
      }
      if (fnName === "apply_credit_transaction") {
        return { data: { balance_after: 1000, granted: 0 }, error: null };
      }
      return { data: null, error: null };
    },
  };
}

export type FirestoreDbClient = ReturnType<typeof createFirestoreDbClient>;

const defaultFirestoreAdmin = createFirestoreDbClient();
const activeDbStorage = new AsyncLocalStorage<FirestoreDbClient>();

/** Returns the active authenticated Firebase user ID bound to this async execution context, if any. */
export function getActiveFirestoreUserId(): string | null {
  return activeDbStorage.getStore()?.currentUserId ?? null;
}

/** Runs `fn` with an authenticated Firestore client bound to `firestoreAdmin` for the async call tree. */
export function runWithFirestoreDb<T>(db: FirestoreDbClient, fn: () => T): T {
  return activeDbStorage.run(db, fn);
}

export const firestoreAdmin: FirestoreDbClient = new Proxy(defaultFirestoreAdmin, {
  get(_target, prop, receiver) {
    const active = activeDbStorage.getStore() ?? defaultFirestoreAdmin;
    const value = Reflect.get(active, prop, receiver);
    return typeof value === "function" ? value.bind(active) : value;
  },
  has(_target, prop) {
    const active = activeDbStorage.getStore() ?? defaultFirestoreAdmin;
    return prop in active;
  },
});
