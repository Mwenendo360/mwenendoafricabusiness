import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { FileSearch, PenLine } from "lucide-react";
import { PostEditorForm } from "@/components/news/PostEditorForm";
import { IntakePanel } from "@/components/news/IntakePanel";
import { can, type NewsroomRole } from "@/lib/newsroom/roles";
import type { NewArticleStart } from "@/lib/newsroom/newsroom-search";

type Props = {
  role: NewsroomRole | null;
  /** Which way of starting is open; people who may not use the source tools always write by hand. */
  start: NewArticleStart;
  onStart: (start: NewArticleStart) => void;
  onSaved: (id?: string) => void;
  onCancel: () => void;
};

const WAYS = [
  {
    id: "write",
    label: "Write it yourself",
    blurb: "A blank article: headline, body, picture and filing.",
    icon: PenLine,
  },
  {
    id: "sources",
    label: "Write from sources",
    blurb: "Notes, links, a video or a social post, written up for you.",
    icon: FileSearch,
  },
] as const;

/**
 * The one place a new article starts. Everyone can write by hand; editors and
 * above can also hand over source material to be written up.
 */
export function NewArticleDesk({ role, start, onStart, onSaved, onCancel }: Props) {
  const qc = useQueryClient();
  const sourceTools = can(role, "intelligence");
  const open: NewArticleStart = sourceTools ? start : "write";

  return (
    <>
      {sourceTools && (
        <div
          role="tablist"
          aria-label="Ways to start an article"
          className="mt-5 grid gap-2 sm:grid-cols-2"
        >
          {WAYS.map((w) => (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={open === w.id}
              onClick={() => onStart(w.id)}
              className={`flex items-start gap-3 rounded-xl border p-3 text-left transition ${
                open === w.id
                  ? "border-primary bg-primary/5"
                  : "border-border bg-card hover:border-primary/40"
              }`}
            >
              <w.icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${open === w.id ? "text-primary" : "text-muted-foreground"}`}
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{w.label}</span>
                <span className="block text-xs text-muted-foreground">{w.blurb}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {open === "sources" ? (
        <div className="mt-5 space-y-3">
          <IntakePanel
            onDone={() => {
              void qc.invalidateQueries({ queryKey: ["newsroom-overview"] });
              void qc.invalidateQueries({ queryKey: ["newsroom-board"] });
              void qc.invalidateQueries({ queryKey: ["newsroom-articles"] });
            }}
          />
          <p className="text-xs text-muted-foreground">
            Stories started here appear immediately on the unified board.{" "}
            <Link
              to="/newsroom"
              search={{ section: "Editorial", view: "progress", tab: "board" }}
              className="font-semibold text-primary underline"
            >
              Follow them under In progress
            </Link>{" "}
            and manage live stories under Articles.
          </p>
        </div>
      ) : (
        <PostEditorForm post={null} role={role} onSaved={onSaved} onCancel={onCancel} />
      )}
    </>
  );
}
