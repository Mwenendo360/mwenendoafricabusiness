import { describe, expect, it } from "vitest";
import { chartVideoForArticle } from "./market-listicle.server";

type Row = Record<string, unknown>;
/** A stand-in for the chart table that answers the filters the read uses. */
const charts = (all: Row[]) => ({
  from: () => {
    let rows = [...all];
    const q = {
      select: () => q,
      eq: (key: string, value: unknown) => {
        rows = rows.filter((r) => r[key] === value);
        return q;
      },
      neq: (key: string, value: unknown) => {
        rows = rows.filter((r) => r[key] !== value);
        return q;
      },
      not: (key: string, _op: string, value: unknown) => {
        rows = rows.filter((r) => (r[key] ?? null) !== value);
        return q;
      },
      order: () => {
        rows = [...rows].sort((a, b) =>
          String(b["updated_at"]).localeCompare(String(a["updated_at"])),
        );
        return q;
      },
      limit: (n: number) => {
        rows = rows.slice(0, n);
        return q;
      },
      then: (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null }),
    };
    return q;
  },
});
const ARTICLE = "article-1";
const chart = (more: Row = {}): Row => ({
  article_id: ARTICLE,
  title: "Africa’s largest economies",
  status: "cleared",
  video_url: "https://media.example/chart.mp4",
  poster_url: "https://media.example/chart.jpg",
  shape: "vertical",
  updated_at: "2026-12-05T10:00:00Z",
  ...more,
});

describe("A published chart listicle shows its chart video after the third paragraph", () => {
  it("The listicle of a cleared chart is given that chart's video, cover and shape", async () => {
    expect(await chartVideoForArticle(charts([chart()]), ARTICLE)).toEqual({
      url: "https://media.example/chart.mp4",
      poster: "https://media.example/chart.jpg",
      shape: "vertical",
      title: "Africa’s largest economies",
    });
  });

  it("The listicle of a chart already sent to the social pages still plays its video", async () => {
    expect(
      (await chartVideoForArticle(charts([chart({ status: "published" })]), ARTICLE))?.url,
    ).toBe("https://media.example/chart.mp4");
  });

  it("A chart changed since it was cleared gives its listicle no video until it is cleared again", async () => {
    expect(await chartVideoForArticle(charts([chart({ status: "draft" })]), ARTICLE)).toBeNull();
  });

  it("A story that was not written from a chart is given no chart video", async () => {
    expect(await chartVideoForArticle(charts([chart()]), "another-article")).toBeNull();
  });
});
