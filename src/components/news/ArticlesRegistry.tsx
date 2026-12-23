import { Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  PenSquare,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { getArticleRegistry } from "@/lib/newsroom/board.functions";
import { clearPublishedPosts } from "@/lib/news-posts.functions";
import { BOARD_COLUMNS, can, type BoardColumn, type NewsroomRole } from "@/lib/newsroom/roles";
import type { NewsroomSearch } from "@/lib/newsroom/newsroom-search";
import { CATEGORY_OPTIONS } from "@/components/news/PostEditorForm";
import { NEWS_CATEGORIES } from "@/lib/news-categories";
import { PendingEditBadge, PendingEditsNotice } from "@/components/news/PendingEdits";
import { formatNairobiDateTime } from "@/lib/newsroom/time";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const pillarLabel = (slug: string | null) =>
  NEWS_CATEGORIES.find((c) => c.slug === slug)?.label ?? null;
const when = (iso: string | null) => (iso ? formatNairobiDateTime(iso) : "");
const isStage = (v: string | undefined): v is BoardColumn => BOARD_COLUMNS.some((c) => c.id === v);

const STAGE_TONE: Record<BoardColumn, string> = {
  draft: "bg-muted text-muted-foreground",
  in_work: "border border-border text-foreground",
  ready: "bg-brand-soft text-brand",
  scheduled: "bg-brand-ink text-brand-foreground",
  published: "bg-brand-accent/15 text-brand-accent",
};

type Filters = {
  q: string;
  stage: BoardColumn | "all";
  pillar: string;
  mine: boolean;
  page: number;
};

/** Every article in one table, with search and filters. A writer sees their own; editors and above see all. */
export function ArticlesRegistry({ role }: { role: NewsroomRole }) {
  const staff = can(role, "editAnyArticle");
  const isChiefOrAdmin = can(role, "approve");
  const rawSearch = useSearch({ strict: false });
  const search = (rawSearch ?? {}) as NewsroomSearch;
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const listFn = useServerFn(getArticleRegistry);
  const clearPublishedFn = useServerFn(clearPublishedPosts);
  const [clearing, setClearing] = useState(false);

  const handleClearPublished = async () => {
    setClearing(true);
    try {
      const res = await clearPublishedFn({ data: {} });
      toast.success(
        res.deletedCount > 0
          ? `Cleared ${res.deletedCount} published ${res.deletedCount === 1 ? "article" : "articles"}.`
          : "No published articles left to clear.",
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["newsroom-articles"] }),
        queryClient.invalidateQueries({ queryKey: ["newsroom-board"] }),
        queryClient.invalidateQueries({ queryKey: ["firebase-articles"] }),
        queryClient.invalidateQueries({ queryKey: ["firebase-admin-counts"] }),
        queryClient.invalidateQueries({ queryKey: ["news-published"] }),
      ]);
      await router.invalidate();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not clear published articles right now.",
      );
    } finally {
      setClearing(false);
    }
  };

  const filters: Filters = {
    q: search.q ?? "",
    stage: isStage(search.stage) ? search.stage : "all",
    pillar: CATEGORY_OPTIONS.some((c) => c.value === search.pillar) ? (search.pillar ?? "") : "",
    mine: staff && search.mine === true,
    page: search.page ?? 0,
  };
  const apply = (next: Filters) =>
    void navigate({
      to: "/newsroom",
      replace: true,
      search: (prev: Record<string, unknown>) => {
        const out: NewsroomSearch = {};
        if (prev.section) out.section = prev.section;
        if (next.q) out.q = next.q;
        if (next.stage !== "all") out.stage = next.stage;
        if (next.pillar) out.pillar = next.pillar;
        if (next.mine) out.mine = true;
        if (next.page > 0) out.page = next.page;
        return out;
      },
    });

  // The search box updates the list shortly after typing stops.
  const [typed, setTyped] = useState(filters.q);
  useEffect(() => {
    if (typed.trim() === filters.q) return;
    const t = setTimeout(() => apply({ ...filters, q: typed.trim(), page: 0 }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  const q = useQuery({
    queryKey: [
      "newsroom-articles",
      filters.q,
      filters.stage,
      filters.pillar,
      filters.mine,
      filters.page,
    ],
    queryFn: () =>
      listFn({
        data: {
          q: filters.q,
          stage: filters.stage,
          pillar: filters.pillar,
          onlyMine: filters.mine,
          page: filters.page,
        },
      }),
    placeholderData: keepPreviousData,
  });
  const total = q.data?.total ?? 0;
  const pageSize = q.data?.pageSize ?? 25;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const filtered = !!filters.q || filters.stage !== "all" || !!filters.pillar || filters.mine;
  const selectClass = "h-9 rounded-lg border border-border bg-card px-2 text-xs font-medium";

  return (
    <section aria-label="Articles" className="space-y-3">
      <PendingEditsNotice role={role} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-black">Articles</h2>
          <p className="text-xs text-muted-foreground">
            {staff ? "Every article in the newsroom." : "Your articles."}{" "}
            {q.data
              ? `${total.toLocaleString("en-GB")} ${total === 1 ? "article" : "articles"}${filtered ? " match" : ""}.`
              : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isChiefOrAdmin && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <button
                  type="button"
                  disabled={clearing}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/40 px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
                >
                  {clearing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Clear all published
                </button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Clear all published articles?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently removes every published article from the live Firestore edition
                    and archives their published lead/story statuses so you can start from scratch.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => void handleClearPublished()}
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  >
                    Clear all published
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <Link
            to="/news/new"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" /> New article
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3 shadow-soft">
        <label className="relative min-w-0 flex-1 basis-56">
          <span className="sr-only">Search articles</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            maxLength={120}
            placeholder="Search by headline, web address or author"
            className="h-9 w-full rounded-lg border border-border bg-background pl-8 pr-3 text-xs outline-hidden focus:border-primary"
          />
        </label>
        <select
          aria-label="Status"
          value={filters.stage}
          className={selectClass}
          onChange={(e) =>
            apply({ ...filters, stage: isStage(e.target.value) ? e.target.value : "all", page: 0 })
          }
        >
          <option value="all">All statuses</option>
          {BOARD_COLUMNS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Pillar"
          value={filters.pillar}
          className={selectClass}
          onChange={(e) => apply({ ...filters, pillar: e.target.value, page: 0 })}
        >
          <option value="">All pillars</option>
          {CATEGORY_OPTIONS.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        {staff && (
          <button
            type="button"
            aria-pressed={filters.mine}
            onClick={() => apply({ ...filters, mine: !filters.mine, page: 0 })}
            className={`h-9 rounded-lg border px-3 text-xs font-semibold ${filters.mine ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted"}`}
          >
            Only my articles
          </button>
        )}
        {filtered && (
          <button
            type="button"
            onClick={() => {
              setTyped("");
              apply({ q: "", stage: "all", pillar: "", mine: false, page: 0 });
            }}
            className="h-9 rounded-lg px-2 text-xs font-semibold text-muted-foreground underline-offset-2 hover:underline"
          >
            Clear filters
          </button>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-soft">
        {q.isLoading ? (
          <div className="grid min-h-40 place-items-center">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
        ) : q.isError || !q.data ? (
          <p role="alert" className="p-4 text-sm">
            {q.error instanceof Error ? q.error.message : "The articles could not be loaded."}
          </p>
        ) : q.data.rows.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {filtered
              ? "No article matches these filters."
              : "No articles yet. Start one with New article."}
          </p>
        ) : (
          <div className={`overflow-x-auto ${q.isFetching ? "opacity-70" : ""}`}>
            <Table className="min-w-[920px]">
              <TableHeader>
                <TableRow className="text-[11px] uppercase tracking-wide">
                  <TableHead className="w-[42%]">Headline</TableHead>
                  <TableHead>Pillar</TableHead>
                  <TableHead>Author</TableHead>
                  <TableHead className="text-right">Words</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Updated</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.rows.map((row) => {
                  const cleared = row.column === "published" || row.column === "scheduled";
                  const canOpen = staff || (row.mine && !cleared);
                  const stage = BOARD_COLUMNS.find((c) => c.id === row.column)?.label ?? row.column;
                  return (
                    <TableRow key={row.id} className="align-top text-xs">
                      <TableCell className="max-w-0">
                        {canOpen ? (
                          <Link
                            to="/news/edit/$id"
                            params={{ id: row.id }}
                            className="line-clamp-2 font-semibold leading-snug hover:underline"
                          >
                            {row.title || "Untitled article"}
                          </Link>
                        ) : (
                          <p className="line-clamp-2 font-semibold leading-snug">
                            {row.title || "Untitled article"}
                          </p>
                        )}
                        {row.excerpt && (
                          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                            {row.excerpt}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {pillarLabel(row.category) ?? "No pillar yet"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {row.author_name || "Not named"}
                        {row.mine && (
                          <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold">
                            Mine
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.words.toLocaleString("en-GB")}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${STAGE_TONE[row.column]}`}
                        >
                          {stage}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {when(row.column === "published" ? row.published_at : row.updated_at)}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1.5">
                          {row.column === "published" && (
                            <PendingEditBadge role={role} postId={row.id} />
                          )}
                          {canOpen && (
                            <Link
                              to="/news/edit/$id"
                              params={{ id: row.id }}
                              aria-label={`Edit ${row.title}`}
                              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] font-semibold hover:bg-muted"
                            >
                              <PenSquare className="h-3 w-3" /> Edit
                            </Link>
                          )}
                          {row.column === "published" && row.slug && (
                            <Link
                              to="/news/$slug"
                              params={{ slug: row.slug }}
                              aria-label={`View ${row.title} on the site`}
                              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-muted-foreground hover:bg-muted"
                            >
                              <ExternalLink className="h-3 w-3" /> View
                            </Link>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        {q.data && total > pageSize && (
          <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
            <span>
              Page {filters.page + 1} of {pages}
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={filters.page <= 0}
                onClick={() => apply({ ...filters, page: filters.page - 1 })}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 font-semibold text-foreground hover:bg-muted disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </button>
              <button
                type="button"
                disabled={filters.page + 1 >= pages}
                onClick={() => apply({ ...filters, page: filters.page + 1 })}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 font-semibold text-foreground hover:bg-muted disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
