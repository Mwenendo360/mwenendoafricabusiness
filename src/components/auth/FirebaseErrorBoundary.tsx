import { Component, type ErrorInfo, type ReactNode } from "react";
import { isDynamicImportError, reloadForStaleModules } from "@/lib/chunk-recovery";

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
  message: string;
  isModuleError: boolean;
};

export class FirebaseErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "", isModuleError: false };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || "An unexpected error occurred.",
      isModuleError: isDynamicImportError(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isDynamicImportError(error) && reloadForStaleModules()) {
      return;
    }
    console.error("Application error boundary caught:", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto max-w-xl px-4 py-16 text-center">
          <h2 className="font-headline text-2xl font-bold text-foreground">Something went wrong</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {this.state.isModuleError
              ? "This page was updated while you were browsing. Reload to get the latest version."
              : "We hit an unexpected issue while loading this section."}
          </p>
          <button
            type="button"
            onClick={() => {
              if (this.state.isModuleError && typeof window !== "undefined") {
                window.location.reload();
                return;
              }
              this.setState({ hasError: false, message: "", isModuleError: false });
            }}
            className="mt-5 inline-flex items-center rounded-md bg-brand px-4 py-2 text-sm font-semibold text-brand-foreground"
          >
            {this.state.isModuleError ? "Reload page" : "Try again"}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
