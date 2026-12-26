import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { UnifiedNewsroom } from "@/components/news/UnifiedNewsroom";
import { parseNewsroomSearch } from "@/lib/newsroom/newsroom-search";

export const Route = createFileRoute("/newsroom")({
  validateSearch: parseNewsroomSearch,
  component: NewsroomPage,
});

function NewsroomLoadingFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-8 text-sm text-muted-foreground">
      Loading Mwenendo Newsroom…
    </div>
  );
}

function NewsroomPage() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <NewsroomLoadingFallback />;
  }

  return <UnifiedNewsroom />;
}
