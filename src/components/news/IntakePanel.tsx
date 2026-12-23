import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { toast } from "sonner";
import { Loader2, Send, Sparkles, Link2, Zap, Lightbulb, TrendingUp } from "lucide-react";
import {
  submitNewsIntake,
  commissionEvergreen,
  suggestIntakeAngles,
} from "@/lib/newsroom/commandcentre.functions";
import { MediaIntakePanel } from "@/components/news/MediaIntakePanel";
import { OpinionDeskPanel } from "@/components/news/OpinionDeskPanel";
import { isOpinionFormat } from "@/lib/newsroom/opinion-desk.functions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { consumeIntakeHandoff, INTAKE_HANDOFF_EVENT } from "@/lib/newsroom/intake-handoff";
import { NEWS_FORMAT_MAP } from "@/lib/news-formats";

/** Formats an editor can lock in before the article is written. */
const INTAKE_FORMAT_SLUGS = [
  "breaking-news",
  "news-story",
  "feature-story",
  "analysis",
  "explainer",
  "opinion",
  "review",
  "listicle",
  "fact-check",
  "editorial",
  "commentary",
] as const;

const INTAKE_FORMATS = INTAKE_FORMAT_SLUGS.map((slug) => NEWS_FORMAT_MAP[slug]).filter(Boolean);

type IntakeResult = {
  lead_id: string | null;
  title: string;
  angle?: string;
  urls: string[];
  original_coverage: boolean;
  status: string;
  error?: string;
};

type AngleSuggestion = {
  angle: string;
  headline: string;
  why: string;
  audience_hook: string;
  performance_score: number;
};

/**
 * Human-directed news desk: an admin pastes credible source URLs and the
 * pipeline runs immediately — research, write, fact-check, score, publish,
 * distribute.
 */
export function IntakePanel({ onDone }: { onDone?: () => void }) {
  const intakeFn = useServerFn(submitNewsIntake);
  const evergreenFn = useServerFn(commissionEvergreen);
  const anglesFn = useServerFn(suggestIntakeAngles);

  const [opinionDeskSlug, setOpinionDeskSlug] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [meta, setMeta] = useState<{
    source_name?: string;
    platform?: string;
    captured_at?: string;
  }>({});
  const [urls, setUrls] = useState("");
  const [note, setNote] = useState("");
  const [breaking, setBreaking] = useState(false);
  const [format, setFormat] = useState("");
  const [mode, setMode] = useState<"single_story" | "separate">("single_story");
  // Loaded from the Mwenendo Media Agent Brief: its facts and links are the
  // factual basis, so the desk writes straight from them.
  const [agentBrief, setAgentBrief] = useState(false);
  const [results, setResults] = useState<IntakeResult[]>([]);
  const [angles, setAngles] = useState<AngleSuggestion[]>([]);
  const [chosenAngles, setChosenAngles] = useState<string[]>([]);

  const toggleAngle = (angle: string) =>
    setChosenAngles((prev) =>
      prev.includes(angle) ? prev.filter((a) => a !== angle) : [...prev, angle].slice(0, 5),
    );

  useEffect(() => {
    const apply = () => {
      const h = consumeIntakeHandoff();
      if (!h) return;
      setNotes((prev) => (prev.trim() ? `${prev.trim()}\n\n---\n\n${h.notes}` : h.notes));
      setUrls((prev) => {
        const existing = prev.split(/\s+/).filter(Boolean);
        const merged = [...existing, ...h.urls.filter((u) => !existing.includes(u))];
        return merged.join("\n");
      });
      if (h.meta) setMeta((m) => ({ ...m, ...h.meta }));
      if (h.agent_brief) setAgentBrief(true);
      toast.success(
        h.agent_brief ? "Agent Brief loaded — ready to write" : "Social post loaded into intake",
      );
    };
    apply();
    window.addEventListener(INTAKE_HANDOFF_EVENT, apply);
    return () => window.removeEventListener(INTAKE_HANDOFF_EVENT, apply);
  }, []);

  const urlCount = urls.split(/[\s,]+/).filter((u) => /^https?:\/\/|\w+\.\w/.test(u.trim())).length;
  const canSubmit = notes.trim().length >= 40 || urls.trim().length >= 6;

  const submitM = useMutation({
    mutationFn: () =>
      intakeFn({
        data: {
          urls: urls || undefined,
          notes: notes.trim() || undefined,
          meta: Object.keys(meta).length ? meta : undefined,
          note: note || undefined,
          angles: chosenAngles.length ? chosenAngles : undefined,
          format: format || undefined,
          breaking,
          mode,
          agent_brief: agentBrief || undefined,
        },
      }),
    onSuccess: (r) => {
      const rows = ((r as { results?: IntakeResult[] })?.results ?? []) as IntakeResult[];
      setResults(rows);
      setUrls("");
      setNote("");
      setNotes("");
      setMeta({});
      setAngles([]);
      setChosenAngles([]);
      setAgentBrief(false);

      toast.success(
        rows.length === 1
          ? `Lead processed — ${rows[0].status.replace(/_/g, " ")}`
          : `${rows.length} articles commissioned in parallel`,
      );
      onDone?.();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Intake failed"),
  });

  const anglesM = useMutation({
    mutationFn: () =>
      anglesFn({
        data: {
          urls: urls || undefined,
          notes: notes.trim() || undefined,
          note: note || undefined,
        },
      }),

    onSuccess: (r) => {
      const rows = ((r as { angles?: AngleSuggestion[] })?.angles ?? []) as AngleSuggestion[];
      setAngles(rows);
      if (!rows.length) toast.error("No angle could be drawn from these sources");
      else toast.success(`${rows.length} angle${rows.length === 1 ? "" : "s"} suggested`);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not suggest angles"),
  });

  const evergreenM = useMutation({
    mutationFn: () => evergreenFn({ data: { limit: 1 } }),
    onSuccess: () => {
      toast.success("Evergreen piece commissioned");
      onDone?.();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Commissioning failed"),
  });

  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
        <div className="mb-1 flex items-center gap-2">
          <Link2 className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-bold">News source intake</h2>
        </div>
        {agentBrief ? (
          <div className="mb-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs">
            <p className="font-semibold text-primary">Agent Brief on the manual desk</p>
            <p className="mt-1 text-muted-foreground">
              The facts and links below are already verified and are the basis of the article. It
              goes straight to writing: no second round of research or verification. The filed
              sources stay with the story and are linked in the text.
            </p>
            <button
              type="button"
              onClick={() => setAgentBrief(false)}
              className="mt-2 text-[11px] font-semibold text-primary underline"
            >
              Research this again anyway
            </button>
          </div>
        ) : (
          <p className="mb-3 text-xs text-muted-foreground">
            Notes and transcripts are the primary input. Paste what was said, seen or reported, then
            add the original links below for verification, attribution and citation. Notes are
            treated as unverified claims: every important claim is checked before publication.
          </p>
        )}

        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Notes / transcript (primary)
        </label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={8}
          placeholder={
            "Paste the transcript, statement, post text or reporter notes.\nInclude who said it, where and when if known."
          }
          className="w-full rounded-lg border border-border bg-surface p-3 text-xs outline-none focus:ring-2 focus:ring-primary/40"
        />

        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <input
            value={meta.source_name ?? ""}
            onChange={(e) => setMeta((m) => ({ ...m, source_name: e.target.value }))}
            placeholder="Source / publisher"
            className="rounded-lg border border-border bg-surface px-3 py-2 text-xs"
          />
          <input
            value={meta.platform ?? ""}
            onChange={(e) => setMeta((m) => ({ ...m, platform: e.target.value }))}
            placeholder="Platform / account"
            className="rounded-lg border border-border bg-surface px-3 py-2 text-xs"
          />
          <input
            value={meta.captured_at ?? ""}
            onChange={(e) => setMeta((m) => ({ ...m, captured_at: e.target.value }))}
            placeholder="Date (published / captured)"
            className="rounded-lg border border-border bg-surface px-3 py-2 text-xs"
          />
        </div>

        <label className="mb-1 mt-3 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Story format (locked before writing)
        </label>
        <div className="flex flex-wrap gap-1.5">
          {INTAKE_FORMATS.map((f) => {
            const active = format === f.slug;
            return (
              <button
                key={f.slug}
                type="button"
                title={f.blurb}
                onClick={() => {
                  setFormat(active ? "" : f.slug);
                  if (!active && isOpinionFormat(f.slug)) setOpinionDeskSlug(f.slug);
                }}
                className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
                  active
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-surface text-muted-foreground hover:border-primary/40 hover:text-foreground"
                }`}
              >
                {f.title}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[10px] text-muted-foreground">
          {format
            ? `Every article from this intake is written as a ${
                INTAKE_FORMATS.find((f) => f.slug === format)?.title
              }.`
            : "No format chosen: the desk picks the most suitable format from the material."}
        </p>

        <label className="mb-1 mt-3 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Source links (reference &amp; citation)
        </label>
        <textarea
          value={urls}
          onChange={(e) => setUrls(e.target.value)}
          rows={4}
          spellCheck={false}
          placeholder={
            "https://www.president.go.ke/statement...\nhttps://x.com/handle/status/...\nhttps://nation.africa/kenya/news/..."
          }
          className="w-full rounded-lg border border-border bg-surface p-3 font-mono text-xs outline-none focus:ring-2 focus:ring-primary/40"
        />

        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Editor's note (optional) — the angle you want Mwenendo to take, or let AI suggest one"
            className="w-full flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-primary/40"
          />
          <button
            type="button"
            onClick={() => anglesM.mutate()}
            disabled={anglesM.isPending || !canSubmit}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/15 disabled:opacity-50"
          >
            {anglesM.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Lightbulb className="h-3.5 w-3.5" />
            )}
            {anglesM.isPending ? "Reading sources…" : "Suggest angle"}
          </button>
        </div>

        {angles.length > 0 && (
          <div className="mt-3 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              AI-suggested angles — pick one or several; each becomes its own article, written in
              parallel
            </p>
            {angles.map((a) => {
              const active = chosenAngles.includes(a.angle);
              return (
                <button
                  key={a.angle}
                  type="button"
                  onClick={() => {
                    toggleAngle(a.angle);
                    setNote((prev) => (prev.trim() ? prev : a.angle));
                  }}
                  className={`w-full rounded-lg border p-3 text-left transition ${
                    active
                      ? "border-primary bg-primary/10"
                      : "border-border bg-surface hover:border-primary/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-bold">
                      <span className="mr-2 text-primary">{active ? "☑" : "☐"}</span>
                      {a.headline || a.angle}
                    </p>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                      <TrendingUp className="h-3 w-3" />
                      {a.performance_score}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">{a.angle}</p>
                  {a.audience_hook && (
                    <p className="mt-1 text-[11px] text-foreground/80">Hook: {a.audience_hook}</p>
                  )}
                  {a.why && (
                    <p className="mt-1 text-[11px] italic text-muted-foreground">{a.why}</p>
                  )}
                </button>
              );
            })}
            <p className="text-[11px] text-muted-foreground">
              {chosenAngles.length > 1
                ? `${chosenAngles.length} angles selected — ${chosenAngles.length} separate articles will be written simultaneously, each fact-checked, published and distributed on its own.`
                : "Select several angles to commission several distinct articles at once, or leave them unselected to use the editor's note."}
            </p>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={breaking}
              onChange={(e) => setBreaking(e.target.checked)}
            />
            Breaking / developing — jump the queue
          </label>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as typeof mode)}
            className="rounded-lg border border-border bg-surface px-2 py-1.5 text-xs"
          >
            <option value="single_story">All URLs = one story</option>
            <option value="separate">Each URL = its own story</option>
          </select>
          <span className="text-[11px] text-muted-foreground">
            {notes.trim().length >= 40
              ? `Notes-led lead · ${urlCount} reference link${urlCount === 1 ? "" : "s"} · claims verified before publication`
              : urlCount > 2
                ? `${urlCount} sources · files as original Mwenendo coverage`
                : urlCount > 0
                  ? `${urlCount} source${urlCount === 1 ? "" : "s"} · treated as a lead, verified before publication`
                  : "Add notes or a link"}
          </span>
          <button
            onClick={() => submitM.mutate()}
            disabled={submitM.isPending || !canSubmit}
            className="ml-auto inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50"
          >
            {submitM.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {submitM.isPending
              ? "Writing…"
              : chosenAngles.length > 1
                ? `Write ${chosenAngles.length} articles now`
                : "Submit & write now"}
          </button>
        </div>

        <div className="mt-4">
          <MediaIntakePanel
            onAnalyzed={(r) => {
              const added = [r.url, ...r.extraUrls].filter(Boolean);
              setUrls((prev) => {
                const existing = prev
                  .split(/\s+/)
                  .map((s) => s.trim())
                  .filter(Boolean);
                const merged = [...existing, ...added.filter((u) => !existing.includes(u))];
                return merged.join("\n");
              });
              setNotes((prev) => (prev.trim() ? `${prev.trim()}\n\n---\n\n${r.notes}` : r.notes));
              setMeta((m) => ({ ...m, ...r.meta }));
              setNote((prev) => prev.trim() || r.angle.trim());
              setAngles([]);
              setChosenAngles([]);
            }}
          />
        </div>

        {results.length > 0 && (
          <div className="mt-4 space-y-2">
            {results.map((r, i) => (
              <div key={r.lead_id ?? i} className="rounded-lg border border-border bg-surface p-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-xs font-semibold">{r.title}</p>
                  <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase text-primary">
                    {r.status.replace(/_/g, " ")}
                  </span>
                </div>
                {r.angle && (
                  <p className="mt-1 text-[11px] italic text-muted-foreground">{r.angle}</p>
                )}
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {r.original_coverage ? "Original Mwenendo coverage · " : ""}
                  {r.urls.length} source{r.urls.length === 1 ? "" : "s"}
                  {r.error ? ` · ${r.error}` : ""}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-4">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
          <div className="mb-1 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-bold">Autonomous evergreen desk</h2>
          </div>
          <p className="mb-3 text-xs text-muted-foreground">
            The engine no longer discovers news on its own. It autonomously commissions evergreen
            content only — explainers, guides, backgrounders, how-tos and educational pieces — all
            fully researched, fact-checked and written in house style.
          </p>
          <button
            onClick={() => evergreenM.mutate()}
            disabled={evergreenM.isPending}
            className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-50"
          >
            {evergreenM.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Zap className="h-3.5 w-3.5" />
            )}
            Commission an evergreen piece
          </button>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 text-xs text-muted-foreground shadow-soft">
          <p className="mb-2 font-bold text-foreground">How submitted sources are handled</p>
          <ul className="space-y-1.5">
            <li>
              • <strong className="text-foreground">3+ sources:</strong> synthesised into original
              Mwenendo coverage with our own headline, structure and context.
            </li>
            <li>
              • <strong className="text-foreground">1–2 sources:</strong> treated as a lead,
              verified and clearly attributed before publication.
            </li>
            <li>
              • Sources are hyperlinked inline where they support a specific fact — never as a list
              at the end.
            </li>
            <li>• Related previous Mwenendo coverage is linked automatically.</li>
            <li>
              • <strong className="text-foreground">Intake skips research:</strong> the notes,
              transcript and links you supply are the evidence, so the lead goes straight to
              writing. Research only runs if a specific factual gap is found.
            </li>
            <li>
              • <strong className="text-foreground">Multi-angle:</strong> select several suggested
              angles and each is written as its own article, in parallel.
            </li>
            <li>• Fact-checking is always mandatory, breaking or not.</li>
          </ul>
        </div>
      </div>
      <Dialog open={!!opinionDeskSlug} onOpenChange={(open) => !open && setOpinionDeskSlug(null)}>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Start a {opinionDeskSlug ? NEWS_FORMAT_MAP[opinionDeskSlug]?.title : ""} from an idea
            </DialogTitle>
          </DialogHeader>
          {opinionDeskSlug && (
            <OpinionDeskPanel
              formatSlug={opinionDeskSlug}
              formatTitle={NEWS_FORMAT_MAP[opinionDeskSlug]?.title ?? "Opinion"}
              onCreated={() => {
                setOpinionDeskSlug(null);
                onDone?.();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
