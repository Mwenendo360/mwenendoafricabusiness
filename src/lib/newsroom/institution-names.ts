/**
 * Official spelling and capitalisation of institution names and abbreviations,
 * as each body writes itself on its official website or social pages.
 * Browser-safe: shared by house style, picture cards and checklists.
 */
export const OFFICIAL_INSTITUTIONS = [
  "EPRA",
  "SHA",
  "SHIF",
  "CBK",
  "KNBS",
  "KRA",
  "NSE",
  "CMA",
  "NTSA",
  "NHIF",
  "NSSF",
  "KPLC",
  "KenGen",
  "KeNHA",
  "KURA",
  "KeRRA",
  "KCAA",
  "KPA",
  "KEBS",
  "EACC",
  "DCI",
  "ODPP",
  "IEBC",
  "HELB",
  "KETRACO",
  "KQ",
  "KAA",
  "KDF",
  "NEMA",
  "KEMSA",
  "KPC",
  "IPOA",
  "NCIC",
  "COTU",
  "KEPSA",
  "KAM",
  "KTDA",
  "NCPB",
  "AFA",
  "KIPPRA",
  "M-Pesa",
  "Safaricom",
  "AfDB",
  "COMESA",
  "EAC",
  "ECOWAS",
  "SADC",
  "AfCFTA",
  "IMF",
  "OPEC",
  "NNPC",
  "SARB",
  "JSE",
  "CBN",
  "NBS",
  "MPC",
  "NCBA",
  "MSCI",
] as const;

const BY_LOWER = new Map<string, string>(OFFICIAL_INSTITUTIONS.map((n) => [n.toLowerCase(), n]));
// Common misspellings seen in copy.
BY_LOWER.set("shar", "SHA");
BY_LOWER.set("mpesa", "M-Pesa");
BY_LOWER.set("ketraco", "KETRACO");

// Words that are also ordinary English and must not be auto-capitalised.
const AMBIGUOUS = new Set(["kam", "afa", "nbs", "kaa"]);

const TOKEN = /(?<![\p{L}\p{N}-])([\p{L}][\p{L}-]*)(?![\p{L}\p{N}])/gu;

/** True when the word is an official institution form (case-sensitive). */
export function isOfficialInstitution(word: string): boolean {
  return BY_LOWER.get(word.toLowerCase()) === word;
}

/** Repair institution names to their official form ("Epra" -> "EPRA", "Shar" -> "SHA"). */
export function fixInstitutionNames(input: string): string {
  if (!input) return input;
  return input.replace(TOKEN, (w) => {
    const lower = w.toLowerCase();
    const official = BY_LOWER.get(lower);
    if (!official || official === w) return w;
    if (AMBIGUOUS.has(lower) && w !== w.toUpperCase()) return w;
    // "Sha"/"sha" only when clearly the authority (title-case or capitals).
    if (lower === "sha" && w === "sha") return w;
    return official;
  });
}

/** Wrongly written institution names found in the text. */
export function institutionNameViolations(input: string): string[] {
  const out = new Set<string>();
  for (const m of (input ?? "").matchAll(TOKEN)) {
    const w = m[1];
    const lower = w.toLowerCase();
    const official = BY_LOWER.get(lower);
    if (!official || official === w || AMBIGUOUS.has(lower) || w === "sha") continue;
    out.add(`Write "${official}", not "${w}" (official institution spelling).`);
  }
  return [...out];
}

/** Capitalise the first letter of a headline, leaving the rest untouched. */
export function capitaliseFirst(s: string): string {
  const i = (s ?? "").search(/\p{L}/u);
  if (i < 0) return s ?? "";
  return s.slice(0, i) + s.charAt(i).toUpperCase() + s.slice(i + 1);
}

/** Joining words kept lowercase inside a headline (unless first or after a colon). */
const MINOR_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "in",
  "nor",
  "of",
  "off",
  "on",
  "or",
  "per",
  "the",
  "to",
  "up",
  "via",
  "vs",
  "v",
]);

function capWord(core: string, atStart: boolean): string {
  // Hyphenated compounds: capitalise each part ("Long-Term", "Cross-Border").
  return core
    .split("-")
    .map((part, i) => {
      if (!part) return part;
      const letter = part.search(/\p{L}/u);
      if (letter < 0) return part;
      // Inner capitals (KSh, iPhone, EACOP, McDonald) are deliberate: keep.
      if (/\p{Lu}/u.test(part.slice(letter + 1))) return part;
      const lower = part.toLowerCase();
      if (!(atStart && i === 0) && MINOR_WORDS.has(lower) && !part.includes("-")) return lower;
      return part.slice(0, letter) + part.charAt(letter).toUpperCase() + part.slice(letter + 1);
    })
    .join("-");
}

/**
 * Mwenendo picture-post headline case: every significant word opens with a
 * capital ("Safaricom Takes M-Pesa Into Its Next Growth Phase"), joining words
 * (of, in, by, the) stay small, and official institution forms (EPRA, SHA,
 * KETRACO) and deliberate acronyms are left exactly as written.
 */
export function toHeadlineCase(input: string): string {
  const text = String(input ?? "");
  if (!text.trim()) return text;
  let afterColon = true; // the first word counts as the start
  return text
    .split(/(\s+)/)
    .map((tok) => {
      if (!tok || /^\s+$/.test(tok)) return tok;
      const m = tok.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}%]*)$/u);
      const [, lead = "", core = tok, tail = ""] = m ?? [];
      const letters = core.replace(/[^A-Za-z-]/g, "");
      let out: string;
      if (!core || !/\p{L}/u.test(core)) out = core;
      else if (BY_LOWER.has(letters.toLowerCase()) && fixInstitutionNames(core) !== core) {
        out = fixInstitutionNames(core);
      } else if (isOfficialInstitution(letters)) out = core;
      else out = capWord(core, afterColon);
      afterColon = /[:!?]$/.test(tail);
      return lead + out + tail;
    })
    .join("");
}

/** True when the text is already in picture-post headline case. */
export function isHeadlineCased(input: string): boolean {
  const s = String(input ?? "").trim();
  return !s || toHeadlineCase(s) === s;
}
