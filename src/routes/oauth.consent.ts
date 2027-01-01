import { createFileRoute } from "@tanstack/react-router";
import { createAuthorizationCodeForUser, OAUTH_CORS_HEADERS } from "@/lib/mcp/oauth.server";

export const Route = createFileRoute("/oauth/consent")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS }),
      POST: async ({ request }) => {
        try {
          const body = (await request.json()) as {
            idToken?: string;
            refreshToken?: string;
            clientId?: string;
            redirectUri?: string;
            codeChallenge?: string;
            codeChallengeMethod?: string;
            state?: string;
            scope?: string;
          };

          if (!body.idToken || !body.redirectUri || !body.codeChallenge) {
            return Response.json(
              { error: "Missing required OAuth authorization fields." },
              { status: 400, headers: OAUTH_CORS_HEADERS },
            );
          }

          const { code } = await createAuthorizationCodeForUser({
            idToken: body.idToken,
            refreshToken: body.refreshToken ?? "",
            clientId: body.clientId ?? "",
            redirectUri: body.redirectUri,
            codeChallenge: body.codeChallenge,
            codeChallengeMethod: body.codeChallengeMethod ?? "S256",
            scope: body.scope,
          });

          const target = new URL(body.redirectUri);
          target.searchParams.set("code", code);
          if (body.state) target.searchParams.set("state", body.state);

          return Response.json(
            { redirectTo: target.toString() },
            { status: 200, headers: { ...OAUTH_CORS_HEADERS, "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : "Could not authorize access.";
          return Response.json(
            { error: message },
            { status: 403, headers: { ...OAUTH_CORS_HEADERS, "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
