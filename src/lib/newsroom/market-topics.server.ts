import { marketTopic, worldBankDataset, worldBankUrl } from "./market-topics";
import type { MarketDataset } from "./market-race";

/** Fetches a topic's figures from the World Bank's public data service. No key and no AI. */
export async function fetchMarketTopicData(topicId: string): Promise<MarketDataset> {
  const topic = marketTopic(topicId);
  if (!topic) throw new Error("That topic is not in the list.");
  const now = new Date();
  let payload: unknown;
  try {
    const res = await fetch(worldBankUrl(topic, now.getUTCFullYear()), {
      signal: AbortSignal.timeout(20_000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    payload = await res.json();
  } catch (e) {
    console.error("World Bank fetch failed", topic.indicator, e);
    throw new Error("The World Bank data service did not answer. Try again in a minute.");
  }
  return worldBankDataset(topic, payload, now.toISOString().slice(0, 10));
}
