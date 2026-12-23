import { describe, expect, it } from "vitest";
import {
  carryLinkLabels,
  clickPlatform,
  isAutomatedVisitor,
  readLinkLabels,
  summariseClicks,
} from "./link-labels";
import { tagSocialLink } from "./social-url";

const ARTICLE = "https://mwenendo.news/kenya-debt-story";
const PHONE =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36";

describe("social link labels", () => {
  it("labels a Facebook video link with its platform and post type", () => {
    const link = tagSocialLink("https://go.mwenendo.news/6AuzL", "facebook", "video");
    expect(readLinkLabels(link)).toEqual({ source: "facebook", medium: "social", kind: "video" });
  });

  it("leaves links to other websites unlabelled", () => {
    expect(tagSocialLink("https://example.com/a", "facebook", "picture")).toBe(
      "https://example.com/a",
    );
  });

  it("keeps the labels when a short link sends the reader to the article", () => {
    const clicked =
      "https://go.mwenendo.news/6AuzL?utm_source=linkedin&utm_medium=social&utm_campaign=picture";
    expect(carryLinkLabels(ARTICLE, clicked)).toBe(
      `${ARTICLE}?utm_source=linkedin&utm_medium=social&utm_campaign=picture`,
    );
  });

  it("drops anything on the short link that is not a plain label", () => {
    const clicked =
      "https://go.mwenendo.news/6AuzL?utm_source=%3Cscript%3E&next=https://evil.example&utm_campaign=video";
    expect(carryLinkLabels(ARTICLE, clicked)).toBe(`${ARTICLE}?utm_campaign=video`);
  });

  it("names the platform from the link label when the app passes no referring page", () => {
    expect(clickPlatform("x", null)).toBe("twitter");
    expect(clickPlatform("whatsapp", "")).toBe("whatsapp");
    expect(clickPlatform(null, "https://m.facebook.com/")).toBe("facebook");
    expect(clickPlatform(null, null)).toBeNull();
  });

  it("counts readers by platform and post type and leaves automated visits out", () => {
    const summary = summariseClicks([
      { platform: "facebook", post_kind: "picture", user_agent: PHONE },
      { platform: "facebook", post_kind: "picture", user_agent: PHONE },
      { platform: "facebook", post_kind: "video", user_agent: PHONE },
      { platform: null, post_kind: null, user_agent: "facebookexternalhit/1.1" },
      { platform: null, post_kind: null, user_agent: "Mozilla/5.0 (compatible; Googlebot/2.1)" },
      { platform: null, post_kind: null, user_agent: null },
    ]);
    expect(summary.readers).toBe(3);
    expect(summary.automated).toBe(3);
    expect(summary.rows[0]).toEqual({ platform: "facebook", kind: "picture", readers: 2 });
    expect(isAutomatedVisitor(PHONE)).toBe(false);
  });
});
