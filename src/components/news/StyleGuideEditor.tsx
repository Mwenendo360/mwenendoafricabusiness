import { useMemo, useRef, useState } from "react";
import { BookOpen, Check, Eye, ListTree, Loader2, PencilLine, Save } from "lucide-react";

type Section = { title: string; level: number; index: number };

/**
 * Mwenendo house style guide editor.
 * Keeps the guide as a single markdown string (injected verbatim into every
 * newsroom prompt) but presents it as a document: section navigator,
 * Edit/Preview toggle, live stats and explicit save feedback.
 */
export function StyleGuideEditor({
  initialValue,
  onSave,
}: {
  initialValue: string;
  onSave: (value: string) => void;
}) {
  const [text, setText] = useState(initialValue);
  const [baseline, setBaseline] = useState(initialValue);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [showNav, setShowNav] = useState(true);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const dirty = text !== baseline;

  const sections = useMemo<Section[]>(() => {
    return text.split("\n").reduce<Section[]>((acc, line, i) => {
      const m = /^(#{1,3})\s+(.*)/.exec(line);
      if (m) acc.push({ title: m[2].replace(/[*#]/g, "").trim(), level: m[1].length, index: i });
      return acc;
    }, []);
  }, [text]);

  const stats = useMemo(() => {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    return { words, chars: text.length, sections: sections.length };
  }, [text, sections]);

  const save = (value = text) => {
    if (value === baseline) return;
    setStatus("saving");
    setBaseline(value);
    onSave(value);
    // patchConfig is fire-and-forget; show a settled state so editors get feedback.
    setTimeout(() => setStatus("saved"), 400);
    setTimeout(() => setStatus("idle"), 2500);
  };

  const jumpTo = (lineIndex: number) => {
    const el = areaRef.current;
    if (!el) return;
    if (mode !== "edit") setMode("edit");
    const upto = text.split("\n").slice(0, lineIndex).join("\n");
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(upto.length, upto.length);
      const lineHeight = 17; // approx text-[11px] leading-relaxed
      el.scrollTop = Math.max(0, lineIndex * lineHeight - el.clientHeight / 3);
    });
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-soft">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface/60 px-4 py-2.5">
        <BookOpen className="h-4 w-4 text-primary" />
        <p className="text-sm font-semibold">House style guide</p>
        <span className="text-[11px] text-muted-foreground">
          Injected into every writer, editor and social prompt
        </span>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-[10px] text-muted-foreground sm:inline">
            {stats.sections} sections · {stats.words.toLocaleString()} words
          </span>
          <button
            onClick={() => setShowNav((v) => !v)}
            className={`rounded-lg border px-2 py-1 text-[11px] font-medium ${showNav ? "border-primary/40 bg-primary/10 text-primary" : "border-border bg-card text-muted-foreground hover:bg-accent"}`}
            title="Toggle section navigator"
          >
            <ListTree className="h-3.5 w-3.5" />
          </button>
          <div className="flex overflow-hidden rounded-lg border border-border">
            <button
              onClick={() => setMode("edit")}
              className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium ${mode === "edit" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-accent"}`}
            >
              <PencilLine className="h-3 w-3" /> Edit
            </button>
            <button
              onClick={() => setMode("preview")}
              className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium ${mode === "preview" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-accent"}`}
            >
              <Eye className="h-3 w-3" /> Preview
            </button>
          </div>
          <button
            onClick={() => save()}
            disabled={!dirty || status === "saving"}
            className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground disabled:opacity-40"
          >
            {status === "saving" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : status === "saved" ? (
              <Check className="h-3 w-3" />
            ) : (
              <Save className="h-3 w-3" />
            )}
            {status === "saving"
              ? "Saving…"
              : status === "saved"
                ? "Saved"
                : dirty
                  ? "Save"
                  : "Saved"}
          </button>
        </div>
      </div>

      <div className="flex">
        {/* Section navigator */}
        {showNav && sections.length > 0 && (
          <nav
            className="hidden w-52 shrink-0 overflow-y-auto border-r border-border bg-surface/40 p-2 md:block"
            style={{ maxHeight: 560 }}
          >
            {sections.map((s) => (
              <button
                key={`${s.index}-${s.title}`}
                onClick={() => jumpTo(s.index)}
                className={`block w-full truncate rounded px-2 py-1 text-left text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground ${s.level === 1 ? "font-semibold text-foreground" : s.level === 2 ? "pl-3" : "pl-5"}`}
                title={s.title}
              >
                {s.title}
              </button>
            ))}
          </nav>
        )}

        {/* Editor / Preview */}
        {mode === "edit" ? (
          <textarea
            ref={areaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => save()}
            spellCheck={false}
            className="input-base min-h-[420px] w-full resize-y rounded-none border-0 font-mono text-[11px] leading-relaxed focus:outline-none"
            style={{ maxHeight: 560 }}
          />
        ) : (
          <div className="max-h-[560px] w-full overflow-y-auto p-4">
            <StyleGuidePreview markdown={text} />
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between border-t border-border bg-surface/60 px-4 py-1.5 text-[10px] text-muted-foreground">
        <span>
          {dirty ? "Unsaved changes" : "All changes saved"} · autosaves when you click away
        </span>
        <span>{stats.chars.toLocaleString()} characters</span>
      </div>
    </div>
  );
}

/** Minimal markdown renderer tuned for the style guide (headings, lists, quotes, bold, rules). */
function StyleGuidePreview({ markdown }: { markdown: string }) {
  const blocks = markdown.split("\n");
  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-foreground/90">
      {blocks.map((line, i) => {
        const h = /^(#{1,4})\s+(.*)/.exec(line);
        if (h) {
          const Tag = (["h1", "h2", "h3", "h4"] as const)[h[1].length - 1];
          const cls =
            h[1].length === 1
              ? "mt-4 border-b border-border pb-1 text-lg font-bold"
              : h[1].length === 2
                ? "mt-3 text-base font-bold"
                : "mt-2 text-sm font-semibold";
          return (
            <Tag key={i} className={cls}>
              {inline(line.slice(h[1].length + 1))}
            </Tag>
          );
        }
        if (/^---+$/.test(line.trim())) return <hr key={i} className="my-3 border-border" />;
        if (/^>\s?/.test(line)) {
          return (
            <blockquote
              key={i}
              className="border-l-2 border-primary/50 pl-3 italic text-muted-foreground"
            >
              {inline(line.replace(/^>\s?/, ""))}
            </blockquote>
          );
        }
        const bullet = /^\s*[*-]\s+(.*)/.exec(line);
        if (bullet) {
          return (
            <div key={i} className="flex gap-2 pl-2">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary" />
              <span>{inline(bullet[1])}</span>
            </div>
          );
        }
        const numbered = /^\s*\d+\.\s+(.*)/.exec(line);
        if (numbered) {
          return (
            <div key={i} className="flex gap-2 pl-2">
              <span className="shrink-0 font-semibold text-primary">
                {/^\s*(\d+)\./.exec(line)?.[1]}.
              </span>
              <span>{inline(numbered[1])}</span>
            </div>
          );
        }
        if (!line.trim()) return <div key={i} className="h-1" />;
        return <p key={i}>{inline(line)}</p>;
      })}
    </div>
  );
}

function inline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**")) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith("`") && p.endsWith("`")) {
      return (
        <code key={i} className="rounded bg-surface px-1 font-mono text-[0.85em]">
          {p.slice(1, -1)}
        </code>
      );
    }
    return p;
  });
}
