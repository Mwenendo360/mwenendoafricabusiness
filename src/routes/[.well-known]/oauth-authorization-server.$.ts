import { createFileRoute } from "@tanstack/react-router";
import { OAUTH_CORS_HEADERS } from "@/lib/mcp/oauth.server";
import { authServerMetadata } from "./oauth-authorization-server";

export const Route = createFileRoute("/.well-known/oauth-authorization-server/$")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS }),
      GET: async ({ request }) => authServerMetadata(request),
    },
  },
});
