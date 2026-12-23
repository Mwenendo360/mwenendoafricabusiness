import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { routeTree } from "./routeTree.gen";
import { internalToPublic, publicToInternal } from "./lib/clean-urls";
import { DefaultRouteError } from "./components/site/DefaultRouteError";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    defaultErrorComponent: DefaultRouteError,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
    // Clean public URLs: /{slug} is served by the internal /news/{slug} route.
    rewrite: {
      input: ({ url }) => {
        url.pathname = publicToInternal(url.pathname);
        return url;
      },
      output: ({ url }) => {
        url.pathname = internalToPublic(url.pathname);
        return url;
      },
    },
  });

  // Hand server-fetched query data to the browser so hydration renders the same
  // content instead of refetching and mismatching.
  setupRouterSsrQueryIntegration({ router, queryClient, wrapQueryClient: false });

  return router;
};
