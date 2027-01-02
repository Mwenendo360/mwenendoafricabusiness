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
  it("A story linking to an earlier story on mwenendoafrica.business is not held for a missing internal link", () => {
    const c = linkCheck(
      story(
        "Mwenendo reported on [Kenya's invitation to Miami](https://mwenendoafrica.business/a-seat-at-the-table-trump-invites-kenya-to-miami-g20-summit) last week.",
      ),
    );
    expect(c?.ok).toBe(true);
    expect(c?.detail).toContain("1 internal link");
  });

  it("A story linking to an earlier story on www.mwenendo.news still counts", () => {
    expect(
      linkCheck(
        story("See [the county budget row](https://www.mwenendo.news/news/county-budget-row)."),
      )?.ok,
    ).toBe(true);
  });

  it("A story linking with a site address that starts at the story name counts", () => {
    expect(linkCheck(story("See [the county budget row](/county-budget-row)."))?.ok).toBe(true);
  });

  it("A story whose only links go to other websites passes while internal links are optional", () => {
    const c = linkCheck(story("See [the World Bank note](https://www.worldbank.org/kenya)."));
    expect(c?.ok).toBe(true);
    expect(c?.detail).toContain("0 internal links");
  });

  it("A website that merely contains our name in its address is not counted as ours", () => {
    const c = linkCheck(
      story("See [this page](https://notmwenendoafrica.business.example.com/story)."),
    );
    expect(c?.detail).toContain("0 internal links");
    expect(linkCounts("[a](https://example.com/?ref=mwenendoafrica.business)").internal).toBe(0);
  });

  it("Two links to earlier stories on mwenendoafrica.business satisfy the two internal links every story carries", () => {
    const r = reviewArticleBody(
      story(
        "Read [the Miami summit invitation](https://mwenendoafrica.business/kenya-invited-to-miami) and [the county budget row](https://mwenendoafrica.business/african-economy/county-budget-row).",
      ),
    );
    expect(r.issues.some((i) => i.code === "internal_links")).toBe(false);
  });

  it("A link to a picture or data address on our site is not counted as coverage", () => {
    expect(
      linkCounts("[img](https://mwenendoafrica.business/api/public/news-image/abc)").internal,
    ).toBe(0);
  });
});
