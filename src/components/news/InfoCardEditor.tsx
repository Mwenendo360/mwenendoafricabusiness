// Mwenendo — Questions / Info card editor.
//
// The card that sits under the featured image on the article page. Every
// entry here is typed by an editor: add, edit, reorder, delete. No AI, no
// credits, no network.

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { SO_WHAT_FIELDS, type SoWhatDimension } from "@/lib/news-franchises";

export type InfoCardItem = {
  dimension: SoWhatDimension;
  question: string;
  answer: string;
};

const MAX_ITEMS = 6;

export function InfoCardEditor({
  items,
  onChange,
}: {
  items: InfoCardItem[];
  onChange: (next: InfoCardItem[]) => void;
}) {
  const set = (index: number, patch: Partial<InfoCardItem>) =>
    onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    const [row] = next.splice(index, 1);
    next.splice(target, 0, row);
    onChange(next);
  };

  const add = () => {
    if (items.length >= MAX_ITEMS) return;
    const used = new Set(items.map((i) => i.dimension));
    const free = SO_WHAT_FIELDS.find((f) => !used.has(f.key)) ?? SO_WHAT_FIELDS[0];
    onChange([...items, { dimension: free.key, question: "", answer: "" }]);
  };

  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Label className="text-sm font-semibold">Questions / Info card</Label>
          <p className="mt-1 text-xs text-muted-foreground">
            Shown under the featured image. Write the question a reader would ask and answer it in
            one or two sentences. Leave it empty to hide the card.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={add}
          disabled={items.length >= MAX_ITEMS}
        >
          <Plus className="mr-1.5 h-4 w-4" /> Add entry
        </Button>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No entries yet.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item, index) => (
            <li key={index} className="space-y-2 rounded-md border border-border/70 bg-card p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <Select
                  value={item.dimension}
                  onValueChange={(v) => set(index, { dimension: v as SoWhatDimension })}
                >
                  <SelectTrigger className="h-8 w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SO_WHAT_FIELDS.map((f) => (
                      <SelectItem key={f.key} value={f.key}>
                        {f.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="ml-auto flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => move(index, -1)}
                    disabled={index === 0}
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => move(index, 1)}
                    disabled={index === items.length - 1}
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-[#C8102E]"
                    onClick={() => onChange(items.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <Input
                value={item.question}
                onChange={(e) => set(index, { question: e.target.value })}
                maxLength={160}
                placeholder={
                  SO_WHAT_FIELDS.find((f) => f.key === item.dimension)?.hint ?? "The question"
                }
              />
              <Textarea
                value={item.answer}
                onChange={(e) => set(index, { answer: e.target.value })}
                rows={2}
                maxLength={600}
                placeholder="The answer, in plain language."
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
