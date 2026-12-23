import { describe, expect, it } from "vitest";
import { reviewEditorialStandards } from "./editorial-standards";
import { reviewArticleBody } from "./prepublish-review";
import { linkCounts } from "./structure-guard";

const SOURCE =
  "According to the [National Treasury](https://www.treasury.go.ke/budget), the allocation rose 12% this year.";
const story = (links: string) =>
  `${SOURCE}\n\nThe change follows months of pressure on county budgets, the ministry said in a statement.\n\n${links}`;

const linkCheck = (body: string) =>
  reviewEditorialStandards({
    title: "Treasury Raises County Allocation as Budget Pressure Builds in Kenya",
    body,
  }).checks.find((c) => c.id === "links");

describe("A link to an earlier Mwenendo story counts as an internal link, whichever Mwenendo address it uses", () => {
  it("A story linking to an earlier story on mwenendo.news is not held for a missing internal link", () => {
    const c = linkCheck(
      story(
        "Mwenendo reported on [Kenya's invitation to Miami](https://mwenendo.news/a-seat-at-the-table-trump-invites-kenya-to-miami-g20-summit) last week.",
      ),
    );
    expect(c?.ok).toBe(true);
    expect(c?.detail).toContain("1 internal link");
  });

  it("A story linking to an earlier story on the old mwenendo.today address still counts", () => {
    expect(
      linkCheck(
        story("See [the county budget row](https://www.mwenendo.today/news/county-budget-row)."),
      )?.ok,
    ).toBe(true);
  });

  it("A story linking with a site address that starts at the story name counts", () => {
    expect(linkCheck(story("See [the county budget row](/county-budget-row)."))?.ok).toBe(true);
  });

  it("A story whose only links go to other websites is still held for a missing internal link", () => {
    const c = linkCheck(story("See [the World Bank note](https://www.worldbank.org/kenya)."));
    expect(c?.ok).toBe(false);
    expect(c?.detail).toContain("internal link");
  });

  it("A website that merely contains our name in its address is not counted as ours", () => {
    expect(
      linkCheck(story("See [this page](https://notmwenendo.news.example.com/story)."))?.ok,
    ).toBe(false);
    expect(linkCounts("[a](https://example.com/?ref=mwenendo.news)").internal).toBe(0);
  });

  it("Two links to earlier stories on mwenendo.news satisfy the two internal links every story carries", () => {
    const r = reviewArticleBody(
      story(
        "Read [the Miami summit invitation](https://mwenendo.news/kenya-invited-to-miami) and [the county budget row](https://mwenendo.news/african-economy/county-budget-row).",
      ),
    );
    expect(r.issues.some((i) => i.code === "internal_links")).toBe(false);
  });

  it("A link to a picture or data address on our site is not counted as coverage", () => {
    expect(linkCounts("[img](https://mwenendo.news/api/public/news-image/abc)").internal).toBe(0);
  });
});
