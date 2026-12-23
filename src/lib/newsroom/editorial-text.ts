// Browser-safe mechanical house-style rules; editorial prompts stay in the style guide.
/**
 * House language is British English. High-confidence American spellings are
 * normalised automatically. Only lowercase occurrences are rewritten: a
 * capitalised form may be part of an official proper noun (for example the
 * World Health Organization or the US Department of Labor), which must keep
 * its official spelling, so those are flagged for a human instead.
 */
type Replacement = string | ((...args: string[]) => string);
const AMERICAN_SPELLINGS: Array<[RegExp, Replacement]> = [
  [
    /\b(organizations?|organizing|organized|organizer|organise[ds]?)\b/g,
    (m: string) => m.replace(/iz/g, "is").replace(/z/g, "s"),
  ],
  [/\brecogniz(e|ed|es|ing)\b/g, "recognis$1"],
  [/\banalyz(e|ed|es|ing)\b/g, "analys$1"],
  [/\bprioritiz(e|ed|es|ing)\b/g, "prioritis$1"],
  [
    /\bauthoriz(e|ed|es|ing|ation)\b/g,
    (m: string, s: string) => `authoris${s === "ation" ? "ation" : s}`,
  ],
  [/\bcolors?\b/g, "colour"],
  [/\bcolored\b/g, "coloured"],
  [/\bcoloring\b/g, "colouring"],
  [/\bfavors?\b/g, "favour"],
  [/\bfavored\b/g, "favoured"],
  [/\bfavorite(s?)\b/g, "favourite$1"],
  [/\bhonors?\b/g, "honour"],
  [/\bhonored\b/g, "honoured"],
  [/\bbehaviors?\b/g, "behaviour"],
  [/\bneighbors?\b/g, "neighbour"],
  [/\bneighborhood(s?)\b/g, "neighbourhood$1"],
  [/\blabors?\b/g, "labour"],
  [/\blabored\b/g, "laboured"],
  [/\bcenters?\b/g, "centre"],
  [/\bcentered\b/g, "centred"],
  [/\bmeters?\b/g, "metre"],
  [/\bliters?\b/g, "litre"],
  [/\btheaters?\b/g, "theatre"],
  [/\bdefense\b/g, "defence"],
  [/\boffense\b/g, "offence"],
  [/\blicense\b(?!d)/g, "licence"],
  [/\bprogram(s?)\b(?!\s*(?:code|computer))/g, "programme$1"],
  [/\bfulfill(s|ed|ing|ment)?\b/g, "fulfil$1"],
  [/\bskilful(l)?\b/g, "skilful"],
  [/\bgray\b/g, "grey"],
  [/\bmold(s|ed|ing)?\b/g, "mould$1"],
  [/\bplow(s|ed|ing)?\b/g, "plough$1"],
  [/\bcheck(ing)?\s+account(s?)\b/g, "current account$2"],
];

export function normaliseBritishSpelling(text: string): string {
  let out = text;
  for (const [pattern, replacement] of AMERICAN_SPELLINGS) {
    out = out.replace(pattern, replacement as never);
  }
  return out;
}

/**
 * Final punctuation pass. Removes every em dash (and the double-hyphen and
 * horizontal-bar variants) from a string, choosing a natural replacement:
 * a colon after a clean clause break, otherwise a comma, and nothing extra
 * when the surrounding punctuation already carries the pause.
 */
export function stripEmDashes(input: string | null | undefined): string {
  if (!input) return input ?? "";
  // Table rows are structure, not prose: a dash there is a column rule and must
  // stay a hyphen, otherwise the whole table stops rendering.
  if (input.includes("\n") && input.includes("|")) {
    return input
      .split("\n")
      .map((line) =>
        /^\s*\|/.test(line)
          ? line.replace(/[—―]/g, "-").replace(/--+/g, "---")
          : stripEmDashes(line),
      )
      .join("\n");
  }
  return (
    input
      // Bracketing dashes and inline dashes alike, including "--" and "―"/"–, " mixes.
      .replace(/\s*(?:—|―|--)\s*/g, (_m, offset: number, whole: string) => {
        const before = whole.slice(0, offset).replace(/\s+$/, "");
        const prevChar = before.slice(-1);
        const after = whole.slice(offset).replace(/^\s*(?:—|―|--)\s*/, "");
        const nextChar = after.slice(0, 1);
        // Inside a markdown link target or a URL: drop to a hyphen, never punctuation.
        if (/[(\[]$/.test(before) || /https?:\/\/[^\s)\]]*$/.test(before)) return "-";
        if (!nextChar) return "";
        // The pause is already punctuated.
        if (/[,;:.!?]/.test(prevChar)) return " ";
        // A set-up clause ("one thing is clear —") reads best with a colon.
        if (
          /\b(clear|simple|obvious|certain|unclear|this|these|following|result|reason|question|verdict|catch|problem)\W*$/i.test(
            before,
          )
        )
          return ": ";
        return ", ";
      })
      .replace(/\s+([,;:.!?])/g, "$1")
      .replace(/,\s*,/g, ",")
      .replace(/[ \t]{2,}/g, " ")
  );
}
