/**
 * Telling readers from automated visits (browser-safe).
 *
 * Crawlers, link previewers and uptime checks load pages like a browser but
 * never read, scroll or click. Counted as readers they bury the real
 * engagement figures, so they are refused at recording where they announce
 * themselves and left out of the reports where they do not.
 */
const BOT_UA =
  /bot[/\-;]|\bbot\b|crawl|spider|slurp|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|statuscake|phantomjs|selenium|puppeteer|playwright|python-requests|python-urllib|curl\/|wget|go-http-client|node-fetch|axios\/|okhttp|facebookexternalhit|^whatsapp\/|bingpreview|google-inspectiontool|mediapartners|feedfetcher|embedly|scrapy|httpclient/i;

/** A visitor that names itself as a crawler, previewer or script, or names nothing at all. */
export function isBotUserAgent(ua: string | null | undefined): boolean {
  const s = (ua ?? "").trim();
  return !s || BOT_UA.test(s);
}

/**
 * When the page reports reading time: early at 3, 10 and 30 seconds so a short
 * visit on a phone is still measured, then every 15 seconds.
 */
export function beaconDue(engagedSeconds: number): boolean {
  if (engagedSeconds <= 0) return false;
  return engagedSeconds === 3 || engagedSeconds === 10 || engagedSeconds % 15 === 0;
}

export type ViewSignals = {
  session_id?: string | null;
  referrer?: string | null;
  device?: string | null;
  engaged_seconds?: number | null;
  max_scroll?: number | null;
  completed?: boolean | null;
  internal_clicks?: number | null;
};

const silent = (v: ViewSignals) =>
  !(v.engaged_seconds ?? 0) && !(v.max_scroll ?? 0) && !(v.internal_clicks ?? 0) && !v.completed;

/**
 * Leaves out visits with no sign of a reader: a single page opened directly on
 * a desktop with no reading time, scrolling or click. Visits from a search
 * engine, a social network or a phone always count, however short.
 */
export function dropAutomatedViews<T extends ViewSignals>(
  rows: T[],
): { rows: T[]; automated: number } {
  const perSession = new Map<string, number>();
  for (const r of rows)
    if (r.session_id) perSession.set(r.session_id, (perSession.get(r.session_id) ?? 0) + 1);
  const kept = rows.filter(
    (r) =>
      !(
        r.session_id &&
        perSession.get(r.session_id) === 1 &&
        !r.referrer &&
        (r.device ?? "desktop") === "desktop" &&
        silent(r)
      ),
  );
  return { rows: kept, automated: rows.length - kept.length };
}
