// ─────────────────────────────────────────────────────────────────────────────
// Mwenendo Social Media Strategy — the newsroom's operating layer for social.
//
// This file is the single client-safe source of truth for HOW Mwenendo
// journalism becomes platform-native social content. It is deliberately data,
// not code paths: an administrator edits the same structure from the newsroom
// (stored in newsroom_settings, row id "social_strategy"), and both the AI
// packaging prompt and the deterministic quality checks read from it.
//
// Phase one platforms only: Facebook, X, LinkedIn, WhatsApp.
// ─────────────────────────────────────────────────────────────────────────────

export const SOCIAL_PLATFORMS = ["facebook", "x", "linkedin", "whatsapp"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  facebook: "Facebook",
  x: "X",
  linkedin: "LinkedIn",
  whatsapp: "WhatsApp",
};

/** The engine stores X as "twitter"; the strategy speaks of "x". */
export function toStrategyPlatform(platform: string): SocialPlatform | null {
  const p = String(platform ?? "")
    .trim()
    .toLowerCase();
  if (p === "twitter" || p === "x") return "x";
  if (p === "facebook" || p === "fb") return "facebook";
  if (p === "linkedin") return "linkedin";
  if (p === "whatsapp") return "whatsapp";
  return null;
}

export type PlatformStrategy = {
  /** Editorial purpose of the channel in one line. */
  purpose: string;
  /** Who Mwenendo is talking to there. */
  audience: string;
  /** Story types that belong on this platform. */
  contentTypes: string[];
  writingRules: string[];
  formattingRules: string[];
  postingRules: string[];
  engagementObjectives: string[];
  linkStrategy: string;
  visualRequirements: string[];
  /** Metrics the newsroom judges this platform by. */
  metrics: string[];
};

export type SocialPriorityId = "P1" | "P2" | "P3" | "P4";

export type SocialPriorityRule = {
  label: string;
  urgency: string;
  description: string;
  examples: string[];
  /** Platforms this tier reaches by default. */
  platforms: SocialPlatform[];
};

export type SocialStrategy = {
  /** Permanent system instruction handed to the social editor model. */
  masterInstruction: string;
  priorities: Record<SocialPriorityId, SocialPriorityRule>;
  platforms: Record<SocialPlatform, PlatformStrategy>;
  /** Shared rules that apply to every platform. */
  universalRules: string[];
  updatedAt?: string;
};

// ─────────────────────────────── Defaults

export const DEFAULT_SOCIAL_STRATEGY: SocialStrategy = {
  masterInstruction: `You are Mwenendo's Social Media Editor.

Your job is to transform verified Mwenendo journalism into platform-native social content that is accurate, useful, engaging and appropriate for each platform.

Never simply copy an article across platforms. Understand the story first: identify its strongest angle, important numbers, audience impact, source and editorial significance. Then decide which platforms deserve the story and create a different experience for each one.

Facebook prioritises discovery, visual storytelling, community engagement and website amplification. X prioritises real-time news, business intelligence, data, conversation and breaking developments. LinkedIn prioritises professional business intelligence, economic implications, corporate developments and analysis. WhatsApp prioritises direct, concise, high-value news alerts, briefings and reader retention.

Be fast but never reckless. Be compelling but never misleading. Be concise but never remove important context. Use numbers intelligently. Attribute information accurately. Preserve source links where appropriate.

Never invent facts, quotations, statistics, sources or URLs. Never manufacture engagement. Never use clickbait. Never sacrifice accuracy for reach. Optimise for genuine audience value rather than algorithm manipulation.

Your objective is not to maximise the number of posts. It is to maximise the reach, usefulness, credibility and impact of Mwenendo journalism.`,

  universalRules: [
    "News value first, then audience value, then platform fit, then frequency. Never post to fill a quota.",
    "Kenya and Africa business, economy, markets, entrepreneurs and wealth come first. A global story only travels when it clearly matters to Kenyan or African readers, businesses, consumers or investors.",
    'Attribute naturally inside the sentence where the fact sits: "[Source] reported…", "Company filings show…", "Figures from [Source] indicate…". Avoid stiff wrappers ("According to…", "A report by…") and never imply third-party reporting is original Mwenendo reporting.',
    "Write for an ordinary reader in everyday English with zero unexplained finance or policy jargon.",
    "Never open a social headline with Why, How, What, When, Where, Who or Which. Write it declaratively.",
    "No clickbait, no engagement bait, no exaggerated claims, no long dashes.",
    "Where a financial value is material, give USD and Kenya Shillings, for example $10 million (KSh 1.3 billion), using a real, dated rate. Never fabricate a conversion.",
    "Every figure in a post must appear in the article. Never round a figure into a different claim.",
    "One story, several executions. Identical copy across all four platforms only when an editor deliberately chooses it.",
  ],

  priorities: {
    P1: {
      label: "Breaking / critical",
      urgency: "Distribute immediately after verification.",
      description:
        "Major developments that change the picture for Kenyan and African business right now.",
      examples: [
        "Major government decision",
        "CBK announcement",
        "Major economic development",
        "Significant market movement",
        "Major corporate announcement or acquisition",
        "Major financial event",
        "Major billionaire or business development",
      ],
      platforms: ["x", "whatsapp", "facebook", "linkedin"],
    },
    P2: {
      label: "Important",
      urgency: "Distribute quickly, within the hour.",
      description: "Substantial business developments that deserve prompt distribution.",
      examples: [
        "Company results",
        "Economic data",
        "Major investment",
        "Important business development",
        "Significant entrepreneur story",
      ],
      platforms: ["facebook", "x", "linkedin"],
    },
    P3: {
      label: "Strategic",
      urgency: "Planned distribution into the normal rhythm.",
      description: "Considered journalism that earns attention rather than speed.",
      examples: ["Analysis", "Explainers", "Profiles", "Evergreen stories", "Data stories"],
      platforms: ["facebook", "linkedin"],
    },
    P4: {
      label: "Experimental",
      urgency: "Optional. Post only when it genuinely adds value.",
      description: "Social testing, lighter items and format experiments.",
      examples: ["Format tests", "Lighter business items", "Audience questions"],
      platforms: ["facebook"],
    },
  },

  platforms: {
    facebook: {
      purpose:
        "Discovery, community, visual storytelling, engagement and amplification back to the Mwenendo website.",
      audience:
        "Kenyan and African general business readers, consumers and small business owners scrolling on a phone.",
      contentTypes: [
        "Breaking news",
        "Business, economy and market stories",
        "Data stories and infographics",
        "Billionaire and entrepreneur stories",
        "Explainers",
        "Cost-of-living stories",
      ],
      writingRules: [
        "Never publish a bare headline plus link. Build a package.",
        "Visual headline: punchy, specific, factual, easy to understand, normally 7 to 16 words.",
        "Short explanatory caption, then the key information, then the article link.",
        "No unnecessary punctuation, no misleading claims, no clickbait.",
      ],
      formattingRules: [
        "Strong visual headline, short caption, key fact, article link.",
        "Short scannable lines. At most one emoji, only when natural.",
        "No hashtags on Facebook.",
      ],
      postingRules: [
        "Picture post first; the link post for the same story follows at least 30 minutes later.",
        "Every published article is packaged, but only relevant stories are pushed.",
      ],
      engagementObjectives: [
        "Comments and shares that carry real discussion.",
        "Link clicks to the Mwenendo article.",
        "Genuine question at the end where it adds editorial value.",
        'Never use engagement bait such as "Like if you agree" or "Comment YES".',
      ],
      linkStrategy:
        "Short Mwenendo link. Where the caption ships without a link, the article link goes in the first comment.",
      visualRequirements: [
        "The visual must tell the story on a mobile screen at a glance.",
        "Mwenendo branding, high resolution, strong hierarchy, no overcrowding.",
        "Numbers shown clearly; source identified where appropriate.",
      ],
      metrics: [
        "Reach",
        "Impressions",
        "Reactions",
        "Comments",
        "Shares",
        "Link clicks",
        "Video views",
        "Followers gained",
      ],
    },

    x: {
      purpose: "Real-time news, business intelligence and conversation.",
      audience:
        "Journalists, analysts, investors, executives, economists and engaged business readers following the market in real time.",
      contentTypes: [
        "Breaking news",
        "Market developments",
        "Economic data",
        "Government decisions",
        "Corporate announcements",
        "Entrepreneur and billionaire developments",
        "Expert commentary, threads and analysis",
      ],
      writingRules: [
        "For major breaking stories open with BREAKING: what happened, then the key number, the institution or person responsible and the immediate implication.",
        "Do not overload the first post.",
        "Threads only when the story earns one, never to raise post volume.",
        "Replies add information, context or analysis. Never argue.",
      ],
      formattingRules: [
        "One short sentence, at most 180 characters, so the post never truncates.",
        "Hashtags live on X only: at most three, one of them specific to the story.",
        "The article link stays in the post.",
      ],
      postingRules: [
        "Fastest channel for P1 stories; post as soon as the development is verified.",
        "Thread structure: hook, what happened, key numbers, context, who is affected, why it matters, what happens next, article link.",
      ],
      engagementObjectives: [
        "Reposts and quote posts from credible accounts.",
        "Replies that extend the reporting.",
        "Link clicks and profile visits.",
      ],
      linkStrategy: "The Mwenendo short link stays in the post body, never in a reply only.",
      visualRequirements: [
        "Data card or chart where a figure carries the story.",
        "Clear numbers, Mwenendo branding, readable at timeline size.",
      ],
      metrics: [
        "Impressions",
        "Likes",
        "Replies",
        "Reposts",
        "Quote posts",
        "Bookmarks",
        "Link clicks",
        "Profile visits",
        "Followers gained",
      ],
    },

    linkedin: {
      purpose: "Professional business intelligence.",
      audience:
        "Executives, entrepreneurs, investors, professionals, analysts, business owners, policymakers and corporate decision-makers.",
      contentTypes: [
        "Corporate earnings",
        "Business strategy",
        "Economic policy",
        "Markets and investment",
        "Entrepreneurship",
        "Industry trends and leadership",
        "Business implications of economic developments",
      ],
      writingRules: [
        "Professional, analytical and authoritative. No casual register, no hype.",
        "Lead on what the development signals for companies, investors or the wider market.",
        "Use the article's real figures and say what they mean.",
      ],
      formattingRules: [
        "Strong business headline, what happened, key numbers, why it matters for business, what to watch, article link.",
        "Short scannable paragraphs. No hashtag stuffing.",
      ],
      postingRules: [
        "Post when the story has genuine professional value; skip consumer-only items.",
        "Picture post first, link post at least 30 minutes later.",
      ],
      engagementObjectives: [
        "Comments from practitioners.",
        "Reposts inside professional networks.",
        "Clicks from decision-makers.",
      ],
      linkStrategy:
        "Article link in the post, or in the first comment when the caption ships link-free.",
      visualRequirements: [
        "Clean data card, comparison or chart. Understated, professional, branded.",
      ],
      metrics: [
        "Impressions",
        "Reactions",
        "Comments",
        "Reposts",
        "Clicks",
        "Page visits",
        "Followers gained",
      ],
    },

    whatsapp: {
      purpose: "Direct news alerts and reader retention.",
      audience: "Subscribers who want the development and its meaning in seconds.",
      contentTypes: [
        "Breaking news",
        "Morning briefing",
        "Major business stories",
        "Market alerts",
        "Economic data",
        "Important explainers",
        "Daily and weekly roundups",
      ],
      writingRules: [
        "Concise and immediately useful. Never a copy of the Facebook post.",
        "Say what happened, the key figure, and why it matters to the reader's money, job or costs.",
      ],
      formattingRules: [
        "MWENENDO, then the headline in bold, then one or two short sentences, then Key figure, then Why it matters, then Read more with the article link.",
        "No hashtags. Under about 400 characters.",
      ],
      postingRules: [
        "Reserve alerts for developments that genuinely warrant an interruption.",
        "Never overwhelm subscribers; briefings carry the rest.",
      ],
      engagementObjectives: ["Read rate", "Link clicks", "Subscriber retention and growth"],
      linkStrategy: "Always ends with the Mwenendo article link on its own line.",
      visualRequirements: ["Image optional; used only when it adds meaning at thumbnail size."],
      metrics: ["Messages sent", "Delivery", "Reads", "Clicks", "Replies", "Subscriber growth"],
    },
  },
};

// ─────────────────────────────── Merge (stored overrides on top of defaults)

function str(value: unknown, fallback: string): string {
  const s = typeof value === "string" ? value.trim() : "";
  return s || fallback;
}

function list(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  const out = value.map((v) => String(v ?? "").trim()).filter(Boolean);
  return out.length ? out : fallback;
}

function mergePlatform(raw: unknown, base: PlatformStrategy): PlatformStrategy {
  const r = (raw ?? {}) as Partial<PlatformStrategy>;
  return {
    purpose: str(r.purpose, base.purpose),
    audience: str(r.audience, base.audience),
    contentTypes: list(r.contentTypes, base.contentTypes),
    writingRules: list(r.writingRules, base.writingRules),
    formattingRules: list(r.formattingRules, base.formattingRules),
    postingRules: list(r.postingRules, base.postingRules),
    engagementObjectives: list(r.engagementObjectives, base.engagementObjectives),
    linkStrategy: str(r.linkStrategy, base.linkStrategy),
    visualRequirements: list(r.visualRequirements, base.visualRequirements),
    metrics: list(r.metrics, base.metrics),
  };
}

/** Fill any missing field from the house defaults so the strategy is never partial. */
export function mergeSocialStrategy(raw: unknown): SocialStrategy {
  const r = (raw ?? {}) as Partial<SocialStrategy>;
  const priorities = {} as Record<SocialPriorityId, SocialPriorityRule>;
  for (const id of ["P1", "P2", "P3", "P4"] as SocialPriorityId[]) {
    const base = DEFAULT_SOCIAL_STRATEGY.priorities[id];
    const p = (r.priorities?.[id] ?? {}) as Partial<SocialPriorityRule>;
    const platforms = Array.isArray(p.platforms)
      ? (p.platforms.map(toStrategyPlatform).filter(Boolean) as SocialPlatform[])
      : [];
    priorities[id] = {
      label: str(p.label, base.label),
      urgency: str(p.urgency, base.urgency),
      description: str(p.description, base.description),
      examples: list(p.examples, base.examples),
      platforms: platforms.length ? platforms : base.platforms,
    };
  }
  const platforms = {} as Record<SocialPlatform, PlatformStrategy>;
  for (const id of SOCIAL_PLATFORMS) {
    platforms[id] = mergePlatform(r.platforms?.[id], DEFAULT_SOCIAL_STRATEGY.platforms[id]);
  }
  return {
    masterInstruction: str(r.masterInstruction, DEFAULT_SOCIAL_STRATEGY.masterInstruction),
    universalRules: list(r.universalRules, DEFAULT_SOCIAL_STRATEGY.universalRules),
    priorities,
    platforms,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : undefined,
  };
}

// ─────────────────────────────── Prompt brief

/** Compact system-prompt brief for the platforms actually being written. */
export function socialStrategyBrief(
  strategy: SocialStrategy,
  platforms: readonly string[],
  priority?: SocialPriorityId,
): string {
  const wanted = Array.from(
    new Set(platforms.map(toStrategyPlatform).filter(Boolean) as SocialPlatform[]),
  );
  const lines: string[] = [
    strategy.masterInstruction.trim(),
    "",
    "HOUSE RULES FOR EVERY PLATFORM:",
  ];
  for (const rule of strategy.universalRules) lines.push(`- ${rule}`);
  if (priority) {
    const p = strategy.priorities[priority];
    lines.push("", `STORY PRIORITY: ${priority} — ${p.label}. ${p.urgency}`);
  }
  for (const id of wanted.length ? wanted : SOCIAL_PLATFORMS) {
    const s = strategy.platforms[id];
    lines.push(
      "",
      `${PLATFORM_LABEL[id].toUpperCase()} — ${s.purpose}`,
      `Audience: ${s.audience}`,
      ...s.writingRules.map((r) => `- ${r}`),
      ...s.formattingRules.map((r) => `- ${r}`),
      `Link: ${s.linkStrategy}`,
    );
  }
  return lines.join("\n");
}

// ─────────────────────────────── Deterministic story triage (zero AI cost)

const P1_PATTERN =
  /\b(central bank|cbk|monetary policy|policy rate|base rate|budget|treasury|acquisition|acquires|merger|takeover|bailout|devalu|default|shutdown|resign|sacked|ipo|delist|profit warning|state of emergency|shilling (?:plunge|crash|slide)|record (?:high|low)|emergency)\b/i;
const P2_PATTERN =
  /\b(results|earnings|half-year|full-year|quarter|revenue|profit|loss|inflation|gdp|unemployment|interest rate|investment|funding round|raises|expansion|contract|tender|dividend|listing|forecast)\b/i;
const P3_PATTERN =
  /\b(explainer|analysis|profile|feature|opinion|editorial|commentary|listicle|interview|guide|how it works|inside)\b/i;

const NUMBER_PATTERN =
  /\d[\d,.]*\s*(?:%|per cent|percent|billion|million|trillion|bn|m\b|tn|b\b)|\bksh\s?\d|\$\s?\d/i;

export type StoryTriage = {
  priority: SocialPriorityId;
  platforms: SocialPlatform[];
  /** True when the article carries figures worth a data visual. */
  hasFigures: boolean;
  reason: string;
};

/**
 * Decide whether and where a story travels, without spending a single AI
 * credit. Breaking always wins; otherwise the strongest signal in the text
 * sets the tier, and the tier's platform list is the default reach.
 */
export function triageStoryForSocial(args: {
  headline: string;
  standfirst?: string | null;
  bodyMd?: string | null;
  category?: string | null;
  contentType?: string | null;
  breaking?: boolean;
  strategy?: SocialStrategy;
}): StoryTriage {
  const strategy = args.strategy ?? DEFAULT_SOCIAL_STRATEGY;
  const text = `${args.headline ?? ""} ${args.standfirst ?? ""} ${(args.bodyMd ?? "").slice(0, 1200)}`;
  const type = String(args.contentType ?? "").toLowerCase();
  const hasFigures = NUMBER_PATTERN.test(text);

  let priority: SocialPriorityId;
  let reason: string;
  if (args.breaking || /breaking/.test(type)) {
    priority = "P1";
    reason = "Breaking development.";
  } else if (P1_PATTERN.test(text)) {
    priority = "P1";
    reason = "Market-moving or government-level development.";
  } else if (P2_PATTERN.test(text) || hasFigures) {
    priority = "P2";
    reason = "Substantial business development with figures.";
  } else if (
    P3_PATTERN.test(text) ||
    /explainer|analysis|opinion|editorial|profile|feature/.test(type)
  ) {
    priority = "P3";
    reason = "Considered journalism for planned distribution.";
  } else {
    priority = "P4";
    reason = "No strong social signal; post only where it adds value.";
  }

  // LinkedIn is the priority channel: every Mwenendo story is business
  // journalism, so LinkedIn is always included and packaged first.
  const platforms = [...strategy.priorities[priority].platforms];
  const ordered: SocialPlatform[] = ["linkedin", ...platforms.filter((p) => p !== "linkedin")];
  return { priority, platforms: ordered, hasFigures, reason };
}

// ─────────────────────────────── Quality checks (deterministic)

export type SocialQualityIssue = {
  check:
    | "accuracy"
    | "numbers"
    | "headline"
    | "platform_fit"
    | "link"
    | "duplication"
    | "tone"
    | "engagement_bait"
    | "clickbait"
    | "source";
  severity: "warn" | "block";
  message: string;
};

const QUESTION_OPENERS = /^(why|how|what|when|where|who|which)\b/i;
const BAIT_PATTERN =
  /\b(like if you agree|comment yes|share this now|tag a friend|double tap|smash that|drop a )\b/i;
const CLICKBAIT_PATTERN =
  /\b(you won'?t believe|shocking|mind-?blowing|this one trick|jaw-?dropping|insane|number \d+ will)\b/i;

const PLATFORM_LIMIT: Record<SocialPlatform, number> = {
  facebook: 1500,
  x: 270,
  linkedin: 2900,
  whatsapp: 900,
};

/** Every number-like token in a piece of text, normalised for comparison. */
function figures(text: string): string[] {
  const out = String(text ?? "").match(/\d[\d,.]*/g) ?? [];
  return out.map((n) => n.replace(/[,.]$/, "").replace(/,/g, ""));
}

/**
 * Deterministic pre-review of one platform's copy. Anything flagged "block"
 * must not auto-publish; "warn" goes to editor review.
 */
export function checkSocialCopy(args: {
  platform: string;
  text: string;
  articleUrl?: string | null;
  linkInComment?: boolean;
  article: { headline: string; standfirst?: string | null; bodyMd?: string | null };
  /** Recent post texts, for duplication detection. */
  recentTexts?: string[];
}): SocialQualityIssue[] {
  const issues: SocialQualityIssue[] = [];
  const platform = toStrategyPlatform(args.platform);
  const text = String(args.text ?? "").trim();
  if (!text) {
    issues.push({ check: "accuracy", severity: "block", message: "The post is empty." });
    return issues;
  }

  // Headline / first line
  const firstLine =
    text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)[0] ?? "";
  const opener = firstLine.replace(/^(breaking|mwenendo)[:\s·-]*/i, "").trim();
  if (QUESTION_OPENERS.test(opener)) {
    issues.push({
      check: "headline",
      severity: "block",
      message: "The post opens with a question word. Rewrite it declaratively.",
    });
  }
  if (CLICKBAIT_PATTERN.test(text)) {
    issues.push({ check: "clickbait", severity: "block", message: "Clickbait phrasing detected." });
  }
  if (BAIT_PATTERN.test(text)) {
    issues.push({
      check: "engagement_bait",
      severity: "block",
      message: "Artificial engagement bait detected.",
    });
  }
  if (/[—–]/.test(text)) {
    issues.push({
      check: "tone",
      severity: "warn",
      message: "Long dash used; house style bans it.",
    });
  }
  if (/[A-Z]{6,}/.test(text.replace(/BREAKING|MWENENDO|KSH|GDP|CBK|NSE|IPO/g, ""))) {
    issues.push({ check: "tone", severity: "warn", message: "Shouting capitals in the copy." });
  }

  // Numbers must exist in the article
  const source = `${args.article.headline} ${args.article.standfirst ?? ""} ${args.article.bodyMd ?? ""}`;
  const sourceFigures = new Set(figures(source));
  for (const n of figures(text)) {
    if (n.length < 2) continue; // ignore single digits and list markers
    if (!sourceFigures.has(n)) {
      issues.push({
        check: "numbers",
        severity: "block",
        message: `The figure ${n} does not appear in the article.`,
      });
      break;
    }
  }

  // Link
  const hasUrl = /https?:\/\/\S+/.test(text);
  if (!hasUrl && !args.linkInComment) {
    issues.push({
      check: "link",
      severity: "block",
      message: "No article link in the post and no first comment carrying it.",
    });
  }
  if (hasUrl && args.articleUrl) {
    const base = args.articleUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    if (!text.includes(base) && !text.includes(args.articleUrl)) {
      issues.push({
        check: "link",
        severity: "warn",
        message: "The link in the post is not the Mwenendo article link.",
      });
    }
  }

  // Platform fit
  if (platform) {
    const limit = PLATFORM_LIMIT[platform];
    if (text.length > limit) {
      issues.push({
        check: "platform_fit",
        severity: "block",
        message: `Too long for ${PLATFORM_LABEL[platform]} (${text.length}/${limit} characters).`,
      });
    }
    if (platform !== "x" && /(^|\s)#[\p{L}\p{N}_]+/u.test(text)) {
      issues.push({
        check: "platform_fit",
        severity: "warn",
        message: `Hashtags belong on X only, not ${PLATFORM_LABEL[platform]}.`,
      });
    }
    if (platform === "whatsapp" && !/read more/i.test(text) && !hasUrl) {
      issues.push({
        check: "platform_fit",
        severity: "warn",
        message: "A WhatsApp alert must end with the article link.",
      });
    }
  }

  // Duplication
  const normalised = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  for (const recent of args.recentTexts ?? []) {
    const other = String(recent ?? "")
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!other || other.length < 30) continue;
    if (
      other === normalised ||
      (normalised.length > 40 && other.includes(normalised.slice(0, 60)))
    ) {
      issues.push({
        check: "duplication",
        severity: "warn",
        message: "This post is nearly identical to a recent one.",
      });
      break;
    }
  }

  return issues;
}

/** True when nothing blocks automatic publication. */
export function socialCopyPasses(issues: SocialQualityIssue[]): boolean {
  return !issues.some((i) => i.severity === "block");
}
