import { createFileRoute } from "@tanstack/react-router";
import { MwenendoTvPage } from "@/components/news/MwenendoTvPage";
import { NewsFooter } from "@/components/site/NewsFooter";

export const Route = createFileRoute("/news/tv")({
  head: () => ({
    meta: [
      { title: "Mwenendo TV — Business & Economy Video Bulletins" },
      {
        name: "description",
        content:
          "Watch verified Kenya and Africa business stories, market data, and video analysis on Mwenendo TV.",
      },
    ],
  }),
  component: TvRoute,
});

function TvRoute() {
  return (
    <div className="min-h-screen bg-background">
      <MwenendoTvPage />
      <NewsFooter />
    </div>
  );
}
