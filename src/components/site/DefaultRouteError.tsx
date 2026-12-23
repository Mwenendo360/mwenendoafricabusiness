import { useEffect } from "react";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { isDynamicImportError, reloadForStaleModules } from "@/lib/chunk-recovery";

export function DefaultRouteError({ error, reset }: ErrorComponentProps) {
  const isModuleError = isDynamicImportError(error);

  useEffect(() => {
    if (isModuleError) {
      reloadForStaleModules();
    }
  }, [isModuleError]);

  return (
    <main className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="font-headline text-2xl font-bold text-foreground">
        {isModuleError ? "Updating page" : "Unable to load this page"}
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {isModuleError
          ? "A newer version of this page is available. Reload to continue reading."
          : "Something went wrong while opening this section."}
      </p>
      <button
        type="button"
        onClick={() => {
          if (isModuleError && typeof window !== "undefined") {
            window.location.reload();
            return;
          }
          reset();
        }}
        className="mt-5 inline-flex items-center rounded-md bg-brand px-4 py-2 text-sm font-semibold text-brand-foreground"
      >
        {isModuleError ? "Reload page" : "Try again"}
      </button>
    </main>
  );
}
