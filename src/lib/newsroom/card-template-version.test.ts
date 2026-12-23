import { describe, expect, it } from "vitest";
import { CARD_TEMPLATE_VERSION, isCurrentComposedCard } from "./card-canvas";

describe("picture post template version gate", () => {
  it("accepts a card drawn with the current template", () => {
    expect(isCurrentComposedCard({ composed: true, templateVersion: CARD_TEMPLATE_VERSION })).toBe(
      true,
    );
  });
  it("rejects a finished card from an older template or a stale tab", () => {
    expect(isCurrentComposedCard({ composed: true })).toBe(false);
    expect(isCurrentComposedCard({ composed: true, templateVersion: 1 })).toBe(false);
  });
  it("rejects an undrawn card", () => {
    expect(isCurrentComposedCard({ composed: false, templateVersion: CARD_TEMPLATE_VERSION })).toBe(
      false,
    );
  });
});
