import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  category: string;
  geographies: string[];
  published_at: string;
  status: string;
  title?: string;
  excerpt?: string;
  geo_scope?: string;
};
const state = vi.hoisted(() => ({ rows: [] as Row[], fail: false }));
vi.mock("@/lib/firebase/db.server", () => ({
  firestoreAdmin: {
    from: () => {
      let rows = [...state.rows];
      const q = {
        select: () => q,
        eq: (key: keyof Row, value: unknown) => {
          rows = rows.filter((r) => r[key] === value);
          return q;
        },
        neq: (key: keyof Row, value: unknown) => {
          rows = rows.filter((r) => r[key] !== value);
          return q;
        },
        gte: (_key: string, value: string) => {
          rows = rows.filter((r) => r.published_at >= value);
          return q;
        },
        lte: (_key: string, value: string) => {
          rows = rows.filter((r) => r.published_at <= value);
          return q;
        },
        order: () => q,
        range: (start: number, end: number) => {
          rows = rows.slice(start, end + 1);
          return q;
        },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => unknown) =>
          resolve({
            data: rows,
            count: rows.length,
            error: state.fail ? { message: "Unavailable" } : null,
          }),
      };
      return q;
    },
  },
}));
vi.mock("./pipeline.server", () => ({ loadSettings: async () => ({ config: {} }) }));
import { requirePublishable } from "./publish-guard.server";
import { resolveTaxonomy } from "./taxonomy-gate";

function story(id: string, category = "african-business", country = "kenya"): Row {
  return {
    id,
    category,
    geographies: [country],
    status: "published",
    published_at: new Date().toISOString(),
  };
}
function mix(ca = 0, other = 0, global = 0) {
  state.rows = Array.from({ length: 9 }, (_, i) =>
    story(
      `story-${i}`,
      i < ca ? "african-current-affairs" : "african-business",
      i < other ? "nigeria" : i < other + global ? "world" : "kenya",
    ),
  );
}
async function publish(category = "african-business", geographies = ["kenya"], postId?: string) {
  const taxonomy = resolveTaxonomy({ category, sectors: ["banking"] });
  return requirePublishable({
    slug: "a-valid-story",
    imageUrl: "https://images.example/cover.jpg",
    trustImage: true,
    enforceScore: true,
    ...(postId ? { postId } : {}),
    taxonomy,
    infoCardCount: 2,
    visualCount: 1,
    article: {
      ...taxonomy,
      geographies,
      title: "Treasury Sets New Loan Rules That Cut Costs for Small Businesses",
      excerpt:
        "Lower loan costs will leave small businesses with more money to pay wages and suppliers.",
      body: `The National Treasury said on 7 December 2026 that new loan rules would cut borrowing costs from 12% to 10%, helping small businesses in Kenya pay wages and suppliers. Its [published statement](https://treasury.go.ke/loan-rules) sets out the changes and the start date.

## Costs fall for borrowers
Compared with the previous year, the cost of a loan will be lower for firms that meet the new conditions. The Central Bank reported that 40 businesses had joined the trial, against 30 a year earlier. Small business owners will need to check their contracts before assuming that an existing loan qualifies for a lower rate.

## Why it matters
The reduction means borrowers can save money and pay less interest, leaving more available for jobs, stock and rent. Finance Minister Alex Morgan said the department would review the results before expanding the scheme. The change does not cancel existing debts or reduce the amount borrowed. It instead changes the cost of financing for eligible customers.

## What happens next
The next review is due in January 2027. Applications open next month and banks must explain the conditions to borrowers. Our [earlier coverage](https://mwenendo.news/business-loan-costs) sets out the background, while our [guide to borrowing](https://mwenendo.news/borrowing-guide) explains the charges that customers should compare.`,
    },
  });
}
beforeEach(() => {
  mix();
  state.fail = false;
});

describe("Current Affairs can make up no more than 40% of daily output", () => {
  it("The writer cannot exceed the Current Affairs cap when fewer than five stories have been published", async () => {
    state.rows = [story("first", "african-current-affairs"), story("second")];
    await expect(publish("african-current-affairs")).rejects.toThrow("40%");
  });
  it("The writer can publish a Current Affairs story that brings its share to exactly 40%", async () => {
    mix(3);
    await expect(publish("african-current-affairs")).resolves.toMatchObject({ ok: true });
  });
  it("The writer cannot publish a Current Affairs story that brings its share above 40%", async () => {
    mix(4);
    await expect(publish("african-current-affairs")).rejects.toThrow("40%");
  });
  it("The writer does not count the candidate twice when it already has a published row", async () => {
    mix(3);
    state.rows.push(story("candidate", "african-current-affairs"));
    await expect(publish("african-current-affairs", ["kenya"], "candidate")).resolves.toMatchObject(
      { ok: true },
    );
  });
  it("The writer excludes yesterday’s expired stories from today’s rolling output", async () => {
    mix(3);
    state.rows.push({
      ...story("expired", "african-current-affairs"),
      published_at: new Date(Date.now() - 25 * 3600_000).toISOString(),
    });
    await expect(publish("african-current-affairs")).resolves.toMatchObject({ ok: true });
  });
});

describe("Stories from other African countries can make up no more than 30% of daily output", () => {
  it("The writer can publish a Nigerian business story that brings other Africa to exactly 30%", async () => {
    mix(0, 2);
    await expect(publish("african-business", ["nigeria"])).resolves.toMatchObject({ ok: true });
  });
  it("The writer cannot publish a Nigerian business story that brings other Africa above 30%", async () => {
    mix(0, 3);
    await expect(publish("african-business", ["nigeria"])).rejects.toThrow("30%");
  });
  it("The writer counts a Nigerian Current Affairs story towards both caps", async () => {
    mix(4, 3);
    await expect(publish("african-current-affairs", ["nigeria"])).rejects.toThrow(/40%.*30%/);
  });
  it("The writer does not exempt a Nigerian story merely because Kenya is also mentioned", async () => {
    mix(0, 3);
    await expect(publish("african-business", ["nigeria", "kenya"])).rejects.toThrow("30%");
  });
});

describe("High-priority global stories can make up no more than 30% of daily output", () => {
  it("The writer can publish an eligible global story that brings global output to exactly 30%", async () => {
    mix(0, 0, 2);
    await expect(publish("african-markets", ["world"])).resolves.toMatchObject({ ok: true });
  });
  it("The writer cannot publish an eligible global story that brings global output above 30%", async () => {
    mix(0, 0, 3);
    await expect(publish("african-markets", ["world"])).rejects.toThrow("30%");
  });
});

describe("Kenyan business content has no daily output cap", () => {
  it("The writer can publish another Kenyan business story even when all output is Kenyan business", async () => {
    await expect(publish()).resolves.toMatchObject({ ok: true });
  });
  it("The writer can publish Kenyan business content when other coverage is already above its caps", async () => {
    mix(7, 7);
    await expect(publish()).resolves.toMatchObject({ ok: true });
  });
});
