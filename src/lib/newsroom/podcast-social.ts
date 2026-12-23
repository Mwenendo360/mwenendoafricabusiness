// Podcast episodes on the social pages: the caption, and what the queue says
// about where an episode stands. Browser-safe, shared by the desk and the server.
import { podcastFormat, type PodcastSpeaker } from "./podcast-script";

/** Statuses of a social post that has left the newsroom: it is never sent twice. */
export const PODCAST_POST_SENT = ["sending", "sent", "published", "scheduled"];

export type PodcastPostRow = {
  platform: string;
  status: string;
  approval_state?: string | null;
  permalink?: string | null;
  last_error?: string | null;
};
export type PodcastDelivery = {
  platform: string;
  label: string;
  state: "cleared" | "live" | "failed" | "held";
  permalink: string | null;
  error: string | null;
};

const NETWORK_LABEL: Record<string, string> = {
  facebook: "Facebook",
  twitter: "X",
  linkedin: "LinkedIn",
  youtube: "YouTube",
};
const names = (list: string[]) =>
  list.length <= 1
    ? (list[0] ?? "")
    : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

/** The words posted with an episode: its title, then who is talking. Written without AI. */
export function podcastCaption(title: string, format: string, speakers: PodcastSpeaker[]): string {
  const host = speakers.find((s) => s.seat === "host") ?? speakers[0];
  const others = speakers
    .filter((s) => s !== host)
    .map((s) => (s.title.trim() ? `${s.name}, ${s.title.trim()}` : s.name));
  const kind = podcastFormat(format).id;
  // A role title after the last name is closed with a comma before the sentence carries on.
  const guests = `${names(others)}${others[others.length - 1]?.includes(", ") ? "," : ""}`;
  const who = !host
    ? "A new conversation on the Mwenendo Podcast."
    : !others.length
      ? `${host.name} presents this episode of the Mwenendo Podcast.`
      : kind === "debate"
        ? `${host.name} chairs a debate between ${guests} on the Mwenendo Podcast.`
        : kind === "panel"
          ? `${host.name} leads a panel discussion with ${guests} on the Mwenendo Podcast.`
          : `${host.name} speaks to ${guests} on the Mwenendo Podcast.`;
  return `${title.trim()}\n\n${who}\n\n#MwenendoPodcast`;
}

/** Where an episode stands on each social page, one entry per page (the newest post wins). */
export function podcastDeliveries(rows: PodcastPostRow[]): PodcastDelivery[] {
  const seen = new Map<string, PodcastDelivery>();
  for (const row of rows) {
    if (seen.has(row.platform)) continue;
    const live = PODCAST_POST_SENT.includes(row.status);
    const waiting = row.status === "pending" && row.approval_state === "approved";
    const failed = row.status === "failed" && row.approval_state === "approved";
    seen.set(row.platform, {
      platform: row.platform,
      label: NETWORK_LABEL[row.platform] ?? row.platform,
      state: live ? "live" : waiting ? "cleared" : failed ? "failed" : "held",
      permalink: row.permalink ?? null,
      error: live || waiting ? null : (row.last_error ?? null),
    });
  }
  return [...seen.values()];
}

/** Cleared means an editor has cleared the episode and no page's post is held, expired or missing. */
export function podcastCleared(deliveries: PodcastDelivery[]): boolean {
  return deliveries.length > 0 && deliveries.every((d) => d.state !== "held");
}

/** Pages the episode has been cleared for but has not reached yet. */
export function podcastOutstanding(deliveries: PodcastDelivery[]): PodcastDelivery[] {
  return deliveries.filter((d) => d.state !== "live");
}
