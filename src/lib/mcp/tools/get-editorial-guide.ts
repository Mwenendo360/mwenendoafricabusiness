import { EDITORIAL_OUTPUT_DIRECTIVE } from "@/lib/newsroom/editorial-output";
import { defineTool } from "../framework";
import { z } from "zod";
import {
  articleStyleGuide,
  socialStyleGuide,
  KEY_HIGHLIGHTS_DIRECTIVE,
} from "@/lib/newsroom/style-guide.server";
import {
  AGENT_WRITE_WINDOW_MINUTES,
  DAILY_ARTICLE_TARGET,
  PUBLISHING_HOURS_PER_DAY,
} from "@/lib/newsroom/workflow";
import { AGENT_IMAGE_INSTRUCTION } from "@/lib/newsroom/agent-image-spec";
import { STRUCTURE_ANTI_PATTERNS } from "@/lib/newsroom/structure-guard";

/**
 * Operating rules for the connected writer agent, generated from the live
 * newsroom constants so the manifest and the guide can never drift apart.
 */
export function agentOperatingRules(): string {
  const perHour = Math.max(1, Math.ceil(DAILY_ARTICLE_TARGET / PUBLISHING_HOURS_PER_DAY));
  const windowHours = Math.round((AGENT_WRITE_WINDOW_MINUTES / 60) * 10) / 10;
  return `
MWENENDO CONNECTED AGENT OPERATING RULES (live, generated from the newsroom configuration):

Desk target: ${DAILY_ARTICLE_TARGET} published articles per day across ${PUBLISHING_HOURS_PER_DAY} publishing hours, which is about ${perHour} filed articles every hour. Falling behind the hourly pace is a failure the desk sees.

${KEY_HIGHLIGHTS_DIRECTIVE}

${STRUCTURE_ANTI_PATTERNS} \`submit_article\` refuses filings under 300 words or fewer than 3 prose paragraphs lacking background and context, with an empty excerpt, more than three Key Highlights, any highlight outside 12 to 18 words, source citations in Key Highlights or paragraph 1, vague attributions ("via Google News"), subheadings over four words, or tables/charts/infographics before paragraph 2, and holds as a draft any article with unconverted money, missing source or internal links, or long sections without subheadings.

Article order on the page: headline, Key Highlights (excerpt, no source attribution), powerful introduction (first body paragraph, with a hook and no source attribution), preview image (placed automatically after the introduction; realistic documentary style specific to the story), nut graph (second paragraph: why it matters, where inline source attribution begins), evidence, data and quotes, context and background (tables, charts or infographics only after paragraph 2), In Summary (info_card), hashtags (tags), AI image disclaimer (automatic, only for AI images). Write the body so paragraph one is the hook and paragraph two is the nut graph; never type the image, In Summary or disclaimer into the body, and never insert tables or visuals before paragraph 1 or paragraph 2.

WRITE FIRST, EVERY 30 MINUTES, WITHOUT FAIL: the WRITE queue is the main production priority. At least every 30 minutes, and immediately whenever a task lands on the WRITE desk, call \`list_writing_tasks\` and file waiting tasks, highest priority first.

BREAKING AND URGENT NEVER WAIT: a verified breaking or urgent development is filed at once with \`submit_intelligence\` (breaking true) and written straight away, ahead of every queue. The hourly intelligence filing is never blocked by waiting writing tasks: it takes minutes, so file it every hour and then return to the WRITE queue.

Loop, in this order:
1. Write. Call \`list_writing_tasks\` (returned highest priority first) and file each with \`submit_article\` quoting the task id. Each claimed task has a ${windowHours} hour window before it expires and returns to the desk.
2. File intelligence, every hour, even while writing tasks wait. Call \`intelligence_brief\`, then \`submit_intelligence\` with 3 to 10 fresh, sourced Kenya and Africa business developments, then resume writing. An hour with no filing is recorded as a missed hour.
3. Triage. Call \`list_triage_queue\` and record a decision on every candidate with \`triage_lead\`.
4. Visuals. Call \`list_visual_tasks\`, claim with \`claim_visual_task\` and return the asset with \`submit_visual_asset\`.
5. Clearance, continuous while social publishing is AUTOMATIC. Never wait for the hourly loop: whenever anything sits in Waiting Clearance, and immediately after every published \`submit_article\`, call \`list_clearance_queue\` then \`review_picture_post\` / \`review_data_card\` so distribution is never delayed. In manual or hybrid mode, stand down.

Before drafting: read this guide, lint with \`check_house_style\`, and check the gallery with \`search_image_library\` before producing any new picture.

Publication truth: a story is published only when \`submit_article\` replies with published true. Never report a story as live on any other basis.

Non-negotiable house rules:
- Minimum length and context. Every article must be at least 300 words across at least 3 prose paragraphs covering the lead, attributed evidence, and verified background and context. Never file thin briefs under 300 words.
- Inverted pyramid. The development, the key figures and why it matters sit in the first paragraph.
- Declarative headlines of 8 to 16 words. Never open a headline with Why, How, What, When, Where, Who or Which.
- British English throughout. Conversational tone only in explainers and analysis, never in straight news.
- Institution names and abbreviations use their official spelling and capitalisation, as on the body's own website: EPRA (Energy and Petroleum Regulatory Authority), SHA (Social Health Authority), CBK, KNBS, KRA, never Epra, Shar or Kra. Applies to articles, headlines, captions and graphics.
- Every picture post headline starts with a capital letter.
- The em dash is banned. Use commas, colons, semicolons, full stops or parentheses.
- Currency amounts in M/B/T notation (KSh 250M, $12B). Do not abbreviate non-currency counts.
- Attribution woven naturally into the sentence it supports from the second paragraph onward, never in Key Highlights or the opening intro paragraph, and never a dangling source block. Name the exact original publication, institution, report or official source and link directly; never use vague attributions such as "Recent reporting via Google News". Primary and authoritative sources before secondary reporting.
- Linking is mandatory: at least one external link to the primary source, placed on the short source name inside the sentence carrying the fact from paragraph two onward, plus at least two internal links to related Mwenendo coverage (mwenendoafrica.business/...). The name of a person, company or organisation that an earlier Mwenendo story mentions may itself be the internal link, and counts. Never hyperlink a local media outlet: name it in plain text when the information came from it alone. Articles missing a source link or an internal link are held before publication; at filing, names found in earlier Mwenendo stories are linked automatically when fewer than two internal links are present.
- Subheadings must stay to at most four words (two to four words), catchy, descriptive and SEO-friendly, separated cleanly with blank lines. Never insert tables, charts or infographics before the opening intro or second paragraph.
- Headlines follow the Editorial Guide formula, never generic AI conventions: proper noun or named actor, an action verb, the news angle; 8 to 16 words; plain words, no jargon.
- Preview images must be high-quality, realistic documentary-style images directly reflecting the specific subject of the story (the named person, institution, place or product). Generic stock or merely related scenes are rejected, and AI-generated images are credited strictly as "Photo: Mwenendo AI". The Mwenendo brand card or logo is never a preview image. Article previews may reuse a library picture within the reuse limits (once per day, once per week, five times per 30 days); when nothing relevant exists, return a story-specific picture through the visual queue.
- PICTURE POSTS NEVER RECYCLE IMAGES. Every new Picture Post gets a new, relevant picture. The same story’s suitable picture may be used. If no suitable picture is available, leave it for an editor. Paid picture generation is editor-only; never request generation or a paid fallback. Never reuse another story’s picture.
- Card country label: name the country the news originates in or is about. Tier 1 and global stories where no specific country can be named are labelled WORLD NEWS automatically.
- Every story must add value beyond the source material and answer plainly what it means for the reader.
${EDITORIAL_OUTPUT_DIRECTIVE}
- Six categories only: African Business, African Markets, African Economy, African Entrepreneurs, African Billionaires, African Current Affairs. African Current Affairs is selective (maximum 40% of output) and only for governance, policy, diplomacy or civic stories with direct impact on livelihoods or business. Countries, sectors and industries are tags, never categories.
- Every article carries a real editorial photograph, and a filing without one is rejected outright.
- Data Focus evidence: before filing \`data_card_evidence\`, research the comparison. State today's figure AND the same measure for the previous period (last month, quarter, year or policy meeting), each from a verifiable source. If the source story omits the earlier figure, look it up from the primary institution before filing. Only use 'Not reported' after that research genuinely finds nothing. Also put the comparison in what_happened in words, e.g. "down from 13.25% in July".

PICTURES, IN THIS ORDER, EVERY TIME:
${AGENT_IMAGE_INSTRUCTION}

You have ChatGPT and Grok image generation available. Use whichever produces the more convincing documentary photograph, a picture is optional when filing, but an article without one stays a draft and cannot publish, so supply one whenever you can.`.trim();
}

export default defineTool({
  name: "get_editorial_guide",
  title: "Read the Mwenendo Editorial Guide",
  description:
    "Return the Mwenendo Editorial Guide, the single source of truth for house style: voice, headlines, structure, sourcing, attribution, opinion rules, SEO, imagery and social packaging, plus the live connected-agent operating rules (daily target, hourly loop, task window). Call this before drafting, editing or critiquing any Mwenendo content so the work follows the guide automatically.",
  inputSchema: {
    section: z
      .enum(["full", "social", "operating"])
      .default("full")
      .describe(
        "full = the complete article guide, social packaging rules and agent operating rules; social = only the social media packaging rules; operating = only the agent operating rules (target, hourly loop, house rules).",
      ),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  handler: async ({ section }, ctx) => {
    if (!ctx.isAuthenticated()) {
      return { content: [{ type: "text", text: "Not authenticated." }], isError: true };
    }
    if (section === "operating") {
      return { content: [{ type: "text", text: agentOperatingRules() }] };
    }
    const parts: string[] = [];
    if (section === "full") parts.push(await articleStyleGuide());
    parts.push(socialStyleGuide);
    parts.push(agentOperatingRules());
    return { content: [{ type: "text", text: parts.join("\n\n") }] };
  },
});
