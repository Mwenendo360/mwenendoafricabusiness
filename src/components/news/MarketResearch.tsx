// Research inside the chart studio: search the World Bank and IMF records by plain words and
// bring a record's reported figures straight into the chart. No import file, no AI, no cost.
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CloudDownload, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetchMarketRecord, searchMarketRecords } from "@/lib/newsroom/market-race.functions";
import {
  RESEARCH_SCOPES,
  researchQuerySchema,
  type ResearchRecord,
  type ResearchScope,
} from "@/lib/newsroom/market-research";
import type { MarketDataset } from "@/lib/newsroom/market-race";

const UNIT_LABEL = { usd: "US Dollars", percent: "Per cent", number: "Number" } as const;

export function MarketResearch({
  hint = "",
  disabled = false,
  onDataset,
}: {
  /** Words to start the search with, taken from the idea the editor picked. */
  hint?: string;
  disabled?: boolean;
  onDataset: (dataset: MarketDataset, found: { record: ResearchRecord; negatives: number }) => void;
}) {
  const [query, setQuery] = useState(hint);
  const [scope, setScope] = useState<ResearchScope>("africa");
  const [records, setRecords] = useState<ResearchRecord[] | null>(null);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const searchFn = useServerFn(searchMarketRecords);
  const fetchFn = useServerFn(fetchMarketRecord);
  const search = async () => {
    const words = researchQuerySchema.safeParse(query);
    if (!words.success) {
      setError(words.error.issues[0]?.message ?? "Type what you want to chart.");
      return;
    }
    setBusy("search");
    setError("");
    try {
      const found = await searchFn({ data: { query: words.data } });
      setRecords(found.records);
      setUnavailable(found.unavailable);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "The search could not be completed. Try again in a minute.",
      );
    } finally {
      setBusy(null);
    }
  };
  const use = async (record: ResearchRecord) => {
    setBusy(record.key);
    setError("");
    try {
      const got = await fetchFn({ data: { key: record.key, scope } });
      onDataset(got.dataset as MarketDataset, { record, negatives: got.negatives });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "The figures could not be fetched. Try again in a minute.",
      );
    } finally {
      setBusy(null);
    }
  };
  const locked = disabled || busy !== null;
  return (
    <section aria-label="Research figures" className="space-y-3 border-t border-border pt-3">
      <div>
        <p className="text-xs font-semibold">Research the figures</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Search the published records of the World Bank and the IMF, then bring a record's figures
          straight into the chart. Nothing is typed or generated, and it is free.
        </p>
      </div>
      <form
        className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="research-words">What do you want to chart?</Label>
          <Input
            id="research-words"
            value={query}
            maxLength={80}
            disabled={locked}
            placeholder="For example: inflation, government debt, exports, electricity"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Compare</Label>
          <Select
            value={scope}
            onValueChange={(v) => setScope(v as ResearchScope)}
            disabled={locked}
          >
            <SelectTrigger aria-label="Compare" className="sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RESEARCH_SCOPES.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" variant="outline" disabled={locked}>
          {busy === "search" ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Search className="mr-2 h-4 w-4" />
          )}
          {busy === "search" ? "Searching" : "Search records"}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {unavailable.length > 0 && records !== null && (
        <p role="status" className="text-xs text-muted-foreground">
          {unavailable.join(" and ")} did not answer, so its records are missing from this list.
          Search again in a minute to include them.
        </p>
      )}
      {records !== null && records.length === 0 && (
        <p role="status" className="text-xs leading-relaxed text-muted-foreground">
          No published record matches those words. Try fewer or different words. These sources cover
          countries only: figures for companies, banks, counties, people or prices still need to be
          imported from their own source.
        </p>
      )}
      {records !== null && records.length > 0 && (
        <ul
          aria-label="Records found"
          className="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border bg-background"
        >
          {records.map((r) => (
            <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 p-3">
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium leading-snug">{r.name}</p>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {r.source} · {r.collection} · {UNIT_LABEL[r.unit]}
                </p>
                {r.about && (
                  <p className="text-xs leading-relaxed text-muted-foreground">{r.about}</p>
                )}
              </div>
              <Button
                size="sm"
                className="shrink-0"
                disabled={locked}
                aria-label={`Use these figures: ${r.name}`}
                onClick={() => void use(r)}
              >
                {busy === r.key ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <CloudDownload className="mr-2 h-4 w-4" />
                )}
                {busy === r.key ? "Fetching" : "Use these figures"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
