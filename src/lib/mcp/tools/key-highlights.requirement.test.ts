import { describe, expect, it } from "vitest";
import tool from "./check-house-style";

async function lint(excerpt: string, body?: string) {
  if (!tool.handler) throw new Error("House-style handler is missing");
  const result = await tool.handler(
    {
      headline: undefined,
      excerpt,
      body,
      content_type: undefined,
      source_urls: undefined,
    },
    { isAuthenticated: () => true } as Parameters<NonNullable<typeof tool.handler>>[1],
  );
  return result.content?.map((item) => (item.type === "text" ? item.text : "")).join("\n") ?? "";
}

describe("Story highlights remain one sentence of 12 to 18 words", () => {
  it("An editor can use a 12-word highlight", async () => {
    expect(
      await lint(
        "A new lending deal promises relief, but qualifying businesses face unanswered questions.",
      ),
    ).toBe("Compliant with the Editorial Guide checks.");
  });
  it("An editor can use an 18-word highlight", async () => {
    expect(
      await lint(
        "A new lending deal promises relief for businesses, but the conditions could decide who actually receives the money.",
      ),
    ).toBe("Compliant with the Editorial Guide checks.");
  });
  it("An editor is warned when a highlight contains 19 words", async () => {
    expect(
      await lint(
        "A new lending deal promises relief for businesses, but the conditions could decide who actually receives the money first.",
      ),
    ).toContain("19 words; keep each to one sentence of 12 to 18 words");
  });
  it("An editor is warned when a highlight contains 11 words", async () => {
    expect(
      await lint("A new lending deal promises relief, but businesses face unanswered questions."),
    ).toContain("only 11 words");
  });
  it("An editor has both sentences checked when entering two sentences on one line", async () => {
    expect(
      await lint(
        "Businesses face uncertainty. A new lending deal promises relief, but qualifying businesses face unanswered questions.",
      ),
    ).toContain("Key Highlight 1 has only 3 words");
  });
});

describe("Story highlights serve as hooks rather than repeating the story", () => {
  it("An editor is advised when a highlight repeats the opening paragraph", async () => {
    const hook =
      "A new lending deal promises relief, but qualifying businesses face unanswered questions.";
    expect(await lint(hook, hook)).toContain("Key Highlight 1 repeats the opening paragraph");
  });
  it("An editor can use a distinct factual hook without a repetition warning", async () => {
    expect(
      await lint(
        "A new lending deal promises relief, but qualifying businesses face unanswered questions.",
        "The bank announced a financing facility on Friday for importers and exporters.",
      ),
    ).not.toContain("repeats the opening paragraph");
  });
});
