import { describe, expect, it, vi } from "vitest";
import { createServerEntry } from "./server";

describe("createServerEntry abort handling", () => {
  it("returns 499 immediately when request signal is already aborted", async () => {
    const fetchMock = vi.fn();
    const entry = createServerEntry({ fetch: fetchMock });
    const controller = new AbortController();
    controller.abort(new Error("aborted"));

    const res = await entry.fetch(
      new Request("https://mwenendo.news/", { signal: controller.signal }),
    );
    expect(res.status).toBe(499);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 499 when inner fetch throws an abort error with nested cause", async () => {
    const entry = createServerEntry({
      fetch: async () => {
        throw new Error("aborted", { cause: new Error("aborted") });
      },
    });

    const res = await entry.fetch(new Request("https://mwenendo.news/"));
    expect(res.status).toBe(499);
  });

  it("closes streaming response cleanly when body errors with an abort error", async () => {
    const controller = new AbortController();
    const entry = createServerEntry({
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(new TextEncoder().encode("chunk-1"));
            },
            pull() {
              throw new Error("aborted", { cause: new Error("aborted") });
            },
          }),
          { status: 200, headers: { "Content-Type": "text/html" } },
        ),
    });

    const res = await entry.fetch(
      new Request("https://mwenendo.news/", { signal: controller.signal }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/html");
    const text = await res.text();
    expect(text).toBe("chunk-1");
  });

  it("still rethrows non-abort errors from inner fetch", async () => {
    const entry = createServerEntry({
      fetch: async () => {
        throw new Error("Unexpected database failure");
      },
    });

    await expect(entry.fetch(new Request("https://mwenendo.news/"))).rejects.toThrow(
      "Unexpected database failure",
    );
  });

  it("returns 499 before invoking inner fetch when POST body stream errors with abort", async () => {
    const fetchMock = vi.fn();
    const entry = createServerEntry({ fetch: fetchMock });

    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"partial":'));
      },
      pull() {
        throw Object.assign(new Error("aborted"), { code: "ECONNRESET" });
      },
    });

    const res = await entry.fetch(
      new Request("https://mwenendo.news/_serverFn/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        duplex: "half",
      } as RequestInit),
    );

    expect(res.status).toBe(499);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 499 immediately and decouples inner signal when request aborts mid-fetch", async () => {
    const controller = new AbortController();
    let innerSignalAborted = false;
    let cancelledLateStream = false;

    const entry = createServerEntry({
      fetch: async (req) => {
        req.signal.addEventListener("abort", () => {
          innerSignalAborted = true;
        });
        await new Promise((r) => setTimeout(r, 40));
        return new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              cancelledLateStream = true;
            },
          }),
          { status: 200 },
        );
      },
    });

    const resPromise = entry.fetch(
      new Request("https://mwenendo.news/news", { signal: controller.signal }),
    );
    setTimeout(() => {
      controller.abort(Object.assign(new Error("aborted"), { code: "ECONNRESET" }));
    }, 5);

    const res = await resPromise;
    expect(res.status).toBe(499);

    await new Promise((r) => setTimeout(r, 60));
    expect(innerSignalAborted).toBe(false);
    expect(cancelledLateStream).toBe(true);
  });

  it("forwards POST method, headers, and buffered body to inner fetch when not aborted", async () => {
    let seenMethod = "";
    let seenHeader = "";
    let seenJson: unknown = null;

    const entry = createServerEntry({
      fetch: async (req) => {
        seenMethod = req.method;
        seenHeader = req.headers.get("x-tsr-serverfn") ?? "";
        seenJson = await req.json();
        return Response.json({ ok: true });
      },
    });

    const res = await entry.fetch(
      new Request("https://mwenendo.news/_serverFn/test", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-tsr-serverfn": "true",
        },
        body: JSON.stringify({ hello: "world" }),
      }),
    );

    expect(res.status).toBe(200);
    expect(seenMethod).toBe("POST");
    expect(seenHeader).toBe("true");
    expect(seenJson).toEqual({ hello: "world" });
    expect(await res.json()).toEqual({ ok: true });
  });
});
