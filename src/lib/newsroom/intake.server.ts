// ── Manual News Intake (human-directed newsroom) ───────────────────────────
// Admins paste one or more credible source URLs. The system triages them into
// a lead and immediately runs the full pipeline — research, write, fact-check,
// score, publish, distribute — without waiting for the autonomous cycle.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { aiJson, clusterKeyFor, domainOf, scrapePage, urlIsLive } from "./ai.server";
import { NEWSROOM_TOPICS, type NewsroomConfig } from "./config";
import { fingerprint } from "./dedupe";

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
    urls.map(async (url) => {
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
      // Mechanical, templated judgement: always runs on the cheapest model.
      routine: true,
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
  error?: string;
};

/**
 * Create a lead from admin-submitted notes/transcript (primary input) plus
 * optional reference source URLs, and run it through the pipeline immediately.
 * `mode: "separate"` treats each URL as its own story.
 */
export async function submitManualIntake(input: {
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
  /**
   * Mwenendo Media Agent Brief handed to the manual desk. The agent already
   * gathered and verified the facts and links, so the desk writes straight
   * from them: no research desk, no corroboration sweep, no unverified flags.
   */
  agent_brief?: boolean;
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

    // An Agent Brief arrives already verified with its own sources, so it
    // carries none of the "check this first" flags a raw paste-in does.
    const riskFlags = agentBrief
      ? []
      : [
          ...(pack.length < 2 ? ["single_source"] : []),
          ...(notes ? ["unverified_notes"] : []),
          ...(notes && !pack.length ? ["notes_only"] : []),
        ];

    const { data: lead, error } = await firestoreAdmin
      .from("newsroom_leads")
      .insert({
        cluster_key: clusterKeyFor(`${t.title} ${angleNote}`),
        title: String(t.title).slice(0, 220),
        url: pack[0]?.url ?? null,
        domain: pack[0]?.source ?? input.meta?.source_name ?? null,
        source_tier: pack.some((s) => s.primary_source) ? 1 : 2,
        topic: t.topic,
        region: t.region,
        format_slug: formatSlug,
        content_type: breaking
          ? "breaking"
          : (CONTENT_TYPE_BY_FORMAT[formatSlug] ?? t.content_type ?? "standard"),
        summary: String(t.summary ?? "").slice(0, 1200),
        angle: String(angleNote || t.angle || "").slice(0, 500),
        status: "shortlisted",
        priority: breaking ? 10 : 9,
        confidence: 70,
        // A human editor vouched for this material, so the lead skips the
        // discovery review desk and goes straight into production.
        needs_review: false,
        review_hold_until: null,
        risk_flags: riskFlags as never,
        origin: "manual",
        title_fingerprint: fingerprint(`${t.title} ${angleNote}`),
        signals: [
          ...(siblings.length ? [{ kind: "angle_set", angle: angleNote, siblings }] : []),
          // Marks the lead as an Agent Brief so the desk writes from it
          // directly instead of restarting research or verification.
          ...(agentBrief ? [{ kind: "agent_brief", verified: true }] : []),
          ...(notes
            ? [
                {
                  kind: "manual_notes",
                  title: agentBrief
                    ? "Mwenendo Media Agent Brief (verified)"
                    : "Reporter notes / transcript (unverified)",
                  url: pack[0]?.url ?? null,
                  source: input.meta?.source_name ?? input.meta?.account ?? "reporter notes",
                  snippet: notes.slice(0, 8000),
                  verified: agentBrief,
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
            role: agentBrief ? "primary" : notes ? "reference" : "primary",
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
      stage: "discovery",
      level: "info",
      message: siblings.length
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
      } as never,
    } as never);

    let status = "queued";
    if (input.process !== false) {
      try {
        const res = await processLead(lead as never, cfg);
        status = (res as { outcome?: string })?.outcome ?? "processed";
      } catch (e) {
        // Never lose the lead: the next cycle picks it up from where it stopped.
        status = "processing_deferred";
        await firestoreAdmin
          .from("newsroom_leads")
          .update({ last_error: e instanceof Error ? e.message : String(e) } as never)
          .eq("id", (lead as { id: string }).id);
      }
    }

    return {
      lead_id: (lead as { id: string }).id,
      title: String(t.title),
      angle: angleNote || undefined,
      urls: pack.map((s) => s.url),
      original_coverage: original,
      status,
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

  const sources = urls.length ? await readSources(urls) : [];
  const usable = sources.filter((s) => s.excerpt.length > 0);
  const pack = usable.length ? usable : sources;

  const res = await aiJson<{ angles: AngleSuggestion[] }>({
    name: "emit_angle_suggestions",
    // Mechanical, templated judgement: always runs on the cheapest model.
    routine: true,
    tier: "standard",
    // Editor-triggered: must run even once the daily budget is spent.
    essential: true,
    system: `You are the Mwenendo commissioning editor. From the supplied material, propose 3 DISTINCT story angles.
Rules:
- The reporter notes/transcript are the primary material but are UNVERIFIED claims; treat them as leads to be checked, not facts.
- Each angle must be genuinely different: different lens, stake, or protagonist — never three rewrites of the same idea. Work across the Mwenendo angle set: straight news, the consumer angle, the money angle, the business angle, the young-audience angle, the opportunity angle, the risk angle, the explainer angle and the bigger economic picture.
- Choose for reader value, not for the most sensational framing.
- Prioritise unique, punchy angles most likely to perform: a real curiosity gap, human stake, money impact, or "what this actually means" clarity. No clickbait, no hype, no invented facts.
- headline: sentence case, factual, under 90 characters.
- angle: one sentence naming what Mwenendo adds that the sources do not.
- why: one short sentence on why it will perform with a Kenyan and global audience.
- audience_hook: the single most compelling detail from the material.
- performance_score: 0-100 honest estimate of likely performance.
Work only from the supplied material. Order the array best-first.`,
    user: `${input.note ? `Editor's note: ${input.note}\n\n` : ""}${
      notes
        ? `${metaLines(input.meta)}PRIMARY NOTES / TRANSCRIPT (unverified):\n${notes.slice(0, 8000)}\n\n`
        : ""
    }${
      pack.length
        ? `REFERENCE SOURCE LINKS:\n${pack
            .map((s, i) => `[${i + 1}] ${s.source}\n${s.url}\n${s.excerpt.slice(0, 3000)}`)
            .join("\n\n---\n\n")}`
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
  });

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
