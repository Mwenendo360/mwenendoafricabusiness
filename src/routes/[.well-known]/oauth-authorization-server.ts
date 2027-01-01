// RFC 8414 authorization server metadata for Mwenendo's OAuth 2.1 + PKCE flow
// backed by Firebase Authentication (supports ChatGPT, Claude, Grok).
import { createFileRoute } from "@tanstack/react-router";
import { authorizationServerMetadata, OAUTH_CORS_HEADERS } from "@/lib/mcp/oauth.server";

export function authServerMetadata(request: Request) {
  return Response.json(authorizationServerMetadata(request), {
    headers: {
      ...OAUTH_CORS_HEADERS,
      "Cache-Control": "public, max-age=300",
    },
  });
}

export const Route = createFileRoute("/.well-known/oauth-authorization-server")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS }),
      GET: async ({ request }) => authServerMetadata(request),
    },
  },
});
