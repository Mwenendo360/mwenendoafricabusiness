// Health of the upstream intelligence channels.
//
// Mwenendo Media (the connected assistants) pushes developments in; the signals
// sweep pulls them in as a fallback. Every attempt on either path is recorded
// here so the desk can see, at a glance, that fresh intelligence is arriving
// and, when it stops, which channel stopped and why.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { fingerprint, sameCoveredStory } from "./dedupe";
import { scorePublishability } from "./publishability";

export type FeedChannel = {
  channel: string;
  label: string | null;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_status: string;
  last_error: string | null;
  last_items: number;
  total_items: number;
  consecutive_failures: number;
};

export type FeedHealth = {
  channels: FeedChannel[];
  lastSuccessAt: string | null;
  status: "healthy" | "stale" | "failing" | "never";
  message: string;
  /** Hours the desk tolerates without any delivery before the light turns red. */
  toleranceHours: number;
  /** The connected assistant's own filing record, tracked separately from the fallback. */
  agent: AgentFiling;
};

export type AgentFiling = {
  status: "healthy" | "late" | "never";
  lastFiledAt: string | null;
  /** Whole hours since the assistant last filed. */
  hoursSince: number | null;
  /** Filings the assistant owed and did not make, at one per hour. */
  missedFilings: number;
  message: string;
};

// The Mwenendo Media agent delivers hourly, so the desk expects fresh
// intelligence well within three hours; after that the light turns red.
const TOLERANCE_HOURS = 3;

// The assistant owes one filing an hour; a little slack absorbs a late run.
const AGENT_TOLERANCE_HOURS = 1.5;

const KNOWN_MODEL_LABELS: Record<string, string> = {
  gemini: "Gemini",
  chatgpt: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
};

function labelFor(channel: string): string {
  if (channel === "signals") return "Scheduled retrieval (fallback)";
  if (channel === "webhook") return "External push (webhook)";
  if (channel.startsWith("mcp:")) {
    const slug = channel.slice(4).trim();
    const pretty =
      KNOWN_MODEL_LABELS[slug.toLowerCase()] ??
      slug
        .split(/[-_]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
    return `${pretty || "External AI"} (MCP)`;
  }
  return channel;
}

function feedChannelDocId(channel: string): string {
  const cleaned = channel
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
  return cleaned || "unknown";
}

function parseMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Collapse duplicate feed-health rows for the same channel (for example, legacy
 * docs created under random IDs during concurrent fallback runs).
 */
export function dedupeFeedChannels(rows: FeedChannel[]): FeedChannel[] {
  const byChannel = new Map<string, FeedChannel>();
  for (const raw of rows) {
    const channel = String(raw.channel ?? "").trim();
    if (!channel) continue;
    const candidate: FeedChannel = {
      ...raw,
      channel,
      label: raw.label ?? labelFor(channel),
    };
    const prev = byChannel.get(channel);
    if (!prev) {
      byChannel.set(channel, candidate);
      continue;
    }
    const prevAttempt = parseMs(prev.last_attempt_at);
    const nextAttempt = parseMs(candidate.last_attempt_at);
    const newer = nextAttempt >= prevAttempt ? candidate : prev;
    const older = newer === candidate ? prev : candidate;
    const latestSuccess =
      parseMs(candidate.last_success_at) >= parseMs(prev.last_success_at)
        ? candidate.last_success_at
        : prev.last_success_at;
    byChannel.set(channel, {
      ...newer,
      label: newer.label ?? older.label ?? labelFor(channel),
      last_success_at: latestSuccess ?? null,
      total_items: Math.max(Number(prev.total_items ?? 0), Number(candidate.total_items ?? 0)),
    });
  }
  return Array.from(byChannel.values()).sort(
    (a, b) => parseMs(b.last_attempt_at) - parseMs(a.last_attempt_at),
  );
}

/**
 * Record one delivery attempt. Uses a deterministic document ID per channel so
 * concurrent attempts converge on one record instead of creating duplicates.
 */
export async function recordFeedDelivery(
  channel: string,
  outcome: { ok: boolean; items?: number; error?: string | null; noNew?: boolean },
): Promise<void> {
  const now = new Date().toISOString();
  const canonicalId = feedChannelDocId(channel);
  const { data: existingData } = await firestoreAdmin
    .from("newsroom_feed_health")
    .select(
      "id, channel, label, total_items, consecutive_failures, last_success_at, last_attempt_at",
    )
    .eq("channel", channel);

  const existingRows = (
    (existingData ?? []) as unknown as Array<FeedChannel & { id?: string }>
  ).sort((a, b) => parseMs(b.last_attempt_at) - parseMs(a.last_attempt_at));
  const before = existingRows[0] ?? null;
  const maxTotalItems = existingRows.reduce(
    (max, row) => Math.max(max, Number(row.total_items ?? 0)),
    0,
  );
  const latestSuccess = existingRows.reduce<string | null>((best, row) => {
    if (!row.last_success_at) return best;
    return parseMs(row.last_success_at) > parseMs(best) ? row.last_success_at : best;
  }, null);

  const items = Math.max(0, Math.round(outcome.items ?? 0));

  // "Nothing new" is a normal outcome for the fallback pull: everything it found
  // was already on the board. It is neither a delivery nor a fault, so it must
  // not drive the health light red.
  const noNew = !outcome.ok && outcome.noNew === true;

  await firestoreAdmin.from("newsroom_feed_health").upsert(
    {
      id: canonicalId,
      channel,
      label: labelFor(channel),
      last_attempt_at: now,
      last_success_at: outcome.ok ? now : latestSuccess,
      last_status: outcome.ok ? "delivered" : noNew ? "no_new" : "failed",
      last_error: outcome.ok ? null : (outcome.error ?? "Unknown error").slice(0, 500),
      last_items: items,
      total_items: maxTotalItems + (outcome.ok ? items : 0),
      consecutive_failures: outcome.ok || noNew ? 0 : (before?.consecutive_failures ?? 0) + 1,
      updated_at: now,
    } as never,
    { onConflict: "id" },
  );

  // Clean up any legacy duplicate records for this channel.
  const duplicateIds = existingRows
    .map((row) => (typeof row.id === "string" ? row.id : ""))
    .filter((id) => id && id !== canonicalId);
  if (duplicateIds.length > 0) {
    for (const dupId of duplicateIds) {
      await firestoreAdmin.from("newsroom_feed_health").delete().eq("id", dupId);
    }
  }
}

export async function feedHealth(): Promise<FeedHealth> {
  const { data } = await firestoreAdmin
    .from("newsroom_feed_health")
    .select("*")
    .order("last_attempt_at", { ascending: false })
    .limit(50);

  const channels = dedupeFeedChannels((data ?? []) as unknown as FeedChannel[]);

  const successes = channels
    .map((c) => (c.last_success_at ? Date.parse(c.last_success_at) : NaN))
    .filter((t) => Number.isFinite(t)) as number[];
  const lastSuccess = successes.length ? Math.max(...successes) : null;
  const agent = agentFiling(channels);

  if (lastSuccess === null) {
    const failing = channels.some((c) => c.consecutive_failures > 0);
    return {
      channels,
      lastSuccessAt: null,
      status: failing ? "failing" : "never",
      message: failing
        ? "No intelligence has been delivered yet and the last attempt failed."
        : "No intelligence has been delivered yet.",
      toleranceHours: TOLERANCE_HOURS,
      agent,
    };
  }

  const ageHours = (Date.now() - lastSuccess) / 3_600_000;
  // Only a genuinely broken channel counts. A quiet fallback pull ("nothing new")
  // must never overrule an assistant that is filing on time.
  const failing = channels.some((c) => c.last_status === "failed" && c.consecutive_failures >= 3);
  const status: FeedHealth["status"] =
    agent.status === "healthy"
      ? "healthy"
      : failing
        ? "failing"
        : ageHours > TOLERANCE_HOURS
          ? "stale"
          : "healthy";

  return {
    channels,
    lastSuccessAt: new Date(lastSuccess).toISOString(),
    status,
    message:
      status === "healthy"
        ? "Fresh intelligence is arriving."
        : status === "stale"
          ? `No intelligence for about ${Math.round(ageHours)} hours.`
          : "A delivery channel has failed repeatedly.",
    toleranceHours: TOLERANCE_HOURS,
    agent,
  };
}

/**
 * The connected assistant owes the desk one filing an hour. This is tracked on
 * its own so a healthy fallback never hides a silent assistant.
 */
export function agentFiling(channels: FeedChannel[]): AgentFiling {
  const times = agentChannels(channels)
    .map((c) => (c.last_success_at ? Date.parse(c.last_success_at) : NaN))
    .filter((t) => Number.isFinite(t));
  const last = times.length ? Math.max(...times) : null;

  if (last === null) {
    return {
      status: "never",
      lastFiledAt: null,
      hoursSince: null,
      missedFilings: 0,
      message: "The connected assistant has never filed. Its hourly run is not reaching the desk.",
    };
  }

  const hours = (Date.now() - last) / 3_600_000;
  const missed = Math.max(0, Math.floor(hours) - 1);
  if (hours <= AGENT_TOLERANCE_HOURS) {
    return {
      status: "healthy",
      lastFiledAt: new Date(last).toISOString(),
      hoursSince: Math.floor(hours),
      missedFilings: 0,
      message: "The assistant is filing on schedule.",
    };
  }
  return {
    status: "late",
    lastFiledAt: new Date(last).toISOString(),
    hoursSince: Math.floor(hours),
    missedFilings: missed,
    message: `The assistant has not filed for about ${Math.round(hours)} hours: ${missed} hourly filing${missed === 1 ? "" : "s"} missed.`,
  };
}

export type FeedHighlight = {
  id: string;
  headline: string;
  summary?: string | null;
  what_happened?: string | null;
  shelf: string | null;
  status: string;
  origin: string;
  supplier: string;
  source_name: string | null;
  source_url: string | null;
  created_at: string;
  dismissed_reason: string | null;
  data_card_evidence?: any | null;
  has_data_card: boolean;
  recommendation: string | null;
  /** Estimated publishability (0-100) of the brief as filed. */
  publishability_score: number;
  /** New story, follow-up to a published one, or already covered. */
  coverage_status: "new" | "followup" | "covered";
};

function keyWords(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);
}

function relatedStory(a: string, b: string): boolean {
  const x = keyWords(a);
  const y = keyWords(b);
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared >= 3 && shared / Math.min(x.size, y.size) >= 0.25;
}

/** A short, plain next step for anything the board let go. */
export function dismissalAdvice(reason: string | null | undefined): string | null {
  const r = (reason ?? "").toLowerCase();
  if (!r) return "Refile it with a source link and a clear news angle if it still stands up.";
  if (r.includes("stalled"))
    return "Writing did not finish in time. Refile it or send it to the desk by hand.";
  if (r.includes("did not take the story forward"))
    return "The desk closed the lead. Refile only with a fresh development or a new figure.";
  if (r.includes("no longer exists"))
    return "The lead record was removed. File the item again from the original source.";
  if (r.includes("importance") || r.includes("confidence"))
    return "Too slight as filed. Add the figure, the institution and why readers should care.";
  return "Refile with a stronger angle, an exact source link and verified figures.";
}

// Closed items never belong on the panel: once a story is published, dismissed
// or otherwise finished, it clears from the feed instead of piling up.
const CLOSED_FEED_STATUSES = new Set([
  "published",
  "dismissed",
  "rejected",
  "archived",
  "monitoring",
  "correction",
]);
// Fresh items awaiting the desk. Anything still waiting after this window is
// stale stock and leaves the panel; the lead itself is only closed downstream
// once the article is confirmed published.
const PENDING_FEED_STATUSES = new Set(["new", "triaged"]);
const PENDING_FEED_WINDOW_MS = 10 * 60_000;

/**
 * What the suppliers actually filed. The panel shows these so the desk can see
 * the substance of the feed, not only a status light.
 */
export async function feedHighlights(limit = 8): Promise<FeedHighlight[]> {
  // Pull a wider slice than we show: anything already covered, in production or
  // repeated on the board itself is filtered out before the desk sees it.
  const { data } = await firestoreAdmin
    .from("newsroom_intelligence")
    .select(
      "id, headline, summary, what_happened, shelf, status, origin, source_name, source_url, created_at, dismissed_reason, data_card_evidence",
    )
    .order("created_at", { ascending: false })
    .limit(Math.max(limit * 8, 60));

  const rows = (data ?? []) as unknown as Array<
    Omit<
      FeedHighlight,
      "supplier" | "recommendation" | "has_data_card" | "publishability_score" | "coverage_status"
    >
  >;
  if (rows.length === 0) return [];

  const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const [published, stories, leads, cardRows] = await Promise.all([
    firestoreAdmin
      .from("news_posts")
      .select("title, excerpt")
      .eq("status", "published")
      .gte("published_at", since)
      .limit(400),
    firestoreAdmin
      .from("news_stories")
      .select("title, headline, dek")
      .neq("status", "rejected")
      .gte("created_at", since)
      .limit(300),
    firestoreAdmin
      .from("newsroom_leads")
      .select("title, summary, angle")
      .not("status", "in", "(rejected,archived,dismissed)")
      .gte("created_at", since)
      .limit(300),
    firestoreAdmin.from("newsroom_data_cards").select("intelligence_id").neq("status", "rejected"),
  ]);

  const withCard = new Set(
    ((cardRows.data ?? []) as Array<{ intelligence_id: string | null }>)
      .map((r) => r.intelligence_id)
      .filter((v): v is string => typeof v === "string"),
  );

  const publishedTexts = (
    (published.data ?? []) as Array<{ title: string | null; excerpt: string | null }>
  )
    .map((r) => [r.title, r.excerpt].filter(Boolean).join(" "))
    .filter(Boolean);
  const covered = [
    ...((published.data ?? []) as Array<{ title: string | null; excerpt: string | null }>).map(
      (r) => [r.title, r.excerpt].filter(Boolean).join(" "),
    ),
    ...(
      (stories.data ?? []) as Array<{
        title: string | null;
        headline: string | null;
        dek: string | null;
      }>
    ).map((r) => [r.title, r.headline, r.dek].filter(Boolean).join(" ")),
    ...(
      (leads.data ?? []) as Array<{
        title: string | null;
        summary: string | null;
        angle: string | null;
      }>
    ).map((r) => [r.title, r.summary, r.angle].filter(Boolean).join(" ")),
  ].filter(Boolean);

  const out: FeedHighlight[] = [];
  const shown: string[] = [];
  const prints = new Set<string>();

  for (const r of rows) {
    if (out.length >= limit) break;
    const headline = String(r.headline ?? "").trim();
    if (!headline) continue;
    const story = [headline, r.summary, r.what_happened].filter(Boolean).join(" ");

    if (CLOSED_FEED_STATUSES.has(r.status)) continue; // published or closed: off the panel
    if (
      PENDING_FEED_STATUSES.has(r.status) &&
      Date.now() - Date.parse(String(r.created_at)) > PENDING_FEED_WINDOW_MS
    )
      continue; // unprocessed after ten minutes: stale stock, clear it

    const print = fingerprint(headline);
    if (prints.has(print)) continue; // same item filed twice
    if (shown.some((item) => sameCoveredStory(story, item))) continue; // repeat of one already listed
    const isPublished = publishedTexts.some((item) => sameCoveredStory(story, item));
    // In production (story or lead) but not yet published: already on the desk.
    if (!isPublished && covered.some((item) => sameCoveredStory(story, item))) continue;
    const coverage_status: FeedHighlight["coverage_status"] = isPublished
      ? "covered"
      : publishedTexts.some((item) => relatedStory(story, item))
        ? "followup"
        : "new";
    const publishability_score = scorePublishability({
      title: headline,
      excerpt: r.summary ?? null,
      body: [
        r.what_happened,
        r.source_url ? `[${r.source_name ?? "Source"}](${r.source_url})` : null,
      ]
        .filter(Boolean)
        .join("\n\n"),
      section: r.shelf ?? null,
    }).score;

    prints.add(print);
    shown.push(story);
    out.push({
      ...r,
      supplier: labelFor(r.origin ?? "signals"),
      has_data_card: withCard.has(r.id),
      recommendation: r.status === "dismissed" ? dismissalAdvice(r.dismissed_reason) : null,
      publishability_score,
      coverage_status,
    });
  }

  return out;
}

/** Has the connected assistant (ChatGPT, Claude) ever filed anything? */
export function agentChannels(channels: FeedChannel[]): FeedChannel[] {
  return channels.filter((c) => c.channel.startsWith("mcp:") || c.channel === "webhook");
}
