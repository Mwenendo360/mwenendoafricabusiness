import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Bell, CheckCircle2, Loader2, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFirebaseAuth } from "@/lib/firebase/auth-context";
import { saveSubscriberAlert } from "@/lib/firebase/news";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import type { RelatedCard } from "@/components/news/ReadNext";

const WHATSAPP_CHANNEL = "https://whatsapp.com/channel/0029Vb8kbmODeONAIh8lie0T";

type AudienceStory = RelatedCard & {
  geo_scope?: string | null;
  tags?: string[];
  geographies?: string[];
};

/** Keep the existing editorial ranking, selecting only identifiable Kenya coverage. */
function kenyaStories(items: AudienceStory[], currentSlug: string, now?: number) {
  const seen = new Set([currentSlug]);
  return items
    .filter((item) => {
      if (!item.slug || seen.has(item.slug)) return false;
      seen.add(item.slug);
      if (!item.published_at) return false;
      if (now !== undefined && Date.parse(item.published_at) > now) return false;
      const geography = [...(item.geographies ?? []), item.geo_scope ?? "", ...(item.tags ?? [])];
      return (
        geography.some((value) => /^(kenya|kenyan|ke|local)$/i.test(value)) ||
        /\b(kenya|kenyan|nairobi|mombasa|kisumu|cbk|nse|safaricom|ksh)\b/i.test(item.title)
      );
    })
    .slice(0, 2);
}

export function ArticleAudience({
  items,
  currentSlug,
}: {
  items: AudienceStory[];
  currentSlug: string;
}) {
  const { user, signInWithGoogle } = useFirebaseAuth();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const stories = kenyaStories(items, currentSlug, mounted ? Date.now() : undefined);

  useEffect(() => {
    if (user?.email && !email) {
      setEmail(user.email);
    }
  }, [user?.email, email]);

  async function subscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const activeUser = user ?? (await signInWithGoogle());
      if (!activeUser) {
        setError("Sign in with Google to save breaking alerts.");
        return;
      }
      await saveSubscriberAlert({
        uid: activeUser.uid,
        email: email.trim(),
        source: "article",
      });
      setSaved(true);
    } catch {
      setError("Your address could not be saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside
      aria-label="More Kenya news and breaking alerts"
      className="my-6 border-y border-border py-5 sm:my-8"
    >
      {stories.length > 0 && (
        <section aria-labelledby="kenya-read-next">
          <h2
            id="kenya-read-next"
            className="text-sm font-bold uppercase tracking-normal text-brand"
          >
            RELATED STORIES
          </h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {stories.map((story) => (
              <Link
                key={story.id}
                to="/news/$slug"
                params={{ slug: story.slug }}
                className="group flex min-w-0 items-start gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {story.cover_image_url && (
                  <img
                    src={displayNewsMediaUrl(story.cover_image_url)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-16 w-20 shrink-0 rounded-md object-cover"
                  />
                )}
                <span className="min-w-0 text-sm font-semibold leading-snug text-foreground group-hover:text-brand">
                  {story.title}
                  <ArrowRight aria-hidden="true" className="ml-1 inline h-3.5 w-3.5 text-brand" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
      <section
        aria-labelledby="article-breaking-alerts"
        className={stories.length ? "mt-5 border-t border-border pt-5" : ""}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id="article-breaking-alerts"
            className="flex items-center gap-2 text-base font-bold tracking-normal text-foreground"
          >
            <Bell aria-hidden="true" className="h-4 w-4 text-brand" /> Breaking alerts
          </h2>
          <Button
            asChild
            variant="outline"
            className="h-10 border-brand-accent/40 text-brand-accent hover:bg-brand-accent/10 hover:text-brand-accent"
          >
            <a href={WHATSAPP_CHANNEL} target="_blank" rel="noopener noreferrer">
              <MessageCircle aria-hidden="true" /> Follow on WhatsApp
            </a>
          </Button>
        </div>
        {saved ? (
          <p
            role="status"
            className="mt-3 flex items-start gap-2 text-sm leading-relaxed text-foreground"
          >
            <CheckCircle2
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-brand-accent"
            />
            You are subscribed to Mwenendo breaking alerts.
          </p>
        ) : (
          <>
            <p
              id="article-alerts-description"
              className="mt-2 text-sm leading-relaxed text-muted-foreground"
            >
              {"\n"}
            </p>
            <form onSubmit={subscribe} className="mt-3 flex flex-col gap-2 sm:flex-row">
              <label htmlFor="article-alerts-email" className="sr-only">
                Email address for breaking alerts
              </label>
              <Input
                id="article-alerts-email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="Your email address"
                aria-describedby="article-alerts-description"
                disabled={busy}
                className="h-11 min-w-0 flex-1 bg-background text-base md:text-base"
              />
              <Button
                type="submit"
                disabled={busy}
                className="h-11 bg-brand px-5 text-brand-foreground hover:bg-brand/90"
              >
                {busy ? (
                  <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                ) : (
                  <Bell aria-hidden="true" />
                )}
                {busy ? "Saving…" : "Sign up for alerts"}
              </Button>
            </form>
          </>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {error}
          </p>
        )}
      </section>
    </aside>
  );
}
