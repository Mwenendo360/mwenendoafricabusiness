import { createFileRoute } from "@tanstack/react-router";
import { authServerMetadata } from "./oauth-authorization-server";

export const Route = createFileRoute("/.well-known/oauth-authorization-server/$")({
  server: {
    handlers: {
      OPTIONS: async () =>
        new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, OPTIONS",
          },
        }),
      GET: async () => authServerMetadata(),
    },
  },
});
