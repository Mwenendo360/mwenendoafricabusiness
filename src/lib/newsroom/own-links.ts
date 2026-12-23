// Which link targets are Mwenendo's own pages. Browser-safe, no network.
// One definition for every gate (standards, pre-publication review, filing
// lint, anchor length), so a link one check accepts is never refused by another.

const OWN_ORIGIN =
  /^https?:\/\/(?:www\.)?(?:mwenendoafrica\.business|mwenendo\.(?:news|today))(?=[/?#]|$)/i;
/** Addresses on our site that are not reader pages: data, pictures, feeds, the desk. */
const NOT_A_PAGE = /^\/(?:api|edit|auth|admin|_serverFn)(?:\/|$)|\.[a-z0-9]{2,5}$/i;

/**
 * The site path of a link to one of our own reader pages, or null when the
 * link goes elsewhere. Accepts mwenendoafrica.business, mwenendo.news, and
 * mwenendo.today (with or without www), plus site-relative paths with or
 * without the /news prefix.
 */
export function ownPagePath(url: string): string | null {
  const raw = String(url ?? "").trim();
  let path: string;
  if (raw.startsWith("/") && !raw.startsWith("//")) path = raw;
  else if (OWN_ORIGIN.test(raw)) path = raw.replace(OWN_ORIGIN, "") || "/";
  else return null;
  path = (path.split(/[?#]/)[0] ?? "").replace(/\/+$/, "");
  if (!path || NOT_A_PAGE.test(path)) return null;
  return path;
}

/** True when the link points at a Mwenendo reader page. */
export function isOwnLink(url: string): boolean {
  return ownPagePath(url) !== null;
}

/** The page a link to our own site names (its last path part), lower-cased. */
export function ownPageKey(url: string): string | null {
  const path = ownPagePath(url);
  return path ? (path.split("/").pop() ?? "").toLowerCase() || null : null;
}

/** Every link target in a Markdown body, pictures excluded. */
export function linkTargets(body: string): string[] {
  return Array.from(String(body ?? "").matchAll(/(?<!!)\[[^\]]*\]\(\s*([^)\s]+)/g)).map(
    (m) => m[1] ?? "",
  );
}
