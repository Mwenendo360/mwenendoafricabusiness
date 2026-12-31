import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  PenSquare,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Link2,
  Zap,
  Lightbulb,
  TrendingUp,
} from "lucide-react";
import {
  submitNewsIntake,
  commissionEvergreen,
  suggestIntakeAngles,
  draftFromSourcesNow,
  writeLeadWithAiNow,
} from "@/lib/newsroom/commandcentre.functions";
import { createPost } from "@/lib/news-posts.functions";
import { MediaIntakePanel } from "@/components/news/MediaIntakePanel";
import { OpinionDeskPanel } from "@/components/news/OpinionDeskPanel";
import { isOpinionFormat } from "@/lib/newsroom/opinion-desk.functions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  consumeIntakeHandoff,
  dedupeIntakeSources,
  dedupeIntakeUrls,
  INTAKE_FORMAT_GUIDANCE,
  INTAKE_HANDOFF_EVENT,
  INTAKE_ORIGIN_LABELS,
  type IntakeOrigin,
  type IntakeSourceRef,
} from "@/lib/newsroom/intake-handoff";
import { PRIMARY_CATEGORIES } from "@/lib/news-categories";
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
  slug?: string | null;
  reason?: string | null;
  error?: string;
};

type AngleSuggestion = {
  angle: string;
  headline: string;
  why: string;
  audience_hook: string;
  performance_score: number;
};

type FreeDraftPreview = {
  title: string;
  excerpt: string;
  highlights: string[];
  body: string;
  category: string;
  region: "KE" | "AF" | "WORLD";
  format_slug: string;
  seo_title: string;
  seo_description: string;
  model_used: string;
  word_count: number;
  link_count: number;
  sources: Array<{ url: string; source: string; title: string }>;
  standards: {
    ok: boolean;
    blocking: string[];
    advisory: string[];
  };
};

/**
 * Human-directed news desk: an admin pastes credible source URLs and a brief
 * and can either draft a complete journalistic article immediately using
 * free-tier AI (`gemini-helium` / `gemini-3.5-flash-lite`) or queue it into
 * the autonomous pipeline — no paid credits required.
 */
export function IntakePanel({ onDone }: { onDone?: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const intakeFn = useServerFn(submitNewsIntake);
  const evergreenFn = useServerFn(commissionEvergreen);
  const anglesFn = useServerFn(suggestIntakeAngles);
  const draftFn = useServerFn(draftFromSourcesNow);
  const writeLeadFn = useServerFn(writeLeadWithAiNow);
  const createPostFn = useServerFn(createPost);

  const [opinionDeskSlug, setOpinionDeskSlug] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [meta, setMeta] = useState<{
    source_name?: string;
    platform?: string;
    captured_at?: string;
  }>({});
  const [urls, setUrls] = useState("");
  const [sourceRefs, setSourceRefs] = useState<IntakeSourceRef[]>([]);
  const [note, setNote] = useState("");
  const [breaking, setBreaking] = useState(false);
  const [format, setFormat] = useState("");
  const [suggestedCategory, setSuggestedCategory] = useState("");
  const [suggestedRegion, setSuggestedRegion] = useState<"" | "KE" | "AF" | "WORLD">("");
  const [origin, setOrigin] = useState<IntakeOrigin | "">("");
  const [originLabel, setOriginLabel] = useState("");
  const [verificationStatus, setVerificationStatus] = useState("");
  const [mode, setMode] = useState<"single_story" | "separate">("single_story");
  // Loaded from the Mwenendo Media Agent Brief: its facts and links are the
  // factual basis, so the desk writes straight from them.
  const [agentBrief, setAgentBrief] = useState(false);
  const [results, setResults] = useState<IntakeResult[]>([]);
  const [angles, setAngles] = useState<AngleSuggestion[]>([]);
  const [chosenAngles, setChosenAngles] = useState<string[]>([]);
  const [freeDraft, setFreeDraft] = useState<FreeDraftPreview | null>(null);

  const resetForm = (clearResults = true) => {
    setTitle("");
    setNotes("");
    setUrls("");
    setSourceRefs([]);
    setNote("");
    setMeta({});
    setFormat("");
    setBreaking(false);
    setSuggestedCategory("");
    setSuggestedRegion("");
    setOrigin("");
    setOriginLabel("");
    setVerificationStatus("");
    setAgentBrief(false);
    setAngles([]);
    setChosenAngles([]);
    setFreeDraft(null);
    if (clearResults) setResults([]);
  };

  const toggleAngle = (angle: string) =>
    setChosenAngles((prev) =>
      prev.includes(angle) ? prev.filter((a) => a !== angle) : [...prev, angle].slice(0, 5),
    );

  useEffect(() => {
    const apply = () => {
      const h = consumeIntakeHandoff();
      if (!h) return;
      const shouldReplace = h.replace !== false;
      if (shouldReplace) {
        setTitle(h.title?.trim() ?? "");
        setNotes(h.notes ?? "");
        setNote(h.angle?.trim() ?? "");
        setUrls(dedupeIntakeUrls(h.urls).join("\n"));
        setSourceRefs(dedupeIntakeSources(h.sources ?? []));
        setMeta(h.meta ?? {});
        setFormat(h.format ?? "");
        setBreaking(Boolean(h.breaking));
        setSuggestedCategory(h.category ?? "");
        setSuggestedRegion(h.region ?? "");
        setOrigin(h.origin ?? "");
        setOriginLabel(
          h.origin_label ?? (h.origin ? INTAKE_ORIGIN_LABELS[h.origin] : "") ?? "",
        );
        setVerificationStatus(h.verification_status ?? "");
        setAgentBrief(Boolean(h.agent_brief));
        setResults([]);
        setAngles([]);
        setChosenAngles([]);
        setFreeDraft(null);
      } else {
        if (h.title?.trim()) setTitle((prev) => prev.trim() || h.title!.trim());
        setNotes((prev) => (prev.trim() ? `${prev.trim()}\n\n---\n\n${h.notes}` : h.notes));
        if (h.angle?.trim()) setNote((prev) => prev.trim() || h.angle!.trim());
        setUrls((prev) => {
          const existing = prev.split(/\s+/).filter(Boolean);
          return dedupeIntakeUrls([...existing, ...h.urls]).join("\n");
        });
        if (h.sources?.length) {
          setSourceRefs((prev) => dedupeIntakeSources([...prev, ...h.sources!]));
        }
        if (h.meta) setMeta((m) => ({ ...m, ...h.meta }));
        if (h.format) setFormat((prev) => prev || h.format!);
        if (h.breaking) setBreaking(true);
        if (h.category) setSuggestedCategory((prev) => prev || h.category!);
        if (h.region) setSuggestedRegion((prev) => prev || h.region!);
        if (h.origin) {
          setOrigin(h.origin);
          setOriginLabel(h.origin_label ?? INTAKE_ORIGIN_LABELS[h.origin]);
        }
        if (h.verification_status) setVerificationStatus(h.verification_status);
        if (h.agent_brief) setAgentBrief(true);
      }
      const nextUrls = dedupeIntakeUrls(h.urls).join("\n");
      const nextNotes = h.notes ?? "";
      const nextAngle = h.angle?.trim() ?? "";
      const nextTitle = h.title?.trim() ?? "";
      const label = h.origin_label ?? (h.origin ? INTAKE_ORIGIN_LABELS[h.origin] : "");
      toast.success(
        h.agent_brief
          ? "Agent Brief loaded — ready to write"
          : label
            ? `Loaded from ${label} into Write from sources`
            : "Story loaded into Write from sources",
      );
      // Automatically suggest story angle and possible headlines when a story
      // arrives from sources so editors never have to click an extra step.
      if (nextUrls.length >= 6 || nextNotes.trim().length >= 40) {
        autoAnglesM.mutate({
          urls: nextUrls || undefined,
          notes: nextNotes.trim() || undefined,
          note: nextAngle || undefined,
          hadTitle: Boolean(nextTitle),
          hadAngle: Boolean(nextAngle),
        });
      }
    };
    apply();
    window.addEventListener(INTAKE_HANDOFF_EVENT, apply);
    return () => window.removeEventListener(INTAKE_HANDOFF_EVENT, apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const urlCount = urls.split(/[\s,]+/).filter((u) => /^https?:\/\/|\w+\.\w/.test(u.trim())).length;
  const canSubmit = notes.trim().length >= 40 || urls.trim().length >= 6;
  const officialCount = sourceRefs.filter((s) => s.official).length;

  const submitM = useMutation({
    mutationFn: () =>
      intakeFn({
        data: {
          title: title.trim() || undefined,
          origin: origin || undefined,
          category: suggestedCategory || undefined,
          region: suggestedRegion || undefined,
          verification_status: verificationStatus.trim() || undefined,
          urls: urls || undefined,
          notes: notes.trim() || undefined,
          meta: Object.keys(meta).length ? meta : undefined,
          note: note.trim() || undefined,
          angles: chosenAngles.length ? chosenAngles : undefined,
          format: format || undefined,
          breaking,
          mode,
          agent_brief: agentBrief || undefined,
          skip_research_and_verification: true,
        },
      }),
    onSuccess: (r) => {
      const rows = ((r as { results?: IntakeResult[] })?.results ?? []) as IntakeResult[];
      setResults(rows);
      const needsAttention = rows.some((row) =>
        ["processing_deferred", "failed", "needs_review", "held_for_approval"].includes(row.status),
      );
      if (!needsAttention) resetForm(false);

      const publishedCount = rows.filter((row) => row.status === "published").length;
      if (rows.length === 1 && rows[0].status === "published") {
        toast.success("Article written and published live!");
      } else if (publishedCount === rows.length && rows.length > 1) {
        toast.success(`${publishedCount} articles written and published live!`);
      } else if (rows.length === 1) {
        const single = rows[0];
        if (single.status === "processing_deferred" || single.status === "failed") {
          toast.error(
            single.error ||
              single.reason ||
              `Writing deferred (${single.status.replace(/_/g, " ")})`,
          );
        } else {
          toast.info(`Writing submission — ${single.status.replace(/_/g, " ")}`);
        }
      } else {
        const firstErr = rows.find((row) => row.error)?.error;
        if (firstErr && publishedCount === 0) {
          toast.error(firstErr);
        } else {
          toast.info(
            `${rows.length} articles sent to writing (${publishedCount} published immediately)`,
          );
        }
      }
      void qc.invalidateQueries({ queryKey: ["newsroom-board"] });
      void qc.invalidateQueries({ queryKey: ["newsroom-articles"] });
      onDone?.();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Intake failed"),
  });

  const publishLeadM = useMutation({
    mutationFn: (leadId: string) => writeLeadFn({ data: { id: leadId } }),
    onSuccess: (res, leadId) => {
      setResults((prev) =>
        prev.map((row) =>
          row.lead_id === leadId
            ? {
                ...row,
                status: res.outcome,
                slug: res.slug ?? row.slug,
                reason: res.reason ?? row.reason,
                error: undefined,
              }
            : row,
        ),
      );
      if (res.outcome === "published") {
        toast.success("Article written, verified and published live!");
      } else {
        toast.info(res.reason ?? `Status: ${res.outcome.replace(/_/g, " ")}`);
      }
      void qc.invalidateQueries({ queryKey: ["newsroom-board"] });
      void qc.invalidateQueries({ queryKey: ["newsroom-articles"] });
      onDone?.();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not finish publishing"),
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
      if (rows[0]) {
        if (!title.trim() && rows[0].headline) setTitle(rows[0].headline);
        if (!note.trim() && rows[0].angle) setNote(rows[0].angle);
      }
      if (!rows.length) toast.error("No angle could be drawn from these sources");
      else toast.success(`${rows.length} headline & angle option${rows.length === 1 ? "" : "s"} ready`);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not suggest angles"),
  });

  const autoAnglesM = useMutation({
    mutationFn: (vars: {
      urls?: string;
      notes?: string;
      note?: string;
      hadTitle: boolean;
      hadAngle: boolean;
    }) =>
      anglesFn({
        data: {
          urls: vars.urls,
          notes: vars.notes,
          note: vars.note,
        },
      }),
    onSuccess: (r, vars) => {
      const rows = ((r as { angles?: AngleSuggestion[] })?.angles ?? []) as AngleSuggestion[];
      setAngles(rows);
      if (rows[0]) {
        if (!vars.hadTitle && rows[0].headline) {
          setTitle((prev) => (prev.trim() ? prev : rows[0].headline));
        }
        if (!vars.hadAngle && rows[0].angle) {
          setNote((prev) => (prev.trim() ? prev : rows[0].angle));
        }
      }
    },
    onError: () => {
      /* Auto-suggestion is best-effort; editors can still edit and publish immediately. */
    },
  });

  const draftM = useMutation({
    mutationFn: () =>
      draftFn({
        data: {
          title: title.trim() || undefined,
          origin: origin || undefined,
          category: suggestedCategory || undefined,
          region: suggestedRegion || undefined,
          verification_status: verificationStatus.trim() || undefined,
          urls: urls || undefined,
          notes: notes.trim() || undefined,
          meta: Object.keys(meta).length ? meta : undefined,
          note: note.trim() || chosenAngles[0] || undefined,
          format: format || undefined,
          breaking,
          agent_brief: agentBrief || undefined,
        },
      }),
    onSuccess: (r) => {
      const draft = r as FreeDraftPreview;
      setFreeDraft(draft);
      toast.success(
        `Draft ready (${draft.word_count} words · ${draft.model_used}, no credits used)`,
      );
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not draft article"),
  });

  const openEditorM = useMutation({
    mutationFn: async (draft: FreeDraftPreview) => {
      const highlightsBlock = draft.highlights.length
        ? `## Key highlights\n\n${draft.highlights.map((h) => `- ${h}`).join("\n")}\n\n`
        : "";
      const created = await createPostFn({
        data: {
          title: draft.title.slice(0, 200),
          excerpt: draft.excerpt.slice(0, 500) || null,
          body: `${highlightsBlock}${draft.body}`.trim(),
          category: draft.category as never,
          tags: [],
          surfaces: ["news" as never],
          author_name: "Mwenendo",
          content_type: draft.format_slug,
        },
      });
      return created.post?.id as string | undefined;
    },
    onSuccess: (postId) => {
      onDone?.();
      if (postId) {
        toast.success("Draft saved — opening editor");
        void navigate({ to: "/news/edit/$id", params: { id: postId } });
      } else {
        toast.success("Draft saved");
      }
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save draft"),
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
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-bold">Write from sources</h2>
          </div>
          <div className="flex items-center gap-2">
            {(title || notes || urls || origin || agentBrief) && (
              <button
                type="button"
                onClick={() => {
                  resetForm(true);
                  toast.success("Form cleared — ready for a new story");
                }}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[10px] font-semibold text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="h-3 w-3" /> Clear &amp; start fresh
              </button>
            )}
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              <Sparkles className="h-3 w-3" /> Free AI · No credits required
            </span>
          </div>
        </div>

        {(origin || agentBrief) && (
          <div
            className={`mb-3 rounded-lg border p-3 text-xs ${
              agentBrief
                ? "border-primary/30 bg-primary/5"
                : /unverified|social/i.test(verificationStatus)
                  ? "border-amber-500/35 bg-amber-500/5"
                  : "border-emerald-500/30 bg-emerald-500/5"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-foreground">
                Commissioned from {originLabel || (agentBrief ? "Agent Brief" : "Editorial desk")}
                {verificationStatus ? (
                  <span className="ml-2 rounded-full border border-current/20 px-2 py-0.5 text-[10px] font-bold uppercase">
                    {verificationStatus}
                  </span>
                ) : null}
              </p>
              <span className="text-[10px] font-medium text-muted-foreground">
                {urlCount} source{urlCount === 1 ? "" : "s"}
                {officialCount > 0 ? ` · ${officialCount} official` : ""}
              </span>
            </div>
            <p className="mt-1 text-muted-foreground">
              {agentBrief ||
              /verified|official|credible|confirmed/i.test(verificationStatus) ||
              (urlCount >= 2 && !/unverified|social/i.test(verificationStatus))
                ? "Credible, verified sources ready — goes straight to writing and publication with no redundant double-checks."
                : "Story details, editorial brief, research material, and original source links were carried forward automatically."}
            </p>
            {agentBrief && (
              <button
                type="button"
                onClick={() => setAgentBrief(false)}
                className="mt-2 text-[11px] font-semibold text-primary underline"
              >
                Research this again anyway
              </button>
            )}
          </div>
        )}

        {!origin && !agentBrief && (
          <p className="mb-3 text-xs text-muted-foreground">
            Start a story here or send one from Discover (News brief, Radar, Follow-ups, or
            Trending now). Headline, suggested story angle, brief, and verified links populate
            automatically so you can publish straight away.
          </p>
        )}

        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Story title / working headline
        </label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Declarative sentence-case headline (or leave blank to generate from sources)"
          className="mb-3 w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs font-medium outline-none focus:ring-2 focus:ring-primary/40"
        />

        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Proposed story angle / editorial brief
          </label>
          <button
            type="button"
            onClick={() => anglesM.mutate()}
            disabled={anglesM.isPending || autoAnglesM.isPending || !canSubmit}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary hover:bg-primary/15 disabled:opacity-50"
          >
            {anglesM.isPending || autoAnglesM.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Lightbulb className="h-3 w-3" />
            )}
            {anglesM.isPending || autoAnglesM.isPending
              ? "Suggesting angles…"
              : "Refresh angles & headlines"}
          </button>
        </div>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="What Mwenendo should focus on, who it affects, and the key question the article must answer"
          className="mb-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-primary/40"
        />

        {autoAnglesM.isPending && angles.length === 0 && (
          <p className="mb-3 inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin text-primary" />
            Auto-suggesting story angle and possible headlines from your sources…
          </p>
        )}

        {angles.length > 0 && (
          <div className="mb-3 space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Suggested headlines &amp; angles — click to use headline or select several to publish
              in parallel
            </p>
            {angles.map((a) => {
              const active = chosenAngles.includes(a.angle);
              return (
                <div
                  key={a.angle}
                  className={`rounded-lg border p-2.5 transition ${
                    active
                      ? "border-primary bg-primary/10"
                      : "border-border bg-card hover:border-primary/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        toggleAngle(a.angle);
                        setNote(a.angle);
                        if (a.headline) setTitle(a.headline);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="text-xs font-bold leading-snug">
                        <span className="mr-2 text-primary">{active ? "☑" : "☐"}</span>
                        {a.headline || a.angle}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">{a.angle}</p>
                      {a.audience_hook && (
                        <p className="mt-0.5 text-[11px] text-foreground/80">
                          Hook: {a.audience_hook}
                        </p>
                      )}
                      {a.why && (
                        <p className="mt-0.5 text-[10px] italic text-muted-foreground">{a.why}</p>
                      )}
                    </button>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                        <TrendingUp className="h-3 w-3" />
                        {a.performance_score}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (a.headline) setTitle(a.headline);
                          setNote(a.angle);
                        }}
                        className="rounded border border-border bg-surface px-2 py-0.5 text-[10px] font-semibold hover:border-primary/40 hover:text-primary"
                      >
                        Use headline
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            <p className="text-[11px] text-muted-foreground">
              {chosenAngles.length > 1
                ? `${chosenAngles.length} angles selected — ${chosenAngles.length} separate articles will be written and published in parallel.`
                : "Leave unselected to write one article using the working headline and angle above."}
            </p>
          </div>
        )}

        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Research material, verified facts &amp; context (primary)
        </label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={8}
          placeholder={
            "Paste the transcript, statement, verified facts, intelligence brief, post text or reporter notes.\nInclude who said it, where and when if known."
          }
          className="w-full rounded-lg border border-border bg-surface p-3 text-xs outline-none focus:ring-2 focus:ring-primary/40"
        />

        <div className="mt-2 grid gap-2 sm:grid-cols-5">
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
          <select
            value={suggestedCategory}
            onChange={(e) => setSuggestedCategory(e.target.value)}
            className="rounded-lg border border-border bg-surface px-2.5 py-2 text-xs"
            aria-label="Editorial pillar"
          >
            <option value="">Pillar: Auto-detect</option>
            {PRIMARY_CATEGORIES.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.shortLabel}
              </option>
            ))}
          </select>
          <select
            value={suggestedRegion}
            onChange={(e) =>
              setSuggestedRegion(e.target.value as "" | "KE" | "AF" | "WORLD")
            }
            className="rounded-lg border border-border bg-surface px-2.5 py-2 text-xs"
            aria-label="Region"
          >
            <option value="">Region: Auto</option>
            <option value="KE">Kenya (KE)</option>
            <option value="AF">Africa (AF)</option>
            <option value="WORLD">World</option>
          </select>
        </div>

        <label className="mb-1 mt-3 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Story format (locked before writing)
        </label>
        <div className="max-w-sm">
          <select
            value={format}
            onChange={(e) => {
              const next = e.target.value;
              setFormat(next);
              if (next && isOpinionFormat(next)) setOpinionDeskSlug(next);
            }}
            aria-label="Story format"
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs font-medium outline-none focus:ring-2 focus:ring-primary/40"
          >
            <option value="">Auto-detect best format</option>
            {INTAKE_FORMATS.map((f) => (
              <option key={f.slug} value={f.slug} title={f.blurb}>
                {f.title}
              </option>
            ))}
          </select>
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          {format && INTAKE_FORMAT_GUIDANCE[format] ? (
            <>
              <span className="font-semibold text-foreground">
                {INTAKE_FORMATS.find((f) => f.slug === format)?.title} guidance:
              </span>{" "}
              {INTAKE_FORMAT_GUIDANCE[format]}
            </>
          ) : (
            "No format locked: the desk chooses the best format from the material and applies inverted-pyramid structure."
          )}
        </p>

        <label className="mb-1 mt-3 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Source links (reference &amp; inline citation)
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

        {sourceRefs.length > 0 && (
          <div className="mt-2 rounded-lg border border-border bg-surface p-2.5">
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
              Attached source references ({sourceRefs.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {sourceRefs.map((s) => (
                <a
                  key={s.url}
                  href={s.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-[11px] hover:border-primary/40"
                  title={s.headline || s.url}
                >
                  {s.official && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                      <ShieldCheck className="h-2.5 w-2.5" /> Official
                    </span>
                  )}
                  <span className="truncate font-medium">{s.name || s.domain || s.url}</span>
                  <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
                </a>
              ))}
            </div>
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
            {urlCount >= 2 ? (
              <span className="font-medium text-emerald-700 dark:text-emerald-300">
                {urlCount} sources attached · meets 2+ recommendation
              </span>
            ) : urlCount === 1 ? (
              <span className="font-medium text-amber-700 dark:text-amber-300">
                1 source attached · 2+ credible sources recommended
              </span>
            ) : notes.trim().length >= 40 ? (
              "Notes-led lead · add 2+ credible source links when available"
            ) : (
              "Add notes or 2+ credible source links"
            )}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => draftM.mutate()}
              disabled={draftM.isPending || !canSubmit}
              className="inline-flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3.5 py-2 text-xs font-bold text-primary hover:bg-primary/15 disabled:opacity-50"
              title="Generate a quick single-draft preview right on this page without creating a pipeline lead"
            >
              {draftM.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PenSquare className="h-3.5 w-3.5" />
              )}
              {draftM.isPending ? "Drafting…" : "Preview draft"}
            </button>
            <button
              onClick={() => submitM.mutate()}
              disabled={submitM.isPending || !canSubmit}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50"
              title="Submit straight to writing using the provided source(s), skipping further research and verification"
            >
              {submitM.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              {submitM.isPending
                ? "Sending to writing…"
                : chosenAngles.length > 1
                  ? `Send ${chosenAngles.length} to writing`
                  : "Send to writing"}
            </button>
          </div>
        </div>

        {freeDraft && (
          <div className="mt-4 space-y-3 rounded-xl border border-primary/30 bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Free AI Draft · {freeDraft.model_used} · {freeDraft.word_count} words ·{" "}
                  {freeDraft.link_count} inline link{freeDraft.link_count === 1 ? "" : "s"}
                </p>
                <h3 className="mt-1 text-base font-bold leading-snug">{freeDraft.title}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{freeDraft.excerpt}</p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const md = [
                      `# ${freeDraft.title}`,
                      "",
                      freeDraft.excerpt,
                      "",
                      ...(freeDraft.highlights.length
                        ? [
                            "## Key highlights",
                            "",
                            ...freeDraft.highlights.map((h) => `- ${h}`),
                            "",
                          ]
                        : []),
                      freeDraft.body,
                    ].join("\n");
                    await navigator.clipboard.writeText(md);
                    toast.success("Article copied as Markdown");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold hover:bg-muted"
                >
                  <Copy className="h-3.5 w-3.5" /> Copy markdown
                </button>
                <button
                  type="button"
                  onClick={() => openEditorM.mutate(freeDraft)}
                  disabled={openEditorM.isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[11px] font-bold text-primary-foreground disabled:opacity-50"
                >
                  {openEditorM.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileText className="h-3.5 w-3.5" />
                  )}
                  Save &amp; open in editor
                </button>
              </div>
            </div>

            {freeDraft.highlights.length > 0 && (
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  Key highlights
                </p>
                <ul className="mt-1.5 space-y-1 text-xs">
                  {freeDraft.highlights.map((h, i) => (
                    <li key={i}>• {h}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="max-h-[360px] overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-card p-3 text-xs leading-relaxed">
              {freeDraft.body}
            </div>

            {freeDraft.standards.blocking.length > 0 && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-800 dark:text-amber-300">
                Check before publishing: {freeDraft.standards.blocking.join(" · ")}
              </p>
            )}
          </div>
        )}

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
            {results.map((r, i) => {
              const published = r.status === "published";
              const deferred = r.status === "processing_deferred";
              const held =
                r.status === "needs_review" ||
                r.status === "held_for_approval" ||
                r.status === "queued";
              const failed = r.status === "failed";
              return (
                <div
                  key={r.lead_id ?? i}
                  className={`rounded-lg border p-3 ${
                    published
                      ? "border-emerald-500/40 bg-emerald-500/5"
                      : deferred || held
                        ? "border-amber-500/40 bg-amber-500/5"
                        : failed
                          ? "border-destructive/40 bg-destructive/5"
                          : "border-border bg-surface"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-semibold">{r.title}</p>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        published
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : deferred || held
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : failed
                              ? "bg-destructive/15 text-destructive"
                              : "bg-primary/10 text-primary"
                      }`}
                    >
                      {published ? "Published live" : r.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  {r.angle && (
                    <p className="mt-1 text-[11px] italic text-muted-foreground">{r.angle}</p>
                  )}
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {r.original_coverage ? "Original Mwenendo coverage · " : ""}
                    {r.urls.length} source{r.urls.length === 1 ? "" : "s"}
                  </p>
                  {published && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {r.slug && (
                        <Link
                          to="/news/$slug"
                          params={{ slug: r.slug }}
                          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          <ExternalLink className="h-3 w-3" />
                          View published article
                        </Link>
                      )}
                      <Link
                        to="/newsroom"
                        search={{ section: "Editorial", view: "articles" }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-card px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                      >
                        Open in Articles
                      </Link>
                    </div>
                  )}
                  {!published && (deferred || failed || held) && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/20 bg-background/70 px-2.5 py-2 text-[11px]">
                      <p className="text-foreground/90">
                        {r.error ||
                          r.reason ||
                          "The lead was saved, but publication did not complete in this pass."}
                      </p>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {r.lead_id && (
                          <button
                            type="button"
                            onClick={() => publishLeadM.mutate(r.lead_id!)}
                            disabled={publishLeadM.isPending}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground disabled:opacity-50"
                          >
                            {publishLeadM.isPending && publishLeadM.variables === r.lead_id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Zap className="h-3 w-3" />
                            )}
                            Finish &amp; publish now
                          </button>
                        )}
                        <Link
                          to="/newsroom"
                          search={{ section: "Editorial", view: "progress", tab: "board" }}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-semibold hover:bg-muted"
                        >
                          Track in In progress
                        </Link>
                        {deferred && canSubmit && (
                          <button
                            type="button"
                            onClick={() => draftM.mutate()}
                            disabled={draftM.isPending}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-semibold hover:bg-muted disabled:opacity-50"
                          >
                            {draftM.isPending ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <PenSquare className="h-3 w-3" />
                            )}
                            Preview draft
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {!published && !(deferred || failed || held) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Link
                        to="/newsroom"
                        search={{ section: "Editorial", view: "progress", tab: "board" }}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-semibold hover:bg-muted"
                      >
                        Track in In progress
                      </Link>
                    </div>
                  )}
                </div>
              );
            })}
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
              • <strong className="text-foreground">Auto-populated form:</strong> stories sent
              from Discover load with headline options, a suggested story angle, brief, and source
              links ready to go.
            </li>
            <li>
              • <strong className="text-foreground">2+ credible or verified sources:</strong> skip
              redundant re-research and second verification passes, flowing straight from writing to
              publication.
            </li>
            <li>
              • Sources are hyperlinked inline where they support a specific fact — never as a list
              at the end.
            </li>
            <li>• Attribution hygiene strips any link outside your supplied sources.</li>
            <li>• Related previous Mwenendo coverage is linked automatically.</li>
            <li>
              • <strong className="text-foreground">Multi-angle:</strong> select several suggested
              angles and each is written and published in parallel.
            </li>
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
