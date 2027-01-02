// Mwenendo — deterministic editorial standards.
//
// Manual mode is credit-free, never quality-free. Every check below is plain
// application logic: no AI, no network, safe on the client and on the server.
// The same standards apply to an article written by hand and one written with
// AI assistance, so the publishing bar never moves with the credit balance.

import { isDefaultPlaceholderImage } from "./picture-checklist";
import { allowsQuestionHeadline, formatHeadlineIssues, labelledFormat } from "./format-label";
import { missingTaxonomyFields, TAXONOMY_FIELD_LABEL, type TaxonomyRow } from "./taxonomy-gate";
import { isOwnLink, linkTargets } from "./own-links";
import {
  MIN_ARTICLE_PARAGRAPHS,
  MIN_ARTICLE_WORDS,
  articleWordCount,
  highlightsCiteSource,
  introCitesSource,
  MIN_PARAGRAPHS_PER_SUBHEADING,
  oversizedSubheadings,
  thinSubheadingSections,
  proseParagraphCount,
  vagueSourceAttributions,
  visualBeforeIntroOrPara2,
} from "./structure-guard";
import { checkContentAuthenticity } from "./content-authenticity";
import { assessSourceLinks } from "./attribution";

export type StandardLevel = "blocking" | "advisory";

export type StandardCheck = {
  id: string;
  label: string;
  level: StandardLevel;
  ok: boolean;
  detail: string;
};

export type ArticleForReview = {
  title?: string | null;
  excerpt?: string | null;
  body?: string | null;
  imageUrl?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  /** The format the piece is filed as: Fact Check and Opinion have their own headline standard. */
  contentType?: string | null;
} & TaxonomyRow;

export type StandardsReport = {
  ok: boolean;
  checks: StandardCheck[];
  blocking: string[];
  advisory: string[];
};

const QUESTION_WORDS = ["why", "how", "what", "when", "where", "who", "which", "whose"];

/** Headline jargon a general reader should not have to decode. */
const HEADLINE_JARGON = [
  "liquidity",
  "capital flight",
  "market capitalisation",
  "market capitalization",
  "monetary policy",
  "disinflation",
  "fiscal consolidation",
  "deleveraging",
  "price discovery",
  "yield curve",
  "foreign exits",
  "headwinds",
  "tailwinds",
  "ebitda",
  "arbitrage",
  "quantitative easing",
  "basis points",
  "leverage ratio",
];

const AMERICANISMS: Array<[RegExp, string]> = [
  [/\borganiz(e|ed|ing|ation)\b/i, "organise"],
  [/\bcolor\b/i, "colour"],
  [/\blabor\b/i, "labour"],
  [/\bcenter\b/i, "centre"],
  [/\bprogram\b/i, "programme"],
  [/\bdefense\b/i, "defence"],
  [/\banaliz|analyz(e|ed|ing)\b/i, "analyse"],
];

function words(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function paragraphsOf(body: string): string[] {
  return body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(
      (p) => p && !p.startsWith("#") && !p.startsWith(">") && !/^[-*]\s/.test(p) && !/^!\[/.test(p),
    );
}

function check(c: StandardCheck): StandardCheck {
  return c;
}

/**
 * Full editorial and publishing review. Blocking checks stop publication;
 * advisory ones are shown to the desk but never hold an article.
 */
export function reviewEditorialStandards(article: ArticleForReview): StandardsReport {
  const title = (article.title ?? "").trim();
  const body = (article.body ?? "").trim();
  const excerpt = (article.excerpt ?? "").trim();
  const paras = paragraphsOf(body);
  const bodyWords = articleWordCount(body);
  const proseCount = proseParagraphCount(body);
  const checks: StandardCheck[] = [];

  // ── Content authenticity (never publish prompts or newsroom machinery) ──
  const authenticity = checkContentAuthenticity({
    title,
    excerpt,
    body,
    requireHeadline: true,
  });
  checks.push(
    check({
      id: "authenticity",
      label: "Genuine journalistic content",
      level: "blocking",
      ok: authenticity.ok,
      detail: authenticity.ok
        ? "Reads as genuine journalism with a clear subject and editorial purpose."
        : authenticity.reasons[0],
    }),
  );

  // ── Headline ────────────────────────────────────────────────────────────
  const headlineWords = words(title);
  const lowerTitle = title.toLowerCase();
  const jargon = HEADLINE_JARGON.filter((j) => lowerTitle.includes(j));
  // A fact-check may open on an inquiry and an opinion piece may put a debate.
  const startsWithQuestionWord =
    !allowsQuestionHeadline(article.contentType) &&
    QUESTION_WORDS.includes(lowerTitle.split(/\s+/)[0] ?? "");
  const headlineIssues: string[] = [];
  if (!title) headlineIssues.push("the headline is empty");
  else {
    if (headlineWords < 8) headlineIssues.push("it is shorter than the guide's 8 words");
    if (headlineWords > 16) headlineIssues.push("it runs past the guide's 16 words");
    if (
      !/\b[A-Z][a-z]+|\b[A-Z]{2,}\b/.test(title.split(/\s+/).slice(1).join(" ")) &&
      !/^[A-Z]{2,}\b/.test(title)
    )
      headlineIssues.push("it names no actor (person, company, institution or place)");
    if (startsWithQuestionWord) headlineIssues.push(`it opens with "${title.split(/\s+/)[0]}"`);
    if (jargon.length) headlineIssues.push(`it uses jargon (${jargon.join(", ")})`);
    if (title.includes("—")) headlineIssues.push("it contains an em dash");
    if (title === title.toUpperCase() && headlineWords > 2)
      headlineIssues.push("it is in capitals");
  }
  checks.push(
    check({
      id: "headline",
      label: "Headline quality",
      level: "blocking",
      ok: headlineIssues.length === 0,
      detail: headlineIssues.length
        ? `Rewrite the headline: ${headlineIssues.join("; ")}.`
        : "Plain, complete and the right length.",
    }),
  );

  // Fact Check and Opinion pieces name what they are in the headline itself.
  if (labelledFormat(article.contentType)) {
    const formatIssues = title ? formatHeadlineIssues(title, article.contentType) : [];
    checks.push(
      check({
        id: "format-label",
        label:
          labelledFormat(article.contentType) === "fact_check"
            ? "Fact Check named in the headline"
            : "Opinion signalled in the headline",
        level: "advisory",
        ok: formatIssues.length === 0,
        detail: formatIssues[0] ?? "The headline says what the piece is without a bare label.",
      }),
    );
  }

  // ── Standfirst ──────────────────────────────────────────────────────────
  checks.push(
    check({
      id: "standfirst",
      label: "Standfirst",
      level: "advisory",
      ok: !!excerpt && words(excerpt) <= 70,
      detail: !excerpt
        ? "Add a standfirst of up to 70 words."
        : words(excerpt) > 70
          ? "Trim the standfirst to 70 words or fewer."
          : "Present and within length.",
    }),
  );

  // ── Body and structure ──────────────────────────────────────────────────
  checks.push(
    check({
      id: "body",
      label: "Article body",
      level: "blocking",
      ok: bodyWords >= MIN_ARTICLE_WORDS,
      detail:
        bodyWords >= MIN_ARTICLE_WORDS
          ? `${bodyWords} words.`
          : `The article is only ${bodyWords} words; write at least ${MIN_ARTICLE_WORDS} words with verified background and context before publishing.`,
    }),
  );

  checks.push(
    check({
      id: "background-context",
      label: "Background and context",
      level: "blocking",
      ok: proseCount >= MIN_ARTICLE_PARAGRAPHS,
      detail:
        proseCount >= MIN_ARTICLE_PARAGRAPHS
          ? `${proseCount} prose paragraphs.`
          : `Add background and context: only ${proseCount} prose paragraph${proseCount === 1 ? "" : "s"} found (minimum ${MIN_ARTICLE_PARAGRAPHS} covering the lead, supporting evidence and context).`,
    }),
  );

  const subheads = (body.match(/^##\s+\S/gm) ?? []).length;
  const subheadsNeeded = bodyWords > 400 ? Math.max(1, Math.floor(bodyWords / 300) - 1) : 0;
  checks.push(
    check({
      id: "subheads",
      label: "Subheadings",
      level: bodyWords > 700 ? "blocking" : "advisory",
      ok: subheads >= subheadsNeeded,
      detail:
        subheads >= subheadsNeeded
          ? subheadsNeeded === 0
            ? "Short enough to run without subheads."
            : `${subheads} subheadings.`
          : `Add subheadings: ${subheads} used, about ${subheadsNeeded} needed for ${bodyWords} words.`,
    }),
  );

  const longSubs = oversizedSubheadings(body, 4);
  checks.push(
    check({
      id: "subhead-length",
      label: "Short subheadings",
      level: "blocking",
      ok: longSubs.length === 0,
      detail:
        longSubs.length === 0
          ? "Every subheading is four words or fewer."
          : `Keep subheadings to four words or fewer: ${longSubs.slice(0, 3).join("; ")}.`,
    }),
  );

  const thinSubs = thinSubheadingSections(body, MIN_PARAGRAPHS_PER_SUBHEADING);
  checks.push(
    check({
      id: "subhead-paragraphs",
      label: "Section depth under subheadings",
      level: "blocking",
      ok: thinSubs.length === 0,
      detail:
        thinSubs.length === 0
          ? `Every subheading has at least ${MIN_PARAGRAPHS_PER_SUBHEADING} prose paragraphs.`
          : `Write at least ${MIN_PARAGRAPHS_PER_SUBHEADING} prose paragraphs after every subheading: ${thinSubs
              .slice(0, 3)
              .map((s) => `"${s.heading}" (${s.paragraphs})`)
              .join(", ")}.`,
    }),
  );

  const earlyVisuals = visualBeforeIntroOrPara2(body);
  checks.push(
    check({
      id: "early-visuals",
      label: "Introduction before visuals",
      level: "blocking",
      ok: !earlyVisuals,
      detail: earlyVisuals
        ? "Move tables, charts and infographics below the introduction and second paragraph."
        : "Introduction precedes tables, charts and infographics.",
    }),
  );

  const longParas = paras.filter((p) => words(p) > 90).length;
  checks.push(
    check({
      id: "paragraphs",
      label: "Paragraph spacing",
      level: "advisory",
      ok: paras.length > 0 && longParas === 0,
      detail: !paras.length
        ? "Separate paragraphs with a blank line."
        : longParas
          ? `${longParas} paragraph${longParas > 1 ? "s run" : " runs"} past 90 words. Break them up.`
          : "Short, well-spaced paragraphs.",
    }),
  );

  const boldParas = paras.filter(
    (p) =>
      /^\*\*[^*]+\*\*$/.test(p) ||
      (p.replace(/[^*]/g, "").length >= 4 &&
        (p.match(/\*\*[^*]+\*\*/g) ?? []).join("").length > p.length * 0.6),
  ).length;
  checks.push(
    check({
      id: "bold",
      label: "No paragraphs in bold",
      level: "blocking",
      ok: boldParas === 0,
      detail: boldParas
        ? `${boldParas} paragraph${boldParas > 1 ? "s are" : " is"} set entirely in bold. Use plain text.`
        : "Emphasis used sparingly.",
    }),
  );

  checks.push(
    check({
      id: "punctuation",
      label: "House punctuation",
      level: "blocking",
      ok: !body.includes("—"),
      detail: body.includes("—")
        ? "Remove the em dash; use a comma, colon, semicolon or full stop."
        : "No em dashes.",
    }),
  );

  const american = AMERICANISMS.filter(([re]) => re.test(body)).map(([, fix]) => fix);
  checks.push(
    check({
      id: "british",
      label: "British English",
      level: "advisory",
      ok: american.length === 0,
      detail: american.length
        ? `American spellings found. Use ${american.join(", ")}.`
        : "British spelling throughout.",
    }),
  );

  const jargonPatterns: Array<[RegExp, string]> = [
    [/\bmonetary policy stance\b/i, "monetary policy stance"],
    [/\bdisinflation(?:ary)? pressures?\b/i, "disinflationary pressures"],
    [/\bfiscal consolidation\b/i, "fiscal consolidation"],
    [/\bmacroeconomic headwinds?\b/i, "macroeconomic headwinds"],
    [/\bliquidity (?:constraints?|crunch)\b/i, "liquidity constraints"],
    [/\byield curve\b/i, "yield curve"],
    [/\bprice discovery\b/i, "price discovery"],
    [/\bmarket capitali[sz]ation\b/i, "market capitalisation"],
    [/\bdeleverag(?:e|es|ed|ing)\b/i, "deleveraging"],
    [/\baggregate demand\b/i, "aggregate demand"],
  ];
  const bodyJargonHits = jargonPatterns.filter(([re]) => re.test(body)).map(([, label]) => label);
  checks.push(
    check({
      id: "body-jargon",
      label: "Common-person language",
      level: "advisory",
      ok: bodyJargonHits.length < 2,
      detail:
        bodyJargonHits.length >= 2
          ? `Replace specialist finance jargon (${bodyJargonHits.slice(0, 3).join(", ")}) with everyday English a general reader understands.`
          : "Written in accessible everyday English.",
    }),
  );

  // ── Sourcing ────────────────────────────────────────────────────────────
  const inlineLinks = (body.match(/\[[^\]]+\]\((https?:[^)]+)\)/g) ?? []).length;
  const attributionPhrases =
    /\b(according to|said|told|reported|noted|citing|cited|show|shows|showed|revealed|announced|confirmed|warned|argued|estimated|projected|wrote|data from|figures from|filings|budget papers|records from|in a statement)\b/i.test(
      body,
    );
  const danglingAttributions =
    body.match(
      /(?:^|(?<=[.!?]\s))(?:According to|As reported by|As indicated by|Per)\s+(?:\[[^\]]+\]\([^)]*\)|[A-Z][A-Za-z .&'-]{2,60})\.\s*/gm,
    ) ?? [];
  checks.push(
    check({
      id: "sources",
      label: "Source attribution",
      level: "blocking",
      ok: inlineLinks > 0 && attributionPhrases,
      detail:
        inlineLinks > 0 && attributionPhrases
          ? `${inlineLinks} linked source${inlineLinks === 1 ? "" : "s"} in the body.`
          : "Attribute the information in the body and link the source on the phrase it supports.",
    }),
  );

  checks.push(
    check({
      id: "attribution-placement",
      label: "Attribution placement",
      level: "blocking",
      ok: danglingAttributions.length === 0,
      detail: danglingAttributions.length
        ? `Attach ${danglingAttributions.length === 1 ? "this source" : "these sources"} to the sentence carrying the fact, or remove the credit if it supports no specific claim.`
        : "Every source is attached to the fact it supports.",
    }),
  );

  const vagueSources = vagueSourceAttributions(`${excerpt}\n\n${body}`);
  checks.push(
    check({
      id: "vague-sources",
      label: "Exact named sources",
      level: "blocking",
      ok: vagueSources.length === 0,
      detail:
        vagueSources.length === 0
          ? "Sources named specifically without vague or aggregator credits."
          : `Replace vague source attribution (${vagueSources.join(", ")}) with the exact publication, institution or official source.`,
    }),
  );

  const introAttribution = highlightsCiteSource(excerpt) || introCitesSource(body);
  checks.push(
    check({
      id: "intro-attribution",
      label: "Attribution from paragraph two",
      level: "blocking",
      ok: !introAttribution,
      detail: introAttribution
        ? "Never mention or attribute sources in Key Highlights or the introduction; begin attribution from the second paragraph onward."
        : "Key Highlights and introduction are free of source attribution.",
    }),
  );

  const sourceAudit = assessSourceLinks(body);
  checks.push(
    check({
      id: "no-aggregator-links",
      label: "No aggregator or redirect links",
      level: "blocking",
      ok: sourceAudit.aggregatorLinks.length === 0,
      detail:
        sourceAudit.aggregatorLinks.length === 0
          ? "No news aggregator or shortener links used."
          : `Replace aggregator/redirect link(s) (${sourceAudit.aggregatorLinks.slice(0, 2).join(", ")}) with direct links to the original source material.`,
    }),
  );

  checks.push(
    check({
      id: "primary-source-priority",
      label: "Primary-source priority",
      level: "advisory",
      ok: !sourceAudit.secondaryOnly,
      detail: sourceAudit.hasPrimary
        ? `${sourceAudit.primaryLinks.length} direct primary or official source link${sourceAudit.primaryLinks.length === 1 ? "" : "s"} cited.`
        : sourceAudit.secondaryOnly
          ? "Only secondary media outlets are linked. Verify whether the original statement, press release, report or verified account can be cited directly instead."
          : "Link the original primary source where available.",
    }),
  );

  if (sourceAudit.nonSpecificLinks.length > 0) {
    checks.push(
      check({
        id: "direct-source-urls",
        label: "Direct source document links",
        level: "advisory",
        ok: false,
        detail: `Link directly to the exact report, statement or article rather than a homepage or section index (${sourceAudit.nonSpecificLinks.slice(0, 2).join(", ")}).`,
      }),
    );
  }

  const allLinks = linkTargets(body);
  const internal = allLinks.filter(isOwnLink).length;
  const external = allLinks.length - internal;
  const linkIssues: string[] = [];
  if (external < 1) linkIssues.push("link the primary source on its name inside the sentence");
  checks.push(
    check({
      id: "links",
      label: "Source and optional internal links",
      level: "blocking",
      ok: linkIssues.length === 0,
      detail: linkIssues.length
        ? `Linking rules: ${linkIssues.join("; ")}.`
        : `${external} external and ${internal} internal link${internal === 1 ? "" : "s"}.`,
    }),
  );

  const sourceBlock = /^#{1,3}\s*(sources|references)\b/im.test(body);
  checks.push(
    check({
      id: "no-source-block",
      label: "No sources list at the end",
      level: "blocking",
      ok: !sourceBlock,
      detail: sourceBlock
        ? "Remove the sources list; attribution belongs inside the sentences."
        : "Attribution sits in the body.",
    }),
  );

  // ── Image ───────────────────────────────────────────────────────────────
  checks.push(
    check({
      id: "image",
      label: "Article image",
      level: "blocking",
      ok: !!(article.imageUrl ?? "").trim() && !isDefaultPlaceholderImage(article.imageUrl),
      detail: !(article.imageUrl ?? "").trim()
        ? "Upload or build a preview image before publishing."
        : isDefaultPlaceholderImage(article.imageUrl)
          ? "The Mwenendo brand card is never a preview image. Use a picture of the story's subject."
          : "Preview image set.",
    }),
  );

  // ── Taxonomy ────────────────────────────────────────────────────────────
  const missing = missingTaxonomyFields(article);
  checks.push(
    check({
      id: "taxonomy",
      label: "Category, Subcategory, Section, Sector",
      level: "blocking",
      ok: missing.length === 0,
      detail: missing.length
        ? `Still to assign: ${missing.map((m) => TAXONOMY_FIELD_LABEL[m]).join(", ")}.`
        : "Fully classified.",
    }),
  );

  // ── SEO ─────────────────────────────────────────────────────────────────
  const seoTitle = (article.seoTitle ?? title).trim();
  const seoDesc = (article.seoDescription ?? excerpt).trim();
  const seoIssues: string[] = [];
  if (!seoTitle) seoIssues.push("no search title");
  else if (seoTitle.length > 65) seoIssues.push("the search title runs past 65 characters");
  if (!seoDesc) seoIssues.push("no search description");
  else if (seoDesc.length > 165) seoIssues.push("the search description runs past 165 characters");
  checks.push(
    check({
      id: "seo",
      label: "Search listing",
      level: "advisory",
      ok: seoIssues.length === 0,
      detail: seoIssues.length
        ? `Tidy the search listing: ${seoIssues.join("; ")}.`
        : "Search title and description fit.",
    }),
  );

  const blocking = checks.filter((c) => c.level === "blocking" && !c.ok).map((c) => c.detail);
  const advisory = checks.filter((c) => c.level === "advisory" && !c.ok).map((c) => c.detail);
  return { ok: blocking.length === 0, checks, blocking, advisory };
}

/** Throwing variant for publishing paths. */
export function requireEditorialStandards(article: ArticleForReview): StandardsReport {
  const report = reviewEditorialStandards(article);
  if (!report.ok) {
    throw new Error(
      `Publication blocked by the Mwenendo editorial standards. ${report.blocking.join(" ")}`,
    );
  }
  return report;
}
