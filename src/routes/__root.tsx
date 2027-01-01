import {
  Outlet,
  createRootRouteWithContext,
  HeadContent,
  Scripts,
  Link,
  useRouterState,
} from "@tanstack/react-router";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { NewsAppShell } from "@/components/news/NewsAppShell";
import { SiteHeader } from "@/components/site/SiteHeader";
import { AdConsent } from "@/components/analytics/AdConsent";
import { PageViewTracker } from "@/components/analytics/PageViewTracker";
import { Toaster } from "@/components/ui/sonner";
import { FirebaseAuthProvider } from "@/components/auth/FirebaseAuthProvider";
import { FirebaseErrorBoundary } from "@/components/auth/FirebaseErrorBoundary";
import { ArrowLeft } from "lucide-react";
import { CANONICAL_ORIGIN } from "@/lib/clean-urls";
import "@/styles.css";

const GOOGLE_FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Archivo+Black&family=Playfair+Display:wght@400;500;600&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;0,8..60,700;1,8..60,400&family=Hind:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800;900&family=Space+Grotesk:wght@500;600;700&family=Instrument+Serif:ital@0;1&family=Work+Sans:wght@300;400;500;600;700&family=Fraunces:ital,opsz,wght@0,9..144,400..900;1,9..144,400..900&family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Outfit:wght@400;600;700&family=Figtree:wght@400;500;600;700&display=swap";

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
}>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Latest Kenya & Africa Business News | Mwenendo News" },
      {
        name: "description",
        content:
          "Independent reporting on Kenyan and African business, markets, the economy, entrepreneurs and billionaires — plus Mwenendo TV.",
      },
      { property: "og:site_name", content: "Mwenendo News" },
      { property: "og:type", content: "website" },
      { property: "og:url", content: `${CANONICAL_ORIGIN}/` },
      { property: "og:title", content: "Latest Kenya & Africa Business News | Mwenendo News" },
      {
        property: "og:description",
        content:
          "Independent reporting on Kenyan and African business, markets, the economy, entrepreneurs and billionaires — plus Mwenendo TV.",
      },
      { property: "og:image", content: `${CANONICAL_ORIGIN}/mwenendo-social-card.jpg` },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "theme-color", content: "#cc0000" },
      { name: "apple-mobile-web-app-title", content: "Mwenendo News" },
      { name: "application-name", content: "Mwenendo News" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: GOOGLE_FONTS_URL },
      { rel: "icon", href: "/favicon.ico" },
      { rel: "icon", href: "/news-app-icon-192.png", type: "image/png", sizes: "192x192" },
      { rel: "apple-touch-icon", href: "/news-apple-touch-icon.png", sizes: "180x180" },
      { rel: "manifest", href: "/news-manifest.webmanifest" },
    ],
  }),
  component: RootComponent,
  notFoundComponent: NotFound,
});

function NotFound() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-24 text-center">
      <h1 className="font-serif text-3xl font-bold">Page Not Found</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        The page or story you are looking for does not exist or has been moved.
      </p>
      <Link
        to="/news"
        className="mt-6 inline-flex items-center gap-2 rounded-md bg-brand px-4 py-2 text-sm font-semibold text-brand-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Return to Mwenendo News
      </Link>
    </main>
  );
}

function isInternalWorkspace(pathname: string) {
  return (
    pathname.startsWith("/newsroom") ||
    pathname.startsWith("/news/new") ||
    pathname.startsWith("/news/edit") ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/oauth") ||
    pathname.startsWith("/reset-password")
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const internal = isInternalWorkspace(pathname);

  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased selection:bg-brand/10 selection:text-brand">
        <FirebaseErrorBoundary>
          <FirebaseAuthProvider>
            <QueryClientProvider client={queryClient}>
              <PageViewTracker />
              <AdConsent />
              <div className="flex min-h-screen flex-col">
                {internal && <SiteHeader />}
                <main className="flex-1">
                  {internal ? (
                    <Outlet />
                  ) : (
                    <NewsAppShell>
                      <Outlet />
                    </NewsAppShell>
                  )}
                </main>
              </div>
              <Toaster />
            </QueryClientProvider>
          </FirebaseAuthProvider>
        </FirebaseErrorBoundary>
        <Scripts />
      </body>
    </html>
  );
}
