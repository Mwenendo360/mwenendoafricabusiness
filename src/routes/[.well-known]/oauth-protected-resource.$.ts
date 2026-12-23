// RFC 9728 path-based discovery (e.g. /.well-known/oauth-protected-resource/mcp)
// pointing MCP clients to the native Firebase Auth issuer.
import { createFileRoute } from "@tanstack/react-router";
import firebaseConfig from "../../../firebase-applet-config.json";

const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
const ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

export const Route = createFileRoute("/.well-known/oauth-protected-resource/$")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      GET: async ({ request }) => {
        const host = request.headers.get("x-forwarded-host") ?? new URL(request.url).host;
        const proto = request.headers.get("x-forwarded-proto") ?? "https";
        return Response.json(
          {
            resource: `${proto}://${host}/mcp`,
            authorization_servers: [ISSUER],
            bearer_methods_supported: ["header"],
            resource_name: "Mwenendo Media",
          },
          { headers: { ...CORS, "Cache-Control": "public, max-age=300" } },
        );
      },
    },
  },
});
