import { describe, expect, it } from "vitest";
import { formatArticleBody, splitLongParagraph } from "./format";
import { repairArticleLinks } from "./format-repair";

const paragraph =
  "Fifty-eight startups raised $582.81 million in the three months to September, about KSh 75.18 billion. The FINCA cheques are small beside that. They are also a different instrument. A venture round prices a company and dilutes the founders. A prize does not. For a farmer waiting on a cooperative payment, KSh 12.90 million is a float, not a change in the price of maize. For a fisher, it is ice, fuel and a buyer. The test is whether the money is still there in a year, after the sales desk is hired.";

describe("article sentence formatting", () => {
  it("keeps decimals and their sentences intact when splitting long paragraphs", () => {
    const parts = splitLongParagraph(paragraph);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join(" ")).toBe(paragraph);
    expect(
      parts.some((part) =>
        part.includes("KSh 12.90 million is a float, not a change in the price of maize."),
      ),
    ).toBe(true);
    expect(parts.some((part) => /\d\.$/.test(part))).toBe(false);
  });

  it("repairs already-split currency figures through the existing rendering path", () => {
    const broken = paragraph.replace("KSh 12.90", "KSh 12.\n\n90");
    const repaired = repairArticleLinks(broken);
    expect(repaired).toContain("KSh 12.90 million");
    expect(repaired).not.toMatch(/12\.\s+90/);
    expect(repairArticleLinks(repaired)).toBe(repaired);
  });

  it("preserves genuine paragraph boundaries and numbered lists", () => {
    const body =
      "The reporting year ended in 2026.\n\n90 firms took part.\n\n1. First item\n2. Second item";
    expect(formatArticleBody(body)).toBe(`${body}\n`);
  });

  it("does not split abbreviations or percentage decimals", () => {
    const sentence =
      "Dr. Njogu said inflation was 8.75 per cent and the outlook had improved for farmers throughout the region.";
    const body = `${"A complete sentence about the grant and its implications. ".repeat(8)}${sentence}`;
    expect(splitLongParagraph(body).some((part) => part.includes(sentence))).toBe(true);
  });
});
