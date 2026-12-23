// Mwenendo — Daily News Roundup clustering and deterministic packaging.
//
// Pure module (no AI, no network, no DB): given verified stories harvested from
// credible external publishers, it clusters coverage of the same event, ranks
// the clusters by editorial importance, and can write the review copy on its
// own. AI is an optional polish layer on top of this, never a dependency.

import { fingerprint, similarity } from "./dedupe";

export type ClusterSource = {
  url: string;
  headline: string;
  publisher: string;
  domain: string;
  scope: "local" | "international";
  tier: number;
  publishedAt: string | null;
  summary: string;
  token: string;
};

export type StoryCluster = {
  key: string;
  /** Short Title Case label for the story, derived from the lead headline. */
  label: string;
  lead: ClusterSource;
  sources: ClusterSource[];
  /** Distinct publishers covering the story. */
  outlets: number;
  score: number;
};

const CLUSTER_THRESHOLD = 0.42;

const BREAKING_HINTS =
  /\b(breaking|dies|dead|killed|crash|explosion|attack|arrest|resign|ruling|verdict|budget|strike|protest|emergency|collapse|coup|earthquake|flood|outbreak|sacked|impeach|court)\b/i;
const NATIONAL_HINTS =
  /\b(kenya|kenyan|nairobi|parliament|senate|ruto|treasury|iebc|kra|county|counties|ministry|cabinet|state house|judiciary)\b/i;

function words(s: string): string[] {
  return String(s ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function titleCase(s: string): string {
  return s
    .split(" ")
    .map((w) => (w.length > 3 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Short, specific label for a cluster, drawn only from the lead headline. */
export function clusterLabel(headline: string): string {
  const head = String(headline ?? "")
    .split(/\s*[:|–]\s*/)[0]!
    .replace(/["'“”]/g, "")
    .trim();
  return titleCase(words(head).slice(0, 7).join(" ")).slice(0, 80);
}

function hoursOld(iso: string | null): number {
  if (!iso) return 36;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 36;
  return Math.max(0, (Date.now() - t) / 3_600_000);
}

function baseDomain(domain: string): string {
  const parts = String(domain ?? "")
    .toLowerCase()
    .replace(/^www\./, "")
    .split(".");
  if (parts.length <= 2) return parts.join(".");
  const twoLevel = /^(co|go|ac|or|com|net|gov|org)\.[a-z]{2}$/.test(parts.slice(-2).join("."));
  return parts.slice(twoLevel ? -3 : -2).join(".");
}

/** Group reports of the same event into one cluster. */
export function clusterStories(items: ClusterSource[]): StoryCluster[] {
  const clusters: StoryCluster[] = [];

  for (const item of items) {
    if (!item?.url || !item.headline) continue;
    const hit = clusters.find((c) =>
      c.sources.some((s) => similarity(s.headline, item.headline) >= CLUSTER_THRESHOLD),
    );
    if (hit) {
      // One report per publisher group per cluster: siblings are not corroboration.
      const already = hit.sources.some(
        (s) => baseDomain(s.domain) === baseDomain(item.domain) || s.url === item.url,
      );
      if (!already) hit.sources.push(item);
      continue;
    }
    clusters.push({
      key: fingerprint(item.headline) || item.url,
      label: clusterLabel(item.headline),
      lead: item,
      sources: [item],
      outlets: 1,
      score: 0,
    });
  }

  for (const c of clusters) {
    // The most authoritative, freshest report leads the cluster.
    c.sources.sort((a, b) => a.tier - b.tier || hoursOld(a.publishedAt) - hoursOld(b.publishedAt));
    c.lead = c.sources[0]!;
    c.label = clusterLabel(c.lead.headline);
    c.outlets = new Set(c.sources.map((s) => baseDomain(s.domain))).size;
    c.score = scoreCluster(c);
  }

  return clusters;
}

/**
 * Deterministic importance score: corroboration first, then source authority,
 * freshness, breaking signals and national relevance.
 */
export function scoreCluster(c: StoryCluster): number {
  const corroboration = Math.min(c.outlets, 5) * 26;
  const authority = c.sources.reduce(
    (sum, s) => sum + (s.tier <= 1 ? 12 : s.tier === 2 ? 8 : 3),
    0,
  );
  const fresh = Math.max(0, 24 - hoursOld(c.lead.publishedAt)) * 1.4;
  const hay = `${c.lead.headline} ${c.lead.summary}`;
  const breaking = BREAKING_HINTS.test(hay) ? 18 : 0;
  const national = NATIONAL_HINTS.test(hay) || c.lead.scope === "local" ? 14 : 0;
  const substance = Math.min(60, (c.lead.summary ?? "").length / 12);
  return corroboration + authority + fresh + breaking + national + substance;
}

/** Top clusters, ranked, with a Kenya-first balance kept across the selection. */
export function rankClusters(clusters: StoryCluster[], limit = 6): StoryCluster[] {
  const sorted = [...clusters].sort((a, b) => b.score - a.score);
  const local = sorted.filter((c) => c.lead.scope === "local");
  const intl = sorted.filter((c) => c.lead.scope !== "local");
  const out: StoryCluster[] = [];
  // A roughly 3:2 national to international mix, falling back to raw rank.
  while (out.length < limit && (local.length || intl.length)) {
    for (let i = 0; i < 3 && local.length && out.length < limit; i++) out.push(local.shift()!);
    for (let i = 0; i < 2 && intl.length && out.length < limit; i++) out.push(intl.shift()!);
    if (!local.length && !intl.length) break;
  }
  return out.sort((a, b) => b.score - a.score);
}

// ── Deterministic review copy (used whenever AI is unavailable) ────────────

function sentences(text: string): string[] {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 30);
}

function clip(text: string, max = 260): string {
  const t = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max).replace(/[\s,;:]+\S*$/, "")}...`;
}

/**
 * Two paragraphs of review per cluster, built only from what the verified
 * source pages actually say. Nothing is inferred, embellished or invented.
 * Stories are referenced by [[token]], exactly like the AI path, so the same
 * link-verification audit applies to both.
 */
export function deterministicReview(c: StoryCluster): string[] {
  const lead = c.lead;
  const leadSentences = sentences(lead.summary);
  const first = leadSentences[0] ? clip(leadSentences[0]) : clip(lead.headline, 200);
  const second = leadSentences[1] ? ` ${clip(leadSentences[1])}` : "";

  const p1 = `${lead.publisher} reports on [[${lead.token}]] that ${first.replace(/^[A-Z]/, (m) => m.toLowerCase())}${second}`;

  const others = c.sources.filter((s) => s.url !== lead.url).slice(0, 3);
  let p2: string;
  if (others.length) {
    const lines = others
      .map((s) => {
        const sn = sentences(s.summary)[0];
        return `${s.publisher} corroborates the story through [[${s.token}]]${sn ? `, reporting that ${clip(sn, 200).replace(/^[A-Z]/, (m) => m.toLowerCase())}` : ""}`;
      })
      .join(". ");
    p2 = `${lines}. With ${c.outlets} independent credible outlets carrying the story, the core facts are corroborated.`;
  } else {
    const rest = leadSentences
      .slice(2, 4)
      .map((s) => clip(s))
      .join(" ");
    p2 =
      `${rest || `${lead.publisher} is so far the only credible outlet in our monitored network carrying this report.`} ` +
      `Mwenendo has not independently verified details beyond what ${lead.publisher} reports, and will follow the story as more credible outlets publish.`;
  }

  return [p1.replace(/\s+/g, " ").trim(), p2.replace(/\s+/g, " ").trim()];
}

/** Deterministic standfirst and intro, so a roundup can ship without AI. */
export function deterministicFraming(
  categoryLabel: string,
  top: StoryCluster[],
): { standfirst: string; intro: string; takeaway: string; headline_stories: string[] } {
  const names = top.slice(0, 3).map((c) => c.label);
  const outlets = Array.from(new Set(top.flatMap((c) => c.sources.map((s) => s.publisher)))).slice(
    0,
    6,
  );
  return {
    headline_stories: names,
    standfirst: `What credible newsrooms are reporting in ${categoryLabel.toLowerCase()} today, reviewed and linked story by story.`,
    intro:
      `Mwenendo tracked ${outlets.length} credible publishers this morning and grouped their ${categoryLabel.toLowerCase()} coverage into the stories that matter most. ` +
      `Leading the day: ${names.join(", ")}. Every claim below is attributed, and every link opens the original report.`,
    takeaway:
      `Taken together, today's ${categoryLabel.toLowerCase()} coverage is dominated by ${names[0] ?? "the stories above"}. ` +
      `Mwenendo will keep tracking each of these threads and update readers as credible outlets report new developments.`,
  };
}
