// What an editor sends when saving a chart's listicle, and the article as the card reads it. Browser-safe.
import { z } from "zod";

export const LISTICLE_PILLARS = [
  "african-business",
  "african-markets",
  "african-economy",
  "african-entrepreneurs",
  "african-billionaires",
  "african-current-affairs",
] as const;
export const listicleInputSchema = z.object({
  chart_id: z.string().uuid(),
  title: z.string().trim().min(10).max(200),
  excerpt: z.string().trim().min(1).max(1500),
  body: z.string().trim().min(200).max(60_000),
  category: z.enum(LISTICLE_PILLARS),
});
export type ListicleInput = z.infer<typeof listicleInputSchema>;
export type ChartArticle = {
  id: string;
  title: string;
  slug: string;
  status: string;
  excerpt: string;
  body: string;
  category: string;
  live: boolean;
};
