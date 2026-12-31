import { firestoreAdmin } from "@/lib/firebase/db.server";

/**
 * One merged registry of every place Mwenendo gathers stories from:
 * the curated newsroom publishers (newsroom_sources) plus the approved
 * social accounts (newsroom_social_accounts). Manual tools such as the
 * "Fetch top 10" headline picker read from the same registry the
 * autonomous Command Centre uses, so both work off one source list.
 */

export type RegistryPublisher = { domain: string; name: string };
export type RegistrySocial = {
  platform: string;
  handle: string;
  name: string;
  host: string;
  url: string;
  verified?: boolean;
  accountType?: string;
};

function hostOf(value: string | null | undefined): string {
  if (!value) return "";
  const raw = value.trim();
  if (!raw) return "";
  try {
    const u = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    return u.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return raw.replace(/^www\./, "").toLowerCase();
  }
}

function platformHost(platform: string): string {
  switch (platform) {
    case "facebook":
      return "facebook.com";
    case "instagram":
      return "instagram.com";
    case "linkedin":
      return "linkedin.com";
    case "youtube":
      return "youtube.com";
    case "tiktok":
      return "tiktok.com";
    case "threads":
      return "threads.net";
    default:
      return "x.com";
  }
}

type SourceRegistrySnapshot = {
  publishers: RegistryPublisher[];
  social: RegistrySocial[];
};

const SOURCE_REGISTRY_TTL_MS = 30 * 60_000;
let cachedRegistry: { at: number; data: SourceRegistrySnapshot } | null = null;
let inflightRegistry: Promise<SourceRegistrySnapshot> | null = null;

/** Drop the cached source registry so admin edits take effect immediately. */
export function invalidateSourceRegistry(): void {
  cachedRegistry = null;
}

async function fetchSourceRegistry(): Promise<SourceRegistrySnapshot> {
  const [pubRes, socRes] = await Promise.all([
    firestoreAdmin
      .from("newsroom_sources")
      .select("name, domain, url, enabled")
      .eq("enabled", true)
      .limit(300),
    firestoreAdmin
      .from("newsroom_social_accounts")
      .select("platform, handle, display_name, account_type, verified, enabled, priority, tier")
      .eq("enabled", true)
      .order("priority", { ascending: false })
      .order("tier", { ascending: true })
      .limit(200),
  ]);

  if ((pubRes.error || socRes.error) && cachedRegistry) {
    return cachedRegistry.data;
  }

  const publishers: RegistryPublisher[] = [];
  const seen = new Set<string>();
  for (const row of (pubRes.data ?? []) as Array<{
    name?: string | null;
    domain?: string | null;
    url?: string | null;
  }>) {
    const domain = hostOf(row.domain || row.url);
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    publishers.push({ domain, name: (row.name || domain).trim() });
  }

  const social: RegistrySocial[] = [];
  const seenHandles = new Set<string>();
  for (const row of (socRes.data ?? []) as Array<{
    platform?: string | null;
    handle?: string | null;
    display_name?: string | null;
    account_type?: string | null;
    verified?: boolean | null;
  }>) {
    const handle = (row.handle ?? "").replace(/^@/, "").trim();
    if (!handle) continue;
    const platform = (row.platform ?? "x").trim();
    const key = `${platform}:${handle.toLowerCase()}`;
    if (seenHandles.has(key)) continue;
    seenHandles.add(key);
    const host = platformHost(platform);
    social.push({
      platform,
      handle,
      name: (row.display_name || `@${handle}`).trim(),
      host,
      url: platform === "x" ? `https://x.com/${handle}` : `https://${host}/${handle}`,
      verified: Boolean(row.verified),
      accountType: row.account_type ? String(row.account_type).trim() : undefined,
    });
  }

  const snapshot = { publishers, social };
  if (!pubRes.error && !socRes.error) {
    cachedRegistry = { at: Date.now(), data: snapshot };
  }
  return snapshot;
}

export async function loadSourceRegistry(force = false): Promise<SourceRegistrySnapshot> {
  if (!force && cachedRegistry && Date.now() - cachedRegistry.at < SOURCE_REGISTRY_TTL_MS) {
    return cachedRegistry.data;
  }
  if (!inflightRegistry) {
    inflightRegistry = fetchSourceRegistry().finally(() => {
      inflightRegistry = null;
    });
  }
  return inflightRegistry;
}
