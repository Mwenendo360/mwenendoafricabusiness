import { Link } from "@tanstack/react-router";
import { breakingLive } from "@/lib/front-page";

type Item = { id: string; slug: string; title: string; published_at: string | null };

/**
 * Breaking strip. A story leaves it 12 hours after publication, whatever its
 * placement says. Each headline is shown once; the strip only scrolls (with a
 * hidden repeat for the loop) when there are enough headlines to fill it.
 */
export function BreakingTicker({ items, now }: { items: Item[]; now?: number }) {
  const live = items.filter((p) => breakingLive(p, now));
  if (!live.length) return null;
  const scrolls = live.length >= 3;
  const row = scrolls ? [...live, ...live] : live;
  return (
    <div className="ticker-mask relative overflow-hidden bg-brand text-brand-foreground">
      <div className="mx-auto flex max-w-[1500px] items-center gap-3 px-4 py-2 text-xs sm:px-6 lg:px-8">
        <span className="shrink-0 rounded-sm bg-white px-2 py-0.5 text-xs font-black uppercase tracking-wider text-brand">
          Breaking
        </span>
        <div className="relative min-w-0 flex-1 overflow-hidden">
          <div className={scrolls ? "ticker-track" : "flex min-w-0 items-center gap-6"}>
            {row.map((p, i) => {
              const copy = i >= live.length;
              return (
                <Link
                  key={`${p.id}-${i}`}
                  aria-hidden={copy ? true : undefined}
                  tabIndex={copy ? -1 : undefined}
                  to="/news/$slug"
                  params={{ slug: p.slug }}
                  className={`items-center gap-3 font-semibold hover:underline ${scrolls ? "inline-flex" : "block min-w-0 truncate"}`}
                >
                  <span>{p.title}</span>
                  {scrolls && (
                    <span aria-hidden className="text-white/60">
                      ●
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
