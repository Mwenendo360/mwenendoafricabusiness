import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2, ShieldAlert } from "lucide-react";
import { PostEditorForm, type EditablePost } from "@/components/news/PostEditorForm";
import { getPostForEdit } from "@/lib/news-posts.functions";
import { getMyNewsroomRole } from "@/lib/newsroom/board.functions";

export const Route = createFileRoute("/news/edit/$id")({
  component: EditArticlePage,
});

function EditArticlePage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const getPostFn = useServerFn(getPostForEdit);
  const roleFn = useServerFn(getMyNewsroomRole);

  const postQ = useQuery({
    queryKey: ["news-post-edit", id],
    queryFn: () => getPostFn({ data: { id } }),
  });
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

  if (postQ.isLoading || roleQ.isLoading) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (postQ.isError || !postQ.data?.post) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-muted-foreground" />
        <h1 className="mt-3 text-lg font-semibold">Article not found</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {postQ.error instanceof Error ? postQ.error.message : "Could not load this article."}
        </p>
        <Link
          to="/newsroom"
          search={{ section: "Editorial", view: "progress", tab: "board" }}
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Back to In progress
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <Link
          to="/newsroom"
          search={{ section: "Editorial", view: "progress", tab: "board" }}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to In progress
        </Link>
      </div>

      <PostEditorForm
        post={postQ.data.post as unknown as EditablePost}
        role={roleQ.data?.role ?? "admin"}
        onSaved={() => {
          void postQ.refetch();
        }}
        onCancel={() =>
          void navigate({
            to: "/newsroom",
            search: { section: "Editorial", view: "progress", tab: "board" },
          })
        }
      />
    </div>
  );
}
