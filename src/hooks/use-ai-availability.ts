import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getAiStatus, type AiStatus } from "@/lib/newsroom/ai-status.functions";

const OPTIMISTIC: AiStatus = { available: true, reason: "", status: 0, resumesAt: null };

/**
 * Tells a screen whether AI help can run right now. Manual newsroom work never
 * depends on this: only AI-powered buttons should consult it.
 */
export function useAiAvailability(): AiStatus {
  const fetchStatus = useServerFn(getAiStatus);
  const { data } = useQuery({
    queryKey: ["ai-status"],
    queryFn: () => fetchStatus({}),
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });
  return data ?? OPTIMISTIC;
}

/** One sentence explaining why an AI button is unavailable. */
export function aiPausedMessage(status: AiStatus): string {
  if (status.available) return "";
  return `${status.reason} Manual writing, editing, images, picture posts, link posts, review, scheduling and publishing all still work.`;
}
