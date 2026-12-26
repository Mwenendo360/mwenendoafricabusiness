import { createFileRoute } from "@tanstack/react-router";
import { ShieldCheck, Scale, Newspaper, Mail } from "lucide-react";
import { SubpageHeader } from "@/components/news/SubpageHeader";
import { NewsFooter } from "@/components/site/NewsFooter";

export const Route = createFileRoute("/news/about")({
  head: () => ({
    meta: [
      { title: "About Mwenendo News — Africa Business Journalism" },
      {
        name: "description",
        content:
          "Mwenendo News is an independent publication helping people understand the money, markets, companies and economic decisions shaping Africa.",
      },
    ],
  }),
  component: AboutPage,
});

function AboutPage() {
  return (
    <div id="news-top" className="min-h-screen bg-background">
      <SubpageHeader current="/news/about" />

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-brand">ABOUT MWENENDO</p>
        <h1 className="mt-2 font-serif text-3xl font-black leading-tight sm:text-5xl">
          Making sense of Africa&apos;s economy, one story at a time
        </h1>
        <p className="mt-5 text-lg leading-relaxed text-muted-foreground">
          Mwenendo News is a modern, independent publication helping people understand the money,
          markets, companies and economic decisions shaping their lives, businesses and
          opportunities. We strive to connect our readers to the global developments that move
          markets.
        </p>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
          We focus on money, markets, businesses and the people behind them. Our job is not only to
          report what happened, but to explain why it matters, who is affected and what it means for
          you, in plain language and without jargon or hype.
        </p>

        <section id="newsroom" className="mt-10 scroll-mt-24">
          <h2 className="font-serif text-2xl font-bold">What we do</h2>
          <p className="mt-3 leading-relaxed text-foreground/90">
            Every story begins with a question a reader would actually ask, and ends with a clear
            answer. We gather reporting leads from credible newspapers, broadcasters, official
            government and state-agency communications, and monitored public social accounts. Each
            lead is researched, checked against independent sources, written in our house style and
            scored for accuracy and public interest before it is published. Stories that cannot be
            verified are not published.
          </p>
          <p className="mt-3 leading-relaxed text-foreground/90">
            Beyond reporting the facts, we give the context, the evidence and the people behind the
            story, so you can understand not only what happened, but what it means for your money,
            your work and your opportunities.
          </p>
        </section>

        <section className="mt-10">
          <h2 className="font-serif text-2xl font-bold">How AI is used here</h2>
          <p className="mt-3 leading-relaxed text-foreground/90">
            We are open about this. Mwenendo is AI-assisted. Automation helps us monitor sources,
            research, draft and structure copy, translate figures into local context and prepare
            summaries at speed. It does not replace editorial judgement. Human editors set the
            standards the system works to, review sensitive and high-risk stories, and stay
            accountable for what appears on the site.
          </p>
        </section>

        <section className="mt-10 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-card p-5">
            <ShieldCheck className="h-5 w-5 text-brand" aria-hidden="true" />
            <h3 className="mt-3 text-base font-semibold">Verified first</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              We check every claim against independent sources before publishing, and link to
              primary documents.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <Scale className="h-5 w-5 text-brand" aria-hidden="true" />
            <h3 className="mt-3 text-base font-semibold">Plain figures</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              International figures carry clear Kenyan Shilling conversions and direct comparisons
              for readers.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <Newspaper className="h-5 w-5 text-brand" aria-hidden="true" />
            <h3 className="mt-3 text-base font-semibold">Six core pillars</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Corporate Watch, African Markets, African Economy, Entrepreneurs, Billionaires Watch,
              and Current Affairs.
            </p>
          </div>
        </section>

        <section
          id="contact"
          className="mt-12 scroll-mt-24 rounded-xl border border-border bg-card p-6"
        >
          <h2 className="font-serif text-2xl font-bold">Contact the newsroom</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            For news tips, right of reply, or editorial enquiries, reach the desk directly.
          </p>
          <a
            href="mailto:editorial@mwenendoafrica.business"
            className="mt-3 inline-flex items-center gap-2 text-sm font-bold text-brand hover:underline"
          >
            <Mail className="h-4 w-4" aria-hidden="true" /> editorial@mwenendoafrica.business
          </a>
        </section>
      </main>

      <NewsFooter />
    </div>
  );
}
