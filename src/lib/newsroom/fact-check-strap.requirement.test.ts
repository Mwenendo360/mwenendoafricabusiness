import { describe, expect, it } from "vitest";
import { checkPicturePost } from "./picture-checklist";
import { composeImageText } from "./autopost.server";

const caption =
  "Yvonne Okwara’s long absence from television fuelled claims that Citizen TV had pushed her out. Her reported explanation points to leave and illness requiring surgery, not punishment for tough interviews. Full story in comments.\n\nPhoto: Yvonne Okwara | Facebook";

const check = (imageText: string) =>
  checkPicturePost({
    imageText,
    headline: "True OR False? Fact-Checking Claims Yvonne Okwara Was Fired by Citizen TV",
    imageUrl: "https://example.com/story-card.png",
    photoUrl: "https://example.com/presenter.jpg",
    hasPhoto: true,
    text: caption,
  });

describe("Fact Check picture post headlines that open on a question are accepted as written", () => {
  it("An editor can clear a card reading True OR False? followed by the claim being checked", () => {
    const result = check(
      "True OR False? Fact-Checking Claims Yvonne Okwara Was Fired by Citizen TV",
    );
    expect(result.summary).toBe("Checklist 4/4 passed");
    expect(result.pass).toBe(true);
  });

  it("An editor can clear a short card that asks the question and then says Mwenendo fact-checked it", () => {
    const result = check("Was Yvonne Okwara Fired? Mwenendo Fact-Checked the Claims");
    expect(result.checks.filter((c) => !c.pass).map((c) => c.reason)).toEqual([]);
  });

  it("An editor can clear a fact check card that opens with Did", () => {
    const result = check("Did Citizen TV Fire Yvonne Okwara? Mwenendo Fact-Checked the Claims");
    expect(result.checks.find((c) => c.key === "headline")?.reason).toBeNull();
    expect(result.checks.find((c) => c.key === "complete")?.reason).toBeNull();
  });

  it("A new fact check picture post takes the article headline as its card headline, unchanged", () => {
    const headline = "True OR False? Fact-Checking Claims Yvonne Okwara Was Fired by Citizen TV";
    expect(composeImageText(null, "facebook", headline, undefined, "fact_check")).toBe(headline);
  });

  it("A fact check card headline the newsroom assistant supplies is kept as written", () => {
    const supplied = "Was Yvonne Okwara Fired? Mwenendo Fact-Checked the Claims";
    const pkg = { facebook: { text: "", image_text: supplied } };
    expect(
      composeImageText(
        pkg as never,
        "facebook",
        "FACT CHECK: Yvonne Okwara and Citizen TV",
        undefined,
        "fact_check",
      ),
    ).toBe(supplied);
  });

  it("An ordinary news card of eight words is still held for being too short", () => {
    const result = check("Citizen TV Names Yvonne Okwara to Senior Role");
    expect(result.checks.find((c) => c.key === "headline")?.pass).toBe(false);
  });

  it("An ordinary news card that opens with a question word is still held", () => {
    const result = check("Why Citizen TV Kept Yvonne Okwara Off Air for Several Months This Year");
    expect(result.checks.find((c) => c.key === "headline")?.pass).toBe(false);
  });
});
