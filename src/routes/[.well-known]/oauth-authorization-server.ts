// RFC 8414 authorization server metadata for Firebase Authentication issuer, so
// MCP clients that probe the resource origin can discover OAuth / OIDC metadata.
import { createFileRoute } from "@tanstack/react-router";
import firebaseConfig from "../../../firebase-applet-config.json";

const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
const UPSTREAM = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}/.well-known/openid-configuration`;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

export async function authServerMetadata() {
  const res = await fetch(UPSTREAM, { headers: { Accept: "application/json" } });
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: {
      ...CORS,
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300",
    },
  });
}

export const Route = createFileRoute("/.well-known/oauth-authorization-server")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      GET: async () => authServerMetadata(),
    },
  },
});
