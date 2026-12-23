// Attribution self-repair.
// ─────────────────────────────────────────────────────────────────────────────
// A draft that credits a detail to the wrong outlet, or asserts a fact no
// source in the evidence set carries, used to fail verification outright and
// burn the whole lead (often twice, once per angle). That is the wrong remedy:
// the offending sentence is a small, precisely located defect in an otherwise
// sound piece. The desk removes or neutralises it and re-checks, and only
// blocks when the defect cannot be repaired without gutting the story.
//
// Pure module: no AI, no I/O, safe on client and server.

export type RepairEvidence = { url: string; domain: string; title?: string };

export type AttributionRepair = {
  body: string;
  /** Issues resolved by editing the draft, with what was done. */
  repaired: string[];
  /** Issues that could not be repaired safely — these still block. */
  unresolved: string[];
};

/** Words below which we stop cutting: a gutted article is worse than a hold. */
const MIN_WORDS_AFTER_REPAIR = 380;
/** Never silently rewrite more than this many sentences in one pass. */
const MAX_REPAIRS = 4;

function words(s: string): number {
  return (s.trim().match(/\S+/g) ?? []).length;
}

function outletLabel(domain: string): string {
  const base = (domain || "").replace(/^www\./, "").split(".")[0];
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : "";
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tokens(s: string): Set<string> {
  return new Set((s.toLowerCase().match(/[a-z0-9%$£]+/g) ?? []).filter((t) => t.length > 3));
}

function overlap(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const t of A) if (B.has(t)) hit++;
  return hit / Math.min(A.size, B.size);
}

/** Split a markdown body into sentence-sized editable units, keeping offsets. */
export function sentenceSpans(body: string): Array<{ text: string; start: number; end: number }> {
  const spans: Array<{ text: string; start: number; end: number }> = [];
  const re = /[^.!?\n]+[.!?]+(?=\s|$)|[^\n]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const text = m[0];
    if (!text.trim()) continue;
    if (/^\s*#{1,6}\s/.test(text)) continue; // never cut a subheading
    spans.push({ text, start: m.index, end: m.index + text.length });
  }
  return spans;
}

function cutSpan(body: string, span: { start: number; end: number }): string {
  const out = body.slice(0, span.start) + body.slice(span.end);
  return out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n\s*\n\s*(?=\n)/g, "\n");
}

/**
 * Remove the attribution of a named outlet without deleting the sentence:
 * "according to NBC" / ", NBC reported" / "[NBC](url) said" all become plain
 * reported speech. Used when cutting the sentence would gut the piece.
 */
export function neutraliseOutlet(body: string, label: string): string {
  if (!label) return body;
  const L = escapeRe(label);
  const linked = `(?:\\[[^\\]]*${L}[^\\]]*\\]\\((?:https?:\\/\\/)[^)\\s]+\\)|${L}(?:\\s+News)?)`;
  return body
    .replace(new RegExp(`,?\\s*(?:according to|per|as reported by)\\s+${linked}`, "gi"), "")
    .replace(
      new RegExp(
        `,?\\s*${linked}\\s+(?:reported|reports|said|says|noted|wrote)\\s+(?:that\\s+)?`,
        "gi",
      ),
      " ",
    )
    .replace(new RegExp(`\\[([^\\]]*${L}[^\\]]*)\\]\\((?:https?:\\/\\/)[^)\\s]+\\)`, "gi"), "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1");
}

/** The outlet an issue string is complaining about, if it names one. */
function outletInIssue(issue: string, evidence: RepairEvidence[]): string {
  const hay = issue.toLowerCase();
  for (const e of evidence) {
    const label = outletLabel(e.domain);
    if (label && hay.includes(label.toLowerCase())) return label;
  }
  return "";
}

/**
 * The quoted / described fragment inside a verification complaint, e.g.
 * `Claim cited to a source outside the evidence set: X collapsed on …`.
 */
function issueSubject(issue: string): string {
  const quoted = issue.match(/['"“”]([^'"“”]{12,})['"“”]/)?.[1];
  if (quoted) return quoted;
  const afterColon = issue.split(/:\s*/).slice(1).join(": ");
  return (afterColon || issue).trim();
}

/**
 * Repair the draft in place for each attribution complaint.
 * Strategy per issue:
 *   1. Locate the single sentence the complaint is about (token overlap,
 *      biased towards sentences naming the outlet in question).
 *   2. Cut it, if the piece stays long enough and the cut is safe.
 *   3. Otherwise neutralise the outlet attribution and keep the sentence.
 *   4. If neither applies, leave the issue unresolved so the desk still holds.
 */
export function repairAttributionIssues(
  bodyMd: string,
  issues: string[],
  evidence: RepairEvidence[],
): AttributionRepair {
  let body = bodyMd ?? "";
  const repaired: string[] = [];
  const unresolved: string[] = [];

  for (const issue of issues ?? []) {
    if (!issue?.trim()) continue;
    if (repaired.length >= MAX_REPAIRS) {
      unresolved.push(issue);
      continue;
    }

    // A hyperlink complaint is fully fixed by unlinking, which the caller's
    // sanitiser already does — nothing left to cut.
    if (/^Hyperlink to an unverified source:/i.test(issue)) {
      repaired.push(`${issue} → link removed`);
      continue;
    }

    const label = outletInIssue(issue, evidence);
    const subject = issueSubject(issue);
    const spans = sentenceSpans(body);

    let best: { span: (typeof spans)[number]; score: number } | null = null;
    for (const span of spans) {
      let score = overlap(subject, span.text);
      if (label && new RegExp(`\\b${escapeRe(label)}\\b`, "i").test(span.text)) score += 0.35;
      if (!best || score > best.score) best = { span, score };
    }

    if (best && best.score >= 0.45) {
      const candidate = cutSpan(body, best.span);
      if (words(candidate) >= MIN_WORDS_AFTER_REPAIR) {
        body = candidate;
        repaired.push(`${issue} → offending sentence removed`);
        continue;
      }
    }

    if (label) {
      const candidate = neutraliseOutlet(body, label);
      if (candidate !== body) {
        body = candidate;
        repaired.push(`${issue} → attribution to ${label} removed, wording kept`);
        continue;
      }
    }

    unresolved.push(issue);
  }

  return { body: body.trimEnd(), repaired, unresolved };
}
