import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import tailwindcss from "@tailwindcss/vite";
import viteTsConfigPaths from "vite-tsconfig-paths";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";

const ignoreUseClientWarning = (
  warning: { code?: string; message?: string },
  warn: (warning: { code?: string; message?: string }) => void,
) => {
  if (
    warning.code === "MODULE_LEVEL_DIRECTIVE" ||
    warning.message?.includes("Module level directives cause errors when bundled")
  ) {
    return;
  }
  warn(warning);
};

function isAbortError(err: unknown, seen = new Set<unknown>()): boolean {
  if (!err || typeof err !== "object" || seen.has(err)) return false;
  seen.add(err);
  const record = err as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
    cause?: unknown;
  };
  const name = typeof record.name === "string" ? record.name : "";
  const code = typeof record.code === "string" ? record.code : "";
  const msg = typeof record.message === "string" ? record.message.toLowerCase() : "";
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
  return record.cause !== undefined ? isAbortError(record.cause, seen) : false;
}

/**
 * In Vite dev mode, TanStack Start's `validate-server-fn-id` fetches `?tss-serverfn-lookup`,
 * which only ingests the module without running `compiler.compile()` (so `serverFnsById`
 * stays empty on a cold dev server or lazy route). Warm the module cleanly in both client
 * and SSR environments before TanStack Start validates the ID.
 */
function serverFnDevWarmupPlugin(): Plugin {
  return {
    name: "mwenendo:server-fn-dev-warmup",
    apply: "serve",
    enforce: "pre",
    configureServer(server) {
      const warmed = new Set<string>();
      const inFlight = new Map<string, Promise<void>>();

      server.httpServer?.on("clientError", (err, socket) => {
        if (isAbortError(err)) {
          socket.destroy();
          return;
        }
        if (socket.writable) {
          socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
        } else {
          socket.destroy();
        }
      });

      server.watcher.on("change", (filePath) => {
        const normalized = filePath.replace(/\\/g, "/");
        if (normalized.startsWith(server.config.root)) {
          warmed.delete(normalized.slice(server.config.root.length));
        }
      });

      server.middlewares.use(async (req, res, next) => {
        req.on("error", (err) => {
          if (!isAbortError(err)) {
            console.error("[vite-dev] request error:", err);
          }
        });
        res.on("error", (err) => {
          if (!isAbortError(err)) {
            console.error("[vite-dev] response error:", err);
          }
        });

        const rawUrl = req.originalUrl ?? req.url ?? "";
        const pathname = rawUrl.split("?")[0] ?? "";
        if (pathname.startsWith("/src/routes/") && /%24/i.test(pathname) && req.url) {
          req.url = req.url.replace(/%24/gi, "$");
        }
        if (!pathname.startsWith("/_serverFn/")) {
          return next();
        }
        const fnIdRaw = pathname.slice("/_serverFn/".length).split("/")[0] ?? "";
        if (!fnIdRaw) return next();

        try {
          const fnId = decodeURIComponent(fnIdRaw);
          const decoded = JSON.parse(Buffer.from(fnId, "base64url").toString("utf8")) as {
            file?: unknown;
          };
          let cleanFile =
            typeof decoded?.file === "string" ? (decoded.file.split("?")[0] ?? "") : "";
          const fsPrefix = `/@fs${server.config.root}`;
          if (cleanFile.startsWith(fsPrefix)) {
            cleanFile = cleanFile.slice(fsPrefix.length);
          }

          if (
            cleanFile.startsWith("/src/") &&
            !cleanFile.includes("..") &&
            !warmed.has(cleanFile)
          ) {
            let task = inFlight.get(cleanFile);
            if (!task) {
              task = (async () => {
                await server.environments.client.transformRequest(cleanFile).catch((err) => {
                  if (!isAbortError(err)) throw err;
                });
                if (server.environments.ssr) {
                  await server.environments.ssr.transformRequest(cleanFile).catch(() => undefined);
                }
                warmed.add(cleanFile);
              })().finally(() => {
                inFlight.delete(cleanFile);
              });
              inFlight.set(cleanFile, task);
            }
            await task;
          }
        } catch (err) {
          if (isAbortError(err)) {
            if (!res.writableEnded && !res.destroyed) res.end();
            return;
          }
          // Ignore malformed IDs; TanStack Start handles validation and reporting.
        }

        if (req.errored || req.destroyed || res.destroyed || res.writableEnded) {
          if (!res.writableEnded && !res.destroyed) res.end();
          return;
        }
        next();
      });
    },
  };
}

function abortSafeErrorMiddlewarePlugin(): Plugin {
  return {
    name: "mwenendo:abort-safe-error-middleware",
    apply: "serve",
    enforce: "post",
    configureServer(server) {
      return () => {
        server.middlewares.use(
          (
            err: unknown,
            req: IncomingMessage,
            res: ServerResponse,
            next: (err?: unknown) => void,
          ) => {
            if (isAbortError(err) || req.errored || req.destroyed || res.destroyed) {
              if (!res.writableEnded && !res.destroyed) {
                res.statusCode = 499;
                res.end();
              }
              return;
            }
            next(err);
          },
        );
      };
    },
  };
}

export default defineConfig(({ command }) => ({
  plugins: [
    serverFnDevWarmupPlugin(),
    tailwindcss(),
    viteTsConfigPaths({ projects: ["./tsconfig.json"] }),
    tanstackStart({
      ...(command === "serve"
        ? {
            router: {
              codeSplittingOptions: {
                defaultBehavior: [],
              },
            },
          }
        : {}),
      importProtection: {
        behavior: "error",
        client: {
          files: ["**/server/**"],
          specifiers: ["server-only"],
        },
      },
    }),
    viteReact(),
    abortSafeErrorMiddlewarePlugin(),
  ],
  server: {
    port: 3000,
    host: "0.0.0.0",
    hmr: { overlay: false },
  },
  resolve: {
    alias: {
      "@": resolve(process.cwd(), "src"),
    },
    dedupe: [
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "@tanstack/react-query",
      "@tanstack/query-core",
    ],
  },
  optimizeDeps: {
    holdUntilCrawlEnd: true,
    exclude: [
      "@tanstack/react-start",
      "@tanstack/react-router",
      "@tanstack/react-router-devtools",
      "@tanstack/router-core/ssr/server",
      "@tanstack/start-static-server-functions",
      "@resvg/resvg-wasm",
      "@ffmpeg/ffmpeg",
      "@ffmpeg/util",
      "@ffmpeg/core",
      "@ffmpeg/core-mt",
      "@google/genai",
      "h3-v2",
    ],
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "@tanstack/react-query",
      "@tanstack/react-router-ssr-query",
      "@tanstack/router-core",
      "@tanstack/router-core/isServer",
      "@tanstack/router-core/ssr/client",
      "@tanstack/history",
      "@tanstack/react-router > @tanstack/react-store",
      "seroval",
      "firebase/app",
      "firebase/analytics",
      "firebase/auth",
      "firebase/firestore",
      "firebase/messaging",
      "firebase/storage",
      "lucide-react",
      "sonner",
      "clsx",
      "tailwind-merge",
      "class-variance-authority",
      "date-fns",
      "zod",
      "recharts",
      "remotion",
      "fast-png",
      "jpeg-js",
      "pngjs",
      "mediabunny",
      "react-markdown",
      "remark-gfm",
      "cmdk",
      "embla-carousel-react",
      "input-otp",
      "react-day-picker",
      "react-hook-form",
      "react-resizable-panels",
      "vaul",
      "@radix-ui/react-accordion",
      "@radix-ui/react-alert-dialog",
      "@radix-ui/react-aspect-ratio",
      "@radix-ui/react-avatar",
      "@radix-ui/react-checkbox",
      "@radix-ui/react-collapsible",
      "@radix-ui/react-context-menu",
      "@radix-ui/react-dialog",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-hover-card",
      "@radix-ui/react-label",
      "@radix-ui/react-menubar",
      "@radix-ui/react-navigation-menu",
      "@radix-ui/react-popover",
      "@radix-ui/react-progress",
      "@radix-ui/react-radio-group",
      "@radix-ui/react-scroll-area",
      "@radix-ui/react-select",
      "@radix-ui/react-separator",
      "@radix-ui/react-slider",
      "@radix-ui/react-slot",
      "@radix-ui/react-switch",
      "@radix-ui/react-tabs",
      "@radix-ui/react-toggle",
      "@radix-ui/react-toggle-group",
      "@radix-ui/react-tooltip",
    ],
  },
  build: {
    sourcemap: false,
    rollupOptions: {
      onwarn: ignoreUseClientWarning,
    },
  },
}));
