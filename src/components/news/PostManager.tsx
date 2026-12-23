import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Loader2,
  Save,
  Wand2,
  Send,
  EyeOff,
  ExternalLink,
  Trash2,
  Copy,
  FileText,
  Pencil,
  ImagePlus,
} from "lucide-react";
import { PRIMARY_CATEGORIES } from "@/lib/news-categories";
import { InsertImageDialog } from "@/components/media/InsertImageDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { NewsMarkdown } from "@/components/news/NewsMarkdown";
import { ArticleImageGenerator } from "@/components/news/ArticleImageGenerator";
import { TaxonomyFields, type TaxonomyValue } from "@/components/news/TaxonomyFields";
import {
  listMyPosts,
  createPost,
  updatePost,
  deletePost,
  setPostStatus,
  formatPostBody,
  type NewsPostRow,
} from "@/lib/news-posts.functions";

type Draft = {
  id: string | null;
  title: string;
  excerpt: string;
  body: string;
  cover_image_url: string;
  category: string;
  section: string;
  subsection: string;
  sector: string;
  tags: string; // comma-separated in the form
  author_name: string;
};

const CATS = [...PRIMARY_CATEGORIES.map((c) => c.slug), "general"];

function emptyDraft(): Draft {
  return {
    id: null,
    title: "",
    excerpt: "",
    body: "",
    cover_image_url: "",
    category: "general",
    section: "",
    subsection: "",
    sector: "",
    tags: "",
    author_name: "",
  };
}

function rowToDraft(p: NewsPostRow): Draft {
  return {
    id: p.id,
    title: p.title,
    excerpt: p.excerpt ?? "",
    body: p.body ?? "",
    cover_image_url: p.cover_image_url ?? "",
    category: p.category,
    section: p.section ?? "",
    subsection: p.subsection ?? "",
    sector: (p.sectors ?? [])[0] ?? "",
    tags: (p.tags ?? []).join(", "),
    author_name: p.author_name ?? "",
  };
}

export interface PostManagerProps {
  /** Article seed coming from the AI writer (optional). */
  seed?: { headline: string; lead: string; body: string } | null;
}

export function PostManager({ seed }: PostManagerProps) {
  const qc = useQueryClient();
  const list = useServerFn(listMyPosts);
  const create = useServerFn(createPost);
  const update = useServerFn(updatePost);
  const remove = useServerFn(deletePost);
  const status = useServerFn(setPostStatus);
  const format = useServerFn(formatPostBody);

  const myPostsQ = useQuery({ queryKey: ["my-news-posts"], queryFn: () => list() });

  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [showPreview, setShowPreview] = useState(false);
  const [seededKey, setSeededKey] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  const insertIntoBody = (text: string) => {
    const el = bodyRef.current;
    if (!el) {
      setDraft((d) => ({ ...d, body: (d.body ? d.body + "\n\n" : "") + text }));
      return;
    }
    const start = el.selectionStart ?? draft.body.length;
    const end = el.selectionEnd ?? draft.body.length;
    const next = draft.body.slice(0, start) + text + draft.body.slice(end);
    setDraft((d) => ({ ...d, body: next }));
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + text.length;
      el.setSelectionRange(pos, pos);
    });
  };

  // When a new AI article arrives, prefill an unsaved draft (only once per seed).
  useEffect(() => {
    if (!seed) return;
    const key = `${seed.headline}|${seed.body.length}`;
    if (seededKey === key) return;
    setSeededKey(key);
    setDraft((prev) => ({
      ...prev,
      id: null,
      title: prev.id ? prev.title : seed.headline,
      excerpt: prev.id ? prev.excerpt : seed.lead,
      body: prev.id ? prev.body : seed.body,
    }));
  }, [seed, seededKey]);

  // Every surface reads the same article, so a save here refreshes the live
  // feed, the article page and the newsroom lists as well as this editor.
  const refresh = () => {
    for (const key of [
      ["my-news-posts"],
      ["news-published"],
      ["blog-feed"],
      ["news-post"],
      ["blog-post"],
      ["newsroom-posts"],
    ]) {
      qc.invalidateQueries({ queryKey: key });
    }
  };

  const payload = useMemo(
    () => ({
      title: draft.title.trim(),
      excerpt: draft.excerpt.trim() || null,
      body: draft.body,
      cover_image_url: draft.cover_image_url.trim() || null,
      category: draft.category,
      tags: draft.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 15),
      author_name: draft.author_name.trim() || null,
    }),
    [draft],
  );

  const taxonomyPatch = useMemo(
    () => ({
      section: draft.section || null,
      subsection: draft.subsection || null,
      sectors: draft.sector ? [draft.sector] : [],
    }),
    [draft.section, draft.subsection, draft.sector],
  );

  const canSave = payload.title.length >= 2 && payload.body.length > 0;

  const saveMut = useMutation({
    mutationFn: async () => {
      if (draft.id) return update({ data: { id: draft.id, ...payload, ...taxonomyPatch } });
      return create({ data: payload });
    },
    onSuccess: (res) => {
      setDraft(rowToDraft(res.post));
      toast.success(draft.id ? "Draft updated" : "Saved as draft");
      refresh();
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Couldn't save"),
  });

  const formatMut = useMutation({
    mutationFn: () => format({ data: { title: payload.title || "Untitled", body: payload.body } }),
    onSuccess: (res) => {
      setDraft((d) => ({ ...d, body: res.body, excerpt: d.excerpt || res.excerpt }));
      toast.success("Body re-formatted");
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Couldn't format"),
  });

  const publishMut = useMutation({
    mutationFn: async (next: "draft" | "published") => {
      // Save current edits first so the published version is up-to-date.
      let id = draft.id;
      if (!id) {
        const res = await create({ data: payload });
        id = res.post.id;
        setDraft(rowToDraft(res.post));
        await update({ data: { id, ...payload, ...taxonomyPatch } });
      } else {
        await update({ data: { id, ...payload, ...taxonomyPatch } });
      }
      return status({ data: { id, status: next } });
    },
    onSuccess: (res, next) => {
      setDraft(rowToDraft(res.post));
      toast.success(next === "published" ? "Published — live on /news" : "Moved back to draft");
      refresh();
      qc.invalidateQueries({ queryKey: ["news-published"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Couldn't update status"),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => remove({ data: { id } }),
    onSuccess: () => {
      toast.success("Post deleted");
      setDraft(emptyDraft());
      refresh();
      qc.invalidateQueries({ queryKey: ["news-published"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Couldn't delete"),
  });

  const startEdit = (p: NewsPostRow) => {
    setDraft(rowToDraft(p));
    setShowPreview(false);
    if (typeof window !== "undefined")
      window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
  };

  const startNew = () => {
    setDraft(emptyDraft());
    setSeededKey(null);
  };

  const posts = (myPostsQ.data?.posts ?? []) as NewsPostRow[];
  const isPublished = posts.find((p) => p.id === draft.id)?.status === "published";

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-4">
            <div className="rounded-lg bg-primary/10 p-3 text-primary">
              <FileText className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <CardTitle className="text-2xl">Posts</CardTitle>
              <p className="text-muted-foreground">
                Save drafts, edit, format, and publish to the public{" "}
                <Link to="/news" className="text-primary underline">
                  News page
                </Link>
                .
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={startNew}>
            New draft
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {/* My posts list */}
        <section className="space-y-2">
          <Label className="text-xs uppercase tracking-wider text-muted-foreground">
            Your posts
          </Label>
          {myPostsQ.isLoading ? (
            <div className="flex h-12 items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : posts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No posts yet. Generate an article above, then save it as a draft.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {posts.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 p-3">
                  <button onClick={() => startEdit(p)} className="min-w-0 flex-1 text-left">
                    <p className="truncate text-sm font-medium">{p.title || "Untitled"}</p>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                      <Badge
                        variant={p.status === "published" ? "default" : "secondary"}
                        className="text-[10px]"
                      >
                        {p.status}
                      </Badge>
                      <span>{p.category}</span>
                      <span>· {new Date(p.updated_at).toLocaleDateString()}</span>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {p.status === "published" && (
                      <Button asChild size="sm" variant="ghost">
                        <Link to="/news/$slug" params={{ slug: p.slug }}>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => startEdit(p)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={() => {
                        if (confirm(`Delete "${p.title}"?`)) deleteMut.mutate(p.id);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Editor */}
        <section className="space-y-4 rounded-xl border border-border p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">
                {draft.id ? "Editing" : "New draft"}
                {draft.id && (
                  <Badge
                    variant={isPublished ? "default" : "secondary"}
                    className="ml-2 text-[10px]"
                  >
                    {isPublished ? "published" : "draft"}
                  </Badge>
                )}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setShowPreview((v) => !v)}>
                {showPreview ? "Hide preview" : "Preview"}
              </Button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="np-title">Title</Label>
              <Input
                id="np-title"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder="A clear, factual headline"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Category</Label>
              <Select
                value={draft.category}
                onValueChange={(v) =>
                  setDraft({ ...draft, category: v, section: "", subsection: "" })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATS.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="np-author">Author (optional)</Label>
              <Input
                id="np-author"
                value={draft.author_name}
                onChange={(e) => setDraft({ ...draft, author_name: e.target.value })}
                placeholder="Your byline"
              />
            </div>
            <TaxonomyFields
              value={{
                category: draft.category,
                section: draft.section,
                subsection: draft.subsection,
                sector: draft.sector,
              }}
              onChange={(t: TaxonomyValue) =>
                setDraft((d) => ({
                  ...d,
                  section: t.section,
                  subsection: t.subsection,
                  sector: t.sector,
                }))
              }
            />
            <div className="space-y-1.5 md:col-span-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="np-cover">
                  {draft.cover_image_url
                    ? "Featured image (set)"
                    : "Featured image URL (required to publish)"}
                </Label>
                <InsertImageDialog
                  onInsert={({ url }) => setDraft((d) => ({ ...d, cover_image_url: url }))}
                  trigger={
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs hover:bg-surface"
                    >
                      <ImagePlus className="h-3.5 w-3.5" /> Pick / upload
                    </button>
                  }
                />
              </div>
              <Input
                id="np-cover"
                value={draft.cover_image_url}
                onChange={(e) => setDraft({ ...draft, cover_image_url: e.target.value })}
                placeholder="https://…"
              />
              {draft.cover_image_url && (
                <img
                  src={draft.cover_image_url}
                  alt="Cover preview"
                  className="mt-1 max-h-40 rounded-md border border-border object-cover"
                />
              )}
              {draft.id ? (
                <ArticleImageGenerator
                  postId={draft.id}
                  headline={draft.title}
                  currentImageUrl={draft.cover_image_url || null}
                  onApplied={(url) => setDraft((d) => ({ ...d, cover_image_url: url }))}
                />
              ) : (
                <p className="text-xs text-muted-foreground">
                  Save the article first to generate an AI featured image. Every published Mwenendo
                  article requires an image.
                </p>
              )}
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="np-tags">Tags (comma-separated)</Label>
              <Input
                id="np-tags"
                value={draft.tags}
                onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
                placeholder="e.g. elections, kenya"
              />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="np-excerpt">Excerpt</Label>
              <Textarea
                id="np-excerpt"
                rows={2}
                value={draft.excerpt}
                onChange={(e) => setDraft({ ...draft, excerpt: e.target.value })}
                placeholder="One sentence summary shown on the News index."
              />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="np-body">Body (Markdown)</Label>
                <InsertImageDialog
                  onInsert={({ url, alt }) =>
                    insertIntoBody(`\n\n![${alt || "image"}](${url})\n\n`)
                  }
                  trigger={
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs hover:bg-surface"
                    >
                      <ImagePlus className="h-3.5 w-3.5" /> Insert image
                    </button>
                  }
                />
              </div>
              <Textarea
                id="np-body"
                ref={bodyRef}
                rows={14}
                value={draft.body}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                placeholder="Write your story in Markdown. Use ## for subheads."
                className="font-mono text-sm"
              />
            </div>
          </div>

          {showPreview && (
            <div className="rounded-xl border border-dashed border-border bg-muted/30 p-5">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Preview
              </p>
              <h2 className="text-2xl font-bold">{draft.title || "Untitled"}</h2>
              {draft.excerpt && <p className="mt-2 text-muted-foreground">{draft.excerpt}</p>}
              <div className="mt-4">
                <NewsMarkdown>{draft.body || "_Nothing to preview yet._"}</NewsMarkdown>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => saveMut.mutate()} disabled={!canSave || saveMut.isPending}>
              {saveMut.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              {draft.id ? "Save changes" : "Save as draft"}
            </Button>
            <Button
              variant="secondary"
              onClick={() => formatMut.mutate()}
              disabled={!canSave || formatMut.isPending}
            >
              {formatMut.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Wand2 className="mr-2 h-4 w-4" />
              )}
              Format with AI
            </Button>
            {!isPublished ? (
              <Button
                onClick={() => publishMut.mutate("published")}
                disabled={!canSave || publishMut.isPending}
              >
                {publishMut.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                Publish
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => publishMut.mutate("draft")}
                disabled={publishMut.isPending}
              >
                {publishMut.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <EyeOff className="mr-2 h-4 w-4" />
                )}
                Unpublish
              </Button>
            )}

            {draft.id && isPublished && (
              <PublishedLinkRow slug={posts.find((p) => p.id === draft.id)?.slug ?? ""} />
            )}
          </div>
        </section>
      </CardContent>
    </Card>
  );
}

function PublishedLinkRow({ slug }: { slug: string }) {
  if (!slug) return null;
  const url = typeof window !== "undefined" ? `${window.location.origin}/${slug}` : `/news/${slug}`;
  return (
    <div className="ml-auto flex items-center gap-2">
      <code className="max-w-[220px] truncate rounded bg-muted px-2 py-1 text-xs">{url}</code>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          navigator.clipboard.writeText(url).then(
            () => toast.success("Link copied"),
            () => toast.error("Copy failed"),
          );
        }}
      >
        <Copy className="h-3.5 w-3.5" />
      </Button>
      <Button asChild variant="outline" size="sm">
        <Link to="/news/$slug" params={{ slug }}>
          <ExternalLink className="mr-1 h-3.5 w-3.5" /> View
        </Link>
      </Button>
    </div>
  );
}
