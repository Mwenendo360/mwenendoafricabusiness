// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act } from "react";
import { getRouter } from "@/router";
import snapshotData from "@/lib/public-news/snapshot.json";

async function checkRouteHydration(path: string) {
  const errors: unknown[][] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };

  try {
    const serverRouter = getRouter();
    serverRouter.update({
      history: createMemoryHistory({ initialEntries: [path] }),
    });
    await serverRouter.load();
    const ssrHtml = renderToString(<RouterProvider router={serverRouter} />);

    document.open();
    document.write(ssrHtml);
    document.close();

    const clientRouter = getRouter();
    clientRouter.update({
      history: createMemoryHistory({ initialEntries: [path] }),
    });
    await clientRouter.load();

    let root: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      root = hydrateRoot(document, <RouterProvider router={clientRouter} />, {
        onRecoverableError(err) {
          errors.push(["onRecoverableError", err]);
        },
      });
    });

    const hydrationErrors = errors.filter((e) =>
      e.some((a) => String(a).includes("hydrat") || String(a).includes("did not match")),
    );
    root?.unmount();
    return { hydrationErrors, ssrHtml };
  } finally {
    console.error = origError;
  }
}

describe("SSR hydration across /news routes", () => {
  const firstSlug = (snapshotData.posts?.[0] as { slug?: string } | undefined)?.slug;

  it("hydrates / without mismatch warnings or SSR-only loading spinners", async () => {
    const { hydrationErrors, ssrHtml } = await checkRouteHydration("/");
    expect(ssrHtml).not.toContain("Loading older headlines");
    expect(hydrationErrors).toEqual([]);
  });

  it("hydrates /news/tv without mismatch warnings", async () => {
    const { hydrationErrors } = await checkRouteHydration("/news/tv");
    expect(hydrationErrors).toEqual([]);
  });

  it("hydrates /news/billionaire-index without mismatch warnings", async () => {
    const { hydrationErrors } = await checkRouteHydration("/news/billionaire-index");
    expect(hydrationErrors).toEqual([]);
  });

  it("hydrates /news/category/african-business without mismatch warnings", async () => {
    const { hydrationErrors } = await checkRouteHydration("/news/category/african-business");
    expect(hydrationErrors).toEqual([]);
  });

  it("hydrates /news/about without mismatch warnings", async () => {
    const { hydrationErrors } = await checkRouteHydration("/news/about");
    expect(hydrationErrors).toEqual([]);
  });

  if (firstSlug) {
    it(`hydrates /${firstSlug} without mismatch warnings`, async () => {
      const { hydrationErrors } = await checkRouteHydration(`/${firstSlug}`);
      expect(hydrationErrors).toEqual([]);
    });
  }
});
