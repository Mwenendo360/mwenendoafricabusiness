import { z } from "zod";
import type { McpConfig, ToolContext, ToolDefinition } from "./framework";
import { verifyFirebaseIdToken, type VerifiedFirebaseClaims } from "@/lib/firebase/id-token.server";
import { createFirestoreDbClient, runWithFirestoreDb } from "@/lib/firebase/db.server";
import { newsroomRoleOf } from "@/lib/newsroom/admin.server";

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

export const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID, X-MCP-Client, X-Requested-With",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate, Mcp-Protocol-Version",
};

type JsonRpcId = string | number | null;

type JsonRpcRequest = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
};

type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getRequestOrigin(request: Request): string {
  const url = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host") || url.host;
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const proto =
    forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : url.protocol.replace(/:$/, "") || "https";
  return `${proto}://${host}`;
}

const KNOWN_CLIENTS = new Set(["gemini", "chatgpt", "claude", "grok"]);

export function normalizeClientLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (/gemini|google-ai|aistudio|deepmind/i.test(lower)) return "gemini";
  if (/chatgpt|openai/i.test(lower)) return "chatgpt";
  if (/claude|anthropic/i.test(lower)) return "claude";
  if (/grok|x\.ai|xai/i.test(lower)) return "grok";
  const cleaned = lower
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || null;
}

function detectClientId(
  request: Request,
  rpcClientName?: string | null,
  claims?: VerifiedFirebaseClaims | null,
): string | null {
  const explicit =
    request.headers.get("x-mcp-client") ?? new URL(request.url).searchParams.get("client");
  if (explicit) {
    const label = normalizeClientLabel(explicit);
    if (label) return label;
  }

  if (rpcClientName) {
    const label = normalizeClientLabel(rpcClientName);
    if (label) return label;
  }

  const sessionId = request.headers.get("mcp-session-id");
  if (sessionId && sessionId.includes(".")) {
    const prefix = sessionId.split(".")[0];
    const label = normalizeClientLabel(prefix);
    if (label) return label;
  }

  const ua = request.headers.get("user-agent");
  const fromUa = normalizeClientLabel(ua);
  if (fromUa && KNOWN_CLIENTS.has(fromUa)) {
    return fromUa;
  }

  const azp = typeof claims?.["azp"] === "string" ? claims["azp"] : null;
  if (azp) {
    const label = normalizeClientLabel(azp);
    if (label && KNOWN_CLIENTS.has(label)) return label;
  }

  const referer = request.headers.get("referer") ?? request.headers.get("origin");
  if (referer) {
    const label = normalizeClientLabel(referer);
    if (label && KNOWN_CLIENTS.has(label)) return label;
  }

  return null;
}

function createSessionId(clientLabel: string | null): string {
  const uuid = crypto.randomUUID();
  return clientLabel ? `${clientLabel}.${uuid}` : uuid;
}

function toZodObject(inputSchema: ToolDefinition["inputSchema"]): z.ZodType {
  if (!inputSchema) return z.object({});
  if (inputSchema instanceof z.ZodType) return inputSchema;
  return z.object(inputSchema as z.ZodRawShape);
}

function sanitizeJsonSchemaNode(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(sanitizeJsonSchemaNode);
  }
  if (!isPlainObject(node)) return node;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(node)) {
    if (key === "$schema") continue;
    out[key] = sanitizeJsonSchemaNode(val);
  }

  const propNames = out["propertyNames"];
  const addProps = out["additionalProperties"];
  if (
    out["type"] === "object" &&
    isPlainObject(propNames) &&
    Array.isArray(propNames["enum"]) &&
    isPlainObject(addProps) &&
    !isPlainObject(out["properties"])
  ) {
    const props: Record<string, unknown> = {};
    for (const keyName of propNames["enum"]) {
      if (typeof keyName === "string") {
        props[keyName] = structuredClone(addProps);
      }
    }
    out["properties"] = props;
    out["additionalProperties"] = false;
    delete out["propertyNames"];
    delete out["required"];
  }

  return out;
}

export function toolInputJsonSchema(tool: ToolDefinition): Record<string, unknown> {
  const schema = toZodObject(tool.inputSchema);
  try {
    const raw = z.toJSONSchema(schema, {
      target: "draft-7",
      unrepresentable: "any",
      io: "input",
    });
    const sanitized = sanitizeJsonSchemaNode(raw);
    if (isPlainObject(sanitized)) {
      if (!sanitized["type"]) sanitized["type"] = "object";
      if (!sanitized["properties"] && sanitized["type"] === "object") {
        sanitized["properties"] = {};
      }
      return sanitized;
    }
  } catch {
    // Fallback below if any exotic schema cannot be serialized
  }
  return { type: "object", properties: {} };
}

function serializeTool(tool: ToolDefinition) {
  return {
    name: tool.name,
    ...(tool.title ? { title: tool.title } : {}),
    description: tool.description,
    inputSchema: toolInputJsonSchema(tool),
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
  };
}

function normalizeToolResult(result: unknown): {
  content: Array<Record<string, unknown>>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
} {
  if (isPlainObject(result) && Array.isArray(result["content"])) {
    return {
      content: result["content"] as Array<Record<string, unknown>>,
      ...(isPlainObject(result["structuredContent"])
        ? { structuredContent: result["structuredContent"] }
        : {}),
      ...(result["isError"] === true ? { isError: true } : {}),
    };
  }
  return {
    content: [
      {
        type: "text",
        text: typeof result === "string" ? result : JSON.stringify(result, null, 2),
      },
    ],
  };
}

function unauthorizedResponse(request: Request, reason: string, hadToken: boolean): Response {
  const origin = getRequestOrigin(request);
  const url = new URL(request.url);
  const resourcePath = url.pathname.replace(/^\/+/, "") || "mcp";
  const metaUrl = `${origin}/.well-known/oauth-protected-resource/${resourcePath}`;
  const challenge = hadToken
    ? `Bearer resource_metadata="${metaUrl}", error="invalid_token"`
    : `Bearer resource_metadata="${metaUrl}"`;

  return new Response(
    JSON.stringify({
      error: "unauthorized",
      error_description: reason,
    }),
    {
      status: 401,
      headers: {
        ...MCP_CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "WWW-Authenticate": challenge,
        "Cache-Control": "no-store",
      },
    },
  );
}

function jsonRpcErrorResponse(
  id: JsonRpcId,
  code: number,
  message: string,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      error: { code, message },
    }),
    {
      status,
      headers: {
        ...MCP_CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        ...extraHeaders,
      },
    },
  );
}

function prefersSseOnly(request: Request): boolean {
  const accept = (request.headers.get("accept") ?? "").toLowerCase();
  if (!accept) return false;
  return (
    accept.includes("text/event-stream") &&
    !accept.includes("application/json") &&
    !accept.includes("*/*")
  );
}

export async function handleMcpRequest(
  request: Request,
  config: McpConfig,
  options: { requireAuth?: boolean } = {},
): Promise<Response> {
  const requireAuth = options.requireAuth ?? Boolean(config.auth);
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
  }

  let verifiedClaims: VerifiedFirebaseClaims | null = null;
  let bearerToken: string | undefined;
  let userDb: ReturnType<typeof createFirestoreDbClient> | null = null;

  if (requireAuth) {
    const authHeader = request.headers.get("authorization") ?? "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const rawToken = match?.[1]?.trim();
    if (!rawToken) {
      return unauthorizedResponse(request, "Bearer access token is required.", false);
    }
    try {
      const claims = await verifyFirebaseIdToken(rawToken);
      if (claims.email_verified === false) {
        return unauthorizedResponse(request, "Verified email is required for MCP access.", true);
      }
      verifiedClaims = claims;
      bearerToken = rawToken;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid or expired Bearer token.";
      return unauthorizedResponse(request, msg, true);
    }

    userDb = createFirestoreDbClient({
      idToken: bearerToken,
      userId: verifiedClaims.sub,
      email: verifiedClaims.email ? String(verifiedClaims.email).toLowerCase() : null,
    });
    const role = await newsroomRoleOf(verifiedClaims.sub, verifiedClaims, userDb);
    if (!role) {
      return new Response(
        JSON.stringify({
          error: "forbidden",
          error_description: "Mwenendo Newsroom editor or writer permissions are required.",
        }),
        {
          status: 403,
          headers: {
            ...MCP_CORS_HEADERS,
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        },
      );
    }
  }

  if (method === "DELETE") {
    return new Response(null, {
      status: 204,
      headers: {
        ...MCP_CORS_HEADERS,
        "Cache-Control": "no-store",
      },
    });
  }

  if (method === "GET") {
    const accept = (request.headers.get("accept") ?? "").toLowerCase();
    if (accept.includes("text/event-stream")) {
      const sessionId =
        request.headers.get("mcp-session-id") ??
        createSessionId(detectClientId(request, null, verifiedClaims));
      let pingTimer: ReturnType<typeof setInterval> | null = null;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const enc = new TextEncoder();
          controller.enqueue(enc.encode(": connected\n\n"));
          pingTimer = setInterval(() => {
            try {
              controller.enqueue(enc.encode(": ping\n\n"));
            } catch {
              if (pingTimer) clearInterval(pingTimer);
            }
          }, 20_000);
          request.signal.addEventListener("abort", () => {
            if (pingTimer) clearInterval(pingTimer);
            try {
              controller.close();
            } catch {
              /* stream already closed */
            }
          });
        },
        cancel() {
          if (pingTimer) clearInterval(pingTimer);
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          ...MCP_CORS_HEADERS,
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "Mcp-Session-Id": sessionId,
        },
      });
    }

    return Response.json(
      {
        ok: true,
        name: config.name,
        title: config.title ?? config.name,
        version: config.version,
        transport: "streamable-http",
        authenticated: Boolean(verifiedClaims),
        tools: config.tools.length,
      },
      { headers: { ...MCP_CORS_HEADERS, "Cache-Control": "no-store" } },
    );
  }

  if (method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: {
        ...MCP_CORS_HEADERS,
        Allow: "GET, POST, DELETE, OPTIONS",
      },
    });
  }

  let parsedBody: unknown;
  try {
    parsedBody = await request.json();
  } catch {
    return jsonRpcErrorResponse(null, -32700, "Parse error: invalid JSON body", 400);
  }

  const isBatch = Array.isArray(parsedBody);
  const requests = (isBatch ? parsedBody : [parsedBody]) as unknown[];
  if (requests.length === 0) {
    return jsonRpcErrorResponse(null, -32600, "Invalid Request: empty batch", 400);
  }

  const toolsByName = new Map(config.tools.map((t) => [t.name, t]));
  let responseSessionId = request.headers.get("mcp-session-id") ?? undefined;
  let negotiatedProtocolVersion: string | undefined;

  if (!userDb && verifiedClaims && bearerToken) {
    userDb = createFirestoreDbClient({
      idToken: bearerToken,
      userId: verifiedClaims.sub,
      email: verifiedClaims.email ? String(verifiedClaims.email).toLowerCase() : null,
    });
  }

  const processOne = async (msg: unknown): Promise<JsonRpcResponse | null> => {
    if (!isPlainObject(msg) || typeof msg["method"] !== "string") {
      const id = isPlainObject(msg) && msg["id"] !== undefined ? (msg["id"] as JsonRpcId) : null;
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32600, message: "Invalid Request" },
      };
    }

    const rpc = msg as JsonRpcRequest;
    const hasId = rpc.id !== undefined;
    const rpcId: JsonRpcId = hasId ? (rpc.id ?? null) : null;
    const rpcMethod = rpc.method!;
    const params = isPlainObject(rpc.params) ? rpc.params : {};

    if (!hasId || rpcMethod.startsWith("notifications/")) {
      return null;
    }

    if (rpcMethod === "initialize") {
      const requestedVersion =
        typeof params["protocolVersion"] === "string" ? params["protocolVersion"] : undefined;
      negotiatedProtocolVersion =
        requestedVersion && SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
          ? requestedVersion
          : DEFAULT_PROTOCOL_VERSION;
      const clientInfo = isPlainObject(params["clientInfo"]) ? params["clientInfo"] : null;
      const rpcClientName =
        clientInfo && typeof clientInfo["name"] === "string" ? clientInfo["name"] : null;
      const detectedClient = detectClientId(request, rpcClientName, verifiedClaims);
      responseSessionId = createSessionId(detectedClient);

      return {
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          protocolVersion: negotiatedProtocolVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: config.name,
            ...(config.title ? { title: config.title } : {}),
            version: config.version,
          },
          ...(config.instructions ? { instructions: config.instructions } : {}),
        },
      };
    }

    if (rpcMethod === "ping") {
      return { jsonrpc: "2.0", id: rpcId, result: {} };
    }

    if (rpcMethod === "tools/list") {
      return {
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          tools: config.tools.map(serializeTool),
        },
      };
    }

    if (rpcMethod === "resources/list") {
      return { jsonrpc: "2.0", id: rpcId, result: { resources: [] } };
    }

    if (rpcMethod === "resources/templates/list") {
      return { jsonrpc: "2.0", id: rpcId, result: { resourceTemplates: [] } };
    }

    if (rpcMethod === "prompts/list") {
      return { jsonrpc: "2.0", id: rpcId, result: { prompts: [] } };
    }

    if (rpcMethod === "tools/call") {
      const toolName = typeof params["name"] === "string" ? params["name"] : "";
      const tool = toolsByName.get(toolName);
      if (!tool) {
        return {
          jsonrpc: "2.0",
          id: rpcId,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        };
      }

      const rawArgs = params["arguments"] === undefined ? {} : params["arguments"];
      if (!isPlainObject(rawArgs)) {
        return {
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            content: [{ type: "text", text: "Invalid arguments: expected a JSON object." }],
            isError: true,
          },
        };
      }

      const schema = toZodObject(tool.inputSchema);
      const validated = schema.safeParse(rawArgs);
      if (!validated.success) {
        const issues = validated.error.issues
          .map((i) => `${i.path.length ? i.path.join(".") : "input"}: ${i.message}`)
          .join("; ");
        return {
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            content: [{ type: "text", text: `Invalid tool arguments: ${issues}` }],
            isError: true,
          },
        };
      }

      const clientId = detectClientId(request, null, verifiedClaims);
      const ctx: ToolContext = {
        isAuthenticated: () => Boolean(verifiedClaims && bearerToken),
        getToken: () => bearerToken,
        getUserId: () => verifiedClaims?.sub,
        getClientId: () => clientId,
        userId: verifiedClaims?.sub,
        email: verifiedClaims?.email ? String(verifiedClaims.email).toLowerCase() : undefined,
      };

      try {
        const rawResult = userDb
          ? await runWithFirestoreDb(userDb, () => tool.handler(validated.data, ctx))
          : await tool.handler(validated.data, ctx);
        return {
          jsonrpc: "2.0",
          id: rpcId,
          result: normalizeToolResult(rawResult),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            content: [{ type: "text", text: `Tool error (${tool.name}): ${message}` }],
            isError: true,
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id: rpcId,
      error: { code: -32601, message: `Method not found: ${rpcMethod}` },
    };
  };

  const responses = (await Promise.all(requests.map(processOne))).filter(
    (r): r is JsonRpcResponse => r !== null,
  );

  const extraHeaders: Record<string, string> = {
    ...MCP_CORS_HEADERS,
    "Cache-Control": "no-store",
    ...(responseSessionId ? { "Mcp-Session-Id": responseSessionId } : {}),
    ...(negotiatedProtocolVersion ? { "Mcp-Protocol-Version": negotiatedProtocolVersion } : {}),
  };

  if (responses.length === 0) {
    return new Response(null, { status: 202, headers: extraHeaders });
  }

  const payload = isBatch ? responses : responses[0]!;
  if (prefersSseOnly(request)) {
    const body = `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
    return new Response(body, {
      status: 200,
      headers: {
        ...extraHeaders,
        "Content-Type": "text/event-stream; charset=utf-8",
      },
    });
  }

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      ...extraHeaders,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}
