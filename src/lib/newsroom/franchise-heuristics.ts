// Deterministic franchise assignment.
//
// Franchises are Mwenendo's recurring story products. Editors can always pick
// one by hand in the studio, but every automatically published story gets a
// first guess here so the Series rail is populated from day one. Keyword rules
// only: no AI call, no cost.

type Rule = { slug: string; test: RegExp; needs?: RegExp };

const RULES: Rule[] = [
  // "How much does X actually cost / earn / make"
  {
    slug: "how-much",
    test: /\b(how much (does|do|it costs?|you (need|earn))|the real cost of|what it costs to|price breakdown|cost breakdown|actually costs?)\b/i,
  },
  // Reaching the first million
  {
    slug: "first-million",
    test: /\b(first (ksh ?)?(1 ?m|million)|first million|1 ?million shillings?)\b/i,
  },
  // Founder built something out of nothing
  {
    slug: "built-from-zero",
    test: /\b(started with (nothing|ksh ?\d)|built from (scratch|nothing|zero)|bootstrapped|from a (garage|kiosk|bedsitter))\b/i,
  },
  // Side hustles, SMEs, informal income
  {
    slug: "hustle-files",
    test: /\b(side hustle|hustle|mama mboga|boda boda|jua kali|informal (sector|trader)|small business owner|sme owners?|freelanc\w+|gig work\w*)\b/i,
  },
  // AI reshaping an industry or a job
  {
    slug: "ai-changed-this",
    test: /\b(artificial intelligence|\bai\b|chatgpt|machine learning|automation|generative)\b/i,
    needs:
      /\b(job|jobs|worker|workers|industry|replac\w+|redundan\w+|hiring|salar\w+|workflow|productivity)\b/i,
  },
  // Jargon-busting
  {
    slug: "explain-it",
    test: /\b(explained|explainer|what is|what does .* mean|here'?s (how|why)|a guide to|jargon)\b/i,
  },
  // Winners and losers
  {
    slug: "whos-winning",
    test: /\b(record (profit|earnings|revenue)|profit (jumps?|surges?|rises?|up)|market share (gain|grow)|fastest[- ]growing|outperform\w*|beats? (forecast|expectation))\b/i,
  },
  {
    slug: "whos-losing",
    test: /\b(loss(es)?( widen| deepen)?|profit (warning|slump|falls?|drops?)|shuts? down|closes? (shop|branches)|layoffs?|retrench\w+|insolven\w+|administration|delist\w+|write[- ]?down)\b/i,
  },
  // Practical personal finance
  {
    slug: "money-moves",
    test: /\b(sav(e|ing|ings)|budget\w*|loan|loans|borrow\w*|credit score|mortgage|pension|sacco|money market fund|mmf|t-?bill|invest(ing|ment)? (tips|guide)|how to (save|invest|budget))\b/i,
  },
  // How a company or sector actually works
  {
    slug: "inside-business",
    test: /\b(inside|how .* (makes money|actually works)|business model|supply chain|behind the scenes|anatomy of)\b/i,
  },
];

/**
 * Best-guess franchise for a story, or null when nothing fits well.
 * Order matters: the most specific rules run first.
 */
export function guessFranchise(input: {
  headline?: string | null;
  standfirst?: string | null;
  bodyMd?: string | null;
  category?: string | null;
}): string | null {
  const head = `${input.headline ?? ""} ${input.standfirst ?? ""}`;
  const text = `${head} ${(input.bodyMd ?? "").slice(0, 1500)}`;
  for (const rule of RULES) {
    // Headline-or-standfirst evidence keeps the tag honest: a passing mention
    // deep in the body should not brand the whole story.
    const hit = rule.test.test(head) || rule.test.test(text);
    if (!hit) continue;
    if (rule.needs && !rule.needs.test(text)) continue;
    return rule.slug;
  }
  return null;
}
