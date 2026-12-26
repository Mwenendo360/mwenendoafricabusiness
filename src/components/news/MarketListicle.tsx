// The listicle article of an animated chart: drafted from the chart's own figures, checked and
// edited by an editor, then saved as a draft story or published. AI polish is requested separately, and the
// article goes live only when the editor presses Publish article.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ExternalLink, Loader2, RotateCcw, Save, Send, Sparkles, Undo2 } from "lucide-react";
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
import { NEWS_CATEGORIES } from "@/lib/news-categories";
import { setPostStatus } from "@/lib/news-posts.functions";
import {
  linkMarketListicle,
  openMarketListicle,
  saveMarketListicle,
  rewriteMarketListicle,
} from "@/lib/newsroom/market-race.functions";
import { draftMarketListicle } from "@/lib/newsroom/market-listicle";
import { LISTICLE_PILLARS, type ChartArticle } from "@/lib/newsroom/market-listicle-input";
import type { MarketProject } from "@/lib/newsroom/market-social";
import { checkStructure } from "@/lib/newsroom/structure-guard";
import { reviewEditorialStandards } from "@/lib/newsroom/editorial-standards";
import { wordCount } from "@/lib/newsroom/key-highlights";

type Pillar = (typeof LISTICLE_PILLARS)[number];
const pillarLabel = (slug: string) => NEWS_CATEGORIES.find((c) => c.slug === slug)?.label ?? slug;
const isPillar = (v: string): v is Pillar => (LISTICLE_PILLARS as readonly string[]).includes(v);
export const listicleAddress = (slug: string) => `https://mwenendoafrica.business/${slug}`;

function ListicleEditor({
  chartId,
  project,
  article,
  onDone,
}: {
  chartId: string;
  project: MarketProject;
  article: ChartArticle | null;
  onDone: () => void;
}) {
  const drafted = useMemo(() => draftMarketListicle(project), [project]);
  const [title, setTitle] = useState(article?.title ?? drafted.title);
  const [excerpt, setExcerpt] = useState(article?.excerpt ?? drafted.excerpt);
  const [body, setBody] = useState(article?.body ?? drafted.body);
  const [category, setCategory] = useState<Pillar>(
    article && isPillar(article.category)
      ? article.category
      : isPillar(drafted.category)
        ? drafted.category
        : "african-economy",
  );
  const [busy, setBusy] = useState<null | "save" | "publish" | "rewrite">(null);
  const [beforeRewrite, setBeforeRewrite] = useState<string | null>(null);
  const [error, setError] = useState("");
  const saveFn = useServerFn(saveMarketListicle);
  const statusFn = useServerFn(setPostStatus);
  const linkFn = useServerFn(linkMarketListicle);
  const rewriteFn = useServerFn(rewriteMarketListicle);
  const rewrite = async () => {
    if (
      !window.confirm(
        "Rewrite the article from the chart's verified figures using AI credits? This replaces your article edits for review; you can undo it. Nothing will be saved or published.",
      )
    )
      return;
    setBusy("rewrite");
    setError("");
    try {
      const result = await rewriteFn({ data: { id: chartId } });
      setBeforeRewrite(body);
      setBody(result.body);
      toast.success(
        "AI wording ready for review. Chart figures preserved; nothing saved or published.",
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "The AI rewrite could not be completed. Your draft is unchanged.",
      );
    } finally {
      setBusy(null);
    }
  };

  // The same checks the publishing gate runs, shown before the editor presses the button.
  const problems = useMemo(() => {
    const standards = reviewEditorialStandards({
      title,
      excerpt,
      body,
      imageUrl: "set",
      contentType: "listicle",
      category,
    });
    return [
      ...checkStructure({ excerpt, body }).blocking,
      ...standards.checks
        .filter((c) => !c.ok && c.level === "blocking" && c.id !== "taxonomy" && c.id !== "image")
        .map((c) => c.detail),
    ];
  }, [title, excerpt, body, category]);
  const restore = () => {
    setTitle(drafted.title);
    setExcerpt(drafted.excerpt);
    setBody(drafted.body);
    setError("");
  };
  const save = async (publish: boolean) => {
    if (
      !window.confirm(
        publish
          ? "Publish this listicle on the live site now? If it needs a picture, the usual article picture workflow runs and may use AI credits."
          : "Save this listicle as a draft? If it needs a picture, the usual article picture workflow runs and may use AI credits.",
      )
    )
      return;
    setBusy(publish ? "publish" : "save");
    setError("");
    try {
      const saved = await saveFn({ data: { chart_id: chartId, title, excerpt, body, category } });
      if (!publish) {
        toast.success("Listicle saved as a draft story.");
        onDone();
        return;
      }
      const result = await statusFn({ data: { id: saved.id, status: "published", manual: true } });
      if ((result.post as { status?: string }).status !== "published") {
        toast.warning("The listicle was saved, and is held for approval before it goes live.");
        onDone();
        return;
      }
      const linked = await linkFn({ data: { id: chartId } });
      toast.success(
        linked.relinked
          ? "Listicle published. The chart's waiting posts now link to it."
          : "Listicle published. The chart's next posts will link to it.",
      );
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The listicle could not be saved.");
    } finally {
      setBusy(null);
    }
  };
  const hooks = excerpt
    .split(/\n+/)
    .map((h) => h.trim())
    .filter(Boolean);

  return (
    <div className="space-y-4">
      {drafted.issues.length > 0 && (
        <ul className="space-y-1 rounded-md border border-border bg-muted/40 p-3 text-xs text-foreground">
          {drafted.issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="listicle-title">Headline</Label>
          <Input
            id="listicle-title"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Pillar</Label>
          <Select
            value={category}
            onValueChange={(v) => {
              if (isPillar(v)) setCategory(v);
            }}
          >
            <SelectTrigger aria-label="Pillar">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LISTICLE_PILLARS.map((p) => (
                <SelectItem key={p} value={p}>
                  {pillarLabel(p)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="listicle-hooks">Key Highlights</Label>
        <Textarea
          id="listicle-hooks"
          rows={4}
          value={excerpt}
          onChange={(e) => setExcerpt(e.target.value)}
        />
        <p className="text-[11px] text-muted-foreground">
          Up to three hooks, one per line, 12 to 18 words each. Now:{" "}
          {hooks.length ? hooks.map((h) => wordCount(h)).join(", ") : "none"} words.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="listicle-body">Article</Label>
        <Textarea
          id="listicle-body"
          rows={18}
          disabled={busy === "rewrite"}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className="font-mono text-xs leading-relaxed"
        />
        <p className="text-[11px] text-muted-foreground">{wordCount(body)} words.</p>
      </div>
      {problems.length > 0 && (
        <div
          role="status"
          className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs"
        >
          <p className="mb-1 font-semibold text-destructive">Fix before publishing</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={busy !== null} onClick={() => void rewrite()}>
          {busy === "rewrite" ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="mr-2 h-4 w-4" />
          )}{" "}
          {busy === "rewrite" ? "Rewriting article" : "AI rewrite"}
        </Button>
        {beforeRewrite !== null && (
          <Button
            variant="ghost"
            disabled={busy !== null}
            onClick={() => {
              setBody(beforeRewrite);
              setBeforeRewrite(null);
              setError("");
            }}
          >
            <Undo2 className="mr-2 h-4 w-4" /> Undo AI rewrite
          </Button>
        )}
        <Button variant="outline" disabled={busy !== null} onClick={() => void save(false)}>
          {busy === "save" ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Save className="mr-2 h-4 w-4" />
          )}{" "}
          Save as draft
        </Button>
        <Button disabled={busy !== null || problems.length > 0} onClick={() => void save(true)}>
          {busy === "publish" ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Send className="mr-2 h-4 w-4" />
          )}{" "}
          Publish article
        </Button>
        <Button variant="ghost" disabled={busy !== null} onClick={restore}>
          <RotateCcw className="mr-2 h-4 w-4" /> Start again from the figures
        </Button>
      </div>
    </div>
  );
}

/** Opens a chart's listicle: a fresh draft, the saved draft, or the live article's address. */
export function MarketListicle({ chartId, onDone }: { chartId: string; onDone: () => void }) {
  const open = useServerFn(openMarketListicle);
  const query = useQuery({
    queryKey: ["market-listicle", chartId],
    queryFn: () => open({ data: { id: chartId } }),
    staleTime: 0,
    gcTime: 0,
  });
  if (query.isError)
    return (
      <p role="alert" className="py-8 text-center text-sm text-destructive">
        {query.error instanceof Error ? query.error.message : "The listicle could not be opened."}
      </p>
    );
  if (!query.data)
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        Writing the listicle from the chart's figures
      </p>
    );
  const { article, project } = query.data;
  if (article?.live)
    return (
      <div className="space-y-2 py-4 text-sm">
        <p className="font-semibold">{article.title}</p>
        <p className="text-muted-foreground">
          This listicle is live. The chart's posts link to it; correct the article itself in the
          article editor.
        </p>
        <a
          href={listicleAddress(article.slug)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 font-medium text-brand underline"
        >
          <ExternalLink className="h-3.5 w-3.5" /> Open the article
        </a>
      </div>
    );
  return <ListicleEditor chartId={chartId} project={project} article={article} onDone={onDone} />;
}
