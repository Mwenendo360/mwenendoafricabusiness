// ── Source Access Policy ───────────────────────────────────────────────────
// One gate for every place the newsroom touches the outside world.
//
// Rule: only sources that are ENABLED in source management may be fetched,
// scraped, searched, quoted, corroborated or attributed. A disabled source is
// treated as completely unavailable — including through search results, cached
// snippets, aggregator pages and previously stored signals — until an
// administrator switches it back on.
//
// Official/primary sources (government, parliament, regulators, courts,
// multilateral bodies, universities) are always reachable unless a matching
// registry row is explicitly disabled: they are the origin of a story, not a
// competing publication.

import { firestoreAdmin } from "@/lib/firebase/db.server";

export type SourcePolicy = {
  enabled: Set<string>;
  disabled: Set<string>;
  names: Map<string, string>;
  tiers: Map<string, number>;
  loadedAt: number;
};

const TTL_MS = 30 * 60_000;
let cache: SourcePolicy | null = null;
let inflight: Promise<SourcePolicy> | null = null;

/** Hosts used only as transport (their links resolve to real publishers). */
export const TRANSPORT_HOSTS = ["news.google.com", "google.com", "news.yahoo.com", "flipboard.com"];

const PRIMARY_HINTS = [
  ".go.ke",
  ".gov",
  ".gov.uk",
  ".govt.nz",
  ".gob.",
  ".int",
  ".edu",
  ".ac.ke",
  ".ac.uk",
  "parliament.",
  "statehouse",
  "judiciary",
  "treasury.",
  "centralbank",
  "who.int",
  "worldbank.org",
  "imf.org",
  "un.org",
  "unicef.org",
  "africanunion.org",
  "au.int",
];

export function hostOf(value: string): string {
  if (!value) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  try {
    return new URL(raw.startsWith("http") ? raw : `https://${raw}`).hostname
      .replace(/^www\./, "")
      .toLowerCase();
  } catch {
    return raw.replace(/^www\./, "").toLowerCase();
  }
}

export function isPrimaryOfficialHost(value: string): boolean {
  const h = hostOf(value);
  if (!h) return false;
  return PRIMARY_HINTS.some((hint) => h.includes(hint.replace(/^\./, "")) || h.endsWith(hint));
}

export function isTransportHost(value: string): boolean {
  const h = hostOf(value);
  return !!h && TRANSPORT_HOSTS.some((t) => h === t || h.endsWith(`.${t}`));
}

function matches(host: string, registry: Set<string>): string | null {
  for (const d of registry) {
    if (host === d || host.endsWith(`.${d}`) || d.endsWith(`.${host}`)) return d;
  }
  return null;
}

async function load(): Promise<{ policy: SourcePolicy; ok: boolean }> {
  const policy: SourcePolicy = {
    enabled: new Set(),
    disabled: new Set(),
    names: new Map(),
    tiers: new Map(),
    loadedAt: Date.now(),
  };
  try {
    const [pubsRes, socialRes] = await Promise.all([
      firestoreAdmin
        .from("newsroom_sources")
        .select("name, domain, url, tier, enabled")
        .limit(2000),
      firestoreAdmin
        .from("newsroom_social_accounts")
        .select("platform, handle, enabled")
        .limit(500),
    ]);
    if (pubsRes.error || socialRes.error) {
      return { policy, ok: false };
    }
    const pubs = pubsRes.data;
    const social = socialRes.data;
    for (const row of (pubs ?? []) as Array<{
      name?: string | null;
      domain?: string | null;
      url?: string | null;
      tier?: number | null;
      enabled?: boolean | null;
    }>) {
      const host = hostOf(row.domain || row.url || "");
      if (!host) continue;
      if (row.enabled === false) {
        policy.disabled.add(host);
        policy.enabled.delete(host);
      } else if (!policy.disabled.has(host)) {
        policy.enabled.add(host);
        policy.names.set(host, (row.name || host).trim());
        policy.tiers.set(host, typeof row.tier === "number" ? row.tier : 3);
      }
    }
    for (const row of (social ?? []) as Array<{
      platform?: string | null;
      enabled?: boolean | null;
    }>) {
      const host =
        row.platform === "facebook"
          ? "facebook.com"
          : row.platform === "instagram"
            ? "instagram.com"
            : row.platform === "linkedin"
              ? "linkedin.com"
              : row.platform === "youtube"
                ? "youtube.com"
                : row.platform === "tiktok"
                  ? "tiktok.com"
                  : row.platform === "threads"
                    ? "threads.net"
                    : "x.com";
      if (row.enabled === false) continue;
      policy.enabled.add(host);
    }
    return { policy, ok: true };
  } catch {
    /* leave the policy empty — see sourceAllowed(): an empty registry fails open */
    return { policy, ok: false };
  }
}

export async function sourcePolicy(force = false): Promise<SourcePolicy> {
  if (!force && cache && Date.now() - cache.loadedAt < TTL_MS) return cache;
  if (!inflight) {
    inflight = load()
      .then(({ policy, ok }) => {
        if (ok) {
          cache = policy;
          return policy;
        }
        // Preserve the previous valid policy during transient errors / 429 cooldown.
        return cache ?? policy;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** Drop the cache so an admin toggle takes effect immediately. */
export function invalidateSourcePolicy() {
  cache = null;
}

export type AccessDecision = { allowed: boolean; reason: string; domain: string; primary: boolean };

export function decide(policy: SourcePolicy, urlOrDomain: string): AccessDecision {
  const domain = hostOf(urlOrDomain);
  const primary = isPrimaryOfficialHost(domain);
  if (!domain) return { allowed: false, reason: "no_domain", domain, primary };

  const blocked = matches(domain, policy.disabled);
  if (blocked) return { allowed: false, reason: `source_disabled:${blocked}`, domain, primary };

  // No registry loaded (cold start / DB hiccup): never hard-stop the newsroom.
  if (policy.enabled.size === 0)
    return { allowed: true, reason: "registry_unavailable", domain, primary };

  if (isTransportHost(domain)) return { allowed: true, reason: "transport", domain, primary };
  if (matches(domain, policy.enabled)) return { allowed: true, reason: "enabled", domain, primary };
  if (primary) return { allowed: true, reason: "primary_official", domain, primary };
  return { allowed: false, reason: "not_enabled", domain, primary };
}

/** True when the newsroom may touch this URL/domain for any purpose. */
export async function sourceAllowed(urlOrDomain: string): Promise<boolean> {
  return decide(await sourcePolicy(), urlOrDomain).allowed;
}

export async function accessDecision(urlOrDomain: string): Promise<AccessDecision> {
  return decide(await sourcePolicy(), urlOrDomain);
}

/** Filter any list of items down to sources the newsroom is allowed to use. */
export async function filterAllowed<T>(
  items: T[],
  urlOf: (item: T) => string,
): Promise<{ kept: T[]; dropped: Array<{ domain: string; reason: string }> }> {
  const policy = await sourcePolicy();
  const kept: T[] = [];
  const dropped: Array<{ domain: string; reason: string }> = [];
  for (const item of items) {
    const d = decide(policy, urlOf(item));
    if (d.allowed && !isTransportHost(d.domain)) kept.push(item);
    else if (d.allowed) kept.push(item);
    else dropped.push({ domain: d.domain, reason: d.reason });
  }
  return { kept, dropped };
}

/** Publisher display name for an enabled domain, when the registry knows one. */
export async function registryName(urlOrDomain: string): Promise<string | null> {
  const policy = await sourcePolicy();
  const host = hostOf(urlOrDomain);
  const hit = matches(host, policy.enabled);
  return hit ? (policy.names.get(hit) ?? hit) : null;
}

export async function registryTier(urlOrDomain: string): Promise<number | null> {
  const policy = await sourcePolicy();
  const host = hostOf(urlOrDomain);
  const hit = matches(host, policy.enabled);
  return hit ? (policy.tiers.get(hit) ?? 3) : null;
}
