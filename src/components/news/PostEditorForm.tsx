import { useMemo, useRef, useState } from "react";
import { CoverImageMeta } from "@/components/news/CoverImageMeta";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CalendarClock,
  Clapperboard,
  ExternalLink,
  Eye,
  Link2,
  Loader2,
  Save,
  Send,
  Undo,
  Wand2,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { ROLE_LABEL, can, type NewsroomRole } from "@/lib/newsroom/roles";
import { toast } from "sonner";
import { createPost, updatePost, setPostStatus } from "@/lib/news-posts.functions";
import { uploadPostPhoto } from "@/lib/news-post-media.functions";
import { linkEarlierCoverage } from "@/lib/newsroom/internal-links.functions";
import { ArticleImageGenerator } from "@/components/news/ArticleImageGenerator";
import { InsertImageDialog } from "@/components/media/InsertImageDialog";
import { SocialEmbedDialog } from "@/components/news/SocialEmbedDialog";
import { VideoScriptDialog } from "@/components/news/VideoScriptDialog";
import { MarkdownToolbar } from "@/components/news/MarkdownToolbar";
import { InfoCardEditor, type InfoCardItem } from "@/components/news/InfoCardEditor";
import { NewsMarkdown } from "@/components/news/NewsMarkdown";
import { repairArticleLinks } from "@/lib/newsroom/format-repair";
import { improveArticleFormat } from "@/lib/format-repair.functions";
import { HeadlineAssistant } from "@/components/news/HeadlineAssistant";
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
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import { reviewEditorialStandards } from "@/lib/newsroom/editorial-standards";
import { checkContentAuthenticity } from "@/lib/newsroom/content-authenticity";
import { assessSourceLinks } from "@/lib/newsroom/attribution";
import { StandardsChecklist } from "@/components/news/StandardsChecklist";
import { scorePublishability } from "@/lib/newsroom/publishability";
import { PublishabilityMeter } from "@/components/news/PublishabilityMeter";

import { TaxonomyFields, type TaxonomyValue } from "@/components/news/TaxonomyFields";
import { parseSoWhatItems } from "@/lib/news-franchises";
import type { Infographic } from "@/lib/newsroom/infographics";
import {
  STORY_SECTIONS,
  EDITORIAL_FORMATS,
  PILLAR_SLUGS,
  sectionFromStored,
  formatFromStored,
  type StorySectionValue,
  type EditorialFormatValue,
} from "@/lib/news-placement";
import { EDITOR_PLACED_TAG, RESERVED_PLACEMENTS } from "@/lib/news-local";

export const CATEGORY_OPTIONS = (() => {
  const seen = new Map<string, string>();
  for (const c of NEWS_CATEGORIES) {
    if ((PILLAR_SLUGS as readonly string[]).includes(c.slug)) seen.set(c.slug, c.label);
  }
  return Array.from(seen, ([value, label]) => ({ value, label }));
})();

export type EditablePost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  body: string;
  cover_image_url: string | null;
  video_url?: string | null;
  tags: string[] | null;
  author_name: string | null;
  category: string | null;
  section?: string | null;
  subsection?: string | null;
  sectors?: string[] | null;
  content_type?: string;
  placements?: string[] | null;
  infographics?: Infographic[] | null;
  status?: string | null;
  published_at?: string | null;
  so_what?: unknown;
};

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  review: "With the editors",
  scheduled: "Scheduled",
  published: "Published",
};

/** Local datetime value for the schedule input, one hour from now. */
function defaultScheduleValue(): string {
  const d = new Date(Date.now() + 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * The Mwenendo Manual Desk.
 *
 * Writes a whole article from a blank page and carries it to publication:
 * headline, In Brief, featured image, questions card, body, classification,
 * draft, preview, schedule, publish. Every one of those steps is plain
 * application logic and costs nothing. The AI buttons are clearly marked
 * extras and are never required.
 */
export function PostEditorForm({
  post,
  role = null,
  onSaved,
  onCancel,
}: {
  post?: EditablePost | null;
  /** The signed-in person's newsroom role; decides which actions the bottom bar offers. */
  role?: NewsroomRole | null;
  onSaved: (id?: string) => void;
  onCancel: () => void;
}) {
  const qc = useQueryClient();
  const createFn = useServerFn(createPost);
  const updateFn = useServerFn(updatePost);
  const statusFn = useServerFn(setPostStatus);
  const improveFn = useServerFn(improveArticleFormat);

  const [postId, setPostId] = useState<string | null>(post?.id ?? null);
  const [slug, setSlug] = useState<string>(post?.slug ?? "");
  const [status, setStatus] = useState<string>(post?.status ?? "draft");
  const [publishedAt, setPublishedAt] = useState<string | null>(post?.published_at ?? null);

  const [title, setTitle] = useState(post?.title ?? "");
  const [excerpt, setExcerpt] = useState(post?.excerpt ?? "");
  const [body, setBody] = useState(post?.body ?? "");
  const [cover, setCover] = useState(post?.cover_image_url ?? "");
  const pm = post as unknown as
    | {
        cover_alt?: string | null;
        image_caption?: string | null;
        image_credit?: string | null;
        image_type?: string | null;
      }
    | undefined;
  const [coverAlt, setCoverAlt] = useState(pm?.cover_alt ?? "");
  const [imgCaption, setImgCaption] = useState(pm?.image_caption ?? "");
  const [imgCredit, setImgCredit] = useState(pm?.image_credit ?? "");
  const [imgType, setImgType] = useState<"ai" | "photo" | "collage">(
    (pm?.image_type as "ai" | "photo" | "collage") ?? "ai",
  );
  const [tags, setTags] = useState((post?.tags ?? []).join(", "));
  const [author, setAuthor] = useState(post?.author_name ?? "By Mwenendo");
  const [category, setCategory] = useState<string>(
    (PILLAR_SLUGS as readonly string[]).includes(post?.category ?? "")
      ? (post?.category as string)
      : "",
  );
  const [section, setSection] = useState<string>(post?.section ?? "");
  const [subsection, setSubsection] = useState<string>(post?.subsection ?? "");
  const [sector, setSector] = useState<string>((post?.sectors ?? [])[0] ?? "");
  const [storySection, setStorySection] = useState<StorySectionValue>(
    sectionFromStored(post?.content_type, post?.placements),
  );
  const [contentType, setContentType] = useState<EditorialFormatValue>(
    formatFromStored(post?.content_type),
  );
  const [infoCard, setInfoCard] = useState<InfoCardItem[]>(() =>
    parseSoWhatItems(post?.so_what).map((i) => ({
      dimension: i.dimension,
      question: i.question,
      answer: i.answer,
    })),
  );
  const [showPreview, setShowPreview] = useState(false);
  const [scheduleAt, setScheduleAt] = useState(defaultScheduleValue());

  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  /** Drop a block at the caret (or at the end) and keep the caret after it. */
  const insertIntoBody = (block: string) => {
    const el = bodyRef.current;
    const snippet = `\n\n${block}\n\n`;
    if (!el) {
      setBody((b) => `${b.trimEnd()}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? start;
    const next = `${body.slice(0, start)}${snippet}${body.slice(end)}`;
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  /**
   * Optional helper: re-flow the body into house style. Uses AI credits, so
   * it never runs by itself and the desk works fully without it.
   */
  const [formatting, setFormatting] = useState<null | "auto" | "rewrite">(null);
  const improve = async (mode: "auto" | "rewrite") => {
    if (!body.trim()) return;
    setFormatting(mode);
    try {
      const local = repairArticleLinks(body);
      const res = await improveFn({ data: { title: title.trim(), body, mode } });
      let next = res.body?.trim() ? res.body : local;
      let lossy = false;
      if (next.length < body.length * 0.8) {
        next = local;
        lossy = true;
      }
      if (next === body) {
        toast.info(
          lossy
            ? "Formatting skipped: the rewrite came back incomplete"
            : "Body already matches house formatting",
        );
        return;
      }
      setBody(next);
      toast.success(
        lossy
          ? "Rewrite came back incomplete, applied safe cleanup instead"
          : res.source === "ai"
            ? "Article rewritten in house style"
            : "Links and formatting cleaned up",
      );
    } catch (e) {
      const local = repairArticleLinks(body);
      if (local !== body) {
        setBody(local);
        toast.success("Links and formatting cleaned up");
      } else {
        toast.error((e as Error).message || "Could not improve the format");
      }
    } finally {
      setFormatting(null);
    }
  };

  // Editor's request: link names and phrases to earlier stories. The result is
  // put in the body for review (Undo restores it) and saved only with the article.
  const linkFn = useServerFn(linkEarlierCoverage);
  const linkMut = useMutation({
    mutationFn: () =>
      linkFn({
        data: {
          title,
          body,
          tags: tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 30),
          ...(slug ? { slug } : {}),
        },
      }),
    onSuccess: (r) => {
      if (!r.links.length) {
        toast.info(
          r.total >= 2
            ? `This article already carries ${r.total} internal links.`
            : "No earlier Mwenendo story matches a name or phrase in this article yet.",
        );
        return;
      }
      setBody(r.body);
      toast.success(
        `Linked ${r.links.map((l) => `“${l.phrase}”`).join(", ")} to earlier stories. ${r.total} internal link${r.total === 1 ? "" : "s"} in all.`,
      );
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not add internal links"),
  });

  const uploadFn = useServerFn(uploadPostPhoto);
  const [capturing, setCapturing] = useState(false);

  /** Grab a representative frame from the video and use it as the cover. */
  const captureVideoFrame = async () => {
    const src = post?.video_url;
    if (!src || !postId) {
      toast.error("This post has no video attached yet");
      return;
    }
    setCapturing(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const video = document.createElement("video");
        video.crossOrigin = "anonymous";
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        video.src = src;
        const fail = () => reject(new Error("Could not load the video to capture a frame"));
        video.onerror = fail;
        video.onloadedmetadata = () => {
          video.currentTime = Math.min(2, (video.duration || 4) * 0.25);
        };
        video.onseeked = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = video.videoWidth || 1280;
            canvas.height = video.videoHeight || 720;
            canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL("image/jpeg", 0.9));
          } catch (e) {
            reject(
              e instanceof Error ? e : new Error("Frame capture was blocked by the video host"),
            );
          }
        };
      });
      const base64 = dataUrl.replace(/^data:[^;]+;base64,/, "");
      const res = await uploadFn({
        data: {
          id: postId,
          content_type: "image/jpeg",
          data_base64: base64,
          subject_name: title.trim() || "Video cover",
          photo_credit: "Mwenendo video still",
        },
      });
      setCover(res.url);
      toast.success("Video frame captured as the cover");
    } catch (e) {
      toast.error((e as Error).message || "Could not capture a frame from the video");
    } finally {
      setCapturing(false);
    }
  };

  const refresh = (id: string, s: string) => {
    qc.invalidateQueries({ queryKey: ["blog-feed"] });
    qc.invalidateQueries({ queryKey: ["news-published"] });
    if (s) qc.invalidateQueries({ queryKey: ["blog-post", s] });
    if (s) qc.invalidateQueries({ queryKey: ["news-post", s] });
    qc.invalidateQueries({ queryKey: ["my-news-posts"] });
    qc.invalidateQueries({ queryKey: ["post-edit", id] });
    qc.invalidateQueries({ queryKey: ["newsroom-posts"] });
  };

  /** Save the article, creating it first when this is a blank page. */
  const persist = async (): Promise<{ id: string; slug: string }> => {
    if (!(PILLAR_SLUGS as readonly string[]).includes(category)) {
      throw new Error(
        "Choose one category pillar before saving. Every story belongs to exactly one pillar.",
      );
    }
    const sectionDef = STORY_SECTIONS.find((x) => x.value === storySection) ?? STORY_SECTIONS[5];
    const placements: string[] = [...sectionDef.placements];
    const nextTags = tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const isManualReservedPlacement = placements.some((p) =>
      (RESERVED_PLACEMENTS as readonly string[]).includes(p),
    );
    const hasEditorPlacedTag = nextTags.some((t) => t.toLowerCase() === EDITOR_PLACED_TAG);
    if (isManualReservedPlacement && !hasEditorPlacedTag) nextTags.push(EDITOR_PLACED_TAG);
    const payload = {
      title: title.trim(),
      excerpt: excerpt.trim() || null,
      body,
      cover_image_url: cover.trim() || null,
      category: category as never,
      section: section || null,
      subsection: subsection || null,
      sectors: sector ? [sector] : [],
      tags: nextTags.slice(0, 15),
      author_name: author.trim() || null,
      so_what: infoCard
        .filter((i) => i.question.trim() || i.answer.trim())
        .map((i) => ({
          dimension: i.dimension,
          question: i.question.trim(),
          answer: i.answer.trim(),
        })),
      content_type:
        post?.content_type === "video" || post?.content_type === "audio"
          ? post.content_type
          : contentType,
      placements,
      priority: sectionDef.priority,
      cover_alt: coverAlt.trim() || null,
      image_caption: imgCaption.trim() || null,
      image_credit: imgType === "ai" ? "Mwenendo AI" : imgCredit.trim() || null,
      image_type: imgType,
    };

    if (!postId) {
      // New articles always belong on the news site.
      const res = await createFn({ data: { ...payload, surfaces: ["news"] } as never });
      const row = res.post as { id: string; slug: string };
      setPostId(row.id);
      setSlug(row.slug);
      setStatus("draft");
      refresh(row.id, row.slug);
      return { id: row.id, slug: row.slug };
    }

    // The filing is the editor's own decision when this is a manual desk
    // article (no prior post) or when they changed any taxonomy field;
    // otherwise a plain edit must not lock the automatic filing.
    const editorFiled =
      !post ||
      category !== (post.category as string) ||
      section !== ((post.section as string | null) ?? "") ||
      subsection !== ((post.subsection as string | null) ?? "") ||
      sector !== (((post.sectors as string[] | null) ?? [])[0] ?? "");

    await updateFn({
      data: {
        ...payload,
        manual: true,
        editorFiled,
        id: postId,
      } as never,
    });
    refresh(postId, slug);
    return { id: postId, slug };
  };

  const saveMut = useMutation({
    mutationFn: persist,
    onSuccess: ({ id }) => {
      toast.success(postId ? "Article saved" : "Draft created");
      onSaved(id);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const statusMut = useMutation({
    mutationFn: async (next: "draft" | "review" | "scheduled" | "published") => {
      const saved = await persist();
      const res = await statusFn({
        data: {
          id: saved.id,
          status: next,
          manual: true,
          ...(next === "scheduled" ? { publish_at: new Date(scheduleAt).toISOString() } : {}),
        },
      });
      return { next, saved, row: res.post as { status?: string; published_at?: string | null } };
    },
    onSuccess: ({ next, saved, row }) => {
      setStatus(row.status ?? next);
      setPublishedAt(row.published_at ?? null);
      refresh(saved.id, saved.slug);
      toast.success(
        next === "published"
          ? "Article published"
          : next === "scheduled"
            ? "Article scheduled"
            : next === "review"
              ? "Sent to the editors"
              : "Article returned to draft",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const busy = saveMut.isPending || statusMut.isPending;
  const canPublish = can(role, "publish");
  const reachedReview = status === "review" || status === "scheduled" || status === "published";
  const lockedForWriter = !canPublish && (status === "published" || status === "scheduled");
  const wordCount = useMemo(() => body.trim().split(/\s+/).filter(Boolean).length, [body]);

  const report = useMemo(
    () =>
      reviewEditorialStandards({
        title,
        excerpt,
        body,
        imageUrl: cover,
        category,
        section: section || null,
        subsection: subsection || null,
        sectors: sector ? [sector] : [],
        contentType,
      }),
    [title, excerpt, body, cover, category, section, subsection, sector, contentType],
  );

  const authenticity = useMemo(
    () =>
      title.trim() || excerpt.trim() || body.trim()
        ? checkContentAuthenticity({ title, excerpt, body, requireHeadline: true })
        : { ok: true, category: null, reasons: [], flags: [] },
    [title, excerpt, body],
  );

  const sourceAudit = useMemo(() => assessSourceLinks(body), [body]);

  const publishability = useMemo(
    () =>
      scorePublishability({
        title,
        excerpt,
        body,
        imageUrl: cover,
        category,
        section: section || null,
        subsection: subsection || null,
        sectors: sector ? [sector] : [],
        infoCardCount: infoCard.length,
        visualCount: (post?.infographics ?? []).length,
      }),
    [
      title,
      excerpt,
      body,
      cover,
      category,
      section,
      subsection,
      sector,
      infoCard,
      post?.infographics,
    ],
  );

  return (
    <form
      className="mt-4 pb-28"
      onSubmit={(e) => {
        e.preventDefault();
        saveMut.mutate();
      }}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* ── STORY (centre pane) ───────────────────────────────────── */}
        <div className="min-w-0 space-y-5">
          {/* ── Publishing status ─────────────────────────────────────────── */}
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3">
            <span className="text-sm font-semibold">
              {postId ? (STATUS_LABEL[status] ?? "Draft") : "New article"}
            </span>
            {publishedAt && status !== "draft" && (
              <span className="text-xs text-muted-foreground">
                {status === "scheduled" ? "Goes live " : "Live since "}
                {new Date(publishedAt).toLocaleString("en-GB")}
              </span>
            )}
            <span className="ml-auto text-xs text-muted-foreground">
              {role ? `Signed in as ${ROLE_LABEL[role]}` : "No newsroom role"}
            </span>
          </div>

          {lockedForWriter && (
            <p role="status" className="rounded-lg border border-border bg-muted px-4 py-3 text-sm">
              This article is {status === "scheduled" ? "scheduled" : "live"}. Only an editor,
              editor-in-chief or administrator can change it now.
            </p>
          )}
          {/* ── ARTICLE ───────────────────────────────────────────────────── */}
          <div className="space-y-2">
            <Label htmlFor="title">Main headline</Label>
            <Input
              id="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              minLength={2}
              maxLength={200}
              placeholder="Write the headline"
            />
            <HeadlineAssistant
              headline={title}
              excerpt={excerpt}
              body={body}
              contentType={contentType}
              onApply={setTitle}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="excerpt">Key Highlights</Label>
            <Textarea
              id="excerpt"
              value={excerpt}
              onChange={(e) => setExcerpt(e.target.value)}
              rows={6}
              maxLength={1500}
            />
            <p className="text-xs text-muted-foreground">
              Up to three strong hooks, one sentence per line, each 12 to 18 words, including the
              first lead intro. Create intrigue, not a summary; keep every claim faithful to the
              story.
            </p>
          </div>

          {/* ── BODY ──────────────────────────────────────────────────────── */}
          <div className="space-y-2">
            <Label htmlFor="body">Article body (Markdown)</Label>
            <p className="text-xs text-muted-foreground">
              Paragraph one is the introduction with the hook; the preview image appears after it.
              Paragraph two is the nut graph, then evidence and quotes, then context and background.
            </p>
            <MarkdownToolbar textareaRef={bodyRef} value={body} onChange={setBody}>
              <InsertImageDialog
                label="Insert image"
                onInsert={({ url, alt }) => insertIntoBody(`![${alt || "Article image"}](${url})`)}
              />
              <SocialEmbedDialog onInsert={(marker) => insertIntoBody(marker)} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={linkMut.isPending || !body.trim()}
                title="Links names and phrases to earlier Mwenendo stories. No AI credit is used."
                onClick={() => linkMut.mutate()}
              >
                {linkMut.isPending ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Link2 className="mr-1.5 h-4 w-4" />
                )}
                Add internal links
              </Button>
            </MarkdownToolbar>
            <Textarea
              id="body"
              ref={bodyRef}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={18}
              className="font-mono text-sm"
              placeholder="Write the article. Lead with the news, then the supporting facts, then the context."
            />
            {!authenticity.ok && (
              <div
                role="alert"
                className="rounded-md border border-[#C8102E]/40 bg-[#C8102E]/5 px-3 py-2 text-xs text-[#C8102E]"
              >
                <p className="font-semibold">Flagged for editorial review — cannot be published</p>
                <p className="mt-0.5">{authenticity.reasons[0]}</p>
              </div>
            )}
            {sourceAudit.aggregatorLinks.length > 0 && (
              <div
                role="alert"
                className="rounded-md border border-[#C8102E]/40 bg-[#C8102E]/5 px-3 py-2 text-xs text-[#C8102E]"
              >
                <p className="font-semibold">Direct source link required</p>
                <p className="mt-0.5">
                  Replace news aggregator or redirect link(s) ({sourceAudit.aggregatorLinks.slice(0, 2).join(", ")}) with the exact original source document or statement.
                </p>
              </div>
            )}
            {sourceAudit.aggregatorLinks.length === 0 && sourceAudit.secondaryOnly && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                <p className="font-semibold">Check for a primary source first</p>
                <p className="mt-0.5">
                  Only secondary media links are cited. Before publishing, confirm whether the original statement, press release, report or verified account is available directly and link it instead.
                </p>
              </div>
            )}
            <p className="text-xs tabular-nums text-muted-foreground" aria-label="Article length">
              {wordCount.toLocaleString()} words · {body.length.toLocaleString()} characters
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowPreview((p) => !p)}
              >
                <Eye className="mr-1.5 h-4 w-4" /> {showPreview ? "Hide preview" : "Preview"}
              </Button>
              <span className="text-xs text-muted-foreground">Optional AI help:</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={formatting !== null}
                onClick={() => improve("auto")}
              >
                {formatting === "auto" ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Wand2 className="mr-1.5 h-4 w-4" />
                )}
                Improve format
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={formatting !== null}
                onClick={() => improve("rewrite")}
              >
                {formatting === "rewrite" ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Wand2 className="mr-1.5 h-4 w-4" />
                )}
                Rewrite in house style
              </Button>
              <VideoScriptDialog title={title} body={body} category={category} />
            </div>
          </div>

          {showPreview && (
            <div className="rounded-lg border border-border bg-card p-5">
              <h2 className="text-2xl font-bold">{title || "Untitled article"}</h2>
              {excerpt && <p className="mt-2 text-sm text-muted-foreground">{excerpt}</p>}
              {cover && (
                <img
                  src={displayNewsMediaUrl(cover)}
                  alt=""
                  className="mt-4 max-h-72 w-full rounded-md object-cover"
                />
              )}
              <div className="mt-4">
                <NewsMarkdown>{body}</NewsMarkdown>
              </div>
            </div>
          )}

          <InfoCardEditor items={infoCard} onChange={setInfoCard} />
        </div>

        {/* ── INSPECTOR (right pane) ────────────────────────────────── */}
        <aside
          aria-label="Article details"
          className="min-w-0 space-y-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto lg:pr-1"
        >
          <section className="space-y-3 rounded-lg border border-border bg-card p-4">
            <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Relations
            </h2>
            {/* ── CLASSIFICATION ────────────────────────────────────────────── */}
            <TaxonomyFields
              value={{ category, section, subsection, sector }}
              onChange={(t: TaxonomyValue) => {
                setSection(t.section);
                setSubsection(t.subsection);
                setSector(t.sector);
              }}
            />
            <div className="grid gap-4">
              <div className="space-y-2">
                <Label>Category pillar (one only, required)</Label>
                <Select
                  value={category}
                  onValueChange={(v) => {
                    setCategory(v);
                    setSection("");
                    setSubsection("");
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose one pillar" />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORY_OPTIONS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Section</Label>
                <Select
                  value={storySection}
                  onValueChange={(v) => setStorySection(v as StorySectionValue)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a section" />
                  </SelectTrigger>
                  <SelectContent>
                    {STORY_SECTIONS.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">Where the story sits on the site.</p>
              </div>
              <div className="space-y-2">
                <Label>Format</Label>
                <Select
                  value={contentType}
                  onValueChange={(v) => setContentType(v as EditorialFormatValue)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a format" />
                  </SelectTrigger>
                  <SelectContent>
                    {EDITORIAL_FORMATS.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">What kind of story it is.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="author">Author</Label>
                <Input
                  id="author"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  maxLength={120}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="tags">Tags (comma separated)</Label>
                <Input id="tags" value={tags} onChange={(e) => setTags(e.target.value)} />
              </div>
            </div>
          </section>

          <section className="space-y-3 rounded-lg border border-border bg-card p-4">
            <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Preview image
            </h2>
            {post?.content_type !== "audio" && (
              <div className="space-y-2">
                <Label>
                  {post?.content_type === "video"
                    ? "Video cover (thumbnail)"
                    : cover
                      ? "Preview image (set, shown after the introduction)"
                      : "Preview image (required to publish, shown after the introduction)"}
                </Label>
                {cover && (
                  <img
                    src={displayNewsMediaUrl(cover)}
                    alt="Featured preview"
                    className="max-h-64 max-w-full rounded-md border border-border object-contain"
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <InsertImageDialog
                    label="Upload or choose an image"
                    onInsert={({ url, alt, caption, credit, uploaded, type }) => {
                      setCover(url);
                      // A new picture brings its own details: the last picture's must not stay behind.
                      setCoverAlt(alt ?? "");
                      setImgCaption(caption ?? "");
                      setImgCredit(credit ?? "");
                      if (type || uploaded) setImgType(type ?? "photo");
                    }}
                  />
                  {cover && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setCover("")}>
                      Remove image
                    </Button>
                  )}
                  {post?.content_type === "video" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={capturing || !post?.video_url}
                      onClick={captureVideoFrame}
                    >
                      {capturing ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <Clapperboard className="mr-1.5 h-4 w-4" />
                      )}
                      Capture frame from video
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  One picker for everything: the Mwenendo gallery, an upload from your device or a
                  link. No image generation needed.
                </p>
                {cover && (
                  <CoverImageMeta
                    postId={postId}
                    alt={coverAlt}
                    setAlt={setCoverAlt}
                    caption={imgCaption}
                    setCaption={setImgCaption}
                    credit={imgCredit}
                    setCredit={setImgCredit}
                    type={imgType}
                    setType={setImgType}
                  />
                )}
                {postId && (
                  <ArticleImageGenerator
                    postId={postId}
                    headline={title}
                    currentImageUrl={cover || null}
                    infographics={post?.infographics}
                    onApplied={(url, type) => {
                      setCover(url);
                      setImgType(type);
                      if (type === "ai") setImgCredit("Mwenendo AI");
                    }}
                  />
                )}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-lg border border-border bg-card p-4">
            <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Checks
            </h2>
            <PublishabilityMeter report={publishability} />
            <StandardsChecklist report={report} />
          </section>
        </aside>
      </div>

      {/* ── ACTIONS (bottom bar) ────────────────────────────────────── */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-2.5 sm:px-6">
          <span className="mr-auto text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">
              {postId ? (STATUS_LABEL[status] ?? "Draft") : "New article"}
            </span>
            {" · "}
            {wordCount.toLocaleString()} words
          </span>
          <Button type="submit" size="sm" disabled={busy || lockedForWriter}>
            {saveMut.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            {postId ? "Save changes" : "Save draft"}
          </Button>
          {canPublish ? (
            <>
              <Button
                type="button"
                size="sm"
                disabled={busy || (!reachedReview && !report.ok)}
                onClick={() => statusMut.mutate("published")}
              >
                {statusMut.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                Publish now
              </Button>
              <Label htmlFor="schedule-at" className="sr-only">
                Schedule for
              </Label>
              <Input
                id="schedule-at"
                type="datetime-local"
                className="h-9 w-52"
                value={scheduleAt}
                onChange={(e) => setScheduleAt(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || !report.ok || !scheduleAt}
                onClick={() => statusMut.mutate("scheduled")}
              >
                <CalendarClock className="mr-2 h-4 w-4" /> Schedule
              </Button>
              {status !== "draft" && postId && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => statusMut.mutate("draft")}
                >
                  <Undo className="mr-2 h-4 w-4" /> Return to draft
                </Button>
              )}
            </>
          ) : (
            status !== "review" &&
            !lockedForWriter && (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => statusMut.mutate("review")}
              >
                {statusMut.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                Send to editors
              </Button>
            )
          )}
          {status === "published" && slug && (
            <Link
              to="/news/$slug"
              params={{ slug }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium hover:bg-muted"
            >
              <ExternalLink className="h-4 w-4" /> View on site
            </Link>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Close
          </Button>
        </div>
        {canPublish && !report.ok && (
          <p className="mx-auto max-w-7xl px-4 pb-2 text-xs text-muted-foreground sm:px-6">
            {reachedReview
              ? "Review the remaining concerns before publishing. Scheduling requires clear checks."
              : "Publishing and scheduling unlock once the checks in the side panel are clear."}
          </p>
        )}
      </div>
    </form>
  );
}
