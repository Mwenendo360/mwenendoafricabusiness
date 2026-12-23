// ─────────────────────────────────────────────────────────────────────────────
// FINAL FACT-CONSISTENCY CHECK
//
// The last gate before publication. It reads the finished article as a whole
// and looks for the failures a per-claim fact-check misses: internal
// contradictions, outdated titles, wrong names, duplicated claims, unsupported
// assertions, broken chronology, and missing background.
//
// Deterministic checks run first and cost nothing. The AI pass only adds what
// code cannot see.
// ─────────────────────────────────────────────────────────────────────────────

import { aiJsonOptional } from "./ai.server";
import { auditTitles } from "./officials";

export type ConsistencyIssue = {
  kind:
    | "contradiction"
    | "outdated_title"
    | "wrong_name"
    | "duplicate_claim"
    | "unsupported"
    | "chronology"
    | "missing_context"
    | "figure_error"
    | "speculation_as_fact"
    | "jargon"
    | "no_reader_impact";
  detail: string;
  /** Blocking issues stop publication; advisory ones are logged only. */
  severity: "blocking" | "advisory";
};

export type ConsistencyReport = {
  issues: ConsistencyIssue[];
  blocking: ConsistencyIssue[];
  /** Which editorial questions the article answers. */
  answers: {
    what_happened: boolean;
    who_is_involved: boolean;
    verified_context: boolean;
    what_led_to_this: boolean;
    why_it_matters: boolean;
    what_next: boolean;
  };
  checked_at: string;
};

const BLOCKING_KINDS = new Set([
  "contradiction",
  "outdated_title",
  "wrong_name",
  "chronology",
  // In business journalism a wrong figure or a forecast dressed as fact is as
  // serious as a wrong name.
  "figure_error",
  "speculation_as_fact",
]);

function sentences(text: string): string[] {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 40);
}

function normalise(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Near-identical sentences repeated in different sections. */
function duplicateClaims(body: string): ConsistencyIssue[] {
  const seen = new Map<string, string>();
  const out: ConsistencyIssue[] = [];
  for (const s of sentences(body)) {
    const key = normalise(s).split(" ").slice(0, 14).join(" ");
    if (!key) continue;
    if (seen.has(key)) {
      out.push({
        kind: "duplicate_claim",
        detail: `The same claim appears twice: "${s.slice(0, 140)}"`,
        severity: "advisory",
      });
    } else seen.set(key, s);
  }
  return out.slice(0, 5);
}

/** Dates in the copy that sit in the future or in an impossible year. */
function chronologyIssues(body: string): ConsistencyIssue[] {
  const out: ConsistencyIssue[] = [];
  const now = new Date();
  const year = now.getUTCFullYear();
  for (const m of body.matchAll(/\b(19|20)\d{2}\b/g)) {
    const y = Number(m[0]);
    if (y > year + 1) {
      out.push({
        kind: "chronology",
        detail: `Reference to the year ${y}, which is in the future relative to publication.`,
        severity: "blocking",
      });
      break;
    }
  }
  return out;
}

export async function finalConsistencyCheck(input: {
  headline: string;
  standfirst?: string;
  body: string;
  evidence: Array<{ url: string; domain: string; excerpt: string }>;
  entityBrief?: string | null;
}): Promise<ConsistencyReport> {
  const deterministic: ConsistencyIssue[] = [
    ...auditTitles(input.body).map<ConsistencyIssue>((t) => ({
      kind: "outdated_title",
      detail: `${t.person} is described as "${t.wrong}" but currently is ${t.correct}. Use the current title, or label the former role explicitly.`,
      severity: "blocking",
    })),
    ...duplicateClaims(input.body),
    ...chronologyIssues(input.body),
  ];

  const ai = await aiJsonOptional<{
    issues: Array<{ kind: string; detail: string; severity: string }>;
    what_happened: boolean;
    who_is_involved: boolean;
    verified_context: boolean;
    what_led_to_this: boolean;
    why_it_matters: boolean;
    what_next: boolean;
  }>({
    name: "emit_consistency_check",
    complex: true,
    essential: true,
    dedupeKey: `consistency:${input.headline.slice(0, 120)}:${input.body.length}:${input.evidence.length}`,
    cacheTtlMinutes: 180,
    system: `You are the final desk editor of a business publication, where factual accuracy on numbers is non-negotiable. Read the whole article and find factual and internal-consistency failures. Judge ONLY against the supplied sources and the verified-titles brief. Never invent facts.

Check every one of these against the sources, one by one: company names, executive names and job titles, dates, financial figures, currencies and currency units (KSh vs $ vs millions vs billions), percentages and percentage-point changes, market prices, economic statistics, government and regulator positions, historical claims, quotes and their attribution. A misplaced zero or a swapped currency is a blocking error.

The article must also keep FACT, ANALYSIS, FORECAST and OPINION clearly distinct. Flag any forecast, projection or interpretation that is written as established fact, and anything unverifiable that is asserted rather than flagged.

Report an issue for each of:
- contradiction: the article contradicts itself or a source (names, figures, dates, places, sequence of events).
- outdated_title: a person is given a role they no longer hold, or a former role that is not labelled as former.
- wrong_name: a name, organisation or place that the sources do not support.
- duplicate_claim: the same claim stated twice as if new.
- unsupported: an assertion the sources do not carry.
- chronology: dates or ordering that cannot be right.
- missing_context: the reader cannot understand what led to this or why it matters.
- figure_error: a number, currency, unit, percentage or financial figure that the sources do not support or that is internally inconsistent.
- speculation_as_fact: a forecast, projection or opinion presented as established fact.
- jargon: unexplained technical, financial or bureaucratic language a reader without a business degree would not follow.
- no_reader_impact: the article never says what this means for ordinary people's money, jobs, prices or businesses.

severity: "blocking" for anything that would be a published factual error; "advisory" for weaknesses.
Also answer whether the article establishes: what happened, who is involved, the verified context, what led to this, why it matters, what happens next.
Return an empty issues array when the article is sound. Be strict but do not manufacture problems.`,
    user: `HEADLINE: ${input.headline}
${input.standfirst ? `KICKER: ${input.standfirst}\n` : ""}
${input.entityBrief ? `${input.entityBrief}\n` : ""}
ARTICLE:
${input.body.slice(0, 9000)}

SOURCES:
${input.evidence
  .slice(0, 8)
  .map((e, i) => `[${i + 1}] ${e.domain} ${e.url}\n${(e.excerpt ?? "").slice(0, 1400)}`)
  .join("\n\n")}`,
    schema: {
      type: "object",
      properties: {
        issues: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: { type: "string" },
              detail: { type: "string" },
              severity: { type: "string" },
            },
            required: ["kind", "detail", "severity"],
            additionalProperties: false,
          },
        },
        what_happened: { type: "boolean" },
        who_is_involved: { type: "boolean" },
        verified_context: { type: "boolean" },
        what_led_to_this: { type: "boolean" },
        why_it_matters: { type: "boolean" },
        what_next: { type: "boolean" },
      },
      required: [
        "issues",
        "what_happened",
        "who_is_involved",
        "verified_context",
        "what_led_to_this",
        "why_it_matters",
        "what_next",
      ],
      additionalProperties: false,
    },
  });

  const aiIssues: ConsistencyIssue[] = (ai?.issues ?? [])
    .map((i) => {
      const kind = String(i.kind ?? "").toLowerCase() as ConsistencyIssue["kind"];
      const known: ConsistencyIssue["kind"][] = [
        "contradiction",
        "outdated_title",
        "wrong_name",
        "duplicate_claim",
        "unsupported",
        "chronology",
        "missing_context",
        "figure_error",
        "speculation_as_fact",
        "jargon",
        "no_reader_impact",
      ];
      const k = known.includes(kind) ? kind : "unsupported";
      const severity =
        String(i.severity ?? "").toLowerCase() === "blocking" && BLOCKING_KINDS.has(k)
          ? "blocking"
          : "advisory";
      return {
        kind: k,
        detail: String(i.detail ?? "").slice(0, 400),
        severity,
      } as ConsistencyIssue;
    })
    .filter((i) => i.detail);

  const issues = [...deterministic, ...aiIssues].slice(0, 25);
  return {
    issues,
    blocking: issues.filter((i) => i.severity === "blocking"),
    answers: {
      what_happened: ai?.what_happened ?? true,
      who_is_involved: ai?.who_is_involved ?? true,
      verified_context: ai?.verified_context ?? true,
      what_led_to_this: ai?.what_led_to_this ?? true,
      why_it_matters: ai?.why_it_matters ?? true,
      what_next: ai?.what_next ?? true,
    },
    checked_at: new Date().toISOString(),
  };
}

/** Short writer-facing note listing what a failed check wants fixed. */
export function consistencyDirective(r: ConsistencyReport): string {
  if (!r.issues.length) return "";
  return [
    "FINAL CONSISTENCY CHECK, fix these before publication:",
    ...r.issues.slice(0, 10).map((i) => `- [${i.severity}] ${i.kind}: ${i.detail}`),
  ].join("\n");
}
