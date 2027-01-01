import { createFileRoute } from "@tanstack/react-router";
import { OAUTH_CORS_HEADERS, protectedResourceMetadata } from "@/lib/mcp/oauth.server";

export const Route = createFileRoute("/.well-known/oauth-protected-resource")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS }),
      GET: async ({ request }) =>
        Response.json(protectedResourceMetadata(request, "mcp"), {
          headers: { ...OAUTH_CORS_HEADERS, "Cache-Control": "public, max-age=300" },
        }),
    },
  },
});
