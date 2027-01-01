// RFC 9728 path-based discovery (e.g. /.well-known/oauth-protected-resource/mcp)
// pointing MCP clients to Mwenendo's OAuth 2.1 authorization server.
import { createFileRoute } from "@tanstack/react-router";
import { OAUTH_CORS_HEADERS, protectedResourceMetadata } from "@/lib/mcp/oauth.server";

export const Route = createFileRoute("/.well-known/oauth-protected-resource/$")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS }),
      GET: async ({ request, params }) =>
        Response.json(protectedResourceMetadata(request, params._splat || "mcp"), {
          headers: { ...OAUTH_CORS_HEADERS, "Cache-Control": "public, max-age=300" },
        }),
    },
  },
});
