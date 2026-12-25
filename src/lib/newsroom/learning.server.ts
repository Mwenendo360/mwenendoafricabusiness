// Editorial memory — the "learning" layer of the autonomous newsroom.
//
// Nothing exotic: we summarise the newsroom's own recent decisions (rejections,
// editor overrides, corrections, publishing outcomes and per-source performance)
// into a compact briefing that is injected into the triage and writing prompts.
// The engine therefore keeps adapting to how this newsroom actually behaves.

import { firestoreAdmin, isFirestoreQuotaCooldownActive } from "@/lib/firebase/db.server";
import { buildAudienceBriefing } from "./analytics.server";

export type EditorialMemory = {
  briefing: string;
  sourcePerformance: Record<string, { published: number; rejected: number; corrected: number }>;
};

const EMPTY: EditorialMemory = { briefing: "", sourcePerformance: {} };
const MEMORY_CACHE_TTL_MS = 15 * 60_000;
const memoryCache = new Map<string, { at: number; value: EditorialMemory }>();

export async function buildEditorialMemory(
  enabled: boolean,
  audienceLearning = true,
): Promise<EditorialMemory> {
  const key = `${enabled ? 1 : 0}:${audienceLearning ? 1 : 0}`;
  const cached = memoryCache.get(key);
  if (cached && Date.now() - cached.at < MEMORY_CACHE_TTL_MS) {
    return cached.value;
  }
  if (isFirestoreQuotaCooldownActive()) {
    return cached?.value ?? EMPTY;
  }

  const audience = await buildAudienceBriefing(enabled && audienceLearning);
  if (!enabled) {
    const val = audience ? { ...EMPTY, briefing: audience } : EMPTY;
    memoryCache.set(key, { at: Date.now(), value: val });
    return val;
  }

  const since = new Date(Date.now() - 14 * 24 * 3600_000).toISOString();
  const { data: leads, error } = await firestoreAdmin
    .from("newsroom_leads")
    .select("title, topic, domain, status, review_reason, confidence, corrections, recalled_at")
    .gte("discovered_at", since)
    .order("discovered_at", { ascending: false })
    .limit(400);

  if (error) {
    return cached?.value ?? (audience ? { ...EMPTY, briefing: audience } : EMPTY);
  }

  const rows = leads ?? [];
  if (rows.length === 0) {
    const val = audience ? { ...EMPTY, briefing: audience } : EMPTY;
    memoryCache.set(key, { at: Date.now(), value: val });
    return val;
  }

  const perf: EditorialMemory["sourcePerformance"] = {};
  const rejectReasons: string[] = [];
  const correctedTitles: string[] = [];
  const recalledTitles: string[] = [];
  const publishedTopics: Record<string, number> = {};

  for (const r of rows as Array<Record<string, any>>) {
    const d = (r.domain as string | null) ?? "unknown";
    perf[d] ??= { published: 0, rejected: 0, corrected: 0 };
    if (r.status === "published" || r.status === "monitoring") {
      perf[d].published++;
      publishedTopics[r.topic] = (publishedTopics[r.topic] ?? 0) + 1;
    }
    if (r.status === "rejected" || r.status === "failed") {
      perf[d].rejected++;
      if (r.review_reason) rejectReasons.push(String(r.review_reason));
    }
    if (Array.isArray(r.corrections) && r.corrections.length > 0) {
      perf[d].corrected++;
      correctedTitles.push(String(r.title));
    }
    if (r.recalled_at) recalledTitles.push(String(r.title));
  }

  const weakSources = Object.entries(perf)
    .filter(([, v]) => v.rejected >= 3 && v.published === 0)
    .map(([d]) => d)
    .slice(0, 10);
  const strongSources = Object.entries(perf)
    .sort((a, b) => b[1].published - a[1].published)
    .filter(([, v]) => v.published > 0)
    .map(
      ([d, v]) =>
        `${d} (${v.published} published${v.corrected ? `, ${v.corrected} corrected` : ""})`,
    )
    .slice(0, 8);

  const topReasons = Array.from(new Set(rejectReasons.map((r) => r.slice(0, 120)))).slice(0, 8);

  const lines: string[] = ["NEWSROOM MEMORY (last 14 days — learn from this):"];
  if (strongSources.length)
    lines.push(
      `- Sources that consistently produce publishable stories: ${strongSources.join("; ")}.`,
    );
  if (weakSources.length)
    lines.push(
      `- Sources whose leads are almost always rejected — be far more sceptical: ${weakSources.join(", ")}.`,
    );
  if (topReasons.length)
    lines.push(`- Recent rejection reasons to avoid repeating:\n  · ${topReasons.join("\n  · ")}`);
  if (correctedTitles.length)
    lines.push(
      `- Stories that later needed corrections (tighten verification on similar material): ${correctedTitles
        .slice(0, 5)
        .map((t) => `"${t.slice(0, 90)}"`)
        .join("; ")}.`,
    );
  if (recalledTitles.length)
    lines.push(
      `- Stories an editor recalled after publication — treat this pattern as a hard warning: ${recalledTitles
        .slice(0, 5)
        .map((t) => `"${t.slice(0, 90)}"`)
        .join("; ")}.`,
    );
  const topicSpread = Object.entries(publishedTopics)
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${t}:${n}`)
    .slice(0, 8);
  if (topicSpread.length)
    lines.push(
      `- Recently published topic mix (favour under-covered topics for balance): ${topicSpread.join(", ")}.`,
    );

  const briefing = [lines.length > 1 ? lines.join("\n") : "", audience]
    .filter(Boolean)
    .join("\n\n");
  const result = { briefing, sourcePerformance: perf };
  memoryCache.set(key, { at: Date.now(), value: result });
  return result;
}
