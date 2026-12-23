import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2 } from "lucide-react";
import { NewArticleDesk } from "@/components/news/NewArticleDesk";
import { getMyNewsroomRole } from "@/lib/newsroom/board.functions";
import { parseNewArticleSearch, type NewArticleStart } from "@/lib/newsroom/newsroom-search";

export const Route = createFileRoute("/news/new")({
  validateSearch: parseNewArticleSearch,
  component: NewArticlePage,
});

function NewArticlePage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const roleFn = useServerFn(getMyNewsroomRole);
  const roleQ = useQuery({
    queryKey: ["my-newsroom-role"],
    queryFn: async () => {
      const res = await roleFn();
      if (!res || typeof res !== "object" || !("role" in res)) {
        throw new Error("Could not load newsroom role");
      }
      return res;
    },
    staleTime: 60_000,
  });

  if (roleQ.isLoading) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const start: NewArticleStart = search.start ?? "write";

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <Link
            to="/newsroom"
            search={{ section: "Board" }}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Workflow board
          </Link>
          <h1 className="mt-2 font-display text-2xl font-black">New article</h1>
        </div>
      </div>

      <NewArticleDesk
        role={roleQ.data?.role ?? "admin"}
        start={start}
        onStart={(next) =>
          void navigate({ to: "/news/new", search: { start: next }, replace: true })
        }
        onSaved={(id) => {
          if (id) {
            void navigate({ to: "/news/edit/$id", params: { id } });
          } else {
            void navigate({ to: "/newsroom", search: { section: "Board" } });
          }
        }}
        onCancel={() => void navigate({ to: "/newsroom", search: { section: "Board" } })}
      />
    </div>
  );
}
