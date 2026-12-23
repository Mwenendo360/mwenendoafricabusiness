import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Lightbulb, Loader2, Newspaper, ArrowRight, ExternalLink, Search } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  suggestOpinionTopics,
  listCommentaryCandidates,
  applyOpinionAngle,
  commissionOpinionLead,
  type OpinionTopic,
} from "@/lib/newsroom/opinion-desk.functions";

/**
 * Idea-first start for Opinion, Editorial and Commentary: suggest a topic from
 * Mwenendo's own coverage, or build the piece on published Mwenendo stories.
 * No external research required. With no storyId it creates the story itself.
 */
export function OpinionDeskPanel({
  storyId,
  formatSlug,
  formatTitle,
  onApplied,
  onCreated,
}: {
  storyId?: string;
  formatSlug: string;
  formatTitle: string;
  onApplied?: () => void;
  onCreated?: (storyId: string) => void;
}) {
  const suggestFn = useServerFn(suggestOpinionTopics);
  const applyFn = useServerFn(applyOpinionAngle);
  const createFn = useServerFn(commissionOpinionLead);
  const listFn = useServerFn(listCommentaryCandidates);

  const [topics, setTopics] = useState<OpinionTopic[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  const suggestM = useMutation({
    mutationFn: () => suggestFn({ data: { format_slug: formatSlug, count: 6 } }),
    onSuccess: (r) => {
      setTopics(r.topics);
      if (r.topics.length === 0) toast.message("No recent Mwenendo coverage to build on yet.");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not suggest topics"),
  });

  const candidates = useQuery({
    queryKey: ["opinion-candidates", query],
    queryFn: () => listFn({ data: { query, limit: 15 } }),
  });

  const applyM = useMutation({
    mutationFn: async (v: {
      topic?: string;
      angle?: string;
      key_argument?: string;
      post_ids: string[];
    }) => {
      const payload = {
        topic: v.topic ?? "",
        angle: v.angle ?? "",
        key_argument: v.key_argument ?? "",
        post_ids: v.post_ids,
      };
      if (storyId) {
        await applyFn({ data: { story_id: storyId, ...payload } });
        return { storyId };
      }
      const r = await createFn({ data: { format_slug: formatSlug, ...payload } });
      return { storyId: r.lead_id };
    },
    onSuccess: (r) => {
      if (storyId) {
        toast.success("Angle and outline added to the brief");
        onApplied?.();
      } else {
        toast.success("Sent to the Automated Desk: writing and verification now run automatically");
        onCreated?.(r.storyId);
      }
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not build the angle"),
  });

  function toggle(id: string) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 6),
    );
  }

  return (
    <section className="rounded-2xl border border-primary/30 bg-primary/[0.03] p-4 shadow-soft space-y-3">
      <div>
        <h2 className="text-sm font-semibold flex items-center gap-1.5">
          <Lightbulb className="h-4 w-4 text-primary" /> {formatTitle} desk: start from an idea
        </h2>
        <p className="text-xs text-muted-foreground">
          Mwenendo's published journalism is the factual foundation here. Pick a topic or a story,
          get a proposed angle and outline, then the Automated Desk writes and verifies it like any
          other article. Outside research is optional.
        </p>
      </div>

      <Tabs defaultValue="topics" className="w-full">
        <TabsList>
          <TabsTrigger value="topics">Suggest a topic</TabsTrigger>
          <TabsTrigger value="articles">Published articles</TabsTrigger>
        </TabsList>

        <TabsContent value="topics" className="mt-3 space-y-3">
          <button
            onClick={() => suggestM.mutate()}
            disabled={suggestM.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            {suggestM.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Lightbulb className="h-3.5 w-3.5" />
            )}
            {suggestM.isPending
              ? "Reading our coverage…"
              : topics.length
                ? "Suggest again"
                : "Suggest topics"}
          </button>

          {topics.length > 0 && (
            <ul className="grid gap-3 md:grid-cols-2">
              {topics.map((t, i) => (
                <li
                  key={i}
                  className="rounded-xl border border-border bg-card p-3 space-y-2 text-xs"
                >
                  <p className="text-sm font-semibold leading-snug">{t.topic}</p>
                  <p>
                    <span className="font-medium">Angle:</span> {t.angle}
                  </p>
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground">Worth discussing:</span>{" "}
                    {t.why_now}
                  </p>
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground">Key argument:</span>{" "}
                    {t.key_argument}
                  </p>
                  {t.articles.length > 0 && (
                    <ul className="space-y-0.5">
                      {t.articles.map((a) => (
                        <li key={a.id}>
                          <a
                            href={`/news/${a.slug}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-primary hover:underline"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="line-clamp-1">{a.title}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button
                    onClick={() =>
                      applyM.mutate({
                        topic: t.topic,
                        angle: t.angle,
                        key_argument: t.key_argument,
                        post_ids: t.articles.map((a) => a.id),
                      })
                    }
                    disabled={applyM.isPending}
                    className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
                  >
                    Use this idea <ArrowRight className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="articles" className="mt-3 space-y-3">
          <label className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search published Mwenendo articles"
              className="w-full bg-transparent text-xs outline-none"
            />
          </label>

          {candidates.isLoading ? (
            <p className="text-xs text-muted-foreground">
              <Loader2 className="inline h-3 w-3 animate-spin" /> Loading…
            </p>
          ) : (candidates.data?.articles ?? []).length === 0 ? (
            <p className="text-xs text-muted-foreground">No published articles match.</p>
          ) : (
            <ul className="max-h-80 space-y-1.5 overflow-auto pr-1">
              {(candidates.data?.articles ?? []).map((a) => (
                <li
                  key={a.id}
                  className={`rounded-lg border p-2 text-xs ${
                    selected.includes(a.id)
                      ? "border-primary bg-primary/5"
                      : "border-border bg-card"
                  }`}
                >
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={selected.includes(a.id)}
                      onChange={() => toggle(a.id)}
                      className="mt-0.5"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-snug">{a.title}</span>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        {a.category} · {a.published_at?.slice(0, 10) ?? "undated"} · {a.reason}
                      </span>
                    </span>
                    <a
                      href={`/news/${a.slug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      title="Read the article"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </label>
                </li>
              ))}
            </ul>
          )}

          <button
            onClick={() => applyM.mutate({ post_ids: selected })}
            disabled={applyM.isPending || selected.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            {applyM.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Newspaper className="h-3.5 w-3.5" />
            )}
            Build angle from {selected.length || "0"} article{selected.length === 1 ? "" : "s"}
          </button>
        </TabsContent>
      </Tabs>

      {applyM.isPending && (
        <p className="text-xs text-muted-foreground">
          <Loader2 className="inline h-3 w-3 animate-spin" /> Writing the angle and outline…
        </p>
      )}
    </section>
  );
}
