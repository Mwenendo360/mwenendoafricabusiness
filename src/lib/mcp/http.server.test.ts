import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyFirebaseIdToken: vi.fn(),
  createFirestoreDbClient: vi.fn(() => ({ __mockDb: true })),
  runWithFirestoreDb: vi.fn((_db: unknown, fn: () => unknown) => fn()),
  newsroomRoleOf: vi.fn(),
  listArticles: vi.fn(async () => ({
    data: {
      page: 1,
      limit: 10,
      articles: [
        {
          id: "art-1",
          slug: "kenya-tbill-yields-ease",
          title: "Kenya Treasury Bill Yields Ease Across All Tenors This Week",
          url: "https://mwenendoafrica.business/kenya-tbill-yields-ease",
        },
      ],
    },
  })),
}));

vi.mock("@/lib/firebase/id-token.server", () => ({
  verifyFirebaseIdToken: mocks.verifyFirebaseIdToken,
}));

vi.mock("@/lib/firebase/db.server", () => ({
  createFirestoreDbClient: mocks.createFirestoreDbClient,
  runWithFirestoreDb: mocks.runWithFirestoreDb,
}));

vi.mock("@/lib/newsroom/admin.server", () => ({
  newsroomRoleOf: mocks.newsroomRoleOf,
}));

vi.mock("@/lib/public-api.server", () => ({
  listArticles: mocks.listArticles,
  getArticle: vi.fn(),
  trending: vi.fn(),
  dataFocus: vi.fn(),
  resolveCategory: vi.fn((c: string) => c),
}));

import newsroomMcp from "./index";
import publicMcp from "../mcp-public/index";
import { handleMcpRequest } from "./server";
import {
  authorizationServerMetadata,
  createAuthorizationCodeForUser,
  handleOAuthRegister,
  handleOAuthToken,
  protectedResourceMetadata,
} from "./oauth.server";

describe("MCP HTTP Server (/mcp & /mcp-public)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyFirebaseIdToken.mockResolvedValue({
      sub: "uid-editor-1",
      email: "mwenendo360@gmail.com",
      email_verified: true,
      aud: "mwenendoafricabusiness",
      iss: "https://securetoken.google.com/mwenendoafricabusiness",
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
    });
    mocks.newsroomRoleOf.mockResolvedValue("admin");
  });

  it("challenges unauthenticated /mcp requests with RFC 9728 WWW-Authenticate header", async () => {
    const req = new Request("https://mwenendoafrica.business/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    const res = await handleMcpRequest(req, newsroomMcp, { requireAuth: true });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(
      'Bearer resource_metadata="https://mwenendoafrica.business/.well-known/oauth-protected-resource/mcp"',
    );
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("rejects invalid Bearer tokens on /mcp with error=invalid_token", async () => {
    mocks.verifyFirebaseIdToken.mockRejectedValueOnce(new Error("Expired"));
    const req = new Request("https://mwenendoafrica.business/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer bad.jwt.token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const res = await handleMcpRequest(req, newsroomMcp, { requireAuth: true });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("rejects verified Firebase accounts without a newsroom role on /mcp with 403", async () => {
    mocks.newsroomRoleOf.mockResolvedValueOnce(null);
    const req = new Request("https://mwenendoafrica.business/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid.reader.jwt",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const res = await handleMcpRequest(req, newsroomMcp, { requireAuth: true });
    expect(res.status).toBe(403);
    const json = (await res.json()) as { error: string; error_description: string };
    expect(json.error).toBe("forbidden");
    expect(mocks.newsroomRoleOf).toHaveBeenCalledTimes(1);
  });

  it("serves /mcp-public without auth for initialize, tools/list, and tools/call", async () => {
    const initReq = new Request("https://mwenendoafrica.business/mcp-public", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          clientInfo: { name: "ChatGPT", version: "1.0" },
        },
      }),
    });
    const initRes = await handleMcpRequest(initReq, publicMcp, { requireAuth: false });
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get("mcp-session-id")).toMatch(/^chatgpt\./);
    const initJson = (await initRes.json()) as {
      result: { serverInfo: { name: string }; protocolVersion: string };
    };
    expect(initJson.result.serverInfo.name).toBe("mwenendo-news");
    expect(initJson.result.protocolVersion).toBe("2025-03-26");

    const listReq = new Request("https://mwenendoafrica.business/mcp-public", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const listRes = await handleMcpRequest(listReq, publicMcp, { requireAuth: false });
    const listJson = (await listRes.json()) as {
      result: { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> };
    };
    expect(listJson.result.tools).toHaveLength(6);
    for (const t of listJson.result.tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.inputSchema).not.toHaveProperty("$schema");
    }

    const callReq = new Request("https://mwenendoafrica.business/mcp-public", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "latest_news", arguments: { limit: 5 } },
      }),
    });
    const callRes = await handleMcpRequest(callReq, publicMcp, { requireAuth: false });
    expect(callRes.status).toBe(200);
    const callJson = (await callRes.json()) as {
      result: { structuredContent: { articles: unknown[] } };
    };
    expect(mocks.listArticles).toHaveBeenCalledWith(expect.objectContaining({ limit: 5 }));
    expect(callJson.result.structuredContent.articles).toHaveLength(1);
  });

  it("authenticates /mcp, serializes all 25 tools cleanly, and preserves client labels", async () => {
    const initRes = await handleMcpRequest(
      new Request("https://mwenendoafrica.business/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer header.payload.sig",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            clientInfo: { name: "claude-ai", version: "1.0" },
          },
        }),
      }),
      newsroomMcp,
      { requireAuth: true },
    );
    expect(initRes.status).toBe(200);
    const sessionId = initRes.headers.get("mcp-session-id");
    expect(sessionId).toMatch(/^claude\./);

    const listRes = await handleMcpRequest(
      new Request("https://mwenendoafrica.business/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer header.payload.sig",
          "Mcp-Session-Id": sessionId!,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      }),
      newsroomMcp,
      { requireAuth: true },
    );
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          inputSchema: Record<string, unknown>;
          annotations?: Record<string, unknown>;
        }>;
      };
    };
    expect(listJson.result.tools).toHaveLength(25);
    const reviewPic = listJson.result.tools.find((t) => t.name === "review_picture_post");
    expect(reviewPic).toBeDefined();
    const captionsProp = (reviewPic!.inputSchema.properties as Record<string, unknown>)[
      "captions"
    ] as {
      anyOf?: Array<{ required?: string[]; properties?: Record<string, unknown> }>;
    };
    const objVariant = captionsProp.anyOf?.find((v) => v.properties);
    expect(objVariant?.properties).toHaveProperty("twitter");
    expect(objVariant?.required).toBeUndefined();

    const getArticle = listJson.result.tools.find((t) => t.name === "get_article");
    const getArticleIdSchema = (getArticle!.inputSchema.properties as Record<string, unknown>)[
      "id"
    ] as Record<string, unknown>;
    expect(getArticleIdSchema.format).toBeUndefined();
    expect(getArticleIdSchema.pattern).toBe("^[a-zA-Z0-9_-]{1,128}$");

    const reviseArticle = listJson.result.tools.find((t) => t.name === "revise_article");
    const reviseIdSchema = (reviseArticle!.inputSchema.properties as Record<string, unknown>)[
      "id"
    ] as { anyOf?: Array<Record<string, unknown>> };
    expect(JSON.stringify(reviseIdSchema)).not.toContain('"format":"uuid"');
    expect(JSON.stringify(reviseIdSchema)).toContain("^[a-zA-Z0-9_-]{1,128}$");

    const suggestLeads = listJson.result.tools.find((t) => t.name === "suggest_leads");
    const suggestOpinions = listJson.result.tools.find((t) => t.name === "suggest_opinion_topics");
    expect(suggestLeads?.annotations?.readOnlyHint).toBe(false);
    expect(suggestOpinions?.annotations?.readOnlyHint).toBe(false);

    const callRes = await handleMcpRequest(
      new Request("https://mwenendoafrica.business/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer header.payload.sig",
          "Mcp-Session-Id": sessionId!,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "list_categories", arguments: {} },
        }),
      }),
      newsroomMcp,
      { requireAuth: true },
    );
    expect(callRes.status).toBe(200);
    expect(mocks.runWithFirestoreDb).toHaveBeenCalledTimes(1);
    const callJson = (await callRes.json()) as {
      result: { structuredContent: { categories: unknown[] } };
    };
    expect(callJson.result.structuredContent.categories).toHaveLength(6);
    expect(callJson.result.structuredContent.categories).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "african-business" })]),
    );
    expect(callJson.result.structuredContent.categories).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "general" })]),
    );
  });

  it("handles notifications/initialized with HTTP 202", async () => {
    const res = await handleMcpRequest(
      new Request("https://mwenendoafrica.business/mcp-public", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }),
      publicMcp,
      { requireAuth: false },
    );
    expect(res.status).toBe(202);
  });
});

describe("OAuth 2.1 + PKCE + DCR for ChatGPT, Claude & Grok", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyFirebaseIdToken.mockResolvedValue({
      sub: "uid-editor-1",
      email: "mwenendo360@gmail.com",
      email_verified: true,
      aud: "mwenendoafricabusiness",
      iss: "https://securetoken.google.com/mwenendoafricabusiness",
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
    });
    mocks.newsroomRoleOf.mockResolvedValue("admin");
  });

  it("publishes consistent RFC 9728 and RFC 8414 metadata", () => {
    const req = new Request(
      "https://mwenendoafrica.business/.well-known/oauth-protected-resource/mcp",
    );
    const resourceMeta = protectedResourceMetadata(req, "mcp");
    const authMeta = authorizationServerMetadata(req);
    expect(resourceMeta.resource).toBe("https://mwenendoafrica.business/mcp");
    expect(resourceMeta.resource_documentation).toBe("https://mwenendoafrica.business/mcp");
    expect(resourceMeta.authorization_servers).toEqual(["https://mwenendoafrica.business"]);
    expect(authMeta.authorization_endpoint).toBe("https://mwenendoafrica.business/oauth/authorize");
    expect(authMeta.token_endpoint).toBe("https://mwenendoafrica.business/oauth/token");
    expect(authMeta.registration_endpoint).toBe("https://mwenendoafrica.business/oauth/register");
    expect(authMeta.code_challenge_methods_supported).toEqual(["S256"]);
  });

  it("completes Dynamic Client Registration, PKCE authorization code exchange, and single-use check", async () => {
    const regRes = await handleOAuthRegister(
      new Request("https://mwenendoafrica.business/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "ChatGPT",
          redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
        }),
      }),
    );
    expect(regRes.status).toBe(201);
    const registered = (await regRes.json()) as { client_id: string };
    expect(registered.client_id).toMatch(/^chatgpt_/);

    const codeVerifier = "a".repeat(64);
    const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");

    const { code } = await createAuthorizationCodeForUser({
      idToken: "firebase.id.jwt",
      refreshToken: "firebase-refresh-tok",
      clientId: registered.client_id,
      redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
      codeChallenge,
      codeChallengeMethod: "S256",
      scope: "newsroom",
    });

    const badTokenRes = await handleOAuthToken(
      new Request("https://mwenendoafrica.business/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
          client_id: registered.client_id,
          code_verifier: "wrong-verifier-" + "x".repeat(40),
        }).toString(),
      }),
    );
    expect(badTokenRes.status).toBe(400);

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id_token: "fresh.firebase.jwt",
          refresh_token: "fresh-refresh-tok",
          expires_in: "3600",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const tokenRes = await handleOAuthToken(
      new Request("https://mwenendoafrica.business/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
          client_id: registered.client_id,
          code_verifier: codeVerifier,
        }).toString(),
      }),
    );
    expect(tokenRes.status).toBe(200);
    const tokJson = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
    };
    expect(tokJson.access_token).toBe("fresh.firebase.jwt");
    expect(tokJson.refresh_token).toMatch(/^mwr1\./);
    expect(tokJson.token_type).toBe("Bearer");

    const replayRes = await handleOAuthToken(
      new Request("https://mwenendoafrica.business/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
          client_id: registered.client_id,
          code_verifier: codeVerifier,
        }).toString(),
      }),
    );
    expect(replayRes.status).toBe(400);
    fetchSpy.mockRestore();
  });

  it("automatically generates an in-memory key in production when secret env vars are unset", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevOAuth = process.env.OAUTH_SECRET;
    const prevCron = process.env.CRON_SECRET;
    const prevGemini = process.env.GEMINI_API_KEY;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      process.env.NODE_ENV = "production";
      delete process.env.OAUTH_SECRET;
      delete process.env.CRON_SECRET;
      delete process.env.GEMINI_API_KEY;

      const codeVerifier = "b".repeat(64);
      const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
      const { code } = await createAuthorizationCodeForUser({
        idToken: "firebase.id.jwt",
        refreshToken: "firebase-refresh-tok",
        clientId: "chatgpt_test",
        redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
        codeChallenge,
        codeChallengeMethod: "S256",
      });
      expect(code).toMatch(/^mwc1\./);

      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id_token: "fresh.prod.jwt",
            refresh_token: "fresh-prod-refresh",
            expires_in: "3600",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

      const tokenRes = await handleOAuthToken(
        new Request("https://mwenendoafrica.business/oauth/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
            client_id: "chatgpt_test",
            code_verifier: codeVerifier,
          }).toString(),
        }),
      );
      expect(tokenRes.status).toBe(200);
      const tokJson = (await tokenRes.json()) as { access_token: string; refresh_token: string };
      expect(tokJson.access_token).toBe("fresh.prod.jwt");
      expect(tokJson.refresh_token).toMatch(/^mwr1\./);

      // A stale/corrupt wrapped refresh token must fail cleanly without calling Google's token API.
      fetchSpy.mockClear();
      const staleRes = await handleOAuthToken(
        new Request("https://mwenendoafrica.business/oauth/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: "mwr1.not-a-valid-sealed-payload",
          }).toString(),
        }),
      );
      expect(staleRes.status).toBe(400);
      const staleJson = (await staleRes.json()) as { error: string };
      expect(staleJson.error).toBe("invalid_grant");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevOAuth === undefined) delete process.env.OAUTH_SECRET;
      else process.env.OAUTH_SECRET = prevOAuth;
      if (prevCron === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCron;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
    }
  });
});
