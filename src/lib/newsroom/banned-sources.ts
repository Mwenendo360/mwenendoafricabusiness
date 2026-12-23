// Secondary outlets the desk has ruled out as feed sources. Browser-safe.
// Items from these domains never enter discovery or intelligence intake.
export const BANNED_FEED_DOMAINS = [
  "the-star.co.ke",
  "tuko.co.ke",
  "kenyans.co.ke",
  "standardmedia.co.ke",
] as const;

export function isBannedFeedUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = String(url).toLowerCase();
  }
  host = host.replace(/^www\./, "");
  return BANNED_FEED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}
