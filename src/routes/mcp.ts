import { createFileRoute } from "@tanstack/react-router";
import newsroomMcp from "@/lib/mcp";
import { handleMcpRequest } from "@/lib/mcp/server";

export const Route = createFileRoute("/mcp")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => handleMcpRequest(request, newsroomMcp, { requireAuth: true }),
      GET: async ({ request }) => handleMcpRequest(request, newsroomMcp, { requireAuth: true }),
      POST: async ({ request }) => handleMcpRequest(request, newsroomMcp, { requireAuth: true }),
      DELETE: async ({ request }) => handleMcpRequest(request, newsroomMcp, { requireAuth: true }),
    },
  },
});
