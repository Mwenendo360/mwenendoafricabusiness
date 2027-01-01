import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import firebaseConfig from "../../../firebase-applet-config.json";
import { verifyFirebaseIdToken } from "@/lib/firebase/id-token.server";
import { createFirestoreDbClient } from "@/lib/firebase/db.server";
import { newsroomRoleOf } from "@/lib/newsroom/admin.server";
import { ADMIN_EMAIL } from "@/lib/firebase/env.server";

export const OAUTH_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
};

type RegisteredClient = {
  client_id: string;
  client_name: string;
  client_slug: string;
  redirect_uris: string[];
  created_at: number;
};

type AuthCodePayload = {
  v: 1;
  jti: string;
  uid: string;
  email: string;
  idToken: string;
  refreshToken: string;
  clientId: string;
  clientSlug: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  exp: number;
};

type RefreshTokenPayload = {
  v: 1;
  rt: string;
  client: string;
};

const REGISTERED_CLIENTS = new Map<string, RegisteredClient>();
const CONSUMED_AUTH_CODES = new Map<string, number>();

const CODE_TTL_MS = 5 * 60 * 1000;

let ephemeralProcessKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const seed =
    process.env["OAUTH_SECRET"]?.trim() ||
    process.env["CRON_SECRET"]?.trim() ||
    process.env["GEMINI_API_KEY"]?.trim();
  if (seed) {
    return createHash("sha256").update(seed).digest();
  }
  // Automatically generate an in-memory CSPRNG key when no secret env var is configured.
  // Refresh tokens issued under this key remain valid until the server process restarts.
  ephemeralProcessKey ??= randomBytes(32);
  return ephemeralProcessKey;
}

function sealJson(payload: unknown): string {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plain = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

function unsealJson<T>(token: string): T | null {
  try {
    const raw = Buffer.from(token, "base64url");
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const key = getEncryptionKey();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plain.toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function getOAuthOrigin(request: Request): string {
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

export function inferClientSlug(
  clientName?: string | null,
  redirectUri?: string | null,
  clientId?: string | null,
): string {
  const combined = `${clientName ?? ""} ${redirectUri ?? ""} ${clientId ?? ""}`.toLowerCase();
  if (/gemini|google-ai|aistudio|deepmind/i.test(combined)) return "gemini";
  if (/chatgpt|openai/i.test(combined)) return "chatgpt";
  if (/claude|anthropic/i.test(combined)) return "claude";
  if (/grok|x\.ai|xai/i.test(combined)) return "grok";
  const prefix = (clientId ?? "").split("_")[0] ?? "";
  if (prefix && /^[a-z0-9-]{2,20}$/.test(prefix) && prefix !== "mw") return prefix;
  return "mcp";
}

export function isValidRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.hash) return false;
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "[::1]")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function protectedResourceMetadata(request: Request, resourcePath = "mcp") {
  const origin = getOAuthOrigin(request);
  const cleanPath = resourcePath.replace(/^\/+/, "") || "mcp";
  return {
    resource: `${origin}/${cleanPath}`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: ["newsroom", "openid", "email", "profile"],
    resource_name: "Mwenendo Media",
    resource_documentation: `${origin}/mcp`,
  };
}

export function authorizationServerMetadata(request: Request) {
  const origin = getOAuthOrigin(request);
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    jwks_uri:
      "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: ["newsroom", "openid", "email", "profile"],
    service_documentation: `${origin}/mcp`,
  };
}

export async function handleOAuthRegister(request: Request): Promise<Response> {
  if (request.method.toUpperCase() === "OPTIONS") {
    return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
  }
  if (request.method.toUpperCase() !== "POST") {
    return Response.json(
      { error: "invalid_request", error_description: "POST required" },
      { status: 405, headers: OAUTH_CORS_HEADERS },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json(
      { error: "invalid_client_metadata", error_description: "Invalid JSON body" },
      { status: 400, headers: OAUTH_CORS_HEADERS },
    );
  }

  const rawRedirects = Array.isArray(body["redirect_uris"]) ? body["redirect_uris"] : [];
  const redirectUris = rawRedirects
    .filter((u): u is string => typeof u === "string")
    .map((u) => u.trim())
    .filter(isValidRedirectUri);

  if (redirectUris.length === 0) {
    return Response.json(
      {
        error: "invalid_redirect_uri",
        error_description: "At least one valid HTTPS (or localhost HTTP) redirect_uri is required.",
      },
      { status: 400, headers: OAUTH_CORS_HEADERS },
    );
  }

  const clientName =
    typeof body["client_name"] === "string" && body["client_name"].trim()
      ? body["client_name"].trim().slice(0, 120)
      : "MCP Client";
  const clientSlug = inferClientSlug(clientName, redirectUris[0], null);
  const clientId = `${clientSlug}_${randomBytes(12).toString("hex")}`;

  const record: RegisteredClient = {
    client_id: clientId,
    client_name: clientName,
    client_slug: clientSlug,
    redirect_uris: redirectUris,
    created_at: Math.floor(Date.now() / 1000),
  };
  REGISTERED_CLIENTS.set(clientId, record);

  return Response.json(
    {
      client_id: record.client_id,
      client_name: record.client_name,
      redirect_uris: record.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_id_issued_at: record.created_at,
    },
    {
      status: 201,
      headers: {
        ...OAUTH_CORS_HEADERS,
        "Cache-Control": "no-store",
      },
    },
  );
}

export async function createAuthorizationCodeForUser(input: {
  idToken: string;
  refreshToken: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope?: string;
}): Promise<{ code: string; email: string; uid: string; role: string }> {
  if (!isValidRedirectUri(input.redirectUri)) {
    throw new Error("Invalid redirect_uri");
  }
  if (input.codeChallengeMethod !== "S256" || !input.codeChallenge) {
    throw new Error("PKCE code_challenge with method S256 is required");
  }

  const registered = REGISTERED_CLIENTS.get(input.clientId);
  if (registered && !registered.redirect_uris.includes(input.redirectUri)) {
    throw new Error("redirect_uri does not match the registered client");
  }

  const verified = await verifyFirebaseIdToken(input.idToken);
  if (!verified.email_verified) {
    throw new Error("Verified email is required to connect to Mwenendo Media");
  }

  const email = String(verified.email ?? "").toLowerCase();
  const isPrimaryAdmin = email === ADMIN_EMAIL.toLowerCase();
  const userDb = createFirestoreDbClient({
    idToken: input.idToken,
    userId: verified.sub,
    email,
  });

  const role = isPrimaryAdmin
    ? "admin"
    : await newsroomRoleOf(verified.sub, { ...verified, email }, userDb);
  if (!role) {
    throw new Error(
      `Account ${email || verified.sub} does not have Mwenendo Newsroom editor or writer permissions.`,
    );
  }

  const clientSlug =
    registered?.client_slug ?? inferClientSlug(null, input.redirectUri, input.clientId);

  const payload: AuthCodePayload = {
    v: 1,
    jti: randomBytes(16).toString("hex"),
    uid: verified.sub,
    email,
    idToken: input.idToken,
    refreshToken: input.refreshToken,
    clientId: input.clientId,
    clientSlug,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    scope: input.scope?.trim() || "newsroom",
    exp: Date.now() + CODE_TTL_MS,
  };

  return {
    code: `mwc1.${sealJson(payload)}`,
    email,
    uid: verified.sub,
    role,
  };
}

function pruneConsumedCodes() {
  const now = Date.now();
  for (const [jti, expiresAt] of CONSUMED_AUTH_CODES.entries()) {
    if (expiresAt <= now) CONSUMED_AUTH_CODES.delete(jti);
  }
}

function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!verifier || verifier.length < 43 || verifier.length > 128) return false;
  const computed = createHash("sha256").update(verifier).digest("base64url");
  const a = Buffer.from(computed);
  const b = Buffer.from(challenge);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function wrapRefreshToken(refreshToken: string, clientSlug: string): string {
  if (!refreshToken) return "";
  const payload: RefreshTokenPayload = {
    v: 1,
    rt: refreshToken,
    client: clientSlug || "mcp",
  };
  return `mwr1.${sealJson(payload)}`;
}

function unwrapRefreshToken(raw: string): { refreshToken: string; clientSlug: string } | null {
  if (raw.startsWith("mwr1.")) {
    const parsed = unsealJson<RefreshTokenPayload>(raw.slice(5));
    if (parsed?.v === 1 && parsed.rt) {
      return { refreshToken: parsed.rt, clientSlug: parsed.client || "mcp" };
    }
    return null;
  }
  return { refreshToken: raw, clientSlug: "mcp" };
}

async function parseTokenRequestParams(request: Request): Promise<Record<string, string>> {
  const ct = (request.headers.get("content-type") ?? "").toLowerCase();
  const text = await request.text();
  const out: Record<string, string> = {};

  if (ct.includes("application/json")) {
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      for (const [k, v] of Object.entries(json)) {
        if (typeof v === "string") out[k] = v;
        else if (typeof v === "number") out[k] = String(v);
      }
    } catch {
      /* handled by missing grant_type */
    }
  } else {
    const params = new URLSearchParams(text);
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
  }

  const authHeader = request.headers.get("authorization") ?? "";
  if (authHeader.toLowerCase().startsWith("basic ")) {
    try {
      const decoded = Buffer.from(authHeader.slice(6).trim(), "base64").toString("utf8");
      const idx = decoded.indexOf(":");
      if (idx > 0) {
        const cid = decodeURIComponent(decoded.slice(0, idx));
        const csec = decodeURIComponent(decoded.slice(idx + 1));
        if (cid && !out["client_id"]) out["client_id"] = cid;
        if (csec && !out["client_secret"]) out["client_secret"] = csec;
      }
    } catch {
      /* ignore malformed basic auth */
    }
  }

  return out;
}

export async function handleOAuthToken(request: Request): Promise<Response> {
  if (request.method.toUpperCase() === "OPTIONS") {
    return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
  }
  if (request.method.toUpperCase() !== "POST") {
    return Response.json(
      { error: "invalid_request", error_description: "POST required" },
      { status: 405, headers: { ...OAUTH_CORS_HEADERS, "Cache-Control": "no-store" } },
    );
  }

  const params = await parseTokenRequestParams(request);
  const grantType = params["grant_type"];

  const jsonError = (error: string, description: string, status = 400) =>
    Response.json(
      { error, error_description: description },
      {
        status,
        headers: {
          ...OAUTH_CORS_HEADERS,
          "Cache-Control": "no-store",
          Pragma: "no-cache",
        },
      },
    );

  if (grantType === "authorization_code") {
    const code = params["code"] ?? "";
    const redirectUri = params["redirect_uri"] ?? "";
    const codeVerifier = params["code_verifier"] ?? "";
    const clientId = params["client_id"] ?? "";

    if (!code.startsWith("mwc1.")) {
      return jsonError("invalid_grant", "Malformed or missing authorization code.");
    }
    const payload = unsealJson<AuthCodePayload>(code.slice(5));
    if (!payload || payload.v !== 1) {
      return jsonError("invalid_grant", "Invalid authorization code.");
    }
    if (Date.now() > payload.exp) {
      return jsonError("invalid_grant", "Authorization code has expired.");
    }
    pruneConsumedCodes();
    if (CONSUMED_AUTH_CODES.has(payload.jti)) {
      return jsonError("invalid_grant", "Authorization code has already been used.");
    }
    if (redirectUri && redirectUri !== payload.redirectUri) {
      return jsonError("invalid_grant", "redirect_uri mismatch.");
    }
    if (clientId && payload.clientId && clientId !== payload.clientId) {
      return jsonError("invalid_grant", "client_id mismatch.");
    }
    if (!verifyPkceS256(codeVerifier, payload.codeChallenge)) {
      return jsonError("invalid_grant", "PKCE code_verifier verification failed.");
    }

    CONSUMED_AUTH_CODES.set(payload.jti, payload.exp);

    let accessToken = payload.idToken;
    let refreshToken = payload.refreshToken;
    let expiresIn = 3600;

    if (refreshToken) {
      try {
        const refreshed = await exchangeFirebaseRefreshToken(refreshToken);
        accessToken = refreshed.id_token;
        refreshToken = refreshed.refresh_token || refreshToken;
        expiresIn = refreshed.expires_in;
      } catch {
        // Keep the verified ID token issued during consent if upstream refresh is unavailable.
      }
    }

    const wrappedRefresh = refreshToken
      ? wrapRefreshToken(refreshToken, payload.clientSlug)
      : undefined;

    return Response.json(
      {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: expiresIn,
        ...(wrappedRefresh ? { refresh_token: wrappedRefresh } : {}),
        scope: payload.scope || "newsroom",
      },
      {
        status: 200,
        headers: {
          ...OAUTH_CORS_HEADERS,
          "Cache-Control": "no-store",
          Pragma: "no-cache",
        },
      },
    );
  }

  if (grantType === "refresh_token") {
    const rawRefresh = params["refresh_token"] ?? "";
    if (!rawRefresh) {
      return jsonError("invalid_request", "refresh_token is required.");
    }
    const unwrapped = unwrapRefreshToken(rawRefresh);
    if (!unwrapped) {
      return jsonError("invalid_grant", "Session expired or invalid. Please reconnect.");
    }
    const { refreshToken, clientSlug } = unwrapped;
    try {
      const refreshed = await exchangeFirebaseRefreshToken(refreshToken);
      return Response.json(
        {
          access_token: refreshed.id_token,
          token_type: "Bearer",
          expires_in: refreshed.expires_in,
          refresh_token: wrapRefreshToken(refreshed.refresh_token || refreshToken, clientSlug),
          scope: params["scope"] || "newsroom",
        },
        {
          status: 200,
          headers: {
            ...OAUTH_CORS_HEADERS,
            "Cache-Control": "no-store",
            Pragma: "no-cache",
          },
        },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to refresh Firebase session.";
      return jsonError("invalid_grant", msg);
    }
  }

  return jsonError("unsupported_grant_type", `Unsupported grant_type: ${grantType || "(missing)"}`);
}

export async function exchangeFirebaseRefreshToken(
  refreshToken: string,
): Promise<{ id_token: string; refresh_token: string; expires_in: number }> {
  const endpoint = `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });

  const data = (await res.json()) as {
    id_token?: string;
    refresh_token?: string;
    expires_in?: string | number;
    error?: { message?: string };
  };

  if (!res.ok || !data.id_token) {
    throw new Error(data.error?.message || `Token refresh failed (${res.status})`);
  }

  return {
    id_token: data.id_token,
    refresh_token: data.refresh_token || refreshToken,
    expires_in: Number(data.expires_in) || 3600,
  };
}
