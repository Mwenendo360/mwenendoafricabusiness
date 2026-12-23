import { describe, it, expect } from "vitest";
import { applyCrossLinks, crossLinkCandidates, nameLike } from "./cross-links";

const pool = [
  {
    slug: "nse-turnover-rises",
    title: "NSE Turnover Rises as Banks Rally",
    tags: ["NSE", "Kenyan banks", "Lending"],
  },
  {
    slug: "dangote-refinery-debut",
    title: "A Split Debut: Dangote Shares Fall in Lagos",
    tags: ["Dangote Refinery", "Aliko Dangote", "Africa"],
  },
  { slug: "safaricom-profit", title: "Safaricom Profit Climbs", tags: ["Safaricom", "Mining"] },
  { slug: "older-safaricom", title: "Safaricom Launches a New Tariff", tags: ["Safaricom"] },
];

const body = [
  "Lending by the largest banks rose sharply, the regulator said.",
  "## Safaricom and the NSE",
  "Shares in Safaricom led gains on the NSE, while [Aliko Dangote](https://example.com) watched.",
  '> "Safaricom is our anchor," a trader said.',
  "The offer from Dangote Refinery closed early. Analysts said Safaricom would follow.",
].join("\n\n");

describe("links to earlier coverage inside a story", () => {
  it("treats companies, institutions and people as names, not topic words in running text", () => {
    expect(nameLike("NSE")).toBe(true);
    expect(nameLike("Aliko Dangote")).toBe(true);
    expect(nameLike("Kenyan banks")).toBe(false);
    expect(nameLike("Kenya")).toBe(false);
    expect(nameLike("Nigeria")).toBe(false);
  });

  it("offers only names that appear in the story, newest story for each", () => {
    const found = crossLinkCandidates(body, pool);
    expect(found.map((l) => l.phrase)).toEqual(["Dangote Refinery", "Safaricom", "NSE"]);
    expect(found.find((l) => l.phrase === "Safaricom")?.slug).toBe("safaricom-profit");
  });

  it("links each name once and leaves headings, quotes and existing links alone", () => {
    const out = applyCrossLinks(body, crossLinkCandidates(body, pool));
    expect(out).toContain("## Safaricom and the NSE");
    expect(out).toContain('> "Safaricom is our anchor,"');
    expect(out).toContain("[Aliko Dangote](https://example.com)");
    expect(out).toContain(
      'Shares in [Safaricom](/news/safaricom-profit "Safaricom Profit Climbs")',
    );
    expect(out.match(/\]\(\/news\/safaricom-profit/g)).toHaveLength(1);
    expect(out).toContain("[Dangote Refinery](/news/dangote-refinery-debut");
    expect(out).toContain("[NSE](/news/nse-turnover-rises");
    expect(out.startsWith("Lending by the largest banks")).toBe(true);
  });

  it("adds at most three links and never a second link to a story the editor already linked", () => {
    const many = [
      { phrase: "Safaricom", slug: "a", title: "A" },
      { phrase: "NSE", slug: "b", title: "B" },
      { phrase: "Dangote Refinery", slug: "c", title: "C" },
      { phrase: "Analysts", slug: "d", title: "D" },
    ];
    expect((applyCrossLinks(body, many).match(/\]\(\/news\//g) ?? []).length).toBe(3);
    expect((applyCrossLinks(body, many, 2).match(/\]\(\/news\//g) ?? []).length).toBe(2);
    const linked = `${body}\n\nSee [our report](https://mwenendo.news/safaricom-profit).`;
    expect(
      applyCrossLinks(linked, [{ phrase: "Safaricom", slug: "safaricom-profit", title: "T" }]),
    ).toBe(linked);
  });
});
