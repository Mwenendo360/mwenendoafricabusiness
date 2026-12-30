import { createFileRoute, redirect } from "@tanstack/react-router";
import { parseNewArticleSearch } from "@/lib/newsroom/newsroom-search";

export const Route = createFileRoute("/news/new")({
  validateSearch: parseNewArticleSearch,
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/newsroom",
      search: {
        section: "Editorial",
        view: "write",
        tab: search.start === "sources" ? "sources" : "blank",
      },
      replace: true,
    });
  },
  component: () => null,
});
