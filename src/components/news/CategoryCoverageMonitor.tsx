// Category Coverage Monitor — where the publication is thin, stale or
// over-concentrated. Advisory only: nothing here publishes or kills a story.

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ChevronDown, ChevronRight } from "lucide-react";
import { categoryLabel } from "@/lib/news-categories";

type CoverageLevel = "healthy" | "undercovered" | "overcovered" | "critical_gap";
type Priority = "normal" | "elevated" | "high";

export type CoverageRowView = {
  category: string;
  section: string | null;
  subsection: string | null;
  label: string;
  recent: number;
  recent7: number;
  last_published_at: string | null;
  days_since: number | null;
  formats_covered: string[];
  coverage: CoverageLevel;
  demand: number;
  priority: Priority;
};

export type CoverageModelView = {
  generated_at: string;
  total_recent: number;
  categories: CoverageRowView[];
  subcategories: CoverageRowView[];
};

const LEVEL: Record<CoverageLevel, { label: string; className: string }> = {
  healthy: {
    label: "Healthy",
    className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  undercovered: {
    label: "Undercovered",
    className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  overcovered: { label: "Overcovered", className: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  critical_gap: {
    label: "Critical gap",
    className: "bg-red-500/15 text-red-700 dark:text-red-300",
  },
};

const PRIORITY: Record<Priority, string> = {
  normal: "Normal",
  elevated: "Elevated",
  high: "High",
};

function lastPublished(row: CoverageRowView) {
  if (!row.last_published_at || row.days_since == null) return "Never";
  const d = Math.round(row.days_since);
  if (d <= 0) return "Today";
  if (d === 1) return "Yesterday";
  return `${d} days ago`;
}

export function CategoryCoverageMonitor({ model }: { model: CoverageModelView | null }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const shelves = useMemo(() => {
    const map = new Map<string, CoverageRowView[]>();
    for (const row of model?.subcategories ?? []) {
      const list = map.get(row.category) ?? [];
      list.push(row);
      map.set(row.category, list);
    }
    for (const list of map.values()) list.sort((a, b) => b.demand - a.demand);
    return map;
  }, [model]);

  if (!model) {
    return (
      <Card className="p-4 text-sm text-muted-foreground">Coverage data is not available yet.</Card>
    );
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold">Category coverage</h3>
          <p className="text-xs text-muted-foreground">
            {model.total_recent} stories published in the last 30 days
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          Demand raises strong stories in thin sections. It never fills a section with a weak one.
        </p>
      </div>

      <div className="divide-y">
        {model.categories.map((row) => {
          const subs = shelves.get(row.category) ?? [];
          const expanded = open[row.category] ?? false;
          const gaps = subs.filter(
            (s) => s.coverage === "critical_gap" || s.coverage === "undercovered",
          );

          return (
            <div key={row.category}>
              <button
                type="button"
                onClick={() => setOpen((s) => ({ ...s, [row.category]: !expanded }))}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40"
              >
                {expanded ? (
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-32 text-sm font-medium">{categoryLabel(row.category)}</span>
                <Badge variant="secondary" className={LEVEL[row.coverage].className}>
                  {LEVEL[row.coverage].label}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {row.recent} in 30d · {row.recent7} in 7d · {lastPublished(row)}
                </span>
                <span className="ml-auto flex items-center gap-3 text-xs">
                  {gaps.length > 0 && (
                    <span className="text-muted-foreground">
                      {gaps.length} shelf {gaps.length === 1 ? "gap" : "gaps"}
                    </span>
                  )}
                  <span
                    className={
                      row.priority === "normal"
                        ? "text-muted-foreground"
                        : "font-medium text-red-600"
                    }
                  >
                    {PRIORITY[row.priority]}
                  </span>
                </span>
              </button>

              {expanded && (
                <div className="bg-muted/20 px-4 pb-3">
                  {subs.length === 0 ? (
                    <p className="py-2 text-xs text-muted-foreground">No shelves configured.</p>
                  ) : (
                    <table className="w-full text-xs">
                      <thead className="text-muted-foreground">
                        <tr className="text-left">
                          <th className="py-2 font-medium">Subcategory</th>
                          <th className="py-2 font-medium">30d</th>
                          <th className="py-2 font-medium">Last published</th>
                          <th className="py-2 font-medium">Formats</th>
                          <th className="py-2 font-medium">Coverage</th>
                          <th className="py-2 font-medium">Priority</th>
                        </tr>
                      </thead>
                      <tbody>
                        {subs.map((s) => (
                          <tr
                            key={`${s.section}-${s.subsection ?? ""}`}
                            className="border-t border-border/50"
                          >
                            <td className="py-2 pr-3">{s.label}</td>
                            <td className="py-2 pr-3">{s.recent}</td>
                            <td className="py-2 pr-3">{lastPublished(s)}</td>
                            <td className="py-2 pr-3 text-muted-foreground">
                              {s.formats_covered.length
                                ? s.formats_covered.slice(0, 3).join(", ")
                                : "None"}
                            </td>
                            <td className="py-2 pr-3">
                              <Badge variant="secondary" className={LEVEL[s.coverage].className}>
                                {LEVEL[s.coverage].label}
                              </Badge>
                            </td>
                            <td
                              className={`py-2 ${s.priority === "normal" ? "text-muted-foreground" : "font-medium text-red-600"}`}
                            >
                              {PRIORITY[s.priority]}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export default CategoryCoverageMonitor;
