import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as aiFunctions from "@/lib/ai.functions";
import { toReadAloudScript } from "@/lib/video-script.functions";

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("AI writing tools and editorial guideline sync", () => {
  it("exports every AI RPC consumed by UI components", () => {
    const expected = [
      "aiSummarize",
      "aiTranslate",
      "aiProofread",
      "aiDraftPost",
      "aiRewriteSelection",
      "aiRewrite",
      "aiQA",
      "aiGenerateScript",
      "aiSpeakText",
    ] as const;

    for (const key of expected) {
      expect(aiFunctions[key]).toBeDefined();
    }
  });

  it("defaults aiProofread to British English and aligns aiTranslate contract with AIActionButton", () => {
    const aiSrc = read("src/lib/ai.functions.ts");
    const buttonSrc = read("src/components/ai/AIActionButton.tsx");

    expect(aiSrc).toMatch(/british:\s*z\.boolean\(\)\.default\(true\)/);
    expect(aiSrc).toContain("targetLang:");
    expect(aiSrc).toContain("targetLanguage:");
    expect(aiSrc).toContain("return { translation, translated: translation }");
    expect(buttonSrc).toContain("targetLang: language");
    expect(buttonSrc).not.toContain("targetLanguage:");
  });

  it("never instructs aiGenerateScript to emit stage-direction bracket cues", () => {
    const aiSrc = read("src/lib/ai.functions.ts");
    expect(aiSrc).toContain("VIDEO_SCRIPT_DIRECTIVE");
    expect(aiSrc).toContain("PODCAST_SCRIPT_DIRECTIVE");
    expect(aiSrc).toContain("NEVER include [VISUAL], [BEAT]");
    expect(aiSrc).not.toMatch(/(?<!NEVER\s)include\s+\[VISUAL\]/i);
  });

  it("cleans read-aloud video scripts without em dashes, stage cues, or American spelling", () => {
    const cleaned = toReadAloudScript(
      [
        "INTRO:",
        "1. Wanjiku: Today we analyze the program — in the town center [PAUSE] with favor.",
        "[VISUAL: Nairobi skyline]",
        "BODY: *smiles* Kamau: Markets stayed steady.",
        "OUTRO:",
        "Wanjiku: Thank you for watching.",
      ].join("\n"),
    );

    expect(cleaned).not.toContain("\u2014");
    expect(cleaned).not.toContain("[PAUSE]");
    expect(cleaned).not.toContain("[VISUAL:");
    expect(cleaned).not.toContain("*smiles*");
    expect(cleaned).not.toMatch(/^INTRO:/m);
    expect(cleaned).toMatch(/analyse/i);
    expect(cleaned).toMatch(/programme/i);
    expect(cleaned).toMatch(/centre/i);
    expect(cleaned).toMatch(/favour/i);
    expect(cleaned).toContain("Wanjiku:");
    expect(cleaned).toContain("Kamau:");
  });

  it("removes drifted editorial rules and deprecated Gemini model strings across AI writers", () => {
    const files = [
      "src/lib/ai.functions.ts",
      "src/lib/format-repair.functions.ts",
      "src/lib/story-cover-caption.functions.ts",
      "src/lib/video-script.functions.ts",
      "src/lib/post-pipeline.server.ts",
      "src/lib/newsroom/pipeline.server.ts",
      "src/lib/newsroom/paper-review.server.ts",
      "src/lib/news-stories.functions.ts",
      "src/lib/news-writing.functions.ts",
    ];

    const forbidden = [
      /question form,\s*four words or fewer/i,
      /MAX 4 WORDS/i,
      /AP-style/i,
      /\[link:/i,
      /\[image:/i,
      /google\/gemini-3\.8-flash/i,
      /google\/gemini-3\.1-pro-preview/i,
    ];

    for (const rel of files) {
      const content = read(rel);
      for (const pattern of forbidden) {
        expect(content, `${rel} matched forbidden pattern ${pattern}`).not.toMatch(pattern);
      }
    }
  });

  it("wires canonical compliance checks and clean /news/ URLs in news-stories.functions.ts", () => {
    const storiesSrc = read("src/lib/news-stories.functions.ts");

    expect(storiesSrc).toContain("PILLAR_SLUGS");
    expect(storiesSrc).toContain("headlineViolations");
    expect(storiesSrc).toContain("houseStyleViolations");
    expect(storiesSrc).toContain("checkStructure");
    expect(storiesSrc).toContain("/news/${slug}");
    expect(storiesSrc).not.toContain("/news/${story.id}");
  });

  it("uses the Interactions API and valid Gemini model aliases in gemini/server.ts", () => {
    const geminiSrc = read("src/lib/gemini/server.ts");
    expect(geminiSrc).toContain("interactions.create");
    expect(geminiSrc).toContain("GEMINI_MODELS");
  });
});
