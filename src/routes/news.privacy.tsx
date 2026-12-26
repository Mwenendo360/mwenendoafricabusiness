import { createFileRoute } from "@tanstack/react-router";
import { SubpageHeader } from "@/components/news/SubpageHeader";
import { NewsFooter } from "@/components/site/NewsFooter";

export const Route = createFileRoute("/news/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — Mwenendo News" },
      {
        name: "description",
        content:
          "How Mwenendo News handles email alert subscriptions, privacy-friendly analytics, cookies, and reader preferences.",
      },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <div id="news-top" className="min-h-screen bg-background">
      <SubpageHeader current="/news/privacy" />

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-brand">PRIVACY POLICY</p>
        <h1 className="mt-2 font-serif text-3xl font-black leading-tight sm:text-5xl">
          How Mwenendo handles your data
        </h1>
        <p className="mt-4 text-sm text-muted-foreground">Last updated: 4 October 2026</p>

        <section id="collect" className="mt-10 scroll-mt-24">
          <h2 className="font-serif text-2xl font-bold">1. What we collect</h2>
          <div className="mt-3 space-y-3 leading-relaxed text-foreground/90">
            <p>
              Reading Mwenendo News does not require creating an account. We collect only the
              information necessary to deliver requested services:
            </p>
            <ul className="list-disc space-y-2 pl-5">
              <li>
                <strong>Newsletter and breaking alert emails:</strong> stored only when you submit
                your address to subscribe.
              </li>
              <li>
                <strong>Notification preferences:</strong> push subscription tokens are stored only
                if you allow push notifications on your device.
              </li>
              <li>
                <strong>Staff accounts:</strong> sign-in details for Mwenendo editors. Readers do
                not need an account.
              </li>
            </ul>
          </div>
        </section>

        <section id="cookies" className="mt-10 scroll-mt-24">
          <h2 className="font-serif text-2xl font-bold">2. Cookies and local storage</h2>
          <div className="mt-3 space-y-3 leading-relaxed text-foreground/90">
            <p>
              We use privacy-friendly analytics to count visits. Your browser also stores small
              preferences on your device, for example whether you dismissed the Install App banner
              or saved your consent choice.
            </p>
          </div>
        </section>

        <section id="contact" className="mt-10 scroll-mt-24">
          <h2 className="font-serif text-2xl font-bold">3. Your rights and contact</h2>
          <div className="mt-3 space-y-3 leading-relaxed text-foreground/90">
            <p>
              You may unsubscribe from email alerts at any time or contact{" "}
              <a href="mailto:privacy@mwenendoafrica.business" className="font-semibold text-brand underline">
                privacy@mwenendoafrica.business
              </a>{" "}
              to request access or deletion of your subscription record.
            </p>
          </div>
        </section>
      </main>

      <NewsFooter />
    </div>
  );
}
