// Mwenendo — data visuals rendered natively (SVG + CSS), never as flat images.
// Responsive by construction, themed with the newsroom design tokens, and
// always accompanied by the source attribution for the figures shown.

import {
  sourceForInfographicItem,
  type Infographic,
  type InfographicDatum,
} from "@/lib/newsroom/infographics";

const PALETTE = [
  "hsl(var(--primary))",
  "hsl(var(--primary) / 0.72)",
  "hsl(var(--primary) / 0.55)",
  "hsl(var(--primary) / 0.42)",
  "hsl(var(--primary) / 0.32)",
  "hsl(var(--primary) / 0.24)",
];

function maxValue(items: InfographicDatum[]) {
  return Math.max(...items.map((i) => Math.abs(i.value)), 1);
}

function Bars({ items, ordered }: { items: InfographicDatum[]; ordered?: boolean }) {
  const max = maxValue(items);
  const rows = ordered ? [...items].sort((a, b) => b.value - a.value) : items;
  return (
    <ol className="space-y-4">
      {rows.map((d, i) => (
        <li key={`${d.label}-${i}`} className="group">
          <div className="flex items-baseline justify-between gap-3">
            <span className="flex min-w-0 items-baseline gap-2 text-sm">
              {ordered && (
                <span className="grid h-5 w-5 shrink-0 translate-y-[3px] place-items-center rounded-md bg-primary/10 text-[11px] font-bold text-primary">
                  {i + 1}
                </span>
              )}
              <span className="min-w-0 break-words font-medium text-foreground">{d.label}</span>
            </span>
            <span className="shrink-0 text-base font-bold tabular-nums tracking-tight text-foreground">
              {d.display}
            </span>
          </div>
          <div className="mt-2 h-3 w-full overflow-hidden rounded-full bg-muted/70 ring-1 ring-inset ring-border/60">
            <div
              className="h-full rounded-full transition-[width] duration-700 ease-out"
              style={{
                width: `${Math.max(3, (Math.abs(d.value) / max) * 100)}%`,
                background: `linear-gradient(90deg, ${PALETTE[i % PALETTE.length]}, hsl(var(--primary) / 0.45))`,
              }}
            />
          </div>
          {d.note && <p className="mt-1.5 text-xs text-muted-foreground">{d.note}</p>}
        </li>
      ))}
    </ol>
  );
}

function Columns({ items }: { items: InfographicDatum[] }) {
  const max = maxValue(items);
  return (
    <div className="flex items-end gap-3 overflow-x-auto pb-1 sm:gap-4">
      {items.map((d, i) => (
        <div
          key={`${d.label}-${i}`}
          className="flex min-w-[64px] flex-1 flex-col items-center gap-2"
        >
          <span className="text-sm font-bold tabular-nums tracking-tight text-foreground">
            {d.display}
          </span>
          <div className="flex h-36 w-full items-end rounded-lg bg-muted/40 p-1 sm:h-44">
            <div
              className="w-full rounded-md shadow-sm"
              style={{
                height: `${Math.max(5, (Math.abs(d.value) / max) * 100)}%`,
                background: `linear-gradient(180deg, ${PALETTE[i % PALETTE.length]}, hsl(var(--primary) / 0.35))`,
              }}
            />
          </div>
          <span className="text-center text-[11px] font-medium leading-tight text-muted-foreground">
            {d.label}
          </span>
        </div>
      ))}
    </div>
  );
}

function LineTrend({ items }: { items: InfographicDatum[] }) {
  const vals = items.map((i) => i.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const W = 100;
  const H = 40;
  const pts = items.map((d, i) => {
    const x = items.length === 1 ? W / 2 : (i / (items.length - 1)) * W;
    const y = H - ((d.value - min) / span) * (H - 6) - 3;
    return { x, y, d };
  });
  const path = pts
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join(" ");
  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-32 w-full sm:h-40"
        preserveAspectRatio="none"
        role="img"
      >
        <path d={`${path} L${W},${H} L0,${H} Z`} fill="hsl(var(--primary) / 0.12)" stroke="none" />
        <path
          d={path}
          fill="none"
          stroke="hsl(var(--primary))"
          strokeWidth={1.2}
          vectorEffect="non-scaling-stroke"
        />
        {pts.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={1.4}
            fill="hsl(var(--primary))"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <div className="mt-2 flex justify-between gap-2 text-[11px] text-muted-foreground">
        {items.map((d, i) => (
          <span key={i} className="flex-1 text-center leading-tight">
            <span className="block font-semibold tabular-nums text-foreground">{d.display}</span>
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function Donut({ items }: { items: InfographicDatum[] }) {
  const total = items.reduce((a, b) => a + Math.max(0, b.value), 0) || 1;
  let offset = 0;
  const R = 15.915;
  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:gap-7">
      <svg viewBox="0 0 42 42" className="h-36 w-36 shrink-0 -rotate-90" role="img">
        <circle cx="21" cy="21" r={R} fill="none" stroke="hsl(var(--muted))" strokeWidth="5" />
        {items.map((d, i) => {
          const pct = (Math.max(0, d.value) / total) * 100;
          const el = (
            <circle
              key={i}
              cx="21"
              cy="21"
              r={R}
              fill="none"
              stroke={PALETTE[i % PALETTE.length]}
              strokeWidth="5"
              strokeDasharray={`${pct} ${100 - pct}`}
              strokeDashoffset={-offset}
            />
          );
          offset += pct;
          return el;
        })}
      </svg>
      <ul className="w-full space-y-2">
        {items.map((d, i) => (
          <li key={i} className="flex items-center justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-sm"
                style={{ background: PALETTE[i % PALETTE.length] }}
              />
              <span className="break-words text-foreground">{d.label}</span>
            </span>
            <span className="shrink-0 font-semibold tabular-nums text-foreground">{d.display}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Comparison({ items }: { items: InfographicDatum[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {items.map((d, i) => (
        <div key={i} className="rounded-xl border border-border bg-background/60 p-4">
          <p className="text-2xl font-bold tabular-nums text-foreground">{d.display}</p>
          <p className="mt-1 text-sm font-medium text-foreground">{d.label}</p>
          {d.note && <p className="mt-1 text-xs text-muted-foreground">{d.note}</p>}
        </div>
      ))}
    </div>
  );
}

function StatSummary({ items }: { items: InfographicDatum[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map((d, i) => (
        <div
          key={i}
          className="relative overflow-hidden rounded-xl border border-border bg-gradient-to-br from-primary/[0.07] to-transparent p-4"
        >
          <span className="absolute inset-x-0 top-0 h-0.5 bg-primary/70" />
          <p className="text-2xl font-extrabold tabular-nums tracking-tight text-primary sm:text-3xl">
            {d.display}
          </p>
          <p className="mt-1.5 text-xs font-medium leading-snug text-muted-foreground">{d.label}</p>
        </div>
      ))}
    </div>
  );
}

function SourceLink({ graphic, item }: { graphic: Infographic; item: InfographicDatum }) {
  const source = sourceForInfographicItem(graphic, item);
  if (!source) return null;
  return (
    <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
      Source:{" "}
      {source.url ? (
        <a
          href={source.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="text-primary underline underline-offset-2"
        >
          {source.label}
        </a>
      ) : (
        source.label
      )}
    </p>
  );
}

function EditorialSummary({ graphic }: { graphic: Infographic }) {
  const [dominant, supporting] = graphic.items;
  if (!dominant) return null;
  const comparable =
    Boolean(supporting) &&
    Math.abs(dominant.value) > 0 &&
    Math.abs(supporting.value) > 0 &&
    /%/.test(dominant.display) === /%/.test(supporting.display);
  const max = Math.max(Math.abs(dominant.value), Math.abs(supporting?.value ?? 0), 1);

  const renderItem = (item: InfographicDatum, primary: boolean) => (
    <div
      className={primary ? "border-l-4 border-brand pl-4" : "border-l-2 border-brand-accent pl-4"}
    >
      <p
        className={
          primary
            ? "text-5xl font-black leading-none text-foreground sm:text-6xl"
            : "text-3xl font-extrabold leading-none text-foreground"
        }
      >
        {item.display}
      </p>
      <p className="mt-2 max-w-prose text-sm font-semibold leading-snug text-foreground">
        {item.label.replace(/[.!?]+$/, "")}
      </p>
      {comparable && (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div
            className={
              primary ? "h-full rounded-full bg-brand" : "h-full rounded-full bg-brand-accent"
            }
            style={{ width: `${Math.max(4, (Math.abs(item.value) / max) * 100)}%` }}
          />
        </div>
      )}
      <SourceLink graphic={graphic} item={item} />
    </div>
  );

  return (
    <div className="grid gap-7 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] sm:items-end">
      {renderItem(dominant, true)}
      {supporting ? renderItem(supporting, false) : null}
    </div>
  );
}

function Timeline({ items }: { items: InfographicDatum[] }) {
  return (
    <ol className="relative space-y-4 border-l border-border pl-5">
      {items.map((d, i) => (
        <li key={i} className="relative">
          <span className="absolute -left-[26px] top-1 h-2.5 w-2.5 rounded-full bg-primary ring-4 ring-card" />
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">{d.display}</p>
          <p className="text-sm text-foreground">{d.label}</p>
          {d.note && <p className="mt-0.5 text-xs text-muted-foreground">{d.note}</p>}
        </li>
      ))}
    </ol>
  );
}

function Process({ items }: { items: InfographicDatum[] }) {
  return (
    <ol className="space-y-2.5">
      {items.map((d, i) => {
        // `display` is meant to be a short step marker. When the model returns a
        // full phrase, promote it to the step title instead of cramming it in the badge.
        const raw = (d.display ?? "").trim().replace(/^\s*\d+[.)]\s*/, "");
        const isShort = raw.length > 0 && raw.length <= 4;
        const badge = isShort ? raw : String(i + 1);
        const title = d.label?.trim() || raw;
        const sub = !isShort && raw && raw !== title ? raw : "";
        return (
          <li key={i} className="flex gap-3 rounded-xl border border-border bg-background/60 p-3">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-xs font-bold tabular-nums text-primary">
              {badge}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block break-words text-sm font-medium leading-snug text-foreground">
                {title}
              </span>
              {sub && (
                <span className="mt-0.5 block break-words text-xs leading-snug text-muted-foreground">
                  {sub}
                </span>
              )}
              {d.note && (
                <span className="mt-0.5 block break-words text-xs leading-snug text-muted-foreground">
                  {d.note}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Chart({ graphic }: { graphic: Infographic }) {
  switch (graphic.kind) {
    case "ranking":
      return <Bars items={graphic.items} ordered />;
    case "column":
      return <Columns items={graphic.items} />;
    case "line":
      return <LineTrend items={graphic.items} />;
    case "donut":
      return <Donut items={graphic.items} />;
    case "comparison":
      return <Comparison items={graphic.items} />;
    case "stat_summary":
      return <StatSummary items={graphic.items} />;
    case "timeline":
      return <Timeline items={graphic.items} />;
    case "process":
      return <Process items={graphic.items} />;
    case "map":
    case "bar":
    default:
      return <Bars items={graphic.items} />;
  }
}

export function InfographicCard({ graphic }: { graphic: Infographic }) {
  const editorialSummary = graphic.kind === "stat_summary" || graphic.items.length <= 2;
  return (
    <figure className="my-9 overflow-hidden rounded-md border border-border bg-card shadow-soft">
      <figcaption className="border-b border-border px-5 py-5 sm:px-7">
        <span className="flex items-center gap-2">
          <span className="h-3.5 w-1 rounded-full bg-primary" />
          <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">
            Mwenendo · Data
          </span>
        </span>
        <h3 className="mt-2 max-w-2xl text-xl font-extrabold leading-tight text-foreground sm:text-2xl">
          {graphic.title}
        </h3>
        {graphic.subtitle && (
          <p className="mt-2 max-w-2xl text-sm leading-snug text-muted-foreground">
            {graphic.subtitle}
          </p>
        )}
      </figcaption>

      <div className="px-5 py-7 sm:px-7">
        {editorialSummary ? <EditorialSummary graphic={graphic} /> : <Chart graphic={graphic} />}
      </div>

      <div className="border-t border-border bg-muted/30 px-5 py-3 text-[11px] leading-relaxed text-muted-foreground">
        {graphic.footnote && <p className="mb-1">{graphic.footnote}</p>}
        {editorialSummary ? (
          <p>Graphic by Mwenendo.</p>
        ) : graphic.sources.length === 0 ? (
          <p>Figures as reported in this story. Chart by Mwenendo.</p>
        ) : (
          <p>
            Source:{" "}
            {graphic.sources.map((s, i) => (
              <span key={s.url}>
                {i > 0 && " · "}
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="text-primary underline underline-offset-2"
                >
                  {s.label}
                </a>
              </span>
            ))}
            . Chart by Mwenendo.
          </p>
        )}
      </div>
    </figure>
  );
}
