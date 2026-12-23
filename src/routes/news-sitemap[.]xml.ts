import { createFileRoute } from "@tanstack/react-router";
import { newsSitemapResponse } from "@/lib/feeds.server";

export const Route = createFileRoute("/news-sitemap.xml")({
  server: {
    handlers: {
      GET: async () => newsSitemapResponse(),
    },
  },
});
