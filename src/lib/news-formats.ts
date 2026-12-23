/**
 * Newsroom format catalog — drives prompts, planning templates, UI labels,
 * and publication validation across the News workspace.
 */

import { FACT_CHECK_VERDICTS } from "@/lib/newsroom/format-label";

export type FactCheckLevel = "light" | "standard" | "strict";

export type NewsFormat = {
  slug: string;
  title: string;
  blurb: string;
  /** Ordered outline used to seed planning + draft. */
  structure: string[];
  tone: string;
  style: string;
  headline_format: string;
  /** Max headline character target. */
  headline_max: number;
  seo_tips: string[];
  length: { min: number; ideal: number; max: number };
  fact_check_level: FactCheckLevel;
  citation_required: boolean;
  /** Format-specific guard rails added to every AI generation prompt. */
  banned: string[];
};

export const NEWS_FORMATS: NewsFormat[] = [
  {
    slug: "breaking-news",
    title: "Breaking News",
    blurb: "Fast, factual alert with the essentials of a developing story.",
    structure: [
      "Lede (what + when + where)",
      "Nut graf (why it matters)",
      "Key confirmed facts",
      "Context",
      "What we still don't know / what's next",
    ],
    tone: "Urgent, neutral, declarative.",
    style: "Short sentences. No adjectives of opinion. Attribute everything.",
    headline_format: "Active voice, present tense, ≤ 70 chars. Lead with the subject.",
    headline_max: 70,
    seo_tips: [
      "Use the most-searched name of the subject in the headline",
      "Lead paragraph repeats the headline keywords",
      "Add location in the dek",
    ],
    length: { min: 120, ideal: 250, max: 450 },
    fact_check_level: "standard",
    citation_required: true,
    banned: [
      "sources say (without attribution)",
      "appears to",
      "could be",
      "speculative adjectives",
    ],
  },
  {
    slug: "news-story",
    title: "News Story",
    blurb: "Standard reported article in the inverted pyramid.",
    structure: [
      "Inverted-pyramid lede",
      "Nut graf",
      "Primary source quote",
      "Supporting facts + counter-perspective",
      "Background / timeline",
      "What's next",
    ],
    tone: "Neutral, third person.",
    style: "Attribute every claim. No first person. No opinion.",
    headline_format: "Subject-verb-object, ≤ 80 chars.",
    headline_max: 80,
    seo_tips: [
      "Front-load the primary keyword",
      "Use the canonical name (not nicknames) on first reference",
      "Add a descriptive dek (140–160 chars)",
    ],
    length: { min: 300, ideal: 600, max: 1100 },
    fact_check_level: "standard",
    citation_required: true,
    banned: ["first person", "editorializing adverbs (clearly, obviously)"],
  },
  {
    slug: "feature-story",
    title: "Feature Story",
    blurb: "Narrative-driven, human-centered reporting with scene and character.",
    structure: [
      "Scene-setting anecdote",
      "Nut graf (broader stakes)",
      "Character arc / through-line",
      "Reporting + interviews",
      "Wider context",
      "Resonant closing image",
    ],
    tone: "Warm, observational, restrained.",
    style:
      "Show with sensory detail. Quote conversationally. Let people speak before you summarize them.",
    headline_format: "Evocative phrase, ≤ 80 chars.",
    headline_max: 80,
    seo_tips: [
      "Pair the evocative headline with a literal dek",
      "Include place + person keywords in the first 100 words",
      "Use descriptive subheads every 300–400 words",
    ],
    length: { min: 900, ideal: 1600, max: 3000 },
    fact_check_level: "standard",
    citation_required: true,
    banned: [
      "clichéd openings (Imagine this…)",
      "purple prose",
      "speculative interiority not in the reporting",
    ],
  },
  {
    slug: "analysis",
    title: "Analysis",
    blurb: "Reported interpretation: what it means and why it matters.",
    structure: [
      "Hook (the development)",
      "Thesis (your read)",
      "Evidence #1 with data",
      "Evidence #2 with counterargument",
      "Limits of the analysis",
      "Implications",
    ],
    tone: "Confident, analytical, fair.",
    style:
      "Distinguish reporting from interpretation. Show the data. Acknowledge what could disprove you.",
    headline_format: "Claim or question that previews the take, ≤ 90 chars.",
    headline_max: 90,
    seo_tips: [
      "Frame the question your reader is already asking",
      "Cite primary data with named sources",
      "Add a TL;DR sentence in the first 100 words",
    ],
    length: { min: 700, ideal: 1200, max: 2200 },
    fact_check_level: "strict",
    citation_required: true,
    banned: ["bare assertion without evidence", "anonymous experts say"],
  },
  {
    slug: "explainer",
    title: "Explainer",
    blurb: "Plain-language walkthrough of a complex topic.",
    structure: [
      "What it is in one sentence",
      "Why it's in the news",
      "Background (timeline)",
      "How it works (step-by-step)",
      "Who's affected",
      "What to watch next",
    ],
    tone: "Patient, clear, jargon-free.",
    style:
      "Define every term on first use. Use lists and subheads. Concrete examples over abstractions.",
    headline_format: "Question or 'Explained:' framing, ≤ 80 chars.",
    headline_max: 80,
    seo_tips: [
      "Start the title with the topic noun",
      "Use H2 subheads phrased as questions",
      "Add a glossary block if 5+ technical terms",
    ],
    length: { min: 500, ideal: 900, max: 1600 },
    fact_check_level: "standard",
    citation_required: true,
    banned: ["assumed reader knowledge", "undefined acronyms"],
  },
  {
    slug: "interview",
    title: "Interview",
    blurb: "Q&A with a single subject, lightly edited for clarity.",
    structure: [
      "Subject intro (3–4 sentences: who, why now, what for)",
      "Q&A pairs (5–12)",
      "Closing question (what's next)",
    ],
    tone: "Curious, attentive.",
    style:
      "Mark Q: and A: clearly. Edit for clarity but preserve voice. Don't paraphrase the subject.",
    headline_format: "Subject name + revealing pull quote, ≤ 90 chars.",
    headline_max: 90,
    seo_tips: [
      "Use the subject's full name + title in the headline",
      "Pull a sharp quote into the dek",
      "Add an at-a-glance bio box",
    ],
    length: { min: 600, ideal: 1200, max: 2500 },
    fact_check_level: "standard",
    citation_required: false,
    banned: ["fabricated quotes", "merged answers without ellipsis", "leading questions"],
  },
  {
    slug: "fact-check",
    title: "Fact Check",
    blurb: "Verify a specific claim against the evidence.",
    structure: [
      "The Claim (exactly what is being checked, quoted, with who said it, where and when)",
      "The Facts (what we can verify or establish, with the evidence and sources behind it)",
      `The Verdict (${FACT_CHECK_VERDICTS.join(" / ")})`,
    ],
    tone: "Sober, methodical, transparent.",
    style:
      "Written as a fact check, never as a news report or an analysis. Three parts under their own subheadings: The Claim, The Facts, The Verdict. Quote the claim exactly. Never only debunk: for every false claim, provide the accurate, verified facts from your own research and show how they were established. End on the verdict as its own line, in one of the four set wordings, then the reason in a sentence or two.",
    headline_format:
      "Short framing phrase in capitals, then 'Fact-Checking' plus the specific claim or statement being checked and who made it, ≤ 90 chars. Never opened with a bare label.",
    headline_max: 90,
    seo_tips: [
      "Name the claim being checked in the headline",
      "Use the exact phrasing of the claim once in the body",
      "Link every source where its fact appears",
    ],
    length: { min: 400, ideal: 800, max: 1500 },
    fact_check_level: "strict",
    citation_required: true,
    banned: [
      "unverified second-hand quotes",
      "verdicts without evidence",
      "loaded language",
      "debunking a claim without providing the accurate, sourced facts",
      "news-report or analysis structure",
      "a missing verdict or any verdict wording other than the four set ones",
      "a headline, picture post or social lead that does not say what was checked",
    ],
  },
  {
    slug: "opinion",
    title: "Opinion",
    blurb: "Single-author argument from a clearly stated viewpoint.",
    structure: [
      "Hard-hitting opening line that stakes the claim",
      "Your thesis in one sentence",
      "Argument #1 with evidence",
      "Argument #2 with evidence",
      "Who benefits and who pays",
      "Strongest counterargument + your reply",
      "What must change, and who must do it",
    ],
    tone: "Direct, fearless, persuasive. A position, not a survey of views.",
    style:
      "First person allowed. Take a side in the first two sentences and defend it with named actors, figures and dates. Name the people and institutions responsible. Be provocative through evidence and consequence, never through insult. Every paragraph should advance the argument; cut anything a news report could have said.",
    headline_format:
      "Strong declarative phrase or statement that carries the argument, ≤ 80 chars. Never prefixed with 'Opinion', 'Mwenendo Opinion', 'Editorial' or any label.",
    headline_max: 80,
    seo_tips: [
      "Open on the strongest phrase in the piece, never on a label",
      "Take a clear position in the first 80 words",
      "Quote the strongest opposing view",
    ],
    length: { min: 500, ideal: 900, max: 1500 },
    fact_check_level: "standard",
    citation_required: true,
    banned: [
      "pretending to be neutral reporting",
      "ad hominem",
      "straw-man framing",
      "label prefixes in the headline ('Opinion:', 'Mwenendo Opinion:')",
      "fence-sitting",
      "restating the news without an argument",
      "closing on 'only time will tell'",
    ],
  },
  {
    slug: "editorial",
    title: "Editorial",
    blurb: "Institutional position on an issue, in the publication's voice.",
    structure: [
      "The issue, stated bluntly",
      "Our position (one sentence)",
      "The evidence behind it",
      "Who is responsible, named",
      "Counterargument addressed",
      "What must happen, by when and by whom",
    ],
    tone: "Authoritative, plural voice ('we'). Unafraid to judge.",
    style:
      "Speak for the publication. No 'I'. Reach a verdict and say it plainly. Name the institution or official who must act and set out the test they will be judged by. No hedging, no both-sides padding.",
    headline_format:
      "Strong declarative position statement, ≤ 80 chars. Never prefixed with 'Editorial', 'Opinion' or any label.",
    headline_max: 80,
    seo_tips: [
      "Lead with the position itself, never with a label",
      "Name the responsible parties in the body",
      "Tag with the policy area",
    ],
    length: { min: 500, ideal: 800, max: 1300 },
    fact_check_level: "strict",
    citation_required: true,
    banned: [
      "first-person singular",
      "speculation without evidence",
      "label prefixes in the headline ('Editorial:', 'Mwenendo Editorial:')",
      "verdict-free hand-wringing",
    ],
  },
  {
    slug: "investigative",
    title: "Investigative Report",
    blurb: "Long-form, evidence-driven exposé.",
    structure: [
      "Top-line finding",
      "How we know (methodology)",
      "The people / institutions involved",
      "Documentary evidence",
      "Their response",
      "Wider pattern",
      "What's next",
    ],
    tone: "Rigorous, restrained, transparent.",
    style:
      "Document every claim. Give targets the chance to respond. Distinguish findings from inferences.",
    headline_format: "Finding-first, ≤ 100 chars.",
    headline_max: 100,
    seo_tips: [
      "Lead with the strongest finding",
      "Add a 'How we reported this' box",
      "Link to source documents",
    ],
    length: { min: 1500, ideal: 2800, max: 5000 },
    fact_check_level: "strict",
    citation_required: true,
    banned: ["allegation without evidence", "ungranted anonymity", "speculation framed as fact"],
  },
  {
    slug: "commentary",
    title: "Commentary",
    blurb: "Reported reflection: author voice but evidence-anchored.",
    structure: [
      "A sharp, concrete opening scene or line",
      "The broader issue and the claim you are making",
      "What you've seen / reported",
      "The uncomfortable part others avoid",
      "What it means for readers' money",
      "Closing line that lands the point",
    ],
    tone: "Voice-forward, sharp, thought provoking.",
    style:
      "Let your perspective frame the reporting, not replace it. Say the thing other outlets are dancing around, and back it with a figure, a document or a named source. Cite sources for any claim of fact.",
    headline_format:
      "Strong voice-driven phrase or statement, ≤ 85 chars. Never prefixed with 'Commentary', 'Opinion' or any label.",
    headline_max: 85,
    seo_tips: [
      "Anchor the title with a concrete noun and a strong verb",
      "Never open the headline with a label",
      "Use a clear dek explaining the take",
    ],
    length: { min: 500, ideal: 900, max: 1500 },
    fact_check_level: "standard",
    citation_required: true,
    banned: [
      "bare opinion without reporting",
      "memoir without payoff",
      "label prefixes in the headline",
      "safe, obvious takes",
    ],
  },
  {
    slug: "profile",
    title: "Profile",
    blurb: "Deeply reported portrait of a single person.",
    structure: [
      "Scene with the subject",
      "Why now",
      "Origin / formative story",
      "Work / impact",
      "Tensions or contradictions",
      "Where they're headed",
    ],
    tone: "Observant, fair, curious.",
    style:
      "Show through behaviour and detail. Let other voices contradict the subject. Avoid hagiography.",
    headline_format: "Subject + revealing angle, ≤ 90 chars.",
    headline_max: 90,
    seo_tips: [
      "Use the subject's full name in headline + dek",
      "Add age, role, location in the first 150 words",
      "Include a bio box for SEO context",
    ],
    length: { min: 1000, ideal: 1800, max: 3500 },
    fact_check_level: "standard",
    citation_required: true,
    banned: ["unattributed admiring claims", "single-source profile"],
  },
  {
    slug: "listicle",
    title: "Listicle",
    blurb: "A numbered list where every item earns its place with reporting.",
    structure: [
      "Lede (what the list is and why now)",
      "Numbered items (5–10), each with a bold subhead, the fact, and why it matters",
      "Closing takeaway (what to watch)",
    ],
    tone: "Brisk, useful, plain.",
    style:
      "Every item needs a verifiable fact or figure, not filler. Order by importance unless the list is explicitly ranked. Follow the inverted pyramid: the most important item comes first.",
    headline_format:
      "Number + concrete promise, ≤ 80 chars (e.g. '7 Kenyan startups that raised funding this year').",
    headline_max: 80,
    seo_tips: [
      "Put the number and topic keyword in the headline",
      "Use a numbered H2 or bold subhead for every item",
      "State the selection criteria in the first 100 words",
    ],
    length: { min: 500, ideal: 900, max: 1600 },
    fact_check_level: "standard",
    citation_required: true,
    banned: [
      "filler items with no fact or figure",
      "vague praise (amazing, incredible)",
      "list padding to hit a round number",
      "clickbait numbering without substance",
    ],
  },
  {
    slug: "review",
    title: "Review",
    blurb: "Critical assessment of a work, product, or event.",
    structure: [
      "The verdict in one sentence",
      "What it is",
      "What works (with specifics)",
      "What doesn't (with specifics)",
      "Comparison / context",
      "Recommendation",
    ],
    tone: "Confident, specific, fair.",
    style: "Show, don't rate. Cite concrete moments. Disclose any conflict of interest.",
    headline_format: "Title of the work + angle, ≤ 80 chars.",
    headline_max: 80,
    seo_tips: [
      "Include the work's exact name in headline",
      "State the verdict in the first 80 words",
      "Add structured rating when relevant",
    ],
    length: { min: 500, ideal: 900, max: 1500 },
    fact_check_level: "light",
    citation_required: false,
    banned: ["vague praise (amazing, incredible)", "verdict without evidence"],
  },
];

export const NEWS_FORMAT_MAP: Record<string, NewsFormat> = Object.fromEntries(
  NEWS_FORMATS.map((f) => [f.slug, f]),
);

export function getFormat(slug: string | null | undefined): NewsFormat {
  return (slug && NEWS_FORMAT_MAP[slug]) || NEWS_FORMAT_MAP["news-story"];
}

/**
 * Format-specific directive injected into every newsroom AI prompt.
 */
export function getFormatGuidance(slug: string): string {
  const f = getFormat(slug);
  return [
    `FORMAT: ${f.title} — ${f.blurb}`,
    `STRUCTURE: ${f.structure.join(" → ")}.`,
    `TONE: ${f.tone}`,
    `STYLE: ${f.style}`,
    `HEADLINE: ${f.headline_format} (max ${f.headline_max} chars)`,
    `LENGTH TARGET: ~${f.length.ideal} words (min ${f.length.min}, max ${f.length.max}).`,
    `FACT-CHECK LEVEL: ${f.fact_check_level}. Citations ${f.citation_required ? "REQUIRED" : "optional but encouraged"}.`,
    `SEO: ${f.seo_tips.join("; ")}.`,
    `FORBIDDEN: ${f.banned.join("; ")}.`,
  ].join("\n");
}
