import type { OriginalitySource } from "./originality-guard";

/** Fetch readable text of source pages (best effort, short timeout, max 5). */
export async function fetchSourceTexts(
  urls: Array<string | null | undefined>,
): Promise<OriginalitySource[]> {
  const list = [...new Set(urls.filter((u): u is string => !!u && /^https?:\/\//.test(u)))].slice(
    0,
    5,
  );
  const results = await Promise.all(
    list.map(async (url) => {
      try {
        const res = await fetch(url, {
          headers: { "user-agent": "Mozilla/5.0 (compatible; MwenendoOriginalityCheck/1.0)" },
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) return null;
        const html = (await res.text()).slice(0, 800_000);
        const text = html
          .replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;|&#160;/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&#8217;|&rsquo;/g, "'")
          .replace(/\s+/g, " ");
        let label = url;
        try {
          label = new URL(url).hostname.replace(/^www\./, "");
        } catch {}
        return { label, text };
      } catch {
        return null;
      }
    }),
  );
  return results.filter((r): r is OriginalitySource => !!r);
}
