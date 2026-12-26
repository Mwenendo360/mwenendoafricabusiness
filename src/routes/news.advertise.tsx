import { createFileRoute } from "@tanstack/react-router";
import { Mail, Megaphone } from "lucide-react";
import { SubpageHeader } from "@/components/news/SubpageHeader";
import { NewsFooter } from "@/components/site/NewsFooter";

export const Route = createFileRoute("/news/advertise")({
  head: () => ({
    meta: [
      { title: "Advertise With Mwenendo News" },
      {
        name: "description",
        content:
          "Reach decision-makers, investors, entrepreneurs, and finance professionals across Kenya and Africa.",
      },
    ],
  }),
  component: AdvertisePage,
});

function AdvertisePage() {
  return (
    <div id="news-top" className="min-h-screen bg-background">
      <SubpageHeader current="/news/advertise" />

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-brand">
          COMMERCIAL PARTNERSHIPS
        </p>
        <h1 className="mt-2 font-serif text-3xl font-black leading-tight sm:text-5xl">
          Advertise on Mwenendo
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
          Connect your brand with high-intent readers, executives, institutional investors, and
          policy shapers across Kenya and Africa.
        </p>

        <div className="mt-8 rounded-xl border border-border bg-card p-6 sm:p-8 space-y-4">
          <h2 className="flex items-center gap-2 font-serif text-xl font-bold">
            <Megaphone className="h-5 w-5 text-brand" aria-hidden="true" /> Sponsorship &amp;
            Display Opportunities
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            We offer bespoke commercial integrations, newsletter sponsorships, data report branding,
            and category-aligned advertising that respects user privacy and preserves editorial
            independence.
          </p>
          <div className="border-t border-border pt-4">
            <p className="text-sm font-semibold text-foreground">Direct Commercial Desk:</p>
            <a
              href="mailto:advertising@mwenendoafrica.business"
              className="mt-2 inline-flex items-center gap-2 text-sm font-bold text-brand hover:underline"
            >
              <Mail className="h-4 w-4" aria-hidden="true" /> advertising@mwenendoafrica.business
            </a>
          </div>
        </div>
      </main>

      <NewsFooter />
    </div>
  );
}
