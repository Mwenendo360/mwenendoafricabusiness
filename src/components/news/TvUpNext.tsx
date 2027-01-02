import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AIR_GRACE_MS, timeToAir, type UpNextItem } from "@/lib/tv-air";
import { listTvUpNext } from "@/lib/tv.functions";

export const upNextQuery = {
  queryKey: ["tv", "up-next"],
  queryFn: () => listTvUpNext(),
  staleTime: 120_000,
  refetchInterval: 300_000,
  refetchIntervalInBackground: false,
};

const KIND_LABEL: Record<UpNextItem["kind"], string> = {
  podcast: "Podcast",
  chart: "Data infographic",
};

/** The Mwenendo TV ticker: the next podcast and the next chart with an air time, counting down every second. */
export function TvUpNext() {
  const { data = [] } = useQuery(upNextQuery);
  // The clock starts in the browser, so the server and the first paint agree; until then only the air time shows.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const items = now === null ? data : data.filter((v) => Date.parse(v.airAt) >= now - AIR_GRACE_MS);
  if (items.length === 0) return null;
  return (
    <section
      aria-label="Up next on Mwenendo TV"
      className="border-b border-background/15 bg-background/[0.04]"
    >
      <div className="mx-auto grid max-w-6xl gap-x-6 gap-y-3 px-4 py-3 md:grid-cols-[auto_minmax(0,1fr)] md:items-center md:px-8">
        <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-background">
          <span aria-hidden className="size-2 rounded-full bg-brand motion-safe:animate-pulse" />
          Up next
        </p>
        <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {items.map((item) => {
            const left = now === null ? null : timeToAir(item.airAt, now);
            return (
              <li
                key={item.kind}
                className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 sm:border-l sm:border-background/15 sm:pl-6 sm:first:border-l-0 sm:first:pl-0 md:first:border-l md:first:pl-6"
              >
                <span className="block min-w-0">
                  <span className="block truncate font-tv text-sm font-medium text-background/90">
                    {item.title}
                  </span>
                </span>
                <span
                  className="shrink-0 text-right font-tv text-sm font-semibold tabular-nums text-background"
                  role="timer"
                  aria-label={`${KIND_LABEL[item.kind]} time to air`}
                >
                  {now === null ? (
                    ""
                  ) : left ? (
                    <>
                      <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-background/55">
                        in
                      </span>
                      {left}
                    </>
                  ) : (
                    "Airing shortly"
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
