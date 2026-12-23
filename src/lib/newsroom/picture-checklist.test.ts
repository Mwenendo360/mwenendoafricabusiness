import { describe, expect, it } from "vitest";
import { checkPicturePost } from "./picture-checklist";

describe("Picture Post caption hashtags", () => {
  const check = (
    text: string,
    imageText = "NSE Share Trading Falls 96% While Bond Deals Jump 55%",
  ) =>
    checkPicturePost({
      imageText,
      headline: imageText,
      imageUrl: "https://example.com/story-card.webp",
      photoUrl: "https://example.com/trading.jpg",
      hasPhoto: true,
      text,
    });
  it("allows X hashtags after a complete caption and article link", () => {
    expect(
      check(
        "Share trading fell 96% last week while bond deals rose 55%.\n\nhttps://go.mwenendo.news/qvbc8\n\n#NSE #KenyaMarkets #Investing",
      ).pass,
    ).toBe(true);
  });
  it("still blocks genuinely unfinished captions before hashtags", () => {
    expect(
      check(
        "Share trading fell 96% last week while investors shifted their focus to\n\n#NSE",
      ).checks.find((c) => c.key === "complete")?.pass,
    ).toBe(false);
  });
  it("still blocks hashtags printed on the card headline", () => {
    expect(
      check(
        "Share trading fell 96% last week while bond deals rose 55%.",
        "NSE Share Trading Falls 96% While Bond Deals Jump 55% #NSE",
      ).checks.find((c) => c.key === "style")?.pass,
    ).toBe(false);
  });
});

describe("Picture Post resignation headlines", () => {
  it("accepts Resigns as an action verb without allowing a verbless headline", () => {
    const check = (imageText: string) =>
      checkPicturePost({
        imageText,
        headline: imageText,
        imageUrl: "https://example.com/story-card.webp",
        photoUrl: "https://example.com/huang.jpg",
        hasPhoto: true,
        text: "Nvidia has confirmed a leadership change, with its co-founder leaving the company’s top job.",
      });
    const result = check("Huang Resigns as Nvidia CEO as Affairs Controversy Rocks Chip Giant");
    expect(result.checks.find((c) => c.key === "headline")?.pass).toBe(true);
    expect(
      check("Nvidia Founder Jensen Huang Resigns as CEO After Affairs Controversy").checks.find(
        (c) => c.key === "headline",
      )?.pass,
    ).toBe(true);
    expect(
      check(
        "Nvidia Founder Jensen Huang at Company Headquarters After Affairs Controversy",
      ).checks.find((c) => c.key === "headline")?.pass,
    ).toBe(false);
  });
});
describe("Picture Post strap case changes", () => {
  const run = (imageText: string) =>
    checkPicturePost({
      imageText,
      headline: imageText,
      imageUrl: "https://example.com/story-card.webp",
      photoUrl: "https://example.com/ncba.jpg",
      hasPhoto: true,
      text: "NCBA is among the three largest additions to the MSCI Frontier Markets Index.",
    }).checks.find((c) => c.key === "complete");
  it("does not flag an acronym strap as shortened", () => {
    expect(
      run("Kenyan Lender NCBA Gains Global Notice With MSCI Frontier Markets Listing")?.pass,
    ).toBe(true);
  });
  it("does not flag an unknown acronym whose case is adjusted", () => {
    expect(
      run("Kenyan Lender ABCD Gains Global Notice With MSCI Frontier Markets Listing")?.pass,
    ).toBe(true);
  });
  it("still flags a strap that would really lose words", () => {
    expect(
      run(
        "Kenyan Lender NCBA Gains Global Notice With MSCI Frontier Markets Listing After Nedbank Takeover Of The Nairobi Bank",
      )?.pass,
    ).toBe(false);
  });
});
