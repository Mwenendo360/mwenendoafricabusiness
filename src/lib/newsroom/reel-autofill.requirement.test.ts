import { describe, expect, it } from "vitest";
import { explainerRepeatsHeadline } from "./card-motion";
import { scriptReadiness } from "./reel-script";

/** Whether the drafted lines can make a video under a headline of their own. */
const reelSlidesReadiness = (slides: Parameters<typeof scriptReadiness>[1]) =>
  scriptReadiness("Power bills climb again", slides);
import {
  acceptableSlide,
  autoReelSlides,
  dropCopiedHeadlines,
  fillMissingSlides,
} from "./reel-autofill";

const article = {
  headline: "Kenya Power Bills Rise After EPRA Adds KSh 4.56 Per Unit Charge",
  excerpt: [
    "EPRA has introduced an additional KSh 4.56 per unit, increasing electricity costs for consumers.",
    "The regulator says a weaker shilling and costlier fuel pushed up what power producers are paid.",
    "A home using 100 units a month will pay about KSh 456 more from the December bill.",
  ].join("\n"),
  body: [
    "## What changed?",
    "Kenya Power will apply the new charge to every bill issued from 1 December, [EPRA](https://www.epra.go.ke) said.",
    "Small businesses on the commercial tariff will see the largest increase in their monthly costs.",
    "Consumer groups have asked Parliament to review the pass-through formula before the next adjustment.",
  ].join("\n\n"),
};

describe("Reel slides fill in from the article and never overwrite the editor's own text", () => {
  it("A new reel opens with the hook, the development and the impact already written from the article", () => {
    const slides = autoReelSlides(article);
    expect(slides).toHaveLength(3);
    expect(slides[0]!.explainer).toBe(
      "EPRA has introduced an additional KSh 4.56 per unit, increasing electricity costs for consumers.",
    );
    expect(slides[2]!.explainer).toBe(
      "A home using 100 units a month will pay about KSh 456 more from the December bill.",
    );
    expect(reelSlidesReadiness(slides)).toBeNull();
  });
  it("An editor who adds a fourth and fifth slide gets them filled from the article body", () => {
    const slides = autoReelSlides({ ...article, count: 5 });
    expect(slides).toHaveLength(5);
    expect(slides[3]!.explainer).toBe(
      "Kenya Power will apply the new charge to every bill issued from 1 December, EPRA said.",
    );
    expect(reelSlidesReadiness(slides)).toBeNull();
  });
  it("A headline the editor typed is kept when the rest of the slide is filled in", () => {
    const mine = [
      { headline: "YOUR BILL JUST WENT UP", explainer: "" },
      { headline: "", explainer: "" },
      { headline: "", explainer: "" },
    ];
    const filled = fillMissingSlides(mine, autoReelSlides(article));
    expect(filled[0]!.headline).toBe("YOUR BILL JUST WENT UP");
    expect(filled[0]!.explainer).toBe(
      "EPRA has introduced an additional KSh 4.56 per unit, increasing electricity costs for consumers.",
    );
  });
  it("An explainer the editor typed is kept when the AI tool writes the missing parts", () => {
    const mine = [
      { headline: "", explainer: "Power now costs KSh 4.56 more per unit." },
      { headline: "", explainer: "" },
      { headline: "", explainer: "" },
    ];
    const ai = [
      { headline: "POWER BILL SHOCKER", explainer: "A different sentence from the AI tool." },
      {
        headline: "WHY THE CHARGE WENT UP",
        explainer: "The regulator blames a weaker shilling and costlier fuel.",
      },
      {
        headline: "WHAT HOUSEHOLDS PAY NOW",
        explainer: "A typical home pays about KSh 456 more each month.",
      },
    ];
    const filled = fillMissingSlides(mine, ai);
    expect(filled[0]).toEqual({
      headline: "POWER BILL SHOCKER",
      explainer: "Power now costs KSh 4.56 more per unit.",
    });
    expect(filled[1]).toEqual(ai[1]);
  });
  it("An article with only one usable sentence leaves the other slides empty for the editor", () => {
    const slides = autoReelSlides({
      headline: article.headline,
      excerpt:
        "EPRA has introduced an additional KSh 4.56 per unit, increasing electricity costs for consumers.",
      body: "",
    });
    expect(slides[1]).toEqual({ headline: "", explainer: "" });
    expect(reelSlidesReadiness(slides)).toMatch(/at least 3 beats/);
  });
  it("A sentence too long for two lines is cut at a clause, never mid-thought", () => {
    const long =
      "EPRA has raised the fuel cost charge on every electricity bill, a move the agency says was forced by a weaker shilling and more expensive thermal power bought during the dry months.";
    const slides = autoReelSlides({ headline: article.headline, excerpt: long, body: "" });
    expect(slides[0]!.explainer).toBe(
      "EPRA has raised the fuel cost charge on every electricity bill.",
    );
  });
  it("A sentence that retells an earlier slide's point is skipped for the next new point", () => {
    const slides = autoReelSlides({
      headline: "Nairobi Bourse Pulls In A Record Crowd",
      excerpt: "Kenya's share market is attracting new names at speed.",
      body: "Kenya's share market is drawing in thousands of new investors.\n\nOfficial figures show individual Kenyans hold only a small slice of listed shares.",
    });
    expect(slides[1]!.explainer).toBe(
      "Official figures show individual Kenyans hold only a small slice of listed shares.",
    );
  });
  it("A sentence that only makes sense after the one before it is never used on a slide", () => {
    const slides = autoReelSlides({
      headline: "Nairobi Bourse Pulls In A Record Crowd",
      excerpt: "Kenya's share market is attracting new names at speed.",
      body: "That was an increase of 333,043 accounts over nine months.\n\nOfficial figures show individual Kenyans hold only a small slice of listed shares.",
    });
    expect(slides[1]!.explainer).toBe(
      "Official figures show individual Kenyans hold only a small slice of listed shares.",
    );
  });
  it("An AI slide with a nine-word headline is thrown away", () => {
    expect(
      acceptableSlide({
        headline: "Kenya power regulator announces a brand new additional charge",
        explainer: "Bills rise from December.",
      }),
    ).toBeNull();
  });
  it("An AI slide with an explainer longer than two lines is thrown away", () => {
    const explainer = `${article.excerpt.replace(/\n/g, " ")}`;
    expect(acceptableSlide({ headline: "POWER BILL SHOCKER", explainer })).toBeNull();
  });
});

const others = [
  {
    headline: "THE REASON BEHIND IT",
    explainer:
      "The regulator says a weaker shilling and costlier fuel pushed up what power producers are paid.",
  },
  {
    headline: "THE EFFECT ON YOUR POCKET",
    explainer: "A home using 100 units a month will pay about KSh 456 more from the December bill.",
  },
];

describe("A slide's explainer adds to its headline instead of repeating it", () => {
  it("An editor whose explainer gives the figure behind a catchy headline can make the video", () => {
    const fresh = {
      headline: "KENYA'S POWER BILL SHOCKER",
      explainer:
        "EPRA has introduced an additional KSh 4.56 per unit, increasing electricity costs for consumers.",
    };
    expect(reelSlidesReadiness([fresh, ...others])).toBeNull();
  });
  it("A slide filled from the article never uses the opening words of its explainer as its headline", () => {
    const slides = autoReelSlides({ ...article, count: 5 });
    for (const slide of slides) {
      expect(slide.headline).not.toBe("");
      expect(slide.explainer.toUpperCase().startsWith(slide.headline)).toBe(false);
      expect(explainerRepeatsHeadline(slide.headline, slide.explainer)).toBe(false);
    }
    expect(new Set(slides.map((s) => s.headline)).size).toBe(5);
  });
  it("A Key Highlight that overlaps the card headline keeps its slide and gets a distinct title", () => {
    const slides = autoReelSlides({
      headline: "Kenya Share Market Draws New Investors",
      excerpt:
        "Kenya's share market is drawing new investors at speed.\nOfficial figures show individual Kenyans hold only a small slice of listed shares.",
      body: "",
    });
    expect(slides[0]?.explainer).toBe("Kenya's share market is drawing new investors at speed.");
    expect(explainerRepeatsHeadline(slides[0]?.headline ?? "", slides[0]?.explainer ?? "")).toBe(
      false,
    );
    expect(slides[1]?.explainer).toBe(
      "Official figures show individual Kenyans hold only a small slice of listed shares.",
    );
  });
  it("An AI slide whose explainer restates its headline is thrown away", () => {
    expect(
      acceptableSlide({
        headline: "EPRA RAISES POWER CHARGE",
        explainer: "EPRA has raised the power charge for consumers.",
      }),
    ).toBeNull();
  });
  it("An AI slide whose explainer adds the cause behind its headline is kept", () => {
    expect(
      acceptableSlide({
        headline: "EPRA RAISES POWER CHARGE",
        explainer: "A weaker shilling and costlier fuel pushed up what producers are paid.",
      }),
    ).not.toBeNull();
  });
  it("A saved slide whose headline was copied from its explainer gets a new headline when refilled", () => {
    const saved = [
      {
        headline: "KENYA POWER BILLS RISE",
        explainer:
          "EPRA has introduced an additional KSh 4.56 per unit, increasing electricity costs for consumers.",
      },
      {
        headline: "THE REGULATOR SAYS A WEAKER SHILLING",
        explainer:
          "The regulator says a weaker shilling and costlier fuel pushed up what power producers are paid.",
      },
      {
        headline: "YOUR DECEMBER BILL",
        explainer:
          "A home using 100 units a month will pay about KSh 456 more from the December bill.",
      },
    ];
    const filled = fillMissingSlides(dropCopiedHeadlines(saved), autoReelSlides(article));
    expect(filled[1]!.explainer).toBe(saved[1]!.explainer);
    expect(filled[1]!.headline).not.toBe("");
    expect(explainerRepeatsHeadline(filled[1]!.headline, filled[1]!.explainer)).toBe(false);
    expect(filled[2]!.headline).toBe("YOUR DECEMBER BILL");
  });
});
