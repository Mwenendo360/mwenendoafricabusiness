import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";

export function PublicNewsUnavailable() {
  return (
    <section role="status" className="mx-auto max-w-2xl px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold">News temporarily unavailable</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Please try again shortly. You can still browse Mwenendo’s sections.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
        <Button variant="outline" onClick={() => window.location.reload()}>
          <RefreshCw className="h-4 w-4" /> Try again
        </Button>
        <Link to="/news" className="text-sm font-semibold text-brand underline">
          Back to Mwenendo
        </Link>
      </div>
    </section>
  );
}
