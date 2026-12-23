export type AlertResult = {
  status: "sent" | "skipped" | "failed";
  recipients: number;
  error?: string;
};

/** Email breaking alerts have been removed; keep a safe no-op export for callers. */
export async function sendBreakingEmail(_p: {
  id: string;
  title: string;
  slug: string;
  excerpt?: string | null;
}): Promise<AlertResult> {
  return {
    status: "skipped",
    recipients: 0,
    error: "Breaking email alerts removed",
  };
}
