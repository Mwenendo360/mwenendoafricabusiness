import { useEffect, useState } from "react";
import { Bell, MessageCircle, Send } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useFirebaseAuth } from "@/lib/firebase/auth-context";
import { saveSubscriberAlert } from "@/lib/firebase/news";

export const WHATSAPP_CHANNEL = "https://whatsapp.com/channel/0029Vb8kbmODeONAIh8lie0T";

export function AlertSignupForm({
  source,
  compact = false,
}: {
  source: string;
  compact?: boolean;
}) {
  const { user, signInWithGoogle } = useFirebaseAuth();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user?.email && !email) {
      setEmail(user.email);
    }
  }, [user?.email, email]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes("@")) {
      toast.error("Please enter a valid email address.");
      return;
    }
    setBusy(true);
    try {
      const activeUser = user ?? (await signInWithGoogle());
      if (!activeUser) {
        toast.error("Sign in with Google to save your breaking alerts.");
        return;
      }
      const res = await saveSubscriberAlert({
        uid: activeUser.uid,
        email: trimmed,
        source,
      });
      toast.success(
        res.already
          ? "You're already on the list for breaking alerts."
          : "You are subscribed to Mwenendo breaking alerts.",
      );
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={onSubmit} className="flex gap-2">
      <label className="sr-only" htmlFor={`alerts-${source}`}>
        Email address for breaking alerts
      </label>
      <input
        id={`alerts-${source}`}
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="your@email.com"
        className={`min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary ${compact ? "py-1.5" : "py-2"}`}
      />
      <button
        type="submit"
        disabled={busy}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-sm font-semibold text-brand-foreground hover:bg-brand/90 disabled:opacity-60"
      >
        <Send className="h-3.5 w-3.5" />
        {busy ? "…" : "Subscribe"}
      </button>
    </form>
  );
}

export function WhatsAppFollowButton({ className = "" }: { className?: string }) {
  return (
    <a
      href={WHATSAPP_CHANNEL}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-brand-accent/40 px-3 py-2 text-sm font-semibold text-brand-accent hover:bg-brand-accent/10 ${className}`}
    >
      <MessageCircle className="h-4 w-4" />
      Follow on WhatsApp
    </a>
  );
}

/** Single compact header control: one "Alerts" pill opening email + WhatsApp. */
export function HeaderAlertsButton() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Get breaking alerts"
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 text-xs font-bold uppercase tracking-wider text-foreground hover:border-brand hover:text-brand sm:px-3.5"
        >
          <Bell className="h-4 w-4 text-brand" />
          <span className="hidden sm:inline">Alerts</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <div>
          <p className="text-sm font-bold text-foreground">Breaking business alerts</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Kenya and Africa business news by email as stories break.
          </p>
        </div>
        <AlertSignupForm source="header" compact />
        <WhatsAppFollowButton className="w-full" />
      </PopoverContent>
    </Popover>
  );
}
