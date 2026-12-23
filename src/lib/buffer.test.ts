import { describe, expect, it } from "vitest";
import { buildBufferPostInput } from "./buffer.server";

const base = {
  channelId: "c1",
  text: "Caption",
  imageUrl: "https://x/img.png",
  firstComment: "Full story here: https://go.mwenendo.news/a",
};

describe("Buffer failover format", () => {
  it("Facebook carries the link as the first comment with the card image", () => {
    const i: any = buildBufferPostInput({ ...base, platform: "facebook" });
    expect(i.metadata.facebook.firstComment).toBe(base.firstComment);
    expect(i.assets[0].image.url).toBe(base.imageUrl);
    expect(i.mode).toBe("shareNow");
  });
  it("LinkedIn carries the link as the first comment", () => {
    const i: any = buildBufferPostInput({ ...base, platform: "linkedin" });
    expect(i.metadata.linkedin.firstComment).toBe(base.firstComment);
  });
  it("X posts the link as a thread reply", () => {
    const i: any = buildBufferPostInput({ ...base, platform: "x" });
    expect(i.metadata.twitter.thread[1].text).toBe(base.firstComment);
  });
});

import { inlineLinkBody, isFirstCommentPlanError } from "./buffer.server";
describe("Buffer free-plan link fallback", () => {
  it("detects the paid-plan first comment refusal", () => {
    expect(
      isFirstCommentPlanError(
        "Invalid post: First comment requires a paid plan. Please upgrade to use this feature.",
      ),
    ).toBe(true);
    expect(isFirstCommentPlanError("Image could not be fetched")).toBe(false);
  });
  it("moves the link into the caption and drops the comments prompt", () => {
    const out = inlineLinkBody(
      "Treasury awards KSh 19B.\n\nFull story in comments.",
      "https://mwenendo.news/a",
    );
    expect(out).toBe("Treasury awards KSh 19B.\n\nFull story: https://mwenendo.news/a");
  });
});
