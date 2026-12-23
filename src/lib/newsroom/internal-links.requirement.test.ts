// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase/db.server", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order"]) chain[m] = () => chain;
  chain["limit"] = async () => ({ data: [], error: null });
  return { firestoreAdmin: { from: () => chain } };
});
vi.mock("./ai.server", () => ({ aiJsonOptional: async () => null, heuristicsFirst: () => true }));

import { injectInternalLinks } from "./internal-links.server";
import { reviewArticleBody } from "./prepublish-review";

const earlier = [
  {
    slug: "safaricom-half-year-profit",
    title: "Safaricom Posts Record Half-Year Profit as M-Pesa Grows",
    category: "african-business",
    tags: ["Safaricom", "M-Pesa"],
    excerpt: "",
    published_at: "2026-12-01T08:00:00Z",
  },
  {
    slug: "ruto-signs-finance-act",
    title: "Finance Act Becomes Law After William Ruto Signs It",
    category: "african-economy",
    tags: ["William Ruto", "Finance Act"],
    excerpt: "",
    published_at: "2026-11-28T08:00:00Z",
  },
  {
    slug: "kra-collection-target",
    title: "Tax Collection Misses Target in First Quarter",
    category: "african-economy",
    tags: ["Kenya Revenue Authority", "tax"],
    excerpt: "",
    published_at: "2026-11-20T08:00:00Z",
  },
  {
    slug: "nation-media-group-results",
    title: "Nation Media Group Reports Lower Advertising Revenue",
    category: "african-business",
    tags: ["Nation Media Group"],
    excerpt: "",
    published_at: "2026-12-02T08:00:00Z",
  },
];

const internalLinks = (body: string) =>
  Array.from(body.matchAll(/\[([^\]]+)\]\((\/news\/[a-z0-9-]+)\)/g)).map(
    (m) => `${m[1]} -> ${m[2]}`,
  );

describe("Names of people, companies and organisations link to our earlier stories and count towards the two internal links", () => {
  it("A story naming Safaricom and William Ruto gets two internal links placed on those names", async () => {
    const body =
      "Mobile money fees will fall from January, the regulator said on Friday.\n\nThe decision follows a meeting between Safaricom executives and President William Ruto at State House.";
    const out = await injectInternalLinks(body, [], { max: 3, min: 2, pool: earlier, ai: false });
    expect(internalLinks(out.body)).toEqual([
      "Safaricom -> /news/safaricom-half-year-profit",
      "William Ruto -> /news/ruto-signs-finance-act",
    ]);
  });

  it("An organisation named in full links to the earlier story that mentions it", async () => {
    const body =
      "Importers face new checks at the port.\n\nOfficials at the Kenya Revenue Authority said the checks begin in March.";
    const out = await injectInternalLinks(body, [], { max: 3, min: 0, pool: earlier, ai: false });
    expect(internalLinks(out.body)).toEqual([
      "Kenya Revenue Authority -> /news/kra-collection-target",
    ]);
  });

  it("A media outlet named in the story is never turned into a link", async () => {
    const body =
      "The figures were first reported by Nation Media Group on Thursday.\n\nA second report by Business Daily gave a lower total.";
    const out = await injectInternalLinks(body, [], { max: 3, min: 0, pool: earlier, ai: false });
    expect(internalLinks(out.body)).toEqual([]);
  });

  it("A name inside a subheading or an existing link is left alone", async () => {
    const body =
      "## Safaricom responds\n\nThe company published [Safaricom's statement](https://www.safaricom.co.ke/media/statement-2026) on Friday.";
    const out = await injectInternalLinks(body, [], { max: 3, min: 0, pool: earlier, ai: false });
    expect(out.body).toBe(body);
  });

  it("The same earlier story is linked once even when its name appears twice", async () => {
    const body =
      "Analysts expect Safaricom to raise its dividend.\n\nShares in Safaricom rose on the news.";
    const out = await injectInternalLinks(body, [], { max: 3, min: 0, pool: earlier, ai: false });
    expect(internalLinks(out.body)).toEqual(["Safaricom -> /news/safaricom-half-year-profit"]);
  });
});

describe("Local media outlets are named in the story, never hyperlinked", () => {
  it("A link to a local newspaper's report is removed and the outlet's name stays in the sentence", () => {
    const body =
      "The tender was cancelled in October, [Business Daily](https://www.businessdailyafrica.com/bd/economy/tender-cancelled-4821234) reported.";
    expect(reviewArticleBody(body).body).toContain("in October, Business Daily reported.");
    expect(reviewArticleBody(body).body).not.toContain("businessdailyafrica.com");
  });

  it("A link to a primary source such as the Central Bank of Kenya is kept", () => {
    const body =
      "The rate was held at 9.5 per cent, the [Central Bank of Kenya](https://www.centralbank.go.ke/press/mpc-statement-december-2026) said.";
    expect(reviewArticleBody(body).body).toContain(
      "(https://www.centralbank.go.ke/press/mpc-statement-december-2026)",
    );
  });

  it("A link to our own earlier story is kept", () => {
    const body =
      "The company reported [Safaricom's latest earnings](/news/safaricom-half-year-profit) in November.";
    expect(reviewArticleBody(body).body).toContain("(/news/safaricom-half-year-profit)");
  });
});

describe("Internal links sit on names or descriptive phrases, never on a stray word", () => {
  const related = [
    {
      slug: "environment-regulator-created",
      title: "A New Professional Gate: Kenya Creates Regulator for Environmental Practitioners",
      category: "african-economy",
      tags: [],
      published_at: "2026-12-03T08:00:00Z",
    },
    {
      slug: "business-delegation-germany",
      title: "Business Delegation Arrives as Germany's President Opens Kenya Investment Talks",
      category: "african-business",
      tags: [],
      published_at: "2026-12-04T08:00:00Z",
    },
  ];

  it("A common word that happens to appear in an earlier headline is not linked", async () => {
    const body = "Mobile money fees will fall from January, the regulator said on Friday.";
    const out = await injectInternalLinks(body, related, {
      max: 3,
      min: 0,
      pool: earlier,
      ai: false,
      lastResort: false,
    });
    expect(out.body).toBe(body);
  });

  it("A word inside a media outlet's name is not linked", async () => {
    const body = "The change was first reported by Business Daily on Thursday.";
    const out = await injectInternalLinks(body, related, {
      max: 3,
      min: 0,
      pool: earlier,
      ai: false,
      lastResort: false,
    });
    expect(out.body).toBe(body);
  });
});
