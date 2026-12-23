import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { isFallbackDb } from "@/lib/firebase/env.server";
import { assertAdmin } from "./admin.server";
import {
  DATA_CARD_GENERIC_UNIT,
  DATA_CARD_LAYOUTS,
  DATA_CARD_NOT_REPORTED,
  DataCardEvidenceSchema,
  dataCardExplainerLead,
  dataCardLeadForPlatform,
  isReportedDataCardValue,
  roundFigureDecimals,
  tidyDataCardText,
  unverifiedFigures,
  validateDataCardSpec,
  type DataCardSpec,
} from "./data-card";
import { mergeConfig } from "./config";

const platforms = ["facebook", "twitter", "linkedin", "whatsapp"] as const;

export type DataCardRow = {
  id: string;
  intelligence_id: string;
  headline: string;
  primary_value: string;
  primary_value_raw: string;
  primary_unit: string | null;
  primary_qualifier: string | null;
  period_label: string;
  comparison_value: string | null;
  comparison_value_raw: string | null;
  comparison_label: string | null;
  explanation: string;
  category: string | null;
  geography: string | null;
  source_name: string;
  source_url: string;
  source_event_at: string;
  supporting_urls: string[];
  evidence_text: string;
  layout: string;
  photo_url: string | null;
  image_url: string | null;
  image_width: number | null;
  image_height: number | null;
  status: string;
  rejection_reason: string | null;
  generated_at: string | null;
  submitted_for_review_at: string | null;
  approved_at: string | null;
  published_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  social_lead?: string | null;
};

const inMemoryDataCards: DataCardRow[] = [];

export function specFromRow(row: Record<string, unknown>): DataCardSpec {
  return {
    kind: "data-card",
    layout: DATA_CARD_LAYOUTS.includes(row.layout as (typeof DATA_CARD_LAYOUTS)[number])
      ? (row.layout as DataCardSpec["layout"])
      : "figure-first",
    headline: String(row.headline ?? ""),
    primaryValue: String(row.primary_value ?? ""),
    unit: row.primary_unit ? String(row.primary_unit) : DATA_CARD_GENERIC_UNIT,
    period: String(row.period_label ?? ""),
    qualifier: row.primary_qualifier ? String(row.primary_qualifier) : null,
    comparisonValue: row.comparison_value ? String(row.comparison_value) : DATA_CARD_NOT_REPORTED,
    comparisonLabel: row.comparison_label ? String(row.comparison_label) : DATA_CARD_NOT_REPORTED,
    explanation: tidyDataCardText(String(row.explanation ?? ""), 160),
    geography: row.geography ? String(row.geography) : "Africa",
    sourceName: String(row.source_name ?? ""),
    sourceUrl: String(row.source_url ?? ""),
    eventAt: String(row.source_event_at ?? ""),
    backgroundImageUrl: row.photo_url ? String(row.photo_url) : null,
    narrative:
      row.narrative && typeof row.narrative === "object"
        ? (row.narrative as DataCardSpec["narrative"])
        : null,
  };
}

function inferredUnit(figure: string): string {
  if (/\b(?:KSh|Ksh|KES)\b/i.test(figure)) return "Kenyan shillings";
  if (/\b(?:USD|US\$)\b|\$/i.test(figure)) return "US dollars";
  if (/%|\bpercent\b/i.test(figure)) return "Per cent";
  if (/\b(?:million|billion|trillion|[MBT])\b/i.test(figure)) return "Reported amount";
  return DATA_CARD_GENERIC_UNIT;
}

async function storeCardPng(
  db: Awaited<ReturnType<typeof assertAdmin>>,
  card: Record<string, unknown>,
  owner: string,
  bytes: Uint8Array,
): Promise<string> {
  const path = `${owner}/data-cards/${String(card.id)}/v${String(card.version ?? 1)}-${Date.now()}.png`;
  const { error } = await db.storage
    .from("news-media")
    .upload(path, new Blob([new Uint8Array(bytes)], { type: "image/png" }), {
      contentType: "image/png",
      upsert: false,
    });
  if (error) throw new Error(`Data Card image could not be saved: ${error.message}`);
  const { data, error: signError } = await db.storage
    .from("news-media")
    .createSignedUrl(path, 60 * 60 * 24 * 365);
  if (signError || !data?.signedUrl) throw new Error("Data Card image link could not be created.");
  return data.signedUrl;
}

/** Everything the supplier filed for this card: the only numbers allowed in its copy. */
async function cardEvidence(
  db: Awaited<ReturnType<typeof assertAdmin>>,
  raw: Record<string, unknown>,
) {
  const { data: intel } = raw.intelligence_id
    ? await db
        .from("newsroom_intelligence")
        .select(
          "headline, summary, what_happened, why_it_matters, suggested_angle, companies, sector",
        )
        .eq("id", String(raw.intelligence_id))
        .maybeSingle()
    : { data: null };
  const i = (intel ?? {}) as Record<string, unknown>;
  const narrative = intel
    ? {
        summary: i.summary ? String(i.summary) : null,
        whatHappened: i.what_happened ? String(i.what_happened) : null,
        whyItMatters: i.why_it_matters ? String(i.why_it_matters) : null,
      }
    : null;
  const research = [
    i.summary ? `Summary: ${String(i.summary)}` : "",
    i.what_happened ? `What happened: ${String(i.what_happened)}` : "",
    i.why_it_matters ? `Why it matters: ${String(i.why_it_matters)}` : "",
    i.suggested_angle ? `Angle: ${String(i.suggested_angle)}` : "",
    Array.isArray(i.companies) && i.companies.length
      ? `Companies: ${(i.companies as unknown[]).join(", ")}`
      : "",
    i.sector ? `Sector: ${String(i.sector)}` : "",
    raw.evidence_text ? `Source notes: ${String(raw.evidence_text).slice(0, 1500)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const texts = [
    raw.evidence_text,
    raw.primary_value_raw,
    raw.primary_value,
    raw.comparison_value_raw,
    raw.period_label,
    raw.comparison_label,
    raw.primary_qualifier,
    i.headline,
    i.summary,
    i.what_happened,
    i.why_it_matters,
    raw.source_event_at,
  ].map((v) => (v == null ? "" : String(v)));
  const at = Date.parse(String(raw.source_event_at ?? ""));
  if (Number.isFinite(at))
    texts.push(
      new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
    );
  return { texts, narrative, research };
}

function assertVerified(label: string, copy: string, evidence: string[]) {
  const bad = unverifiedFigures(copy, evidence);
  if (bad.length)
    throw new Error(
      `${label} contains figures not found in the verified source material: ${bad.join(", ")}. Use only filed, verified numbers.`,
    );
}

export const draftDataCardLead = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), write: z.boolean().optional() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const card = inMemoryDataCards.find((c) => c.id === data.id);
      if (!card) throw new Error("Data Card not found.");
      const spec = specFromRow(card as unknown as Record<string, unknown>);
      return { lead: roundFigureDecimals(dataCardExplainerLead(spec, "facebook")) };
    }
    const { data: card } = await db
      .from("newsroom_data_cards")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!card) throw new Error("Data Card not found.");
    const raw = card as Record<string, unknown>;
    const spec = specFromRow(raw);
    const { texts, narrative, research } = await cardEvidence(db, raw);
    spec.narrative = narrative;
    const fallback = dataCardExplainerLead(spec, "facebook");
    // Automatic drafts stay deterministic and credit-free. Only an explicit
    // "Rewrite explainer" click spends a small, cheap AI call.
    if (!data.write) return { lead: roundFigureDecimals(fallback) };
    try {
      const { aiJson } = await import("./ai.server");
      const facts = [
        "RESEARCH (draw the explainer from this):",
        research || `Context: ${spec.explanation}`,
        "",
        "ALREADY SHOWN ON THE CARD (do not simply restate these):",
        `Figure: ${spec.primaryValue}${spec.unit && spec.unit !== DATA_CARD_GENERIC_UNIT ? ` (${spec.unit})` : ""}; period: ${spec.period}; place: ${spec.geography}`,
        isReportedDataCardValue(spec.comparisonValue)
          ? `Comparison: ${spec.comparisonValue} for ${spec.comparisonLabel}`
          : "Comparison: none",
        `Card headline: ${spec.headline}`,
      ].join("\n");
      const out = await aiJson<{ paragraphs: string[] }>({
        name: "data_card_explainer",
        routine: true,
        essential: true,
        maxTokens: 500,
        temperature: 0.7,
        system: [
          "You write the caption under a Mwenendo Data Focus card for ordinary Kenyan and African readers, like a friendly business reporter explaining it to a neighbour.",
          "Use the RESEARCH notes, not the card fields, as your material. Write exactly three short paragraphs (1-2 sentences each):",
          "1) What the data is about: what this number actually is in the real world and what is going on.",
          "2) Where it comes from: the backstory, who is involved and how it came about.",
          "3) What it means for the ordinary person: jobs, prices, fuel, food, rent, savings, small businesses, or what to watch next.",
          "Plain words only. Banned: game-changer, significant move, crucial, milestone, landscape, leverage, robust, pivotal, unlock, ecosystem, delve, here is, in simple terms, the number to know, it is worth noting.",
          "Do not repeat the headline or say the same thing twice. Do not name or cite any news agency or source. Never invent numbers; use only figures in the notes. British English; no em dashes; no hashtags, emojis or hype; every amount in both currencies with KSh first, e.g. KSh 250M ($1.9M).",
        ].join(" "),
        user: facts,
        schema: {
          type: "object",
          properties: {
            paragraphs: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 3 },
          },
          required: ["paragraphs"],
          additionalProperties: false,
        },
      });
      const lead = (out.paragraphs ?? [])
        .map((p) => p.replace(/[—–]/g, ",").replace(/#\w+/g, "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join("\n\n");
      if (!lead || out.paragraphs.length < 3) return { lead: roundFigureDecimals(fallback) };
      if (
        unverifiedFigures(lead, [
          ...texts,
          spec.primaryValue,
          spec.comparisonValue ?? "",
          spec.period,
          spec.comparisonLabel ?? "",
          spec.headline,
          spec.explanation,
        ]).length
      )
        return { lead: roundFigureDecimals(fallback) };
      return { lead: roundFigureDecimals(lead) };
    } catch {
      return { lead: roundFigureDecimals(fallback) };
    }
  });

export const createDataCardFromIntelligence = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const existing = inMemoryDataCards.find(
        (c) =>
          c.intelligence_id === data.id &&
          (c.status !== "rejected" || c.rejection_reason === DATA_CARD_REMOVED),
      );
      if (existing) return { ok: true, id: existing.id, existing: true };
      throw new Error("That intelligence item is no longer available.");
    }
    const { data: item } = await db
      .from("newsroom_intelligence")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!item) throw new Error("That intelligence item is no longer available.");
    const source = item as Record<string, unknown>;
    const evidence = DataCardEvidenceSchema.safeParse(source.data_card_evidence);
    if (!source.source_name || !source.source_url)
      throw new Error("A source name and exact source URL are required.");
    // Event time is often not filed separately by the agent. Fall back to when the
    // item was filed so the card still carries an honest, verifiable timestamp.
    const eventAt = String(
      source.event_at ?? source.triaged_at ?? source.created_at ?? new Date().toISOString(),
    );
    if (
      evidence.success &&
      !/^verified|corroborated$/i.test(String(source.verification_status ?? ""))
    ) {
      throw new Error("Verify the intelligence before creating a Data Card.");
    }
    const existing = await db
      .from("newsroom_data_cards")
      .select("id")
      .eq("intelligence_id", data.id)
      .or(`status.neq.rejected,rejection_reason.eq.${DATA_CARD_REMOVED}`)
      .limit(1)
      .maybeSingle();
    if (existing.data) return { ok: true, id: existing.data.id, existing: true };

    // A Data Focus card is built around one figure. When the filed figure field
    // carries no number, recover the first figure stated in the rest of the
    // verified evidence before refusing.
    // Scale letters only count when they stand alone ("250 b" from "250 basis
    // points" is not a billion). Percentages are preferred: they are usually the headline figure.
    const FIG = String.raw`(?:KSh|Ksh|KES|USD|US\$|\$|£|€)?\s?\d[\d,]*(?:\.\d+)?(?:\s?%|\s?(?:per\s?cent|percent|million|billion|trillion|bn)\b|\s?[MBT](?![A-Za-z]))?`;
    const findFigure = (text: string): string | null => {
      const all = text.match(new RegExp(FIG, "g")) ?? [];
      return (
        (
          all.find((f) => /%|per\s?cent/i.test(f)) ??
          all.find((f) => /[A-Za-z$£€]/.test(f)) ??
          all[0]
        )?.trim() ?? null
      );
    };
    // Previous-period figure stated in the filing: "down from 13.25%", "from X to Y", "compared with X in 2025".
    const findComparison = (text: string): { value: string; label: string } | null => {
      const fromTo = text.match(
        new RegExp(`from (${FIG}) (?:in |at |for )?([^,.;]{0,40}?)\\s*to (${FIG})`, "i"),
      );
      if (fromTo) return { value: fromTo[1].trim(), label: fromTo[2]?.trim() || "Previous period" };
      const vs = text.match(
        new RegExp(
          `(?:up|down|rising|falling|compared) (?:from|with) (${FIG})(?: (?:in|a year earlier|last year|previously)([^,.;]{0,40}))?`,
          "i",
        ),
      );
      if (vs)
        return {
          value: vs[1].trim(),
          label: (vs[2]?.trim() || "Previous period").replace(/^in\s+/i, ""),
        };
      return null;
    };

    const filedText = [source.summary, source.what_happened, source.headline]
      .map((v) => (typeof v === "string" ? v.trim() : ""))
      .filter(Boolean)
      .join(" ");
    const headlineFigure = findFigure(String(source.headline ?? ""));
    const comp = findComparison(filedText);
    // Items filed without a structured evidence block still carry figures in the
    // filed text. Nothing is invented: the figure, wording and source all come
    // from what the supplier filed, and the card starts as a draft for review.
    const e: {
      figure: string;
      unit: string | null;
      period: string;
      comparison_figure: string | null;
      comparison_period: string | null;
      qualifier: string | null;
      geography: string;
      context: string;
    } = evidence.success
      ? evidence.data
      : {
          figure: headlineFigure ?? findFigure(filedText) ?? "",
          unit: DATA_CARD_GENERIC_UNIT,
          period: new Date(eventAt).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "long",
            year: "numeric",
          }),
          comparison_figure: comp?.value ?? DATA_CARD_NOT_REPORTED,
          comparison_period: comp?.label ?? DATA_CARD_NOT_REPORTED,
          qualifier: null,
          geography:
            typeof source.geography === "string" && source.geography.trim()
              ? source.geography.trim()
              : "Kenya",
          context: tidyDataCardText(filedText, 220),
        };

    const primaryValue = tidyDataCardText(
      /\d/.test(e.figure)
        ? e.figure
        : (findFigure(e.comparison_figure ?? "") ??
            findFigure(e.context) ??
            findFigure(String(source.headline ?? "")) ??
            ""),
      80,
    );
    if (!/\d/.test(primaryValue))
      throw new Error("This item has no dominant figure, so it cannot become a Data Focus card.");

    const insert = {
      intelligence_id: data.id,
      headline: tidyDataCardText(String(source.headline ?? ""), 100),
      primary_value: primaryValue,
      primary_value_raw: primaryValue,
      primary_unit: e.unit?.trim() || inferredUnit(primaryValue),
      primary_qualifier: e.qualifier,
      period_label: e.period,
      comparison_value: e.comparison_figure?.trim() || DATA_CARD_NOT_REPORTED,
      comparison_value_raw: e.comparison_figure?.trim() || null,
      comparison_label: e.comparison_period?.trim() || DATA_CARD_NOT_REPORTED,
      explanation: tidyDataCardText(e.context, 160),
      category: source.category ? String(source.category) : null,
      geography: e.geography,
      source_name: String(source.source_name),
      source_url: String(source.source_url),
      source_event_at: eventAt,
      supporting_urls: Array.isArray(source.supporting_urls) ? source.supporting_urls : [],
      evidence_text: [
        e.figure,
        e.unit,
        e.period,
        e.comparison_figure,
        e.comparison_period,
        e.qualifier,
        e.geography,
        e.context,
      ]
        .filter(Boolean)
        .join(" | "),
      created_by: context.userId,
      updated_by: context.userId,
    };
    for (const k of ["headline", "primary_value", "comparison_value", "explanation"] as const)
      insert[k] = roundFigureDecimals(insert[k]);
    const { data: card, error } = await db
      .from("newsroom_data_cards")
      .insert(insert as never)
      .select("*")
      .single();
    if (error || !card) throw new Error(error?.message ?? "Data Card could not be created.");
    // The artwork is drawn in the newsroom browser moments later.
    return { ok: true, id: card.id, existing: false };
  });

export const listDataCards = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return {
        cards: JSON.parse(
          JSON.stringify(
            inMemoryDataCards.filter((c) => c.rejection_reason !== DATA_CARD_REMOVED),
          ),
        ) as DataCardRow[],
      };
    }
    const { data, error } = await db
      .from("newsroom_data_cards")
      .select("*")
      .or(`rejection_reason.is.null,rejection_reason.neq.${DATA_CARD_REMOVED}`)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    const cards = (data ?? []) as Array<Record<string, unknown>>;
    // Reconcile: a cleared card whose social posts are all finished (at least one
    // live, none still pending/sending) is published, even if the confirmation
    // that should have stamped it was missed.
    const clearedIds = cards
      .filter((c) => ["pending_review", "approved", "scheduled"].includes(String(c.status)))
      .map((c) => String(c.id));
    if (clearedIds.length) {
      const { data: rows } = await db
        .from("newsroom_social_queue")
        .select("data_card_id, status, published_at")
        .in("data_card_id", clearedIds);
      const byCard = new Map<string, Array<{ status: string; published_at: string | null }>>();
      for (const r of (rows ?? []) as Array<{
        data_card_id: string;
        status: string;
        published_at: string | null;
      }>) {
        const list = byCard.get(r.data_card_id) ?? [];
        list.push(r);
        byCard.set(r.data_card_id, list);
      }
      for (const card of cards) {
        const list = byCard.get(String(card.id));
        if (!list?.length) continue;
        const live = list.filter((r) => r.status === "published");
        const open = list.some((r) =>
          ["pending", "sending", "sent", "scheduled"].includes(r.status),
        );
        if (live.length && !open) {
          const at =
            live
              .map((r) => r.published_at)
              .filter(Boolean)
              .sort()[0] ?? new Date().toISOString();
          await db
            .from("newsroom_data_cards")
            .update({ status: "published", published_at: at } as never)
            .eq("id", String(card.id));
          card.status = "published";
          card.published_at = at;
        }
      }
    }
    return { cards: JSON.parse(JSON.stringify(cards)) as DataCardRow[] };
  });

const isoDateTime = z
  .string()
  .min(1)
  .transform((value, ctx) => {
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) {
      ctx.addIssue({ code: "custom", message: "Add a valid source event time." });
      return z.NEVER;
    }
    return new Date(parsed).toISOString();
  });

const editSchema = z.object({
  id: z.string().uuid(),
  headline: z.string().min(8).max(100),
  primary_value: z.string().min(1).max(80),
  primary_unit: z.string().trim().min(2).max(60),
  period_label: z.string().min(2).max(120),
  comparison_value: z.string().trim().min(2).max(80),
  comparison_label: z.string().trim().min(2).max(120),
  explanation: z.string().min(8).max(160),
  geography: z.string().min(2).max(100),
  source_name: z.string().min(2).max(160),
  source_url: z.string().url(),
  source_event_at: isoDateTime,
  layout: z.enum(DATA_CARD_LAYOUTS),
  social_lead: z.string().max(2000).nullable().optional(),
});

export const saveDataCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => editSchema.parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const current = inMemoryDataCards.find((c) => c.id === data.id);
      if (!current) throw new Error("Data Card not found.");
      if (current.status === "published")
        throw new Error("Published Data Cards are locked. Reschedule the social post instead.");
      const raw = current as unknown as Record<string, unknown>;
      const spec: DataCardSpec = {
        kind: "data-card",
        layout: data.layout,
        headline: tidyDataCardText(data.headline, 100),
        primaryValue:
          tidyDataCardText(data.primary_value, 80) ||
          String(raw.primary_value_raw ?? raw.primary_value ?? "").trim(),
        unit: data.primary_unit,
        period: data.period_label,
        qualifier: raw.primary_qualifier ? String(raw.primary_qualifier) : null,
        comparisonValue: data.comparison_value,
        comparisonLabel: data.comparison_label,
        explanation: tidyDataCardText(data.explanation, 160),
        geography: data.geography,
        sourceName: data.source_name,
        sourceUrl: data.source_url,
        eventAt: data.source_event_at,
        backgroundImageUrl: raw.photo_url ? String(raw.photo_url) : null,
      };
      const issues = validateDataCardSpec(spec);
      if (issues.length) throw new Error(issues.join(" "));
      current.headline = roundFigureDecimals(spec.headline);
      current.primary_value = roundFigureDecimals(spec.primaryValue);
      current.primary_unit = spec.unit;
      current.period_label = spec.period;
      current.comparison_value = roundFigureDecimals(spec.comparisonValue);
      current.comparison_label = spec.comparisonLabel;
      current.explanation = roundFigureDecimals(spec.explanation);
      current.geography = spec.geography;
      current.source_name = spec.sourceName;
      current.source_url = spec.sourceUrl;
      current.source_event_at = spec.eventAt;
      current.layout = spec.layout;
      current.social_lead = data.social_lead?.trim()
        ? roundFigureDecimals(data.social_lead.replace(/[—–]/g, ",").replace(/[ \t]+/g, " ").trim())
        : null;
      current.status = "revision";
      current.version = (current.version ?? 1) + 1;
      current.image_url = null;
      current.generated_at = null;
      current.updated_at = new Date().toISOString();
      return { ok: true, imageUrl: null as string | null };
    }
    const { data: current } = await db
      .from("newsroom_data_cards")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!current) throw new Error("Data Card not found.");
    if (current.status === "published")
      throw new Error("Published Data Cards are locked. Reschedule the social post instead.");
    const raw = current as Record<string, unknown>;
    // The filed value is immutable evidence. Always regenerate from it rather than
    // rejecting the whole edit when a browser or editor reformats the display text.
    const filedPrimaryValue = String(raw.primary_value_raw ?? raw.primary_value ?? "").trim();
    const spec: DataCardSpec = {
      kind: "data-card",
      layout: data.layout,
      headline: tidyDataCardText(data.headline, 100),
      primaryValue: tidyDataCardText(data.primary_value, 80) || filedPrimaryValue,
      unit: data.primary_unit,
      period: data.period_label,
      qualifier: raw.primary_qualifier ? String(raw.primary_qualifier) : null,
      comparisonValue: data.comparison_value,
      comparisonLabel: data.comparison_label,
      explanation: tidyDataCardText(data.explanation, 160),
      geography: data.geography,
      sourceName: data.source_name,
      sourceUrl: data.source_url,
      eventAt: data.source_event_at,
      backgroundImageUrl: raw.photo_url ? String(raw.photo_url) : null,
    };
    const issues = validateDataCardSpec(spec);
    if (issues.length) throw new Error(issues.join(" "));
    const { texts } = await cardEvidence(db, raw);
    if (spec.primaryValue !== filedPrimaryValue) {
      assertVerified("The dominant figure", spec.primaryValue, texts);
      if (/^\s*(19|20)\d{2}\s*$/.test(spec.primaryValue))
        throw new Error(
          "The dominant figure looks like a year. Use the amount or measure instead.",
        );
    }
    assertVerified("The headline", spec.headline, texts);
    assertVerified("The explanation", spec.explanation, texts);
    if (isReportedDataCardValue(spec.comparisonValue))
      assertVerified("The comparison figure", spec.comparisonValue ?? "", texts);
    const socialLead = data.social_lead?.trim()
      ? data.social_lead
          .replace(/[—–]/g, ",")
          .replace(/[ \t]+/g, " ")
          .trim()
      : null;
    if (socialLead) assertVerified("The social lead", socialLead, texts);
    for (const k of ["headline", "primaryValue", "comparisonValue", "explanation"] as const)
      spec[k] = roundFigureDecimals(spec[k]);
    const patch = {
      social_lead: socialLead ? roundFigureDecimals(socialLead) : null,
      headline: spec.headline,
      primary_value: spec.primaryValue,
      primary_unit: spec.unit,
      period_label: spec.period,
      comparison_value: spec.comparisonValue,
      comparison_label: spec.comparisonLabel,
      explanation: spec.explanation,
      geography: spec.geography,
      source_name: spec.sourceName,
      source_url: spec.sourceUrl,
      source_event_at: spec.eventAt,
      layout: spec.layout,
      status: "revision",
      updated_by: context.userId,
      version: Number(raw.version ?? 1) + 1,
    };
    // Clearing the image marks the card for a fresh draw in the newsroom browser.
    const { error } = await db
      .from("newsroom_data_cards")
      .update({ ...patch, image_url: null, generated_at: null } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    const { data: queued } = await db
      .from("newsroom_social_queue")
      .select("id, platform")
      .eq("data_card_id", data.id)
      .not("status", "in", "(published,sent)");
    // Hold queued posts until the corrected card image is redrawn and attached
    // (saveDataCardImage releases the hold), so the old picture can never ship.
    const holdUntil = new Date(Date.now() + 30 * 60_000).toISOString();
    for (const q of (queued ?? []) as Array<{ id: string; platform: string }>) {
      await db
        .from("newsroom_social_queue")
        .update({
          headline: spec.headline,
          approval_state: "approved",
          status: "pending",
          editing_until: holdUntil,
          ...(socialLead ? { text: dataCardLeadForPlatform(socialLead, q.platform) } : {}),
        } as never)
        .eq("id", q.id);
    }
    return { ok: true, imageUrl: null as string | null };
  });

export const queueDataCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), platforms: z.array(z.enum(platforms)).min(1) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const card = inMemoryDataCards.find((c) => c.id === data.id);
      if (!card) throw new Error("Data Card not found.");
      card.status = "pending_review";
      card.submitted_for_review_at = new Date().toISOString();
      card.updated_at = card.submitted_for_review_at;
      return { ok: true, queued: data.platforms.length };
    }
    const { queueDataCardRows } = await import("./data-card-queue.server");
    return queueDataCardRows(db, data);
  });

/** Marker for cards an editor removed from the queue: kept on file, never shown or rebuilt. */
const DATA_CARD_REMOVED = "Removed from queue";

export const removeDataCards = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const ids = new Set(data.ids);
      const now = new Date().toISOString();
      for (const card of inMemoryDataCards) {
        if (!ids.has(card.id)) continue;
        if (card.status !== "published") card.status = "rejected";
        card.rejection_reason = DATA_CARD_REMOVED;
        card.updated_at = now;
      }
      return { ok: true, removed: data.ids.length };
    }
    // Published cards stay published on file; they are only hidden from the panel.
    const { error } = await db
      .from("newsroom_data_cards")
      .update({
        status: "rejected",
        rejection_reason: DATA_CARD_REMOVED,
        updated_by: context.userId,
      } as never)
      .in("id", data.ids)
      .neq("status", "published");
    if (error) throw new Error(error.message);
    await db
      .from("newsroom_data_cards")
      .update({ rejection_reason: DATA_CARD_REMOVED, updated_by: context.userId } as never)
      .in("id", data.ids)
      .eq("status", "published");
    await db
      .from("newsroom_social_queue")
      .update({ status: "cancelled" } as never)
      .in("data_card_id", data.ids)
      .in("status", ["pending", "scheduled"]);
    return { ok: true, removed: data.ids.length };
  });

export const rejectDataCard = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), reason: z.string().min(3).max(300) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const card = inMemoryDataCards.find((c) => c.id === data.id);
      if (card) {
        card.status = "rejected";
        card.rejection_reason = data.reason;
        card.updated_at = new Date().toISOString();
      }
      return { ok: true };
    }
    const { error } = await db
      .from("newsroom_data_cards")
      .update({
        status: "rejected",
        rejection_reason: data.reason,
        updated_by: context.userId,
      } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
// ---------------------------------------------------------------------------
// Artwork drawing. The published runtime cannot rasterise on the server, so the
// newsroom browser fetches the composed SVG, turns it into a PNG and posts it
// back here. No AI is involved: the layout is the same deterministic template.
// ---------------------------------------------------------------------------

/** Data Cards still waiting for their artwork. */
export const listPendingDataCardImages = createServerFn({ method: "GET" })
  .middleware([requireFirebaseAuth])
  .handler(async ({ context }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      return {
        ids: inMemoryDataCards
          .filter(
            (row) =>
              !row.image_url &&
              row.status !== "rejected" &&
              /\d/.test(`${row.primary_value ?? ""}${row.primary_value_raw ?? ""}`),
          )
          .slice(0, 10)
          .map((row) => row.id),
      };
    }
    const { data, error } = await db
      .from("newsroom_data_cards")
      .select("id, primary_value, primary_value_raw")
      .is("image_url", null)
      .neq("status", "rejected")
      .order("created_at", { ascending: true })
      .limit(10);
    if (error) throw new Error(error.message);
    // Skip cards that carry no numeric figure: they can never be drawn.
    return {
      ids: (data ?? [])
        .filter((row) =>
          /\d/.test(
            `${(row as { primary_value?: string }).primary_value ?? ""}${(row as { primary_value_raw?: string }).primary_value_raw ?? ""}`,
          ),
        )
        .map((row) => String((row as { id: string }).id)),
    };
  });

/** The finished card artwork as an SVG document, ready to rasterise. */
export const getDataCardSvg = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const card = inMemoryDataCards.find((c) => c.id === data.id);
      if (!card) throw new Error("Data Card not found.");
      const { buildDataCardSvg } = await import("./data-card.server");
      const svg = await buildDataCardSvg(specFromRow(card as unknown as Record<string, unknown>));
      return { svg, width: 1200, height: 1416 };
    }
    const { data: card } = await db
      .from("newsroom_data_cards")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!card) throw new Error("Data Card not found.");
    const { buildDataCardSvg } = await import("./data-card.server");
    const svg = await buildDataCardSvg(specFromRow(card as Record<string, unknown>));
    return { svg, width: 1200, height: 1416 };
  });

/** Stores the PNG drawn in the newsroom and attaches it to any queued posts. */
export const saveDataCardImage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), png_base64: z.string().min(100) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const db = await assertAdmin(context.userId, context.claims, context.db);
    if (isFallbackDb(db)) {
      const card = inMemoryDataCards.find((c) => c.id === data.id);
      if (!card) throw new Error("Data Card not found.");
      const clean = data.png_base64.replace(/^data:[^;]+;base64,/, "");
      const imageUrl = `data:image/png;base64,${clean}`;
      card.image_url = imageUrl;
      card.image_width = 1200;
      card.image_height = 1416;
      card.generated_at = new Date().toISOString();
      card.updated_at = card.generated_at;
      return { ok: true, imageUrl };
    }
    const { data: card } = await db
      .from("newsroom_data_cards")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!card) throw new Error("Data Card not found.");
    const clean = data.png_base64.replace(/^data:[^;]+;base64,/, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const imageUrl = await storeCardPng(db, card as Record<string, unknown>, context.userId, bytes);
    await db
      .from("newsroom_data_cards")
      .update({
        image_url: imageUrl,
        image_width: 1200,
        image_height: 1416,
        generated_at: new Date().toISOString(),
      } as never)
      .eq("id", data.id);
    await db
      .from("newsroom_social_queue")
      .update({ image_url: imageUrl, editing_until: null } as never)
      .eq("data_card_id", data.id)
      .not("status", "in", "(published,sent)");
    return { ok: true, imageUrl };
  });
