import { defineTool } from "../framework";
import { z } from "zod";
import { articleUrl, dbForUser } from "../firebase";
import { fixInstitutionNames, capitaliseFirst } from "@/lib/newsroom/institution-names";
import { repairQuestionHeadline, scrubHouseStyle } from "@/lib/newsroom/style-guide.server";
import { HOUSE_RULES, askJson, coverageDigest, loadRecentPosts } from "../ai";
import {
  clientLabel,
  filterProposals,
  loadRecentSuggestions,
  loadWorkInHand,
  recordSuggestions,
  workInHandDigest,
} from "../dedupe";

type RawLead = {
  title?: string;
  summary?: string;
  angle?: string;
  category?: string;
  content_type?: string;
  why_it_matters?: string;
  what_to_verify?: string[];
  related_article_ids?: string[];
};

export default defineTool({
  name: "suggest_leads",
  title: "Generate story leads from current business events",
  description:
    "Turn current Kenya and Africa business events, market moves, policy decisions or company developments into ready-to-file Mwenendo story leads. Checks the proposed leads against recent published coverage so it does not repeat stories already run. Pass the events you know about; each lead can then be filed with submit_lead.",
  inputSchema: {
    events: z
      .string()
      .trim()
      .max(6000)
      .nullable()
      .describe(
        "Current business events, headlines or developments to build leads from, one per line. Pass null to let Mwenendo's own recent coverage drive follow-up leads instead.",
      ),
    focus: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .describe(
        "Optional pillar, sector or country to steer the leads towards. Pass null for no steer.",
      ),
    count: z.number().int().min(2).max(10).default(5).describe("How many leads to return."),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ events, focus, count }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }

    const db = dbForUser(ctx);
    const posts = await loadRecentPosts(db, 30, 120);
    const [inHand, suggested] = await Promise.all([
      loadWorkInHand(db),
      loadRecentSuggestions(db),
    ]);
    const taken = [...inHand, ...suggested];

    const byId = new Map(posts.map((p) => [p.id, p]));
    const wanted = count ?? 5;

    let json: { leads?: RawLead[] };
    try {
      json = await askJson<{ leads?: RawLead[] }>(
        [
          "You are the commissioning editor of Mwenendo, turning current business events into story leads for the automated desk.",
          HOUSE_RULES,
          "News first: straight news reports are the default format, explainers stay a minority. Every lead must be reportable with named primary sources, not speculation.",
        ].join("\n\n"),
        [
          events
            ? `Current business events to work from:\n${events}`
            : "No external events supplied. Build follow-up and next-step leads from the coverage below.",
          "",
          "Mwenendo coverage from the last 30 days (do not repeat these stories; build on them instead):",
          coverageDigest(posts),
          "",
          taken.length
            ? `Already published, queued as a lead, in production, or suggested by another assistant in the last three days. Do not propose any of these again, only genuine follow-ups with a new development:\n${workInHandDigest(taken)}`
            : "",
          "",
          focus ? `Steer the leads towards: ${focus}` : "",
          `Propose ${wanted} distinct leads. Prioritise Africa, money and economy angles, and fill shelves the coverage above is thin on. Do not force a weak story.`,
          'JSON: { "leads": [{ "title": working headline, declarative and never starting with a question word, "summary": what the story is and why it matters in 2 to 4 sentences, "angle": the reporting angle in one sentence, "category": one of african-business, african-markets, african-economy, african-entrepreneurs, african-billionaires, african-current-affairs, "content_type": one of news-story, analysis, explainer, feature, "why_it_matters": the reader consequence, "what_to_verify": [facts or figures a reporter must confirm with a primary source], "related_article_ids": [ids of related Mwenendo stories] }] }',
        ]
          .filter(Boolean)
          .join("\n"),
      );
    } catch (error) {
      return { content: [{ type: "text", text: (error as Error).message }], isError: true };
    }

    const proposed = (json.leads ?? [])
      .slice(0, wanted)
      .map((l) => ({
        title: capitaliseFirst(
          fixInstitutionNames(
            repairQuestionHeadline(scrubHouseStyle(String(l.title ?? "").trim())),
          ),
        ),
        summary: String(l.summary ?? "").trim(),
        angle: String(l.angle ?? "").trim(),
        category: String(l.category ?? "").trim(),
        content_type: String(l.content_type ?? "news-story").trim(),
        why_it_matters: String(l.why_it_matters ?? "").trim(),
        what_to_verify: (l.what_to_verify ?? [])
          .map((v) => String(v).trim())
          .filter(Boolean)
          .slice(0, 6),
        related_articles: (l.related_article_ids ?? [])
          .map((id) => byId.get(String(id)))
          .filter((p): p is NonNullable<typeof p> => !!p)
          .slice(0, 3)
          .map((p) => ({ id: p.id, title: p.title, url: articleUrl(p.slug) })),
      }))
      .filter((l) => l.title && l.summary);

    const { kept: leads, dropped } = filterProposals(proposed, taken);
    await recordSuggestions(
      db,
      leads.map((l) => l.title),
      clientLabel(ctx),
      "lead",
    );

    return {
      content: [{ type: "text", text: JSON.stringify(leads, null, 2) }],
      structuredContent: { count: leads.length, leads, skipped_as_duplicates: dropped },
    };
  },
});
