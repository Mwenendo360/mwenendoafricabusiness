import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Mail } from "lucide-react";
import { SubpageHeader } from "@/components/news/SubpageHeader";
import { NewsFooter } from "@/components/site/NewsFooter";

export const Route = createFileRoute("/news/corrections")({
  head: () => ({
    meta: [
      { title: "Corrections & Clarifications Policy — Mwenendo News" },
      {
        name: "description",
        content:
          "Mwenendo News correction policy, accuracy standards, and reader correction request procedure.",
      },
    ],
  }),
  component: CorrectionsPage,
});

function CorrectionsPage() {
  return (
    <div id="news-top" className="min-h-screen bg-background">
      <SubpageHeader current="/news/corrections" />

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-brand">ACCOUNTABILITY</p>
        <h1 className="mt-2 font-serif text-3xl font-black leading-tight sm:text-5xl">
          Corrections &amp; Clarifications
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
          Our standard is complete accuracy. When we make a factual mistake, we correct it
          transparently and promptly.
        </p>

        <div className="mt-8 space-y-6 text-sm leading-relaxed text-foreground/90">
          <section className="rounded-xl border border-border bg-card p-6 space-y-3">
            <h2 className="flex items-center gap-2 font-serif text-lg font-bold text-foreground">
              <CheckCircle2 className="h-5 w-5 text-brand" aria-hidden="true" /> How Corrections
              Work
            </h2>
            <p>
              When a factual error is identified in a published article, the copy is revised
              immediately. A dated correction footnote is appended directly to the article stating
              clearly what was updated, the date of the change, and the verified facts.
            </p>
          </section>

          <section className="rounded-xl border border-border bg-card p-6 space-y-3">
            <h2 className="font-serif text-lg font-bold text-foreground">
              Requesting a Review or Correction
            </h2>
            <p>
              If you believe a figure, statement, or quote in our reporting is incorrect, please
              email our editorial desk with the article link, the disputed text, and primary
              documentation:
            </p>
            <p className="pt-2">
              <a
                href="mailto:corrections@mwenendoafrica.business"
                className="inline-flex items-center gap-2 font-bold text-brand hover:underline"
              >
                <Mail className="h-4 w-4" aria-hidden="true" /> corrections@mwenendoafrica.business
              </a>
            </p>
          </section>
        </div>
      </main>

      <NewsFooter />
    </div>
  );
}
