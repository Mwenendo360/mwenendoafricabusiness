/**
 * FCM HTTP v1 delivery for Mwenendo breaking alerts.
 * Auth uses a Google service-account JSON (FIREBASE_SERVICE_ACCOUNT) signed
 * with Web Crypto RS256 — no Node-only Firebase Admin SDK.
 */

type ServiceAccount = { client_email: string; private_key: string; project_id: string };

function b64url(bytes: ArrayBuffer | Uint8Array | string) {
  const raw =
    typeof bytes === "string"
      ? bytes
      : String.fromCharCode(
          ...new Uint8Array(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)),
        );
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string) {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const bin = atob(body);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

function readServiceAccount(): ServiceAccount | null {
  const raw = process.env["FIREBASE_SERVICE_ACCOUNT"];
  if (!raw) return null;
  try {
    const json = raw.trim().startsWith("{") ? raw : atob(raw);
    const sa = JSON.parse(json) as ServiceAccount;
    if (!sa.client_email || !sa.private_key || !sa.project_id) return null;
    return { ...sa, private_key: sa.private_key.replace(/\\n/g, "\n") };
  } catch {
    return null;
  }
}

let cachedToken: { token: string; exp: number } | null = null;

async function getAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp - 60 > now) return cachedToken.token;

  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${header}.${claim}`),
  );
  const assertion = `${header}.${claim}.${b64url(sig)}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  if (!json.access_token)
    throw new Error(`FCM auth failed: ${json.error_description ?? res.status}`);
  cachedToken = { token: json.access_token, exp: now + (json.expires_in ?? 3600) };
  return json.access_token;
}

export type BreakingPush = {
  title: string;
  body: string;
  url: string;
  image?: string | null;
  articleId?: string | null;
  topic?: string;
};

/** Fan out a breaking-news alert to every opted-in device. Never throws. */
export async function sendBreakingNewsPush(payload: BreakingPush) {
  const sa = readServiceAccount();
  if (!sa) return { ok: false as const, sent: 0, failed: 0, reason: "push_not_configured" };

  const { firestoreAdmin } = await import("@/lib/firebase/db.server");
  const { data: subs } = await firestoreAdmin
    .from("news_push_subscriptions")
    .select("token")
    .eq("active", true)
    .eq("topic", payload.topic ?? "breaking")
    .limit(2000);

  const tokens = (subs ?? []).map((s: { token: string }) => s.token);
  if (!tokens.length) return { ok: true as const, sent: 0, failed: 0, reason: "no_subscribers" };

  let accessToken: string;
  try {
    accessToken = await getAccessToken(sa);
  } catch (e) {
    return { ok: false as const, sent: 0, failed: 0, reason: (e as Error).message };
  }

  const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
  let sent = 0;
  const dead: string[] = [];

  for (let i = 0; i < tokens.length; i += 20) {
    const batch = tokens.slice(i, i + 20);
    await Promise.all(
      batch.map(async (token) => {
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
            body: JSON.stringify({
              message: {
                token,
                data: {
                  title: payload.title,
                  body: payload.body,
                  url: payload.url,
                  ...(payload.image ? { image: payload.image } : {}),
                  tag: payload.articleId ?? "mwenendo-news",
                },
                webpush: {
                  fcm_options: { link: payload.url },
                  notification: {
                    title: payload.title,
                    body: payload.body,
                    icon: "/news-app-icon-192.png",
                    badge: "/news-app-icon-192.png",
                  },
                },
              },
            }),
          });
          if (res.ok) sent += 1;
          else if (res.status === 404 || res.status === 400) dead.push(token);
        } catch {
          /* transient — device stays subscribed */
        }
      }),
    );
  }

  if (dead.length) {
    await firestoreAdmin.from("news_push_subscriptions").update({ active: false }).in("token", dead);
  }

  await firestoreAdmin.from("news_push_log").insert({
    title: payload.title,
    body: payload.body,
    url: payload.url,
    article_id: payload.articleId ?? null,
    sent_count: sent,
    failed_count: tokens.length - sent,
  });

  return { ok: true as const, sent, failed: tokens.length - sent };
}
