// ─────────────────────────────────────────────────────────────────────────────
// CURRENT OFFICE HOLDERS, deterministic ground truth
//
// The newsroom's most damaging accuracy failure is an outdated title: sources
// (and older articles the model has seen) keep describing people by a role they
// no longer hold. This roster is checked BEFORE any AI call, so the common
// Kenyan cases are corrected for free and never reach publication.
//
// Rules:
// - `current` is the role the person holds TODAY.
// - `former` lists roles they previously held. These are only publishable when
//   explicitly marked as a previous role ("then-", "former", "at the time").
// - Anyone not listed here goes through the live title verification in
//   entities.server.ts instead. Never guess.
// ─────────────────────────────────────────────────────────────────────────────

export type OfficeHolder = {
  /** Full name as it should be printed. */
  name: string;
  /** Alternative spellings/short forms that appear in copy. */
  aliases?: string[];
  /** Current, correct title. */
  current: string;
  /** Roles held previously. Only valid in copy when flagged as past. */
  former?: string[];
  /** Country/region the office belongs to. */
  country: string;
  /** Month/year the current role began, for chronology checks. */
  since?: string;
};

export const OFFICE_HOLDERS: OfficeHolder[] = [
  {
    name: "William Ruto",
    aliases: ["William Samoei Ruto", "President Ruto", "Ruto"],
    current: "President of Kenya",
    former: ["Deputy President", "Cabinet Secretary for Agriculture"],
    country: "Kenya",
    since: "September 2022",
  },
  {
    name: "Kithure Kindiki",
    aliases: ["Prof Kithure Kindiki", "Professor Kithure Kindiki", "Kindiki"],
    current: "Deputy President of Kenya",
    former: [
      "Cabinet Secretary for Interior and National Administration",
      "Interior Cabinet Secretary",
      "Senate Deputy Speaker",
      "Senator for Tharaka Nithi",
    ],
    country: "Kenya",
    since: "November 2024",
  },
  {
    name: "Rigathi Gachagua",
    aliases: ["Gachagua"],
    current: "former Deputy President of Kenya",
    former: ["Deputy President", "Member of Parliament for Mathira"],
    country: "Kenya",
    since: "October 2024",
  },
  {
    name: "Musalia Mudavadi",
    aliases: ["Mudavadi"],
    current: "Prime Cabinet Secretary and Cabinet Secretary for Foreign Affairs",
    former: ["Deputy Prime Minister", "Vice President"],
    country: "Kenya",
  },
  {
    name: "Martha Koome",
    aliases: ["Chief Justice Koome", "Koome"],
    current: "Chief Justice of Kenya",
    former: ["Court of Appeal judge"],
    country: "Kenya",
    since: "May 2021",
  },
  {
    name: "Kamau Thugge",
    aliases: ["Thugge"],
    current: "Governor of the Central Bank of Kenya",
    former: ["Principal Secretary, National Treasury"],
    country: "Kenya",
    since: "June 2023",
  },
  {
    name: "Moses Wetang'ula",
    aliases: ["Moses Wetangula", "Wetang'ula", "Wetangula"],
    current: "Speaker of the National Assembly of Kenya",
    former: ["Senator for Bungoma", "Cabinet Secretary for Foreign Affairs"],
    country: "Kenya",
  },
  {
    name: "Amason Kingi",
    aliases: ["Kingi"],
    current: "Speaker of the Senate of Kenya",
    former: ["Governor of Kilifi County"],
    country: "Kenya",
  },
  {
    name: "Raila Odinga",
    aliases: ["Raila", "Odinga"],
    current: "ODM party leader",
    former: ["Prime Minister of Kenya", "African Union Commission chairperson candidate"],
    country: "Kenya",
  },
];

/** Normalise a name/title for comparison. */
export function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Find the roster entry a piece of text refers to, if any. */
export function findHolder(name: string): OfficeHolder | null {
  const n = normName(name);
  if (!n) return null;
  for (const h of OFFICE_HOLDERS) {
    if (normName(h.name) === n) return h;
    if ((h.aliases ?? []).some((a) => normName(a) === n)) return h;
  }
  // Surname-only reference, only when it is unambiguous on the roster.
  const surnameMatches = OFFICE_HOLDERS.filter(
    (h) => normName(h.name).split(" ").slice(-1)[0] === n,
  );
  return surnameMatches.length === 1 ? surnameMatches[0] : null;
}

export type TitleIssue = {
  person: string;
  wrong: string;
  correct: string;
  /** True when the wrong title is a genuine former role rather than an error. */
  formerRole: boolean;
  /** The sentence the problem appears in. */
  context: string;
};

const PAST_MARKERS =
  /\b(former|ex-|then-|then |at the time|previously|outgoing|erstwhile|one-time|until )\b/i;

function sentencesOf(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);
}

/**
 * Deterministic title audit. For every roster person named in the copy, check
 * the title attached to them in the same sentence. A former role that is not
 * explicitly flagged as past is an error.
 */
export function auditTitles(body: string): TitleIssue[] {
  const issues: TitleIssue[] = [];
  const seen = new Set<string>();
  for (const sentence of sentencesOf(body)) {
    const low = sentence.toLowerCase();
    for (const h of OFFICE_HOLDERS) {
      const names = [h.name, ...(h.aliases ?? [])];
      const mentioned = names.some((n) => low.includes(n.toLowerCase()));
      if (!mentioned) continue;
      const currentStated = low.includes(h.current.toLowerCase().replace(/^former /, ""));
      for (const role of h.former ?? []) {
        const r = role.toLowerCase();
        if (!low.includes(r)) continue;
        // Skip when the role is genuinely the current one (e.g. "Deputy President").
        if (h.current.toLowerCase().includes(r)) continue;
        const idx = low.indexOf(r);
        const lead = sentence.slice(Math.max(0, idx - 40), idx + r.length);
        const flaggedPast = PAST_MARKERS.test(lead);
        const key = `${h.name}|${role}|${flaggedPast}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (flaggedPast) continue;
        if (currentStated) continue;
        issues.push({
          person: h.name,
          wrong: role,
          correct: h.current,
          formerRole: true,
          context: sentence.slice(0, 240),
        });
      }
    }
  }
  return issues;
}

/**
 * Repair outdated titles in place. A stale role is replaced with the current
 * one, so "Interior Cabinet Secretary Kithure Kindiki" becomes "Deputy
 * President Kithure Kindiki". Nothing else in the sentence is touched.
 */
export function repairTitles(body: string): { body: string; repaired: TitleIssue[] } {
  const issues = auditTitles(body);
  let out = body;
  const repaired: TitleIssue[] = [];
  for (const issue of issues) {
    const holder = findHolder(issue.person);
    if (!holder) continue;
    // A title used in front of a name reads better without its jurisdiction
    // ("Deputy President Kithure Kindiki", not "Deputy President of Kenya ...").
    const correct = holder.current.replace(/\s+of\s+(?:the\s+)?[A-Z][\w' ]+$/, "");

    const re = new RegExp(issue.wrong.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    if (!re.test(out)) continue;
    out = out.replace(re, correct);
    repaired.push(issue);
  }
  return { body: out, repaired };
}

/** Names on the roster that the copy mentions, for the writer briefing. */
export function rosterBriefing(text: string): string {
  const hits: OfficeHolder[] = [];
  const low = text.toLowerCase();
  for (const h of OFFICE_HOLDERS) {
    if ([h.name, ...(h.aliases ?? [])].some((n) => low.includes(n.toLowerCase()))) hits.push(h);
  }
  if (!hits.length) return "";
  return [
    "VERIFIED CURRENT TITLES (authoritative, override anything the sources say):",
    ...hits.map(
      (h) =>
        `- ${h.name}: ${h.current}${h.since ? ` (since ${h.since})` : ""}.${
          h.former?.length
            ? ` Previously ${h.former.slice(0, 3).join(", ")}. Only use a previous role when the story is about that period, and label it explicitly as a former role.`
            : ""
        }`,
    ),
  ].join("\n");
}
