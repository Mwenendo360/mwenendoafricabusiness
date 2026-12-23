import { createFileRoute } from "@tanstack/react-router";
import { rssResponse } from "@/lib/feeds.server";

export const Route = createFileRoute("/rss.xml")({
  server: {
    handlers: {
      GET: async ({ request }) => rssResponse(request),
    },
  },
});
