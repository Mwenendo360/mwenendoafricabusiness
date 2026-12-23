import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Cpu, Sparkles, UserCheck } from "lucide-react";
import type { NewsroomConfig } from "@/lib/newsroom/config";
import { operatingModeStatus, type OperatingMode } from "@/lib/newsroom/operating-mode";

const MODE_OPTIONS = [
  {
    mode: "autonomous" as const,
    label: "Autonomous",
    fullTitle: "Fully Autonomous",
    icon: Sparkles,
    tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    dot: "bg-emerald-500",
    description:
      "AI discovers leads, writes drafts, performs verification and auto-publishes directly.",
  },
  {
    mode: "hybrid" as const,
    label: "Hybrid",
    fullTitle: "Hybrid (Assisted)",
    icon: Cpu,
    tone: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
    dot: "bg-amber-500",
    description: "AI researches & drafts articles, but holds them in Ready for editor approval.",
  },
  {
    mode: "manual" as const,
    label: "Manual",
    fullTitle: "Manual Editorial",
    icon: UserCheck,
    tone: "border-slate-500/30 bg-slate-500/10 text-slate-600 dark:text-slate-400",
    dot: "bg-slate-400",
    description: "Automated engine paused. Human editors research, write, and publish manually.",
  },
];

export function OperatingModeBadge({
  config,
  compact = false,
  onSelectMode,
  disabled = false,
}: {
  config: Partial<NewsroomConfig>;
  compact?: boolean;
  onSelectMode?: (mode: "autonomous" | "hybrid" | "manual") => void;
  disabled?: boolean;
}) {
  const status = operatingModeStatus(config);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const effectiveMode =
    status.mode === "manual"
      ? "manual"
      : status.mode === "hybrid" || status.mode === "assisted"
        ? "hybrid"
        : "autonomous";

  const currentOption = MODE_OPTIONS.find((opt) => opt.mode === effectiveMode) ?? MODE_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={compact ? "relative" : "mt-3"}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        title={`Operating Mode: ${currentOption.fullTitle}. Click to switch modes.`}
        aria-label={`Operating Mode: ${currentOption.fullTitle}`}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`inline-flex items-center gap-2 border text-xs font-semibold transition ${
          compact ? "whitespace-nowrap rounded-lg px-3 py-2" : "rounded-full px-3 py-1"
        } ${currentOption.tone} ${disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer hover:opacity-90"}`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${currentOption.dot}`} />
        <span>{compact ? currentOption.label : currentOption.fullTitle}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 opacity-70 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Select newsroom engine mode"
          className="absolute right-0 top-full z-50 mt-1.5 w-80 rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-lg backdrop-blur-md"
        >
          <div className="border-b border-border/70 px-2.5 py-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Newsroom Engine Mode
            </p>
            <p className="mt-0.5 text-xs text-foreground/80">
              Three-part editorial engine control.
            </p>
          </div>

          <div className="mt-1 space-y-1">
            {MODE_OPTIONS.map((opt) => {
              const active = opt.mode === effectiveMode;
              const Icon = opt.icon;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onSelectMode?.(opt.mode);
                    setOpen(false);
                  }}
                  className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                    active
                      ? "bg-accent text-accent-foreground font-medium"
                      : "hover:bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${opt.dot}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <Icon className="h-3.5 w-3.5" />
                        {opt.fullTitle}
                      </span>
                      {active && <Check className="h-3.5 w-3.5 text-primary" />}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                      {opt.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {status.restrictions.length > 0 && (
            <div className="mt-2 border-t border-border/70 pt-2 px-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-500">
                Active Restrictions ({status.restrictions.length})
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] text-muted-foreground">
                {status.restrictions.map((r) => (
                  <li key={r.key}>{r.label}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
