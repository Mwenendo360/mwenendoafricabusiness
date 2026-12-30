import {
  DEFAULT_AI_COST as DEFAULT_AI_COST_VALUES,
  type AiCostConfig as AiCostConfigType,
} from "./ai-cost";
// Shared (client-safe) types + defaults for the Autonomous Newsroom.
// The engine and the Command Centre UI both read from here.

// Mwenendo is a business, economy and markets platform. Discovery only ever
// hunts for stories inside these beats.
export const NEWSROOM_TOPICS = [
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
] as const;

export const FRESHNESS_WINDOWS = [
  { value: "1h", label: "Last hour", hours: 1 },
  { value: "3h", label: "Last 3 hours", hours: 3 },
  { value: "6h", label: "Last 6 hours", hours: 6 },
  { value: "12h", label: "Last 12 hours", hours: 12 },
  { value: "24h", label: "Last 24 hours", hours: 24 },
  { value: "7d", label: "Last week", hours: 168 },
] as const;

export const DISCOVERY_INTERVALS = [
  { value: 1, label: "Every minute" },
  { value: 2, label: "Every 2 minutes" },
  { value: 5, label: "Every 5 minutes" },
  { value: 10, label: "Every 10 minutes" },
  { value: 15, label: "Every 15 minutes" },
  { value: 30, label: "Every 30 minutes" },
  { value: 60, label: "Hourly" },
  { value: 180, label: "Every 3 hours" },
  { value: 360, label: "Every 6 hours" },
  { value: 720, label: "Twice a day" },
  { value: 1440, label: "Daily" },
] as const;

export const REVIEW_HOLD_OPTIONS = [
  { value: 60, label: "60 seconds" },
  { value: 180, label: "3 minutes" },
  { value: 600, label: "10 minutes" },
  { value: 1800, label: "30 minutes" },
  { value: 0, label: "No hold (immediate)" },
  { value: -1, label: "Hold until an editor acts" },
] as const;

/** How long a lead may stay in an in-progress stage (research → publish)
 *  before the engine force-clears it. Admin-adjustable. */
export const LEAD_SLA_OPTIONS = [
  { value: 1, label: "1 minute" },
  { value: 2, label: "2 minutes" },
  { value: 3, label: "3 minutes" },
  { value: 5, label: "5 minutes" },
  { value: 10, label: "10 minutes" },
  { value: 30, label: "30 minutes" },
] as const;

export const HIGH_RISK_CATEGORIES = [
  { id: "elections", label: "Elections & sensitive political claims" },
  { id: "crime", label: "Allegations of criminal wrongdoing" },
  { id: "death", label: "Deaths / casualties not officially confirmed" },
  { id: "health_emergency", label: "Public health emergencies" },
  { id: "financial_advice", label: "Financial or investment claims" },
  { id: "legal", label: "Legal allegations & court matters" },
  { id: "single_source", label: "Breaking story from a single source" },
  { id: "minors", label: "Stories involving minors" },
  { id: "defamation", label: "Potentially defamatory claims" },
  { id: "source_conflict", label: "Credible sources significantly disagree" },
] as const;

export const LANGUAGE_STYLES = [
  { value: "british", label: "British English" },
  { value: "american", label: "American English" },
] as const;

export type NewsroomConfig = {
  discovery_interval_minutes: number;
  freshness: (typeof FRESHNESS_WINDOWS)[number]["value"];
  topics: string[];
  regions: string[];
  /** Confidence thresholds (0-100). */
  auto_publish_min: number;
  conditional_publish_min: number;
  human_review_min: number;
  high_risk_categories: string[];
  require_min_independent_sources: number;
  max_leads_per_discovery: number;
  language_style: string;
  writing_style: string;
  default_format: string;
  allow_opinion: boolean;
  monitor_hours: number;
  correction_policy: "auto_update" | "flag_only";
  notify_on: string[];
  publisher_user_id: string | null;
  /** Seconds a fresh lead waits in the Review Queue before auto-advancing.
   *  0 = advance immediately, -1 = hold until an editor acts. */
  review_hold_seconds: number;
  /** Minutes a lead may spend in research/writing/verification before the
   *  engine force-clears it (publish, requeue once, or retire). */
  lead_sla_minutes: number;
  /** Target number of new leads the engine tries to produce per cycle. */
  min_leads_per_cycle: number;
  /** Leads researched/written/published per cycle. */
  max_leads_per_cycle: number;
  /** Feed past editorial decisions back into triage + writing. */
  learning_enabled: boolean;
  /** Who writes the articles. "agent" = the connected Mwenendo Media agent
   *  pulls the task and files the finished draft without spending AI credits.
   *  "internal" = the built-in AI writer drafts it (spends credits). */
  writer_mode: "agent" | "internal";
  /** Who makes the pictures. "agent" = reuse first, then the connected agent's
   *  visual queue. Paid generation stays manual, from the editor's desk. */
  image_mode: "agent" | "internal";
  /** Who triages and curates leads. "agent" = background triage runs on free
   *  deterministic rules and the connected Mwenendo Media agent makes the
   *  editorial judgement through the triage tools without spending AI credits.
   *  "internal" = the built-in AI triage runs in the background (spends credits). */
  triage_mode: "agent" | "internal";

  /** Local (Kenya) news balance: at least N of every D published articles. */
  local_quota_num: number;
  local_quota_den: number;
  /** Rotate under-covered topics to the front of the queue. */
  topic_coverage_enabled: boolean;
  /** Automated social distribution (Buffer → Facebook / X / LinkedIn). */
  autopost: AutoPostConfig;
  /** WhatsApp distribution layer, independent of the Buffer social pipeline. */
  whatsapp: WhatsAppConfig;

  /** Analytics-driven real-time intelligence + follow-up engine. */
  intelligence: IntelligenceConfig;
  /** Wide-net discovery engine tuning. */
  discovery: DiscoveryConfig;

  /** Operating model for the autonomous engine.
   *  "followups_only", the engine never discovers new stories: it builds on
   *  already-published Mwenendo coverage (monitoring, updates, follow-ups,
   *  analysis). "evergreen_only", humans direct news and the engine only
   *  commissions explainers/guides/backgrounders. "full_news", legacy
   *  autonomous news discovery. */
  autonomous_mode: "followups_only" | "evergreen_only" | "full_news";
  /** Evergreen formats the autonomous engine may commission. */
  evergreen_formats: string[];
  /** Maximum evergreen pieces the engine commissions per day. */
  evergreen_per_day: number;
  /** Evergreen Opportunity Score (0-100) a story must reach to be commissioned. */
  evergreen_min_score: number;
  /** Minimum Publishability Score (0-100) a story needs to publish autonomously. */
  publishability_min_score: number;
  /** Final quality score (0-100) an evergreen draft must reach to publish. */
  evergreen_min_quality: number;
  /** Automatically hyperlink related previous Mwenendo coverage. */
  internal_linking_enabled: boolean;
  /** Maximum internal links injected per article. */
  internal_links_max: number;
  /** Show the free "Listen to this article" player on published stories. */
  article_audio_enabled: boolean;
  /** AI cost controls: caching, budgets and deterministic-first logic. */
  ai: AiCostConfigType;
  /** Autonomous intelligence feed (the Hourly News Brief board). */
  intelligence_feed: IntelligenceFeedConfig;
  /** Paced publication queue. */
  publishing: PublishingConfig;
  /** Master operating mode. Legacy switches may only restrict it further. */
  operating_mode?: "autonomous" | "hybrid" | "manual" | "assisted";
};

export type { AiCostConfig } from "./ai-cost";
export { DEFAULT_AI_COST, OVER_BUDGET_MODES, WRITER_TIERS } from "./ai-cost";

export const AUTONOMOUS_MODES = [
  {
    value: "followups_only",
    label: "Build on published Mwenendo stories",
    hint: "No independent discovery. The engine monitors published Mwenendo articles and commissions follow-ups, updates and deeper coverage.",
  },
  {
    value: "evergreen_only",
    label: "Human-directed news + evergreen autonomy",
    hint: "Admins submit news sources; the engine autonomously produces evergreen content only.",
  },
  {
    value: "full_news",
    label: "Fully autonomous news",
    hint: "The engine discovers and publishes news on its own (legacy mode).",
  },
] as const;

export const EVERGREEN_FORMATS = [
  { value: "explainer", label: "Explainer" },
  { value: "guide", label: "Guide" },
  { value: "backgrounder", label: "Backgrounder" },
  { value: "analysis", label: "Evergreen analysis" },
  { value: "how-to", label: "How-to" },
  { value: "educational", label: "Educational" },
] as const;

export type DiscoveryConfig = {
  /** Approved sources scanned per cycle (rotated least-recently-scanned first). */
  sources_per_cycle: number;
  /** Social accounts monitored per cycle (also rotated). */
  social_accounts_per_cycle: number;
  /** Simultaneous source scans. */
  max_parallel_scans: number;
  /** Wall-clock budget for scanning before triage starts. */
  scan_budget_ms: number;
  /** Maximum clustered stories sent to the intake editor per cycle. */
  triage_batch: number;
};

export const DEFAULT_DISCOVERY: DiscoveryConfig = {
  sources_per_cycle: 30,
  social_accounts_per_cycle: 20,
  max_parallel_scans: 16,
  scan_budget_ms: 12_000,
  triage_batch: 24,
};

export function discoveryTuning(cfg: Partial<NewsroomConfig> | undefined): DiscoveryConfig {
  return { ...DEFAULT_DISCOVERY, ...((cfg?.discovery ?? {}) as Partial<DiscoveryConfig>) };
}

export type IntelligenceConfig = {
  /** Master switch for the real-time intelligence engine. */
  enabled: boolean;
  /** How often (minutes) the trend scan runs. */
  scan_interval_minutes: number;
  /** Momentum score (0-100) a signal must reach before it becomes a lead. */
  min_momentum_to_inject: number;
  /** Hard cap on intelligence-generated leads per hour (anti-noise guard). */
  max_realtime_leads_per_hour: number;
  /** Follow-up engine on published stories. */
  followups_enabled: boolean;
  /** Pageviews an article must reach to be considered for follow-up. */
  followup_min_views: number;
  /** Follow-up leads injected per day. */
  followup_max_per_day: number;
  /** Feed audience performance back into triage/writing prompts. */
  analytics_learning_enabled: boolean;
};

export const DEFAULT_INTELLIGENCE: IntelligenceConfig = {
  enabled: true,
  scan_interval_minutes: 10,
  min_momentum_to_inject: 70,
  max_realtime_leads_per_hour: 4,
  followups_enabled: true,
  followup_min_views: 1000,
  followup_max_per_day: 3,
  analytics_learning_enabled: true,
};

/* ── Autonomous intelligence + paced publishing ─────────────────────────── */

/** Editorial formats the format selector may choose from. Administrators can
 *  add to this list through the Autonomous Newsroom settings. */
export const EDITORIAL_FORMATS = [
  { value: "breaking-news", label: "Breaking News" },
  { value: "news-story", label: "News" },
  { value: "developing", label: "Developing" },
  { value: "explainer", label: "Explainer" },
  { value: "analysis", label: "Analysis" },
  { value: "fact-check", label: "Fact Check" },
  { value: "opinion", label: "Opinion" },
  { value: "editorial", label: "Editorial" },
  { value: "commentary", label: "Commentary" },
  { value: "listicle", label: "Listicle" },
  { value: "interview", label: "Interview" },
  { value: "profile", label: "Profile" },
  { value: "feature", label: "Feature" },
  { value: "investigation", label: "Investigation" },
  { value: "data-story", label: "Data Story" },
  { value: "evergreen", label: "Evergreen" },
  { value: "trend", label: "Trend" },
  { value: "backgrounder", label: "Backgrounder" },
] as const;

/** Shelves on the Hourly News Brief board. */
export const BRIEF_SHELVES = [
  { value: "breaking", label: "Breaking", icon: "🔴" },
  { value: "developing", label: "Developing", icon: "🟠" },
  { value: "major_leads", label: "Major leads", icon: "⭐" },
  { value: "data_markets", label: "Data & markets", icon: "📊" },
  { value: "ideas", label: "Ideas", icon: "💡" },
  { value: "verification", label: "Verification", icon: "🔎" },
  { value: "emerging", label: "Emerging", icon: "🌱" },
] as const;
export type BriefShelf = (typeof BRIEF_SHELVES)[number]["value"];

export const PUBLICATION_GAP_OPTIONS = [
  { value: 1, label: "Every minute" },
  { value: 2, label: "Every 2 minutes" },
  { value: 5, label: "Every 5 minutes" },
  { value: 10, label: "Every 10 minutes" },
  { value: 15, label: "Every 15 minutes" },
  { value: 30, label: "Every 30 minutes" },
] as const;

export type IntelligenceFeedConfig = {
  /** Ingest developments from the Mwenendo Media agent and the signals engine. */
  ingest_enabled: boolean;
  /** Minutes between ingest/triage sweeps. */
  refresh_minutes: number;
  /** Importance (0-100) an item must reach to stay on the board. */
  min_importance: number;
  /** Confidence (0-100) an item must reach to stay on the board. */
  min_confidence: number;
  /** Items triaged per sweep. */
  triage_batch: number;
  /** Create Writing Desk leads automatically from triaged items. */
  auto_commission: boolean;
  /** Let the format selector choose the editorial format. */
  auto_format: boolean;
  /** Leads commissioned from the feed per sweep. */
  commission_per_cycle: number;
  /** Extra formats added by administrators (slug:Label pairs). */
  extra_formats: string[];
};

export const DEFAULT_INTELLIGENCE_FEED: IntelligenceFeedConfig = {
  ingest_enabled: true,
  refresh_minutes: 10,
  min_importance: 45,
  min_confidence: 45,
  triage_batch: 8,
  auto_commission: true,
  auto_format: true,
  commission_per_cycle: 2,
  extra_formats: [],
};

export type PublishingConfig = {
  /** Release queued articles automatically. Off = editors release by hand. */
  auto_publish: boolean;
  /** Minutes between published articles. Never bulk-publish. */
  publication_gap_minutes: number;
  /** Pause the whole queue without touching anything else. */
  queue_paused: boolean;
  /** Allow an authorised Publish Now override to skip the gap. */
  breaking_override: boolean;
  /** Hard ceiling on releases per hour. 0 = governed by the gap alone. */
  max_per_hour: number;
};

export const DEFAULT_PUBLISHING: PublishingConfig = {
  auto_publish: true,
  publication_gap_minutes: 5,
  queue_paused: false,
  breaking_override: true,
  max_per_hour: 0,
};

export const FOLLOWUP_TYPES = [
  { value: "update", label: "Update" },
  { value: "explainer", label: "Explainer" },
  { value: "analysis", label: "Analysis" },
  { value: "backgrounder", label: "Backgrounder" },
  { value: "related", label: "Related story" },
  { value: "interview", label: "Interview" },
  { value: "fact_check", label: "Fact-check" },
] as const;

/**
 * Platforms delivered through Buffer. WhatsApp is NOT part of this pipeline,
 * it has its own distribution layer (see WhatsAppConfig below).
 */
export const AUTOPOST_PLATFORMS = [
  { id: "facebook", label: "Facebook" },
  { id: "twitter", label: "X (Twitter)" },
  { id: "linkedin", label: "LinkedIn" },
] as const;
export type AutoPostPlatform = (typeof AUTOPOST_PLATFORMS)[number]["id"];

export const AUTOPOST_TONES = [
  { value: "conversational", label: "Conversational" },
  { value: "newsy", label: "Straight news" },
  { value: "curious", label: "Curiosity-led (no clickbait)" },
  { value: "analytical", label: "Analytical" },
] as const;

export const AUTOPOST_IMAGE_MODES = [
  { value: "reuse_cover", label: "Reuse the article cover" },
  { value: "generate", label: "Generate a dedicated social image" },
  { value: "none", label: "No image" },
] as const;

export const AUTOPOST_ORIENTATIONS = [
  { value: "auto", label: "Auto, best per platform" },
  { value: "portrait", label: "Portrait (4:5 / 3:4)" },
  { value: "landscape", label: "Landscape (16:9)" },
  { value: "square", label: "Square (1:1)" },
] as const;
export type AutoPostOrientation = (typeof AUTOPOST_ORIENTATIONS)[number]["value"];

export const AUTOPOST_STATUSES = [
  "pending",
  "sent",
  "scheduled",
  "published",
  "failed",
  "paused",
] as const;
export type AutoPostStatus = (typeof AUTOPOST_STATUSES)[number];

export const WHATSAPP_DESTINATION_KINDS = [
  { value: "channel", label: "Channel" },
  { value: "group", label: "Group" },
  { value: "community", label: "Community" },
  { value: "broadcast", label: "Broadcast list" },
  { value: "number", label: "Single number" },
] as const;

export type WhatsAppConfig = {
  enabled: boolean;
  /** Stops WhatsApp delivery without touching Facebook / X. */
  emergency_pause: boolean;
  /** "whapi" = Whapi.Cloud gateway, "cloud_api" = Meta WhatsApp Business Cloud API. */
  provider: "whapi" | "cloud_api";
  include_image: boolean;
  include_link: boolean;
  max_posts_per_day: number;
  max_retries: number;
  retry_backoff_minutes: number;
};

export const DEFAULT_WHATSAPP: WhatsAppConfig = {
  enabled: false,
  emergency_pause: false,
  provider: "whapi",
  include_image: true,
  include_link: true,
  max_posts_per_day: 30,
  max_retries: 3,
  retry_backoff_minutes: 10,
};

export type AutoPostConfig = {
  enabled: boolean;
  /** Stops social distribution immediately without stopping the newsroom. */
  emergency_pause: boolean;
  platforms: string[];
  /** Buffer channel id per platform; empty = auto-match by provider. */
  accounts: Record<string, string>;
  /** "now" posts within a minute, "schedule" spaces posts out. */
  posting_mode: "now" | "schedule";
  /** Minutes between scheduled posts when posting_mode = "schedule". */
  schedule_offset_minutes: number;
  max_posts_per_day: number;
  hashtags_enabled: boolean;
  max_hashtags: number;
  preferred_hashtags: string[];
  tone: string;
  image_mode: string;
  /** Aspect ratio strategy for the generated preview image. */
  image_orientation: AutoPostOrientation;
  /** Put the article link in the first comment/reply instead of the post body. */
  link_in_comment: boolean;
  max_retries: number;
  retry_backoff_minutes: number;
  /** Default human-control mode applied to newly queued posts. */
  control_mode: "auto" | "hybrid" | "manual";
  /** Queued posts wait for an explicit admin approval before delivery. */
  require_approval: boolean;
  /** Maximum reposts of the same article. */
  max_reposts: number;
  /** Minimum hours between reposts of the same article. */
  repost_min_hours: number;
  /**
   * Default: one post is written per story and the same copy goes to Facebook,
   * X and LinkedIn. Turn on only when an editor explicitly wants a different
   * version written for each network.
   */
  per_platform_copy?: boolean;
  /**
   * Social Review is the final gate: a post must be cleared there before it can
   * reach a platform. Queue approval only prepares the post. Default on.
   */
  require_social_review?: boolean;
  /**
   * No bulk posting: at most one post per platform goes out in each window.
   * Default 5 minutes.
   */
  platform_spacing_minutes?: number;
};

export const DEFAULT_AUTOPOST: AutoPostConfig = {
  // Facebook and X distribution is on by default: every published article
  // must produce social posts unless an admin hits the emergency pause.
  enabled: true,
  emergency_pause: false,
  platforms: ["facebook", "twitter", "linkedin"],
  accounts: {},
  posting_mode: "now",
  schedule_offset_minutes: 10,
  max_posts_per_day: 30,
  hashtags_enabled: false,
  max_hashtags: 0,
  preferred_hashtags: [],

  tone: "curious",
  image_mode: "generate",
  image_orientation: "auto",
  link_in_comment: true,
  max_retries: 3,
  retry_backoff_minutes: 10,
  control_mode: "auto",
  require_approval: false,
  max_reposts: 2,
  repost_min_hours: 12,
  // Each network gets its own lead, written to that platform's own length.
  per_platform_copy: true,
  require_social_review: false,
  platform_spacing_minutes: 5,
};

export const DEFAULT_CONFIG: NewsroomConfig = {
  discovery_interval_minutes: 1,
  freshness: "6h",
  topics: [...NEWSROOM_TOPICS],
  regions: ["KE", "AF", "WORLD"],
  auto_publish_min: 80,
  conditional_publish_min: 75,
  human_review_min: 50,
  high_risk_categories: HIGH_RISK_CATEGORIES.map((c) => c.id),
  require_min_independent_sources: 2,
  max_leads_per_discovery: 12,
  language_style: "british",
  writing_style: [
    "Mwenendo Editorial Style Guide, the single source of truth on style.",
    "Voice: British English. Clear, authoritative, conversational, intelligent. Active voice, short paragraphs, plain words. No hype, no jargon, no clickbait, no editorialising outside marked analysis.",
    "Punctuation (mandatory): the em dash is banned everywhere, in articles, headlines, kickers, subheadings, quotes we write, summaries and social copy. Use a comma, colon, semicolon, full stop, parentheses or a sentence rewrite instead.",
    'Headlines: SEO + curiosity + clarity + accuracy. Shape as "[hook]: [main idea]", 8–16 words, one sentence, key search term intact, no CTA.',
    "Kicker (standfirst): 70 words maximum, italic, gives context and complements the headline rather than repeating it.",
    'Structure: strict inverted pyramid (most important verified news first, then supporting facts/figures and attribution, significance/impact, context/background, and what happens next), sharp hook in paragraph 1 with no source citation, descriptive story-specific subheadings of two to four words in sentence case, forward-looking close. Avoid AI fluff, throat-clearing, and "in conclusion" summaries.',
    "Sourcing: attribute every significant claim in-text and hyperlink sources inline on the exact phrase cited. Never a link-dump section at the end. Link to related previous Mwenendo coverage where relevant.",
    "Originality: three or more supplied sources means original Mwenendo reporting with our own headline and structure; a single source is an attributed, clearly flagged lead.",
    "Focus: Mwenendo is 100% business, economy and markets. Kenya first, Africa second, the global economy third. Three of every five published stories are Kenyan business or economy stories. Global stories run only where they materially affect Kenya, Africa, businesses, investors or consumers, and the implication must be stated in the story.",
    "Framing: every significant story answers what happened, why it matters, who is affected, what the numbers are and what happens next. Name the figures and their source.",
    "Numbers & currency: every amount in both currencies, Kenya Shilling first with the foreign equivalent in brackets, KSh 1.29 million ($10,000). Round sensibly. Every business story carries at least one hard figure where one exists.",
    'Integrity: never fabricate a quote, source, statistic or attribution. Never attribute a fact to an outlet that did not report it. Default byline: By Mwenendo. Use "Mwenendo Reports" for compiled press roundups.',
    "Social: Facebook picture posts only, image text 10 to 15 words (no fewer than 10, no more than 15), maximum three lines, Headline Case (every significant word capitalised), no CTA, no hashtags, no URL.",
  ].join("\n"),
  default_format: "news-story",
  allow_opinion: false,
  monitor_hours: 48,
  correction_policy: "auto_update",
  notify_on: ["needs_review", "correction", "failure"],
  publisher_user_id: null,
  // Three-stage newsroom: content advances the moment its requirements are met.
  // No default waiting room; editors can still re-introduce a hold per config.
  review_hold_seconds: 0,
  lead_sla_minutes: 2,
  min_leads_per_cycle: 5,
  max_leads_per_cycle: 3,
  learning_enabled: true,
  writer_mode: "internal",
  image_mode: "agent",
  triage_mode: "agent",

  local_quota_num: 3,
  local_quota_den: 5,
  topic_coverage_enabled: true,
  autopost: DEFAULT_AUTOPOST,
  whatsapp: DEFAULT_WHATSAPP,

  intelligence: DEFAULT_INTELLIGENCE,
  discovery: DEFAULT_DISCOVERY,
  autonomous_mode: "full_news",
  evergreen_formats: EVERGREEN_FORMATS.map((f) => f.value),
  evergreen_per_day: 3,
  evergreen_min_score: 75,
  publishability_min_score: 70,
  evergreen_min_quality: 85,
  internal_linking_enabled: true,
  internal_links_max: 3,
  article_audio_enabled: true,
  ai: DEFAULT_AI_COST_VALUES,
  intelligence_feed: DEFAULT_INTELLIGENCE_FEED,
  publishing: DEFAULT_PUBLISHING,
  operating_mode: "autonomous",
};

export function mergeConfig(raw: unknown): NewsroomConfig {
  const c = (raw ?? {}) as Partial<NewsroomConfig>;
  return {
    ...DEFAULT_CONFIG,
    ...c,
    autopost: { ...DEFAULT_AUTOPOST, ...((c.autopost ?? {}) as Partial<AutoPostConfig>) },
    whatsapp: { ...DEFAULT_WHATSAPP, ...((c.whatsapp ?? {}) as Partial<WhatsAppConfig>) },

    intelligence: {
      ...DEFAULT_INTELLIGENCE,
      ...((c.intelligence ?? {}) as Partial<IntelligenceConfig>),
    },
    discovery: { ...DEFAULT_DISCOVERY, ...((c.discovery ?? {}) as Partial<DiscoveryConfig>) },
    intelligence_feed: {
      ...DEFAULT_INTELLIGENCE_FEED,
      ...((c.intelligence_feed ?? {}) as Partial<IntelligenceFeedConfig>),
    },
    publishing: { ...DEFAULT_PUBLISHING, ...((c.publishing ?? {}) as Partial<PublishingConfig>) },

    ai: { ...DEFAULT_AI_COST_VALUES, ...((c.ai ?? {}) as Partial<AiCostConfigType>) },
  } as NewsroomConfig;
}

export const LEAD_STATUSES = [
  "discovered",
  "shortlisted",
  "rejected",
  "researching",
  "writing",
  "fact_checking",
  "scored",
  "needs_review",
  "written",
  "publishing",
  "published",
  "monitoring",
  "correction",
  "failed",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/**
 * Three-stage newsroom. Every former stage is merged into one of these; a lead
 * never waits for a handoff, it moves as soon as the stage requirements are met.
 */
export const PIPELINE_STAGES = [
  {
    id: "prepare",
    label: "Discover, Prepare & Verify",
    blurb: "Intake, clustering, research, photos, corroboration and full fact verification.",
    statuses: ["discovered", "shortlisted", "researching", "fact_checking"],
  },
  {
    id: "write_verify",
    label: "Write",
    blurb: "Writing only. Facts arrive verified, so the desk drafts, edits and finalises.",
    statuses: ["writing", "scored", "needs_review", "failed"],
  },
  {
    id: "publish",
    label: "Publish & Distribute",
    blurb: "Goes live on Mwenendo, social packaging, distribution and monitoring.",
    statuses: ["written", "publishing", "published", "monitoring", "correction"],
  },
] as const;

export type PipelineStageId = (typeof PIPELINE_STAGES)[number]["id"];

/** Human label for the exact step a lead is on inside its stage. */
export const STATUS_STEP_LABEL: Record<string, string> = {
  discovered: "Intake",
  shortlisted: "Queued for research",
  researching: "Researching sources",
  fact_checking: "Verifying facts",
  writing: "Writing",
  written: "Drafted, ready for editor review",

  scored: "Validated, awaiting publish window",
  needs_review: "Paused for an editor",
  failed: "Failed, retrying",
  publishing: "Publishing",
  published: "Live",
  monitoring: "Monitoring",
  correction: "Correction in progress",
  rejected: "Retired",
};

export function stageOf(status: string): PipelineStageId {
  const stage = PIPELINE_STAGES.find((s) => (s.statuses as readonly string[]).includes(status));
  return (stage?.id ?? "prepare") as PipelineStageId;
}

/** Why a lead is not moving right now, or null when it is flowing normally. */
export function pauseReason(lead: {
  status: string;
  needs_review?: boolean | null;
  review_reason?: string | null;
  last_error?: string | null;
}): string | null {
  if (lead.needs_review || lead.status === "needs_review")
    return lead.review_reason || "Waiting on an editorial decision";
  if (lead.status === "failed")
    return lead.last_error || "Verification failed, awaiting an editorial decision";
  if (lead.status === "scored") return null;
  return null;
}

export function tierLabel(tier: number): string {
  switch (tier) {
    case 1:
      return "Tier 1 · Primary";
    case 2:
      return "Tier 2 · Established news";
    case 3:
      return "Tier 3 · Specialist";
    default:
      return "Tier 4 · Social signal";
  }
}

export function freshnessHours(v: string): number {
  return FRESHNESS_WINDOWS.find((f) => f.value === v)?.hours ?? 6;
}

/**
 * Formats expected at least once per day in Autonomous mode without repeating stories.
 */
export const DAILY_REQUIRED_FORMATS = ["explainer", "opinion", "editorial", "analysis"] as const;

/**
 * Maximum source age enforced by the autonomous intake & freshness gate:
 * - Markets, economy, business and company news: strictly under 12 hours
 * - General / current affairs news: up to 24 hours
 */
export function maxFreshnessHoursFor(category: string | null | undefined): number {
  const c = String(category ?? "")
    .trim()
    .toLowerCase();
  if (
    c === "african-markets" ||
    c === "african-economy" ||
    c === "african-business" ||
    c === "african-entrepreneurs" ||
    c === "african-billionaires" ||
    c.includes("market") ||
    c.includes("econom") ||
    c.includes("business") ||
    c.includes("compan")
  ) {
    return 12;
  }
  return 24;
}
