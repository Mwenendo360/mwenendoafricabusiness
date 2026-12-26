import { describe, expect, it } from "vitest";
import { buildCitation, citationDate } from "./citation";

describe("citation", () => {
  it("credits Mwenendo with the date, headline and clean article link", () => {
    const c = buildCitation({
      title: "Kenya reconsiders $1 billion debt swap",
      slug: "kenya-reconsiders-debt-swap",
      publishedAt: "2026-11-20T09:00:00Z",
      author: "By Mwenendo",
    });
    expect(c.text).toBe(
      'Mwenendo (20 November 2026). "Kenya reconsiders $1 billion debt swap". https://mwenendoafrica.business/kenya-reconsiders-debt-swap',
    );
  });

  it("names a reporter and escapes the headline in the link code", () => {
    const c = buildCitation({
      title: 'Ruto & "the plan" <now>',
      slug: "s",
      publishedAt: null,
      author: "Jane Doe",
    });
    expect(c.text).toBe(
      'Jane Doe, Mwenendo. "Ruto & "the plan" <now>". https://mwenendoafrica.business/s',
    );
    expect(c.html).toBe(
      '<a href="https://mwenendoafrica.business/s">Ruto &amp; &quot;the plan&quot; &lt;now&gt;</a>, Jane Doe, Mwenendo',
    );
  });

  it("dates a late-evening UTC story by the Nairobi day", () => {
    expect(citationDate("2026-11-20T22:30:00Z")).toBe("21 November 2026");
  });
});
