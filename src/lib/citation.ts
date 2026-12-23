/**
 * "Cite this story" text for published articles (browser-safe).
 * Gives other sites a ready-made credit that links back to the article.
 */
import { CANONICAL_ORIGIN } from "@/lib/clean-urls";

export type CitationInput = {
  title: string;
  slug: string;
  publishedAt?: string | null;
  author?: string | null;
};

export type Citation = { url: string; date: string | null; text: string; html: string };

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Publication date in Nairobi time, so server and browser print the same day. */
export function citationDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Nairobi",
  }).format(d);
}

export function buildCitation(input: CitationInput): Citation {
  const title = input.title.trim().replace(/\s+/g, " ");
  const url = `${CANONICAL_ORIGIN}/${input.slug}`;
  const date = citationDate(input.publishedAt);
  const byline = (input.author ?? "").replace(/^\s*by\s+/i, "").trim();
  // A staff byline that is just the publication adds nothing to the credit.
  const author = byline && !/^mwenendo\b/i.test(byline) ? `${byline}, ` : "";
  const when = date ? ` (${date})` : "";
  const text = `${author}Mwenendo${when}. "${title}". ${url}`;
  const html = `<a href="${url}">${escapeHtml(title)}</a>, ${escapeHtml(author)}Mwenendo${when}`;
  return { url, date, text, html };
}
