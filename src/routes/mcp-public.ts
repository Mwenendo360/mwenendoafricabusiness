import { createFileRoute } from "@tanstack/react-router";
import publicMcp from "@/lib/mcp-public";
import { handleMcpRequest } from "@/lib/mcp/server";

export const Route = createFileRoute("/mcp-public")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleMcpRequest(request, publicMcp, { requireAuth: false }),
      GET: async ({ request }) => handleMcpRequest(request, publicMcp, { requireAuth: false }),
      POST: async ({ request }) => handleMcpRequest(request, publicMcp, { requireAuth: false }),
      DELETE: async ({ request }) => handleMcpRequest(request, publicMcp, { requireAuth: false }),
    },
  },
});
