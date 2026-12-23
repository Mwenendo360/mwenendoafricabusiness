// Social Media Strategy module — the editable operating layer the newsroom
// applies whenever it packages, reviews, schedules or publishes social content.
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ChevronDown, Loader2, RotateCcw, Save, Share2 } from "lucide-react";
import {
  getSocialStrategy,
  saveSocialStrategyFn,
  resetSocialStrategy,
} from "@/lib/newsroom/social-strategy.functions";
import {
  DEFAULT_SOCIAL_STRATEGY,
  PLATFORM_LABEL,
  SOCIAL_PLATFORMS,
  type PlatformStrategy,
  type SocialPlatform,
  type SocialPriorityId,
  type SocialStrategy,
} from "@/lib/newsroom/social-strategy";

const PRIORITY_IDS: SocialPriorityId[] = ["P1", "P2", "P3", "P4"];

const LIST_FIELDS: Array<{ key: keyof PlatformStrategy; label: string }> = [
  { key: "contentTypes", label: "Content types" },
  { key: "writingRules", label: "Writing rules" },
  { key: "formattingRules", label: "Formatting rules" },
  { key: "postingRules", label: "Posting rules" },
  { key: "engagementObjectives", label: "Engagement objectives" },
  { key: "visualRequirements", label: "Visual requirements" },
  { key: "metrics", label: "Performance metrics" },
];

function toText(value: string[]): string {
  return value.join("\n");
}
function fromText(value: string): string[] {
  return value
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

export function SocialStrategyPanel() {
  const qc = useQueryClient();
  const load = useServerFn(getSocialStrategy);
  const save = useServerFn(saveSocialStrategyFn);
  const reset = useServerFn(resetSocialStrategy);

  const { data, isLoading } = useQuery({
    queryKey: ["social-strategy"],
    queryFn: () => load({ data: undefined as never }),
  });

  const [draft, setDraft] = useState<SocialStrategy>(DEFAULT_SOCIAL_STRATEGY);
  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState<SocialPlatform>("facebook");

  useEffect(() => {
    if (data) setDraft(data as SocialStrategy);
  }, [data]);

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(data ?? DEFAULT_SOCIAL_STRATEGY),
    [draft, data],
  );

  const saveM = useMutation({
    mutationFn: () => save({ data: { strategy: draft } }),
    onSuccess: () => {
      toast.success("Social strategy saved. The newsroom applies it from the next story.");
      qc.invalidateQueries({ queryKey: ["social-strategy"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  const resetM = useMutation({
    mutationFn: () => reset({ data: undefined as never }),
    onSuccess: (s) => {
      setDraft(s as SocialStrategy);
      toast.success("Restored the house strategy.");
      qc.invalidateQueries({ queryKey: ["social-strategy"] });
    },
  });

  const p = draft.platforms[platform];

  const patchPlatform = (patch: Partial<PlatformStrategy>) =>
    setDraft({ ...draft, platforms: { ...draft.platforms, [platform]: { ...p, ...patch } } });

  return (
    <section className="rounded-2xl border border-border bg-card shadow-soft">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 p-4 text-left"
      >
        <span className="flex items-center gap-2">
          <Share2 className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold">Social media strategy</span>
          <span className="hidden text-xs text-muted-foreground sm:inline">
            Facebook · X · LinkedIn · WhatsApp
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="space-y-5 border-t border-border p-4">
          {isLoading ? (
            <p className="text-xs text-muted-foreground">Loading the strategy…</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                These rules are live. The newsroom applies them every time it decides whether a
                story travels, which platforms it reaches, how the copy is written and whether it
                may publish automatically.
              </p>

              {/* Master instruction */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold" htmlFor="social-master">
                  Standing instruction to the social editor
                </label>
                <textarea
                  id="social-master"
                  value={draft.masterInstruction}
                  onChange={(e) => setDraft({ ...draft, masterInstruction: e.target.value })}
                  rows={8}
                  className="input-base w-full font-mono text-[11px] leading-relaxed"
                />
              </div>

              {/* Universal rules */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold" htmlFor="social-universal">
                  House rules for every platform (one per line)
                </label>
                <textarea
                  id="social-universal"
                  value={toText(draft.universalRules)}
                  onChange={(e) => setDraft({ ...draft, universalRules: fromText(e.target.value) })}
                  rows={8}
                  className="input-base w-full text-[11px] leading-relaxed"
                />
              </div>

              {/* Priorities */}
              <div className="space-y-2">
                <p className="text-xs font-semibold">Story priority</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {PRIORITY_IDS.map((id) => {
                    const rule = draft.priorities[id];
                    return (
                      <div
                        key={id}
                        className="rounded-xl border border-border bg-surface p-3 space-y-1.5"
                      >
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                            {id}
                          </span>
                          <input
                            aria-label={`${id} label`}
                            value={rule.label}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                priorities: {
                                  ...draft.priorities,
                                  [id]: { ...rule, label: e.target.value },
                                },
                              })
                            }
                            className="input-base h-7 flex-1 text-[11px]"
                          />
                        </div>
                        <input
                          aria-label={`${id} urgency`}
                          value={rule.urgency}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              priorities: {
                                ...draft.priorities,
                                [id]: { ...rule, urgency: e.target.value },
                              },
                            })
                          }
                          className="input-base h-7 w-full text-[11px]"
                        />
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {SOCIAL_PLATFORMS.map((pl) => {
                            const on = rule.platforms.includes(pl);
                            return (
                              <button
                                key={pl}
                                type="button"
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    priorities: {
                                      ...draft.priorities,
                                      [id]: {
                                        ...rule,
                                        platforms: on
                                          ? rule.platforms.filter((x) => x !== pl)
                                          : [...rule.platforms, pl],
                                      },
                                    },
                                  })
                                }
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                                  on
                                    ? "bg-primary text-primary-foreground"
                                    : "border border-border text-muted-foreground hover:bg-muted"
                                }`}
                              >
                                {PLATFORM_LABEL[pl]}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Platform strategy */}
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {SOCIAL_PLATFORMS.map((pl) => (
                    <button
                      key={pl}
                      type="button"
                      onClick={() => setPlatform(pl)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        platform === pl
                          ? "bg-primary text-primary-foreground"
                          : "border border-border text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      {PLATFORM_LABEL[pl]}
                    </button>
                  ))}
                </div>

                <div className="grid gap-3 rounded-xl border border-border bg-surface p-3 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="text-[11px] font-semibold" htmlFor="sp-purpose">
                      Editorial purpose
                    </label>
                    <input
                      id="sp-purpose"
                      value={p.purpose}
                      onChange={(e) => patchPlatform({ purpose: e.target.value })}
                      className="input-base w-full text-[11px]"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="text-[11px] font-semibold" htmlFor="sp-audience">
                      Audience
                    </label>
                    <input
                      id="sp-audience"
                      value={p.audience}
                      onChange={(e) => patchPlatform({ audience: e.target.value })}
                      className="input-base w-full text-[11px]"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="text-[11px] font-semibold" htmlFor="sp-link">
                      Link strategy
                    </label>
                    <input
                      id="sp-link"
                      value={p.linkStrategy}
                      onChange={(e) => patchPlatform({ linkStrategy: e.target.value })}
                      className="input-base w-full text-[11px]"
                    />
                  </div>

                  {LIST_FIELDS.map((f) => (
                    <div key={String(f.key)} className="space-y-1.5">
                      <label className="text-[11px] font-semibold" htmlFor={`sp-${String(f.key)}`}>
                        {f.label}
                      </label>
                      <textarea
                        id={`sp-${String(f.key)}`}
                        rows={5}
                        value={toText(p[f.key] as string[])}
                        onChange={(e) =>
                          patchPlatform({
                            [f.key]: fromText(e.target.value),
                          } as Partial<PlatformStrategy>)
                        }
                        className="input-base w-full text-[11px] leading-relaxed"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!dirty || saveM.isPending}
                  onClick={() => saveM.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                >
                  {saveM.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Save strategy
                </button>
                <button
                  type="button"
                  disabled={resetM.isPending}
                  onClick={() => resetM.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-muted disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Restore house defaults
                </button>
                {dirty && <span className="text-[11px] text-amber-600">Unsaved changes</span>}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
