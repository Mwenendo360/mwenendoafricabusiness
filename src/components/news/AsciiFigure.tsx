// Renders a rescued ASCII "table" as a clean editorial panel figure.
import type { AsciiFigure } from "@/lib/newsroom/ascii-figure";

const COL_CLASS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
};

/** "Territorial share: ~6%" reads better as a labelled stat than a bullet. */
function splitPoint(point: string): { label: string | null; value: string } {
  const m = point.match(/^([^:]{2,32}):\s*(.+)$/);
  if (!m) return { label: null, value: point };
  return { label: m[1].trim(), value: m[2].trim() };
}

export function AsciiFigureCard({ figure }: { figure: AsciiFigure }) {
  const cols = figure.columns;
  const grid = COL_CLASS[Math.min(cols.length, 4)] ?? COL_CLASS[2];

  return (
    <figure className="my-8 overflow-hidden rounded-2xl border border-border bg-card shadow-soft">
      <div className="flex items-center gap-2.5 border-b border-border bg-muted/40 px-5 py-3">
        <span className="h-4 w-1 rounded-full bg-primary" />
        <figcaption className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
            Mwenendo · At a glance
          </p>
          {figure.title && (
            <h3 className="mt-0.5 text-base font-bold leading-snug text-foreground sm:text-lg">
              {figure.title}
            </h3>
          )}
        </figcaption>
      </div>

      <div className={`grid gap-px bg-border ${grid}`}>
        {cols.map((c, i) => (
          <div key={i} className="bg-card p-5">
            {c.heading && (
              <p className="mb-3 border-b border-border/60 pb-2 text-xs font-bold uppercase tracking-[0.1em] text-primary">
                {c.heading}
              </p>
            )}
            <ul className="!list-none space-y-3 !pl-0">
              {c.points.map((p, j) => {
                const { label, value } = splitPoint(p);
                if (label) {
                  return (
                    <li key={j} className="min-w-0">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                        {label}
                      </p>
                      <p className="text-sm font-semibold leading-snug text-foreground">{value}</p>
                    </li>
                  );
                }
                return (
                  <li key={j} className="flex gap-2.5 text-sm leading-snug text-foreground">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary/70" />
                    <span className="min-w-0">{value}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </figure>
  );
}
