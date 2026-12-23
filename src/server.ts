import { createStartHandler, defaultStreamHandler } from "@tanstack/react-start/server";
import type { Register } from "@tanstack/react-router";
import type { RequestHandler } from "@tanstack/react-start/server";

const fetchHandler = createStartHandler(defaultStreamHandler);

export type ServerEntry = { fetch: RequestHandler<Register> };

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

function wrapAbortSafeBody(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let closed = false;
  let ctrlRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  const closeQuietly = () => {
    if (closed) return;
    closed = true;
    if (signal && onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
    void reader.cancel().catch(() => undefined);
    if (ctrlRef) {
      try {
        ctrlRef.close();
      } catch {
        // Stream already closed.
      }
    }
  };
  const onAbort = signal ? () => closeQuietly() : undefined;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      ctrlRef = controller;
      if (signal && onAbort) {
        if (signal.aborted) {
          closeQuietly();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
    },
    async pull(controller) {
      if (signal?.aborted || closed) {
        closeQuietly();
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (done) {
          closed = true;
          if (signal && onAbort) {
            signal.removeEventListener("abort", onAbort);
          }
          try {
            controller.close();
          } catch {
            // Stream already closed.
          }
          return;
        }
        controller.enqueue(value);
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) {
          closeQuietly();
          return;
        }
        closed = true;
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
        try {
          controller.error(err);
        } catch {
          // Stream already terminated.
        }
      }
    },
    cancel(reason) {
      closed = true;
      if (signal && onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
      return reader.cancel(reason).catch(() => undefined);
    },
  });
}

export function createServerEntry(entry: ServerEntry): ServerEntry {
  return {
    async fetch(request, ...rest) {
      const signal = request.signal;
      if (signal?.aborted) {
        return new Response(null, { status: 499 });
      }
      try {
        let forwardedRequest = request;
        if (request.method !== "GET" && request.method !== "HEAD" && request.body !== null) {
          // Drain request body before TanStack Start / h3-v2 so client socket resets
          // mid-upload fail here as 499 instead of logging "Server Fn Error! Error: aborted".
          const bodyBuffer = await request.arrayBuffer();
          if (signal?.aborted) {
            return new Response(null, { status: 499 });
          }
          forwardedRequest = new Request(request.url, {
            method: request.method,
            headers: request.headers,
            body: bodyBuffer,
          });
        } else if (signal) {
          // Decouple h3-v2 / startRequestResolver from the raw request abort signal so
          // a client disconnect resolves cleanly to 499 instead of triggering h3-v2's
          // unhandled HTTPError console.error(Error: aborted, { cause: Error: aborted }).
          forwardedRequest = new Request(request.url, {
            method: request.method,
            headers: request.headers,
          });
        }

        const entryPromise = Promise.resolve().then(() => entry.fetch(forwardedRequest, ...rest));

        let abortedDuringFetch = false;
        let onAbort: (() => void) | undefined;
        const response = await (signal
          ? Promise.race([
              entryPromise,
              new Promise<Response>((resolve) => {
                if (signal.aborted) {
                  abortedDuringFetch = true;
                  resolve(new Response(null, { status: 499 }));
                  return;
                }
                onAbort = () => {
                  abortedDuringFetch = true;
                  resolve(new Response(null, { status: 499 }));
                };
                signal.addEventListener("abort", onAbort, { once: true });
              }),
            ])
          : entryPromise);

        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }

        if (abortedDuringFetch || signal?.aborted) {
          void entryPromise
            .then((lateRes) => lateRes.body?.cancel().catch(() => undefined))
            .catch(() => undefined);
          if (response.status !== 499) {
            void response.body?.cancel().catch(() => undefined);
          }
          return new Response(null, { status: 499 });
        }

        if (!response.body) {
          return response;
        }
        return new Response(wrapAbortSafeBody(response.body, signal), {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) {
          return new Response(null, { status: 499 });
        }
        throw err;
      }
    },
  };
}

export default createServerEntry({ fetch: fetchHandler });
