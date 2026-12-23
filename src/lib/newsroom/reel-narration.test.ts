import { describe, expect, it } from "vitest";
import { DEFAULT_REEL_VOICE, REEL_VOICES, isReelVoice, narrationText } from "./reel-narration";

describe("narrator voice selection", () => {
  it.each(["fable", "nova", "shimmer", "ballad", "verse", "marin", "cedar"])(
    "accepts the additional %s voice",
    (voice) => {
      expect(REEL_VOICES.some((entry) => entry.id === voice)).toBe(true);
      expect(isReelVoice(voice)).toBe(true);
    },
  );
  it("keeps Onyx as the default and rejects unknown voices", () => {
    expect(DEFAULT_REEL_VOICE).toBe("onyx");
    expect(isReelVoice("unknown")).toBe(false);
  });
});

describe("narrator reading of slide explainers", () => {
  it("says Kenyan shilling amounts in words the ear follows", () => {
    expect(narrationText("EPRA has introduced an additional KSh 4.56 per unit.")).toBe(
      "EPRA has introduced an additional 4.56 Kenyan shillings per unit.",
    );
    expect(narrationText("The fund holds KSh 250M.")).toBe(
      "The fund holds 250 million Kenyan shillings.",
    );
  });
  it("says dollar amounts in words", () => {
    expect(narrationText("Trade reached $12T, up from US$451.85 million.")).toBe(
      "Trade reached 12 trillion US dollars, up from 451.85 million US dollars.",
    );
    expect(narrationText("KSh 1.29M ($10,000)")).toBe(
      "1.29 million Kenyan shillings (10,000 US dollars)",
    );
  });
  it("leaves ordinary sentences untouched", () => {
    expect(narrationText("More than 3.7 million customers have opted in.")).toBe(
      "More than 3.7 million customers have opted in.",
    );
  });
});
