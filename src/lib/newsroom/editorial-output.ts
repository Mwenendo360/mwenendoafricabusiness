import {
  COUNTRIES,
  detectPlaces,
  normalizePlaces,
  stripConversionNotes,
} from "@/lib/news-geography";

export const EDITORIAL_OUTPUT_DIRECTIVE =
  "Daily output mix: Kenyan business content has no cap. Current Affairs in general is capped at 40%; stories from other African countries at 30%; high-priority global (tier 1) stories at 30%. These are independent maximum shares of total published output, not targets: an overseas Current Affairs story counts towards both its topic and geography limits. Global tier 1 means high-priority global reporting, not a particular source outlet. Keep Kenya first and retain the direct livelihood, policy or business impact requirement.";

export const OUTPUT_CAPS = [
  { key: "currentAffairs", percent: 40, label: "Current Affairs" },
  { key: "otherAfrica", percent: 30, label: "Stories from other African countries" },
  { key: "global", percent: 30, label: "High-priority global stories" },
] as const;

export type OutputStory = {
  category?: string | null;
  geographies?: string[] | null;
  geo_scope?: string | null;
  title?: string | null;
  excerpt?: string | null;
  body?: string | null;
};

/** Use the principal geography, not an incidental country or legacy Kenya default. */
export function outputMembership(story: OutputStory) {
  const countries = new Set(COUNTRIES.map((c) => c.slug));
  const principal = (places: string[]) =>
    places.find((p) => countries.has(p) || p === "world") ?? (places.length ? "africa" : null);
  let geography = principal(normalizePlaces(story.geographies));
  if (!geography) {
    for (const text of [story.title, story.excerpt, story.body?.slice(0, 1500)]) {
      const detected = detectPlaces(stripConversionNotes(text ?? ""), 5);
      if (detected.length) {
        geography = principal(detected);
        break;
      }
    }
  }
  if (!geography && story.geo_scope && story.geo_scope !== "kenya") {
    geography = story.geo_scope === "global" ? "world" : "africa";
  }
  return {
    currentAffairs: story.category === "african-current-affairs",
    otherAfrica: !!geography && geography !== "kenya" && geography !== "world",
    global: geography === "world",
  };
}
