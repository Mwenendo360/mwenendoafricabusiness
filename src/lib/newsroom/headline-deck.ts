/**
 * Browser-safe headline deck splitter. Finds line breaks where
 * line 1 >= line 2 >= line 3 (three lines maximum), each within the
 * on-screen width of the article H1 (~26 characters at desktop size).
 * Returns null when no cascading split exists.
 */
export const DECK_LINE_CHARS = 26;

export function splitDeck(title: string, max = DECK_LINE_CHARS): string[] | null {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const t = words.join(" ");
  if (!t) return null;
  if (t.length <= max) return [t];
  const j = (a: string[]) => a.join(" ");
  let best: string[] | null = null;
  let score = Infinity;
  const consider = (lines: string[]) => {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > max) return;
      if (i > 0 && lines[i].length > lines[i - 1].length) return;
    }
    // Prefer fewer lines, then the smoothest taper.
    let s = lines.length * 1000;
    for (let i = 1; i < lines.length; i++) s += lines[i - 1].length - lines[i].length;
    if (s < score) {
      score = s;
      best = lines;
    }
  };
  for (let a = 1; a < words.length; a++) {
    consider([j(words.slice(0, a)), j(words.slice(a))]);
    for (let b = a + 1; b < words.length; b++) {
      consider([j(words.slice(0, a)), j(words.slice(a, b)), j(words.slice(b))]);
    }
  }
  return best;
}
