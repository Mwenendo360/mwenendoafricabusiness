import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getIntelligenceBoard } from "@/lib/newsroom/commandcentre.functions";
import { getNewsroomRadar } from "@/lib/newsroom/radar.functions";
import { getNewsroomIntelligence } from "@/lib/newsroom/intelligence.functions";
import { FeedStatusPanel } from "@/components/news/FeedStatusPanel";
import { IntelligenceFeedPanel } from "@/components/news/IntelligenceFeedPanel";
import { IntelligenceSignalsPanel } from "@/components/news/IntelligencePanel";
import { NewsroomRadar } from "@/components/news/NewsroomRadar";
import { TrendingIdeasPanel } from "@/components/news/StoryDeskPanel";
import { VIEW_TABS } from "@/lib/newsroom/roles";

/** The lists inside a desk view, as a quiet underlined row beneath the view tabs. */
export function SubTabs({
  label,
  tabs,
  active,
  onOpen,
  counts,
}: {
  label: string;
  tabs: ReadonlyArray<{ id: string; label: string }>;
  active: string;
  onOpen: (id: string) => void;
  counts?: Record<string, number | undefined>;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex gap-5 overflow-x-auto border-b border-border"
    >
      {tabs.map((t) => {
        const on = t.id === active;
        const n = counts?.[t.id];
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onOpen(t.id)}
            className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-0.5 pb-2 pt-1 text-sm font-semibold transition-colors ${
              on
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
            {n != null ? (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
              >
                {n}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** How many open items each incoming list holds; the lists themselves read the same cached data. */
function useIncomingCounts() {
  const boardFn = useServerFn(getIntelligenceBoard);
  const radarFn = useServerFn(getNewsroomRadar);
  const signalsFn = useServerFn(getNewsroomIntelligence);
  const board = useQuery({
    queryKey: ["intelligence-board"],
    queryFn: () => boardFn({}),
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
  });
  const radar = useQuery({
    queryKey: ["newsroom-radar"],
    queryFn: () => radarFn(),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const intel = useQuery({
    queryKey: ["newsroom-intelligence", "7d"],
    queryFn: () => signalsFn({ data: { range: "7d" } }),
    refetchInterval: 60_000,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  return {
    brief: board.data?.board?.total,
    radar: radar.data?.events?.length,
    signals: intel.data?.signals.filter((s) => s.status === "detected" && !s.lead_id).length,
    followups: intel.data?.followups.filter((f) => f.status !== "dismissed").length,
  };
}

/**
 * Incoming stories: the four places the desk finds news, one list at a time.
 * Each item is still only a lead; commissioning sends it to writing and verification.
 */
export function DeskIncoming({ tab, onTab }: { tab: string; onTab: (id: string) => void }) {
  const counts = useIncomingCounts();
  return (
    <div className="space-y-4">
      <SubTabs
        label="Discover story lists"
        tabs={VIEW_TABS.discover}
        active={tab}
        onOpen={onTab}
        counts={counts}
      />

      {tab === "brief" && (
        <div className="space-y-4">
          <IntelligenceFeedPanel />
          <details className="rounded-xl border border-border bg-card p-4">
            <summary className="cursor-pointer text-sm font-semibold">
              Filing history
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                Recent filings and what became of each, with the option to write one by hand
              </span>
            </summary>
            <div className="mt-3">
              <FeedStatusPanel part="history" />
            </div>
          </details>
        </div>
      )}
      {tab === "radar" && <NewsroomRadar part="radar" />}
      {tab === "signals" && <IntelligenceSignalsPanel sections={["signals"]} />}
      {tab === "followups" && <IntelligenceSignalsPanel sections={["followups"]} />}
      {tab === "trends" && <TrendingIdeasPanel />}
    </div>
  );
}
