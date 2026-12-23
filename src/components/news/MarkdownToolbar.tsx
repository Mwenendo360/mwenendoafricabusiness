// Mwenendo — manual formatting toolbar for the article body.
//
// Plain text transforms applied to the body textarea: headings, emphasis,
// lists, quotes, links, tables, undo and redo. Nothing here calls a model, so
// a whole article can be formatted with zero AI credits.

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  Bold,
  Italic,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Quote,
  Link2,
  Table,
  Redo2,
  Undo2,
  Minus,
} from "lucide-react";

type Props = {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string) => void;
  /** Extra buttons (insert image, embeds) rendered after the text tools. */
  children?: React.ReactNode;
};

/** Undo/redo history for the body, independent of the browser's own stack. */
export function useBodyHistory(value: string, onChange: (next: string) => void) {
  const past = useRef<string[]>([]);
  const future = useRef<string[]>([]);
  const last = useRef(value);
  const [, bump] = useState(0);

  useEffect(() => {
    if (value === last.current) return;
    past.current = [...past.current.slice(-49), last.current];
    future.current = [];
    last.current = value;
    bump((n) => n + 1);
  }, [value]);

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (prev === undefined) return;
    future.current.push(last.current);
    last.current = prev;
    onChange(prev);
    bump((n) => n + 1);
  }, [onChange]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (next === undefined) return;
    past.current.push(last.current);
    last.current = next;
    onChange(next);
    bump((n) => n + 1);
  }, [onChange]);

  return { undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}

export function MarkdownToolbar({ textareaRef, value, onChange, children }: Props) {
  const { undo, redo, canUndo, canRedo } = useBodyHistory(value, onChange);

  /** Replace the selection using a transform of the selected text. */
  const apply = (transform: (selected: string) => string, fallbackSelect = "") => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? start;
    const selected = value.slice(start, end) || fallbackSelect;
    const replacement = transform(selected);
    const next = `${value.slice(0, start)}${replacement}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      const pos = start + replacement.length;
      el?.setSelectionRange(pos, pos);
    });
  };

  /** Prefix every selected line, keeping blank-line spacing intact. */
  const applyLines = (prefix: (line: string, index: number) => string) =>
    apply((sel) =>
      (sel || "List item")
        .split("\n")
        .map((line, i) => prefix(line.replace(/^([#>\-*]|\d+\.)\s+/, ""), i))
        .join("\n"),
    );

  const btn = (
    key: string,
    title: string,
    icon: React.ReactNode,
    onClick: () => void,
    disabled = false,
  ) => (
    <Button
      key={key}
      type="button"
      variant="outline"
      size="sm"
      title={title}
      aria-label={title}
      className="h-8 px-2"
      onClick={onClick}
      disabled={disabled}
    >
      {icon}
    </Button>
  );

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-card p-1.5">
      {btn("h2", "Subheading", <Heading2 className="h-4 w-4" />, () =>
        applyLines((l) => `## ${l || "Subheading"}`),
      )}
      {btn("h3", "Smaller subheading", <Heading3 className="h-4 w-4" />, () =>
        applyLines((l) => `### ${l || "Subheading"}`),
      )}
      {btn("b", "Bold", <Bold className="h-4 w-4" />, () =>
        apply((s) => `**${s || "bold text"}**`),
      )}
      {btn("i", "Italic", <Italic className="h-4 w-4" />, () =>
        apply((s) => `*${s || "italic text"}*`),
      )}
      {btn("ul", "Bulleted list", <List className="h-4 w-4" />, () =>
        applyLines((l) => `- ${l || "List item"}`),
      )}
      {btn("ol", "Numbered list", <ListOrdered className="h-4 w-4" />, () =>
        applyLines((l, i) => `${i + 1}. ${l || "List item"}`),
      )}
      {btn("q", "Quote", <Quote className="h-4 w-4" />, () =>
        applyLines((l) => `> ${l || "Quoted line"}`),
      )}
      {btn("hr", "Divider", <Minus className="h-4 w-4" />, () => apply(() => "\n\n---\n\n"))}
      {btn("a", "Link", <Link2 className="h-4 w-4" />, () => {
        const url = window.prompt("Link address (https://…)");
        if (!url) return;
        apply((s) => `[${s || "link text"}](${url.trim()})`);
      })}
      {btn("tbl", "Table", <Table className="h-4 w-4" />, () =>
        apply(() => "\n\n| Item | Figure |\n| --- | --- |\n| Row one | 0 |\n| Row two | 0 |\n\n"),
      )}
      {btn("undo", "Undo", <Undo2 className="h-4 w-4" />, undo, !canUndo)}
      {btn("redo", "Redo", <Redo2 className="h-4 w-4" />, redo, !canRedo)}
      {children}
    </div>
  );
}
