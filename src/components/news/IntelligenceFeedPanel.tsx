import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Radar, ArrowRight, X, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  getIntelligenceBoard,
  dismissIntelligence,
  clearIntelligenceBoard,
} from "@/lib/newsroom/commandcentre.functions";
import {
  dedupeIntakeUrls,
  hasRecommendedSources,
  RECOMMENDED_CREDIBLE_SOURCES,
  sendToIntake,
} from "@/lib/newsroom/intake-handoff";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const SHOWN_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Africa/Nairobi",
});

/**
 * Hourly News Brief: the desk's internal board of developments worth covering.
 * Nothing here is published. Commissioning hands an item to the Writing Desk,
 * where research, fact checking and prepublish review run as normal.
 */
export function IntelligenceFeedPanel() {
  const load = useServerFn(getIntelligenceBoard);
  const dismiss = useServerFn(dismissIntelligence);
  const clearAll = useServerFn(clearIntelligenceBoard);
  const qc = useQueryClient();
  const [multiSourceOnly, setMultiSourceOnly] = useState(false);

  const q = useQuery({
    queryKey: ["intelligence-board"],
    queryFn: () => load({}),
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["intelligence-board"] });

  const openInWriter = (item: NonNullable<typeof q.data>["board"]["shelves"][number]["items"][number]) => {
    const notes = [
      item.what_happened ? `What happened:\n${item.what_happened}` : "",
      item.summary ? `Summary:\n${item.summary}` : "",
      item.why_it_matters ? `Why it matters:\n${item.why_it_matters}` : "",
      item.checkable_claim ? `Key claim to verify:\n${item.checkable_claim}` : "",
      item.format_reason ? `Format note:\n${item.format_reason}` : "",
      item.companies?.length ? `Companies / organisations: ${item.companies.join(", ")}` : "",
      item.people?.length ? `People mentioned: ${item.people.join(", ")}` : "",
      item.sector ? `Sector: ${item.sector}` : "",
      item.visual_opportunity ? `Visual opportunity: ${item.visual_opportunity}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const urls = [item.source_url, ...(item.supporting_urls ?? [])].filter(
      (u): u is string => Boolean(u),
    );
    const sources = [
      ...(item.source_url
        ? [
            {
              url: item.source_url,
              name: item.source_name ?? undefined,
              headline: item.headline,
              official: item.verification_status === "verified",
              published_at: item.event_at ?? item.created_at,
            },
          ]
        : []),
      ...(item.supporting_urls ?? []).map((url) => ({ url })),
    ];

    sendToIntake({
      origin: "news_brief",
      replace: true,
      title: item.headline,
      angle: item.suggested_angle ?? item.why_it_matters ?? undefined,
      notes: notes || item.headline,
      urls,
      sources,
      format: item.suggested_format ?? undefined,
      category: item.category ?? undefined,
      region: item.geography as "KE" | "AF" | "WORLD" | undefined,
      breaking: Boolean(item.breaking),
      verification_status: item.verification_status,
      meta: {
        source_name: item.source_name ?? undefined,
        captured_at: item.event_at ?? item.created_at,
      },
    });
  };

  const dismissM = useMutation({
    mutationFn: (id: string) => dismiss({ data: { id, reason: "Not for us." } }),
    onSuccess: () => {
      toast.success("Removed from the board");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const clearM = useMutation({
    mutationFn: () => clearAll({}),
    onSuccess: (r) => {
      toast.success(`Cleared ${r.removed} item${r.removed === 1 ? "" : "s"} from the board`);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const board = q.data?.board;
  const needs = q.data?.needs;
  const sourceCountOf = (
    item: NonNullable<typeof q.data>["board"]["shelves"][number]["items"][number],
  ) => dedupeIntakeUrls([item.source_url, ...(item.supporting_urls ?? [])]).length;
  const totalWithTwoSources = board
    ? board.shelves.reduce(
        (sum, s) => sum + s.items.filter((it) => hasRecommendedSources(sourceCountOf(it))).length,
        0,
      )
    : 0;

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radar className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Hourly News Brief</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {board && board.total > 0 ? (
            <Button
              size="sm"
              variant={multiSourceOnly ? "secondary" : "outline"}
              className="h-7 text-xs"
              onClick={() => setMultiSourceOnly((v) => !v)}
            >
              {RECOMMENDED_CREDIBLE_SOURCES}+ sources ({totalWithTwoSources})
            </Button>
          ) : null}
          {board ? (
            <span className="text-xs text-muted-foreground">
              {board.total} open · clears every 3 hours
            </span>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={clearM.isPending || !board || board.total === 0}
            onClick={() => {
              if (window.confirm("Clear every item from the Hourly News Brief?")) clearM.mutate();
            }}
          >
            <Trash2 className="mr-1 h-3 w-3" />
            Clear all
          </Button>
        </div>
      </div>

      <p className="mb-3 text-xs text-muted-foreground">
        Working intelligence, never published. Ideas with at least {RECOMMENDED_CREDIBLE_SOURCES}{" "}
        credible sources are recommended and ranked first.
      </p>

      {q.isLoading ? (
        <p className="py-6 text-center text-xs text-muted-foreground">Loading the board…</p>
      ) : !board || board.total === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          Nothing on the board yet. The assistants and the signals engine fill it as developments
          come in.
        </p>
      ) : (
        <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
          {board.shelves
            .map((shelf) => {
              const items = [...shelf.items]
                .filter((it) => !multiSourceOnly || hasRecommendedSources(sourceCountOf(it)))
                .sort((a, b) => {
                  const aOk = hasRecommendedSources(sourceCountOf(a)) ? 1 : 0;
                  const bOk = hasRecommendedSources(sourceCountOf(b)) ? 1 : 0;
                  if (aOk !== bOk) return bOk - aOk;
                  return Number(b.importance ?? 0) - Number(a.importance ?? 0);
                });
              return { ...shelf, items };
            })
            .filter((s) => s.items.length > 0)
            .map((shelf) => (
              <section key={shelf.value}>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <span aria-hidden className="mr-1">
                    {shelf.icon}
                  </span>
                  {shelf.label}
                </h4>
                <ul className="space-y-2">
                  {shelf.items.map((item) => {
                    const srcCount = sourceCountOf(item);
                    const hasTwo = hasRecommendedSources(srcCount);
                    return (
                      <li key={item.id} className="rounded-lg border border-border/70 p-2.5">
                        <p className="text-sm font-medium leading-snug">{item.headline}</p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">
                          First shown {SHOWN_FMT.format(new Date(item.created_at))}
                        </p>
                        {item.why_it_matters ? (
                          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                            {item.why_it_matters}
                          </p>
                        ) : null}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${
                              hasTwo
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                            }`}
                          >
                            {hasTwo
                              ? `${srcCount} credible sources`
                              : srcCount === 1
                                ? "1 source · 2+ recommended"
                                : "No links · 2+ recommended"}
                          </Badge>
                          <Badge variant="secondary" className="text-[10px]">
                            {item.suggested_format ?? "unfiled"}
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            importance {item.importance}
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            {item.verification_status}
                          </Badge>
                          {item.source_name ? (
                            <span className="text-[10px] text-muted-foreground">
                              {item.source_name}
                            </span>
                          ) : null}
                        </div>
                        {item.format_reason ? (
                          <p className="mt-1 text-[11px] italic text-muted-foreground">
                            {item.format_reason}
                          </p>
                        ) : null}
                        <div className="mt-2 flex gap-2">
                          <Button
                            size="sm"
                            className="h-7 text-xs"
                            disabled={item.status === "commissioned"}
                            onClick={() => openInWriter(item)}
                          >
                            <ArrowRight className="mr-1 h-3 w-3" />
                            {item.status === "commissioned" ? "Commissioned" : "Write from source"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs"
                            disabled={dismissM.isPending}
                            onClick={() => dismissM.mutate(item.id)}
                          >
                            <X className="mr-1 h-3 w-3" />
                            Not for us
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
        </div>
      )}

      {needs ? (
        <div className="mt-4 rounded-lg border border-border/70 bg-muted/30 p-2.5 text-[11px] text-muted-foreground">
          <p className="font-medium text-foreground">Thinnest shelves this week</p>
          <p className="mt-1">
            {needs.thin_categories
              .slice(0, 3)
              .map((c) => `${c.category.replace("african-", "")} (${c.published_last_7_days})`)
              .join(" · ")}
          </p>
        </div>
      ) : null}
    </div>
  );
}
