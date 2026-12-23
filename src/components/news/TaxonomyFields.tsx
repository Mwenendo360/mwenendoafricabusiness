// Shared classification controls for every Mwenendo content editor.
//
// Category → Subcategory (stored in news_posts.section) → Section shelf
// (stored in news_posts.subsection) → Sector. Pure constants, no AI credit.

import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { sectionsFor, subsectionsFor } from "@/lib/news-taxonomy";
import { SECTORS } from "@/lib/news-sectors";
import { missingTaxonomyFields, TAXONOMY_FIELD_LABEL } from "@/lib/newsroom/taxonomy-gate";

const NONE = "__none__";

export type TaxonomyValue = {
  category: string;
  section: string;
  subsection: string;
  sector: string;
};

export function TaxonomyFields({
  value,
  onChange,
}: {
  value: TaxonomyValue;
  onChange: (next: TaxonomyValue) => void;
}) {
  const sections = sectionsFor(value.category);
  const shelves = subsectionsFor(value.category, value.section || null);
  const missing = missingTaxonomyFields({
    category: value.category,
    section: value.section || null,
    subsection: value.subsection || null,
    sectors: value.sector ? [value.sector] : [],
  });

  return (
    <div className="space-y-2 md:col-span-2">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Subcategory</Label>
          <Select
            value={value.section || NONE}
            onValueChange={(v) =>
              onChange({ ...value, section: v === NONE ? "" : v, subsection: "" })
            }
            disabled={sections.length === 0}
          >
            <SelectTrigger>
              <SelectValue placeholder="Choose a subcategory" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Not set</SelectItem>
              {sections.map((s) => (
                <SelectItem key={s.slug} value={s.slug}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Section</Label>
          <Select
            value={value.subsection || NONE}
            onValueChange={(v) => onChange({ ...value, subsection: v === NONE ? "" : v })}
            disabled={shelves.length === 0}
          >
            <SelectTrigger>
              <SelectValue placeholder="Choose a section" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Not set</SelectItem>
              {shelves.map((s) => (
                <SelectItem key={s.slug} value={s.slug}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Sector</Label>
          <Select
            value={value.sector || NONE}
            onValueChange={(v) => onChange({ ...value, sector: v === NONE ? "" : v })}
          >
            <SelectTrigger>
              <SelectValue placeholder="Choose a sector" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Not set</SelectItem>
              {SECTORS.map((s) => (
                <SelectItem key={s.slug} value={s.slug}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {missing.length
          ? `Still to fill in before publishing: ${missing.map((f) => TAXONOMY_FIELD_LABEL[f]).join(", ")}. Leave a field unset and Mwenendo files it from the copy.`
          : "Classification complete."}
      </p>
    </div>
  );
}
