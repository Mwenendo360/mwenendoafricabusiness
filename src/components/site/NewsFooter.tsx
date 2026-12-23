import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ExternalLink, Send } from "lucide-react";
import { toast } from "sonner";
import { usePostPermissions } from "@/hooks/use-post-permissions";
import { MwenendoLogo } from "@/components/brand/MwenendoLogo";
import { useFirebaseAuth } from "@/lib/firebase/auth-context";
import { saveSubscriberAlert } from "@/lib/firebase/news";
import { PRIMARY_CATEGORIES } from "@/lib/news-categories";
import { WHATSAPP_CHANNEL, WhatsAppFollowButton } from "@/components/site/FollowAlerts";
import { Button } from "@/components/ui/button";

const CATEGORIES = PRIMARY_CATEGORIES.map((c) => ({ label: c.label, slug: c.slug }));

const SOCIALS = [
  { label: "X (Twitter)", href: "https://x.com/Mwenendo360" },
  { label: "Facebook", href: "https://www.facebook.com/mwenendoafrika/" },
  { label: "LinkedIn", href: "https://www.linkedin.com/company/mwenendo-africa/" },
  { label: "WhatsApp", href: WHATSAPP_CHANNEL },
  // YouTube and Instagram are listed again only when live accounts exist:
  // a placeholder link is a broken trust signal.
];

const LEGAL = [
  { label: "Editorial Policy", to: "/news/editorial-policy" },
  { label: "Corrections", to: "/news/corrections" },
  { label: "Privacy Policy", to: "/news/privacy" },
  { label: "Terms of Service", to: "/news/terms" },
];

export function NewsFooter() {
  const { isAdmin } = usePostPermissions();
  const { user, signInWithGoogle } = useFirebaseAuth();

  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  const onSubscribe = async (e: React.FormEvent) => {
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
        source: "footer",
      });
      setEmail("");
      toast.success(
        res.already
          ? "You're already on the list for breaking alerts."
          : "You're subscribed. Breaking alerts will land in your inbox.",
      );
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <footer className="border-t-2 border-foreground/10 bg-muted/40">
      <div className="mx-auto max-w-[1500px] px-4 py-6 sm:px-6 md:py-12 lg:px-8">
        {/* Top row: brand + newsletter */}
        <div className="grid gap-6 md:grid-cols-2 md:gap-10 lg:grid-cols-3">
          {/* Brand */}
          <div className="hidden md:block lg:col-span-1">
            <Link to="/news" className="flex items-center gap-2">
              <MwenendoLogo className="h-14 w-14 shrink-0 object-contain" />
            </Link>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-muted-foreground">
              Mwenendo is a fast-paced digital news platform focused on Africa’s current affairs,
              economy, money, markets, businesses and the people behind them. We strive to make
              sense of Africa's economy, one story at a time.{"\u00a0\n\n\n"}Watch latest{"\u00a0"}
              Africa Business News at Mwenendo TV
            </p>

            <div className="mt-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
                Follow us
              </p>
              <ul className="mt-2 flex flex-wrap gap-3">
                {SOCIALS.map((s) => (
                  <li key={s.label}>
                    <a
                      href={s.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    >
                      {s.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Columns: About + Categories + Legal */}
          <div className="hidden md:grid md:grid-cols-3 md:gap-8">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
                About
              </p>
              <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                <li>
                  <Link to="/news/tv" className="font-semibold text-brand hover:underline">
                    Mwenendo TV
                  </Link>
                </li>
                <li>
                  <Link
                    to="/news/billionaire-index"
                    search={{}}
                    className="font-semibold text-foreground hover:underline"
                  >
                    Billionaire Index
                  </Link>
                </li>
                <li>
                  <Link to="/news/about" className="hover:text-foreground">
                    About Us
                  </Link>
                </li>
                <li>
                  <Link to="/news/editorial-policy" className="hover:text-foreground">
                    Editorial Policy
                  </Link>
                </li>
                <li>
                  <Link to="/news/about" hash="contact" className="hover:text-foreground">
                    Contact Us
                  </Link>
                </li>
                <li>
                  <Link to="/news/advertise" className="hover:text-foreground">
                    Advertise With Us
                  </Link>
                </li>
                {isAdmin && (
                  <li>
                    <Link
                      to="/newsroom"
                      className="inline-flex items-center gap-1.5 font-semibold text-foreground hover:text-primary"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-primary" />
                      Newsroom
                    </Link>
                  </li>
                )}
              </ul>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
                Sections
              </p>
              <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                {CATEGORIES.map((c) => (
                  <li key={c.slug}>
                    <Link
                      to="/news/category/$category"
                      params={{ category: c.slug }}
                      className="inline-flex min-h-11 items-center rounded-md border border-border px-3 py-2 text-xs font-semibold hover:border-brand hover:text-brand md:min-h-0 md:border-0 md:p-0 md:text-sm md:font-normal"
                    >
                      {c.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
                Legal
              </p>
              <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                {LEGAL.map((l) => (
                  <li key={l.label}>
                    <Link to={l.to} className="hover:text-foreground">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Newsletter */}
          <div className="md:col-span-2 lg:col-span-1">
            <p className="hidden text-xs font-semibold uppercase tracking-wider text-foreground md:block">
              Newsletter
            </p>
            <p id="newsletter-desc" className="mt-2 hidden text-sm md:block text-muted-foreground">
              Get the Mwenendo News newsletter, the morning business briefing: the numbers, deals
              and policy moves that matter, before the market opens.
            </p>
            <form onSubmit={onSubscribe} className="flex gap-2 md:mt-3">
              <label htmlFor="newsletter-email" className="sr-only">
                Email address for the Mwenendo News newsletter
              </label>
              <input
                id="newsletter-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your@email.com"
                aria-describedby="newsletter-desc"
                className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <Button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-md bg-brand px-4 py-2 text-sm font-semibold text-brand-foreground hover:bg-brand/90 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                {busy ? "…" : "Subscribe"}
              </Button>
            </form>
            <div className="mt-3 grid gap-3 sm:flex sm:items-center">
              <WhatsAppFollowButton />
              <span className="hidden text-xs text-muted-foreground md:inline">
                Headlines on our WhatsApp channel.
              </span>
            </div>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-12 hidden flex-col items-start justify-between gap-4 border-t border-border pt-6 text-xs text-muted-foreground md:flex md:flex-row md:items-center">
          <p suppressHydrationWarning>
            © {new Date().getFullYear()} Mwenendo News. All rights reserved. An independent digital
            news platform.
          </p>
          <div className="flex items-center gap-4">
            {isAdmin && (
              <Link
                to="/newsroom"
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground shadow-sm hover:bg-accent hover:text-primary"
              >
                <ExternalLink className="h-3.5 w-3.5 text-primary" />
                Newsroom
              </Link>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
}
