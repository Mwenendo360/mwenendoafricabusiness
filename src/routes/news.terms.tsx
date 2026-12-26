import { createFileRoute, Link } from "@tanstack/react-router";
import { SubpageHeader } from "@/components/news/SubpageHeader";
import { NewsFooter } from "@/components/site/NewsFooter";

export const Route = createFileRoute("/news/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — Mwenendo News" },
      {
        name: "description",
        content:
          "Terms of service for reading Mwenendo News, receiving alerts, and using Mwenendo market tools.",
      },
    ],
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <div id="news-top" className="min-h-screen bg-background">
      <SubpageHeader current="/news/terms" />

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-brand">
          TERMS OF SERVICE
        </p>
        <h1 className="mt-2 font-serif text-3xl font-black leading-tight sm:text-5xl">
          Terms for using Mwenendo
        </h1>
        <p className="mt-4 text-sm text-muted-foreground">Last updated: 4 October 2026</p>
        <p className="mt-5 text-lg leading-relaxed text-muted-foreground">
          These terms apply when you read from Mwenendo News on mwenendoafrica.business, receive our alerts,
          or use the Mwenendo news connector. Mwenendo is published by Mwenendo Media. By using the
          service you agree to these terms.
        </p>

        <section id="service" className="mt-10 scroll-mt-24">
          <h2 className="font-serif text-2xl font-bold">1. The service</h2>
          <div className="mt-3 space-y-3 leading-relaxed text-foreground/90">
            <p>
              Mwenendo is an independent Kenya and Africa business news publication covering African
              business, markets, the economy, entrepreneurs and billionaires. Reading the site is
              free and does not require an account.
            </p>
          </div>
        </section>

        <section id="not-advice" className="mt-10 scroll-mt-24">
          <h2 className="font-serif text-2xl font-bold">
            2. Information only, not financial advice
          </h2>
          <div className="mt-3 space-y-3 leading-relaxed text-foreground/90">
            <p>
              Our journalism, Data Focus figures and market information are provided for general
              information. Nothing we publish is investment, financial, legal or tax advice, or a
              recommendation to buy or sell any asset. Market prices shown on the site come from a
              third-party widget and may be delayed. Check important facts with the original source
              and take professional advice before making decisions.
            </p>
          </div>
        </section>

        <section id="accuracy" className="mt-10 scroll-mt-24">
          <h2 className="font-serif text-2xl font-bold">3. Accuracy and corrections</h2>
          <div className="mt-3 space-y-3 leading-relaxed text-foreground/90">
            <p>
              We work to the standards in our{" "}
              <Link to="/news/editorial-policy" className="font-semibold text-brand underline">
                Editorial Policy
              </Link>{" "}
              and correct errors promptly. We cannot guarantee that every item is complete, current
              or free of error, and we may update or remove content at any time.
            </p>
          </div>
        </section>

        <section id="ip" className="mt-10 scroll-mt-24">
          <h2 className="font-serif text-2xl font-bold">4. Copyright and reuse</h2>
          <div className="mt-3 space-y-3 leading-relaxed text-foreground/90">
            <p>
              Articles, headlines, graphics, cards and the Mwenendo name and logo belong to Mwenendo
              Media or its licensors. You may read and share links to our stories and quote short
              extracts with clear credit and a link to the original article.
            </p>
          </div>
        </section>
      </main>

      <NewsFooter />
    </div>
  );
}
