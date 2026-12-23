import { Mail } from "lucide-react";
import { AlertSignupForm, WhatsAppFollowButton } from "@/components/site/FollowAlerts";

/** Sign-up for the morning briefing and breaking alerts, placed high on the front page. */
export function BriefingSignup() {
  return (
    <section
      aria-labelledby="briefing-title"
      className="rounded-lg border border-border bg-muted/40 p-4 sm:p-5"
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] md:items-center">
        <div className="min-w-0">
          <h2
            id="briefing-title"
            className="flex items-center gap-2 font-serif text-base font-black uppercase tracking-[0.1em]"
          >
            <Mail className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" /> The morning business
            briefing
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            The numbers, deals and policy moves that matter in Kenya and Africa, in your inbox
            before the market opens. Free.
          </p>
        </div>
        <div className="min-w-0 space-y-2">
          <AlertSignupForm source="home-top" />
          <WhatsAppFollowButton className="w-full" />
        </div>
      </div>
    </section>
  );
}
