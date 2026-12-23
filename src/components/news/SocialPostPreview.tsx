import { useEffect, useState } from "react";
import { formatNairobiDateTime } from "@/lib/newsroom/time";
import { OVERLAY_MAX_CHARS, fitOverlayText } from "@/lib/newsroom/overlay-fit";
import {
  buildCardTemplate,
  CARD_GREEN,
  chipBackground,
  chipText,
} from "@/lib/newsroom/fb-template";
import { MwenendoLogo } from "@/components/brand/MwenendoLogo";

import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Facebook,
  Globe,
  Heart,
  History,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageCircle,
  Pencil,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Send,
  ThumbsUp,
  Twitter,
  Type,
  Upload,
  X as XIcon,
} from "lucide-react";
import {
  listAutoPostEdits,
  refreshAutoPostLiveLink,
  retryAutoPostUpdate,
  updateAutoPostItem,
  uploadAutoPostImage,
} from "@/lib/newsroom/commandcentre.functions";

export type SocialPreviewRow = {
  id: string;
  headline: string;
  platform: string;
  status: string;
  text: string;
  image_url: string | null;
  image_text?: string | null;
  link_url: string | null;
  permalink?: string | null;
  account_label?: string | null;
  edited_at?: string | null;
  last_edit_error?: string | null;
  edit_status?: string | null;
  edit_started_at?: string | null;
  edit_verified_at?: string | null;
  superseded_at?: string | null;
  superseded_permalink?: string | null;
  correction_count?: number | null;
  published_at?: string | null;
  scheduled_at?: string | null;
};

/** Pending → Updating → Successfully updated / Failed, never a false success. */
const EDIT_STATE: Record<string, { label: string; className: string; spin?: boolean }> = {
  pending: {
    label: "Correction pending on the live post",
    className: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
  updating: {
    label: "Updating live post…",
    className: "bg-primary/15 text-primary",
    spin: true,
  },
  updated: {
    label: "Successfully updated live",
    className: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  partial: {
    label: "Saved here, not applied live",
    className: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
  failed: {
    label: "Live update failed",
    className: "bg-destructive/15 text-destructive",
  },
};

const PLATFORM_META: Record<
  string,
  { label: string; icon: React.ElementType; handle: string; accent: string }
> = {
  facebook: { label: "Facebook", icon: Facebook, handle: "Mwenendo", accent: "text-[#1877F2]" },
  twitter: { label: "X", icon: Twitter, handle: "@Mwenendo", accent: "text-foreground" },
  whatsapp: {
    label: "WhatsApp",
    icon: MessageCircle,
    handle: "Mwenendo Channel",
    accent: "text-[#25D366]",
  },
};

function renderWhatsApp(text: string) {
  return text
    .split(/(\*[^*\n]+\*)/g)
    .map((chunk, i) =>
      chunk.startsWith("*") && chunk.endsWith("*") && chunk.length > 2 ? (
        <strong key={i}>{chunk.slice(1, -1)}</strong>
      ) : (
        <span key={i}>{chunk}</span>
      ),
    );
}

/**
 * Renders a live-looking preview of a social post as it appears on the
 * network, with inline editing that is pushed back to the live post.
 */
export function SocialPostPreview({
  row,
  onSaved,
}: {
  row: SocialPreviewRow;
  onSaved: () => void;
}) {
  const meta = PLATFORM_META[row.platform] ?? {
    label: row.platform,
    icon: Send,
    handle: "Mwenendo",
    accent: "text-primary",
  };
  const Icon = meta.icon;

  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.text);
  const [image, setImage] = useState(row.image_url ?? "");
  const [imageText, setImageText] = useState(row.image_text ?? "");

  useEffect(() => {
    if (!editing) {
      setText(row.text);
      setImage(row.image_url ?? "");
      setImageText(row.image_text ?? "");
    }
  }, [row.text, row.image_url, row.image_text, editing]);

  const isLive = row.status === "published" || row.status === "sent" || row.status === "scheduled";
  const [needsReplace, setNeedsReplace] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const editState = EDIT_STATE[String(row.edit_status ?? "")] ?? null;

  const handleResult = (res: any) => {
    setNeedsReplace(Boolean(res?.needsReplace));
    if (res?.ok) {
      if (res.error) {
        // Published, but with something the editor needs to know.
        toast.warning(res.error);
      } else {
        toast.success(
          res.pushedLive
            ? res.verified
              ? "Live post updated and verified on the network"
              : "Sent via Buffer, awaiting confirmation on the live post"
            : "Correction saved, it will go out with the post",
        );
      }
      setEditing(false);
    } else {
      toast.error(res?.error ?? "Could not update the live post");
    }
    onSaved();
  };

  const saveM = useMutation({
    mutationFn: async (
      opts:
        | { mode?: "auto" | "sync" | "replace"; forceRender?: boolean }
        | "auto"
        | "sync"
        | "replace" = "auto",
    ) => {
      const o = typeof opts === "string" ? { mode: opts } : opts;
      return await updateAutoPostItem({
        data: {
          id: row.id,
          text: text.trim(),
          imageUrl: image.trim() ? image.trim() : null,
          imageText: imageText.trim(),
          mode: o.mode ?? "auto",
          forceRender: o.forceRender ?? false,
        },
      });
    },
    onSuccess: handleResult,
    onError: (e: any) => toast.error(e?.message ?? "Update failed"),
  });

  const retryM = useMutation({
    mutationFn: async (mode: "auto" | "sync" | "replace" = "auto") =>
      await retryAutoPostUpdate({ data: { id: row.id, mode } }),
    onSuccess: handleResult,
    onError: (e: any) => toast.error(e?.message ?? "Retry failed"),
  });

  const historyQ = useQuery({
    queryKey: ["autopost-edits", row.id],
    queryFn: async () => await listAutoPostEdits({ data: { id: row.id } }),
    enabled: showHistory,
  });

  const busy = saveM.isPending || retryM.isPending;

  const uploadM = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 10 * 1024 * 1024) throw new Error("Image too large (max 10MB).");
      const b64: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read the file."));
        reader.readAsDataURL(file);
      });
      return await uploadAutoPostImage({
        data: { id: row.id, content_type: file.type || "image/png", data_base64: b64 },
      });
    },
    onSuccess: (res: any) => {
      setImage(res.url);
      toast.success("Photo uploaded. Save to push it to the live post.");
    },
    onError: (e: any) => toast.error(e?.message ?? "Upload failed"),
  });

  const linkM = useMutation({
    mutationFn: async () => await refreshAutoPostLiveLink({ data: { id: row.id } }),
    onSuccess: (res: any) => {
      toast[res?.permalink ? "success" : "message"](
        res?.permalink ? "Live link found" : "Buffer has not returned a live link yet",
      );
      onSaved();
    },
  });

  return (
    <div className="rounded-xl border border-border bg-background p-3">
      {/* Network chrome */}
      <div className="flex items-center gap-2">
        <span className={`grid h-8 w-8 place-items-center rounded-full bg-muted ${meta.accent}`}>
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold">{row.account_label || meta.handle}</p>
          <p className="text-[10px] text-muted-foreground">
            {meta.label}
            {row.published_at
              ? ` · ${formatNairobiDateTime(row.published_at)}`
              : row.scheduled_at
                ? ` · scheduled ${formatNairobiDateTime(row.scheduled_at)}`
                : " · draft"}
            {row.edited_at ? " · edited" : ""}
          </p>
        </div>
        {row.permalink ? (
          <a
            href={row.permalink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[10px] font-semibold text-primary-foreground hover:opacity-90"
          >
            <ExternalLink className="h-3 w-3" /> View on {meta.label}
          </a>
        ) : isLive ? (
          <button
            onClick={() => linkM.mutate()}
            disabled={linkM.isPending}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold hover:bg-muted disabled:opacity-50"
          >
            <Link2 className="h-3 w-3" />
            {linkM.isPending ? "Finding link…" : `Get ${meta.label} link`}
          </button>
        ) : null}
      </div>

      {/* Body */}
      {editing ? (
        <div className="mt-2 space-y-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            className="input-base w-full text-xs"
          />
          <div className="space-y-1">
            <label className="flex items-center gap-1.5 text-[10px] font-semibold text-muted-foreground">
              <Type className="h-3.5 w-3.5" /> Text on the image
            </label>
            <input
              value={imageText}
              onChange={(e) => setImageText(e.target.value.slice(0, OVERLAY_MAX_CHARS))}
              placeholder="Short caption burned into the picture"
              className="input-base w-full text-[11px]"
            />
            {imageText.trim()
              ? (() => {
                  const card = buildCardTemplate({
                    imageText,
                    category: (row as { category?: string | null }).category ?? null,
                  });
                  return (
                    <div className="aspect-[20/23] overflow-hidden rounded-md border border-border">
                      <div className="h-1 w-full" style={{ backgroundColor: CARD_GREEN }} />
                      <div className="flex items-center justify-between bg-neutral-900 px-2 py-1">
                        <MwenendoLogo className="h-6 w-6 object-contain" />
                        <span
                          className="rounded-sm px-1 py-0.5 text-[7px] font-bold uppercase tracking-widest"
                          style={{
                            backgroundColor: chipBackground(card),
                            color:
                              chipText(card) === "crimson-red"
                                ? "#C8102E"
                                : chipText(card) === "near-black"
                                  ? "#0B0B0C"
                                  : "#ffffff",
                          }}
                        >
                          {card.category}
                        </span>
                      </div>
                      <div className="flex h-[55%] items-center justify-center bg-muted text-[8px] uppercase tracking-widest text-muted-foreground">
                        photograph
                      </div>
                      <div className="bg-neutral-950 px-2 py-1.5">
                        {card.lines.map((line, i) => (
                          <p
                            key={i}
                            className="text-[11px] font-medium leading-tight tracking-normal text-white"
                          >
                            {line}
                          </p>
                        ))}
                      </div>
                      <div className="border-t-2 border-red-600 bg-neutral-950 px-2 py-1">
                        <p className="text-[7px] font-medium uppercase tracking-widest text-white/60">
                          {card.footer}
                        </p>
                      </div>
                    </div>
                  );
                })()
              : null}
            <p className="text-[10px] text-muted-foreground">
              {imageText.trim() !== (row.image_text ?? "").trim()
                ? "Saving will re-render the picture with this caption, then push it to the live post."
                : `${imageText.length}/${OVERLAY_MAX_CHARS} characters, ${fitOverlayText(imageText).fits ? "fits the card safe area" : "too long for the safe area, it will be shortened"}`}
            </p>

            <button
              type="button"
              onClick={() => {
                if (
                  isLive &&
                  !window.confirm(
                    "Re-render the picture with this text? The live post cannot have its picture swapped, so the original will be taken down and the corrected picture post published in its place (new post URL).",
                  )
                ) {
                  return;
                }
                saveM.mutate({ mode: "auto", forceRender: true });
              }}
              disabled={busy || !imageText.trim()}
              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold hover:bg-muted disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Type className="h-3 w-3" />}
              Fix text and re-render picture
            </button>
          </div>
          <div className="flex items-center gap-2">
            <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={image}
              onChange={(e) => setImage(e.target.value)}
              placeholder="Preview image URL (leave blank for none)"
              className="input-base w-full text-[11px]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold hover:bg-muted">
              <Upload className="h-3 w-3" />
              {uploadM.isPending ? "Uploading…" : "Upload real photo"}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={uploadM.isPending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) uploadM.mutate(file);
                }}
              />
            </label>
            <span className="text-[10px] text-muted-foreground">
              JPG, PNG or WebP, up to 10MB. Replaces the picture on the live post when you save.
            </span>
          </div>
          {image && (
            <img
              src={image}
              alt="Selected picture for this post"
              className="h-auto max-h-[36rem] w-full rounded-lg border border-border object-contain"
            />
          )}
          <p className="text-[10px] text-muted-foreground">
            {text.length} characters
            {row.platform === "twitter" && text.length > 280 ? " — over the X limit" : ""}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => {
                if (
                  isLive &&
                  (image.trim() !== (row.image_url ?? "") ||
                    imageText.trim() !== (row.image_text ?? ""))
                ) {
                  if (
                    !window.confirm(
                      "Publish this correction? Facebook cannot swap the picture on a live post, so the original will be removed and the corrected picture post published in its place. This creates a new post URL and the existing likes, comments and shares are lost.",
                    )
                  ) {
                    return;
                  }
                }
                saveM.mutate("auto");
              }}
              disabled={busy || !text.trim()}
              className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[10px] font-semibold text-primary-foreground disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
              {busy ? "Updating live post…" : isLive ? "Update live post" : "Save correction"}
            </button>
            <button
              onClick={() => setEditing(false)}
              className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-[10px] font-semibold hover:bg-muted"
            >
              <XIcon className="h-3 w-3" /> Cancel
            </button>
          </div>
          {isLive && (
            <p className="text-[10px] text-muted-foreground">
              The caption is pushed to the live {meta.label} post and verified on the network before
              it is marked as updated. The article link and picture-post format are preserved.
            </p>
          )}
        </div>
      ) : (
        <>
          {row.platform === "facebook" ? (
            <FacebookPostMock row={row} />
          ) : (
            <>
              <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed">
                {row.platform === "whatsapp" ? renderWhatsApp(row.text) : row.text}
              </p>
              {row.image_text && (
                <p className="mt-2 inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-[10px] text-muted-foreground">
                  <Type className="h-3 w-3" /> On image: “{row.image_text}”
                </p>
              )}
              {row.image_url && (
                <img
                  src={row.image_url}
                  alt={`Preview image for ${row.headline}`}
                  loading="lazy"
                  className="mt-2 h-auto max-h-[36rem] w-full rounded-lg border border-border object-contain"
                />
              )}
              <div className="mt-2 flex items-center gap-4 border-t border-border pt-2 text-[10px] text-muted-foreground">
                {row.platform === "twitter" ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <MessageCircle className="h-3 w-3" /> Reply
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Repeat2 className="h-3 w-3" /> Repost
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Heart className="h-3 w-3" /> Like
                    </span>
                  </>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <ThumbsUp className="h-3 w-3" /> Like
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageCircle className="h-3 w-3" /> Comment
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Send className="h-3 w-3" /> Share
                    </span>
                  </>
                )}
              </div>
            </>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold hover:bg-muted"
            >
              <Pencil className="h-3 w-3" />
              {isLive ? "Publish correction" : "Edit"}
            </button>
            {isLive && (
              <a
                href={row.permalink ?? "#"}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (!row.permalink) {
                    e.preventDefault();
                    linkM.mutate();
                  }
                }}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold hover:bg-muted"
              >
                {row.permalink ? (
                  <ExternalLink className="h-3 w-3" />
                ) : (
                  <Link2 className="h-3 w-3" />
                )}
                {row.permalink ? `View post on ${meta.label}` : `Get ${meta.label} link`}
              </a>
            )}
            {isLive && (
              <button
                onClick={() => setShowHistory((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold hover:bg-muted"
              >
                <History className="h-3 w-3" /> Correction log
              </button>
            )}
          </div>
        </>
      )}

      {/* Live update state machine: Pending → Updating → Updated / Failed */}
      {editState && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${editState.className}`}
          >
            {editState.spin ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : row.edit_status === "updated" ? (
              <Check className="h-3 w-3" />
            ) : (
              <AlertTriangle className="h-3 w-3" />
            )}
            {editState.label}
          </span>
          {row.edit_verified_at && row.edit_status === "updated" && (
            <span className="text-[10px] text-muted-foreground">
              verified on {meta.label} at {formatNairobiDateTime(row.edit_verified_at)}
            </span>
          )}
        </div>
      )}

      {row.superseded_at && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1">
          <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">
            Original post superseded
            {row.correction_count
              ? ` (${row.correction_count} correction${row.correction_count > 1 ? "s" : ""})`
              : ""}
          </span>
          <span className="text-[10px] text-muted-foreground">
            removed on {formatNairobiDateTime(row.superseded_at)}; this record points to the
            corrected live post
          </span>
          {row.superseded_permalink && (
            <a
              href={row.superseded_permalink}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[10px] font-semibold underline"
            >
              old post link
            </a>
          )}
        </div>
      )}

      {row.last_edit_error && (
        <p className="mt-2 text-[10px] text-destructive">{row.last_edit_error}</p>
      )}

      {isLive && ["failed", "partial", "pending"].includes(String(row.edit_status ?? "")) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            onClick={() => retryM.mutate("auto")}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] font-semibold hover:bg-muted disabled:opacity-50"
          >
            {retryM.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RotateCcw className="h-3 w-3" />
            )}
            Retry live update
          </button>
          {(needsReplace || row.edit_status === "partial" || row.edit_status === "failed") && (
            <button
              onClick={() => {
                if (
                  window.confirm(
                    "Replace the live post? The current post is taken down and the corrected picture post is published again with the same wording (the caption only changes if you edited it). This creates a new post URL and the existing likes, comments and shares are lost.",
                  )
                ) {
                  retryM.mutate("replace");
                }
              }}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-md border border-destructive/50 px-2 py-1 text-[10px] font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
            >
              <RefreshCw className="h-3 w-3" /> Replace live post (new URL)
            </button>
          )}
        </div>
      )}

      {showHistory && (
        <div className="mt-2 space-y-1 rounded-md border border-border bg-muted/30 p-2">
          <p className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
            Correction log
          </p>
          {historyQ.isPending ? (
            <p className="text-[10px] text-muted-foreground">Loading…</p>
          ) : (historyQ.data as any)?.edits?.length ? (
            (historyQ.data as any).edits.map((e: any) => (
              <p key={e.id} className="text-[10px] text-muted-foreground">
                <span className="font-semibold text-foreground">
                  {formatNairobiDateTime(e.created_at)}
                </span>{" "}
                — changed {(e.changed_fields ?? []).join(", ") || "nothing"} ·{" "}
                {e.verified ? "applied live" : e.pushed_live ? "sent, not verified" : e.outcome}
                {e.error ? ` · ${e.error}` : ""}
              </p>
            ))
          ) : (
            <p className="text-[10px] text-muted-foreground">No corrections recorded yet.</p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Renders the Facebook picture post exactly as it appears in the feed:
 * page chrome, message with the linked story, full-bleed branded picture and
 * the reaction bar.
 */
function FacebookPostMock({ row }: { row: SocialPreviewRow }) {
  const when = row.published_at
    ? formatNairobiDateTime(row.published_at)
    : row.scheduled_at
      ? `Scheduled for ${formatNairobiDateTime(row.scheduled_at)}`
      : "Draft, not yet published";

  const parts = row.text.split(/(https?:\/\/\S+)/g);

  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-border bg-card shadow-sm">
      <div className="flex items-center gap-2 px-3 pt-3">
        <span className="grid h-9 w-9 place-items-center rounded-full bg-[#1877F2] text-[11px] font-black text-white">
          M
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight">
            {row.account_label || "Mwenendo"}
          </p>
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            {when} <span aria-hidden>·</span> <Globe className="h-3 w-3" />
          </p>
        </div>
        <span className="text-base leading-none text-muted-foreground" aria-hidden>
          ···
        </span>
      </div>

      <p className="whitespace-pre-wrap px-3 py-2 text-[13px] leading-[1.45]">
        {parts.map((part, i) =>
          /^https?:\/\//.test(part) ? (
            <span key={i} className="text-[#1877F2] underline-offset-2 hover:underline">
              {part}
            </span>
          ) : (
            <span key={i}>{part}</span>
          ),
        )}
      </p>

      {row.image_url ? (
        <img
          src={row.image_url}
          alt={`Facebook picture post for ${row.headline}`}
          loading="lazy"
          className="h-auto max-h-[42rem] w-full border-y border-border object-contain"
        />
      ) : (
        <div className="mx-3 mb-2 rounded-md border border-dashed border-destructive/50 p-3 text-center text-[11px] text-destructive">
          No picture attached. Facebook posts must be picture posts.
        </div>
      )}

      <div className="flex items-center justify-between px-3 pt-2 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <span className="grid h-4 w-4 place-items-center rounded-full bg-[#1877F2] text-[8px] text-white">
            <ThumbsUp className="h-2.5 w-2.5" />
          </span>
          Mwenendo and others
        </span>
        <span>Comments · Shares</span>
      </div>

      <div className="mt-2 flex items-center justify-around border-t border-border py-1.5 text-[12px] font-semibold text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <ThumbsUp className="h-4 w-4" /> Like
        </span>
        <span className="inline-flex items-center gap-1.5">
          <MessageCircle className="h-4 w-4" /> Comment
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Send className="h-4 w-4" /> Share
        </span>
      </div>
    </div>
  );
}
