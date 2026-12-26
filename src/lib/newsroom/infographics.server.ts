// Autonomous Newsroom — "Analyse for visual opportunities" stage.
// Reads a finished, fact-checked article and decides whether a data visual
// would genuinely help the reader. Nothing decorative is ever produced: every
// figure must already exist in the article or its verified sources.

import { aiJson } from "./ai.server";
import { recommendVisuals } from "./editorial-brain";
import {
  INFOGRAPHIC_KINDS,
  deriveStatSummary,
  harvestMarkdownTables,
  type Infographic,
  infographicMarker,
  sanitizeInfographic,
} from "./infographics";

export type VisualEvidence = { title: string; url: string; domain: string; excerpt: string };

export type VisualAnalysis = {
  /** Body markdown with infographic markers inserted at the chosen points. */
  bodyMd: string;
  infographics: Infographic[];
  /** Editorial reasoning, logged to the lead trail. */
  rationale: string;
};

/** Cheap pre-filter: no numbers, no infographic — and no AI call. */
export function looksDataRich(text: string): boolean {
  const numbers = text.match(/\d[\d,.]*/g) ?? [];
  const signals =
    /(per cent|percent|%|billion|million|trillion|KSh|Ksh|USD|\$|ranked|ranking|compared|rose|fell|grew|declined|survey|index|since 20\d\d|between 20\d\d)/i.test(
      text,
    );
  return numbers.length >= 4 && signals;
}

/** Insert a marker after the paragraph that best matches the anchor text (always after paragraph 2). */
function insertMarker(body: string, marker: string, anchorQuote: string | null): string {
  const paras = body.split(/\n{2,}/);
  const proseIndices = paras
    .map((p, i) => ({ p: p.trim(), i }))
    .filter(({ p }) => p && !/^(?:#{1,6}\s|!\[|>|\||\[\[|```|~~~)/.test(p))
    .map(({ i }) => i);
  const minIdx =
    proseIndices.length >= 2
      ? proseIndices[1]!
      : proseIndices.length === 1
        ? proseIndices[0]!
        : 0;
  const needle = (anchorQuote ?? "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);
  let idx = -1;
  if (needle.length > 12) {
    idx = paras.findIndex((p) => p.toLowerCase().replace(/\s+/g, " ").includes(needle));
  }
  if (idx < minIdx) {
    idx = Math.min(paras.length - 1, Math.max(minIdx, Math.round(paras.length * 0.4)));
  }
  idx = Math.max(minIdx, Math.min(idx, paras.length - 1));
  paras.splice(idx + 1, 0, marker);
  return paras.join("\n\n");
}

export async function analyseVisualOpportunities(args: {
  headline: string;
  standfirst: string;
  bodyMd: string;
  evidence: VisualEvidence[];
  maxGraphics?: number;
}): Promise<VisualAnalysis> {
  const max = Math.max(1, Math.min(3, args.maxGraphics ?? 2));
  const fallbackSources = args.evidence
    .filter((e) => e.url)
    .slice(0, 2)
    .map((e) => ({ label: e.domain || e.title || e.url, url: e.url }));

  // Raw markdown tables are never left on the page: every data grid becomes a
  // designed figure before anything else happens.
  const harvested = harvestMarkdownTables(args.bodyMd, { sources: fallbackSources });

  const none: VisualAnalysis = {
    bodyMd: harvested.body,
    infographics: harvested.graphics,
    rationale: harvested.graphics.length
      ? `${harvested.graphics.length} data table(s) rebuilt as designed figures`
      : "No data-rich passage worth visualising",
  };

  if (!looksDataRich(args.bodyMd)) return none;

  const corpus = [
    args.headline,
    args.standfirst,
    args.bodyMd,
    ...args.evidence.map((e) => `${e.title}\n${e.excerpt}`),
  ].join("\n\n");

  const suggested = recommendVisuals(corpus);

  let proposal: {
    worth_visualising: boolean;
    rationale: string;
    graphics: Array<Infographic & { anchor_quote?: string | null }>;
  };

  try {
    proposal = await aiJson({
      name: "emit_visual_plan",
      // Mechanical, templated judgement: always runs on the cheapest model.
      routine: true,
      tier: "lite",
      maxTokens: 1200,
      system: `You are the Mwenendo visuals editor. You decide whether a news article contains information that is genuinely easier to understand as a graphic, and if so you specify that graphic precisely.

Mwenendo is a business publication: visual explanation is core editorial work, not decoration. An inflation story should show how prices moved; a debt story who is owed what; a company story how the business makes money; a rate story how a change flows from the Central Bank to banks, businesses and borrowers.${suggested.length ? `\n\nHeuristics suggest these formats may fit this story: ${suggested.join(", ")}. Use them only if the material genuinely supports them.` : ""}

Say YES only when the article carries statistics, a dataset, a comparison, a timeline, a trend, percentages, a ranking, financial figures, or geographic distribution that a reader would grasp faster visually. Say NO for narrative or quote-driven stories. Never propose decoration.

Available formats: ${INFOGRAPHIC_KINDS.join(", ")}
- bar / ranking: compare named items (ranking is ordered best→worst)
- column / line: change over time (line for a trend across 4+ periods)
- donut: parts of a whole; the parts must add up to the whole
- comparison: two-to-four sides of the same measure
- timeline: dated sequence of events (value = the year or ordinal)
- process: ordered steps in how something works (value = step number)
- stat_summary: 1–2 headline numbers that anchor the story
- map: figures by country/county/region (label = the place)

Hard rules — these are non-negotiable:
- Every value and every display string MUST already appear in the supplied article or source material. Never compute, estimate, round differently, extrapolate or invent a figure.
- Never introduce a claim, category or label that is not in the material.
- Proportions must be faithful: do not rescale, truncate an axis, or drop an item to exaggerate a gap.
- sources: use only URLs that appear in the supplied source list, and name the outlet.
- Give each item its exact source object when multiple sources support different figures. Never attach one outlet to a figure it did not report.
- anchor_quote: copy an exact short phrase (6–15 words) from the article body, at the point where the graphic should appear — right where that data is discussed, not the top or bottom of the piece.
- Titles are plain and factual. Units belong in the display string ("34%", "KSh 1.2bn", "2019").
- Write the title specifically for the graphic around the strongest verified fact, consequence or insight. It must not copy or closely repeat the HEADLINE or STANDFIRST.
 - Treat the first item as the dominant figure. Select the number that communicates the story fastest.
 - Every item label must be a concise noun phrase of no more than eight words. Do not repeat the number in its label. Do not write paragraphs or add a full stop.
 - The title is a concise insight statement, not a generic news headline. It explains what the figures mean in at most nine words.
 - Use a chart only when it clarifies a valid relationship: bar/comparison for the same measure, donut only for parts of one whole, line only for four or more ordered periods. Otherwise use stat_summary.
 - Rewrite supporting copy for the visual instead of copying an article sentence. Keep its factual meaning unchanged and introduce no new claim.
- Use no more than two items in any article-preview graphic. Each item must make a different point.
- At most ${max} graphics. If only one is justified, return one. If none is justified, return worth_visualising = false with an empty list.`,
      user: `HEADLINE: ${args.headline}
STANDFIRST: ${args.standfirst}

ARTICLE BODY:
${args.bodyMd.slice(0, 9000)}

VERIFIED SOURCES:
${args.evidence.map((e, i) => `[${i + 1}] ${e.domain} — ${e.title}\n${e.url}\n${e.excerpt.slice(0, 1200)}`).join("\n\n")}`,
      schema: {
        type: "object",
        properties: {
          worth_visualising: { type: "boolean" },
          rationale: { type: "string" },
          graphics: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                kind: { type: "string", enum: [...INFOGRAPHIC_KINDS] },
                title: { type: "string" },
                subtitle: { type: "string" },
                anchor_quote: { type: "string" },
                footnote: { type: "string" },
                items: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      label: { type: "string" },
                      value: { type: "number" },
                      display: { type: "string" },
                      note: { type: "string" },
                      source: {
                        type: "object",
                        properties: { label: { type: "string" }, url: { type: "string" } },
                        required: ["label", "url"],
                        additionalProperties: false,
                      },
                    },
                    required: ["label", "value", "display"],
                    additionalProperties: false,
                  },
                },
                sources: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { label: { type: "string" }, url: { type: "string" } },
                    required: ["label", "url"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["id", "kind", "title", "anchor_quote", "items", "sources"],
              additionalProperties: false,
            },
          },
        },
        required: ["worth_visualising", "rationale", "graphics"],
        additionalProperties: false,
      },
    });
  } catch {
    return guarantee(none);
  }

  if (!proposal?.worth_visualising || !Array.isArray(proposal.graphics)) {
    return guarantee({ ...none, rationale: proposal?.rationale || none.rationale });
  }

  const allowedUrls = args.evidence.map((e) => e.url);
  const kept: Infographic[] = [...harvested.graphics];
  let body = harvested.body;
  const seen = new Set<string>(kept.map((g) => g.id));

  for (const g of proposal.graphics.slice(0, max)) {
    const clean = sanitizeInfographic(g as Infographic, {
      corpus,
      allowedUrls,
      headline: args.headline,
      standfirst: args.standfirst,
    });
    if (!clean) continue;
    let id = clean.id;
    while (seen.has(id)) id = `${id}-b`;
    seen.add(id);
    const graphic = { ...clean, id };
    body = insertMarker(body, infographicMarker(id), g.anchor_quote ?? null);
    kept.push(graphic);
  }

  return guarantee({
    bodyMd: body,
    infographics: kept,
    rationale:
      kept.length === 0
        ? `${proposal.rationale || "Proposed visuals"} — dropped: figures could not be traced to the verified sources`
        : proposal.rationale || `${kept.length} data visual(s) commissioned`,
  });

  /**
   * A data-rich business story never publishes bare: when the visuals editor
   * commissions nothing usable, build a clean summary of the story's own
   * headline figures.
   */
  function guarantee(result: VisualAnalysis): VisualAnalysis {
    if (result.infographics.length > 0) return result;
    const figure = deriveStatSummary({
      bodyMd: result.bodyMd,
      id: "key-figures",
      title: args.headline,
      sources: fallbackSources,
    });
    if (!figure) return result;
    return {
      bodyMd: insertMarker(result.bodyMd, infographicMarker(figure.id), null),
      infographics: [figure],
      rationale: `${result.rationale}; key figures panel built from the story's own numbers`,
    };
  }
}
