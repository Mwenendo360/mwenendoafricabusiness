// Editorial placement taxonomy shared by the publish UI, the AI recommender,
// and the news homepage. Pure constants — safe to import from client + server.

export const CONTENT_TYPES = [
  {
    value: "breaking",
    label: "Breaking News",
    section: "Breaking News",
    hint: "Time-critical, developing story",
  },
  {
    value: "main_story",
    label: "Main Story",
    section: "Homepage Main Story",
    hint: "The day's lead article",
  },
  {
    value: "top_story",
    label: "Top Story",
    section: "Top Stories",
    hint: "High-priority hard news",
  },
  {
    value: "feature",
    label: "Feature Story",
    section: "Features",
    hint: "Long-form, narrative driven",
  },
  {
    value: "analysis",
    label: "Analysis",
    section: "Analysis",
    hint: "Context, data, interpretation",
  },
  {
    value: "explainer",
    label: "Explainer",
    section: "Explainers",
    hint: "Background, how it works",
  },
  {
    value: "interview",
    label: "Interview",
    section: "Interviews",
    hint: "Q&A or profile of a person",
  },
  { value: "opinion", label: "Opinion", section: "Opinion", hint: "Columns and op-eds" },
  { value: "editorial", label: "Editorial", section: "Editorial", hint: "Newsroom's stance" },
  {
    value: "fact_check",
    label: "Fact Check",
    section: "Fact Checks",
    hint: "Verification of a claim",
  },
  { value: "blog", label: "Blog Post", section: "Blog", hint: "Long-form, evergreen, editorial" },
  {
    value: "video",
    label: "Video",
    section: "Video",
    hint: "Video-led story with cover and player",
  },
  { value: "audio", label: "Audio", section: "Audio", hint: "Podcast or audio-led story" },
  {
    value: "standard",
    label: "Standard Article",
    section: "General",
    hint: "Regular news article",
  },
] as const;
export type ContentTypeValue = (typeof CONTENT_TYPES)[number]["value"];

export const PLACEMENTS = [
  {
    value: "main",
    label: "Main Story",
    desc: "The single hero slot on the homepage",
    exclusive: true,
  },
  {
    value: "breaking_banner",
    label: "Breaking News Banner",
    desc: "Top-of-page red banner",
    exclusive: true,
  },
  { value: "top", label: "Top Story", desc: "Top Stories grid", exclusive: false },
  {
    value: "featured",
    label: "Featured Story",
    desc: "Center column featured rail",
    exclusive: false,
  },
  { value: "trending", label: "Trending", desc: "Most-read / trending rail", exclusive: false },
  {
    value: "editors_pick",
    label: "Editor's Pick",
    desc: "Hand-picked editorial highlight",
    exclusive: false,
  },
  {
    value: "category_lead",
    label: "Category Lead",
    desc: "Lead of its topic row",
    exclusive: false,
  },
  { value: "world", label: "World News", desc: "World News shelf", exclusive: false },
  {
    value: "standard",
    label: "Standard Listing",
    desc: "Appears in the regular feed",
    exclusive: false,
  },
] as const;
export type PlacementValue = (typeof PLACEMENTS)[number]["value"];

export const PRIORITY_LEVELS = [
  { value: 1, label: "Low" },
  { value: 2, label: "Normal" },
  { value: 3, label: "Standard" },
  { value: 4, label: "High" },
  { value: 5, label: "Urgent" },
] as const;

export const VISIBILITY_OPTIONS = [
  { value: "public", label: "Public", desc: "Visible to everyone" },
  { value: "members", label: "Members only", desc: "Requires sign-in" },
  { value: "unlisted", label: "Unlisted", desc: "Reachable only by direct link" },
] as const;
export type VisibilityValue = (typeof VISIBILITY_OPTIONS)[number]["value"];

// Default placements that an editor would expect for each content type.
export const DEFAULT_PLACEMENTS: Record<ContentTypeValue, PlacementValue[]> = {
  breaking: ["breaking_banner", "top"],
  main_story: ["main", "top"],
  top_story: ["top"],
  feature: ["featured", "category_lead"],
  analysis: ["featured"],
  explainer: ["standard"],
  interview: ["featured"],
  opinion: ["editors_pick"],
  editorial: ["editors_pick"],
  fact_check: ["standard"],
  blog: ["standard"],
  video: ["featured", "standard"],
  audio: ["standard"],
  standard: ["standard"],
};

// Content types that imply the article should also appear on the Blog surface.
export const BLOG_SURFACE_TYPES: ContentTypeValue[] = ["blog"];

export function defaultPriorityFor(t: ContentTypeValue): number {
  if (t === "breaking") return 5;
  if (t === "main_story") return 5;
  if (t === "top_story") return 4;
  if (t === "feature" || t === "analysis" || t === "interview" || t === "editorial") return 4;
  return 3;
}

// ── Section (where a story sits) and Format (what kind of story it is) ──────
// Two strictly separate dimensions. Section drives placements and priority;
// Format is stored in news_posts.content_type.
export const STORY_SECTIONS = [
  {
    value: "breaking",
    label: "Breaking News",
    placements: ["breaking_banner", "top"],
    priority: 5,
  },
  { value: "world", label: "World News", placements: ["world", "standard"], priority: 3 },
  { value: "top_story", label: "Top Story", placements: ["top"], priority: 4 },
  { value: "main_story", label: "Main Story", placements: ["main", "top"], priority: 5 },
  { value: "featured", label: "Featured", placements: ["featured"], priority: 4 },
  { value: "standard", label: "Regular / Standard", placements: ["standard"], priority: 3 },
] as const;
export type StorySectionValue = (typeof STORY_SECTIONS)[number]["value"];

export const EDITORIAL_FORMATS = [
  { value: "news_story", label: "News Story" },
  { value: "feature", label: "Feature Story" },
  { value: "explainer", label: "Explainer" },
  { value: "opinion", label: "Opinion" },
  { value: "editorial", label: "Editorial" },
  { value: "commentary", label: "Commentary" },
  { value: "fact_check", label: "Fact Check" },
  { value: "listicle", label: "Listicle" },
  { value: "review", label: "Review" },
  { value: "interview", label: "Interview" },
] as const;
export type EditorialFormatValue = (typeof EDITORIAL_FORMATS)[number]["value"];

/** Section for a stored story, reading placements first, then legacy content types. */
export function sectionFromStored(
  contentType?: string | null,
  placements?: string[] | null,
): StorySectionValue {
  const p = placements ?? [];
  if (p.includes("breaking_banner") || contentType === "breaking") return "breaking";
  if (p.includes("main") || contentType === "main_story") return "main_story";
  if (p.includes("world")) return "world";
  if (p.includes("top") || contentType === "top_story") return "top_story";
  if (p.includes("featured")) return "featured";
  return "standard";
}

/** Format for a stored story; legacy section-like content types become News Story. */
export function formatFromStored(contentType?: string | null): EditorialFormatValue {
  const ct = String(contentType ?? "").replace(/-/g, "_");
  if (ct === "fact_check" || ct === "factcheck") return "fact_check";
  if (ct === "analysis") return "commentary";
  const hit = EDITORIAL_FORMATS.find((f) => f.value === ct);
  return hit ? hit.value : "news_story";
}

/** The six pillars a story may be filed under. Exactly one per story. */
export const PILLAR_SLUGS = [
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
] as const;
