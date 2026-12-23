import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Lock, RefreshCw, Unlock } from "lucide-react";
import { NEWS_CATEGORIES, normalizeCategory } from "@/lib/news-categories";
import {
  GEO_LABEL,
  GEO_SCOPES,
  sectionsFor,
  subsectionsFor,
  taxonomyPath,
} from "@/lib/news-taxonomy";
import { SECTORS } from "@/lib/news-sectors";
import { missingTaxonomyFields, taxonomyBlockMessage } from "@/lib/newsroom/taxonomy-gate";
import { PLACES } from "@/lib/news-geography";
import { reclassifyArticle, setArticleFiling } from "@/lib/newsroom/classify.functions";

export type FilingPost = {
  id: string;
  category?: string | null;
  extra_categories?: string[] | null;
  section?: string | null;
  subsection?: string | null;
  geo_scope?: string | null;
  classification_confidence?: number | null;
  classification_needs_review?: boolean | null;
  classification_locked?: boolean | null;
  classification_meta?: Record<string, unknown> | null;
  sectors?: string[] | null;
  geographies?: string[] | null;
};

/**
 * Editorial control over where a story sits. Manual choices here always beat
 * the automatic filing and can be locked so nothing moves the story again.
 */
export function FilingPanel({ post }: { post: FilingPost }) {
  const [category, setCategory] = useState(normalizeCategory(post.category, "general"));
  const [section, setSection] = useState(
    post.section ?? sectionsFor(normalizeCategory(post.category, "general"))[0]!.slug,
  );
  const [subsection, setSubsection] = useState<string>(post.subsection ?? "");
  const [secondary, setSecondary] = useState<string[]>((post.extra_categories ?? []).slice(0, 2));
  const [geo, setGeo] = useState<string>(post.geo_scope ?? "kenya");
  const [sectors, setSectors] = useState<string[]>((post.sectors ?? []).slice(0, 3));
  const [places, setPlaces] = useState<string[]>((post.geographies ?? []).slice(0, 4));
  const [locked, setLocked] = useState(!!post.classification_locked);

  const saveFn = useServerFn(setArticleFiling);
  const refileFn = useServerFn(reclassifyArticle);

  const sections = useMemo(() => sectionsFor(category), [category]);
  const subs = useMemo(() => subsectionsFor(category, section), [category, section]);
  // Classification is mandatory before publication: show exactly what is missing.
  const missingFiling = useMemo(
    () => missingTaxonomyFields({ category, section, subsection: subsection || null, sectors }),
    [category, section, subsection, sectors],
  );
  const confidence = Number(post.classification_confidence ?? 0);
  const rationale = String((post.classification_meta as any)?.rationale ?? "");

  const save = useMutation({
    mutationFn: () =>
      saveFn({
        data: {
          id: post.id,
          category,
          secondary,
          section,
          subsection: subsection || null,
          geo: geo as (typeof GEO_SCOPES)[number],
          sectors,
          places,
          locked,
        },
      }),
    onSuccess: () => toast.success("Filing saved"),
    onError: (e: any) => toast.error(e?.message ?? "Could not save the filing"),
  });

  const refile = useMutation({
    mutationFn: () => refileFn({ data: { id: post.id, force: true } }),
    onSuccess: (r: any) => {
      if (r?.ok === false) return toast.error(r.reason);
      const f = r.filing;
      setCategory(f.primary);
      setSection(f.section);
      setSubsection(f.subsection ?? "");
      setSecondary(f.secondary ?? []);
      setGeo(f.geo);
      setSectors(f.sectors ?? []);
      setPlaces(f.places ?? []);
      toast.success(`Refiled at ${f.confidence}% confidence`);
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not refile"),
  });

  const changeCategory = (slug: string) => {
    const next = normalizeCategory(slug, "general");
    setCategory(next);
    setSection(sectionsFor(next)[0]!.slug);
    setSubsection("");
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider">Filing</h4>
        <span className="text-[11px] text-muted-foreground">
          {taxonomyPath(category, section, subsection || null).join(" › ")}
        </span>
        <span
          className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            confidence >= 90
              ? "bg-primary/10 text-primary"
              : confidence >= 75
                ? "bg-muted text-foreground"
                : "bg-destructive/10 text-destructive"
          }`}
        >
          {confidence}% confidence{post.classification_needs_review ? " · review" : ""}
        </span>
      </div>

      {rationale ? (
        <p className="text-[11px] leading-snug text-muted-foreground">{rationale}</p>
      ) : null}

      {missingFiling.length ? (
        <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-[11px] leading-snug text-destructive">
          {taxonomyBlockMessage(missingFiling)}
        </p>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-3">
        <label className="block space-y-1 text-xs">
          <span>Primary category</span>
          <select
            value={category}
            onChange={(e) => changeCategory(e.target.value)}
            className="w-full rounded-md border border-border bg-background px-2 py-1.5"
          >
            {NEWS_CATEGORIES.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-xs">
          <span>Section</span>
          <select
            value={section}
            onChange={(e) => {
              setSection(e.target.value);
              setSubsection("");
            }}
            className="w-full rounded-md border border-border bg-background px-2 py-1.5"
          >
            {sections.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-xs">
          <span>Subsection</span>
          <select
            value={subsection}
            onChange={(e) => setSubsection(e.target.value)}
            className="w-full rounded-md border border-border bg-background px-2 py-1.5"
          >
            <option value="">None</option>
            {subs.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block space-y-1 text-xs">
          <span>Geographic focus</span>
          <select
            value={geo}
            onChange={(e) => setGeo(e.target.value)}
            className="w-full rounded-md border border-border bg-background px-2 py-1.5"
          >
            {GEO_SCOPES.map((g) => (
              <option key={g} value={g}>
                {GEO_LABEL[g]}
              </option>
            ))}
          </select>
        </label>
        <div className="space-y-1 text-xs">
          <span>Also relevant to (max 2)</span>
          <div className="flex flex-wrap gap-1">
            {NEWS_CATEGORIES.filter((c) => c.slug !== category && c.slug !== "general").map((c) => {
              const on = secondary.includes(c.slug);
              return (
                <button
                  key={c.slug}
                  type="button"
                  onClick={() =>
                    setSecondary((prev) =>
                      on
                        ? prev.filter((s) => s !== c.slug)
                        : prev.length >= 2
                          ? prev
                          : [...prev, c.slug],
                    )
                  }
                  className={`rounded-full border px-2 py-0.5 text-[11px] ${on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1 text-xs">
          <span>Sector (max 3)</span>
          <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
            {SECTORS.map((s) => {
              const on = sectors.includes(s.slug);
              return (
                <button
                  key={s.slug}
                  type="button"
                  onClick={() =>
                    setSectors((prev) =>
                      on
                        ? prev.filter((x) => x !== s.slug)
                        : prev.length >= 3
                          ? prev
                          : [...prev, s.slug],
                    )
                  }
                  className={`rounded-full border px-2 py-0.5 text-[11px] ${on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="space-y-1 text-xs">
          <span>Geography (max 4)</span>
          <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
            {PLACES.map((p) => {
              const on = places.includes(p.slug);
              return (
                <button
                  key={p.slug}
                  type="button"
                  onClick={() =>
                    setPlaces((prev) =>
                      on
                        ? prev.filter((x) => x !== p.slug)
                        : prev.length >= 4
                          ? prev
                          : [...prev, p.slug],
                    )
                  }
                  className={`rounded-full border px-2 py-0.5 text-[11px] ${on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setLocked((v) => !v)}
          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px]"
        >
          {locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
          {locked ? "Locked to this filing" : "Unlocked"}
        </button>
        <button
          type="button"
          onClick={() => refile.mutate()}
          disabled={refile.isPending}
          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px]"
        >
          <RefreshCw className={`h-3 w-3 ${refile.isPending ? "animate-spin" : ""}`} /> Refile
          automatically
        </button>
        <button
          type="button"
          onClick={() => save.mutate()}
          disabled={save.isPending}
          className="ml-auto rounded-md bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground"
        >
          {save.isPending ? "Saving…" : "Save filing"}
        </button>
      </div>
    </div>
  );
}
