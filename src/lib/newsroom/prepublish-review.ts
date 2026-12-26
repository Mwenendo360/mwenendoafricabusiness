// Automatic pre-publication review.
//
// Every article passes through this gate before it reaches the site, no matter
// which path published it (autonomous cycle, manual publish, scheduled release
// or a revision). It repairs the mechanical faults that make a page look
// broken to a reader, and reports anything it could not fix so the newsroom
// log shows it.
//
// Deterministic and free: no AI, no network. Idempotent.

import { hasBrokenTable, normaliseMarkdownTables } from "./tables";
import { repairArticleLinks } from "./format-repair";

import {
  enforceAttribution,
  materialMediaCredits,
  unlinkLocalMedia,
  type SourceCredit,
} from "./attribution";
import { stripSourcesSection } from "./inline-links";
import { danglingAttributions, removeDanglingAttributions } from "./style-guide.server";
import { stripStructuralArtifacts, vagueSourceAttributions } from "./structure-guard";
import { ensureIntroBeforeVisuals } from "./format";
import { isOwnLink, linkTargets, ownPageKey } from "./own-links";

export type ReviewIssue = { code: string; detail: string; fixed: boolean };
export type ReviewResult = { body: string; issues: ReviewIssue[]; clean: boolean };

/**
 * Sourcing context for the review. When supplied, no externally sourced story
 * leaves the gate without crediting the publications it relied on.
 */
export type ReviewContext = { credits?: SourceCredit[] };

const PLACEHOLDER =
  /\b(lorem ipsum|tbd|tk|xxx|placeholder text|\[insert[^\]]*\]|\[object Object\]|undefined|NaN)\b/i;

// Shared with social leads so official names and spelling agree.
import { normaliseBritishSpelling } from "./editorial-text";

export function reviewArticleBody(input: string, context?: ReviewContext): ReviewResult {
  const issues: ReviewIssue[] = [];
  let body = (input ?? "").replace(/\r\n?/g, "\n");
  const before = body;

  // Structure the page renders itself (kicker, Key Highlights, In Summary)
  // must never be duplicated in the body.
  const structural = stripStructuralArtifacts(body);
  if (structural.removed.length) {
    body = structural.body;
    issues.push({
      code: "structure_artefact",
      detail: `Removed ${structural.removed.join(", ")} from the body`,
      fixed: true,
    });
  }

  // Attribution is contextual journalism, never an appendix. Remove any model-
  // generated or legacy Sources, References or Citations section before review.
  const withoutSourceBlock = stripSourcesSection(body);
  if (withoutSourceBlock !== body.trimEnd()) {
    body = withoutSourceBlock;
    issues.push({
      code: "source_block",
      detail: "Removed a standalone source or citations block",
      fixed: true,
    });
  }

  // A source-only sentence does not identify the claim it supports. Remove it
  // on every save and publishing path rather than leaving a misleading credit.
  const detachedCredits = danglingAttributions(body);
  if (detachedCredits.length) {
    body = removeDanglingAttributions(body);
    issues.push({
      code: "dangling_attribution",
      detail: `Removed ${detachedCredits.length} detached source ${detachedCredits.length === 1 ? "credit" : "credits"}`,
      fixed: true,
    });
  }

  // 1. Data tables must render as tables, never as rows of pipe characters.
  if (body.includes("|")) {
    const fixed = normaliseMarkdownTables(body);
    if (fixed !== body) {
      body = fixed;
      issues.push({ code: "table", detail: "Rebuilt a malformed data table", fixed: true });
    }
    if (hasBrokenTable(body)) {
      issues.push({
        code: "table_unfixable",
        detail: "A pipe-delimited block still will not render as a table",
        fixed: false,
      });
    }
  }

  // 2. Unclosed code fence: everything after it would render as raw code.
  const fences = (body.match(/^\s*(```|~~~)/gm) ?? []).length;
  if (fences % 2 === 1) {
    body = `${body.trimEnd()}\n\`\`\``;
    issues.push({ code: "fence", detail: "Closed an unclosed code block", fixed: true });
  }

  // 3. Leftover markdown artefacts: empty links, empty headings, stray bold.
  const artefacts = body;
  body = body
    .replace(/\[\s*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\(\s*\)/g, "$1")
    .replace(/^\s*#{1,6}\s*$/gm, "")
    .replace(/\*\*\s*\*\*/g, "");
  if (body !== artefacts) {
    issues.push({ code: "artefact", detail: "Removed empty links or headings", fixed: true });
  }

  // 4. Unbalanced bold markers would swallow the rest of a paragraph.
  body = body
    .split(/\n{2,}/)
    .map((block) =>
      (block.match(/\*\*/g) ?? []).length % 2 === 1 ? block.replace(/\*\*/g, "") : block,
    )
    .join("\n\n");
  if (body !== artefacts && !issues.some((i) => i.code === "artefact")) {
    issues.push({ code: "emphasis", detail: "Repaired unbalanced bold markers", fixed: true });
  }

  // 5. Repeated heading text reads as a duplicated section.
  const headings = (body.match(/^#{2,3}\s+.+$/gm) ?? []).map((h) =>
    h
      .replace(/^#+\s+/, "")
      .trim()
      .toLowerCase(),
  );
  const dupe = headings.find((h, i) => headings.indexOf(h) !== i);
  if (dupe)
    issues.push({
      code: "duplicate_heading",
      detail: `Section heading appears twice: "${dupe}"`,
      fixed: false,
    });

  // 6. Placeholder or debug text must never reach a reader.
  const placeholder = body.match(PLACEHOLDER);
  if (placeholder)
    issues.push({
      code: "placeholder",
      detail: `Unfinished copy: "${placeholder[0]}"`,
      fixed: false,
    });

  // 7. Raw HTML tags and stray angle-bracket URLs.
  if (/<\/?(div|span|table|tr|td|script|style)\b/i.test(body)) {
    issues.push({ code: "raw_html", detail: "Raw HTML in the article body", fixed: false });
  }

  // 8. No raw or bracketed URLs in the copy: every link carries a short,
  // relevant anchor instead.
  const linked = repairArticleLinks(body);
  if (linked !== body) {
    body = linked;
    issues.push({
      code: "raw_link",
      detail: "Turned raw URLs into short, relevant links",
      fixed: true,
    });
  }

  // 9. Final SEO check on internal links: an anchor must describe the page it
  // points to, never generic filler.
  const generic =
    /\[\s*(click here|here|read more|more|this article|this story|learn more|see more|find out more|full story|link|source|read)\s*\]\(\s*([^)\s]+)/gi;
  const weak = Array.from(body.matchAll(generic)).find((m) => isOwnLink(m[2] ?? ""));
  if (weak) {
    issues.push({
      code: "weak_anchor",
      detail: `Internal link uses generic anchor text: "${weak[1]}"`,
      fixed: false,
    });
  }

  // 9a. House rule: a local media outlet is named, never hyperlinked.
  const unlinked = unlinkLocalMedia(body);
  if (unlinked.removed) {
    body = unlinked.body;
    issues.push({
      code: "local_media_link",
      detail: `Removed ${unlinked.removed} link${unlinked.removed === 1 ? "" : "s"} to a local media outlet; the outlet stays named in the sentence`,
      fixed: true,
    });
  }

  // 9b. House rule: every story carries at least two internal links to
  // previous Mwenendo coverage.
  const internal = new Set(
    linkTargets(body)
      .map(ownPageKey)
      .filter((k): k is string => k !== null),
  );
  if (internal.size < 2) {
    issues.push({
      code: "internal_links",
      detail: `Only ${internal.size} internal link${internal.size === 1 ? "" : "s"}: every story needs at least two links to related Mwenendo coverage`,
      fixed: false,
    });
  }

  // 10. House language is British English. Safe lowercase American spellings
  // are converted automatically; capitalised forms might be official proper
  // nouns (World Health Organization, US Department of Labor) so they are
  // flagged rather than rewritten.
  const british = normaliseBritishSpelling(body);
  if (british !== body) {
    body = british;
    issues.push({
      code: "spelling",
      detail: "Converted American spellings to British English",
      fixed: true,
    });
  }
  const capitalisedAmerican = body.match(
    /\b(Organization|Recogniz\w+|Color\w*|Favor\w*|Behavior\w*|Neighbor\w*|Labor|Center\w*|Defense|Offense|Gray)\b/,
  );
  if (capitalisedAmerican) {
    issues.push({
      code: "spelling_proper_noun",
      detail: `Possible American spelling in a capitalised word, check whether it is an official name: "${capitalisedAmerican[0]}"`,
      fixed: false,
    });
  }

  // 11. Source attribution. Nothing Mwenendo did not report itself reaches a
  // reader without naming where it came from.
  const credits = context?.credits ?? [];
  if (credits.length) {
    const fix = enforceAttribution(body, credits);
    body = fix.body;
    if (fix.missing.length) {
      issues.push({
        code: "attribution_missing",
        detail: `Externally sourced material is not credited: ${fix.missing.join(", ")}`,
        fixed: false,
      });
    }
    const stillMissing = materialMediaCredits(credits).filter(
      (c) => !body.toLowerCase().includes(c.name.replace(/^the\s+/i, "").toLowerCase()),
    );
    if (stillMissing.length) {
      issues.push({
        code: "attribution_missing",
        detail: `No credit found for ${stillMissing.map((c) => c.name).join(", ")}`,
        fixed: false,
      });
    }
  }

  const vague = vagueSourceAttributions(body);
  if (vague.length) {
    issues.push({
      code: "vague_attribution",
      detail: `Replace vague source attribution (${vague.join(", ")}) with an exact named publication or primary source`,
      fixed: false,
    });
  }

  body = ensureIntroBeforeVisuals(body).replace(/\n{3,}/g, "\n\n").trim();
  if (body !== before && !issues.length) {
    issues.push({ code: "tidy", detail: "Tidied spacing", fixed: true });
  }

  return { body, issues, clean: issues.every((i) => i.fixed) };
}
