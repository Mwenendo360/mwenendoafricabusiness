import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, normalize, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Readable } from "node:stream";

const ROOT_DIR = fileURLToPath(new URL(".", import.meta.url));
const CLIENT_DIR = resolve(ROOT_DIR, "dist", "client");
const SERVER_ENTRY = resolve(ROOT_DIR, "dist", "server", "server.js");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";

const CANONICAL_ORIGIN = process.env.CANONICAL_ORIGIN || "https://mwenendoafrica.business";
const NEWS_HOST = "mwenendoafrica.business";
const ALT_NEWS_HOST = "mwenendo.news";
const SHORT_HOSTS = new Set([
  "go.mwenendo.news",
  "go.mwenendo.today",
  "go.mwenendoafrica.business",
]);
const LEGACY_HOSTS = new Set([
  "mwenendo.today",
  "www.mwenendo.today",
  "www.mwenendo.news",
  "www.mwenendoafrica.business",
]);
const NEWS_HOSTS = new Set([NEWS_HOST, ALT_NEWS_HOST, ...LEGACY_HOSTS]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
};

function isInfrastructurePath(pathname) {
  return (
    pathname === "/healthz" ||
    pathname.startsWith("/_serverFn") ||
    pathname.startsWith("/_build") ||
    pathname.startsWith("/@") ||
    pathname.startsWith("/node_modules") ||
    pathname.startsWith("/assets") ||
    pathname.startsWith("/api/")
  );
}

function internalToPublic(pathname) {
  if (pathname === "/news" || pathname === "/news/") return "/";
  if (pathname.startsWith("/news/")) return pathname.slice(5);
  return pathname;
}

function cleanPathFor(pathname) {
  let p = internalToPublic(pathname);
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p || "/";
}

function resolveDomainRedirect(url) {
  const host = url.host.toLowerCase();
  const path = url.pathname;
  if (isInfrastructurePath(path)) return null;

  if (SHORT_HOSTS.has(host)) {
    const code = path.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!code) return `${CANONICAL_ORIGIN}/`;
    return null;
  }

  if (!NEWS_HOSTS.has(host)) return null;

  const clean = cleanPathFor(path);
  if (LEGACY_HOSTS.has(host)) {
    const targetOrigin = host.includes("mwenendoafrica.business")
      ? "https://mwenendoafrica.business"
      : CANONICAL_ORIGIN;
    return `${targetOrigin}${clean}${url.search}`;
  }
  if (clean !== path) {
    return `${url.protocol}//${host}${clean}${url.search}`;
  }
  return null;
}

function securityHeaders(isHttps) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
  if (isHttps) {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  return headers;
}

function sanitizeHost(rawHost) {
  const candidate = String(rawHost || "")
    .split(",")[0]
    .trim();
  if (/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(candidate)) {
    return candidate;
  }
  return `localhost:${PORT}`;
}

function isAbortError(err, seen = new Set()) {
  if (!err || typeof err !== "object" || seen.has(err)) return false;
  seen.add(err);
  const code = err.code;
  const name = err.name;
  const msg = typeof err.message === "string" ? err.message.toLowerCase() : "";
  if (
    name === "AbortError" ||
    code === "ECONNRESET" ||
    code === "EPIPE" ||
    code === "ERR_STREAM_PREMATURE_CLOSE" ||
    code === "ABORT_ERR" ||
    code === "ERR_CANCELED" ||
    msg === "aborted" ||
    msg.includes("aborted")
  ) {
    return true;
  }
  return err.cause !== undefined ? isAbortError(err.cause, seen) : false;
}

async function tryServeStatic(req, res, pathname, isHttps) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  if (pathname === "/" || pathname.endsWith("/")) return false;

  const decoded = (() => {
    try {
      return decodeURIComponent(pathname);
    } catch {
      return null;
    }
  })();
  if (!decoded || decoded.includes("\0")) return false;

  const rel = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = resolve(CLIENT_DIR, rel.replace(/^\/+/, ""));
  if (!filePath.startsWith(CLIENT_DIR + "/") && filePath !== CLIENT_DIR) return false;

  let info;
  try {
    info = await stat(filePath);
  } catch {
    return false;
  }
  if (!info.isFile()) return false;

  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const cacheControl = pathname.startsWith("/assets/")
    ? "public, max-age=31536000, immutable"
    : "public, max-age=3600";

  res.writeHead(200, {
    ...securityHeaders(isHttps),
    "Content-Type": contentType,
    "Content-Length": info.size,
    "Cache-Control": cacheControl,
  });

  if (req.method === "HEAD") {
    res.end();
    return true;
  }

  const fileStream = createReadStream(filePath);
  fileStream.on("error", (err) => {
    if (!isAbortError(err)) console.error("[server] static stream error:", err);
    if (!res.writableEnded) res.end();
  });
  res.on("close", () => {
    if (!res.writableEnded) fileStream.destroy();
  });
  fileStream.pipe(res);
  return true;
}

function buildRequestHeaders(rawHeaders) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

const serverModule = await import(pathToFileURL(SERVER_ENTRY).href);
const appServer = serverModule.default;

if (!appServer || typeof appServer.fetch !== "function") {
  throw new Error(`Invalid server build at ${SERVER_ENTRY}: missing default.fetch`);
}

const httpServer = createServer(async (req, res) => {
  const abortController = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abortController.abort();
  });
  res.on("error", (err) => {
    if (!isAbortError(err)) console.error("[server] response error:", err);
  });
  req.on("error", (err) => {
    if (!isAbortError(err)) console.error("[server] request error:", err);
  });

  try {
    const rawHost =
      (Array.isArray(req.headers["x-forwarded-host"])
        ? req.headers["x-forwarded-host"][0]
        : req.headers["x-forwarded-host"]) ||
      req.headers.host ||
      `localhost:${PORT}`;
    const host = sanitizeHost(rawHost);
    const rawProto = Array.isArray(req.headers["x-forwarded-proto"])
      ? req.headers["x-forwarded-proto"][0]
      : req.headers["x-forwarded-proto"];
    const protoValue = String(rawProto || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    const proto = protoValue === "https" ? "https" : "http";
    const isHttps = proto === "https";

    const url = new URL(req.url || "/", `${proto}://${host}`);

    if (url.pathname === "/healthz") {
      const payload = JSON.stringify({ status: "ok", service: "mwenendo-news" });
      res.writeHead(200, {
        ...securityHeaders(isHttps),
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(req.method === "HEAD" ? undefined : payload);
      return;
    }

    const redirectTo = resolveDomainRedirect(url);
    if (redirectTo) {
      res.writeHead(301, {
        ...securityHeaders(isHttps),
        Location: redirectTo,
        "Cache-Control": "public, max-age=3600",
      });
      res.end();
      return;
    }

    if (await tryServeStatic(req, res, url.pathname, isHttps)) {
      return;
    }

    const method = req.method || "GET";
    const hasBody = method !== "GET" && method !== "HEAD";
    const requestInit = {
      method,
      headers: buildRequestHeaders(req.headers),
      signal: abortController.signal,
    };
    if (hasBody) {
      requestInit.body = Readable.toWeb(req);
      requestInit.duplex = "half";
    }

    const webRequest = new Request(url.href, requestInit);
    const webResponse = await appServer.fetch(webRequest);

    if (res.writableEnded || res.destroyed) return;

    const responseHeaders = {
      ...securityHeaders(isHttps),
    };
    for (const [key, value] of webResponse.headers.entries()) {
      if (key.toLowerCase() === "set-cookie") continue;
      responseHeaders[key] = value;
    }
    const setCookies =
      typeof webResponse.headers.getSetCookie === "function"
        ? webResponse.headers.getSetCookie()
        : [];
    if (setCookies.length > 0) {
      responseHeaders["set-cookie"] = setCookies;
    }

    res.writeHead(webResponse.status, webResponse.statusText, responseHeaders);

    if (method === "HEAD" || !webResponse.body) {
      res.end();
      return;
    }

    const bodyStream = Readable.fromWeb(webResponse.body);
    bodyStream.on("error", (err) => {
      if (!isAbortError(err)) console.error("[server] response stream error:", err);
      if (!res.writableEnded) res.end();
    });
    res.on("close", () => {
      if (!res.writableEnded) bodyStream.destroy();
    });
    bodyStream.pipe(res);
  } catch (err) {
    if (isAbortError(err) || abortController.signal.aborted) {
      if (!res.writableEnded) res.end();
      return;
    }
    console.error("[server] unhandled error:", err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Internal Server Error");
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

httpServer.listen(PORT, HOST, () => {
  console.log(`Mwenendo News server listening on http://${HOST}:${PORT}`);
});
