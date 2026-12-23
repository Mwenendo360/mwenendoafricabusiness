// Content types that must never sit in a scheduling queue.
//
// House rule: Breaking News and News Stories are published and distributed the
// moment they are approved and verified. Any scheduling offset configured for
// ordinary articles is ignored for these — an accidental schedule time can
// never delay a breaking story or its Facebook/X picture post.

export const IMMEDIATE_CONTENT_TYPES = [
  "breaking",
  "main_story",
  "top_story",
  "news_story",
] as const;

/** True when the article must bypass the scheduling queue entirely. */
export function isImmediateContentType(
  contentType?: string | null,
  category?: string | null,
  headline?: string | null,
): boolean {
  const t = String(contentType ?? "")
    .trim()
    .toLowerCase();
  if ((IMMEDIATE_CONTENT_TYPES as readonly string[]).includes(t)) return true;
  const c = String(category ?? "").toLowerCase();
  if (/breaking|urgent/.test(c)) return true;
  return /^(breaking|just in|urgent|developing)\b/i.test(String(headline ?? "").trim());
}
