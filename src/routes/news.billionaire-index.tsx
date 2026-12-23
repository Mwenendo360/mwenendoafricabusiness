import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";
import { getBillionaireIndex } from "@/lib/billionaire-index.functions";
import { formatWorth, INDEX_REGIONS, type IndexRegion } from "@/lib/billionaire-index";
import {
  BillionaireIndexTable,
  BillionaireIndexScroller,
  indexUpdatedLabel,
} from "@/components/news/BillionaireIndex";
import { NewsFooter } from "@/components/site/NewsFooter";
import { AdminNewsroomLink } from "@/components/site/AdminNewsroomLink";

export const Route = createFileRoute("/news/billionaire-index")({
  validateSearch: (search: Record<string, unknown>) => ({
    region: typeof search["region"] === "string" ? search["region"] : undefined,
  }),
  loader: async () => {
    try {
      return await getBillionaireIndex();
    } catch {
      return { entries: [], updatedAt: null, unavailable: true };
    }
  },
  head: () => ({
    meta: [
      { title: "Mwenendo Billionaire Index — Africa's Richest People" },
      {
        name: "description",
        content:
          "Africa's richest people, ranked by net worth and updated through the day on Mwenendo News.",
      },
    ],
  }),
  component: BillionaireIndexPage,
});

function BillionaireIndexPage() {
  const loaderData = Route.useLoaderData();
  const search = Route.useSearch();
  const getFn = useServerFn(getBillionaireIndex);
  const [regionFilter, setRegionFilter] = useState<IndexRegion | "all">(
    INDEX_REGIONS.some((r) => r.slug === search.region) ? (search.region as IndexRegion) : "all",
  );

  const { data } = useQuery({
    queryKey: ["billionaire-index-page"],
    queryFn: async () => getFn(),
    initialData: loaderData,
  });

  const allEntries = data?.entries ?? [];
  const filteredEntries = useMemo(
    () =>
      regionFilter === "all" ? allEntries : allEntries.filter((e) => e.region === regionFilter),
    [allEntries, regionFilter],
  );

  const combinedWorthMusd = useMemo(
    () => filteredEntries.reduce((acc, e) => acc + e.netWorthMusd, 0),
    [filteredEntries],
  );
  const countryCount = useMemo(
    () => new Set(filteredEntries.map((e) => e.country)).size,
    [filteredEntries],
  );
  const updated = indexUpdatedLabel(data?.updatedAt ?? null);

  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <div className="mb-6 flex items-center justify-between gap-3">
          <Link
            to="/news"
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to main page
          </Link>
          <AdminNewsroomLink />
        </div>

        <p className="text-xs font-semibold uppercase tracking-widest text-brand">
          <Link
            to="/news/category/$category"
            params={{ category: "african-billionaires" }}
            className="hover:underline"
          >
            Billionaires Watch
          </Link>
        </p>

        <h1 className="mt-2 font-serif text-3xl font-bold sm:text-4xl">
          Mwenendo Billionaire Index
        </h1>
        <p className="mt-2 max-w-2xl text-muted-foreground">
          Africa&apos;s richest people, ranked by net worth and updated through the day.
        </p>
        {updated && (
          <p suppressHydrationWarning className="mt-2 text-xs text-muted-foreground">
            Updated {updated}
          </p>
        )}

        {allEntries.length > 0 ? (
          <>
            <dl className="mt-6 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-border bg-border text-center">
              <div className="bg-card px-2 py-4">
                <dd className="font-serif text-2xl font-bold tabular-nums text-foreground sm:text-3xl">
                  {filteredEntries.length}
                </dd>
                <dt className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Billionaires
                </dt>
              </div>
              <div className="bg-card px-2 py-4">
                <dd className="font-serif text-2xl font-bold tabular-nums text-foreground sm:text-3xl">
                  {formatWorth(combinedWorthMusd)}
                </dd>
                <dt className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Combined worth
                </dt>
              </div>
              <div className="bg-card px-2 py-4">
                <dd className="font-serif text-2xl font-bold tabular-nums text-foreground sm:text-3xl">
                  {countryCount}
                </dd>
                <dt className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Countries
                </dt>
              </div>
            </dl>

            <nav aria-label="Filter the index by region" className="mt-6">
              <ul className="flex flex-wrap gap-2">
                <li>
                  <button
                    type="button"
                    onClick={() => setRegionFilter("all")}
                    aria-current={regionFilter === "all" ? "page" : undefined}
                    className={`inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                      regionFilter === "all"
                        ? "border-brand bg-brand text-brand-foreground"
                        : "border-border bg-background text-foreground hover:border-brand hover:text-brand"
                    }`}
                  >
                    All Africa
                  </button>
                </li>
                {INDEX_REGIONS.map((reg) => {
                  const hasEntries = allEntries.some((e) => e.region === reg.slug);
                  if (!hasEntries) return null;
                  const active = regionFilter === reg.slug;
                  return (
                    <li key={reg.slug}>
                      <button
                        type="button"
                        onClick={() => setRegionFilter(reg.slug)}
                        aria-current={active ? "page" : undefined}
                        className={`inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                          active
                            ? "border-brand bg-brand text-brand-foreground"
                            : "border-border bg-background text-foreground hover:border-brand hover:text-brand"
                        }`}
                      >
                        {reg.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <BillionaireIndexScroller entries={filteredEntries} />

            <div className="mt-6">
              <BillionaireIndexTable entries={filteredEntries} compact={false} />
            </div>
          </>
        ) : (
          <div className="mt-8 rounded-xl border border-border p-8 text-center text-sm text-muted-foreground">
            Index data currently loading or undergoing scheduled valuation refresh.
          </div>
        )}
      </main>

      <NewsFooter />
    </div>
  );
}
