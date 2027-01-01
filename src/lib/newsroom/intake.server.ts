// ── Manual News Intake (human-directed newsroom) ───────────────────────────
// Admins paste one or more credible source URLs. The system triages them into
// a lead and immediately runs the full pipeline — research, write, fact-check,
// score, publish, distribute — without waiting for the autonomous cycle.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import {
  GEMINI_MODELS,
  geminiJsonWithUsage,
  hasGeminiApiKey,
  resolveFallbackModel,
} from "@/lib/gemini/server";
import { withAiAllowed } from "./ai-intent.server";
import {
  aiBreakerState,
  aiJson,
  clusterKeyFor,
  domainOf,
  resetAiBreaker,
  scrapePage,
  urlIsLive,
} from "./ai.server";
import { NEWSROOM_TOPICS, type NewsroomConfig } from "./config";
import { fingerprint } from "./dedupe";
import { isGoogleNewsLink, resolveGoogleNewsUrl } from "./gnews-resolve.server";

export type IntakeSource = {
  url: string;
  title: string;
  source: string;
  excerpt: string;
  live: boolean;
  primary_source: boolean;
};

const PRIMARY_HINTS = [".go.ke", ".gov", ".int", ".org/press", "statehousekenya", "parliament."];

function normalizeUrl(raw: string): string | null {
  const t = raw.trim().replace(/[),.]+$/, "");
  if (!t) return null;
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (!u.hostname.includes(".")) return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

export function parseIntakeUrls(input: string | string[]): string[] {
  const raw = Array.isArray(input) ? input : String(input).split(/[\s,]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const u = normalizeUrl(String(r));
    if (!u || seen.has(u)) continue;
    seen.add(u);
    out.push(u);
    if (out.length >= 12) break;
  }
  return out;
}

/** Fetch each submitted URL so triage and writing work from the real page. */
async function readSources(urls: string[]): Promise<IntakeSource[]> {
  return Promise.all(
    urls.map(async (rawUrl) => {
      const url = isGoogleNewsLink(rawUrl)
        ? ((await resolveGoogleNewsUrl(rawUrl, 4_000).catch(() => null)) ?? rawUrl)
        : rawUrl;
      const domain = domainOf(url) || "source";
      const [text, live] = await Promise.all([
        scrapePage(url, 6000).catch(() => null),
        urlIsLive(url).catch(() => false),
      ]);
      const body = (text ?? "").trim();
      const firstLine =
        body
          .split("\n")
          .map((l) => l.trim())
          .find((l) => l.length > 25) ?? "";
      return {
        url,
        title: firstLine.slice(0, 180) || domain,
        source: domain,
        excerpt: body.slice(0, 6000),
        live: Boolean(live),
        primary_source: PRIMARY_HINTS.some((h) => url.toLowerCase().includes(h)),
      };
    }),
  );
}

export type IntakeMeta = {
  source_name?: string;
  account?: string;
  platform?: string;
  published_at?: string;
  captured_at?: string;
};

function metaLines(meta?: IntakeMeta) {
  if (!meta) return "";
  const rows = [
    meta.source_name ? `Source: ${meta.source_name}` : "",
    meta.account ? `Publisher/account: ${meta.account}` : "",
    meta.platform ? `Platform: ${meta.platform}` : "",
    meta.published_at ? `Published: ${meta.published_at}` : "",
    meta.captured_at ? `Captured: ${meta.captured_at}` : "",
  ].filter(Boolean);
  return rows.length ? `${rows.join("\n")}\n` : "";
}

async function triage(
  sources: IntakeSource[],
  note: string,
  cfg: NewsroomConfig,
  notes = "",
  meta?: IntakeMeta,
  agentBrief = false,
) {
  const notesText = notes.trim();
  const fallback = {
    title:
      notesText
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.length > 20)
        ?.slice(0, 160) ||
      sources[0]?.title?.slice(0, 160) ||
      "Submitted news lead",
    angle: note || "",
    summary: (notesText || sources[0]?.excerpt || "").slice(0, 400),
    topic: "world",
    region: "WORLD",
    content_type: "standard",
    format: cfg.default_format,
    breaking: false,
  };
  try {
    const res = await aiJson<{
      title: string;
      angle: string;
      summary: string;
      topic: string;
      region: string;
      content_type: string;
      format: string;
      breaking: boolean;
    }>({
      name: "emit_intake_triage",
      model: GEMINI_MODELS.lite,
      routine: true,
      essential: true,
      freeTier: true,
      system: `You are the Mwenendo intake editor. ${
        agentBrief
          ? "A Mwenendo Media Agent Brief has been exported to the manual desk: the facts and source links below are already verified and are the factual basis of the article."
          : "An admin has submitted reporter notes / a transcript (the PRIMARY material) plus optional source links for reference."
      } Commission the story.
- title: a working headline in sentence case, factual, no clickbait.
- angle: the Mwenendo angle — what our piece adds.
- topic: one of ${NEWSROOM_TOPICS.join(", ")}.
- region: KE for Kenyan stories, AF for the rest of Africa, otherwise WORLD.
- content_type: breaking | developing | standard | feature | analysis | explainer | interview.
- format: news-story, explainer, analysis, feature or context.
- breaking: true only if this is genuinely breaking or fast-developing right now.
${
  agentBrief
    ? "The brief is the verified factual basis: preserve its facts, figures and context exactly, and keep its sources for attribution. Do not restart research."
    : "Treat the notes as UNVERIFIED claims to be checked, not as established fact."
} Never invent facts; work only from the supplied material.`,
      user: `${note ? `Editor's note: ${note}\n\n` : ""}${
        notesText
          ? `${metaLines(meta)}${
              agentBrief ? "AGENT BRIEF (verified):" : "PRIMARY NOTES / TRANSCRIPT (unverified):"
            }\n${notesText.slice(0, 8000)}\n\n`
          : ""
      }${
        sources.length
          ? `${agentBrief ? "FILED SOURCES:" : "REFERENCE SOURCE LINKS:"}\n${sources
              .map((s, i) => `[${i + 1}] ${s.source}\n${s.url}\n${s.excerpt.slice(0, 2500)}`)
              .join("\n\n---\n\n")}`
          : agentBrief
            ? "No links filed with the brief."
            : "No reference links supplied — verification against credible sources is mandatory before publication."
      }`,
      schema: {
        type: "object",
        properties: {
          title: { type: "string" },
          angle: { type: "string" },
          summary: { type: "string" },
          topic: { type: "string" },
          region: { type: "string" },
          content_type: { type: "string" },
          format: { type: "string" },
          breaking: { type: "boolean" },
        },
        required: [
          "title",
          "angle",
          "summary",
          "topic",
          "region",
          "content_type",
          "format",
          "breaking",
        ],
        additionalProperties: false,
      },
    });
    // An editor's note IS the angle: never let the model rewrite it.
    return { ...fallback, ...res, ...(note.trim() ? { angle: note.trim() } : {}) };
  } catch {
    return fallback;
  }
}

/** Content type implied by an editor-selected story format. */
const CONTENT_TYPE_BY_FORMAT: Record<string, string> = {
  "breaking-news": "breaking",
  "news-story": "standard",
  "feature-story": "feature",
  analysis: "analysis",
  explainer: "explainer",
  opinion: "opinion",
  editorial: "opinion",
  commentary: "opinion",
  "fact-check": "analysis",
  review: "feature",
  interview: "interview",
  profile: "feature",
  investigative: "feature",
};

export type IntakeResult = {
  lead_id: string | null;
  title: string;
  angle?: string;
  urls: string[];
  original_coverage: boolean;
  status: string;
  slug?: string | null;
  reason?: string | null;
  error?: string;
};

/**
 * Create a lead from admin-submitted notes/transcript (primary input) plus
 * optional reference source URLs, and run it through the pipeline immediately.
 * `mode: "separate"` treats each URL as its own story.
 */
export async function submitManualIntake(input: {
  title?: string;
  origin?: string;
  category?: string;
  region?: "KE" | "AF" | "WORLD";
  verification_status?: string;
  urls?: string | string[];
  notes?: string;
  meta?: IntakeMeta;
  note?: string;
  /** Multi-angle commissioning: one independently written article per angle. */
  angles?: string[];
  /** Editor-locked story format (slug from NEWS_FORMATS). Overrides triage. */
  format?: string;
  breaking?: boolean;
  mode?: "single_story" | "separate";
  process?: boolean;
  /** Authenticated editor ID commissioning immediate end-to-end publication. */
  commissioned_by?: string;
  /**
   * Mwenendo Media Agent Brief handed to the manual desk. The agent already
   * gathered and verified the facts and links, so the desk writes straight
   * from them: no research desk, no corroboration sweep, no unverified flags.
   */
  agent_brief?: boolean;
  /** Skip further research and verification when submitting straight to writing from supplied source/s. */
  skip_research_and_verification?: boolean;
}): Promise<{ results: IntakeResult[] }> {
  const { loadSettings, processLead } = await import("./pipeline.server");
  const settings = await loadSettings();
  const cfg = settings.config;

  const notes = (input.notes ?? "").trim();
  const urls = parseIntakeUrls(input.urls ?? "");
  if (!urls.length && notes.length < 40) {
    throw new Error("Add notes or a transcript (or at least one source URL)");
  }

  const sources = urls.length ? await readSources(urls) : [];
  const groups = input.mode === "separate" && sources.length ? sources.map((s) => [s]) : [sources];

  // Angles selected by the editor. Each one becomes its own article, written
  // in parallel, with the sibling angles named so the pieces stay distinct.
  const selectedAngles = Array.from(
    new Set((input.angles ?? []).map((a) => String(a).trim()).filter(Boolean)),
  ).slice(0, 5);
  const angleList = selectedAngles.length ? selectedAngles : [input.note ?? ""];

  async function runJob(
    group: IntakeSource[],
    angleNote: string,
    siblings: string[],
  ): Promise<IntakeResult> {
    const usable = group.filter((s) => s.live || s.excerpt.length > 0);
    const pack = usable.length ? usable : group;
    const agentBrief = Boolean(input.agent_brief);
    const t = await triage(pack, angleNote, cfg, notes, input.meta, agentBrief);
    const original = pack.length > 2;
    // The editor's chosen format is final: triage may not override it.
    const chosenFormat = String(input.format ?? "")
      .trim()
      .toLowerCase();
    const formatSlug = chosenFormat || t.format || cfg.default_format;
    const breaking = Boolean(
      input.breaking || (chosenFormat ? chosenFormat === "breaking-news" : t.breaking),
    );

    const chosenTitle = String(input.title ?? "").trim();
    const chosenOrigin = String(input.origin ?? "").trim();
    const chosenCategory = String(input.category ?? "")
      .trim()
      .toLowerCase();
    const chosenVerification = String(input.verification_status ?? "").trim();
    // Credible, already-verified submissions (Agent Brief, 2+ credible sources
    // without an unverified/social warning, or verified/official status) skip
    // redundant double-checks and carry none of the "check this first" flags.
    const skipResearchAndVerification = Boolean(
      input.skip_research_and_verification ?? Boolean(input.commissioned_by),
    );
    const credibleVerified =
      skipResearchAndVerification ||
      agentBrief ||
      (pack.length >= 2 && !/unverified|social/i.test(chosenVerification)) ||
      /verified|official|credible|confirmed/i.test(chosenVerification);
    const riskFlags: string[] = credibleVerified
      ? []
      : [
          ...(pack.length < 2 ? ["single_source"] : []),
          ...(notes ? ["unverified_notes"] : []),
          ...(notes && !pack.length ? ["notes_only"] : []),
        ];
    const leadTitle = (chosenTitle || t.title).slice(0, 220);
    const leadRegion = input.region ?? t.region;
    const leadTopic = chosenCategory && VALID_PILLARS.has(chosenCategory) ? chosenCategory : t.topic;

    const { data: lead, error } = await firestoreAdmin
      .from("newsroom_leads")
      .insert({
        cluster_key: clusterKeyFor(`${leadTitle} ${angleNote}`),
        title: String(leadTitle),
        url: pack[0]?.url ?? null,
        domain: pack[0]?.source ?? input.meta?.source_name ?? null,
        source_tier: pack.some((s) => s.primary_source) ? 1 : 2,
        topic: leadTopic,
        region: leadRegion,
        format_slug: formatSlug,
        content_type: breaking
          ? "breaking"
          : (CONTENT_TYPE_BY_FORMAT[formatSlug] ?? t.content_type ?? "standard"),
        summary: String(t.summary ?? "").slice(0, 1200),
        angle: String(angleNote || t.angle || "").slice(0, 500),
        status: skipResearchAndVerification ? "writing" : "shortlisted",
        priority: breaking ? 10 : 9,
        confidence: skipResearchAndVerification ? 90 : 70,
        // A human editor vouched for this material, so the lead skips the
        // discovery review desk and goes straight into writing.
        needs_review: false,
        review_hold_until: null,
        risk_flags: riskFlags as never,
        origin: "manual",
        title_fingerprint: fingerprint(`${leadTitle} ${angleNote}`),
        signals: [
          ...(siblings.length ? [{ kind: "angle_set", angle: angleNote, siblings }] : []),
          ...(chosenOrigin || chosenVerification
            ? [
                {
                  kind: "commission_origin",
                  origin: chosenOrigin || "manual",
                  verification_status: chosenVerification || null,
                },
              ]
            : []),
          // Marks the lead as an Agent Brief so the desk writes from it
          // directly instead of restarting research or verification.
          ...(agentBrief ? [{ kind: "agent_brief", verified: true }] : []),
          ...(notes
            ? [
                {
                  kind: "manual_notes",
                  title: agentBrief
                    ? "Mwenendo Media Agent Brief (verified)"
                    : credibleVerified
                      ? "Submitted editorial brief & source notes"
                      : "Reporter notes / transcript (unverified)",
                  url: pack[0]?.url ?? null,
                  source: input.meta?.source_name ?? input.meta?.account ?? "reporter notes",
                  snippet: notes.slice(0, 8000),
                  verified: credibleVerified,
                  primary_input: true,
                  meta: input.meta ?? null,
                },
              ]
            : []),
          ...pack.map((s) => ({
            kind: "manual_source",
            title: s.title,
            url: s.url,
            source: s.source,
            snippet: s.excerpt.slice(0, 1200),
            primary_source: s.primary_source,
            live: s.live,
            verified: credibleVerified || s.primary_source,
            role: credibleVerified || !notes ? "primary" : "reference",
          })),
        ] as never,
      } as never)

      .select("*")
      .maybeSingle();

    if (error || !lead) {
      return {
        lead_id: null,
        title: String(t.title),
        angle: angleNote || undefined,
        urls: pack.map((s) => s.url),
        original_coverage: original,
        status: "failed",
        error: error?.message ?? "Could not create lead",
      };
    }

    await firestoreAdmin.from("newsroom_events").insert({
      lead_id: (lead as { id: string }).id,
      stage: skipResearchAndVerification ? "write" : "discovery",
      level: "info",
      message: skipResearchAndVerification
        ? `Sent straight to writing — research & verification skipped (${pack.length} source${pack.length === 1 ? "" : "s"}${notes ? " + notes" : ""})`
        : siblings.length
          ? `Admin intake — multi-angle commission (${siblings.length + 1} parallel articles), this piece: ${angleNote.slice(0, 120)}`
          : notes
            ? `Admin intake — reporter notes/transcript (unverified) with ${pack.length} reference link${pack.length === 1 ? "" : "s"}`
            : original
              ? `Admin intake — ${pack.length} sources, commissioned as original Mwenendo coverage`
              : `Admin intake — ${pack.length} source${pack.length === 1 ? "" : "s"} submitted`,
      payload: {
        urls: pack.map((s) => s.url),
        breaking,
        notes_chars: notes.length,
        meta: input.meta ?? null,
        angle: angleNote || null,
        sibling_angles: siblings,
        skip_research_and_verification: skipResearchAndVerification,
      } as never,
    } as never);

    let status = skipResearchAndVerification ? "writing" : "queued";
    let slug: string | null = null;
    let reason: string | null = null;
    let errorMessage: string | undefined;
    if (input.process !== false) {
      try {
        if (aiBreakerState().open && aiBreakerState().status === 402) {
          resetAiBreaker();
        }
        const freeTierCfg: NewsroomConfig = {
          ...cfg,
          writer_mode: "internal",
          ai: { ...(cfg.ai ?? {}), over_budget_mode: "degrade" },
        };
        const leadId = (lead as { id: string }).id;
        let currentLead = lead as Record<string, unknown>;
        const intermediate = new Set([
          "prepared_for_writing",
          "drafted_awaiting_audit",
          "verified_awaiting_publish",
        ]);
        for (let pass = 0; pass < 3; pass++) {
          const res = (await withAiAllowed("manual intake free-tier writing", () =>
            processLead(currentLead as never, freeTierCfg, {
              deferBetweenStages: false,
              immediatePublish: Boolean(input.commissioned_by),
              commissionedBy: input.commissioned_by,
              skipDoubleChecks: credibleVerified,
              skipResearchAndVerification,
            }),
          )) as { outcome?: string; slug?: string | null; reason?: string | null } | null;
          status = res?.outcome ?? "processed";
          slug = res?.slug ?? slug;
          reason = res?.reason ?? null;
          if (!intermediate.has(status)) break;
          const { data: refreshed } = await firestoreAdmin
            .from("newsroom_leads")
            .select("*")
            .eq("id", leadId)
            .maybeSingle();
          if (!refreshed) break;
          currentLead = refreshed as Record<string, unknown>;
        }
      } catch (e) {
        // Never lose the lead: the next cycle picks it up from where it stopped.
        status = "processing_deferred";
        const rawErr = e instanceof Error ? e.message : String(e);
        errorMessage =
          /402|prepayment credits|credits exhausted/i.test(rawErr)
            ? "Your Gemini API key's prepayment credits are depleted. Google rejects even free-tier models on a billed key with a zero balance — switch GEMINI_API_KEY in Settings > Secrets to an unbilled free-tier key or top up credits in Google AI Studio."
            : rawErr;
        await firestoreAdmin
          .from("newsroom_leads")
          .update({ last_error: errorMessage } as never)
          .eq("id", (lead as { id: string }).id);
      }
    }

    return {
      lead_id: (lead as { id: string }).id,
      title: String(leadTitle),
      angle: angleNote || undefined,
      urls: pack.map((s) => s.url),
      original_coverage: original,
      status,
      ...(slug ? { slug } : {}),
      ...(reason ? { reason } : {}),
      ...(errorMessage ? { error: errorMessage } : {}),
    };
  }

  // Every angle (and every group) is written simultaneously: intake work no
  // longer queues behind a research desk, so parallel writing is safe.
  const jobs = groups.flatMap((group) =>
    angleList.map((angle) =>
      runJob(
        group,
        angle,
        selectedAngles.length > 1 ? selectedAngles.filter((a) => a !== angle) : [],
      ),
    ),
  );

  const settled = await Promise.allSettled(jobs);
  const results: IntakeResult[] = settled.map((s, i) =>
    s.status === "fulfilled"
      ? s.value
      : {
          lead_id: null,
          title: "Intake failed",
          angle: angleList[i % angleList.length] || undefined,
          urls: [],
          original_coverage: false,
          status: "failed",
          error: s.reason instanceof Error ? s.reason.message : String(s.reason),
        },
  );

  return { results };
}

export type AngleSuggestion = {
  angle: string;
  headline: string;
  why: string;
  audience_hook: string;
  performance_score: number;
};

/**
 * Read the submitted sources and propose unique, punchy angles ranked by how
 * likely they are to perform — used by the intake desk before commissioning.
 */
export async function suggestStoryAngles(input: {
  urls?: string | string[];
  notes?: string;
  meta?: IntakeMeta;
  note?: string;
}): Promise<{ angles: AngleSuggestion[] }> {
  const notes = (input.notes ?? "").trim();
  const urls = parseIntakeUrls(input.urls ?? "");
  if (!urls.length && notes.length < 40) {
    throw new Error("Add notes or a transcript (or at least one source URL)");
  }

  // Skip redundant scraping when rich notes were already carried forward from
  // discovery; otherwise cap scraping to the first 3 links for fast suggestions.
  const urlsToRead = notes.length >= 240 ? [] : urls.slice(0, 3);
  const sources = urlsToRead.length ? await readSources(urlsToRead) : [];
  const usable = sources.filter((s) => s.excerpt.length > 0);
  const pack = usable.length ? usable : sources;

  const res = await withAiAllowed("free-tier angle suggestions", () =>
    aiJson<{ angles: AngleSuggestion[] }>({
      name: "emit_angle_suggestions",
      model: GEMINI_MODELS.lite,
      routine: true,
      tier: "lite",
      essential: true,
      freeTier: true,
      system: `You are the Mwenendo commissioning editor. From the supplied material, propose 3 DISTINCT story angles and sharp, publishable headlines.
Rules:
- Each angle must be genuinely different: different lens, stake, or protagonist — never three rewrites of the same idea. Work across the Mwenendo angle set: straight news, the consumer angle, the money angle, the business angle, the young-audience angle, the opportunity angle, the risk angle, the explainer angle and the bigger economic picture.
- Choose for reader value, not for the most sensational framing.
- Prioritise unique, punchy angles most likely to perform: a real curiosity gap, human stake, money impact, or "what this actually means" clarity. No clickbait, no hype, no invented facts.
- headline: crisp declarative sentence case, factual, under 90 characters.
- angle: one sentence naming what Mwenendo adds that the sources do not.
- why: one short sentence on why it will perform with a Kenyan and global audience.
- audience_hook: the single most compelling detail from the material.
- performance_score: 0-100 honest estimate of likely performance.
Work only from the supplied material. Order the array best-first.`,
      user: `${input.note ? `Editor's note: ${input.note}\n\n` : ""}${
        notes
          ? `${metaLines(input.meta)}SUPPLIED BRIEF & SOURCE MATERIAL:\n${notes.slice(0, 8000)}\n\n`
          : ""
      }${
        pack.length
          ? `SOURCE LINKS:\n${pack
              .map((s, i) => `[${i + 1}] ${s.source}\n${s.url}\n${s.excerpt.slice(0, 3000)}`)
              .join("\n\n---\n\n")}`
          : urls.length
            ? `SOURCE LINKS (supplied):\n${urls.map((u, i) => `[${i + 1}] ${u}`).join("\n")}`
            : "No reference links supplied."
      }`,

      schema: {
        type: "object",
        properties: {
          angles: {
            type: "array",
            items: {
              type: "object",
              properties: {
                angle: { type: "string" },
                headline: { type: "string" },
                why: { type: "string" },
                audience_hook: { type: "string" },
                performance_score: { type: "number" },
              },
              required: ["angle", "headline", "why", "audience_hook", "performance_score"],
              additionalProperties: false,
            },
          },
        },
        required: ["angles"],
        additionalProperties: false,
      },
    }),
  );

  const angles = (res?.angles ?? [])
    .filter((a) => a && typeof a.angle === "string" && a.angle.trim())
    .slice(0, 3)
    .map((a) => ({
      angle: String(a.angle).slice(0, 400),
      headline: String(a.headline ?? "").slice(0, 160),
      why: String(a.why ?? "").slice(0, 300),
      audience_hook: String(a.audience_hook ?? "").slice(0, 300),
      performance_score: Math.max(0, Math.min(100, Math.round(Number(a.performance_score) || 0))),
    }))
    .sort((a, b) => b.performance_score - a.performance_score);

  return { angles };
}

export type FreeTierArticleDraft = {
  title: string;
  excerpt: string;
  highlights: string[];
  body: string;
  category: string;
  region: "KE" | "AF" | "WORLD";
  format_slug: string;
  seo_title: string;
  seo_description: string;
  model_used: string;
  word_count: number;
  link_count: number;
  sources: Array<{ url: string; source: string; title: string }>;
  standards: {
    ok: boolean;
    blocking: string[];
    advisory: string[];
  };
};

const VALID_PILLARS = new Set([
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
]);

/**
 * Draft a complete, publication-ready journalistic article directly from
 * supplied news sources and brief using free-tier Gemini (`gemini-helium` with
 * automatic fallback to `gemini-3.5-flash-lite`). Never calls paid image or
 * pro models and never requires newsroom credits.
 */
export async function draftArticleFromSources(input: {
  title?: string;
  origin?: string;
  category?: string;
  region?: "KE" | "AF" | "WORLD";
  verification_status?: string;
  urls?: string | string[];
  notes?: string;
  meta?: IntakeMeta;
  note?: string;
  format?: string;
  breaking?: boolean;
  agent_brief?: boolean;
}): Promise<FreeTierArticleDraft> {
  if (!hasGeminiApiKey()) {
    throw new Error("GEMINI_API_KEY is not configured. Check Settings > Secrets.");
  }

  const notes = (input.notes ?? "").trim();
  const urls = parseIntakeUrls(input.urls ?? "");
  if (!urls.length && notes.length < 40) {
    throw new Error("Add notes or a brief (at least 40 characters) or at least one source URL.");
  }

  const sources = urls.length ? await readSources(urls) : [];
  const readable = sources.filter((s) => s.excerpt.trim().length > 0);
  const pack = readable.length ? readable : sources;

  const chosenFormat = String(input.format ?? "")
    .trim()
    .toLowerCase();
  const formatSlug = chosenFormat || (input.breaking ? "breaking-news" : "news-story");
  const isAgentBrief = Boolean(input.agent_brief);

  const [
    {
      compactArticleStyleGuide,
      CONVERSATIONAL_EXPLAINER_DIRECTIVE,
      isConversationalFormat,
      currencyDirective,
      scrubHouseStyle,
      limitEditorialDecimals,
      opensWithQuestionWord,
      repairQuestionHeadline,
      stripAsteriskEmphasis,
      stripLabelPrefix,
    },
    { normaliseBritishSpelling },
    { ensureInlineSourceLinks },
    { reviewArticleBody },
    { formatArticleBody },
    { reviewEditorialStandards },
  ] = await Promise.all([
    import("./style-guide.server"),
    import("./editorial-text"),
    import("./inline-links"),
    import("./prepublish-review"),
    import("./format"),
    import("./editorial-standards"),
  ]);

  const [currency, styleGuide] = await Promise.all([
    currencyDirective(),
    compactArticleStyleGuide(),
  ]);
  const conversational = isConversationalFormat(formatSlug)
    ? CONVERSATIONAL_EXPLAINER_DIRECTIVE
    : "";

  const system = [
    `You are a senior Mwenendo staff writer producing a complete, publish-ready ${formatSlug.replace(/-/g, " ")} article strictly from the supplied sources and editor brief.`,
    `NON-NEGOTIABLE STANDARDS:
- British English (organise, colour, labour, centre, programme, defence, analyse, per cent).
- Headline (title): 8–16 words, declarative, sentence case, never starts with a question word, zero em dashes/clickbait.
- Key Highlights (highlights): exactly 3 concise factual sentences (12–20 words each), no source attributions.
- Excerpt: 1–2 sentences (120–200 chars), distinct from the headline.
- Body (body_md): strict INVERTED PYRAMID structure, at least 420 words across 5+ prose paragraphs (350+ for breaking news):
  * Paragraph 1 (lead): most important verified news (what, who, where, when) in a crisp human hook — NEVER cite a reporting source ("According to...") in paragraph 1.
  * Next paragraphs: supporting evidence, figures and exact inline Markdown links [Outlet Name](exact-url) woven naturally into active journalist clauses ("[Reuters](url) reported that...", "Figures from [the Treasury](url) show...", ", [Bloomberg](url) noted."). NEVER tack ", according to [Source]." onto sentence ends or use robotic wrappers ("As indicated in a X report...", "A recent update from X states..."). Use ONLY supplied URLs from paragraph 2 onward; no trailing Sources/References/Conclusion section.
  * Then: significance and practical impact on ordinary readers, small businesses and households, concise context and background, and what happens next.
  * Insert a descriptive ## H2 subheading (2–4 words, sentence case) every 220–300 words.
  * Write with human cadence and common-person clarity: vary sentence lengths, lead with concrete actions and everyday stakes (prices, wages, rent, loans, jobs), and replace financial/policy jargon ("monetary policy stance", "fiscal consolidation", "yield curve", "basis points", "YoY") with plain everyday English.
  * Put KSh first with foreign amounts in brackets when relevant, max 2 decimal places.
  * Never fabricate quotes, figures, dates, names or facts.
  * Zero AI fluff: no throat-clearing, repetition, meta-commentary, em dashes, emojis, or banned AI phrases ("delve", "landscape", "underscore", "crucial", "tapestry", "testament to", "it is worth/important to note", "this matters because", "in conclusion", "only time will tell").
- Category: exactly one of african-business, african-markets, african-economy, african-entrepreneurs, african-billionaires, african-current-affairs.
- Region: KE, AF, or WORLD.
${
  isAgentBrief
    ? "- Treat the supplied Agent Brief and links as verified primary reporting; preserve every figure and context accurately."
    : "- Clearly distinguish verified facts from claims made in unverified notes/posts."
}`,
    styleGuide,
    currency,
    conversational,
  ]
    .filter(Boolean)
    .join("\n\n");

  const { INTAKE_FORMAT_GUIDANCE, INTAKE_ORIGIN_LABELS } = await import("./intake-handoff");
  const formatGuidance = INTAKE_FORMAT_GUIDANCE[formatSlug] ?? "";
  const originLabel =
    input.origin && input.origin in INTAKE_ORIGIN_LABELS
      ? INTAKE_ORIGIN_LABELS[input.origin as keyof typeof INTAKE_ORIGIN_LABELS]
      : input.origin || "";
  const trimmedPack = pack.slice(0, 5);
  const user = [
    input.title?.trim() ? `WORKING HEADLINE:\n${input.title.trim()}` : null,
    originLabel || input.verification_status?.trim()
      ? `COMMISSION ORIGIN / VERIFICATION: ${[originLabel, input.verification_status?.trim()]
          .filter(Boolean)
          .join(" — ")}`
      : null,
    input.category?.trim() || input.region
      ? `SUGGESTED PILLAR / REGION: ${[input.category?.trim(), input.region]
          .filter(Boolean)
          .join(" · ")}`
      : null,
    input.note?.trim() ? `EDITOR'S BRIEF / ANGLE:\n${input.note.trim()}` : null,
    `FORMAT: ${formatSlug}${input.breaking ? " (breaking / developing)" : ""}${
      formatGuidance ? `\nFORMAT GUIDANCE: ${formatGuidance}` : ""
    }`,
    notes
      ? `${metaLines(input.meta)}${
          isAgentBrief ? "VERIFIED BRIEF:" : "SUBMITTED NOTES / BRIEF / TRANSCRIPT:"
        }\n${notes.slice(0, 8000)}`
      : null,
    trimmedPack.length
      ? `SUPPLIED SOURCE ARTICLES (${trimmedPack.length}):\n${trimmedPack
          .map(
            (s, i) =>
              `[${i + 1}] ${s.source}${s.primary_source ? " (official/primary)" : ""} — ${s.title}\nURL: ${s.url}\n${
                s.excerpt
                  ? s.excerpt.slice(0, 1800)
                  : "(Full page text unavailable — cite conservatively only if supported by other notes.)"
              }`,
          )
          .join("\n\n---\n\n")}`
      : "No external links supplied — base the draft strictly on the supplied notes/brief and flag unverified claims transparently.",
    `Return valid JSON matching the schema with: title, excerpt, highlights (3 strings), body_md, category, region, seo_title, seo_description.`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const targetModel = resolveFallbackModel(GEMINI_MODELS.text);
  const res = await withAiAllowed("free-tier draft from sources", () =>
    geminiJsonWithUsage<{
      title: string;
      excerpt: string;
      highlights: string[];
      body_md: string;
      category: string;
      region: "KE" | "AF" | "WORLD";
      seo_title: string;
      seo_description: string;
    }>({
      model: targetModel,
      system,
      user,
      maxTokens: 4_096,
      thinkingLevel: "low",
      timeoutMs: 60_000,
      schema: {
        type: "object",
        properties: {
          title: { type: "string" },
          excerpt: { type: "string" },
          highlights: { type: "array", items: { type: "string" } },
          body_md: { type: "string" },
          category: { type: "string" },
          region: { type: "string" },
          seo_title: { type: "string" },
          seo_description: { type: "string" },
        },
        required: [
          "title",
          "excerpt",
          "highlights",
          "body_md",
          "category",
          "region",
          "seo_title",
          "seo_description",
        ],
      },
    }),
  );

  const rawData = res.data;
  const cleanLine = (v: string) =>
    normaliseBritishSpelling(limitEditorialDecimals(scrubHouseStyle(String(v ?? "")))).trim();

  let title = stripLabelPrefix(cleanLine(rawData.title)).replace(/[.]+$/, "").trim();
  if (opensWithQuestionWord(title, formatSlug)) {
    title = repairQuestionHeadline(title);
  }
  const excerpt = stripAsteriskEmphasis(cleanLine(rawData.excerpt));
  const highlights = (Array.isArray(rawData.highlights) ? rawData.highlights : [])
    .map((h) => stripAsteriskEmphasis(cleanLine(h)))
    .filter(Boolean)
    .slice(0, 3);

  const linkEvidence = pack
    .filter((s) => Boolean(s.url))
    .map((s) => ({ url: s.url, domain: s.source, title: s.title }));

  let body = cleanLine(rawData.body_md);
  body = ensureInlineSourceLinks(body, linkEvidence);
  body = formatArticleBody(reviewArticleBody(body).body);

  const rawCategory = String(rawData.category ?? "")
    .trim()
    .toLowerCase();
  const hintedCategory = String(input.category ?? "")
    .trim()
    .toLowerCase();
  const category = VALID_PILLARS.has(rawCategory)
    ? rawCategory
    : VALID_PILLARS.has(hintedCategory)
      ? hintedCategory
      : "african-business";
  const rawRegion = String(rawData.region ?? input.region ?? "KE")
    .trim()
    .toUpperCase();
  const region: "KE" | "AF" | "WORLD" =
    rawRegion === "AF" ? "AF" : rawRegion === "WORLD" ? "WORLD" : input.region ?? "KE";

  const seo_title = cleanLine(rawData.seo_title || title).slice(0, 70);
  const seo_description = cleanLine(rawData.seo_description || excerpt).slice(0, 160);

  const standardsReport = reviewEditorialStandards({
    title,
    excerpt,
    body,
    category,
    seoTitle: seo_title,
    seoDescription: seo_description,
    contentType: formatSlug,
  });

  const word_count = body.trim().split(/\s+/).filter(Boolean).length;
  const link_count = (body.match(/\]\(https?:\/\//g) ?? []).length;

  return {
    title,
    excerpt,
    highlights,
    body,
    category,
    region,
    format_slug: formatSlug,
    seo_title,
    seo_description,
    model_used: res.model || targetModel,
    word_count,
    link_count,
    sources: pack.map((s) => ({ url: s.url, source: s.source, title: s.title })),
    standards: {
      ok: standardsReport.ok,
      blocking: standardsReport.blocking.filter((b) => !/image|cover|photo|thumbnail/i.test(b)),
      advisory: standardsReport.advisory,
    },
  };
}
