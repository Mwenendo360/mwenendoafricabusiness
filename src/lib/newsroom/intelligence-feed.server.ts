// Mwenendo Intelligence Feed.
//
// The Hourly News Brief is not a roundup and is never published. It is the
// newsroom's internal intelligence layer: a continuously updated board of
// developments and editorial opportunities that answers one question, "what
// should Mwenendo be writing about next?".
//
// Two suppliers fill the same board:
//   • the Mwenendo Media agent (ChatGPT, Claude) through the MCP tools;
//   • the in-app signals engine, so the board is never empty.
//
// Nothing here writes an article. Items are triaged, given an editorial
// format, then commissioned into the Writing Desk, where research, fact
// checking and prepublish review run exactly as they do today.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { fingerprint, sameCoveredStory, similarity } from "./dedupe";
import {
  assessCoverage,
  intelFingerprint,
  type CoverageRecord,
  type CoverageVerdict,
} from "./coverage-match";
import { decideFormat, shelfFor, type FormatInput } from "./format-selector.server";
import {
  BRIEF_SHELVES,
  DAILY_REQUIRED_FORMATS,
  maxFreshnessHoursFor,
  type NewsroomConfig,
} from "./config";
import { normalizeCategory } from "@/lib/news-categories";
import { AGENT_WRITE_WINDOW_MINUTES, writeVerifyDeadline } from "./workflow";
import { deskRelevance, macroThemeKey } from "./african-angle";

export type IntelligenceItem = {
  id: string;
  fingerprint: string;
  headline: string;
  summary: string | null;
  what_happened: string | null;
  why_it_matters: string | null;
  category: string | null;
  subcategory: string | null;
  geography: string | null;
  sector: string | null;
  companies: string[];
  people: string[];
  source_name: string | null;
  source_url: string | null;
  supporting_urls: string[];
  event_at: string | null;
  freshness: string | null;
  importance: number;
  confidence: number;
  breaking: boolean;
  developing: boolean;
  checkable_claim: string | null;
  suggested_angle: string | null;
  suggested_format: string | null;
  format_reason: string | null;
  verification_status: string;
  visual_opportunity: string | null;
  data_card_evidence: any | null;
  shelf: string;
  status: string;
  origin: string;
  dismissed_reason: string | null;
  lead_id: string | null;
  created_at: string;
  updated_at: string;
};

export type IncomingDevelopment = {
  headline: string;
  summary?: string | null;
  what_happened?: string | null;
  why_it_matters?: string | null;
  category?: string | null;
  subcategory?: string | null;
  geography?: string | null;
  sector?: string | null;
  companies?: string[] | null;
  people?: string[] | null;
  source_name?: string | null;
  source_url?: string | null;
  supporting_urls?: string[] | null;
  event_at?: string | null;
  importance?: number | null;
  confidence?: number | null;
  breaking?: boolean | null;
  developing?: boolean | null;
  checkable_claim?: string | null;
  suggested_angle?: string | null;
  suggested_format?: string | null;
  verification_status?: string | null;
  visual_opportunity?: string | null;
  data_card_evidence?: any | null;
  override_duplicate?: boolean | null;
  override_reason?: string | null;
};

const OPEN_STATUSES = ["new", "triaged"];

function clampScore(v: unknown, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n <= 1 && n > 0 ? n * 100 : n)));
}

function freshnessOf(eventAt: string | null): string {
  if (!eventAt) return "unknown";
  const hours = (Date.now() - Date.parse(eventAt)) / 3_600_000;
  if (!Number.isFinite(hours)) return "unknown";
  if (hours <= 3) return "breaking-window";
  if (hours <= 24) return "today";
  if (hours <= 72) return "this-week";
  return "older";
}

function hasFigures(text: string): boolean {
  return /\b\d[\d.,]*\s*(%|percent|million|billion|trillion|bn|m\b|ksh|sh|usd|\$)/i.test(text);
}

/** What the newsroom already has in hand: all published stories (zero duplicates), open leads, recent board items. */
async function coverageInHand(days = 7): Promise<CoverageRecord[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const [posts, leads, feed] = await Promise.all([
    firestoreAdmin
      .from("news_posts")
      .select("id, slug, title, excerpt, content_type")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(500),
    firestoreAdmin
      .from("newsroom_leads")
      .select("id, title, summary, angle, url")
      .not("status", "in", "(published,rejected,archived,dismissed)")
      .gte("created_at", since)
      .limit(250),
    firestoreAdmin
      .from("newsroom_intelligence")
      .select("id, headline, summary, what_happened, source_url, geography, status")
      // Remember recent dismissed filings too, so a refile is caught.
      .gte("created_at", new Date(Date.now() - 72 * 3_600_000).toISOString())
      .limit(400),
  ]);
  const out: CoverageRecord[] = [];
  for (const r of (posts.data ?? []) as any[]) {
    out.push({
      id: r.id,
      kind: "post",
      title: r.title,
      text: [r.title, r.excerpt].filter(Boolean).join(" "),
      url: r.slug ? `https://mwenendoafrica.business/${r.slug}` : null,
      format: r.content_type,
    });
  }
  for (const r of (leads.data ?? []) as any[]) {
    out.push({
      id: r.id,
      kind: "lead",
      title: r.title,
      text: [r.title, r.summary, r.angle].filter(Boolean).join(" "),
      sourceUrl: r.url ?? null,
    });
  }
  for (const r of (feed.data ?? []) as any[]) {
    out.push({
      id: r.id,
      kind: "board",
      title: r.headline,
      text: [r.headline, r.summary, r.what_happened].filter(Boolean).join(" "),
      sourceUrl: r.source_url,
      geography: r.geography,
      format: r.status,
    });
  }
  return out;
}

export type DuplicateDetail = {
  matched_id: string;
  matched_kind: "post" | "lead" | "board";
  matched_title: string;
  matched_url: string | null;
  similarity_score: number;
  matched_fields: string[];
};

export type IngestResult = {
  accepted: Array<{
    id: string;
    headline: string;
    shelf: string;
    possible_duplicate_of?: DuplicateDetail;
    override_reason?: string;
  }>;
  skipped: Array<{ headline: string; reason: string } & Partial<DuplicateDetail>>;
};

function detail(
  v: Extract<CoverageVerdict, { verdict: "duplicate" | "possible" }>,
): DuplicateDetail {
  return {
    matched_id: v.match.id,
    matched_kind: v.match.kind,
    matched_title: v.match.title,
    matched_url: v.match.url ?? v.match.sourceUrl ?? null,
    similarity_score: v.score,
    matched_fields: v.fields,
  };
}

const KIND_LABEL = { post: "published story", lead: "open lead", board: "board item" } as const;

/**
 * Record developments on the board. Only true repeats (same source URL, same
 * data release, near-identical story) are refused, with the matched item.
 * Borderline overlaps are accepted and flagged for the desk.
 */
export async function ingestDevelopments(
  items: IncomingDevelopment[],
  origin: string,
): Promise<IngestResult> {
  const known = await coverageInHand();
  const result: IngestResult = { accepted: [], skipped: [] };

  for (const raw of items.slice(0, 25)) {
    const headline = (raw.headline ?? "").replace(/\s+/g, " ").trim();
    if (headline.length < 8) {
      result.skipped.push({ headline, reason: "Headline too short to be a usable development." });
      continue;
    }
    const fmt = String(raw.suggested_format ?? "news-story").toLowerCase();
    const isHistoricalOrOpinion = [
      "explainer",
      "backgrounder",
      "evergreen",
      "data-story",
      "opinion",
      "editorial",
      "analysis",
    ].includes(fmt);
    if (!isHistoricalOrOpinion && raw.event_at) {
      const eventMs = Date.parse(raw.event_at);
      const maxHours = maxFreshnessHoursFor(raw.category);
      if (Number.isFinite(eventMs) && Date.now() - eventMs > maxHours * 3_600_000) {
        result.skipped.push({
          headline,
          reason: `Stale development (${Math.round((Date.now() - eventMs) / 3_600_000)}h old exceeds ${maxHours}h limit for ${raw.category ?? "news"}).`,
        });
        continue;
      }
    }
    const candidateText = [headline, raw.summary, raw.what_happened].filter(Boolean).join(" ");
    const candidate: CoverageRecord = {
      id: "",
      kind: "board",
      title: headline,
      text: candidateText,
      sourceUrl: raw.source_url ?? null,
      geography: raw.geography ?? null,
      period: raw.data_card_evidence?.period ?? null,
      figure: raw.data_card_evidence?.figure ?? null,
    };
    const verdict = assessCoverage(candidate, known);
    const override =
      Boolean(raw.override_duplicate) && (raw.override_reason ?? "").trim().length >= 5;
    let possible: DuplicateDetail | undefined;
    if (verdict.verdict === "duplicate") {
      const d = detail(verdict);
      // URL repeats are never overridable; everything else is with a reason.
      if (!override || verdict.fields.includes("source_url")) {
        result.skipped.push({
          headline,
          reason: `${verdict.reason}: duplicate of ${KIND_LABEL[d.matched_kind]} "${d.matched_title}" (id ${d.matched_id}, score ${d.similarity_score}).`,
          ...d,
        });
        continue;
      }
      possible = d;
      console.info("[intel] duplicate override", {
        headline,
        origin,
        reason: raw.override_reason,
        matched: d.matched_id,
      });
    } else if (verdict.verdict === "possible") {
      possible = detail(verdict);
    }

    const text = [headline, raw.summary, raw.what_happened, raw.why_it_matters]
      .filter(Boolean)
      .join(" ");
    const importance = clampScore(raw.importance, 50);
    const confidence = clampScore(raw.confidence, 50);
    const eventAt = raw.event_at ?? null;
    const input: FormatInput = {
      headline,
      summary: raw.summary ?? null,
      whatHappened: raw.what_happened ?? null,
      whyItMatters: raw.why_it_matters ?? null,
      suggestedFormat: raw.suggested_format ?? null,
      suggestedAngle: raw.suggested_angle ?? null,
      checkableClaim: raw.checkable_claim ?? null,
      breaking: Boolean(raw.breaking),
      developing: Boolean(raw.developing),
      importance,
      confidence,
      verificationStatus: raw.verification_status ?? "unverified",
      sourceUrl: raw.source_url ?? null,
      supportingUrls: (raw.supporting_urls ?? []).filter(Boolean) as string[],
      hasFigures: hasFigures(text),
    };

    const fp = intelFingerprint(headline, raw.source_url, eventAt);
    const row = {
      fingerprint: fp,
      headline,
      summary: raw.summary ?? null,
      what_happened: raw.what_happened ?? null,
      why_it_matters: raw.why_it_matters ?? null,
      category: raw.category ? normalizeCategory(raw.category, "") || null : null,
      subcategory: raw.subcategory ?? null,
      geography: raw.geography ?? null,
      sector: raw.sector ?? null,
      companies: (raw.companies ?? []).filter(Boolean).slice(0, 10),
      people: (raw.people ?? []).filter(Boolean).slice(0, 10),
      source_name: raw.source_name ?? null,
      source_url: raw.source_url ?? null,
      supporting_urls: (raw.supporting_urls ?? []).filter(Boolean).slice(0, 10),
      event_at: eventAt,
      freshness: freshnessOf(eventAt),
      importance,
      confidence,
      breaking: Boolean(raw.breaking),
      developing: Boolean(raw.developing),
      checkable_claim: raw.checkable_claim ?? null,
      suggested_angle: raw.suggested_angle ?? null,
      suggested_format: raw.suggested_format ?? null,
      verification_status: raw.verification_status ?? "unverified",
      visual_opportunity: raw.visual_opportunity ?? null,
      data_card_evidence: raw.data_card_evidence ?? null,
      format_reason: possible
        ? `Possible duplicate of ${KIND_LABEL[possible.matched_kind]} "${possible.matched_title}" (id ${possible.matched_id}, score ${possible.similarity_score})${override ? `; override: ${raw.override_reason}` : ""}. Desk to review.`
        : null,
      shelf: shelfFor(input, raw.suggested_format ?? "news-story"),
      status: "new",
      origin,
    };

    const { data, error } = await firestoreAdmin
      .from("newsroom_intelligence")
      .insert(row as never)
      .select("id, headline, shelf")
      .maybeSingle();

    if (error) {
      if (/duplicate key/i.test(error.message)) {
        const { data: prior } = await firestoreAdmin
          .from("newsroom_intelligence")
          .select("id, headline, shelf, status, lead_id")
          .eq("fingerprint", fp)
          .maybeSingle();
        const p = prior as any;
        result.skipped.push({
          headline,
          reason: p
            ? `Same headline from the same source today: board item "${p.headline}" (id ${p.id}, shelf ${p.shelf}, status ${p.status}${p.lead_id ? `, lead ${p.lead_id}` : ""}).`
            : "Same headline from the same source today is already recorded.",
          ...(p
            ? {
                matched_id: p.id,
                matched_kind: "board" as const,
                matched_title: p.headline,
                matched_url: null,
                similarity_score: 1,
                matched_fields: ["fingerprint"],
              }
            : {}),
        });
      } else {
        result.skipped.push({ headline, reason: error.message });
      }
      continue;
    }
    const saved = data as unknown as { id: string; headline: string; shelf: string };
    known.push({ ...candidate, id: saved.id });
    result.accepted.push({
      id: saved.id,
      headline: saved.headline,
      shelf: saved.shelf,
      ...(possible ? { possible_duplicate_of: possible } : {}),
      ...(override ? { override_reason: raw.override_reason ?? undefined } : {}),
    });
  }

  return result;
}

/**
 * Pull qualified in-app radar stories onto the same board.
 *
 * The radar writes ranked stories to newsroom_story_events; that is the table
 * to read. (An earlier version read newsroom_signals, which the radar never
 * writes, so every hourly pull returned nothing.)
 */
export async function ingestFromSignals(limit = 8): Promise<IngestResult> {
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { data } = await firestoreAdmin
    .from("newsroom_story_events")
    .select(
      "id, title, summary, topic, region, countries, score, confidence, band, source_count, official_source_count, key_numbers, recommended_format, recommended_angle, last_signal_at, status",
    )
    .not("status", "in", "(dismissed,promoted,published)")
    .gte("last_signal_at", since)
    .order("score", { ascending: false })
    .limit(Math.max(limit * 3, limit));

  const rows = (data ?? []) as Array<Record<string, unknown>>;
  const nowMs = Date.now();
  // Kenya and Africa first + strict freshness (<12h markets/economy/business/companies, <=24h other news).
  const relevant = rows.filter((r) => {
    if (String(r["title"] ?? "").length <= 8) return false;
    const topic = String(r["topic"] ?? "");
    const maxHours = maxFreshnessHoursFor(topic);
    const sigAt = Date.parse(String(r["last_signal_at"] ?? ""));
    if (Number.isFinite(sigAt) && nowMs - sigAt > maxHours * 3_600_000) return false;
    return deskRelevance({
      title: String(r["title"] ?? ""),
      summary: (r["summary"] as string) ?? null,
      region: [
        String(r["region"] ?? ""),
        ...(Array.isArray(r["countries"]) ? (r["countries"] as string[]) : []),
      ].join(", "),
    }).keep;
  });
  // One item per recurring market theme, so near-identical macro wraps do not
  // each become a separate development on the board.
  const seenTheme = new Set<string>();
  const shortlist = relevant
    .filter((r) => {
      const theme = macroThemeKey(`${String(r["title"] ?? "")} ${String(r["summary"] ?? "")}`);
      if (!theme) return true;
      if (seenTheme.has(theme)) return false;
      seenTheme.add(theme);
      return true;
    })
    .slice(0, limit);
  if (shortlist.length === 0) return { accepted: [], skipped: [] };

  // A development without its source is unreportable, so carry the reporting
  // each story was detected from: the primary link plus corroborating ones.
  const { data: sigs } = await firestoreAdmin
    .from("newsroom_story_signals")
    .select("event_id, url, source_name, source_domain, official, published_at")
    .in(
      "event_id",
      shortlist.map((r) => String(r["id"])),
    )
    .limit(400);

  const byEvent = new Map<string, Array<Record<string, unknown>>>();
  for (const s of (sigs ?? []) as Array<Record<string, unknown>>) {
    const key = String(s["event_id"]);
    const list = byEvent.get(key) ?? [];
    list.push(s);
    byEvent.set(key, list);
  }

  const items: IncomingDevelopment[] = shortlist.map((s) => {
    const signals = byEvent.get(String(s["id"])) ?? [];
    // An official source leads; otherwise the earliest report does.
    const primary = signals.find((x) => x["official"]) ?? signals[0];
    const supporting = signals
      .map((x) => String(x["url"] ?? ""))
      .filter((u) => /^https?:\/\//i.test(u) && u !== String(primary?.["url"] ?? ""))
      .slice(0, 6);
    const sourceCount = Math.max(1, Number(s["source_count"] ?? 1));
    // The radar's own confidence is conservative for a single-source story;
    // corroboration raises it, and nothing here goes out unverified.
    const confidence = Math.max(Number(s["confidence"] ?? 0), 45 + Math.min(sourceCount, 5) * 5);

    return {
      headline: String(s["title"] ?? ""),
      summary: (s["summary"] as string) ?? null,
      importance: Number(s["score"] ?? 50),
      confidence,
      category: (s["topic"] as string) ?? null,
      geography: (s["region"] as string) ?? null,
      suggested_format: (s["recommended_format"] as string) ?? null,
      suggested_angle: (s["recommended_angle"] as string) ?? null,
      breaking: s["band"] === "breaking",
      developing: s["band"] === "developing",
      event_at: (s["last_signal_at"] as string) ?? null,
      source_name:
        (primary?.["source_name"] as string) ?? (primary?.["source_domain"] as string) ?? null,
      source_url: /^https?:\/\//i.test(String(primary?.["url"] ?? ""))
        ? String(primary?.["url"])
        : null,
      supporting_urls: supporting,
      verification_status: "unverified",
    };
  });

  return ingestDevelopments(items, "signals");
}

/** Triage a bounded batch: decide whether to cover, and in what format. */
export async function triageFeed(
  cfg: NewsroomConfig,
): Promise<{ triaged: number; dismissed: number }> {
  const feed = cfg.intelligence_feed;
  const { data, error } = await firestoreAdmin
    .from("newsroom_intelligence")
    .select("*")
    .eq("status", "new")
    .order("importance", { ascending: false })
    .limit(Math.max(1, feed.triage_batch));
  if (error) throw new Error(error.message);

  let triaged = 0;
  let dismissed = 0;

  for (const item of (data ?? []) as unknown as IntelligenceItem[]) {
    const text = [item.headline, item.summary, item.what_happened, item.why_it_matters]
      .filter(Boolean)
      .join(" ");
    const filedByMediaAgent =
      item.origin.startsWith("mcp:") ||
      item.origin === "mcp" ||
      item.origin.startsWith("webhook:") ||
      item.origin === "webhook";
    const sourceBackedReport =
      filedByMediaAgent &&
      /^https?:\/\//i.test(item.source_url ?? "") &&
      Boolean(item.source_name?.trim()) &&
      Boolean((item.summary ?? item.what_happened ?? "").trim());
    const input: FormatInput = {
      headline: item.headline,
      summary: item.summary,
      whatHappened: item.what_happened,
      whyItMatters: item.why_it_matters,
      suggestedFormat: item.suggested_format,
      suggestedAngle: item.suggested_angle,
      checkableClaim: item.checkable_claim,
      breaking: item.breaking,
      developing: item.developing,
      importance: item.importance,
      confidence: item.confidence,
      verificationStatus: item.verification_status,
      sourceUrl: item.source_url,
      supportingUrls: item.supporting_urls,
      hasFigures: hasFigures(text),
    };

    const belowBar = item.importance < feed.min_importance || item.confidence < feed.min_confidence;
    const proposedDecision =
      belowBar && !filedByMediaAgent
        ? {
            cover: false,
            reason: "Below the desk's importance or confidence threshold.",
            format: "news-story",
            shelf: "emerging",
            angle: null as string | null,
            priority: 1,
          }
        : feed.auto_format
          ? await decideFormat(input)
          : {
              cover: true,
              reason: "Format left to the desk.",
              format: item.suggested_format ?? "news-story",
              shelf: shelfFor(input, item.suggested_format ?? "news-story"),
              angle: item.suggested_angle,
              priority: Math.round(item.importance / 2),
            };
    // A source-backed Mwenendo Media filing is an assignment, not a discovery
    // suggestion. It proceeds to writing while the usual verification remains.
    const decision =
      filedByMediaAgent && !proposedDecision.cover
        ? {
            ...proposedDecision,
            cover: true,
            reason: sourceBackedReport
              ? "Source-backed Mwenendo Media filing, sent directly to writing."
              : "Mwenendo Media filing, sent to writing; verification still applies.",
            format: item.suggested_format ?? proposedDecision.format ?? "news-story",
            shelf: shelfFor(
              input,
              item.suggested_format ?? proposedDecision.format ?? "news-story",
            ),
          }
        : proposedDecision;

    const { error: triageError } = await firestoreAdmin
      .from("newsroom_intelligence")
      .update({
        status: decision.cover ? "triaged" : "dismissed",
        dismissed_reason: decision.cover ? null : decision.reason,
        suggested_format: decision.format,
        format_reason: decision.reason,
        suggested_angle: decision.angle ?? item.suggested_angle,
        shelf: decision.shelf,
        triaged_at: new Date().toISOString(),
      } as never)
      .eq("id", item.id);
    if (triageError) throw new Error(triageError.message);

    if (decision.cover) triaged++;
    else dismissed++;
  }

  return { triaged, dismissed };
}

/** Editorial formats mapped onto the formats the Writing Desk understands. */
export function toLeadFormat(format: string): string {
  const map: Record<string, string> = {
    "breaking-news": "breaking-news",
    developing: "news-story",
    "news-story": "news-story",
    explainer: "explainer",
    analysis: "analysis",
    "fact-check": "fact-check",
    opinion: "opinion",
    editorial: "editorial",
    commentary: "commentary",
    listicle: "listicle",
    interview: "interview",
    profile: "profile",
    feature: "feature-story",
    investigation: "investigative",
    "data-story": "analysis",
    evergreen: "explainer",
    trend: "analysis",
    backgrounder: "explainer",
  };
  return map[format] ?? "news-story";
}

function contentTypeFor(format: string): string {
  if (["opinion", "editorial", "commentary"].includes(format)) return "opinion";
  if (["analysis", "data-story", "trend"].includes(format)) return "analysis";
  if (["explainer", "backgrounder", "evergreen"].includes(format)) return "explainer";
  return "standard";
}

/**
 * Hand a triaged item to the Writing Desk with its whole intelligence package,
 * so the writer copies nothing. The desk's own research and verification then
 * run as normal: appearing here never means a story is verified.
 */
export async function commissionItem(
  itemId: string,
  opts: { by?: string | null } = {},
): Promise<{ leadId: string | null; error?: string }> {
  const { data, error: readError } = await firestoreAdmin
    .from("newsroom_intelligence")
    .select("*")
    .eq("id", itemId)
    .maybeSingle();
  if (readError) return { leadId: null, error: readError.message };
  const item = data as unknown as IntelligenceItem | null;
  if (!item) return { leadId: null, error: "That item is no longer on the board." };
  if (item.lead_id) return { leadId: item.lead_id };
  const sourceUrl = item.source_url;

  const format = item.suggested_format ?? "news-story";
  const evidence = [item.source_url, ...item.supporting_urls]
    .filter(Boolean)
    .slice(0, 8)
    .map((url) => ({
      url,
      title: item.headline,
      publisher: item.source_name ?? null,
      kind: "intelligence",
    }));

  const { sourcePolicy } = await import("./source-policy.server");
  const policy = await sourcePolicy().catch(() => null);
  if (policy && policy.disabled.size > 0 && item.source_name) {
    const cleanName = item.source_name.trim().toLowerCase();
    const disabledHit = [...policy.disabled].some((d) => cleanName === d || cleanName.includes(d));
    if (disabledHit) {
      return {
        leadId: null,
        error: "Not sent to WRITE: this story's source is currently disabled in Source Monitor.",
      };
    }
  }

  const { hasSubstantiveSource } = await import("./heuristics");
  if (!hasSubstantiveSource({ url: item.source_url, source: item.source_name, evidence })) {
    return {
      leadId: null,
      error: "Not sent to WRITE: this aggregator headline has no credible news source attached.",
    };
  }

  // Never commission a story Mwenendo has already published.
  {
    const { sameStory } = await import("./story-match");
    const { data: live } = await firestoreAdmin
      .from("news_posts")
      .select("id, title, source_article_url")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(500);
    const hit = (
      (live ?? []) as Array<{ id: string; title: string; source_article_url: string | null }>
    ).find((p) =>
      sameStory(
        { title: item.headline, url: item.source_url },
        { title: p.title, url: p.source_article_url },
      ),
    );
    if (hit)
      return { leadId: null, error: `Not sent to WRITE: already published as "${hit.title}".` };
  }

  const { data: leadRow, error } = await firestoreAdmin
    .from("newsroom_leads")
    .insert({
      cluster_key: `intel:${item.fingerprint}`,
      title: item.headline,
      url: item.source_url,
      domain: sourceUrl
        ? (() => {
            try {
              return new URL(sourceUrl).hostname;
            } catch {
              return null;
            }
          })()
        : null,
      topic: item.category ?? "african-business",
      region: item.geography ?? null,
      format_slug: toLeadFormat(format),
      content_type: contentTypeFor(format),
      summary: item.summary ?? item.what_happened ?? null,
      angle: item.suggested_angle ?? null,
      // Every commissioned lead goes to the Automated Desk, never the manual one,
      // and it enters Write & Verify immediately rather than waiting on a shortlist.
      status: "writing",
      write_deadline_at: writeVerifyDeadline(AGENT_WRITE_WINDOW_MINUTES),
      origin: "intelligence",
      priority: item.breaking ? 5 : item.importance >= 70 ? 4 : 3,
      confidence: item.confidence,
      title_fingerprint: item.fingerprint,
      evidence,
      signals: [
        {
          kind: "intelligence_feed",
          item_id: item.id,
          shelf: item.shelf,
          importance: item.importance,
          why_it_matters: item.why_it_matters,
          what_happened: item.what_happened,
          companies: item.companies,
          people: item.people,
          sector: item.sector,
          subcategory: item.subcategory,
          verification_status: item.verification_status,
          visual_opportunity: item.visual_opportunity,
          format_reason: item.format_reason,
          commissioned_by: opts.by ?? "auto",
          // The report's own sources travel with the lead so the desk writes
          // from them directly instead of re-hunting for approved outlets.
          url: item.source_url ?? undefined,
          source: item.source_name ?? undefined,
          title: item.headline,
          snippet: item.what_happened ?? item.summary ?? undefined,
          source_urls: [item.source_url, ...item.supporting_urls].filter(Boolean).slice(0, 8),
        },
      ],
    } as never)
    .select("id")
    .maybeSingle();

  if (error) return { leadId: null, error: error.message };
  if (!leadRow) return { leadId: null, error: "The writing assignment was not returned." };
  const leadId = (leadRow as unknown as { id: string }).id;

  const { error: linkError } = await firestoreAdmin
    .from("newsroom_intelligence")
    .update({ status: "commissioned", lead_id: leadId } as never)
    .eq("id", item.id);
  if (linkError)
    throw new Error(
      `Writing task ${leadId} created, but board hand-off failed: ${linkError.message}`,
    );

  return { leadId };
}

/**
 * The board mirrors the lead; it never overrules it. Live stories leave the
 * board, leads the desk rejected or lost are closed, and a lead still inside
 * Write & Verify simply stays on the board: that stage has its own window and
 * its own extensions. A lead that has genuinely frozen (no movement for
 * NUDGE_MINUTES while nothing is running) is pushed back into writing with a
 * fresh window instead of being dismissed.
 */
const NUDGE_MINUTES = 30;

export type ReconcileResult = { cleared: number; closed: number; stalled: number };

export async function reconcileCommissioned(): Promise<ReconcileResult> {
  const out: ReconcileResult = { cleared: 0, closed: 0, stalled: 0 };

  const { data } = await firestoreAdmin
    .from("newsroom_intelligence")
    .select("id, lead_id")
    .eq("status", "commissioned")
    .limit(200);

  const rows = (data ?? []) as Array<{ id: string; lead_id: string | null }>;
  if (rows.length === 0) return out;

  const withLead = rows.filter((r) => r.lead_id);
  const leadIds = withLead.map((r) => r.lead_id!) as string[];

  const leadById = new Map<string, { status: string; updated_at: string }>();
  if (leadIds.length) {
    const { data: leads } = await firestoreAdmin
      .from("newsroom_leads")
      .select("id, status, updated_at")
      .in("id", leadIds);
    for (const l of (leads ?? []) as Array<{ id: string; status: string; updated_at: string }>) {
      leadById.set(l.id, { status: l.status, updated_at: l.updated_at });
    }
  }

  const live = new Set(["published", "monitoring", "correction"]);
  const dead = new Set(["rejected", "archived"]);
  const nudgeCutoff = Date.now() - NUDGE_MINUTES * 60_000;

  const toDelete: string[] = [];
  const toClose: Array<{ id: string; note: string }> = [];
  const toNudge: string[] = [];

  for (const row of rows) {
    const lead = row.lead_id ? leadById.get(row.lead_id) : undefined;
    if (!row.lead_id || !lead) {
      toClose.push({ id: row.id, note: "Closed: the commissioned lead no longer exists." });
      continue;
    }
    if (live.has(lead.status)) {
      toDelete.push(row.id);
      continue;
    }
    if (dead.has(lead.status)) {
      toClose.push({ id: row.id, note: "Closed: the desk did not take the story forward." });
      continue;
    }
    // Still in play. Only a lead frozen well beyond any working window is
    // touched, and it is restarted rather than thrown away.
    const moved = Date.parse(lead.updated_at);
    if (Number.isFinite(moved) && moved < nudgeCutoff) toNudge.push(row.lead_id);
  }

  if (toDelete.length) {
    await firestoreAdmin.from("newsroom_intelligence").delete().in("id", toDelete);
    out.cleared = toDelete.length;
  }
  for (const item of toClose) {
    await firestoreAdmin
      .from("newsroom_intelligence")
      .update({ status: "dismissed", dismissed_reason: item.note } as never)
      .eq("id", item.id);
    out.closed++;
  }
  if (toNudge.length) {
    const { writeVerifyDeadline } = await import("./workflow");
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "writing",
        needs_review: false,
        review_hold_until: null,
        write_deadline_at: writeVerifyDeadline(AGENT_WRITE_WINDOW_MINUTES),
      } as never)
      .in("id", toNudge)
      .in("status", [
        "discovered",
        "shortlisted",
        "researching",
        "processing_deferred",
        "failed",
        "needs_review",
      ]);
    out.stalled = toNudge.length;
  }

  return out;
}

/** Commission a bounded number of the strongest triaged items, ensuring daily format mix. */
export async function commissionDue(cfg: NewsroomConfig): Promise<number> {
  const feed = cfg.intelligence_feed;
  if (!feed.auto_commission) return 0;
  const nairobiStart = new Date(
    Math.floor((Date.now() + 3 * 3_600_000) / 86_400_000) * 86_400_000 - 3 * 3_600_000,
  ).toISOString();
  const [{ data, error }, { data: todayPosts }, { data: todayLeads }] = await Promise.all([
    firestoreAdmin
      .from("newsroom_intelligence")
      .select("id, suggested_format, importance")
      .eq("status", "triaged")
      .is("lead_id", null)
      .order("importance", { ascending: false })
      .limit(Math.max(1, feed.commission_per_cycle) * 8),
    firestoreAdmin
      .from("news_posts")
      .select("content_type")
      .eq("status", "published")
      .gte("published_at", nairobiStart)
      .limit(100),
    firestoreAdmin
      .from("newsroom_leads")
      .select("format_slug, content_type")
      .gte("created_at", nairobiStart)
      .limit(100),
  ]);
  if (error) throw new Error(error.message);

  const presentFormats = new Set<string>();
  for (const p of (todayPosts ?? []) as Array<{ content_type?: string | null }>) {
    if (p.content_type) presentFormats.add(String(p.content_type).toLowerCase());
  }
  for (const l of (todayLeads ?? []) as Array<{
    format_slug?: string | null;
    content_type?: string | null;
  }>) {
    if (l.format_slug) presentFormats.add(String(l.format_slug).toLowerCase());
    if (l.content_type) presentFormats.add(String(l.content_type).toLowerCase());
  }
  const missingFormats = DAILY_REQUIRED_FORMATS.filter((f) => !presentFormats.has(f));

  const triagedRows = (data ?? []) as Array<{
    id: string;
    suggested_format?: string | null;
    importance?: number | null;
  }>;
  const prioritized = [...triagedRows].sort((a, b) => {
    const aMissing = missingFormats.includes((a.suggested_format ?? "") as never) ? 1 : 0;
    const bMissing = missingFormats.includes((b.suggested_format ?? "") as never) ? 1 : 0;
    if (aMissing !== bMissing) return bMissing - aMissing;
    return Number(b.importance ?? 0) - Number(a.importance ?? 0);
  });

  let made = 0;
  for (const row of prioritized) {
    if (made >= Math.max(1, feed.commission_per_cycle)) break;
    const out = await commissionItem(row.id, { by: "auto" });
    if (out.leadId) made++;
    else if (out.error)
      console.warn("[intel] commissioning blocked", { itemId: row.id, error: out.error });
  }
  return made;
}

export type BriefBoard = {
  shelves: Array<{ value: string; label: string; icon: string; items: IntelligenceItem[] }>;
  total: number;
  newest: string | null;
  stale: boolean;
  /** Items promoted to the Writing Desk in the last 6 hours, with their lead ids. */
  promoted?: Array<{
    id: string;
    headline: string;
    lead_id: string | null;
    format: string | null;
    shelf: string;
    promoted_at: string;
  }>;
};

/** Board items expire after this window so the desk only sees fresh leads. */
export const BRIEF_MAX_AGE_MS = 3 * 3_600_000;

/** Dismiss open board items older than the window (or every open item). */
export async function expireBriefItems(
  opts: { all?: boolean; reason?: string } = {},
): Promise<number> {
  let q = firestoreAdmin
    .from("newsroom_intelligence")
    .update({
      status: "dismissed",
      dismissed_reason: opts.reason ?? "Expired: on the board for more than 3 hours.",
    } as never)
    .in("status", opts.all ? OPEN_STATUSES : ["new"]);
  if (!opts.all) q = q.lt("created_at", new Date(Date.now() - BRIEF_MAX_AGE_MS).toISOString());
  const { data, error } = await q.select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length;
}

/** The Hourly News Brief board: opportunities grouped by shelf. */
export async function briefBoard(limitPerShelf = 6): Promise<BriefBoard> {
  const { data } = await firestoreAdmin
    .from("newsroom_intelligence")
    .select("*")
    .in("status", OPEN_STATUSES)
    .order("importance", { ascending: false })
    .limit(120);

  const items = (data ?? []) as unknown as IntelligenceItem[];
  const shelves = BRIEF_SHELVES.map((s) => ({
    value: s.value as string,
    label: s.label as string,
    icon: s.icon as string,
    items: items.filter((i) => i.shelf === s.value).slice(0, limitPerShelf),
  }));
  const newest =
    items
      .map((i) => i.created_at)
      .sort()
      .at(-1) ?? null;
  // Staleness reflects the newest filing of any status: a cleared board is caught up, not stale.
  const { data: latestAny } = await firestoreAdmin
    .from("newsroom_intelligence")
    .select("created_at")
    .order("created_at", { ascending: false })
    .limit(1);
  const latestFiled = ((latestAny ?? []) as Array<{ created_at: string }>)[0]?.created_at ?? newest;
  const stale = !latestFiled || Date.now() - Date.parse(latestFiled) > 12 * 3_600_000;
  const { data: promotedRows } = await firestoreAdmin
    .from("newsroom_intelligence")
    .select("id, headline, lead_id, suggested_format, shelf, updated_at")
    .eq("status", "commissioned")
    .gte("updated_at", new Date(Date.now() - 6 * 3_600_000).toISOString())
    .order("updated_at", { ascending: false })
    .limit(20);
  const promoted = ((promotedRows ?? []) as any[]).map((r) => ({
    id: r.id as string,
    headline: r.headline as string,
    lead_id: (r.lead_id as string | null) ?? null,
    format: (r.suggested_format as string | null) ?? null,
    shelf: r.shelf as string,
    promoted_at: r.updated_at as string,
  }));
  return { shelves, total: items.length, newest, stale, promoted };
}

/** What the desk is short of right now: used by the assistants and the UI. */
export async function deskNeeds(): Promise<{
  thin_categories: Array<{ category: string; published_last_7_days: number }>;
  open_items: number;
  queued_leads: number;
}> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [posts, open, leads] = await Promise.all([
    firestoreAdmin
      .from("news_posts")
      .select("category")
      .eq("status", "published")
      .gte("published_at", since)
      .limit(400),
    firestoreAdmin
      .from("newsroom_intelligence")
      .select("id", { count: "exact", head: true })
      .in("status", OPEN_STATUSES),
    firestoreAdmin
      .from("newsroom_leads")
      .select("id", { count: "exact", head: true })
      .in("status", ["writing", "scored", "needs_review"]),
  ]);

  const counts = new Map<string, number>();
  for (const pillar of [
    "african-business",
    "african-markets",
    "african-economy",
    "african-entrepreneurs",
    "african-billionaires",
    "african-current-affairs",
  ]) {
    counts.set(pillar, 0);
  }
  for (const row of (posts.data ?? []) as Array<{ category: string | null }>) {
    const key = normalizeCategory(row.category ?? "", "") || "african-business";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return {
    thin_categories: [...counts.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([category, published_last_7_days]) => ({ category, published_last_7_days })),
    open_items: open.count ?? 0,
    queued_leads: leads.count ?? 0,
  };
}

/**
 * The Mwenendo Media agent delivers hourly. Each fallback window is aligned to
 * the Nairobi clock hour instead of a rolling delay. A 09:58 retrieval therefore
 * cannot suppress the 10:00 window. Any successful agent push or retrieval
 * inside the current window satisfies it; failures retry on the next tick.
 */
const NAIROBI_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

function currentNairobiHourStartedAt(now = Date.now()): number {
  return Math.floor((now + NAIROBI_UTC_OFFSET_MS) / 3_600_000) * 3_600_000 - NAIROBI_UTC_OFFSET_MS;
}

async function latestDeliveryAt(): Promise<number | null> {
  const { data } = await firestoreAdmin
    .from("newsroom_feed_health")
    .select("last_success_at")
    .not("last_success_at", "is", null);
  let newest = 0;
  for (const row of (data ?? []) as Array<{ last_success_at: string }>) {
    const t = Date.parse(row.last_success_at);
    if (Number.isFinite(t) && t > newest) newest = t;
  }
  return newest > 0 ? newest : null;
}

/**
 * One bounded sweep of the feed: ingest, triage, commission. Called from the
 * scheduled tick. Every step is capped and safe to re-run.
 */
export async function runIntelligenceSweep(
  cfg: NewsroomConfig,
  opts?: { force?: boolean },
): Promise<Record<string, unknown>> {
  const feed = cfg.intelligence_feed;
  if (!feed.ingest_enabled) return { skipped: "ingest_disabled" };

  const out: Record<string, unknown> = {};
  // Complete the hand-off before optional source retrieval can use the tick's
  // runtime budget. This also runs when this hour's feed was already delivered.
  try {
    out["reconciled"] = await reconcileCommissioned();
  } catch (e) {
    out["reconcile_error"] = e instanceof Error ? e.message : String(e);
  }
  try {
    out["triage"] = await triageFeed(cfg);
  } catch (e) {
    out["triage_error"] = e instanceof Error ? e.message : String(e);
  }
  try {
    out["commissioned"] = await commissionDue(cfg);
  } catch (e) {
    out["commission_error"] = e instanceof Error ? e.message : String(e);
  }
  const { recordFeedDelivery } = await import("./feed-health.server");

  const latestDelivery = await latestDeliveryAt();
  const hourStartedAt = currentNairobiHourStartedAt();
  if (!opts?.force && latestDelivery !== null && latestDelivery >= hourStartedAt) {
    const minutesSince = (Date.now() - latestDelivery) / 60_000;
    out["ingested"] = 0;
    out["pull_deferred"] =
      `current_nairobi_hour_delivered_${Math.max(0, Math.round(minutesSince))}m_ago`;
  } else {
    // Nothing has succeeded in this Nairobi clock hour. Pull now; if this fails,
    // retry on the next tick rather than waiting for the next hour.
    try {
      const signals = await ingestFromSignals(6);
      out["ingested"] = signals.accepted.length;
      // An empty pull is not a delivery. Recording it as one turned the health
      // light green while nothing was actually arriving, and hid the outage.
      if (signals.accepted.length > 0) {
        await recordFeedDelivery("signals", { ok: true, items: signals.accepted.length });
        if (opts?.force) {
          try {
            const followTriage = await triageFeed(cfg);
            const prevTriage = out["triage"] as { triaged: number; dismissed: number } | undefined;
            out["triage"] = prevTriage
              ? {
                  triaged: prevTriage.triaged + followTriage.triaged,
                  dismissed: prevTriage.dismissed + followTriage.dismissed,
                }
              : followTriage;
          } catch (e) {
            out["triage_error"] = e instanceof Error ? e.message : String(e);
          }
          try {
            const followComm = await commissionDue(cfg);
            out["commissioned"] = Number(out["commissioned"] ?? 0) + followComm;
          } catch (e) {
            out["commission_error"] = e instanceof Error ? e.message : String(e);
          }
        }
      } else {
        // Everything found was already on the board: normal, not a fault.
        await recordFeedDelivery("signals", {
          ok: false,
          noNew: true,
          error: signals.skipped.length
            ? `Nothing new: ${signals.skipped[0]?.reason ?? "every item was already on the board"}`
            : "The retrieval returned no fresh developments.",
        });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      out["ingest_error"] = message;
      await recordFeedDelivery("signals", { ok: false, error: message });
    }
  }
  // Unprocessed backlog is not failed reporting. A bounded batch may leave
  // eligible items for the next tick; only explicit desk clearing dismisses
  // them by board age. Publication still applies its own freshness checks.
  return out;
}

/**
 * Hand one board item to the manual desk. Automation stops touching it: any
 * lead already in flight is archived with a plain reason, the board row is
 * marked as taken over rather than deleted, and the item's own facts and
 * source links are returned so the intake form opens ready to write.
 */
export async function transferToManualDesk(
  itemId: string,
  by?: string | null,
): Promise<{
  ok: boolean;
  error?: string;
  headline?: string;
  notes?: string;
  urls?: string[];
  source_name?: string | null;
}> {
  const { data } = await firestoreAdmin
    .from("newsroom_intelligence")
    .select("*")
    .eq("id", itemId)
    .maybeSingle();
  const item = data as unknown as IntelligenceItem | null;
  if (!item) return { ok: false, error: "That item is no longer on the board." };

  if (item.lead_id) {
    await firestoreAdmin
      .from("newsroom_leads")
      .update({
        status: "archived",
        needs_review: false,
        review_reason: "Taken over by the manual desk.",
      } as never)
      .eq("id", item.lead_id)
      .not("status", "in", "(published,monitoring,correction)");
  }

  await firestoreAdmin
    .from("newsroom_intelligence")
    .update({
      status: "manual",
      dismissed_reason: `Taken over by the manual desk${by ? ` (${by})` : ""}.`,
    } as never)
    .eq("id", itemId);

  const urls = [item.source_url, ...(item.supporting_urls ?? [])]
    .filter(Boolean)
    .slice(0, 8) as string[];
  const notes = [
    item.headline,
    item.what_happened ?? item.summary ?? "",
    item.why_it_matters ? `Why it matters: ${item.why_it_matters}` : "",
    item.source_name ? `Filed source: ${item.source_name}` : "",
  ]
    .filter((line) => String(line).trim().length > 0)
    .join("\n\n");

  return { ok: true, headline: item.headline, notes, urls, source_name: item.source_name ?? null };
}
