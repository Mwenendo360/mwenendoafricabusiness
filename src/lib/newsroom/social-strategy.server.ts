// Server-side access to the editable Mwenendo Social Media Strategy.
// Stored as its own newsroom_settings row so an administrator can rewrite the
// rules from the newsroom without a code change.
import { firestoreAdmin } from "@/lib/firebase/db.server";
import {
  DEFAULT_SOCIAL_STRATEGY,
  mergeSocialStrategy,
  type SocialStrategy,
} from "./social-strategy";

const SETTINGS_ID = "social_strategy";
const TTL_MS = 60_000;

let cached: { at: number; value: SocialStrategy } | null = null;

export async function loadSocialStrategy(force = false): Promise<SocialStrategy> {
  if (!force && cached && Date.now() - cached.at < TTL_MS) return cached.value;
  try {
    const { data } = await firestoreAdmin
      .from("newsroom_settings")
      .select("config, updated_at")
      .eq("id", SETTINGS_ID)
      .maybeSingle();
    const merged = mergeSocialStrategy((data as { config?: unknown } | null)?.config ?? null);
    merged.updatedAt = (data as { updated_at?: string } | null)?.updated_at ?? undefined;
    cached = { at: Date.now(), value: merged };
    return merged;
  } catch {
    return DEFAULT_SOCIAL_STRATEGY;
  }
}

export async function saveSocialStrategy(raw: unknown): Promise<SocialStrategy> {
  const merged = mergeSocialStrategy(raw);
  const { error } = await firestoreAdmin
    .from("newsroom_settings")
    .upsert({ id: SETTINGS_ID, enabled: true, config: merged as never } as never, {
      onConflict: "id",
    });
  if (error) throw new Error(error.message);
  cached = { at: Date.now(), value: merged };
  return merged;
}
