import { createFileRoute } from "@tanstack/react-router";
import { handleOAuthToken } from "@/lib/mcp/oauth.server";

export const Route = createFileRoute("/oauth/token")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleOAuthToken(request),
      POST: async ({ request }) => handleOAuthToken(request),
    },
  },
});
