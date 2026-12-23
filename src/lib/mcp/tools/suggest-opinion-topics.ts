import { defineTool } from "../framework";
import { z } from "zod";
import { articleUrl, dbForUser } from "../firebase";
import { HOUSE_RULES, askJson, coverageDigest, loadRecentPosts } from "../ai";
import {
  clientLabel,
  filterProposals,
  loadRecentSuggestions,
  loadWorkInHand,
  recordSuggestions,
  workInHandDigest,
} from "../dedupe";

type RawTopic = {
  topic?: string;
  angle?: string;
  why_now?: string;
  key_argument?: string;
  suggested_headline?: string;
  article_ids?: string[];
};

export default defineTool({
  name: "suggest_opinion_topics",
  title: "Suggest opinion and editorial ideas",
  description:
    "Propose strong opinion, editorial or commentary ideas for Mwenendo, drawn from trending themes in its own recent published coverage. Each idea returns a topic, angle, why it matters now, the key argument, a suggested headline and the Mwenendo articles it rests on.",
  inputSchema: {
    format: z
      .enum(["opinion", "editorial", "commentary"])
      .default("opinion")
      .describe("Which opinion family format the ideas are for."),
    focus: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe("Optional theme to steer the ideas, e.g. tax policy, borrowing costs, fintech."),
    count: z.number().int().min(3).max(8).default(6).describe("How many ideas to return."),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ format, focus, count }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }

    const db = dbForUser(ctx);
    const posts = await loadRecentPosts(db, 45, 120);
    if (posts.length === 0) {
      return {
        content: [
          { type: "text", text: "No recent published coverage to build opinion ideas from." },
        ],
        structuredContent: { count: 0, topics: [] },
      };
    }

    const [inHand, suggested] = await Promise.all([
      loadWorkInHand(db),
      loadRecentSuggestions(db),
    ]);
    const taken = [...inHand, ...suggested];

    const byId = new Map(posts.map((p) => [p.id, p]));
    const wanted = count ?? 6;
    const kind = format ?? "opinion";

    let json: { topics?: RawTopic[] };
    try {
      json = await askJson<{ topics?: RawTopic[] }>(
        [
          `You are the ${kind} editor of Mwenendo, choosing what the publication should argue about next.`,
          HOUSE_RULES,
          "Opinion and editorial work must take a clear position, name who is responsible, spell out consequences and answer the strongest counterargument. No fence sitting, no summaries of the news.",
        ].join("\n\n"),
        [
          "Recent Mwenendo coverage (id in brackets):",
          coverageDigest(posts),
          "",
          taken.length
            ? `Already published, queued, in production or suggested by another assistant in the last three days. Do not propose any of these again:\n${workInHandDigest(taken)}`
            : "",
          "",
          focus ? `Steer the ideas towards: ${focus}` : "",
          `Propose ${wanted} distinct ${kind} ideas. Favour recurring themes, unresolved decisions, contested numbers and broken promises where Mwenendo already has reporting to stand on. Each idea must have a side worth taking and someone who will disagree.`,
          'JSON: { "topics": [{ "topic": short declarative topic line, "angle": the position to take in one sentence, "why_now": why it matters right now, "key_argument": the core argument or question to explore, "suggested_headline": a punchy declarative headline that never starts with a question word, "article_ids": [ids of the Mwenendo stories it rests on] }] }',
        ]
          .filter(Boolean)
          .join("\n"),
      );
    } catch (error) {
      return { content: [{ type: "text", text: (error as Error).message }], isError: true };
    }

    const topics = (json.topics ?? [])
      .slice(0, wanted)
      .map((t) => ({
        topic: String(t.topic ?? "").trim(),
        angle: String(t.angle ?? "").trim(),
        why_now: String(t.why_now ?? "").trim(),
        key_argument: String(t.key_argument ?? "").trim(),
        suggested_headline: String(t.suggested_headline ?? "").trim(),
        format: kind,
        articles: (t.article_ids ?? [])
          .map((id) => byId.get(String(id)))
          .filter((p): p is NonNullable<typeof p> => !!p)
          .slice(0, 4)
          .map((p) => ({ id: p.id, title: p.title, url: articleUrl(p.slug) })),
      }))
      .filter((t) => t.topic && t.angle);

    const { kept, dropped } = filterProposals(
      topics.map((t) => ({ ...t, title: t.suggested_headline || t.topic })),
      taken,
    );
    const fresh = kept.map(({ title: _title, ...rest }) => rest);
    await recordSuggestions(
      db,
      kept.map((t) => t.title),
      clientLabel(ctx),
      "opinion",
    );

    return {
      content: [{ type: "text", text: JSON.stringify(fresh, null, 2) }],
      structuredContent: { count: fresh.length, topics: fresh, skipped_as_duplicates: dropped },
    };
  },
});
