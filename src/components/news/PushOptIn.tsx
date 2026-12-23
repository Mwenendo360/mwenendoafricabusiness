import { useEffect, useState } from "react";
import { Bell, BellOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { registerPushToken, unregisterPushToken } from "@/lib/push/push.functions";

type PushConfig = {
  configured: boolean;
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  vapidKey: string;
};

const TOKEN_KEY = "mwenendo-push-token";

async function loadConfig(): Promise<PushConfig | null> {
  try {
    const res = await fetch("/api/public/push/config");
    const cfg = (await res.json()) as PushConfig;
    return cfg.configured ? cfg : null;
  } catch {
    return null;
  }
}

async function getFcmToken(cfg: PushConfig) {
  const [{ initializeApp, getApps }, { getMessaging, getToken, isSupported }] = await Promise.all([
    import("firebase/app"),
    import("firebase/messaging"),
  ]);
  if (!(await isSupported())) throw new Error("This browser does not support push notifications.");

  const app = getApps().length
    ? getApps()[0]!
    : initializeApp({
        apiKey: cfg.apiKey,
        authDomain: cfg.authDomain,
        projectId: cfg.projectId,
        storageBucket: cfg.storageBucket,
        messagingSenderId: cfg.messagingSenderId,
        appId: cfg.appId,
      });

  const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js", {
    scope: "/firebase-cloud-messaging-push-scope",
  });
  return getToken(getMessaging(app), {
    vapidKey: cfg.vapidKey,
    serviceWorkerRegistration: registration,
  });
}

/** Breaking-news alert toggle for the Mwenendo app. Hidden when push is not configured. */
export function PushOptIn({ className }: { className?: string }) {
  const [available, setAvailable] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("Notification" in window) || !("serviceWorker" in navigator)) return;
    loadConfig().then((cfg) => {
      if (!cfg) return;
      setAvailable(true);
      try {
        setEnabled(Notification.permission === "granted" && !!localStorage.getItem(TOKEN_KEY));
      } catch {
        /* ignore */
      }
    });
  }, []);

  if (!available) return null;

  const toggle = async () => {
    setBusy(true);
    try {
      if (enabled) {
        const token = localStorage.getItem(TOKEN_KEY);
        if (token) await unregisterPushToken({ data: { token } });
        localStorage.removeItem(TOKEN_KEY);
        setEnabled(false);
        toast.success("Breaking-news alerts turned off");
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.error("Allow notifications in your browser to get breaking-news alerts.");
        return;
      }
      const cfg = await loadConfig();
      if (!cfg) throw new Error("Push is not configured yet.");
      const token = await getFcmToken(cfg);
      if (!token) throw new Error("Could not create a device token.");
      const res = await registerPushToken({
        data: {
          token,
          platform: "web",
          topic: "breaking",
          userAgent: navigator.userAgent.slice(0, 500),
        },
      });
      if (!res.ok) throw new Error(res.error);
      localStorage.setItem(TOKEN_KEY, token);
      setEnabled(true);
      toast.success("You'll get Mwenendo breaking alerts on this device");
    } catch (e) {
      toast.error((e as Error).message || "Could not enable alerts");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={enabled}
      className={
        className ??
        "inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-60"
      }
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : enabled ? (
        <BellOff className="h-3.5 w-3.5" />
      ) : (
        <Bell className="h-3.5 w-3.5" />
      )}
      {enabled ? "Alerts on" : "Breaking alerts"}
    </button>
  );
}
