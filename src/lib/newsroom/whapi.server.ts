// Whapi.Cloud WhatsApp sender.
//
// Provider-specific transport only: it knows how to push one text or image
// message to a WhatsApp destination (channel / group / number) through the
// Whapi.Cloud gateway. Queueing, packaging, retries and status tracking stay
// in whatsapp.server.ts so the provider can be swapped without redesign.
//
// Channels use the newsletter id, e.g. "120363...@newsletter".
// Groups use "...@g.us". Plain numbers are sent as digits.

const WHAPI_BASE = "https://gate.whapi.cloud";

export type WhapiCredentials = {
  token: string;
  /** Default channel/newsletter id used when no destinations are configured. */
  channelId: string | null;
};

/** Reads Whapi credentials at call time (never at module scope). */
export function whapiCredentials(): WhapiCredentials | null {
  const token = process.env["WHAPI_TOKEN"];
  if (!token) return null;
  return { token, channelId: process.env["WHAPI_CHANNEL_ID"] ?? null };
}

/** Normalises a destination target into a Whapi recipient id. */
export function whapiRecipient(target: string): string {
  const t = String(target ?? "").trim();
  if (!t) return t;
  if (t.includes("@")) return t;
  if (/^120363\d+$/.test(t)) return `${t}@newsletter`;
  const digits = t.replace(/[^\d]/g, "");
  return digits ? `${digits}@s.whatsapp.net` : t;
}

async function whapiPost(
  creds: WhapiCredentials,
  path: string,
  payload: Record<string, unknown>,
): Promise<any> {
  const res = await fetch(`${WHAPI_BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });
  const json: any = await res.json().catch(() => null);
  if (!res.ok || json?.sent === false) {
    const message = json?.error?.message ?? json?.message ?? json?.error ?? `Whapi ${res.status}`;
    throw new Error(
      String(typeof message === "string" ? message : JSON.stringify(message)).slice(0, 400),
    );
  }
  return json;
}

/** Sends one queued package. Returns the provider message id when available. */
export async function whapiSend(
  creds: WhapiCredentials,
  args: { target: string; text: string; imageUrl?: string | null },
): Promise<{ messageId: string | null }> {
  const to = whapiRecipient(args.target);

  const json = args.imageUrl
    ? await whapiPost(creds, "/messages/image", {
        to,
        media: args.imageUrl,
        caption: args.text.slice(0, 1024),
      })
    : await whapiPost(creds, "/messages/text", {
        to,
        body: args.text.slice(0, 4096),
        no_link_preview: false,
      });

  return { messageId: json?.message?.id ?? json?.id ?? null };
}

/** Lightweight connectivity probe used by the newsroom health surface. */
export async function whapiHealth(): Promise<{ ok: boolean; detail: string }> {
  const creds = whapiCredentials();
  if (!creds) return { ok: false, detail: "WHAPI_TOKEN is not configured" };
  try {
    const res = await fetch(`${WHAPI_BASE}/health`, {
      headers: { Authorization: `Bearer ${creds.token}`, Accept: "application/json" },
    });
    const json: any = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, detail: `Whapi ${res.status}` };
    const status = json?.status?.text ?? json?.status ?? "unknown";
    return {
      ok: String(status).toLowerCase() === "authenticated" || res.ok,
      detail: String(status),
    };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : "Whapi unreachable" };
  }
}
