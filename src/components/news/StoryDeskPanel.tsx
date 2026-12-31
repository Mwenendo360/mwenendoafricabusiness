import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Newspaper, Plus, Trash2, Archive, ArchiveRestore, Pencil, Loader2 } from "lucide-react";
import { useState } from "react";
import { NEWS_FORMATS } from "@/lib/news-formats";
import {
  createStory,
  listMyStories,
  archiveStory,
  deleteStory,
} from "@/lib/news-stories.functions";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TrendingHeadlinesPicker } from "@/components/news/TrendingHeadlinesPicker";
import { TrendingSocialPicker } from "@/components/news/TrendingSocialPicker";
import { SocialAccountsPanel } from "@/components/news/SocialAccountsPanel";
import { sendToIntake } from "@/lib/newsroom/intake-handoff";

/**
 * Desk sub-panels, split by job so the Desk tab stays focused:
 * - TrendingIdeasPanel: trending headlines and social pulse to start stories from.
 * - StartStoryPanel: pick a format and open a blank story.
 * - MyStoriesPanel: the editor's drafts with open / archive / delete.
 */

function useStoryActions() {
  const navigate = useNavigate();
  const createFn = useServerFn(createStory);
  const archiveFn = useServerFn(archiveStory);
  const deleteFn = useServerFn(deleteStory);
  const qc = useQueryClient();

  const createM = useMutation({
    mutationFn: (v: { format_slug: string; title: string }) => createFn({ data: v }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["my-news-stories"] });
      navigate({ to: "/newsroom/story/$id/plan", params: { id: res.story.id } });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to create story"),
  });
  const archiveM = useMutation({
    mutationFn: (v: { id: string; archived: boolean }) => archiveFn({ data: v }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-news-stories"] });
      toast.success("Updated");
    },
  });
  const deleteM = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-news-stories"] });
      toast.success("Deleted");
    },
  });

  return { createM, archiveM, deleteM };
}

/** Trending headlines and social pulse — idea feeds that send stories straight into Write from sources. */
export function TrendingIdeasPanel() {
  return (
    <Tabs defaultValue="headlines" className="w-full">
      <TabsList>
        <TabsTrigger value="headlines">Top headlines</TabsTrigger>
        <TabsTrigger value="social">Social pulse</TabsTrigger>
      </TabsList>
      <TabsContent value="headlines" className="mt-3">
        <TrendingHeadlinesPicker
          compact
          onUse={(h) => {
            const related = h.related_sources ?? [];
            const notes = [
              h.snippet ? `Lead summary:\n${h.snippet}` : "",
              related.length
                ? `Related coverage (${related.length}):\n${related
                    .map(
                      (r) =>
                        `- ${r.source || r.domain}: ${r.title}${r.snippet ? ` — ${r.snippet}` : ""}`,
                    )
                    .join("\n")}`
                : "",
              h.topic ? `Topic: ${h.topic}` : "",
            ]
              .filter(Boolean)
              .join("\n\n");
            sendToIntake({
              origin: "trending_headline",
              replace: true,
              title: h.headline,
              notes: notes || h.headline,
              urls: [h.url, ...related.map((r) => r.url)].filter(Boolean),
              sources: [
                {
                  url: h.url,
                  name: h.source,
                  domain: h.domain,
                  headline: h.headline,
                  published_at: h.publishedAt,
                },
                ...related.map((r) => ({
                  url: r.url,
                  name: r.source,
                  domain: r.domain,
                  headline: r.title,
                  published_at: r.publishedAt ?? null,
                })),
              ],
              format: h.lane === "breaking" ? "breaking-news" : "news-story",
              category: h.category || undefined,
              region: h.region as "KE" | "AF" | "WORLD" | undefined,
              breaking: h.lane === "breaking",
              verification_status:
                related.length >= 1 ? "multi_source" : "single_source",
              meta: {
                source_name: h.source || h.domain,
                captured_at: h.publishedAt ?? undefined,
              },
            });
          }}
          useLabel="Write from source"
        />
      </TabsContent>
      <TabsContent value="social" className="mt-3 space-y-4">
        <TrendingSocialPicker
          compact
          onUse={(p) => {
            const platformLabel = p.platform === "x" ? "X (Twitter)" : "Facebook";
            const snippet =
              p.snippet ||
              "(No post text captured. Open the link and transcribe the post before writing.)";
            const notes = [
              `Social post from ${p.author}${p.handle ? ` (${p.handle})` : ""} on ${platformLabel}`,
              p.publishedAt ? `Posted: ${p.publishedAt}` : "",
              snippet,
              "Verification note: treat social claims as unverified until corroborated by a primary source or official statement.",
            ]
              .filter(Boolean)
              .join("\n\n");
            sendToIntake({
              origin: "trending_social",
              replace: true,
              title: (p.snippet || `${p.author} on ${platformLabel}`).slice(0, 140),
              notes,
              urls: p.url ? [p.url] : [],
              sources: p.url
                ? [
                    {
                      url: p.url,
                      name: p.author,
                      domain: p.domain,
                      headline: (p.snippet || p.author).slice(0, 140),
                      official: Boolean(p.verified || p.monitored),
                      published_at: p.publishedAt,
                    },
                  ]
                : [],
              format: "news-story",
              verification_status: p.verified
                ? "verified_social"
                : p.monitored
                  ? "monitored_social"
                  : "unverified_social",
              meta: {
                source_name: p.author,
                platform: `${platformLabel}${p.handle ? ` · ${p.handle}` : ""}`,
                captured_at: p.publishedAt ?? undefined,
              },
            });
          }}
          useLabel="Write from source"
        />
        <SocialAccountsPanel />
      </TabsContent>
    </Tabs>
  );
}

/** Pick a format and open a blank story. */
export function StartStoryPanel() {
  const { createM } = useStoryActions();

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        Start a story
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {NEWS_FORMATS.map((f) => (
          <button
            key={f.slug}
            onClick={() => createM.mutate({ format_slug: f.slug, title: `Untitled ${f.title}` })}
            disabled={createM.isPending}
            className="text-left group rounded-2xl border border-border bg-card p-4 shadow-soft transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-elevated disabled:opacity-50"
          >
            <div className="flex items-start justify-between">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-gradient-primary text-primary-foreground">
                <Newspaper className="h-4 w-4" />
              </div>
              <Plus className="h-4 w-4 text-muted-foreground group-hover:text-primary" />
            </div>
            <h3 className="mt-3 text-sm font-semibold">{f.title}</h3>
            <p className="mt-1 text-xs text-muted-foreground line-clamp-2">{f.blurb}</p>
            <p className="mt-2 text-[10px] uppercase tracking-wide text-muted-foreground">
              ~{f.length.ideal} words · {f.fact_check_level} fact-check
            </p>
          </button>
        ))}
      </div>
    </section>
  );
}

/** The editor's drafts with open / archive / delete. */
export function MyStoriesPanel() {
  const listFn = useServerFn(listMyStories);
  const { archiveM, deleteM } = useStoryActions();
  const [showArchived, setShowArchived] = useState(false);

  const { data, isLoading } = useQuery({ queryKey: ["my-news-stories"], queryFn: () => listFn() });
  const stories = (data?.stories ?? []).filter((s: any) =>
    showArchived ? s.archived : !s.archived,
  );

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          My stories
        </h2>
        <button
          onClick={() => setShowArchived((v) => !v)}
          className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-surface"
        >
          {showArchived ? "Show active" : "Show archived"}
        </button>
      </div>
      {isLoading ? (
        <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : stories.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          {showArchived ? "No archived stories." : "No stories yet — pick a format above to begin."}
        </div>
      ) : (
        <div className="max-h-[70vh] overflow-y-auto pr-1">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {stories.map((s: any) => (
              <div key={s.id} className="rounded-2xl border border-border bg-card p-4 shadow-soft">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{s.headline || s.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{s.format_slug}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[10px] font-medium">
                    {s.status}
                  </span>
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Updated {new Date(s.updated_at).toLocaleDateString()}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <Link
                    to="/newsroom/story/$id/plan"
                    params={{ id: s.id }}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs hover:bg-surface"
                  >
                    <Pencil className="h-3 w-3" /> Open
                  </Link>
                  <button
                    onClick={() => archiveM.mutate({ id: s.id, archived: !s.archived })}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs hover:bg-surface"
                  >
                    {s.archived ? (
                      <>
                        <ArchiveRestore className="h-3 w-3" /> Unarchive
                      </>
                    ) : (
                      <>
                        <Archive className="h-3 w-3" /> Archive
                      </>
                    )}
                  </button>
                  <button
                    onClick={() => {
                      if (confirm("Delete this story?")) deleteM.mutate(s.id);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-destructive/40 bg-card px-2 py-1 text-xs text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-3 w-3" /> Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
