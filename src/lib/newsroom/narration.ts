// Mwenendo — turn a published article into clean narration text.
// Deterministic string work: no AI, no cost.

import { stripMedia } from "./embeds";

export function narrationText(args: {
  title: string;
  excerpt?: string | null;
  body: string;
  author?: string | null;
}): string {
  let body = stripMedia(args.body);
  body = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|`)/g, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/^\s*[-–—]{3,}\s*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const intro = [args.title.trim(), (args.excerpt ?? "").trim()].filter(Boolean).join(". ");
  const byline = args.author ? `By ${args.author}.` : "";
  return [intro, byline, body].filter(Boolean).join("\n\n");
}

/** Split narration into speech-synthesis friendly chunks at sentence breaks. */
export function narrationChunks(text: string, maxChars = 220): string[] {
  const sentences = text.match(/[^.!?\n]+[.!?]*\s*/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (s.length > maxChars) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      for (let i = 0; i < s.length; i += maxChars) out.push(s.slice(i, i + maxChars).trim());
      continue;
    }
    if (cur.length + s.length > maxChars) {
      out.push(cur.trim());
      cur = "";
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}
