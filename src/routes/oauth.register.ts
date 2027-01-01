import { createFileRoute } from "@tanstack/react-router";
import { handleOAuthRegister } from "@/lib/mcp/oauth.server";

export const Route = createFileRoute("/oauth/register")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleOAuthRegister(request),
      POST: async ({ request }) => handleOAuthRegister(request),
    },
  },
});
