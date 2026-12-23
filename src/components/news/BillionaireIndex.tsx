import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { getBillionaireIndex } from "@/lib/billionaire-index.functions";
import { dayChange, formatWorth, type IndexEntry } from "@/lib/billionaire-index";
import { flagCode, flagUrl } from "@/lib/newsroom/market-flags";

export const billionaireIndexQuery = queryOptions({
  queryKey: ["billionaire-index"],
  queryFn: () => getBillionaireIndex(),
  staleTime: 5 * 60_000,
});

const stamp = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Nairobi",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** "7 Dec 2026, 09:20 EAT" */
export function indexUpdatedLabel(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : `${stamp.format(d)} EAT`;
}

function Flag({ country }: { country: string }) {
  const code = flagCode(country);
  if (!code) return null;
  return (
    <img
      src={flagUrl(code)}
      alt=""
      width={20}
      height={15}
      loading="lazy"
      className="h-[15px] w-5 shrink-0 rounded-[2px] border border-border object-cover"
    />
  );
}

function Change({ entry }: { entry: IndexEntry }) {
  const move = dayChange(entry);
  if (!move) return <span className="text-muted-foreground">No change</span>;
  return (
    <span className={move.direction === "up" ? "text-brand-accent" : "text-brand"}>
      <span className="font-semibold">{move.amount}</span>
      <span className="ml-1.5 text-xs">({move.percent})</span>
    </span>
  );
}

/** Uses the page's existing figures, without a second fetch or an independent ranking. */
export function BillionaireIndexScroller({ entries }: { entries: IndexEntry[] }) {
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPlaying(!preference.matches);
    const update = () => setPlaying(!preference.matches);
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  if (!entries.length) return null;
  return (
    <section
      aria-label="Billionaire Index scroller"
      className="mt-6 overflow-hidden rounded-lg border border-border bg-card"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2">
        <p className="text-xs font-bold uppercase tracking-wider text-brand">Wealth watch</p>
        <button
          type="button"
          onClick={() => setPlaying((value) => !value)}
          className="min-h-9 rounded border border-border px-3 text-xs font-semibold hover:border-brand focus-visible:outline-2 focus-visible:outline-ring"
        >
          {playing ? "Pause scroller" : "Play scroller"}
        </button>
      </div>
      <div
        tabIndex={0}
        role="group"
        aria-label="Scroll billionaire figures"
        className="index-scroller-window overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring"
      >
        <div
          className="index-scroller-track"
          style={{
            animationDuration: `${Math.max(30, entries.length * 8)}s`,
            animationPlayState: playing ? "running" : "paused",
          }}
        >
          {[0, 1].map((copy) => (
            <ul
              key={copy}
              aria-hidden={copy === 1 ? true : undefined}
              className="flex shrink-0 items-center gap-8 px-4 py-3"
            >
              {entries.map((entry) => (
                <li
                  key={entry.slug}
                  className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm tabular-nums"
                >
                  <span className="font-bold text-brand">#{entry.africaRank}</span>
                  <Flag country={entry.country} />
                  <span className="sr-only">{entry.country}: </span>
                  <span className="font-semibold">{entry.name}</span>
                  <span className="font-bold">{formatWorth(entry.netWorthMusd)}</span>
                  <Change entry={entry} />
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}

/** The ranked table. `compact` drops the detail columns for the section-page preview. */
export function BillionaireIndexTable({
  entries,
  compact = false,
}: {
  entries: IndexEntry[];
  compact?: boolean;
}) {
  const detail = compact ? "hidden" : "hidden md:table-cell";
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-brand-ink text-xs uppercase tracking-wider text-background">
          <tr>
            <th scope="col" className="w-12 px-3 py-2.5 font-semibold">
              Rank
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">
              Name
            </th>
            <th scope="col" className="px-3 py-2.5 text-right font-semibold">
              Net worth
            </th>
            <th scope="col" className="hidden px-3 py-2.5 text-right font-semibold sm:table-cell">
              Day change
            </th>
            <th scope="col" className={`${detail} px-3 py-2.5 font-semibold`}>
              Source of wealth
            </th>
            <th scope="col" className={`${detail} px-3 py-2.5 text-right font-semibold`}>
              World rank
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.slug} className="border-t border-border align-top">
              <td className="px-3 py-3 font-serif text-lg font-bold tabular-nums text-brand">
                {e.africaRank}
              </td>
              <th scope="row" className="min-w-0 px-3 py-3 font-normal">
                <span className="block font-semibold text-foreground">{e.name}</span>
                <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Flag country={e.country} />
                  {e.country}
                </span>
                <span className="mt-1 block text-xs tabular-nums sm:hidden">
                  <Change entry={e} />
                </span>
              </th>
              <td className="whitespace-nowrap px-3 py-3 text-right text-base font-bold tabular-nums text-foreground">
                {formatWorth(e.netWorthMusd)}
              </td>
              <td className="hidden whitespace-nowrap px-3 py-3 text-right tabular-nums sm:table-cell">
                <Change entry={e} />
              </td>
              <td className={`${detail} px-3 py-3 text-muted-foreground`}>
                {e.wealthSource || "Not reported"}
                {e.industry ? <span className="block text-xs">{e.industry}</span> : null}
              </td>
              <td className={`${detail} px-3 py-3 text-right tabular-nums text-muted-foreground`}>
                {e.worldRank ?? "Not ranked"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The top five above a story list (Billionaires Watch section and the front page's Billionaires view). Nothing shows when the index cannot be read. */
export function BillionaireIndexPreview({ className = "mt-8" }: { className?: string }) {
  const { data } = useQuery(billionaireIndexQuery);
  const top = (data?.entries ?? []).slice(0, 5);
  if (top.length === 0) return null;
  const updated = indexUpdatedLabel(data?.updatedAt ?? null);
  return (
    <section aria-labelledby="index-preview-title" className={className}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
        <div className="min-w-0">
          <h2 id="index-preview-title" className="font-serif text-xl font-bold sm:text-2xl">
            Mwenendo Billionaire Index
          </h2>
          <p suppressHydrationWarning className="mt-1 text-xs text-muted-foreground">
            Africa's five richest people today{updated ? `. Updated ${updated}` : ""}
          </p>
        </div>
        <Link
          to="/news/billionaire-index"
          search={{}}
          className="shrink-0 text-sm font-semibold text-brand hover:underline"
        >
          See the full index
        </Link>
      </div>
      <div className="mt-3">
        <BillionaireIndexTable entries={top} compact />
      </div>
    </section>
  );
}

/** The top five as a narrow list for the front page's side column. Nothing shows when the index cannot be read. */
export function BillionaireIndexRail() {
  const { data } = useQuery(billionaireIndexQuery);
  const top = (data?.entries ?? []).slice(0, 5);
  if (top.length === 0) return null;
  return (
    <div className="rounded-md border border-border bg-card p-3 shadow-sm">
      <div className="border-b border-border pb-1.5">
        <h2 className="m-0 font-serif text-[11px] font-black uppercase tracking-wider">
          Billionaire Index
        </h2>
        <p className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
          Africa's richest today
        </p>
      </div>
      <ol className="mt-2 space-y-2.5">
        {top.map((e) => (
          <li key={e.slug} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2">
            <span className="font-serif text-lg font-black leading-none tabular-nums text-brand/70">
              {e.africaRank}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-serif text-[13px] font-bold leading-snug">
                {e.name}
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                <Flag country={e.country} />
                <span className="truncate">{e.country}</span>
              </span>
            </span>
            <span className="whitespace-nowrap text-[13px] font-bold tabular-nums">
              {formatWorth(e.netWorthMusd)}
            </span>
          </li>
        ))}
      </ol>
      <Link
        to="/news/billionaire-index"
        search={{}}
        className="mt-3 inline-flex min-h-11 items-center text-xs font-semibold text-brand hover:underline lg:min-h-0"
      >
        See the full index
      </Link>
    </div>
  );
}
