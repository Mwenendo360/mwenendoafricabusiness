// Animated market charts on the social pages: what an editor clears and the
// words posted with it. Browser-safe, shared by the chart studio and the server.
import { z } from "zod";
import { marketDatasetSchema, marketYears } from "./market-race";
import { podcastCleared, type PodcastDelivery } from "./podcast-social";

export const MARKET_HASHTAG = "#MwenendoData";
export const marketChartSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().trim().min(3).max(100),
    metric: z.string().trim().min(1).max(100),
    sourceName: z.string().trim().min(1).max(120),
    shape: z.enum(["wide", "vertical", "square"]),
    top: z.union([z.literal(5), z.literal(10)]),
    start: z.number().int().min(1900).max(2200),
    end: z.number().int().min(1900).max(2200),
    seconds: z.number().int().min(10).max(180),
  })
  .refine((c) => c.start < c.end, "Select a valid start and end year.");
export type MarketChart = z.infer<typeof marketChartSchema>;

/** The words posted with a chart: its title, ranking and period, then what it measures and the source. Written without AI. */
export function marketCaption(
  chart: Pick<MarketChart, "title" | "metric" | "sourceName" | "top" | "start" | "end">,
): string {
  const source = (chart.sourceName.split("·")[0] ?? chart.sourceName).trim();
  // The first sentence stands on its own: the shortest pages keep only that one.
  return `${chart.title.trim().replace(/[.:]+$/, "")}: the top ${chart.top} ranked year by year, ${chart.start} to ${chart.end}.\n\n${chart.metric.trim()}, ${source} data.\n\n${MARKET_HASHTAG}`;
}

/** Everything needed to draw a chart again: its figures and its settings. Saved with the chart and in project files. */
export const marketProjectSchema = z
  .object({
    dataset: marketDatasetSchema,
    shape: z.enum(["wide", "vertical", "square"]),
    seconds: z.number().min(10).max(180),
    top: z.union([z.literal(5), z.literal(10)]),
    fps: z.union([z.literal(30), z.literal(60)]),
    start: z.number().int(),
    end: z.number().int(),
    sound: z.boolean().default(true),
    soundStyle: z.enum(["broadcast", "editorial", "pulse", "minimal"]).optional(),
    soundVolume: z.number().min(0).max(1).optional(),
  })
  .refine(
    (p) =>
      p.start < p.end &&
      marketYears(p.dataset).includes(p.start) &&
      marketYears(p.dataset).includes(p.end),
    "Select a valid start and end year.",
  );
export type MarketProject = z.infer<typeof marketProjectSchema>;

export type MarketStage = "draft" | "cleared" | "published";
/** One chart as the Animated Market Data card lists it. `saved` is false for a chart cleared before charts were kept, which cannot be reopened. */
export type MarketDeskChart = {
  id: string;
  title: string;
  stage: MarketStage;
  saved: boolean;
  ideaId: string | null;
  videoUrl: string | null;
  posterUrl: string | null;
  wide: boolean;
  updatedAt: string | null;
  publishedAt: string | null;
  airAt: string | null;
  social: PodcastDelivery[];
  repeat: { id: string; cadence: string; nextRunAt: string | null; paused: boolean } | null;
  /** The listicle written from this chart's figures, if any. */
  article: { id: string; title: string; slug: string; live: boolean } | null;
};

/**
 * Where a chart stands. A saved chart marked as changed waits for clearance again, whatever its
 * earlier posts say; otherwise one page reached means published, and every page cleared means cleared.
 */
export function marketStage(saved: string | null, pages: PodcastDelivery[]): MarketStage | null {
  if (saved === "draft") return "draft";
  if (pages.some((p) => p.state === "live")) return "published";
  if (podcastCleared(pages)) return "cleared";
  return saved ? "draft" : null;
}
