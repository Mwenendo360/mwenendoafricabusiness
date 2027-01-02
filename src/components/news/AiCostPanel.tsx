import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Coins } from "lucide-react";
import { getNewsroomAiSpend } from "@/lib/newsroom/commandcentre.functions";
import {
  DEFAULT_AI_COST,
  OVER_BUDGET_MODES,
  WRITER_TIERS,
  type AiCostConfig,
} from "@/lib/newsroom/ai-cost";

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/60 py-2.5 last:border-0">
      <div className="min-w-0">
        <p className="text-xs font-medium text-foreground">{label}</p>
        {hint ? (
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{hint}</p>
        ) : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/**
 * Cost governor for the newsroom: deterministic-first switches, the shared
 * judgement cache, daily budgets and today's live spend by task.
 */
export function AiCostPanel({
  config,
  onPatch,
}: {
  config?: Partial<AiCostConfig>;
  onPatch: (patch: Partial<AiCostConfig>) => void;
}) {
  const ai = { ...DEFAULT_AI_COST, ...(config ?? {}) };
  const spendFn = useServerFn(getNewsroomAiSpend);
  const spend = useQuery({
    queryKey: ["newsroom-ai-spend"],
    queryFn: () => spendFn(),
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
    staleTime: 120_000,
  });

  const totals = spend.data?.totals;
  const usd = totals?.usd ?? 0;
  const budget = ai.daily_usd_budget || 0;
  const pct = budget > 0 ? Math.min(100, Math.round((usd / budget) * 100)) : 0;
  const saved = (totals?.cache_hits ?? 0) + (totals?.skipped ?? 0);

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex items-center gap-2">
        <Coins className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold">AI cost control</h3>
      </div>

      <div className="mb-4 rounded-lg border border-border/60 bg-surface p-3">
        <div className="flex items-baseline justify-between">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
            Spent today (estimated)
          </p>
          <p className="text-sm font-semibold tabular-nums">
            ${usd.toFixed(3)}
            {budget > 0 ? (
              <span className="text-muted-foreground"> / ${budget.toFixed(2)}</span>
            ) : null}
          </p>
        </div>
        {budget > 0 ? (
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full ${pct >= 100 ? "bg-destructive" : pct >= 75 ? "bg-amber-500" : "bg-primary"}`}
              style={{ width: `${pct}%` }}
            />
          </div>
        ) : null}
        <p className="mt-2 text-[11px] text-muted-foreground">
          {totals?.calls ?? 0} paid calls, {saved} avoided by cache or rules,{" "}
          {(totals?.tokens ?? 0).toLocaleString()} tokens.
        </p>
        {spend.data?.byTask?.length ? (
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto pr-1">
            {spend.data.byTask.map((t) => (
              <li
                key={`${t.task}-${t.tier}`}
                className="flex items-center justify-between gap-3 text-[11px]"
              >
                <span className="truncate text-muted-foreground">
                  {t.task} <span className="opacity-60">({t.tier})</span>
                </span>
                <span className="tabular-nums">
                  {t.calls} · ${t.usd.toFixed(3)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <Row
        label="Cost controls"
        hint="Master switch for budgets, caching and rule-first shortcuts."
      >
        <input
          type="checkbox"
          checked={ai.enabled}
          onChange={(e) => onPatch({ enabled: e.target.checked })}
          className="h-4 w-4 accent-[hsl(var(--primary))]"
        />
      </Row>
      <Row
        label="Try rules before AI"
        hint="Junk filtering, topic filing and internal links run free where confident."
      >
        <input
          type="checkbox"
          checked={ai.heuristics_first}
          onChange={(e) => onPatch({ heuristics_first: e.target.checked })}
          className="h-4 w-4 accent-[hsl(var(--primary))]"
        />
      </Row>
      <Row
        label="Keep free-capable tasks on free AI"
        hint="Blocks paid models for triage, angles, links, titles, search grounding, and checks."
      >
        <input
          type="checkbox"
          checked={ai.block_paid_for_free_tasks}
          onChange={(e) => onPatch({ block_paid_for_free_tasks: e.target.checked })}
          className="h-4 w-4 accent-[hsl(var(--primary))]"
        />
      </Row>
      <Row
        label="Reuse recent judgements"
        hint="Identical prompts are served from the shared cache."
      >
        <input
          type="checkbox"
          checked={ai.cache_enabled}
          onChange={(e) => onPatch({ cache_enabled: e.target.checked })}
          className="h-4 w-4 accent-[hsl(var(--primary))]"
        />
      </Row>
      <Row label="Cache lifetime (minutes)">
        <input
          type="number"
          min={5}
          max={4320}
          defaultValue={ai.cache_ttl_minutes}
          onBlur={(e) => onPatch({ cache_ttl_minutes: Number(e.target.value) })}
          className="input-base w-24"
        />
      </Row>
      <Row label="Daily spend cap (USD)" hint="0 removes the cap.">
        <input
          type="number"
          min={0}
          step={0.5}
          defaultValue={ai.daily_usd_budget}
          onBlur={(e) => onPatch({ daily_usd_budget: Number(e.target.value) })}
          className="input-base w-24"
        />
      </Row>
      <Row label="Daily call cap" hint="0 removes the cap.">
        <input
          type="number"
          min={0}
          max={5000}
          defaultValue={ai.daily_call_budget}
          onBlur={(e) => onPatch({ daily_call_budget: Number(e.target.value) })}
          className="input-base w-24"
        />
      </Row>
      <Row label="When the budget runs out">
        <select
          value={ai.over_budget_mode}
          onChange={(e) =>
            onPatch({ over_budget_mode: e.target.value as AiCostConfig["over_budget_mode"] })
          }
          className="select-base"
        >
          {OVER_BUDGET_MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </Row>
      <Row
        label="Article writer model"
        hint="Fact-checking and writing always run, even over budget, in degrade mode."
      >
        <select
          value={ai.writer_tier}
          onChange={(e) => onPatch({ writer_tier: e.target.value as AiCostConfig["writer_tier"] })}
          className="select-base"
        >
          {WRITER_TIERS.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </Row>
    </div>
  );
}
