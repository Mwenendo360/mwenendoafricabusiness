import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  getRedirectResult,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithRedirect,
} from "firebase/auth";
import { ShieldCheck, CheckCircle2, AlertCircle, LogOut, Loader2 } from "lucide-react";
import { auth } from "@/lib/firebase/client";
import { useFirebaseAuth } from "@/lib/firebase/auth-context";

type OAuthParams = {
  responseType: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
  scope: string;
};

function parseOAuthSearch(search: string): OAuthParams {
  const sp = new URLSearchParams(search);
  return {
    responseType: sp.get("response_type") ?? "code",
    clientId: sp.get("client_id") ?? "",
    redirectUri: sp.get("redirect_uri") ?? "",
    codeChallenge: sp.get("code_challenge") ?? "",
    codeChallengeMethod: sp.get("code_challenge_method") ?? "S256",
    state: sp.get("state") ?? "",
    scope: sp.get("scope") ?? "newsroom",
  };
}

function clientDisplayName(clientId: string, redirectUri: string): string {
  const combined = `${clientId} ${redirectUri}`.toLowerCase();
  if (/gemini|google-ai|aistudio|deepmind/.test(combined)) return "Gemini";
  if (/chatgpt|openai/.test(combined)) return "ChatGPT";
  if (/claude|anthropic/.test(combined)) return "Claude";
  if (/grok|x\.ai|xai/.test(combined)) return "Grok";
  try {
    return new URL(redirectUri).hostname;
  } catch {
    return clientId || "External AI Model";
  }
}

function isAllowedRedirect(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.hash) return false;
    if (parsed.protocol === "https:") return true;
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

export const Route = createFileRoute("/oauth/authorize")({
  component: OAuthAuthorizePage,
});

function OAuthAuthorizePage() {
  const { user, authReady, signInWithGoogle, signOutUser } = useFirebaseAuth();
  const [mounted, setMounted] = useState(false);
  const [searchStr, setSearchStr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [showEmailLogin, setShowEmailLogin] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
    setSearchStr(window.location.search);
    void getRedirectResult(auth).catch(() => undefined);
  }, []);

  const oauth = useMemo(() => parseOAuthSearch(searchStr), [searchStr]);
  const clientName = useMemo(
    () => clientDisplayName(oauth.clientId, oauth.redirectUri),
    [oauth.clientId, oauth.redirectUri],
  );

  const redirectHost = useMemo(() => {
    try {
      return new URL(oauth.redirectUri).host;
    } catch {
      return "";
    }
  }, [oauth.redirectUri]);

  const requestValid = useMemo(() => {
    if (!oauth.redirectUri || !isAllowedRedirect(oauth.redirectUri)) {
      return "Missing or invalid redirect_uri.";
    }
    if (oauth.responseType !== "code") {
      return "Only authorization code flow (response_type=code) is supported.";
    }
    if (!oauth.codeChallenge || oauth.codeChallengeMethod !== "S256") {
      return "PKCE S256 code_challenge is required.";
    }
    return null;
  }, [oauth]);

  async function handleGoogleSignIn() {
    setError(null);
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? "";
      if (code === "auth/popup-blocked" || code === "auth/cancelled-popup-request") {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        await signInWithRedirect(auth, provider);
        return;
      }
      setError(err instanceof Error ? err.message : "Google sign-in failed.");
    } finally {
      setSigningIn(false);
    }
  }

  async function handleEmailSignIn(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSigningIn(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Email sign-in failed.");
    } finally {
      setSigningIn(false);
    }
  }

  async function handleAuthorize() {
    if (!user) return;
    setError(null);
    setSubmitting(true);
    try {
      const idToken = await user.getIdToken(true);
      const refreshToken = user.refreshToken || "";
      const res = await fetch("/oauth/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idToken,
          refreshToken,
          clientId: oauth.clientId,
          redirectUri: oauth.redirectUri,
          codeChallenge: oauth.codeChallenge,
          codeChallengeMethod: oauth.codeChallengeMethod,
          state: oauth.state,
          scope: oauth.scope,
        }),
      });
      const data = (await res.json()) as { redirectTo?: string; error?: string };
      if (!res.ok || !data.redirectTo) {
        throw new Error(data.error || "Authorization was refused.");
      }
      window.location.assign(data.redirectTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete authorization.");
      setSubmitting(false);
    }
  }

  function handleCancel() {
    if (!isAllowedRedirect(oauth.redirectUri)) return;
    const url = new URL(oauth.redirectUri);
    url.searchParams.set("error", "access_denied");
    if (oauth.state) url.searchParams.set("state", oauth.state);
    window.location.assign(url.toString());
  }

  if (!mounted || !authReady) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center p-6">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading Mwenendo authorization…
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-[75vh] max-w-md items-center justify-center px-4 py-12">
      <div className="w-full rounded-lg border border-border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-3 border-b border-border pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-brand text-brand-foreground">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Mwenendo Media Agent
            </p>
            <h1 className="text-lg font-bold text-foreground">Connect {clientName}</h1>
          </div>
        </div>

        {requestValid ? (
          <div className="mt-5 rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{requestValid}</p>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="rounded-md border border-border bg-muted/40 p-3.5 text-sm">
              <p className="font-medium text-foreground">
                {clientName} is requesting access to the Mwenendo Newsroom MCP server.
              </p>
              {redirectHost && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Callback destination: <span className="font-mono">{redirectHost}</span>
                </p>
              )}
              <ul className="mt-3 space-y-1.5 text-xs text-muted-foreground">
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Read writing queues, intelligence brief, and published stories
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  File intelligence, triage leads, write, revise, and clear posts
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Scoped to your Mwenendo Newsroom role permissions
                </li>
              </ul>
            </div>

            {error && (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                {error}
              </div>
            )}

            {user ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-md border border-border px-3.5 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">
                      {user.displayName || user.email}
                    </p>
                    {user.email && (
                      <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOutUser()}
                    className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <LogOut className="h-3 w-3" />
                    Switch
                  </button>
                </div>

                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleAuthorize()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-brand px-4 py-2.5 text-sm font-semibold text-brand-foreground transition hover:opacity-95 disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Authorizing…
                      </>
                    ) : (
                      `Authorize ${clientName}`
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCancel}
                    className="inline-flex w-full items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => void handleGoogleSignIn()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-brand px-4 py-2.5 text-sm font-semibold text-brand-foreground transition hover:opacity-95 disabled:opacity-60"
                >
                  {signingIn ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Signing in…
                    </>
                  ) : (
                    "Sign in with Google"
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowEmailLogin((v) => !v)}
                  className="w-full text-center text-xs text-muted-foreground underline-offset-4 hover:underline"
                >
                  {showEmailLogin ? "Hide email sign-in" : "Use email and password instead"}
                </button>

                {showEmailLogin && (
                  <form onSubmit={(e) => void handleEmailSignIn(e)} className="space-y-2.5 pt-1">
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Newsroom email"
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                    />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                    />
                    <button
                      type="submit"
                      disabled={signingIn}
                      className="w-full rounded-md border border-border bg-secondary px-4 py-2 text-sm font-medium text-secondary-foreground hover:opacity-90 disabled:opacity-60"
                    >
                      Sign in with email
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
