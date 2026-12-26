import { assistedReleaseAllowed } from "./operating-mode";
import { isCurrentComposedCard } from "./card-canvas";
// Autonomous Newsroom — automated social distribution (Publer → Facebook / X).
//
//   Article published → social package → platform image → Publer
//     → Facebook / X → article link as first comment/reply
//       → confirm publication → View live post
//
// WhatsApp is deliberately NOT handled here: it lives in its own distribution
// layer (./whatsapp.server.ts) so it can be connected independently.
//
// Server-only. Never throws into the pipeline: a social failure must never
// take a published article down with it.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { aiJson } from "./ai.server";
import { generateNewsroomCover, type CoverSize } from "./cover.server";
import { absolutePublicUrl, clickableArticleLink, tagSocialLink } from "@/lib/social-url";
import type { AutoPostConfig, NewsroomConfig } from "./config";
import { DEFAULT_AUTOPOST } from "./config";
import { socialStyleGuide, stripEmDashes } from "./style-guide.server";
import { fitOverlay, fitOverlayText, OVERLAY_MAX_CHARS, OVERLAY_MAX_LINES } from "./overlay-fit";
import { ensureImageText, validateImageText, STRAP_HOOK_RULE } from "./image-text.server";
import { checkPicturePost, isDefaultPlaceholderImage } from "./picture-checklist";
import { resolveClassification } from "./classification";
import { labelSocialCopy } from "./format-label";
import { buildCardTemplate } from "./fb-template";
import { autoReelSlides } from "./reel-autofill";
import { isComposedPreviewUrl } from "./media-url";
import { storiesMissingFromQueue } from "./queue-channels";
import {
  tidySocialLead,
  isUsableSocialLead,
  leadBudget,
  stripLeadBoilerplate,
  wholeSentences,
  picturePostCaption,
  stripPictureMetadata,
} from "./social-lead";
import { COUNTRIES, placeLabel, cardCountryLabel } from "@/lib/news-geography";

export type Platform = "facebook" | "twitter" | "linkedin";

/**
 * Facebook, X and LinkedIn are equal, independent destinations. No network is
 * a default and none may be treated as "the" publication: a story counts as
 * distributed only once every one of these has its own confirmed post.
 */
export const DISTRIBUTION_PLATFORMS: Platform[] = ["facebook", "twitter", "linkedin"];

/**
 * House rule: news older than 12 hours is stale. A social post that has waited
 * longer than this is retired instead of published late, unless an editor
 * deliberately reschedules it.
 */
export const STALE_POST_MAX_AGE_MS = 12 * 60 * 60_000;

function picturePostMetadata(post: {
  title?: string | null;
  excerpt?: string | null;
  geographies?: string[] | null;
  geo_scope?: string | null;
  published_at?: string | null;
  created_at?: string | null;
}): { country: string; publishedDate: string } {
  const country = cardCountryLabel(post);
  const rawDate = post.published_at ?? post.created_at;
  const parsed = rawDate ? new Date(rawDate) : null;
  const publishedDate =
    parsed && !Number.isNaN(parsed.getTime())
      ? new Intl.DateTimeFormat("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "Africa/Nairobi",
        }).format(parsed)
      : "";
  return { country, publishedDate };
}

/** Key of the single shared post written once and sent to every network. */
const UNIFIED_KEY = "unified";

const PUBLER_PROVIDERS: Record<Platform, string[]> = {
  facebook: ["facebook", "facebook_page", "page"],
  twitter: ["twitter", "x"],
  linkedin: ["linkedin", "linkedin_page"],
};

const PLATFORM_LABEL: Record<Platform, string> = {
  facebook: "Facebook",
  twitter: "X",
  linkedin: "LinkedIn",
};

/**
 * Canvas that reads best in each platform's feed. X deliberately shares the
 * Facebook picture-post canvas: one branded picture post is produced per
 * article and reused on both networks, only the written lead differs.
 */
// Canvas per network. Both platforms use the compact 1:1.15 house card
// so the full photograph fits without cropping and the visual identity is
// identical on Facebook and X.
export const PLATFORM_SIZE: Record<Platform, CoverSize> = {
  // Compact 1:1.15 house card: the same portrait canvas on every network, so
  // the post is short in the feed, the whole photograph fits with no crop, and
  // the visual identity is identical on Facebook, X and LinkedIn.
  facebook: "1200x1416",
  twitter: "1200x1416",
  linkedin: "1200x1416",
};

const ORIENTATION_SIZE: Record<string, CoverSize> = {
  portrait: "1024x1536",
  landscape: "1536x1024",
  square: "1200x1416",
};

const FB_ART_DIRECTION =
  "Framing: the photograph sits inside a 1:1.15 portrait picture zone on a compact card. Compose so the ENTIRE scene fits that zone naturally: nothing important is cropped, no face, head, hand or key object is cut by any edge, and there is clear breathing space around the subject. Scale and reposition the composition to fit rather than cropping into it. Calm uncluttered background so the green accent stripe, masthead band and the headline panel stay clean.";

const X_ART_DIRECTION =
  "Framing: the same compact 1:1.15 house card as Facebook, built for the X timeline on a phone. The photograph is shown complete inside its zone with nothing cropped at the edges, the subject centred and clear of the headline panel, and a calm uncluttered background behind the green accent stripe, masthead band and the crimson bottom ribbon.";

const LINKEDIN_ART_DIRECTION =
  "Framing: the same compact 1:1.15 house card as Facebook, composed for the LinkedIn feed on desktop and mobile. The photograph is shown complete inside its zone with nothing cropped at the edges, the subject centred and clear of the headline panel, and a calm uncluttered background behind the green accent stripe, masthead band and the crimson bottom ribbon.";

export const PLATFORM_ART_DIRECTION: Record<Platform, string> = {
  facebook: FB_ART_DIRECTION,
  twitter: X_ART_DIRECTION,
  linkedin: LINKEDIN_ART_DIRECTION,
};

export function autopostConfig(cfg: NewsroomConfig): AutoPostConfig {
  return { ...DEFAULT_AUTOPOST, ...(cfg.autopost ?? {}) };
}

function platformsOf(ap: AutoPostConfig): Platform[] {
  const chosen = (ap.platforms ?? [])
    // Saved settings have historically contained stray quote characters and
    // whitespace ('"facebook"'). Normalise before matching so a formatting
    // artefact can never silently drop a whole network.
    .map((p) =>
      String(p ?? "")
        .trim()
        .replace(/^["'\s]+|["'\s]+$/g, "")
        .toLowerCase(),
    )
    .map((p) => (p === "x" ? "twitter" : p))
    .filter((p): p is Platform => p === "facebook" || p === "twitter" || p === "linkedin");
  // Facebook, X and LinkedIn are the default distribution for every published
  // article: a missing platform list must never silently drop a network. An
  // admin may still turn a network off by explicitly removing it from the list.
  const out: Platform[] = [];
  for (const p of ["facebook", "twitter", "linkedin"] as Platform[]) {
    if (chosen.length === 0 || chosen.includes(p)) out.push(p);
  }
  return out.length ? out : (["facebook", "twitter", "linkedin"] as Platform[]);
}

// ─────────────────────────────── Social package (AI)

export type SocialPackage = Record<
  string,
  { text: string; hashtags: string[]; image_text?: string }
>;

const TONE_BRIEF: Record<string, string> = {
  conversational:
    "warm and conversational, like a well-informed friend explaining why this matters",
  newsy: "straight, factual news voice with no embellishment",
  curious:
    "curiosity-led: raise the genuine question the story answers, without teasing or withholding",
  analytical: "measured and analytical, foregrounding the significance of the development",
};

export async function buildSocialPackage(args: {
  headline: string;
  standfirst: string;
  bodyMd: string;
  category: string;
  url: string;
  ap: AutoPostConfig;
  platforms: string[];
  /** When true the article link lives in the first comment, not the body. */
  linkInComment?: boolean;
  /** Unique article identity — keeps every article's package its own. */
  postId?: string | null;
  /** Leads/straps already used on recent posts, never to be reused. */
  avoidPhrases?: string[];
  /**
   * House default: ONE social post is written and the identical copy goes to
   * Facebook, X and LinkedIn. Set false only when an editor explicitly asks
   * for platform-specific versions.
   */
  unified?: boolean;
  /**
   * The editable Mwenendo Social Media Strategy, rendered as a system brief.
   * It is the newsroom's permanent instruction to the social editor model.
   */
  strategyBrief?: string | null;
  /** Forces a fresh write instead of reusing the cached package. */
  variantKey?: string;
}): Promise<SocialPackage | null> {
  const unified = args.unified !== false;
  // The copy keys the model writes: one shared post by default, one per
  // network only when per-platform versions were explicitly requested.
  const keys = unified ? [UNIFIED_KEY] : args.platforms;
  const tone = TONE_BRIEF[args.ap.tone] ?? TONE_BRIEF.curious;
  // House rule: hashtags on X only, never inside the post text itself.
  const tagRule =
    "Hashtags: never write hashtags inside the text. Return 1 to 3 relevant hashtags (at least one story-specific, no # needed) in the hashtags array; they are added on X only and dropped on Facebook, LinkedIn and WhatsApp.";
  const legacyTagRule =
    "Hashtags: never inside the text. For x return 1 to 3 relevant hashtags (at least one story-specific) in its hashtags array; for every other platform return an empty array.";

  const avoid = (args.avoidPhrases ?? [])
    .map((p) =>
      String(p ?? "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((p) => p.length > 12)
    .slice(0, 12);

  const attempt = (tier: "standard" | "lite") =>
    aiJson<SocialPackage>({
      tier,
      name: "social_package",
      // Mechanical, templated judgement: always runs on the cheapest model.
      routine: true,
      // Keyed on the article's own identity (post id + fingerprint of its
      // headline/standfirst), so no two articles can ever share a cached
      // package while retries and per-platform reposts still reuse their own.
      dedupeKey: `social:${args.postId ?? ""}:${storyFingerprint(args)}:${[...args.platforms].sort().join(",")}:${args.ap.tone}:0:${args.linkInComment ? "c" : "b"}:${unified ? "u" : "p"}:${(args.strategyBrief ?? "").length}:${args.variantKey ?? ""}`,
      cacheTtlMinutes: 1440,

      system: `${socialStyleGuide}
${args.strategyBrief ? `\n${args.strategyBrief}\n` : ""}

You are the Mwenendo social editor. You write platform-native social leads for published news articles.

Absolute rules:
- Accurate to the article. Never assert anything the article does not support.
- No clickbait, no manufactured urgency, no "you won't believe", no withheld payoff, no exaggeration, no ALL CAPS, no emoji spam (at most one, only if natural).
- Write with a genuine curiosity gap: open on the surprising, human or consequential detail and tease where the story goes without spelling out the whole resolution. Everything you imply must be true and delivered by the article.
- Model the register on: "They thought the tank was escape-proof... until this sea genius proved them wrong." Vivid, plain, a little witty, never sensational.
- Language must be simple and conversational — short words, short sentences, no jargon. Light humour and personality are welcome, EXCEPT on tragedy, death, disaster or crisis stories, where the tone stays plain, respectful and serious.
- BANNED OPENERS: never begin with a canned, content-free line. Forbidden in every form: "There is more to this than the headline", "Here is what is actually going on", "The detail most people missed", "Worth a closer look", "The part that matters", "In simple terms", "You need to know this", "Let us break this down". Start on the story itself: a named actor, a real figure or the consequence.
- COMPLETE SENTENCES ONLY. Every sentence must finish cleanly with a full stop. Never end on "and", "but", "as", "with", "to", "of", "amid" or any other joining word, never trail off with "...", never leave a clause hanging. Count your characters and write shorter rather than letting a sentence be cut.
- Tone: ${tone}.
${unified ? "- One post, one wording, sent unchanged to every network." : "- Never reuse the same wording across platforms: each lead is written fresh for its platform, at that platform's own length."}

- Do not include the URL in the text; it is handled separately.${
        args.linkInComment
          ? '\n- On Facebook and LinkedIn the link is posted as the first comment, so the post itself must stand on its own: it must make complete sense and be worth reading with no link visible. Never write "link below", "link in comments", "read more" or any pointer to the link.'
          : ""
      }
${unified ? tagRule : legacyTagRule}

Business-first framing (Mwenendo is a business publication):
- Lead on the human and financial consequence, not the institutional event. "Loan repayments are about to get cheaper" beats "CBK revises the CBR".
- Where the story carries a number, use one real figure from the article and make it mean something.
- Never post a bare headline plus link: the post must be properly packaged for a social feed.

${
  unified
    ? `Write ONE post only, under the key "unified". The identical copy is published to Facebook, X and LinkedIn, which are equal destinations: no network is favoured and none gets its own version.
- One or two short, intriguing sentences, ideally 90 to 160 characters in total and never more than 180 so the whole post also fits X. No line breaks, no third sentence, no bullets, no mini-brief.
- It must read naturally in a Facebook feed, an X timeline and a LinkedIn feed alike: plain, specific, businesslike but human, teasing the turn in the story without giving away the payoff. Write to the three editor-approved leads in the REFERENCE STANDARD above: choose one angle and one trigger, and speak to the reader's own money. Further register: "Kenyan firms keep getting turned away by lenders, and the reason is sitting in their own filing cabinets."`
    : `Platform craft (the lead is NOT the same length on every network: write each one to its own budget and never reuse another platform's wording):
- facebook: one or two complete sentences, 120 to 220 characters. Conversational and human, led by the consequence for people or businesses. Real intrigue, never clickbait, and it must make full sense with no link visible.
- twitter: one or two short complete sentences, 100 to 180 characters in total. Sharp and fast: the tension or the number first. Nothing may be cut short to hit the limit.
- linkedin: two complete sentences, 180 to 320 characters. Professional and analytical: what the development signals for companies, investors, the market or the wider economy. No hype, no hashtag stuffing.
- whatsapp: a bolded headline line using *asterisks*, then one or two complete sentences, 150 to 250 characters in the body: what this means directly for the reader's money, job, bills or business.
- instagram: one complete punchy line up to 200 characters that works as a caption under a stat or quote card.
- tiktok: one complete spoken hook that makes someone stop scrolling, followed by the promise of a plain-English explanation.`
}

Image text (field "image_text"):
- A short, bold phrase burned onto the preview image itself, in the style of a broadcaster's picture post.
- FORMULA (mandatory): PROPER NOUN + STRONG ACTION VERB + CLEAR NEWS ANGLE. Name the company, person or institution, have them act, and state the specific development, decision, result or change. A reader scrolling Facebook, X, LinkedIn or WhatsApp on a phone must see who is involved and what happened almost instantly.
- CREATIVE, NOT FORMULAIC: write like a professional headline writer, not a template. Vary structure and rhythm from post to post. Reference standard: "Safaricom Takes M-Pesa Into Its Next Growth Phase", "KCB Sets Its Sights on Africa's Next Growth Markets", "Kenya Shilling Stages a Stronger Comeback", "Dangote Bets Bigger on Africa's Industrial Future". Favour strong verbs: bets, cuts, raises, targets, shifts, overtakes, doubles, slashes, signals, reshapes, pushes, builds, opens, tightens, revives, accelerates. Cut every unnecessary word. DO NOT default to "X does Y as/with/and/amid Z" connectors; use one only when it is genuinely the sharpest construction. Never distort the facts for drama.
- It must work INDEPENDENTLY as the main text on the card: never a continuation of the social lead. The strap earns the attention, the social lead earns the click, the article earns the trust.
- NEVER vague, generic or sensational: no "Big Changes Are Coming to Kenya's Economy", "A Major Development You Need to Know", "What This Means for You", "You Won't Believe...", "making a big move". Specific and accurate always beats mysterious.
- HARD LIMIT: 10 to 15 words (no fewer than 10, no more than 15) and no more than ${OVERLAY_MAX_CHARS - 8} characters in total, including spaces. It is rendered at most ${OVERLAY_MAX_LINES} lines of about 22 characters, so count the characters before you answer and rewrite shorter if it is longer.
- It must be a COMPLETE, self-contained thought that finishes cleanly. Never end on "and", "but", "as", "with", "to", "of", "after", "while" or any other dangling word, and never trail off with "..." or a cut-off clause.
- Grammar must be flawless: correct spelling, correct subject-verb agreement, correct tense, no missing words, no stray punctuation. Read it back once and fix anything clumsy before answering.
- Simple everyday English only. No jargon, no acronyms a normal reader would not know, no officialese, no business or policy buzzwords. If a shorter common word exists, use it.
- ${STRAP_HOOK_RULE}
- Catchy is required: make it land like a strong broadcast strap. Some intrigue is welcome, a real curiosity gap that teases where the story goes, but every word must be true to the article and it must never become clickbait or withhold the point entirely.
- No full stop at the end, no quotation marks, no hashtags, no URL, no emoji, no CTA, minimal punctuation.
- Headline Case (every significant word capitalised, small joining words lowercase, official names such as EPRA and SHA exact), never ALL CAPS.
- It must NOT repeat the headline verbatim and must NOT repeat the social lead — the image text carries the sharp takeaway, the lead adds the context.
- On platforms where no image is used it may simply restate the key takeaway.

Uniqueness (critical):
- This package is written for ONE specific article. Never fall back on a house template, a stock opener or wording you have used for another story.
- The lead must not repeat the headline or the article's opening paragraph. Find a different true detail from the body and open on that.
- If a list of already-used phrases is supplied, treat every one of them as burned: do not reuse them, reorder them or lightly reword them.`,

      user: `HEADLINE: ${args.headline}
STANDFIRST: ${args.standfirst}
CATEGORY: ${args.category}
STORY ID: ${args.postId ?? storyFingerprint(args)}
${
  avoid.length
    ? `ALREADY USED ON RECENT POSTS (do not reuse, rephrase or lightly edit any of these):\n${avoid.map((p) => `- ${p}`).join("\n")}\n`
    : ""
}ARTICLE (trimmed):
${args.bodyMd.slice(0, 3500)}`,

      schema: {
        type: "object",
        properties: Object.fromEntries(
          keys.map((p) => [
            p,
            {
              type: "object",
              properties: {
                text: { type: "string" },
                hashtags: { type: "array", items: { type: "string" } },
                image_text: { type: "string" },
              },
              required: ["text", "hashtags", "image_text"],
              additionalProperties: false,
            },
          ]),
        ),
        required: keys,
        additionalProperties: false,
      },
      temperature: 0.7,
    });

  // A generic headline-plus-standfirst dump is not an Mwenendo social lead, so a
  // failed or thin AI package is retried on the cheaper model before we fall
  // back. A failure (AI budget, provider outage) must never block distribution:
  // any platform the model did not deliver is filled deterministically from the
  // article itself so the post still goes out with its link and image text.
  const avoidSet = new Set(avoid.map((p) => p.toLowerCase()));
  const entryOk = (e: SocialPackage[string] | undefined) => {
    const text = (e?.text ?? "").trim();
    if (!isUsableSocialLead(text)) return false;
    if (avoidSet.has(text.toLowerCase())) return false; // never reuse a recent lead
    // The strap must be complete, active-voice house style and renderable
    // inside the image safe area, checked deterministically (no AI cost).
    return validateImageText(e?.image_text ?? "", args.headline).ok;
  };

  const merged: SocialPackage = {};
  for (const tier of ["standard", "lite"] as const) {
    if (keys.every((k) => entryOk(merged[k]))) break;
    try {
      const out = await attempt(tier);
      for (const k of keys) {
        if (!entryOk(merged[k]) && entryOk(out?.[k])) merged[k] = out![k]!;
      }
    } catch (e) {
      console.warn(`[autopost] social package failed on ${tier} tier:`, (e as Error)?.message);
      // Budget and provider refusals are account-wide, not tier-specific:
      // trying the cheaper model only books a second skipped call.
      const name = (e as Error)?.name;
      if (name === "AiBudgetExceeded" || name === "AiUnavailable") break;
    }
  }

  for (const k of keys) {
    if (!entryOk(merged[k])) {
      console.warn(`[autopost] using deterministic social lead for ${k}`);
      merged[k] = deterministicEntry(k, args);
    }
    // Final gate: validate → repair → re-validate the strap before it can ever
    // be burned onto a picture. Grammar, active voice, clarity and truncation
    // are all settled here, not at render time.
    const entry = merged[k]!;
    const draft = composeImageText({ [k]: entry }, k, args.headline, args.standfirst);
    let strapText = draft;
    try {
      const checked = await ensureImageText({
        draft,
        headline: args.headline,
        standfirst: args.standfirst,
        bodyMd: args.bodyMd,
        postId: args.postId ?? null,
      });
      if (!checked.ok) {
        console.warn(
          `[autopost] image text still imperfect for ${k}, using headline:`,
          checked.issues.join(", "),
        );
        strapText = fitOverlayText(args.headline).text;
      } else {
        strapText = checked.text;
      }
    } catch (e) {
      // Strap repair is an optional AI pass; its failure never cancels a post.
      console.warn(`[autopost] image text repair unavailable for ${k}:`, (e as Error)?.message);
    }
    merged[k] = { ...entry, image_text: strapText };
  }
  // One post, fanned out identically to every destination.
  if (unified) {
    const shared = merged[UNIFIED_KEY]!;
    return Object.fromEntries(args.platforms.map((p) => [p, shared])) as SocialPackage;
  }
  return merged;
}

const LIBRARY_STOPWORDS = new Set(
  "the a an and or of in on at to for from with by as is are was were be has have had its it this that after before over under into amid new says said will could may plans plan kenya kenyan africa african billion million".split(
    " ",
  ),
);

/** Significant, comparable terms in a headline (lowercased, no stopwords). */
function topicTerms(text: string): Set<string> {
  return new Set(
    stripEmDashes(String(text ?? ""))
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !LIBRARY_STOPWORDS.has(w)),
  );
}

/**
 * A reused picture must actually belong to the same story world. One shared
 * word is not enough: a health story must never inherit a cement photograph
 * because both headlines happen to contain the same short token.
 */
function isTopicallyRelevant(headline: string, candidate: string): boolean {
  const a = topicTerms(headline);
  const b = topicTerms(candidate);
  let shared = 0;
  let distinctive = false;
  for (const term of a) {
    if (!b.has(term)) continue;
    shared += 1;
    if (term.length >= 7) distinctive = true;
  }
  return shared >= 2 || distinctive;
}

/**
 * Find a relevant, reusable photograph already in the Mwenendo library for a
 * story. Proper nouns in the headline (companies, people, places) are tried
 * first, then other meaningful words, and every candidate must pass a topical
 * relevance test before it is reused. Zero AI cost.
 */
async function findLibraryPictureFor(
  headline: string,
  postId?: string | null,
): Promise<string | null> {
  const { searchImageLibrary } = await import("./visual-assets.server");
  const words = stripEmDashes(headline)
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const proper = words.filter(
    (w, i) =>
      i > 0 && /^\p{Lu}/u.test(w) && w.length > 3 && !LIBRARY_STOPWORDS.has(w.toLowerCase()),
  );
  const others = words.filter((w) => w.length > 4 && !LIBRARY_STOPWORDS.has(w.toLowerCase()));
  const terms = [...new Set([...proper, ...others])].slice(0, 5);
  for (const term of terms) {
    const matches = await searchImageLibrary(term, 6);
    const hit = matches.find(
      (m) => m.reusable && m.story_id !== postId && isTopicallyRelevant(headline, m.headline),
    );
    if (hit) {
      const { data } = await firestoreAdmin
        .from("newsroom_visual_assets")
        .select("id")
        .eq("asset_url", hit.asset_url)
        .limit(1);
      const id = (data?.[0] as { id?: string } | undefined)?.id;
      const { noteReuse, recordVisualAsset } = await import("./visual-assets.server");
      if (id) await noteReuse(id);
      else
        await recordVisualAsset({
          ref: { articleId: postId ?? null },
          purpose: "source-photo",
          aspect: "cover",
          assetUrl: hit.asset_url,
          source: "existing",
        });
      return hit.asset_url;
    }
  }
  return null;
}

/** Stable 32-bit hash — used for per-article variation and cache identity. */
function hash32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/** Identity of the story itself, so two articles can never share a package. */
function storyFingerprint(args: { headline: string; standfirst: string; bodyMd: string }): string {
  return hash32(
    `${args.headline}\u0000${args.standfirst}\u0000${(args.bodyMd ?? "").slice(0, 2000)}`,
  ).toString(36);
}

/** Sentences of the article body, cleaned of markdown, longest-first useful ones kept. */
function bodySentences(bodyMd: string): string[] {
  return stripEmDashes(bodyMd ?? "")
    .replace(/^#.*$/gm, " ")
    .replace(/\[\[embed:[^\]]*\]\]/g, " ")
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/[*_>`#]/g, "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 45 && s.length <= 240);
}

/**
 * Deterministic, house-style social lead used when the AI package is
 * unavailable. It is built from THIS article's own sentences and varied by a
 * hash of the story, so two articles never end up with the same lead or strap.
 */
function deterministicEntry(
  platform: string,
  args: { headline: string; standfirst: string; bodyMd: string; category: string },
): SocialPackage[string] {
  const headline = stripEmDashes(args.headline).trim();
  const standfirst = stripEmDashes(args.standfirst).trim();
  const sentences = bodySentences(args.bodyMd);
  const seed = hash32(`${headline}|${standfirst}`);

  // Pick different sentences per article so leads never read as copy-paste.
  const detail = sentences.length ? sentences[seed % sentences.length]! : "";
  const consequence =
    sentences.length > 1 ? sentences[(seed + 1 + sentences.length) % sentences.length]! : "";

  // Candidate sentences, in the order a lead should try them. No canned opener
  // is ever prefixed: the lead starts on the story itself.
  const pool = [standfirst, detail, consequence, headline]
    .map((v) => stripLeadBoilerplate(v))
    .filter((v, i, a) => v && a.indexOf(v) === i);

  const budget = leadBudget(platform);
  const body = wholeSentences(pool, budget.max, budget.sentences);
  const safe = body || wholeSentences([headline], budget.max, 1) || headline;

  const text = platform === "whatsapp" ? `*${headline}*\n\n${safe}` : safe;

  // Image strap: the article's own compliant headline. Standfirst or body
  // sentences produced wrong, off-guideline straps, so they are never used.
  const strap = fitOverlayText(headline).text;

  // Hashtags are an X-only house feature; Facebook and WhatsApp stay clean.

  const hashtags = [] as string[];
  return { text: text.trim(), hashtags, image_text: strap };
}

// Lead shaping rules (per-platform budgets, banned openers, whole-sentence
// building) live in ./social-lead so the newsroom editors can apply the same
// rules in the browser.

/**
 * House rule: hashtags appear on X posts only (1 to 3). Facebook, LinkedIn
 * and WhatsApp carry none.
 */
export function allowsHashtags(platform: string): boolean {
  const p = String(platform ?? "").toLowerCase();
  return p === "x" || p === "twitter";
}

/** Remove hashtags (and the whitespace they leave behind) from a post body. */
export function stripHashtags(text: string): string {
  return String(text ?? "")
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function composeSocialText(
  platform: string,
  pkg: SocialPackage | null,
  fallback: { headline: string; standfirst: string },
  ap: AutoPostConfig,
  url: string | null,
  /** Facebook / X: the link lives in the first comment, never in the caption. */
  linkInComment = false,
  /** Verified photo owner, printed as "Photo: X" after the lead. */
  photoCredit: string | null = null,
  /** The article's format: Fact Check and Opinion copy always says which it is. */
  contentType: string | null = null,
  imageType: string | null = null,
  postKind = "picture",
): string {
  const entry = pkg?.[platform];
  const lead =
    entry?.text?.trim() ||
    (platform === "whatsapp"
      ? `*${fallback.headline}*\n\n${fallback.standfirst}`
      : `${fallback.headline}\n\n${fallback.standfirst}`);

  // Every post carries at least three tags, with at least one specific to the
  // story. If the model returned fewer, the house tags top it up.
  let tags = "";
  if (allowsHashtags(platform)) {
    const source =
      entry?.hashtags ??
      (pkg as Record<string, { hashtags?: string[] }> | null)?.[UNIFIED_KEY]?.hashtags;
    const clean = (Array.isArray(source) ? source : [])
      .map(
        (t) =>
          `#${String(t)
            .replace(/^#/, "")
            .replace(/[^\p{L}\p{N}_]/gu, "")}`,
      )
      .filter((t) => t.length > 2);
    for (const fallbackTag of ["#Mwenendo", "#KenyaBusiness", "#Markets"]) {
      if (clean.length >= 3) break;
      if (!clean.some((t) => t.toLowerCase() === fallbackTag.toLowerCase()))
        clean.push(fallbackTag);
    }
    const seen = new Set<string>();
    tags = clean
      .filter((t) => (seen.has(t.toLowerCase()) ? false : (seen.add(t.toLowerCase()), true)))
      .slice(0, 3)
      .join(" ");
  }

  // House rule: on Facebook and X the article URL NEVER sits in the caption.
  // The caption carries the lead plus the CTA and the link ships as the first
  // comment. Every other network keeps the single house link line in the body.
  let body = tidySocialLead(
    platform,
    labelSocialCopy(
      stripEmDashes(
        stripStandaloneNewsSource(stripPictureMetadata(lead).replace(/https?:\/\/\S+/g, "")),
      ).trim(),
      contentType,
    ),
  );
  if (!allowsHashtags(platform)) body = stripHashtags(body);
  if (postKind === "picture") {
    return picturePostCaption(platform, body, {
      photoCredit,
      imageType,
      link: !linkInComment && url ? (clickableArticleLink(url) ?? url) : null,
      tags,
    });
  }
  const parts = [body];
  if (linkInComment) {
    parts.push(LINK_COMMENT_CTA);
  } else if (url) {
    parts.push(`${clickableArticleLink(url) ?? url}`);
  }

  if (tags) parts.push(tags);
  return parts.filter(Boolean).join("\n\n");
}

/** Legacy disclaimer text, no longer added to social posts (kept for cleanup). */
export const SOCIAL_DISCLAIMER =
  "AI images used for illustrative purposes. All news and stories are factual.";

/** Strip the legacy disclaimer from a post body. Social leads no longer carry it. */
export function withDisclaimer(text: string): string {
  return text
    .replace(
      /AI images used for illustrative purposes\.\s*All news and stories are factual\./gi,
      "",
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * House CTA attached to the picture lead's paragraph whenever the article
 * link ships as the first comment instead of sitting in the caption.
 */
export const LINK_COMMENT_CTA = "Full story in comments.";

/**
 * The first comment / reply that carries the SHORT article link
 * (go.mwenendoafrica.business/<code>), which redirects to the exact article.
 */
export function composeLinkComment(
  platform: string,
  url: string,
  postKind?: string | null,
): string {
  const link = clickableArticleLink(url) ?? url;
  return `Full story: ${tagSocialLink(link, platform, postKind)}`;
}

/** Networks where an admin may deliberately opt a single post into a first comment.
 * X is excluded: it has no usable first-comment delivery, so the link stays in the post. */
const MANUAL_COMMENT_PLATFORMS = new Set(["facebook", "threads", "linkedin"]);

/** Per-post override: the admin explicitly asked for the link as first comment. */
export function manualLinkComment(platform: string, flag: boolean | null | undefined): boolean {
  return flag === true && MANUAL_COMMENT_PLATFORMS.has(String(platform).toLowerCase());
}

/** The link as it appears inside the social lead: the short URL, nothing else. */
export function inlineArticleLink(url: string): string {
  return `${clickableArticleLink(url) ?? url}`;
}

/**
 * Networks where Publer supports a follow-up (first) comment: Facebook Pages,
 * LinkedIn and Threads. X is deliberately excluded: our X integration cannot
 * add a first comment reliably, so the article URL stays in the post body.
 */
const LINK_COMMENT_PLATFORMS = new Set<string>(["facebook", "linkedin", "threads"]);

/**
 * Hard house rule: Facebook and LinkedIn NEVER go out without the article
 * link as the first comment. A saved toggle cannot turn it off on these
 * networks; delivery blocks instead of posting without the comment.
 */
const MANDATORY_LINK_COMMENT = new Set<string>(["facebook", "linkedin"]);

export function usesLinkComment(platform: string, enabled: boolean): boolean {
  const p = String(platform).toLowerCase();
  if (MANDATORY_LINK_COMMENT.has(p)) return true;
  return enabled && LINK_COMMENT_PLATFORMS.has(p);
}

/**
 * Publer takes follow-up comments ONLY inside each `accounts[]` entry as
 * `comments: [{ text }]`. Post-level or network-level `details` keys are
 * ignored, which is why the "Full story here" comment never appeared.
 */
/**
 * Fallback delivery through Buffer when Publer refuses a post. Sends the same
 * caption, card image and first-comment link. Returns true only when Buffer
 * accepted the post; the row is then recorded as published with its Buffer
 * reference so it is never sent again.
 */
async function bufferFailover(
  row: any,
  platform: string,
  bodyText: string,
  firstComment: string | null,
  publerError: string | null,
): Promise<boolean> {
  try {
    const { bufferConfigured, bufferChannelFor, buildBufferPostInput, bufferPublishNow } =
      await import("@/lib/buffer.server");
    if (!bufferConfigured() || (!row.image_url && !row.card_spec?.videoUrl)) return false;
    const channel = await bufferChannelFor(platform);
    if (!channel) return false;
    const { resolveFetchableUrl } = await import("@/lib/publer.server");
    const imageUrl = row.image_url ? await resolveFetchableUrl(row.image_url) : "";
    const rawVideo = (row.card_spec as { videoUrl?: string | null } | null)?.videoUrl ?? null;
    const videoUrl = rawVideo ? await resolveFetchableUrl(rawVideo) : null;
    const seconds = Number((row.card_spec as { videoSeconds?: number } | null)?.videoSeconds);
    const videoLength = {
      ...(seconds > 0 ? { videoSeconds: seconds } : {}),
      ...((row.card_spec as { videoWide?: boolean } | null)?.videoWide ? { videoWide: true } : {}),
    };
    const { isFirstCommentPlanError, inlineLinkBody } = await import("@/lib/buffer.server");
    let inlined = false;
    let result;
    try {
      result = await bufferPublishNow(
        buildBufferPostInput({
          channelId: channel.id,
          platform,
          text: bodyText,
          imageUrl,
          firstComment,
          videoUrl,
          ...videoLength,
          title: row.card_spec?.reelHeadline || row.headline,
        }),
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!firstComment || !row.link_url || !isFirstCommentPlanError(msg)) throw e;
      // Buffer plan cannot add first comments: put the link in the caption instead.
      result = await bufferPublishNow(
        buildBufferPostInput({
          channelId: channel.id,
          platform,
          text: inlineLinkBody(bodyText, row.link_url),
          imageUrl,
          firstComment: null,
          videoUrl,
          ...videoLength,
          title: row.card_spec?.reelHeadline || row.headline,
        }),
      );
      inlined = true;
      firstComment = null;
    }
    const now = new Date().toISOString();
    await firestoreAdmin
      .from("newsroom_social_queue")
      .update({
        // Buffer shareNow acceptance means the post is live; LinkedIn returns its link later.
        status: "published",
        published_at: now,
        sent_at: now,
        publer_post_id: `buffer:${result.id}`,
        permalink: result.link,
        account_id: `buffer:${channel.id}`,
        account_label: `Buffer: ${channel.displayName ?? channel.name}`,
        attempts: (row.attempts ?? 0) + 1,
        paused: false,
        last_error: inlined
          ? "Sent via Buffer with the link in the caption (Buffer plan does not allow first comments)"
          : publerError
            ? `Sent via Buffer after Publer failed: ${publerError}`.slice(0, 500)
            : null,
        ...(inlined
          ? {
              comment_status: "skipped",
              comment_error: "Link placed in caption: Buffer plan blocks first comments",
            }
          : {}),
        ...(firstComment
          ? { comment_status: "posted", comment_error: null, comment_text: firstComment }
          : {}),
      } as never)
      .eq("id", row.id);
    if (row.data_card_id) {
      await firestoreAdmin
        .from("newsroom_data_cards")
        .update({ status: "published", published_at: now } as never)
        .eq("id", row.data_card_id);
    }
    if (row.quote_card_id) {
      await firestoreAdmin
        .from("newsroom_quote_cards")
        .update({ status: "published", published_at: now } as never)
        .eq("id", row.quote_card_id);
    }
    return true;
  } catch (e) {
    console.error("[newsroom] Buffer failover failed", e instanceof Error ? e.message : e);
    return false;
  }
}

export function accountComments(comment: string): Array<Record<string, unknown>> {
  return [{ text: comment }];
}

/** Strip any house link line, CTA or bare URL so we can append exactly one. */
function stripLinkArtifacts(text: string): string {
  return String(text ?? "")
    .replace(/\bFull\s+(article|story)\s*(here)?\s*:?\s*https?:\/\/\S+/gi, "")
    .replace(/\bRead\s+Full\s+(Article|Story)\s*Here\s*:?/gi, "")
    .replace(/\bFull\s+story\s+in\s+comments\.?/gi, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * News-source credits belong inside the article, not in its social lead.
 * Remove legacy standalone source lines while preserving photo-credit lines,
 * which are allowed when a user-uploaded picture requires attribution.
 */
function stripStandaloneNewsSource(text: string): string {
  return String(text ?? "")
    .replace(/(?:^|\n)[ \t]*(?:news[ \t]+)?sources?[ \t]*:[^\n]*/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Final house pass on a social lead, applied to newly written copy and to copy
 * written before these rules existed:
 *   - canned openers ("There is more to this than the headline") are removed
 *   - the lead is rebuilt from WHOLE sentences only, so it never hangs, never
 *     trails off and never ends mid-clause
 *   - the length is the target platform's own budget, not one shared number
 */
export { tidySocialLead } from "./social-lead";

/**
 * The exact body Mwenendo ships to the network. Single source of truth so a
 * correction pushed to a live post keeps the original picture-post format.
 *
 * When the link ships as the first comment (Facebook / X) the caption carries
 * the CTA "Full story in comments." and no URL at all. Otherwise exactly ONE
 * link is appended, in the house format "Full article: <url>".
 */
export function composeDeliveryBody(
  platform: string,
  text: string,
  linkUrl: string | null | undefined,
  linkInComment = false,
  postKind?: string | null,
): string {
  const p = String(platform).toLowerCase();
  if (!postKind || postKind === "picture") {
    const tags = allowsHashtags(p)
      ? (text.match(/(?:^|\s)#[\p{L}\p{N}_]+/gu) ?? []).map((tag) => tag.trim()).join(" ")
      : "";
    return picturePostCaption(p, withDisclaimer(stripEmDashes(stripStandaloneNewsSource(text))), {
      link:
        !linkInComment && linkUrl ? tagSocialLink(inlineArticleLink(linkUrl), p, postKind) : null,
      tags,
    });
  }
  let body = tidySocialLead(p, stripEmDashes(stripStandaloneNewsSource(stripLinkArtifacts(text))));
  if (!allowsHashtags(p)) body = stripHashtags(body);

  const link = (linkUrl ?? "").trim();
  if (linkInComment) {
    body = `${withDisclaimer(body)}\n\n${LINK_COMMENT_CTA}`;
  } else if (link) {
    body = `${withDisclaimer(body)}\n\n${tagSocialLink(inlineArticleLink(link), p, postKind)}`;
  }
  return withDisclaimer(stripEmDashes(body));
}

/**
 * House rule: overlay text is never shouted. Any ALL-CAPS run of 4+ letters is
 * softened to sentence case (short acronyms like SHA, NHIF, KRA stay intact).
 */
function deshout(text: string): string {
  const words = text.split(" ").map((w) => {
    const letters = w.replace(/[^A-Za-z]/g, "");
    if (letters.length >= 4 && letters === letters.toUpperCase()) {
      return w.charAt(0) + w.slice(1).toLowerCase();
    }
    return w;
  });
  const out = words.join(" ");
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * Make an overlay phrase safe to burn onto an image. Fitting (safe area, line
 * count, intelligent shortening, no mid-word or mid-thought cuts) lives in
 * ./overlay-fit so the editor preview validates the exact same result.
 */
export function tidyOverlay(input: string, max = OVERLAY_MAX_CHARS): string {
  return fitOverlay(input, max);
}

/**
 * Short bold phrase burned onto the preview image. Falls back through the
 * standfirst to the headline, and always returns text that fits the safe area
 * complete and unclipped.
 */
export function composeImageText(
  pkg: SocialPackage | null,
  platform: string,
  headline: string,
  standfirst?: string,
  contentType?: string | null,
): string {
  const key = platform === "twitter" || platform === "x" ? "facebook" : platform;
  // Only a strap that passes the house picture-post rules may be used. The
  // article's own published headline is the trusted fallback: a sentence
  // lifted from the standfirst is never burned onto the card, because it is
  // often a fragment, a claim out of context or simply the wrong line.
  // The card headline must stand alone as a complete headline, never a
  // sentence lifted from the lead or body. The article's own headline comes
  // first; an AI strap is only used when it reads as a headline (no final
  // full stop, no sentence-style opening such as "The ..." or a date).
  const headlineFit = fitOverlayText(headline);
  if (
    headlineFit.fits &&
    fitOverlayText(headline).text === headline.replace(/[.!?]+$/, "").trim() &&
    validateImageText(headlineFit.text, undefined, contentType).ok
  ) {
    return headlineFit.text;
  }
  const candidates = [pkg?.[key]?.image_text, pkg?.[platform]?.image_text];
  for (const candidate of candidates) {
    const text = (candidate ?? "").trim();
    if (!text || !looksLikeHeadline(text)) continue;
    const fit = fitOverlayText(text);
    if (fit.fits && validateImageText(text, headline, contentType).ok) return fit.text;
  }
  if (headlineFit.fits && validateImageText(headline, undefined, contentType).ok)
    return headlineFit.text;
  void standfirst;
  void firstSentence;
  // Never fall back to a chopped headline: a blank strap holds the post for a rewrite.
  return "";
}

/** True when a strap reads as a standalone headline rather than a body sentence. */
export function looksLikeHeadline(text: string): boolean {
  const t = text.trim();
  if (/[.;:]$/.test(t)) return false;
  if (/^(?:the|a|an|it|this|that|these|those|its|their|he|she|they|from|on|in|by|\d)/i.test(t))
    return false;
  if (/\b(?:the same|last year|this year|in the period)$/i.test(t)) return false;
  return true;
}

/** First complete sentence of a passage, used as an overlay fallback. */
function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const m = clean.match(/^(.{20,140}?[.!?])\s/);
  return (m?.[1] ?? clean).replace(/[.!?]+$/, "");
}

// ─────────────────────────────── Platform preview image

function sizeFor(ap: AutoPostConfig, platform: Platform): CoverSize {
  const orientation = ap.image_orientation ?? "auto";
  if (orientation !== "auto" && ORIENTATION_SIZE[orientation]) {
    return ORIENTATION_SIZE[orientation] as CoverSize;
  }
  return PLATFORM_SIZE[platform];
}

/**
 * Resolves the preview image for one platform. Images are generated per
 * aspect ratio and cached in `cache` so two platforms that share a canvas
 * never pay for the same render twice.
 */
/**
 * Tracks whether a cached picture URL already carries the finished house card.
 * A plain photograph is composed later in the newsroom browser.
 */
const composedCache = new Map<string, boolean>();

async function resolveImage(args: {
  ap: AutoPostConfig;
  platform: Platform;
  ownerId: string | null;
  postId: string;
  headline: string;
  standfirst: string;
  category: string;
  coverUrl: string | null;
  /** Burned into the image (Facebook picture-post treatment). */
  overlayText?: string | null;
  /** Renders the BREAKING NEWS header variant. */
  breaking?: boolean;
  /** Optional supporting line under the headline. */
  contextLine?: string | null;
  cache: Map<string, string | null>;
}): Promise<{ url: string | null; aspect: string | null; composed: boolean }> {
  const size = sizeFor(args.ap, args.platform);
  // Every network receives the same locally composed house card, whatever the
  // global image mode says. The editor can replace only its text or photograph.
  const pictureNetwork =
    args.platform === "facebook" || args.platform === "twitter" || args.platform === "linkedin";
  if (!pictureNetwork) {
    if (args.ap.image_mode === "none") return { url: null, aspect: null, composed: true };
    const overlayWanted = !!(args.overlayText ?? "").trim();
    if (args.ap.image_mode === "reuse_cover" && args.coverUrl && !overlayWanted) {
      return { url: args.coverUrl, aspect: "cover", composed: true };
    }
  }
  if (!args.ownerId) {
    return {
      url: args.coverUrl,
      aspect: args.coverUrl ? size : null,
      // An article cover is the source photograph, not a finished picture
      // post. Keep the template active so the photograph and strap are drawn
      // together instead of alternately hiding one another.
      composed: !pictureNetwork,
    };
  }

  const overlay = (args.overlayText ?? "").trim();
  const key = `${size}:${overlay}:${args.category}:${args.breaking ? "brk" : ""}:${args.contextLine ?? ""}`;
  if (args.cache.has(key)) {
    const cached = args.cache.get(key) ?? null;
    const generatedComposed = composedCache.get(key) ?? false;
    return {
      // When server-side artwork is unavailable, retain the article cover as
      // the source photograph. The browser worker will compose the final card.
      url: pictureNetwork ? (cached ?? args.coverUrl) : (cached ?? args.coverUrl),
      aspect: size,
      composed: pictureNetwork ? Boolean(cached) && generatedComposed : generatedComposed,
    };
  }

  const render = () =>
    generateNewsroomCover({
      ownerId: args.ownerId!,
      storyId: args.postId,
      headline: args.headline,
      purpose: "picture-post",
      standfirst: args.standfirst,
      topic: args.category,
      size,
      variant: `social-picture-${size}`,
      artDirection: PLATFORM_ART_DIRECTION[args.platform],
      overlayText: overlay || null,
      category: args.category,
      breaking: args.breaking ?? false,
      contextLine: args.contextLine ?? null,
      humanImageSource:
        args.coverUrl && !isComposedPreviewUrl(args.coverUrl) ? args.coverUrl : null,
    });

  // A failed render (AI credits exhausted, provider outage, no photograph on
  // file) must never cancel the post: the row is still created and simply
  // waits for an editor to upload or regenerate the picture.
  let generated: { url: string | null; composed?: boolean } | null = null;
  try {
    generated = await render();
  } catch (e) {
    console.warn(`[autopost] card render failed for ${args.postId}:`, (e as Error)?.message);
  }
  args.cache.set(key, generated?.url ?? null);
  // "Finished card" is only true when a real file came back already carrying
  // the burned-in headline. A missing or plain photograph must stay false so
  // the newsroom draws the house template (headline, chip, ribbon) over it.
  const composed = Boolean(generated?.url) && generated?.composed !== false;
  composedCache.set(key, composed);
  return {
    // Paid generation may be disabled. A real article cover must still flow
    // into the deterministic browser compositor so every card contains both
    // its photograph and its headline.
    url: pictureNetwork ? (generated?.url ?? args.coverUrl) : (generated?.url ?? args.coverUrl),
    aspect: size,
    composed: pictureNetwork ? Boolean(generated?.url) && composed : composed,
  };
}

/** True when the story should carry the BREAKING NEWS header variant. */
export function isBreaking(category?: string | null, headline?: string | null): boolean {
  const c = (category ?? "").toLowerCase();
  if (/breaking|urgent/.test(c)) return true;
  return /^(breaking|just in|urgent|developing)\b/i.test((headline ?? "").trim());
}

// ─────────────────────────────── Enqueue

/**
 * Looks up the article's editorial content type and decides whether the story
 * must be distributed immediately (Breaking News / News Story).
 */
async function isImmediateArticle(
  postId: string | null | undefined,
  category?: string | null,
  headline?: string | null,
): Promise<boolean> {
  const { isImmediateContentType } = await import("./immediate");
  let contentType: string | null = null;
  if (postId) {
    const { data } = await firestoreAdmin
      .from("news_posts")
      .select("content_type")
      .eq("id", postId)
      .maybeSingle();
    contentType = (data as { content_type?: string | null } | null)?.content_type ?? null;
  }
  return isImmediateContentType(contentType, category, headline);
}

/** Content types that carry the OPINION label on the picture card. */

/**
 * What a story's social post needs before any picture or AI work: its
 * networks, card label, country, date and a lead drawn from the article alone.
 * Used by queues that must receive a story without waiting for another queue.
 */
export function articleSocialBasics(
  cfg: NewsroomConfig,
  story: {
    title: string;
    excerpt?: string | null;
    body?: string | null;
    category?: string | null;
    content_type?: string | null;
    geographies?: string[] | null;
    geo_scope?: string | null;
    published_at?: string | null;
    created_at?: string | null;
    image_type?: string | null;
    image_credit?: string | null;
  },
) {
  const ap = autopostConfig(cfg);
  const article = {
    headline: story.title,
    standfirst: story.excerpt ?? "",
    bodyMd: story.body ?? "",
    category: story.category ?? "news",
  };
  const breaking = isBreaking(article.category, article.headline);
  const photoCredit =
    story.image_type && story.image_type !== "ai"
      ? (story.image_credit ?? "").trim() || null
      : null;
  return {
    paused: Boolean(ap.emergency_pause),
    platforms: platformsOf(ap),
    breaking,
    cardLabel: resolveClassification({
      ...article,
      contentType: story.content_type ?? null,
      breaking,
    }).cardLabel,
    ...picturePostMetadata(story),
    usesComment: (platform: string) => usesLinkComment(platform, ap.link_in_comment !== false),
    lead: (platform: string, url: string) =>
      composeSocialText(
        platform,
        { [platform]: deterministicEntry(platform, article) } as SocialPackage,
        article,
        ap,
        url,
        usesLinkComment(platform, ap.link_in_comment !== false),
        photoCredit,
        story.content_type ?? null,
        story.image_type ?? null,
      ),
  };
}

export async function enqueueAutoPost(args: {
  cfg: NewsroomConfig;
  postId: string;
  leadId?: string | null;
  slug: string;
  headline: string;
  standfirst: string;
  bodyMd: string;
  category: string;
  coverUrl?: string | null;
  ownerId?: string | null;
  /** Restrict this run to specific platforms (manual editor-triggered posts). */
  onlyPlatforms?: Platform[];
  /** Manual posts bypass the enabled flag, daily cap and existing-row guard. */
  manual?: boolean;
  /**
   * Force immediate distribution (no scheduling offset). Left undefined the
   * article's own content type decides: Breaking News and News Stories always
   * go out immediately.
   */
  immediate?: boolean;
  /** Repost number for this article/platform pair (0 = original post). */
  repostSeq?: number;
  /** Repost schedule that produced this row, when any. */
  repostScheduleId?: string | null;
}): Promise<{ queued: number; skipped?: string }> {
  const ap = autopostConfig(args.cfg);
  // Only the emergency pause stops distribution. Facebook and X posts are
  // created for every published article, without fail.
  if (ap.emergency_pause) return { queued: 0, skipped: "paused" };
  const requested = args.onlyPlatforms;
  const platforms = requested?.length ? requested : platformsOf(ap);
  if (platforms.length === 0) return { queued: 0, skipped: "no_platforms" };

  // ── Classification gate. A picture post is NEVER generated before the
  // article carries a confirmed category and section: the card label, the
  // website section and the social distribution must always agree.
  let contentType: string | null = null;
  let articleMetadata: {
    country: string;
    publishedDate: string;
    photoCredit: string | null;
    imageType: string | null;
  } = { country: "World News", publishedDate: "", photoCredit: null, imageType: null };
  if (args.postId) {
    const { data } = await firestoreAdmin
      .from("news_posts")
      .select(
        "content_type, title, excerpt, body, geographies, geo_scope, published_at, created_at, image_type, image_credit",
      )
      .eq("id", args.postId)
      .maybeSingle();
    contentType = (data as { content_type?: string | null } | null)?.content_type ?? null;
    const imgMeta = (data ?? {}) as { image_type?: string | null; image_credit?: string | null };
    const photoCredit =
      imgMeta.image_type && imgMeta.image_type !== "ai"
        ? (imgMeta.image_credit ?? "").trim() || null
        : null;
    articleMetadata = {
      photoCredit,
      imageType: imgMeta.image_type ?? null,
      ...picturePostMetadata(
        (data ?? { title: args.headline }) as {
          title?: string | null;
          excerpt?: string | null;
          geographies?: string[] | null;
          geo_scope?: string | null;
          published_at?: string | null;
          created_at?: string | null;
        },
      ),
    };
  }
  const classification = resolveClassification({
    category: args.category,
    contentType,
    headline: args.headline,
    standfirst: args.standfirst,
    bodyMd: args.bodyMd,
    breaking: isBreaking(args.category, args.headline),
  });
  // An unfiled article still gets its Picture Posts: the card falls back to the
  // deterministic house label drawn from the story itself, and the editor can
  // correct the label in the post editor. Distribution is never cancelled.
  if (!classification.confirmed) {
    console.warn(
      `[autopost] ${args.slug}: article not filed to a pillar, using ${classification.cardLabel}`,
    );
  }

  // ── Social Media Strategy layer. The editable house strategy decides the
  // story's social priority and which networks genuinely deserve it, then
  // becomes the system brief the social editor model writes against.
  const { loadSocialStrategy } = await import("./social-strategy.server");
  const { triageStoryForSocial, socialStrategyBrief, toStrategyPlatform } =
    await import("./social-strategy");
  const strategy = await loadSocialStrategy();
  const triage = triageStoryForSocial({
    headline: args.headline,
    standfirst: args.standfirst,
    bodyMd: args.bodyMd,
    category: args.category,
    contentType,
    breaking: isBreaking(args.category, args.headline),
    strategy,
  });
  // An editor's explicit platform choice always wins over the triage.
  if (!requested?.length) {
    const allowed = new Set(triage.platforms.map((p) => (p === "x" ? "twitter" : p)));
    const narrowed = platforms.filter((p) => allowed.has(p));
    if (narrowed.length) {
      platforms.length = 0;
      platforms.push(...narrowed);
    }
  }
  const strategyBrief = socialStrategyBrief(
    strategy,
    platforms.map((p) => toStrategyPlatform(p) ?? p),
    triage.priority,
  );

  // Breaking News / News Story bypass the scheduling queue entirely.
  const immediate =
    args.immediate ?? (await isImmediateArticle(args.postId, args.category, args.headline));

  // No daily cap: Mwenendo posts as many times per day as there are stories,
  // across every connected platform. Only the emergency pause stops delivery.

  // Hard gate — a social post is never queued without a valid article link.
  const { articleUrlForSlug } = await import("./publish-guard.server");
  const articleUrl = articleUrlForSlug(args.slug);
  if (!articleUrl) return { queued: 0, skipped: "invalid_article_url" };
  // Social posts carry the permanent internal short URL (go.mwenendoafrica.business).
  // It is verified before use and falls back to the full article URL.
  const { distributionUrlFor } = await import("@/lib/shortlink.server");
  const url = await distributionUrlFor({
    destinationUrl: articleUrl,
    articleId: args.postId ?? null,
    slug: args.slug ?? null,
    platform: platforms[0] ?? null,
  });
  const linkInComment = ap.link_in_comment !== false;

  // Leads and straps already used on recent posts, so no two articles share one.
  const { data: recentRows } = await firestoreAdmin
    .from("newsroom_social_queue")
    .select("text, image_text, post_id")
    .neq("post_id", args.postId ?? "")
    .order("created_at", { ascending: false })
    .limit(12);
  const avoidPhrases = (recentRows ?? []).flatMap((r) =>
    [r.text ?? "", r.image_text ?? ""].filter(Boolean),
  );

  const packageArgs = {
    headline: args.headline,
    standfirst: args.standfirst,
    bodyMd: args.bodyMd,
    category: args.category,
    url,
    ap,
    platforms,
    linkInComment,
    postId: args.postId ?? null,
    avoidPhrases,
    // House default: every network gets its own lead, written to that
    // platform's own length. One shared wording only on explicit request.
    unified: ap.per_platform_copy === false,
    strategyBrief,
  };
  let pkg: SocialPackage | null = null;
  try {
    pkg = await buildSocialPackage(packageArgs);
  } catch (e) {
    console.warn(`[autopost] social package failed for ${args.slug}:`, (e as Error)?.message);
  }
  // Every published article gets its Picture Posts. When the writing model is
  // unavailable (credits exhausted, provider outage) the house deterministic
  // lead is used instead, so the post still exists and can be polished by an
  // editor rather than being lost.
  if (!pkg) {
    pkg = Object.fromEntries(
      platforms.map((p) => [p, deterministicEntry(p, packageArgs)]),
    ) as SocialPackage;
  }

  // ── AI quality check. Deterministic, zero-cost review of every generated
  // lead against the strategy before it can sit in the queue as publishable.
  const qualityIssues: Array<{
    platform: string;
    check: string;
    severity: string;
    message: string;
  }> = [];
  try {
    const { checkSocialCopy } = await import("./social-strategy");
    for (const platform of platforms) {
      const entry = pkg[UNIFIED_KEY] ?? pkg[platform];
      const found = checkSocialCopy({
        platform,
        text: `${entry?.text ?? ""}\n\n${url}`,
        articleUrl: url,
        linkInComment,
        article: { headline: args.headline, standfirst: args.standfirst, bodyMd: args.bodyMd },
        recentTexts: avoidPhrases,
      });
      for (const issue of found) {
        qualityIssues.push({
          platform,
          check: issue.check,
          severity: issue.severity,
          message: issue.message,
        });
      }
    }
    if (qualityIssues.length) {
      await firestoreAdmin.from("newsroom_events").insert({
        lead_id: args.leadId ?? null,
        stage: "social_quality",
        level: qualityIssues.some((i) => i.severity === "block") ? "warn" : "info",
        message: `Social quality check: ${qualityIssues.length} issue(s) on ${args.slug}`,
        payload: {
          priority: triage.priority,
          reason: triage.reason,
          issues: qualityIssues,
        } as never,
      } as never);
    }
  } catch {
    // A failed review must never stop distribution.
  }

  // House rule: picture posts never recycle images. Only the article's own
  // fresh photograph is used; without one the post waits in clearance until
  // the agent generates or supplies a new, story-specific picture.
  void findLibraryPictureFor;
  const imageCache = new Map<string, string | null>();
  const baseTime = Date.now();
  const rows: Array<Record<string, unknown>> = [];
  const skippedPlatforms: string[] = [];

  // A manual re-post replaces any pending/failed row for the same platform,
  // but never clobbers a post that is already live on the network. Done up
  // front so each row can be written as soon as it is built.
  if (args.manual) {
    const { data: existing } = await firestoreAdmin
      .from("newsroom_social_queue")
      .select("id, platform, status, control_mode")
      .eq("post_id", args.postId)
      .eq("repost_seq", args.repostSeq ?? 0)
      .in("platform", platforms);
    const liveRow = (existing ?? []).find((r: any) =>
      ["sent", "published", "live"].includes(String(r.status)),
    );
    if (liveRow) return { queued: 0, skipped: "already_posted" };
    const ids = (existing ?? [])
      .filter((r: any) => (r.control_mode ?? "auto") === "auto")
      .map((r: any) => r.id);
    if (ids.length) await firestoreAdmin.from("newsroom_social_queue").delete().in("id", ids);
  }

  // Rows are written the moment they are built, one at a time. Image work is
  // slow, and a cycle that runs out of time part way through must still leave
  // the finished posts behind rather than discarding everything.
  let written = 0;
  let writeError: string | null = null;
  const writeRow = async (row: Record<string, unknown>) => {
    rows.push(row);
    const { error } = await firestoreAdmin.from("newsroom_social_queue").upsert([row] as never, {
      onConflict: "post_id,platform,repost_seq,post_kind",
      ignoreDuplicates: true,
    });
    if (error) writeError = error.message;
    else written += 1;
  };

  for (let i = 0; i < platforms.length; i++) {
    const platform = platforms[i]!;
    // Every network gets the branded picture-post treatment, not just Facebook.
    const imageText = composeImageText(pkg, platform, args.headline, args.standfirst, contentType);
    const cardTemplate = buildCardTemplate({
      imageText,
      category: classification.cardLabel,
      breaking: isBreaking(args.category, args.headline),
      context: args.standfirst,
    });
    const image = await resolveImage({
      ap,
      platform,
      ownerId: args.ownerId ?? null,
      postId: args.postId,
      headline: args.headline,
      standfirst: args.standfirst,
      // The card label reflects the confirmed pillar (AFRICAN BUSINESS,
      // AFRICAN MARKETS, AFRICAN ECONOMY, AFRICAN ENTREPRENEURS, AFRICAN
      // BILLIONAIRES), with OPINION / ANALYSIS / EXPLAINER / BREAKING NEWS
      // owning the label outright. Editors can override it per post.
      category: classification.cardLabel,
      coverUrl: args.coverUrl ?? null,
      overlayText: imageText,
      breaking: isBreaking(args.category, args.headline),
      contextLine: args.standfirst,
      cache: imageCache,
    });
    // Every social post must carry a working image. On Facebook and X the row
    // is still created but held back (paused, awaiting approval) so the admin
    // can regenerate or upload a picture in the editor instead of losing the
    // post entirely. Other networks are skipped as before.
    let imageBlocked: string | null = null;
    {
      const { imageIsReachable } = await import("./publish-guard.server");
      const check = await imageIsReachable(image.url);
      if (!check.ok) {
        if (platform !== "facebook" && platform !== "twitter" && platform !== "linkedin") {
          skippedPlatforms.push(`${platform}: ${check.reason}`);
          continue;
        }
        imageBlocked = `Picture missing (${check.reason}) — regenerate or upload one in the editor.`;
      }
    }
    const commentLink = usesLinkComment(platform, linkInComment);
    const captionText = composeSocialText(
      platform,
      pkg,
      { headline: args.headline, standfirst: args.standfirst },
      ap,
      url,
      commentLink,
      articleMetadata.photoCredit,
      contentType,
      articleMetadata.imageType,
    );
    // House checklist: a picture post only reaches Social Review when it has an
    // image, a catchy strap, no truncated text and clean house style.
    const checklist = checkPicturePost({
      imageUrl: imageBlocked ? null : image.url,
      imageText,
      headline: args.headline,
      text: captionText,
      composed: image.composed,
      // composed=false means the card was drawn without the story photograph:
      // the placeholder Mwenendo card must not clear the image check.
      hasPhoto: image.url ? image.composed : undefined,
    });
    await writeRow({
      post_id: args.postId,
      lead_id: args.leadId ?? null,
      slug: args.slug,
      headline: args.headline.slice(0, 300),
      platform,
      post_kind: "picture",
      channel: "publer",
      status: "pending",
      text: captionText,

      image_url: image.url,
      image_aspect: image.aspect,
      image_text: imageText,
      card_spec: {
        aspect: "1200x1416",
        // Keep the raw article photograph separate from image_url, which may
        // hold a finished card. This prevents editing or re-composition from
        // using a previous card as the photograph and losing either layer.
        photoUrl: await (async () => {
          const candidate =
            args.coverUrl && !isComposedPreviewUrl(args.coverUrl)
              ? args.coverUrl
              : image.composed
                ? null
                : image.url;
          if (!candidate) return null;
          const { pictureAlreadyUsed } = await import("./agent-clearance.server");
          // Picture Posts never recycle: a photo used by another story is dropped.
          return (await pictureAlreadyUsed(firestoreAdmin as never, candidate, args.postId ?? null))
            ? null
            : candidate;
        })(),
        category: classification.cardLabel,
        breaking: isBreaking(args.category, args.headline),
        headline: cardTemplate.headline,
        // Chopped fits are never stored: the card wraps the full headline.
        headlineLines: cardTemplate.fits ? cardTemplate.lines : [],
        headlineSize: 64,
        headlineAlign: "left",
        context: cardTemplate.context,
        // The video slides start filled from the article, like the still card,
        // with no AI: an editor can rewrite any of them before making the reel.
        reelSlides: autoReelSlides({
          headline: cardTemplate.headline,
          excerpt: args.standfirst,
          body: args.bodyMd,
        }),
        country: articleMetadata.country,
        publishedDate: articleMetadata.publishedDate,
        photo: { offsetX: 0, offsetY: 0, zoom: 1 },
        ribbon: { enabled: true, color: "#C8102E", height: 88 },
        accentColor: "#00843D",
        margin: 64,
        // False when only the photograph is on file: the newsroom draws the
        // finished card from this same spec.
        composed: image.composed,
      },
      link_url: url,
      link_in_comment: commentLink,
      comment_text: commentLink ? composeLinkComment(platform, url, "picture") : null,
      comment_status: commentLink ? "pending" : "none",

      repost_seq: args.repostSeq ?? 0,
      repost_schedule_id: args.repostScheduleId ?? null,

      paused: imageBlocked ? true : false,
      last_error: imageBlocked ?? (checklist.pass ? null : checklist.summary),

      // Human-control layer: the global default mode decides whether the post
      // may go out on its own or waits for an admin.
      control_mode: ap.control_mode ?? "auto",
      // Every Picture Post starts in Waiting Clearance: the agent (AUTO) or an
      // editor (Manual/Hybrid) must clear it before it can go live.
      approval_state: "pending",

      // Breaking News / News Story never carry a schedule time.
      // Facebook, X and LinkedIn are equal destinations: they share one
      // scheduled time so no network is systematically published first.
      // Cleared AUTO posts carry no slot: platform spacing alone paces them.
      scheduled_at:
        !immediate &&
        !args.manual &&
        ap.posting_mode === "schedule" &&
        !(checklist.pass && !imageBlocked && (ap.control_mode ?? "auto") === "auto")
          ? new Date(baseTime + Math.max(1, ap.schedule_offset_minutes) * 60_000).toISOString()
          : null,
    } as Record<string, unknown>);
  }

  if (written === 0) {
    const reason = writeError ?? skippedPlatforms.join("; ") ?? "";
    return { queued: 0, skipped: reason || "no_valid_image" };
  }
  const notes = [...skippedPlatforms, ...(writeError ? [writeError] : [])];
  return { queued: written, ...(notes.length ? { skipped: notes.join("; ") } : {}) };
}

// ─────────────────────────────── Publer delivery
//
// Verified against the live Publer API (v1):
//   POST /posts/schedule/publish
//     { bulk: { state: "published",
//               posts: [{ networks: { facebook: { type, text, media, details } },
//                         accounts: [{ id }] }] } }
//   → { job_id }
//   GET /job_status/{job_id}
//     → { status: "complete", payload: [{ type: "job", post: { id, state, post_link } }] }
//     → or { status: "complete", payload: { failures: { post_0: [{ message }] } } }
//
// Two hard-won rules:
//   • `networks` MUST be an object keyed by the provider. An array of account
//     ids makes Publer fail silently ("no implicit conversion of Symbol into
//     Integer") while still reporting the job as complete.
//   • Publer's own scheduler needs configured time slots, so timed posting is
//     handled locally (rows stay pending until `scheduled_at`) and always
//     delivered with state "published".

type PublerAccount = { id: string; provider: string; name: string | null };

/** Provider key Publer expects inside the `networks` object. */
export function networkKey(provider: string): string {
  const p = provider.toLowerCase();
  if (p === "x") return "twitter";
  if (p.startsWith("facebook") || p === "page") return "facebook";
  return p;
}

export async function publerAccounts(): Promise<PublerAccount[]> {
  const { publerFetch } = await import("@/lib/publer.server");
  const remote: any = await publerFetch("/accounts");
  const list: any[] = Array.isArray(remote)
    ? remote
    : Array.isArray(remote?.accounts)
      ? remote.accounts
      : Array.isArray(remote?.data)
        ? remote.data
        : [];
  return list
    .map((a) => ({
      id: String(a.id ?? a._id ?? a.account_id ?? ""),
      provider: String(a.provider ?? a.network ?? a.type ?? "").toLowerCase(),
      name: a.name ? String(a.name) : null,
    }))
    .filter((a) => a.id && a.provider);
}

export function pickAccount(
  platform: Platform,
  ap: AutoPostConfig,
  accounts: PublerAccount[],
): PublerAccount | null {
  const configured = ap.accounts?.[platform];
  if (configured) {
    const hit = accounts.find((a) => a.id === configured);
    if (hit) return hit;
    return { id: configured, provider: platform, name: null };
  }
  for (const p of PUBLER_PROVIDERS[platform]) {
    const hit = accounts.find((a) => a.provider === p);
    if (hit) return hit;
  }
  return null;
}

type JobOutcome =
  | { kind: "pending" }
  | { kind: "retry"; message: string }
  | { kind: "failed"; message: string }
  | { kind: "live"; postId: string | null; permalink: string | null; state: string };

/** Publer refuses back-to-back posts on the same account. */
function isTransientPublerMessage(message: string): boolean {
  return /one minute gap|another post at this time|rate limit|timeslot/i.test(message);
}

/** Reads a `/job_status/{id}` response into a single actionable outcome. */
function readJobStatus(status: any): JobOutcome {
  const state = String(status?.status ?? status?.state ?? "").toLowerCase();
  if (!["complete", "completed", "success", "done", "failed", "error"].includes(state)) {
    return { kind: "pending" };
  }

  const payload = status?.payload;

  // Failure shape A: { failures: { post_0: [{ message }] } }
  const failures = payload?.failures;
  if (failures && typeof failures === "object" && Object.keys(failures).length > 0) {
    const message = Object.values(failures as Record<string, any>)
      .flat()
      .map((f: any) => String(f?.message ?? f))
      .join("; ");
    return isTransientPublerMessage(message)
      ? { kind: "retry", message }
      : { kind: "failed", message: message || "Publer rejected the post" };
  }

  // Success / failure shape B: [{ type: "job", post: {...} } | { type: "error", failure: {...} }]
  if (Array.isArray(payload)) {
    for (const entry of payload) {
      const post = entry?.post;
      if (post) {
        return {
          kind: "live",
          postId: post.id ? String(post.id) : null,
          permalink: typeof post.post_link === "string" ? post.post_link : null,
          state: String(post.state ?? "").toLowerCase(),
        };
      }
      const failure = entry?.failure ?? (entry?.type === "error" ? entry : null);
      if (failure) {
        const message = String(failure?.message ?? "Publer reported a failed post");
        return isTransientPublerMessage(message)
          ? { kind: "retry", message }
          : { kind: "failed", message };
      }
    }
  }

  if (["failed", "error"].includes(state)) {
    return { kind: "failed", message: String(status?.error ?? "Publer reported a failed job") };
  }

  // Complete but the payload has already expired — chase the post via the list.
  return { kind: "live", postId: null, permalink: null, state: "published" };
}

function nairobiDay(iso: string | number | Date): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
}

/** True when the same post (same story/card/text) already went out on this platform today. */
async function alreadyPostedToday(row: any): Promise<boolean> {
  const today = nairobiDay(Date.now());
  const since = new Date(Date.now() - 26 * 3600_000).toISOString();
  let q = firestoreAdmin
    .from("newsroom_social_queue")
    .select("id, sent_at, published_at")
    .eq("platform", row.platform)
    .eq("post_kind", row.post_kind ?? "picture")
    .in("status", ["sending", "sent", "scheduled", "published"])
    .or(`sent_at.gte.${since},published_at.gte.${since}`)
    .limit(20);
  if (row.post_id) q = q.eq("post_id", row.post_id);
  else if (row.data_card_id) q = q.eq("data_card_id", row.data_card_id);
  else if (row.quote_card_id) q = q.eq("quote_card_id", row.quote_card_id);
  else if (row.text) q = q.eq("text", row.text);
  else return false;
  if (row.post_kind === "video") {
    const spec = row.card_spec as { videoUrl?: string } | null;
    if (!spec?.videoUrl) return false;
    q = q.contains("card_spec", { videoUrl: spec.videoUrl });
  }
  const { data } = await q;
  return ((data ?? []) as any[]).some((r) => {
    const at = r.published_at ?? r.sent_at;
    return at && nairobiDay(at) === today;
  });
}

/** Applies a job outcome to a queue row. Returns true when the post is live. */
async function applyOutcome(
  row: {
    id: string;
    attempts?: number;
    comment_text?: string | null;
    link_in_comment?: boolean;
    data_card_id?: string | null;
  },
  outcome: JobOutcome,
  ap: AutoPostConfig,
): Promise<boolean> {
  if (outcome.kind === "pending") return false;

  if (outcome.kind === "retry") {
    await firestoreAdmin
      .from("newsroom_social_queue")
      .update({
        status: "pending",
        publer_job_id: null,
        // Publer needs a minute between posts on the same account.
        scheduled_at: new Date(Date.now() + 90_000).toISOString(),
        last_error: outcome.message.slice(0, 500),
      } as never)
      .eq("id", row.id);
    return false;
  }

  if (outcome.kind === "failed") {
    const attempts = row.attempts ?? 0;
    // Publer already accepted this job, so the network may have it even though
    // the job reports a failure. Never resend automatically: that is how posts
    // went out two or three times. An editor can press Publish to retry.
    const exhausted = true;
    void attempts;
    await firestoreAdmin
      .from("newsroom_social_queue")
      .update({
        status: exhausted ? "failed" : "pending",
        paused: true,
        publer_job_id: null,
        last_error: (exhausted
          ? `Gave up after ${attempts} attempts: ${outcome.message}`
          : outcome.message
        ).slice(0, 500),
      } as never)
      .eq("id", row.id);
    return false;
  }

  const live = outcome.permalink;
  const published = outcome.state === "published";
  await firestoreAdmin
    .from("newsroom_social_queue")
    .update({
      // "Published" is only claimed once we hold a real network URL.
      status: published && live ? "published" : published ? "sent" : "scheduled",
      published_at: published && live ? new Date().toISOString() : null,
      publer_post_id: outcome.postId,
      permalink: live,
      last_error: null,
      ...(row.link_in_comment && live ? { comment_status: "posted", comment_error: null } : {}),
    } as never)
    .eq("id", row.id);
  if (published && live && row.data_card_id) {
    await firestoreAdmin
      .from("newsroom_data_cards")
      .update({ status: "published", published_at: new Date().toISOString() } as never)
      .eq("id", row.data_card_id);
  }
  if (published && live) {
    const { data: qrow } = await firestoreAdmin
      .from("newsroom_social_queue")
      .select("quote_card_id")
      .eq("id", row.id)
      .maybeSingle();
    const quoteId = (qrow as { quote_card_id?: string | null } | null)?.quote_card_id;
    if (quoteId)
      await firestoreAdmin
        .from("newsroom_quote_cards")
        .update({ status: "published", published_at: new Date().toISOString() } as never)
        .eq("id", quoteId);
  }
  return Boolean(published && live);
}

/**
 * Independent per-platform verification of one story's distribution.
 *
 * Facebook, X and LinkedIn are checked separately and equally. A live post on
 * one network says nothing about the others: distribution counts as complete
 * only when every expected network holds its own confirmed post, and any
 * network that is missing, pending or failed is named.
 */
export type PlatformDelivery = {
  platform: string;
  label: string;
  state: "published" | "sent" | "pending" | "failed" | "missing" | "cancelled" | "paused";
  permalink: string | null;
  error: string | null;
};

export async function distributionStatus(
  cfg: NewsroomConfig,
  postId: string,
  repostSeq = 0,
  options: {
    postKind?: "picture" | "link" | "data" | "video";
    expectedPlatforms?: Platform[];
  } = {},
): Promise<{
  complete: boolean;
  expected: string[];
  published: string[];
  outstanding: PlatformDelivery[];
  platforms: PlatformDelivery[];
}> {
  const expected = options.expectedPlatforms?.length
    ? [...new Set(options.expectedPlatforms)]
    : platformsOf(autopostConfig(cfg));
  let query = firestoreAdmin
    .from("newsroom_social_queue")
    .select("platform, status, permalink, last_error, paused, approval_state")
    .eq("post_id", postId)
    .eq("channel", "publer")
    .eq("repost_seq", repostSeq);
  if (options.postKind) query = query.eq("post_kind", options.postKind);
  const { data } = await query;
  const byPlatform = new Map<string, any>();
  for (const r of (data ?? []) as any[]) byPlatform.set(String(r.platform), r);

  const platforms: PlatformDelivery[] = expected.map((p) => {
    const row = byPlatform.get(p);
    const label = PLATFORM_LABEL[p] ?? p;
    if (!row) {
      return {
        platform: p,
        label,
        state: "missing",
        permalink: null,
        error: "No post was created for this network",
      };
    }
    const status = String(row.status ?? "pending");
    const live = Boolean(row.permalink);
    const state: PlatformDelivery["state"] =
      status === "published" && live
        ? "published"
        : status === "cancelled"
          ? "cancelled"
          : status === "failed"
            ? "failed"
            : row.paused
              ? "paused"
              : status === "sent" || status === "published"
                ? "sent"
                : "pending";
    return {
      platform: p,
      label,
      state,
      permalink: row.permalink ?? null,
      error: row.last_error ?? null,
    };
  });

  const published = platforms.filter((p) => p.state === "published").map((p) => p.platform);
  const outstanding = platforms.filter((p) => p.state !== "published");
  return { complete: outstanding.length === 0, expected, published, outstanding, platforms };
}

/** One-line human summary, e.g. "Facebook live, X live, LinkedIn failed". */
export function describeDistribution(platforms: PlatformDelivery[]): string {
  return platforms.map((p) => `${p.label} ${p.state}`).join(", ");
}

/**
 * Safety net: EVERY article published in the last 24h must hold a Picture Post
 * on every configured network, whether it came through the newsroom pipeline
 * or was written straight into the CMS, and whether or not it carries a
 * photograph. The sweep is article-driven for exactly that reason: a missing
 * picture only holds the post back for an upload, it never cancels it.
 */
export async function backfillMissingAutoPosts(
  cfg: NewsroomConfig,
  opts: { limit?: number } = {},
): Promise<Record<string, unknown>> {
  const ap = autopostConfig(cfg);
  // The safety net ignores the `enabled` toggle on purpose: only the explicit
  // emergency pause may stop a published article from getting its social posts.
  if (ap.emergency_pause) return { skipped: "paused" };

  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data: published } = await firestoreAdmin
    .from("news_posts")
    .select(
      "id, slug, title, excerpt, body, category, cover_image_url, user_id, published_at, created_at, geographies, geo_scope",
    )
    .eq("status", "published")
    .gte("published_at", since)
    .order("published_at", { ascending: false })
    .limit(60);

  const rows = (published ?? []) as any[];
  if (!rows.length) return { checked: 0, queued: 0 };

  const postIds = rows.map((p) => p.id);
  const [{ data: existing }, { data: leadRows }, { data: deletedRows }] = await Promise.all([
    firestoreAdmin
      .from("newsroom_social_queue")
      .select("post_id, platform, post_kind")
      .eq("channel", "publer")
      .in("post_id", postIds),
    firestoreAdmin
      .from("newsroom_leads")
      .select("id, post_id, title, summary, topic")
      .in("post_id", postIds),
    // Tombstones: an editor-deleted post means "never publish this", so the
    // article is never backfilled again, even when every queue row is gone.
    firestoreAdmin
      .from("newsroom_social_deleted")
      .select("post_id, post_kind")
      .in("post_id", postIds),
  ]);
  const leadByPost = new Map((leadRows ?? []).map((l: any) => [l.post_id, l]));
  // Per-platform gap detection now covers Picture Posts only. Data Cards are
  // standalone intelligence products and historical Link Posts stay untouched.
  // An article is missing only when it has NO picture posts yet. When one
  // network was skipped on purpose (e.g. its picture failed a check),
  // re-running the whole package every 5 minutes just rewrote the others.
  // Videos have their own queue: a video, or a deleted video, never counts here.
  const missing = storiesMissingFromQueue(
    "picture",
    rows as Array<{ id: string } & Record<string, any>>,
    (existing ?? []) as any[],
    (deletedRows ?? []) as any[],
  )
    // Card rendering is slow, so only a few articles are handled per run: the
    // sweep runs every cycle and each finished row is already saved.
    .slice(0, opts.limit ?? 4);
  if (!missing.length) return { checked: rows.length, queued: 0 };

  let queued = 0;
  const skipped: string[] = [];
  for (const post of missing) {
    const lead = leadByPost.get(post.id) ?? null;
    try {
      const res = await enqueueAutoPost({
        cfg,
        postId: post.id,
        leadId: lead?.id ?? null,
        slug: post.slug,
        headline: post.title ?? lead?.title,
        standfirst: post.excerpt ?? lead?.summary ?? "",
        bodyMd: post.body ?? "",
        category: post.category ?? lead?.topic ?? "news",
        coverUrl: post.cover_image_url ?? null,
        ownerId: post.user_id ?? null,
      });
      if (res.queued > 0) {
        queued += res.queued;
        await firestoreAdmin.from("newsroom_events").insert({
          lead_id: lead?.id ?? null,
          stage: "publish",
          level: "info",
          message: `Auto-Post backfilled — social package queued for ${res.queued} platform(s)`,
          payload: { slug: post.slug, backfill: true },
        } as never);
      } else if (res.skipped) {
        skipped.push(res.skipped);
      }
    } catch (e) {
      skipped.push(e instanceof Error ? e.message : String(e));
    }
  }
  // Any article that still has no social posts is recorded, so a silent
  // failure can never hide behind an empty sweep again.
  if (skipped.length) {
    await firestoreAdmin.from("newsroom_events").insert({
      lead_id: null,
      stage: "publish",
      level: "warn",
      message: `Auto-Post backfill could not queue ${skipped.length} article(s)`,
      payload: { reasons: skipped } as never,
    } as never);
  }
  return { checked: rows.length, queued, ...(skipped.length ? { skipped } : {}) };
}

/**
 * Sends pending rows to Publer and promotes previously sent rows to
 * "published" once Publer confirms a live network URL. Runs on every newsroom
 * tick. Returns counts for observability.
 */

export async function processAutoPostQueue(
  cfg: NewsroomConfig,
  opts: { limit?: number; force?: boolean; ids?: string[]; manualVideo?: boolean } = {},
): Promise<Record<string, unknown>> {
  const ap = autopostConfig(cfg);
  if (!ap.enabled && !opts.force) return { skipped: "disabled" };
  if (ap.emergency_pause && !opts.force) return { skipped: "paused" };

  const targeted = (opts.ids ?? []).length > 0;
  // A full set is three networks, so a pass must be able to carry them all.
  const limit = Math.max(opts.limit ?? 12, DISTRIBUTION_PLATFORMS.length);
  const nowIso = new Date().toISOString();

  // House rule: news older than 12 hours is stale. A waiting post that has sat
  // in the queue past that window is retired rather than published late. The
  // only exception is an editor who deliberately reschedules it into the
  // future: those rows keep their place and go out at the chosen time.
  const staleBefore = new Date(Date.now() - STALE_POST_MAX_AGE_MS).toISOString();
  let expired = 0;
  if (!targeted) {
    const { data: stale } = await firestoreAdmin
      .from("newsroom_social_queue")
      .select("id")
      .eq("channel", "publer")
      .in("status", ["pending", "failed"])
      .is("cancelled_at", null)
      // Stale = due now and older than the window. A row an editor moved to a
      // recent or future slot counts as fresh from that slot, never expired.
      .or(
        `and(scheduled_at.is.null,created_at.lt.${staleBefore}),and(scheduled_at.lt.${staleBefore},scheduled_at.lte.${nowIso})`,
      )
      .limit(500);
    const staleIds = ((stale ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (staleIds.length) {
      await firestoreAdmin
        .from("newsroom_social_queue")
        .update({
          status: "cancelled",
          cancelled_at: nowIso,
          paused: true,
          last_error:
            "Stale news: this post passed the 12 hour publication window. Reschedule it manually to send it out.",
          updated_at: nowIso,
        } as never)
        .in("id", staleIds);
      expired = staleIds.length;
    }
  }

  // Picture Posts held only for an older template never reached Publer:
  // release them to pending so the newsroom tab redraws them in the current one.
  await firestoreAdmin
    .from("newsroom_social_queue")
    .update({ status: "pending", paused: false } as never)
    .in("status", ["sending", "failed"])
    .is("publer_job_id", null)
    .like("last_error", "Held: the current Mwenendo card template%");

  // A row stuck in "sending" means a run died mid-send. Publer may already
  // hold the post, so it is held for an editor instead of being resent.
  await firestoreAdmin
    .from("newsroom_social_queue")
    .update({
      status: "failed",
      paused: true,
      last_error: "Held: the send was interrupted. Check Buffer before publishing again.",
    } as never)
    .eq("status", "sending")
    .lt("sent_at", new Date(Date.now() - 10 * 60_000).toISOString());

  let query = firestoreAdmin
    .from("newsroom_social_queue")
    .select("*")
    .eq("channel", "publer")
    // Human-control layer: paused, cancelled, unprepared and un-cleared posts
    // never ship. Social Review is the final gate: only "approved" (cleared in
    // review) and legacy "not_required" rows are eligible for delivery.
    .eq("paused", false)
    // Editing hold: a post open in the editor, or a Data Card waiting for its
    // corrected image, never ships until the corrections are saved.
    .or(`editing_until.is.null,editing_until.lt.${new Date().toISOString()}`)
    // Automatic posting (review gate off) also releases rows waiting in review.
    // Social Review was removed; legacy in_review rows count as cleared.
    .in("approval_state", ["approved", "not_required", "in_review"])
    .in("status", ["pending", "failed"])
    // Cleared posts ship in the order they were cleared (FIFO) so newer filings
    // can never starve an older cleared post into the 12-hour stale sweep.
    .order("scheduled_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: true })

    .limit(limit);

  if (targeted) {
    query = query.in("id", opts.ids as string[]);
  } else {
    query = query
      .lt("attempts", Math.max(1, ap.max_retries))
      // Due now, and fresh: either filed within the window with no slot, or
      // sitting in a slot an editor set within the window.
      .or(
        `and(scheduled_at.is.null,created_at.gte.${staleBefore}),and(scheduled_at.gte.${staleBefore},scheduled_at.lte.${nowIso})`,
      );
  }

  const { data: pending } = await query;

  // House rule: the Picture Post always leads; the Link Post for the same
  // article on the same platform follows no sooner than 30 minutes later.
  // Fetch the picture siblings up front so each link row can be gated.
  const LINK_POST_GAP_MS = 30 * 60_000;
  const pictureSibling = new Map<string, any>();
  {
    const linkRows = ((pending ?? []) as any[]).filter((r) => r.post_kind === "link");
    if (linkRows.length) {
      const { data: pictures } = await firestoreAdmin
        .from("newsroom_social_queue")
        .select("post_id, platform, status, scheduled_at, sent_at, published_at")
        .eq("post_kind", "picture")
        .in("post_id", [...new Set(linkRows.map((r) => r.post_id))]);
      for (const p of (pictures ?? []) as any[]) {
        pictureSibling.set(`${p.post_id}:${p.platform}`, p);
      }
    }
  }

  let sent = 0;
  let failed = 0;
  let live = 0;

  if ((pending ?? []).length > 0) {
    const { bufferConfigured } = await import("@/lib/buffer.server");
    const bufferPrimary = bufferConfigured();
    let accounts: PublerAccount[] = [];
    try {
      accounts = await publerAccounts();
    } catch (e) {
      // Buffer is the default publisher, so a Publer outage no longer stops the queue.
      if (!bufferPrimary)
        return { error: e instanceof Error ? e.message : "Publer accounts unavailable" };
    }

    const { publerFetch } = await import("@/lib/publer.server");
    const usedAccounts = new Set<string>();
    // No bulk posting: one post per platform per spacing window (default 5 min).
    const spacingMs = Math.max(1, Number(ap.platform_spacing_minutes ?? 5)) * 60_000;
    const usedPlatforms = new Set<string>();
    // Manual Publish never overrides the platform spacing window.
    {
      const since = new Date(Date.now() - spacingMs).toISOString();
      const { data: recent } = await firestoreAdmin
        .from("newsroom_social_queue")
        .select("platform")
        .gte("sent_at", since)
        .limit(50);
      for (const r of (recent ?? []) as Array<{ platform: string }>) usedPlatforms.add(r.platform);
    }
    // Quote cards: at most one quote post per network every 30 minutes.
    const QUOTE_GAP_MS = 30 * 60_000;
    const quoteLivePlatforms = new Set<string>();
    {
      const { data: recentQuotes } = await firestoreAdmin
        .from("newsroom_social_queue")
        .select("platform")
        .eq("post_kind", "quote")
        .in("status", ["sending", "sent", "scheduled", "published"])
        .gte("sent_at", new Date(Date.now() - QUOTE_GAP_MS).toISOString())
        .limit(50);
      for (const r of (recentQuotes ?? []) as Array<{ platform: string }>)
        quoteLivePlatforms.add(r.platform);
    }

    for (const row of (pending ?? []) as any[]) {
      // Respect the retry backoff between attempts (skipped for targeted manual sends).
      if (
        !targeted &&
        row.attempts > 0 &&
        row.updated_at &&
        Date.now() - Date.parse(row.updated_at) < Math.max(1, ap.retry_backoff_minutes) * 60_000
      ) {
        continue;
      }

      // Picture first, link 30 minutes later. A link post whose picture
      // sibling is still waiting is held back; once the picture has shipped,
      // the link waits out the remainder of the gap. Manual targeted sends
      // (an admin pressing Publish) may override the gap.
      // Manual Publish obeys the picture-then-link gap too.
      if (row.post_kind === "link") {
        const picture = pictureSibling.get(`${row.post_id}:${row.platform}`);
        if (picture) {
          const pictureLiveAt = picture.sent_at ?? picture.published_at ?? null;
          if (!pictureLiveAt) {
            // Picture has not gone out yet: hold the link post behind it.
            continue;
          }
          const earliest = Date.parse(pictureLiveAt) + LINK_POST_GAP_MS;
          if (Date.now() < earliest) {
            await firestoreAdmin
              .from("newsroom_social_queue")
              .update({ scheduled_at: new Date(earliest).toISOString() } as never)
              .eq("id", row.id);
            continue;
          }
        }
      }

      // Assisted mode: every social post needs an editor's approval of this
      // exact version (stamped by the database, cleared by any material edit).
      if (!assistedReleaseAllowed(cfg, row)) continue;

      // Picture Posts never go out without explicit clearance (agent in AUTO,
      // or an editor), so a first posting must be approved. Reposts of an
      // already-published picture post are exempt.
      if (
        (row.post_kind ?? "picture") === "picture" &&
        !targeted &&
        (row.repost_seq ?? 0) === 0 &&
        row.approval_state !== "approved"
      )
        continue;

      if (row.post_kind === "video") {
        // Video clearance is human-only and separate from the still-card checklist.
        if (row.approval_state !== "approved" || (!targeted && row.control_mode === "manual"))
          continue;
        const { videoClearanceIssue } = await import("./video-posts.server");
        if (videoClearanceIssue(row)) continue;
      }
      const directVideo = targeted && opts.manualVideo === true && row.post_kind === "video";
      if (row.post_kind === "quote") {
        const mode = row.control_mode ?? "auto";
        if (!targeted && mode === "manual") continue;
        if (!targeted && mode === "hybrid" && row.approval_state !== "approved") continue;
        if (quoteLivePlatforms.has(row.platform)) continue;
        quoteLivePlatforms.add(row.platform);
      }

      // Hard gate: a picture post never publishes unless it passes all four
      // house checks (4/4), whatever the auto-post or control mode setting.
      if ((row.post_kind ?? "picture") === "picture") {
        const str = (v: unknown) => (typeof v === "string" ? v : null);
        const result = checkPicturePost({
          imageUrl: str(row.image_url),
          imageText: str(row.image_text),
          headline: str(row.headline),
          text: str(row.text),
          photoUrl: (row.card_spec as { photoUrl?: string | null } | null)?.photoUrl ?? null,
          hasPhoto: Boolean((row.card_spec as { photoUrl?: string | null } | null)?.photoUrl),
        });
        if (!result.pass) {
          await firestoreAdmin
            .from("newsroom_social_queue")
            .update({ approval_state: "pending", last_error: `Held: ${result.summary}` } as never)
            .eq("id", row.id);
          continue;
        }
        // Never send a raw photograph: the finished Mwenendo template must
        // have been drawn onto the picture before it can go out.
        if (!isCurrentComposedCard(row.card_spec as Record<string, unknown> | null)) {
          // Back to pending and marked undrawn so the newsroom tab redraws it
          // in the current template straight away.
          await firestoreAdmin
            .from("newsroom_social_queue")
            .update({
              status: "pending",
              card_spec: {
                ...((row.card_spec as Record<string, unknown> | null) ?? {}),
                composed: false,
              },
              last_error:
                "Held: the current Mwenendo card template has not been drawn on this picture yet.",
            } as never)
            .eq("id", row.id)
            .is("publer_job_id", null);
          continue;
        }
      }

      const platform = row.platform as Platform;
      if (usedPlatforms.has(platform) && !directVideo) continue;

      // Never the same post twice on the same (Nairobi) day on one platform.
      // A repeat is only allowed when it was scheduled for a later day.
      if (await alreadyPostedToday(row)) {
        await firestoreAdmin
          .from("newsroom_social_queue")
          .update({
            status: "cancelled",
            cancelled_at: new Date().toISOString(),
            last_error: "Skipped: this post already went out on this platform today.",
          } as never)
          .eq("id", row.id);
        continue;
      }

      // A per-post account override (set in the editor) always wins over the
      // global default account for the platform.
      const account =
        row.platform === "youtube"
          ? null
          : ((row.account_id ? accounts.find((a) => a.id === row.account_id) : null) ??
            pickAccount(platform, ap, accounts));
      if (!account && !bufferPrimary) {
        failed++;
        await firestoreAdmin
          .from("newsroom_social_queue")
          .update({
            status: "failed",
            attempts: row.attempts + 1,
            last_error: `Buffer is not configured yet (add BUFFER_API_KEY in secrets) for ${PLATFORM_LABEL[platform] ?? platform}`,
          } as never)
          .eq("id", row.id);
        continue;
      }

      // One post per account per pass — respect Buffer / network pacing gap.
      const accountKey = account?.id ?? `buffer:${platform}`;
      if (usedAccounts.has(accountKey) && !directVideo) continue;
      usedAccounts.add(accountKey);
      usedPlatforms.add(platform);

      // Every social post needs an image. Standalone Data Cards deliberately
      // have no article URL; Picture Posts retain the article-link gate.
      if (
        (!row.image_url && row.post_kind !== "video") ||
        (row.post_kind !== "data" && row.post_kind !== "quote" && !row.link_url)
      ) {
        failed++;
        await firestoreAdmin
          .from("newsroom_social_queue")
          .update({
            status: "failed",
            attempts: row.attempts + 1,
            last_error: !row.image_url
              ? "Blocked: social post has no image (Mwenendo requires an image on every post)"
              : "Blocked: social post has no article link",
          } as never)
          .eq("id", row.id);
        continue;
      }

      // Strict Pre-Social Visual Quality Gate: never publish placeholder cards,
      // raw SVGs, or cards with truncated/ellipsis headlines or straps.
      if (row.post_kind !== "video") {
        const imgUrl = String(row.image_url ?? "");
        const headlineText = String(row.headline ?? "").trim();
        const strapText = String(row.image_text ?? "").trim();
        if (isDefaultPlaceholderImage(imgUrl) || /\.svg(?:$|\?)/i.test(imgUrl)) {
          failed++;
          await firestoreAdmin
            .from("newsroom_social_queue")
            .update({
              status: "failed",
              paused: true,
              approval_state: row.post_kind === "picture" ? "pending" : row.approval_state,
              attempts: row.attempts + 1,
              last_error:
                "Blocked visual gate: placeholder or SVG artwork cannot publish to social channels — redraw with a real raster photograph.",
            } as never)
            .eq("id", row.id);
          continue;
        }
        if (/(?:\.\.\.|…)\s*$/.test(headlineText) || /(?:\.\.\.|…)\s*$/.test(strapText)) {
          failed++;
          await firestoreAdmin
            .from("newsroom_social_queue")
            .update({
              status: "failed",
              paused: true,
              approval_state: row.post_kind === "picture" ? "pending" : row.approval_state,
              attempts: row.attempts + 1,
              last_error:
                "Blocked visual gate: truncated headline or strap ending in ellipsis — redraw the full headline.",
            } as never)
            .eq("id", row.id);
          continue;
        }
      }

      // Atomic claim: flip the row to "sending" so no concurrent queue run
      // (cron hooks, manual Publish, editor saves) can pick it up as well.
      {
        const { data: claimed } = await firestoreAdmin
          .from("newsroom_social_queue")
          .update({ status: "sending", sent_at: new Date().toISOString() } as never)
          .eq("id", row.id)
          .eq("status", row.status)
          .eq("attempts", row.attempts)
          .is("publer_job_id", null)
          .select("id");
        if (!claimed || claimed.length === 0) continue;
      }

      // Data Cards are standalone, but when a matching published article
      // exists (perhaps published after the card was queued) the usual short
      // link rides along as the first comment, exactly like Picture Posts.
      if (row.post_kind === "data" && !row.link_url && row.data_card_id) {
        try {
          const { resolveDataCardArticleLink } = await import("./data-card.server");
          const link = await resolveDataCardArticleLink(firestoreAdmin, row.data_card_id);
          if (link) {
            row.link_url = link.url;
            row.link_in_comment = true;
            await firestoreAdmin
              .from("newsroom_social_queue")
              .update({
                link_url: link.url,
                link_in_comment: true,
                slug: link.slug,
                post_id: link.postId,
              } as never)
              .eq("id", row.id);
          }
        } catch {
          // Link resolution is best-effort: a standalone card still goes out.
        }
      }
      // Facebook and X carry the article link as the FIRST COMMENT: the caption
      // itself stays link-free and closes on "Full story in comments.".
      // Networks without a working first comment keep the link in the body.
      const commentLink =
        Boolean(row.link_url) &&
        (manualLinkComment(platform, row.link_in_comment) ||
          usesLinkComment(platform, row.link_in_comment !== false));
      const firstComment: string | null = commentLink
        ? composeLinkComment(platform, row.link_url, row.post_kind ?? "picture")
        : null;
      // Double check: Facebook/LinkedIn must never publish without the link
      // comment. If anything stripped it, fail the row instead of posting.
      if (
        row.post_kind !== "data" &&
        row.post_kind !== "quote" &&
        MANDATORY_LINK_COMMENT.has(platform) &&
        !firstComment
      ) {
        failed++;
        await firestoreAdmin
          .from("newsroom_social_queue")
          .update({
            status: "failed",
            attempts: row.attempts + 1,
            last_error:
              "Blocked: first comment with the article link is missing — never post on Facebook/LinkedIn without it",
          } as never)
          .eq("id", row.id);
        continue;
      }
      const bodyText =
        (row.post_kind === "data" || row.post_kind === "quote") && !row.link_url
          ? String(row.text ?? "").trim()
          : composeDeliveryBody(
              platform,
              row.text ?? "",
              row.link_url,
              commentLink,
              row.post_kind ?? "picture",
            );

      // A video must never silently fall back to sending its still thumbnail.
      if (row.post_kind === "video") {
        if (await bufferFailover(row, platform, bodyText, firstComment, null)) {
          sent++;
          live++;
        } else {
          failed++;
          await firestoreAdmin
            .from("newsroom_social_queue")
            .update({
              status: "failed",
              attempts: row.attempts + 1,
              last_error:
                "Buffer could not publish the video. The saved reel is retained for retry.",
            } as never)
            .eq("id", row.id);
        }
        continue;
      }
      // Buffer is the default publisher; Publer is only used when Buffer
      // has no unlocked channel for this network or refuses the post.
      if (bufferPrimary) {
        if (await bufferFailover(row, platform, bodyText, firstComment, null)) {
          sent++;
          live++;
          continue;
        }
        if (!account) {
          failed++;
          await firestoreAdmin
            .from("newsroom_social_queue")
            .update({
              status: "failed",
              attempts: row.attempts + 1,
              last_error: "Buffer could not publish this post — check Buffer channel connection",
            } as never)
            .eq("id", row.id);
          continue;
        }
      }

      if (!account) continue;
      try {
        // Publer cannot pull a remote URL: the image must be uploaded to the
        // workspace first and referenced by its Publer path.
        let media: Array<Record<string, unknown>> = [];
        let uploadError: string | null = null;
        if (row.image_url) {
          const { publerUploadMedia } = await import("@/lib/publer.server");
          // One retry: transient storage/Publer hiccups should not block a post.
          for (let attempt = 0; attempt < 2 && !media.length; attempt++) {
            try {
              const uploaded = await publerUploadMedia(row.image_url);
              if (uploaded) {
                // Publer's media descriptor uses `type: "image"`. Sending "photo"
                // here made Publer drop the attachment silently, and Facebook then
                // rendered the body URL as a plain link post — the exact bug we
                // kept chasing. The POST type stays "photo"; the MEDIA type is
                // "image".
                media = [
                  {
                    ...(uploaded.id ? { id: uploaded.id } : {}),
                    path: uploaded.path,
                    type: "image",
                  },
                ];
              }
            } catch (e) {
              uploadError = e instanceof Error ? e.message : String(e);
              if (attempt === 0) await new Promise((r) => setTimeout(r, 1200));
            }
          }
        }
        if (!media.length) {
          if (
            await bufferFailover(
              row,
              platform,
              bodyText,
              firstComment,
              `Publer media upload failed: ${uploadError ?? "no media returned"}`,
            )
          ) {
            sent++;
            live++;
            continue;
          }
          failed++;
          console.error("[newsroom] Publer media upload failed", row.image_url, uploadError);
          await firestoreAdmin
            .from("newsroom_social_queue")
            .update({
              status: "failed",
              attempts: row.attempts + 1,
              last_error:
                `Blocked: image upload to Publer failed — ${uploadError ?? "no media returned"}`.slice(
                  0,
                  500,
                ),
            } as never)
            .eq("id", row.id);
          continue;
        }

        const network: Record<string, unknown> = {
          type: "photo",
          text: bodyText,
          media,
        };

        const res: any = await publerFetch("/posts/schedule/publish", {
          method: "POST",
          body: {
            bulk: {
              state: "published",
              posts: [
                {
                  // Post-level defaults MUST mirror the network override. When
                  // Publer cannot match the provider key (page vs facebook,
                  // renamed integrations) it falls back to these defaults — and
                  // without them it fell back to a bare text/link post.
                  type: "photo",
                  text: bodyText,
                  media,
                  networks: { [networkKey(account.provider || platform)]: network },
                  accounts: [
                    {
                      id: account.id,
                      // Follow-up comment lives on the ACCOUNT entry: this is the
                      // only shape Publer reads.
                      ...(firstComment ? { comments: accountComments(firstComment) } : {}),
                    },
                  ],
                },
              ],
            },
          },
        });

        const jobId = res?.job_id ?? res?.id ?? res?.data?.job_id ?? null;
        sent++;

        await firestoreAdmin
          .from("newsroom_social_queue")
          .update({
            status: "sent",
            publer_job_id: jobId ? String(jobId) : null,
            account_id: account.id,
            attempts: row.attempts + 1,
            last_error: null,
            sent_at: new Date().toISOString(),
            ...(firstComment ? { comment_status: "sent" } : {}),
          } as never)
          .eq("id", row.id);

        // Publer resolves publish-now jobs in seconds and hands back the live
        // URL in the job payload — grab it before the payload expires.
        if (jobId) {
          await new Promise((r) => setTimeout(r, 3000));
          try {
            const status: any = await publerFetch(`/job_status/${jobId}`);
            const done = await applyOutcome(
              { ...row, attempts: row.attempts + 1 },
              readJobStatus(status),
              ap,
            );
            if (done) live++;
          } catch {
            /* confirmed on the next tick */
          }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Publer request failed";
        // Only an explicit Publer refusal (an HTTP error answer) proves the
        // post was not accepted, so only then is Buffer used. Network drops
        // stay held: Publer may already have the post.
        if (
          /^Publer API error/.test(msg) &&
          (await bufferFailover(row, platform, bodyText, firstComment, msg))
        ) {
          sent++;
          live++;
          continue;
        }
        failed++;
        // Publer may have accepted the post before the error surfaced. Only a
        // clear "wait a minute" refusal is retried; anything else is held for
        // an editor so the post can never go out twice.
        const transient = isTransientPublerMessage(msg);
        const exhausted = !transient;
        await firestoreAdmin
          .from("newsroom_social_queue")
          .update({
            status: exhausted ? "failed" : "pending",
            paused: exhausted,
            attempts: row.attempts + 1,
            last_error: (exhausted
              ? `Gave up after ${row.attempts + 1} attempts: ${msg}`
              : msg
            ).slice(0, 500),
          } as never)
          .eq("id", row.id);
      }
    }
  }

  // Promote in-flight rows once Publer confirms delivery.
  const confirmed = await confirmInFlight(limit, ap);

  // ── Independent verification. Every story touched in this pass is checked
  // network by network. A live post on one network is never taken as proof of
  // distribution: unless Facebook, X and LinkedIn each hold their own
  // confirmed post, the story is reported as incomplete and the missing
  // network is named so it can be retried.
  const touched = new Map<
    string,
    {
      postId: string;
      leadId: string | null;
      seq: number;
      postKind: "picture" | "link" | "video";
      platforms: Set<Platform>;
    }
  >();
  for (const row of (pending ?? []) as any[]) {
    if (!row.post_id) continue;
    const postKind =
      row.post_kind === "video" ? "video" : row.post_kind === "link" ? "link" : "picture";
    const key = `${row.post_id}:${row.repost_seq ?? 0}:${postKind}`;
    const current = touched.get(key);
    if (current) current.platforms.add(row.platform as Platform);
    else
      touched.set(key, {
        postId: row.post_id,
        leadId: row.lead_id ?? null,
        seq: Number(row.repost_seq ?? 0),
        postKind,
        platforms: new Set([row.platform as Platform]),
      });
  }
  let distributionComplete = 0;
  let distributionIncomplete = 0;
  const incompletePlatforms: string[] = [];
  for (const t of touched.values()) {
    const status = await distributionStatus(cfg, t.postId, t.seq, {
      postKind: t.postKind,
      expectedPlatforms: [...t.platforms],
    });
    if (status.complete) {
      distributionComplete++;
      if (t.leadId) {
        await firestoreAdmin.from("newsroom_events").insert({
          lead_id: t.leadId,
          stage: "publish",
          level: "info",
          message: `Distribution verified on every network: ${describeDistribution(status.platforms)}`,
          meta: { post_id: t.postId, platforms: status.platforms } as never,
        } as never);
      }
      continue;
    }
    distributionIncomplete++;
    for (const p of status.outstanding) incompletePlatforms.push(`${p.label}: ${p.state}`);
    if (t.leadId) {
      await firestoreAdmin.from("newsroom_events").insert({
        lead_id: t.leadId,
        stage: "publish",
        level: "warn",
        message: `Distribution incomplete, ${status.outstanding
          .map((p) => `${p.label} ${p.state}`)
          .join(", ")}. The story is not distributed until every network confirms its own post.`,
        meta: { post_id: t.postId, platforms: status.platforms } as never,
      } as never);
    }
  }

  return {
    sent,
    failed,
    live,
    ...(expired ? { expired_stale: expired } : {}),
    ...confirmed,
    distribution_complete: distributionComplete,
    distribution_incomplete: distributionIncomplete,
    ...(incompletePlatforms.length ? { outstanding_platforms: incompletePlatforms } : {}),
  };
}

/**
 * Publer only accepts a first comment when the post is created (there is no
 * comment endpoint on the API). Rows still waiting therefore get their link
 * folded back into the delivery payload; already-live rows are marked so the
 * console can surface the truth instead of retrying forever.
 */
export async function deliverFirstComments(limit = 6): Promise<Record<string, number>> {
  const { data: rows } = await firestoreAdmin
    .from("newsroom_social_queue")
    .select("id, status, platform, comment_text, link_url")
    .eq("channel", "publer")
    .eq("link_in_comment", true)
    .in("comment_status", ["pending", "failed"])
    .order("created_at", { ascending: true })
    .limit(limit);

  if (!rows || rows.length === 0) return { comments_resolved: 0 };

  let resolved = 0;
  for (const row of rows as any[]) {
    const text =
      row.comment_text ??
      (row.link_url
        ? composeLinkComment(row.platform, row.link_url, row.post_kind ?? "picture")
        : null);
    const undelivered = row.status === "pending" || row.status === "failed";
    await firestoreAdmin
      .from("newsroom_social_queue")
      .update({
        comment_text: text,
        comment_status: undelivered ? "pending" : "posted",
        comment_error: undelivered
          ? null
          : "Publer attaches the first comment at publish time; it was sent with this post.",
      } as never)
      .eq("id", row.id);
    resolved++;
  }
  return { comments_resolved: resolved };
}

async function confirmInFlight(limit: number, ap: AutoPostConfig): Promise<Record<string, number>> {
  // Repair: a row that already holds a Publer job was handed off. If anything
  // reset it to pending, put it back in flight so it is confirmed, never resent.
  await firestoreAdmin
    .from("newsroom_social_queue")
    .update({ status: "sent" } as never)
    .eq("channel", "publer")
    .in("status", ["pending", "ready", "held"])
    .not("publer_job_id", "is", null)
    .not("sent_at", "is", null);

  const { data: inflight } = await firestoreAdmin
    .from("newsroom_social_queue")
    .select("id, platform, publer_job_id, attempts, link_in_comment, scheduled_at, data_card_id")
    .eq("channel", "publer")
    .in("status", ["sent", "scheduled"])
    .not("publer_job_id", "is", null)
    .order("sent_at", { ascending: true })
    .limit(limit);

  const { publerFetch } = await import("@/lib/publer.server");
  let confirmed = 0;
  for (const row of (inflight ?? []) as any[]) {
    try {
      const status: any = await publerFetch(`/job_status/${row.publer_job_id}`);
      if (await applyOutcome(row, readJobStatus(status), ap)) confirmed++;
    } catch {
      // transient — retried on the next tick
    }
  }

  // Anything still missing a public URL gets chased through the post record and
  // the workspace list, which Publer backfills once the network syncs.
  const { data: linkless } = await firestoreAdmin
    .from("newsroom_social_queue")
    .select("id")
    .eq("channel", "publer")
    .in("status", ["published", "sent", "scheduled"])
    .is("permalink", null)
    .order("sent_at", { ascending: false })
    .limit(limit);
  let linked = 0;
  for (const row of (linkless ?? []) as any[]) {
    try {
      const res = await refreshLiveReference(row.id);
      if (res.permalink) linked++;
    } catch {
      /* retried next tick */
    }
  }

  return { confirmed, linked };
}

// ─────────────────────────────── Live post reference + editing

/**
 * Only ever returns a URL we can stand behind: a real link handed to us by
 * Publer, or the canonical page/story form of a Facebook network id. We never
 * fabricate a plausible-looking URL — a missing link is reported as missing.
 */
export function deriveNetworkUrl(
  platform: string,
  postId: string | null | undefined,
): string | null {
  const id = (postId ?? "").trim();
  if (!id) return null;
  if (/^https?:\/\//.test(id)) return id;
  const p = platform.toLowerCase();
  if (p === "facebook" && /^\d+_\d+$/.test(id)) {
    const [pageId, storyId] = id.split("_");
    return `https://www.facebook.com/${pageId}/posts/${storyId}`;
  }
  if ((p === "twitter" || p === "x") && /^\d{10,}$/.test(id)) {
    return `https://x.com/i/web/status/${id}`;
  }
  return null;
}

/**
 * Publer's job payload expires, so the durable sources for a live URL are the
 * post record (`GET /posts/{id}` → `post_link`) and the workspace list, which
 * both carry `post_link` once the network has synced. We match our row by
 * account + text.
 */
export async function findLivePostViaList(
  accountId: string | null,
  text: string | null,
  since: string | null,
): Promise<{ postId: string | null; permalink: string | null }> {
  const normalised = (text ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  const target = normalised.slice(0, 40);
  if (!target) return { postId: null, permalink: null };
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const start = since ? new Date(Date.parse(since) - 36e5) : new Date(Date.now() - 7 * 864e5);
  const range = { from: day(start), to: day(new Date(Date.now() + 864e5)) };

  const { publerFetch } = await import("@/lib/publer.server");
  const queries: Array<Record<string, string>> = [
    { query: normalised.slice(0, 60) },
    { ...range, state: "published" },
    { ...range, state: "scheduled" },
  ];
  for (const query of queries) {
    try {
      const res: any = await publerFetch("/posts", { query });
      const posts: any[] = Array.isArray(res) ? res : (res?.posts ?? []);
      const match = posts.find((p) => {
        if (accountId && String(p?.account_id ?? "") !== String(accountId)) return false;
        const t = String(p?.text ?? "")
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
        return t.startsWith(target) || target.startsWith(t.slice(0, 40));
      });
      if (match) {
        return {
          postId: match.id ? String(match.id) : match.post_id ? String(match.post_id) : null,
          permalink: typeof match.post_link === "string" ? match.post_link : null,
        };
      }
    } catch {
      /* try the next lookup */
    }
  }
  return { postId: null, permalink: null };
}

/**
 * Refreshes the stored live reference for a delivered row straight from Publer,
 * promoting it to "published" the moment a real network URL exists.
 * Safe to call repeatedly — failures are swallowed.
 */
export async function refreshLiveReference(id: string): Promise<{ permalink: string | null }> {
  const { data: row } = await firestoreAdmin
    .from("newsroom_social_queue")
    .select(
      "id, status, platform, publer_job_id, permalink, publer_post_id, account_id, text, sent_at",
    )
    .eq("id", id)
    .maybeSingle();
  const r = (row ?? {}) as any;
  const platform = String(r.platform ?? "");
  const existing: string | null = r.permalink ?? null;
  let postId: string | null = r.publer_post_id ?? null;
  let permalink: string | null = existing;
  let networkId: string | null = null;

  try {
    const { publerFetch } = await import("@/lib/publer.server");

    // 1. The post record — authoritative once Publer knows the post id.
    if (postId) {
      try {
        const detail: any = await publerFetch(`/posts/${postId}`);
        if (typeof detail?.post_link === "string") permalink = detail.post_link;
        if (detail?.post_id) networkId = String(detail.post_id);
      } catch {
        /* fall through */
      }
    }

    // 2. The job payload, while it is still around.
    if (!permalink && r.publer_job_id) {
      try {
        const status: any = await publerFetch(`/job_status/${r.publer_job_id}`);
        const outcome = readJobStatus(status);
        if (outcome.kind === "live") {
          permalink = permalink ?? outcome.permalink;
          postId = postId ?? outcome.postId;
        }
      } catch {
        /* transient */
      }
    }

    // 3. The workspace list, which Publer backfills after the network syncs.
    if (!permalink || !postId) {
      const listed = await findLivePostViaList(
        r.account_id ?? null,
        r.text ?? null,
        r.sent_at ?? null,
      );
      permalink = permalink ?? listed.permalink;
      postId = postId ?? listed.postId;
    }
  } catch {
    /* Publer unavailable — try again on the next tick */
  }

  permalink = permalink ?? deriveNetworkUrl(platform, networkId);

  if (permalink !== existing || (postId && postId !== r.publer_post_id)) {
    await firestoreAdmin
      .from("newsroom_social_queue")
      .update({
        permalink,
        publer_post_id: postId,
        ...(permalink && r.status !== "published"
          ? { status: "published", published_at: new Date().toISOString() }
          : {}),
      } as never)
      .eq("id", id);
  }
  return { permalink };
}
