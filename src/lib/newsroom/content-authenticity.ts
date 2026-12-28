// Mwenendo — strict content authenticity gate.
//
// Ensures Mwenendo publishes genuine journalism, never prompts, instructions,
// editorial guidelines, internal communications, workflow descriptions or
// behind-the-scenes newsroom machinery. Deterministic, browser-safe, no AI.

export type ContentAuthenticityCategory =
  | "prompt_or_instruction"
  | "workflow_or_guideline"
  | "ai_meta_output"
  | "empty_or_superficial";

export type ContentAuthenticityResult = {
  ok: boolean;
  category: ContentAuthenticityCategory | null;
  reasons: string[];
  flags: string[];
};

export const CONTENT_AUTHENTICITY_RULE =
  "Publish journalism, not newsroom machinery. Never submit prompts, instructions, editorial guidelines, internal memos, workflow descriptions, AI task outputs or superficial placeholder text as articles.";

type Rule = {
  id: string;
  label: string;
  category: ContentAuthenticityCategory;
  pattern: RegExp;
};

/** Single hit immediately rejects — these never belong in legitimate journalism. */
const FATAL_RULES: Rule[] = [
  {
    id: "ai_metadata_block",
    label: "internal editor metadata block",
    category: "prompt_or_instruction",
    pattern: /\[AIS_METADATA_SECTION_(?:START|END)\]|^\s*fix_it_trigger\s*:/im,
  },
  {
    id: "css_selector_directive",
    label: "UI style/CSS selector instructions",
    category: "prompt_or_instruction",
    pattern: /\bapply style changes to the selected element\b|^\s*CSS(?:\s+selector)?\s*\d*\s*:/im,
  },
  {
    id: "system_or_developer_prompt",
    label: "system, developer or task prompt text",
    category: "prompt_or_instruction",
    pattern:
      /^\s*(?:system|developer|user|assistant)\s+prompt\s*:|^\s*(?:task|editorial|writing|production)\s+instructions?\s*:/im,
  },
  {
    id: "agent_role_prompt",
    label: "AI role or persona prompt",
    category: "prompt_or_instruction",
    pattern:
      /\byou are (?:a|an)\s+(?:senior\s+|expert\s+|professional\s+)?(?:ai|assistant|journalist|writer|editor|reporter|newsroom|copywriter|analyst)\b|\bas an ai(?: language model)?\b/i,
  },
  {
    id: "mcp_tool_instruction",
    label: "internal newsroom tool or agent workflow command",
    category: "workflow_or_guideline",
    pattern:
      /\b(?:call|invoke|use|run)\s+`?(?:list_writing_tasks|submit_article|revise_article|get_editorial_guide|check_house_style|list_triage_queue|triage_lead|list_clearance_queue|review_picture_post|review_data_card|submit_intelligence|list_visual_tasks|claim_visual_task|submit_visual_asset)`?/i,
  },
  {
    id: "ai_chat_wrapper",
    label: "raw AI assistant response framing",
    category: "ai_meta_output",
    pattern:
      /^(?:(?:certainly|sure|of course)[,!:\s]+(?:here(?:'s| is)[,!:\s]+)?|here(?:'s| is)[,!:\s]+)(?:the\s+)?(?:requested\s+|finished\s+|draft\s+|revised\s+)?(?:article|story|draft|report|piece)\b|^\s*as requested,\s*i(?:'ve| have)\s+(?:written|drafted|prepared|updated)/im,
  },
  {
    id: "ai_refusal",
    label: "AI refusal or apology message",
    category: "ai_meta_output",
    pattern:
      /\bi\s+(?:cannot|can't|am unable to)\s+(?:fulfill|complete|write|generate|verify)\s+(?:this|your)\s+(?:request|article|prompt|task)\b/i,
  },
  {
    id: "internal_table_or_flag_ref",
    label: "internal newsroom database or automation identifier",
    category: "workflow_or_guideline",
    pattern:
      /\b(?:newsroom_leads|news_posts|newsroom_runs|newsroom_signals|publish_payload|autopost\.control_mode|write_deadline_at|review_hold_until|editorial_guide|STRUCTURE_ANTI_PATTERNS)\b/,
  },
  {
    id: "newsroom_manifesto_phrase",
    label: "internal publishing policy text",
    category: "workflow_or_guideline",
    pattern:
      /\b(?:publish journalism,\s*not newsroom machinery|never publish prompts,\s*instructions|never convert operational instructions into news stories|apply the following requirements consistently to all articles|before publishing,\s*enforce a strict content validation check|if a submission fails this test,\s*reject it and flag it for editorial review)\b/i,
  },
  {
    id: "placeholder_body",
    label: "placeholder text",
    category: "empty_or_superficial",
    pattern: /\b(?:lorem ipsum|\[insert\s+[^\]]+\]|placeholder\s+(?:article|headline|text|body))\b/i,
  },
];

/** Imperative or internal-memo title prefixes that never represent genuine headlines. */
const DIRECTIVE_TITLE_PATTERNS: RegExp[] = [
  /^mwenendo\s*:\s*(?:strict\s+|article\s+|editorial\s+|content\s+|publishing\s+|formatting\s+|image\s+|source\s+|style\s+|house\s+)/i,
  /^(?:internal\s+memo|note\s+to\s+editors?|editorial\s+(?:guideline|policy|standards?|instructions?|note|brief)|style\s+guide|house\s+style|publishing\s+standards?|workflow\s+(?:guide|description|instructions?)|operating\s+cadence|task\s+description|prompt|instruction)\s*[:\-]/i,
  /^(?:apply\s+the\s+following|write\s+an?\s+article\s+about|generate\s+an?\s+(?:article|story|report|image)|fix\s+the\s+errors|never\s+publish\s+prompts|update\s+the\s+newsroom)\b/i,
  /^(?:missing\s+(?:full\s+)?details|no\s+(?:full\s+)?(?:text|details|report)\s+(?:available|found)|source\s+(?:text|article)\s+(?:missing|unavailable))\s*[:\-]/i,
  /\bheadline\s+lacks\s+(?:supporting\s+)?(?:text|details|evidence|context|report)\b/i,
];

/** Signals that accumulate to identify operational guidelines / workflow docs without false positives on real stories. */
const OPERATIONAL_SIGNALS: Rule[] = [
  {
    id: "editorial_standards_heading",
    label: "editorial or formatting standards section",
    category: "workflow_or_guideline",
    pattern:
      /(?:^|\n)\s*(?:#{1,6}\s+|\*\*)(?:\d+\.\s*)?(?:article\s+images|source\s+attribution|article\s+layout(?:\s+and\s+formatting)?|official\s+domain|objective|core\s+principle|editorial\s+standards?|publishing\s+standards?|formatting\s+standards?|house\s+style|workflow\s+rules?)\b/i,
  },
  {
    id: "must_publish_instruction",
    label: "directive about what the publication must publish",
    category: "workflow_or_guideline",
    pattern: /\bmwenendo\s+must\s+(?:publish|follow|enforce|maintain|use)\b/i,
  },
  {
    id: "image_generator_instruction",
    label: "internal AI image generation instruction",
    category: "workflow_or_guideline",
    pattern:
      /\b(?:use the in-app ai image generator|credit all ai-generated images(?:\s+exactly)?(?:\s+as)?)\b/i,
  },
  {
    id: "domain_usage_instruction",
    label: "internal domain usage instruction",
    category: "workflow_or_guideline",
    pattern: /\buse\s+\*{0,2}[a-z0-9.-]+\*{0,2}\s+consistently as\s+mwenendo(?:'s)?\s+official domain\b/i,
  },
  {
    id: "attribution_rule_instruction",
    label: "internal source attribution rule",
    category: "workflow_or_guideline",
    pattern:
      /\b(?:never mention or attribute sources in the introduction|begin source attribution from the second paragraph|never use vague attributions|prioritise primary and authoritative sources)\b/i,
  },
  {
    id: "layout_rule_instruction",
    label: "internal layout and formatting rule",
    category: "workflow_or_guideline",
    pattern:
      /\b(?:do not insert tables or infographics|keep subheadings to a maximum of|the introduction must appear before any tables|avoid unnecessary visual interruptions)\b/i,
  },
  {
    id: "queue_workflow_language",
    label: "behind-the-scenes newsroom queue language",
    category: "workflow_or_guideline",
    pattern:
      /\b(?:fill the publishing queue|behind-the-scenes newsroom|internal workflow notes|ai-generated task descriptions|production instructions|writing queue|triage queue|clearance queue|flag it for editorial review)\b/i,
  },
  {
    id: "submission_validation_language",
    label: "submission validation directive",
    category: "workflow_or_guideline",
    pattern:
      /\b(?:confirm that the submission is an actual article|verify that it has a clear subject|before publishing,?\s+enforce|reject internal workflow notes|if a submission fails)\b/i,
  },
  {
    id: "prompt_meta_language",
    label: "prompt or instruction directive",
    category: "prompt_or_instruction",
    pattern:
      /\b(?:never publish prompts|not a prompt,\s*instruction|operational instructions|editorial guidelines,\s*internal communications|workflow descriptions)\b/i,
  },
  {
    id: "bullet_imperatives",
    label: "list of imperative production instructions",
    category: "prompt_or_instruction",
    pattern:
      /(?:^\s*[-*•]\s+(?:never|always|do not|keep|use|ensure|verify|confirm|reject|cite|name|begin|prioritise|maintain|apply|credit|avoid)\b[^\n]*\n?){3,}/im,
  },
  {
    id: "ai_editor_note",
    label: "trailing AI/editor production note",
    category: "ai_meta_output",
    pattern:
      /\bnote\s*:\s*please\s+(?:verify|review|replace|add|check|attach)\s+(?:all\s+|the\s+)?(?:links|sources|facts|figures|images|brackets|placeholders)\b/i,
  },
  {
    id: "missing_source_meta",
    label: "meta-commentary about missing or unreadable source text",
    category: "empty_or_superficial",
    pattern:
      /\b(?:no readable (?:article|report|source|full) text|without (?:any )?readable (?:report|article|text)|unreadable (?:title|headline|source|article)|headline stub alone|missing full details|awaits published proof and primary records)\b/i,
  },
  {
    id: "feed_redirect_meta",
    label: "commentary about a feed redirect or headline-only listing",
    category: "empty_or_superficial",
    pattern:
      /\b(?:feed-redirect link|redirect link rather than opening the original article|single retrieved headline listing|retrieved public listing provides only|supplied (?:record|listing|excerpt|web address) (?:contains|provides) only|absent from the supplied record)\b/i,
  },
  {
    id: "sourcing_lecture_heading",
    label: "self-referential sourcing or unverified-stub heading",
    category: "empty_or_superficial",
    pattern:
      /(?:^|\n)\s*(?:#{1,6}\s+|\*\*)(?:what remains unverified\??|why primary evidence matters|why source text matters)\b/i,
  },
];

function stripMarkdownHeadingPrefix(s: string): string {
  return s.replace(/^#{1,6}\s+/, "").trim();
}

function isPlaceholderOnlyBody(body: string): boolean {
  const cleaned = body
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim();
  if (!cleaned) return true;
  if (/^(?:tbd|tk|todo|xxx|test|draft|coming soon|placeholder|n\/?a)+$/i.test(cleaned)) {
    return true;
  }
  return false;
}

/**
 * Deterministic check confirming a title/excerpt/body represents genuine
 * journalism rather than a prompt, guideline, workflow memo or empty draft.
 */
export function checkContentAuthenticity(input: {
  title?: string | null;
  excerpt?: string | null;
  body?: string | null;
  /** Lead-only mode allows shorter snippets without rejecting a valid lead headline. */
  isLead?: boolean;
  /** Enforce presence of a headline (default true when title is explicitly supplied or not in lead/partial lint mode). */
  requireHeadline?: boolean;
}): ContentAuthenticityResult {
  const rawTitle = String(input.title ?? "").trim();
  const title = stripMarkdownHeadingPrefix(rawTitle);
  const excerpt = String(input.excerpt ?? "").trim();
  const body = String(input.body ?? "").replace(/\r\n?/g, "\n").trim();
  const combined = [rawTitle, excerpt, body].filter(Boolean).join("\n\n");

  const flags: string[] = [];
  const reasons: string[] = [];
  let category: ContentAuthenticityCategory | null = null;

  const add = (id: string, cat: ContentAuthenticityCategory, reason: string) => {
    if (!flags.includes(id)) flags.push(id);
    if (!reasons.includes(reason)) reasons.push(reason);
    if (!category) category = cat;
  };

  if (!combined) {
    add(
      "empty_submission",
      "empty_or_superficial",
      "Submission is empty; genuine journalism requires a headline and substantive reporting.",
    );
    return { ok: false, category, reasons, flags };
  }

  const mustHaveHeadline =
    !input.isLead && (input.requireHeadline ?? input.title !== undefined);
  if (mustHaveHeadline && (!title || title.length < 6)) {
    add(
      "missing_headline",
      "empty_or_superficial",
      "Submission lacks a clear journalistic headline.",
    );
  }

  if (!input.isLead && body && isPlaceholderOnlyBody(body)) {
    add(
      "placeholder_only",
      "empty_or_superficial",
      "Article body contains only placeholder or empty text instead of substantive reporting.",
    );
  }

  // 1. Fatal markers — never legitimate news copy.
  for (const rule of FATAL_RULES) {
    if (rule.pattern.test(combined)) {
      add(
        rule.id,
        rule.category,
        `Rejected: contains ${rule.label}. ${CONTENT_AUTHENTICITY_RULE}`,
      );
    }
  }

  // 2. Directive / memo headline check.
  const hasDirectiveTitle = Boolean(
    title && DIRECTIVE_TITLE_PATTERNS.some((re) => re.test(title)),
  );
  if (hasDirectiveTitle) {
    add(
      "directive_headline",
      "workflow_or_guideline",
      "Headline reads like an internal directive, prompt or editorial guideline rather than a news story.",
    );
  }

  // 3. Accumulating operational / guideline signals.
  const matchedOps = OPERATIONAL_SIGNALS.filter((rule) => rule.pattern.test(combined));
  if (matchedOps.length >= 2 || (hasDirectiveTitle && matchedOps.length >= 1)) {
    const labels = matchedOps.slice(0, 3).map((m) => m.label);
    add(
      "operational_document",
      matchedOps[0].category,
      `Rejected as non-journalistic content (${labels.join(", ")}). ${CONTENT_AUTHENTICITY_RULE}`,
    );
  }

  // 4. Checklist-heavy non-article check (mostly bullet rules, no narrative prose).
  if (!input.isLead && body.length > 0) {
    const lines = body
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const bulletLines = lines.filter((l) => /^(?:[-*•]|\d+\.)\s+/.test(l)).length;
    const proseLines = lines.filter(
      (l) => !/^(?:[-*•]|\d+\.|#{1,6}\s|>|\|)/.test(l) && l.split(/\s+/).length >= 8,
    ).length;
    if (
      matchedOps.length >= 1 &&
      bulletLines >= 4 &&
      bulletLines > proseLines * 2
    ) {
      add(
        "instruction_checklist",
        "workflow_or_guideline",
        "Submission is formatted as a checklist of rules or instructions rather than a journalistic article.",
      );
    }
  }

  return {
    ok: reasons.length === 0,
    category,
    reasons,
    flags,
  };
}
