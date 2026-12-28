import { describe, expect, it } from "vitest";
import { storyByline } from "./public-story";
import {
  cleanNewsMediaUrl,
  decodeNewsMediaKey,
  newsMediaUrl,
  shareImageUrl,
} from "./newsroom/media-url";

describe("storyByline", () => {
  it("credits house copy to the desk of its section", () => {
    expect(storyByline("Mwenendo", "african-markets")).toBe("Mwenendo Markets Desk");
    expect(storyByline("By Mwenendo Team", "african-economy")).toBe("Mwenendo Economy Desk");
    expect(storyByline(null, "general")).toBe("Mwenendo News Desk");
  });
  it("keeps a named writer", () => {
    expect(storyByline("By Amina Otieno", "african-markets")).toBe("Amina Otieno");
  });
});

describe("shareImageUrl", () => {
  it("sends our own SVG covers through the JPEG share address", () => {
    const key =
      "Z2VuZXJhdGVkLzkzZTZmOTg1LWEzMDYtNDVjMC1iYmM5LWIxMTFlYzM5ZjA5OS9zYXZlZC1jb3Zlci0xNzk0OTM0MTU3Mjk5LnN2Zw";
    expect(shareImageUrl(`https://mwenendoafrica.business/api/public/news-image/${key}`)).toEqual({
      url: `https://mwenendoafrica.business/api/public/share-image/${key}.jpg`,
      sized: true,
    });
  });
  it("uses an outside photograph as it is and refuses an outside SVG or a non-https link", () => {
    expect(shareImageUrl("https://example.com/a.jpg")).toEqual({
      url: "https://example.com/a.jpg",
      sized: false,
    });
    expect(shareImageUrl("https://example.com/a.svg")).toBeNull();
    expect(shareImageUrl("http://example.com/a.jpg")).toBeNull();
  });
});

describe("Firebase news-media URLs", () => {
  it("round-trips Firebase UID storage paths and rewrites Firebase Storage URLs cleanly", () => {
    const fbPath = "Z8k3M2pQ9vX1AbCdEfGhIjKlMnOp/podcast/portraits/p-123.png";
    const proxyUrl = newsMediaUrl(fbPath);
    const key = proxyUrl.split("/api/public/news-image/")[1]!;
    expect(decodeNewsMediaKey(key)).toBe(fbPath);

    const fbStorageUrl = `https://firebasestorage.googleapis.com/v0/b/gen-lang-client-0029694266.firebasestorage.app/o/${encodeURIComponent(fbPath)}?alt=media`;
    expect(cleanNewsMediaUrl(fbStorageUrl)).toBe(proxyUrl);

    const relativeProxy = `/api/public/news-image/${key}`;
    expect(cleanNewsMediaUrl(relativeProxy)).toBe(proxyUrl);
  });
});
