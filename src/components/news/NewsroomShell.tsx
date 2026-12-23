import { Link, useParams, useRouterState, useNavigate } from "@tanstack/react-router";
import { ReactNode, useState } from "react";
import {
  Check,
  Sparkles,
  FileEdit,
  Send,
  ArrowLeft,
  ArrowRight,
  Bot,
  Lightbulb,
  Loader2,
} from "lucide-react";

const STEPS = [
  {
    id: "plan",
    label: "1. Planning",
    short: "Planning",
    icon: Sparkles,
    to: "/newsroom/story/$id/plan" as const,
    tip: "Lock the brief: working title, angle, audience, and reporting notes. The AI auto-fill turns a topic into a full brief — then continue to Production.",
  },
  {
    id: "produce",
    label: "2. Production",
    short: "Production",
    icon: FileEdit,
    to: "/newsroom/story/$id/produce" as const,
    tip: "Draft against your brief. Use the Research, Headline, Fact-check, and Humanizer panels — each one writes back into the same story. Add cover media, then move to Publication.",
  },
  {
    id: "publish",
    label: "3. Publication",
    short: "Publication",
    icon: Send,
    to: "/newsroom/story/$id/publish" as const,
    tip: "Generate SEO, confirm cover media, then publish to Mwenendo. Syndicate to WordPress, webhooks, Medium or Substack from the same screen.",
  },
];

export function NewsroomShell({
  children,
  title,
  onAdvance,
  advanceLabel,
}: {
  children: ReactNode;
  title?: string;
  onAdvance?: () => Promise<void> | void;
  advanceLabel?: string;
}) {
  const { id } = useParams({ strict: false }) as { id: string };
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const [advancing, setAdvancing] = useState(false);
  const activeIdx = Math.max(
    0,
    STEPS.findIndex((s) => pathname.endsWith(`/${s.id}`)),
  );
  const current = STEPS[activeIdx];
  const prev = activeIdx > 0 ? STEPS[activeIdx - 1] : null;
  const next = activeIdx < STEPS.length - 1 ? STEPS[activeIdx + 1] : null;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          to="/newsroom"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All stories
        </Link>
        {title && <h2 className="text-sm font-semibold truncate">{title}</h2>}
      </div>

      <nav className="flex items-center gap-1 rounded-xl border border-border bg-card p-1 shadow-soft overflow-x-auto">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const isActive = i === activeIdx;
          const isDone = i < activeIdx;
          return (
            <Link
              key={s.id}
              to={s.to}
              params={{ id }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap transition ${
                isActive
                  ? "bg-primary text-primary-foreground"
                  : isDone
                    ? "text-foreground hover:bg-muted"
                    : "text-muted-foreground hover:bg-muted"
              }`}
            >
              {isDone ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
              {s.label}
            </Link>
          );
        })}
      </nav>

      {/* AI Newsroom Coach — contextual handoff per stage */}
      <div className="rounded-xl border border-primary/20 bg-gradient-to-r from-primary/5 via-card to-card p-3 shadow-soft">
        <div className="flex items-start gap-2.5">
          <div className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <Bot className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
              Newsroom Coach · {current.short}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <Lightbulb className="mr-1 inline h-3 w-3 text-amber-500" />
              {current.tip}
            </p>
          </div>
        </div>
      </div>

      {children}

      {/* Stage-to-stage connector */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card p-2 shadow-soft sm:p-3">
        {prev ? (
          <Link
            to={prev.to}
            params={{ id }}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to {prev.short}
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          onAdvance ? (
            <button
              type="button"
              disabled={advancing}
              onClick={async () => {
                try {
                  setAdvancing(true);
                  await onAdvance();
                  navigate({ to: next.to, params: { id } });
                } finally {
                  setAdvancing(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-soft hover:opacity-90 disabled:opacity-60"
            >
              {advancing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {advancing ? "Preparing…" : (advanceLabel ?? `Continue to ${next.short}`)}{" "}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <Link
              to={next.to}
              params={{ id }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-soft hover:opacity-90"
            >
              Continue to {next.short} <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )
        ) : (
          <Link
            to="/news"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-medium hover:bg-card"
          >
            View on Mwenendo <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
    </div>
  );
}
