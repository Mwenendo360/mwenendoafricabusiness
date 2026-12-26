import { createFileRoute, Link } from "@tanstack/react-router";
import { SubpageHeader } from "@/components/news/SubpageHeader";
import { NewsDisclaimer } from "@/components/news/NewsDisclaimer";
import { NewsFooter } from "@/components/site/NewsFooter";

export const Route = createFileRoute("/news/editorial-policy")({
  head: () => ({
    meta: [
      { title: "Editorial Policy — Mwenendo News" },
      {
        name: "description",
        content:
          "The journalism, sourcing, AI transparency, accuracy, and corrections standards Mwenendo News works to.",
      },
    ],
  }),
  component: EditorialPolicyPage,
});

const SECTIONS = [
  {
    id: "mission",
    title: "1. Our mission",
    body: "Mwenendo exists to make Africa's economy easier to understand. We help readers make sense of business, markets, public finance, entrepreneurs and policy in plain English without unnecessary jargon.",
  },
  {
    id: "clarity",
    title: "2. Clarity and explanation",
    body: "Every story focuses on what happened, who is affected and what it means for readers' money, businesses and opportunities. International currency figures carry clear KSh conversions alongside the original currency.",
  },
  {
    id: "sourcing",
    title: "3. Sourcing and verification",
    body: "Facts, dates and figures are verified against credible primary documents, regulatory filings, official statements or multiple independent reports before publication.",
  },
  {
    id: "ai",
    title: "4. Use of AI",
    body: "Mwenendo uses AI-assisted tools for source monitoring, research synthesis, copy structuring and illustrative artwork. Editorial standards, verification gates and final accountability remain strictly with human editors.",
  },
  {
    id: "attribution",
    title: "5. Attribution and linking",
    body: "When reporting builds on another newsroom's exclusive, official data or public filing, Mwenendo credits the originating source explicitly and links directly where public links exist.",
  },
  {
    id: "accuracy",
    title: "6. Accuracy and corrections",
    body: "When a factual error occurs, we update the story promptly and record the correction transparently. See our Corrections page for how to request a review.",
  },
  {
    id: "fairness",
    title: "7. Fairness and right of reply",
    body: "Individuals and organisations facing serious criticism or allegations are given fair opportunity to respond, with their responses reflected accurately in the published report.",
  },
  {
    id: "harm",
    title: "8. Harm, safety and sensitive stories",
    body: "We weigh public interest carefully when covering vulnerable individuals, ongoing court proceedings, medical emergencies or security incidents, avoiding gratuitous detail.",
  },
  {
    id: "independence",
    title: "9. Independence and conflicts",
    body: "Editorial decisions are strictly separated from commercial sponsorships or advertising relationships. Any commercial partnerships are clearly labelled.",
  },
  {
    id: "privacy",
    title: "10. Privacy and images",
    body: "Cover photography and AI-generated illustrations are labelled clearly. Private personal data is never published without overriding public interest.",
  },
  {
    id: "complaints",
    title: "11. Complaints",
    body: "Readers may escalate editorial complaints or correction requests to editorial@mwenendoafrica.business for prompt newsroom review.",
  },
];

function EditorialPolicyPage() {
  return (
    <div id="news-top" className="min-h-screen bg-background">
      <SubpageHeader current="/news/editorial-policy" />

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <NewsDisclaimer className="mb-6" />

        <p className="text-xs font-semibold uppercase tracking-wider text-brand">Standards</p>
        <h1 className="mt-2 font-serif text-3xl font-black leading-tight sm:text-5xl">
          Mwenendo News Editorial Policy
        </h1>
        <p className="mt-5 text-lg leading-relaxed text-muted-foreground">
          These are the standards our newsroom works to. They apply to every story we publish,
          whether it was drafted by an editor, assembled by our AI-assisted pipeline, or both. Our
          promise is simple: clear, accessible, independent journalism that helps readers understand
          the money, markets, businesses and people shaping their lives, with Kenya and Africa first
          and the global context that matters.
        </p>

        <nav className="mt-8 rounded-xl border border-border bg-muted/40 p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
            On this page
          </p>
          <ul className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
            {SECTIONS.map((sec) => (
              <li key={sec.id}>
                <a
                  href={`#${sec.id}`}
                  className="text-muted-foreground hover:text-foreground hover:underline"
                >
                  {sec.title.replace(/^\d+\.\s*/, "")}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        {SECTIONS.map((sec) => (
          <section key={sec.id} id={sec.id} className="mt-10 scroll-mt-24">
            <h2 className="font-serif text-2xl font-bold">{sec.title}</h2>
            <div className="mt-3 space-y-3 leading-relaxed text-foreground/90">
              <p>{sec.body}</p>
              {sec.id === "accuracy" && (
                <p>
                  Read our full{" "}
                  <Link to="/news/corrections" className="font-semibold text-brand underline">
                    Corrections &amp; Clarifications Policy
                  </Link>
                  .
                </p>
              )}
            </div>
          </section>
        ))}
      </main>

      <NewsFooter />
    </div>
  );
}
