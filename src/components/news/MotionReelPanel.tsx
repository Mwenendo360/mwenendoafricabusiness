import { useEffect, useMemo, useRef, useState } from "react";
import {
  Film,
  Download,
  CheckCircle2,
  Save,
  FileText,
  Loader2,
  Plus,
  Send,
  Square,
  Upload,
  Sparkles,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  draftQueueReelSlides,
  regenerateQueuePhoto,
  saveQueueCardImage,
  saveQueueCardVideo,
  saveQueueReelClip,
  saveQueueReelPhotos,
} from "@/lib/newsroom/social-control.functions";
import {
  listQueueVideos,
  clearQueueVideo,
  publishQueueVideo,
  recoverQueueVideo,
} from "@/lib/newsroom/video-posts.functions";
import { collectReelAiClip, startReelAiClip } from "@/lib/newsroom/reel-clips.functions";
import { AI_CLIP_SECONDS } from "@/lib/newsroom/reel-clips";
import { narrateReelSlides } from "@/lib/newsroom/reel-narration.functions";
import {
  DEFAULT_REEL_VOICE,
  REEL_VOICES,
  isReelVoice,
  narrationText,
  type ReelVoice,
} from "@/lib/newsroom/reel-narration";
import { joinTimedNarration, narrationSegments } from "@/lib/newsroom/reel-voice-timing";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ReelVideoPreview } from "./ReelVideoPreview";
import { cardSize, type CardSpec, type ReelSlide } from "@/lib/newsroom/card-canvas";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";
import { fillMissingSlides } from "@/lib/newsroom/reel-autofill";
import { rewriteQueueVideoScript } from "@/lib/newsroom/video-script.functions";
import {
  DEFAULT_VIDEO_LENGTH,
  VIDEO_LENGTHS,
  sceneBeat,
  sceneDirection,
  videoLength,
  type VideoLengthId,
} from "@/lib/newsroom/video-script";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { loadTvFonts } from "@/lib/newsroom/reel-template";
import {
  MAX_REEL_BEATS,
  MAX_REEL_SHOTS,
  MIN_BROLL_SIDE,
  MIN_REEL_BEATS,
  MIN_REEL_SHOTS,
  drawReelStill,
  planReel,
  reelLengthIssue,
  reelLengthLabel,
  reelReadiness,
  renderMotionReel,
  renderReelPoster,
  sharpEnough,
  loadReelClip,
  MAX_CLIP_BYTES,
} from "@/lib/newsroom/card-motion";
import {
  BEAT_TITLE_MAX_WORDS,
  SCRIPT_MAX_WORDS,
  STRAP_MAX_WORDS,
  VIDEO_HEADLINE_MAX_WORDS,
  applyScriptText,
  defaultKicker,
  displayStrap,
  draftVideoHeadline,
  reelStory,
  scriptHeadline,
  scriptReadiness,
  scriptText,
  scriptWordCount,
  tidyStraps,
} from "@/lib/newsroom/reel-script";

type Drawable = CanvasImageSource & { width: number; height: number };
/** What the editor's Video clip tab needs: the shots there are, which hold a clip, and how to upload one. */
export type ReelClipTools = {
  shots: boolean[];
  busy: boolean;
  upload: (shot: number, file: File) => void;
  remove: (shot: number) => void;
};
/** What a slide shows under its text: a still picture, or a moving clip when `clip` is set. */
type Slot = {
  key: string;
  image: HTMLImageElement | HTMLVideoElement;
  label: string;
  preview: string;
  clip?: boolean;
};
const isStored = (key: string) => /^https?:\/\//i.test(key);

const beatKey = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** The saved script, with a subtitle on every beat. What an editor wrote is kept as written. */
function startingBeats(saved: ReelSlide[] | undefined): ReelSlide[] {
  const told = (saved ?? [])
    .filter((s) => s?.explainer?.trim())
    .slice(0, MAX_REEL_BEATS)
    .map((s): ReelSlide => ({
      ...(s.title?.trim() ? { title: s.title } : {}),
      headline: displayStrap(s.headline ?? ""),
      explainer: s.explainer,
      ...(s.visual?.trim() ? { visual: s.visual } : {}),
    }));
  return tidyStraps(told);
}

/** How many scenes a post has: three, or as many as it has saved pictures and clips for. */
function sceneCount(
  photos: Array<string | null> | undefined,
  clips: Array<string | null> | undefined,
): number {
  return Math.min(
    MAX_REEL_SHOTS,
    Math.max(MIN_REEL_SHOTS, (photos?.length ?? 0) + 1, clips?.length ?? 0),
  );
}

const VOICE_KEY = "mwenendo.reel.narrator";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The picture could not be loaded."));
    image.src = src;
  });
}

function readDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Fetches a remote picture same-origin so the canvas is never tainted. */
async function loadRemote(url: string): Promise<{ image: HTMLImageElement; preview: string }> {
  const shown = displayNewsMediaUrl(url);
  const href = shown.startsWith("/")
    ? shown
    : `/api/public/img-proxy?url=${encodeURIComponent(shown)}`;
  const res = await fetch(href);
  if (!res.ok) throw new Error("The picture could not be loaded.");
  const preview = URL.createObjectURL(await res.blob());
  return { image: await loadImage(preview), preview };
}

/** Fetches a saved clip into the page so recording it never trips the browser's cross-site guard. */
async function loadRemoteClip(url: string): Promise<{ image: HTMLVideoElement; preview: string }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("The clip could not be loaded.");
  const preview = URL.createObjectURL(await res.blob());
  return { image: await loadReelClip(preview), preview };
}

export function MotionReelPanel({
  spec,
  photo,
  logo,
  previewW,
  rowIds,
  rowId,
  onSlides,
  onSpec,
  onPhotos,
  onClips,
  onClipTools,
}: {
  spec: CardSpec;
  photo: Drawable | null;
  logo: Drawable | null;
  previewW: number;
  rowIds?: string[];
  rowId?: string;
  /** Saves the script (one beat per entry) with the post so it is there next time. */
  onSlides?: (slides: ReelSlide[]) => void;
  /** Saves the video headline and its label with the post. */
  onSpec?: (part: Pick<CardSpec, "reelHeadline" | "reelKicker">) => void;
  /** Keeps the pictures of slides two onwards with the post being edited. */
  onPhotos?: (photos: Array<string | null>) => void;
  /** Keeps the video clips, one place per slide, with the post being edited. */
  onClips?: (clips: Array<string | null>) => void;
  /** Hands the editor's Video clip tab the number of shots and a way to put an uploaded clip on one. */
  onClipTools?: (tools: ReelClipTools | null) => void;
}) {
  const [headline, setHeadline] = useState(
    () => spec.reelHeadline?.trim() || draftVideoHeadline(spec.headline, spec.breaking),
  );
  const [kicker, setKicker] = useState(() => spec.reelKicker?.trim() || defaultKicker(spec));
  const headlineRef = useRef(headline);
  headlineRef.current = headline;
  /** The script's beats: `explainer` is the sentence the narrator reads, `headline` its strap line. */
  const [slides, setSlides] = useState<ReelSlide[]>(() => startingBeats(spec.reelSlides));
  /** The script exactly as typed, laid out beat by beat. */
  const [script, setScript] = useState(() => scriptText(slides));
  /** Which beat's strap line the template preview shows. */
  const [previewBeat, setPreviewBeat] = useState(0);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const attachFn = useServerFn(saveQueueCardVideo);
  const listVideosFn = useServerFn(listQueueVideos);
  const clearFn = useServerFn(clearQueueVideo);
  const recoverFn = useServerFn(recoverQueueVideo);
  const publishFn = useServerFn(publishQueueVideo);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [cleared, setCleared] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [outcomes, setOutcomes] = useState<
    Array<{
      platform: string;
      status: string;
      permalink?: string | null;
      last_error?: string | null;
    }>
  >([]);
  const photoFn = useServerFn(regenerateQueuePhoto);
  const imageFn = useServerFn(saveQueueCardImage);
  const savePhotosFn = useServerFn(saveQueueReelPhotos);
  const clipFn = useServerFn(saveQueueReelClip);
  const aiStartFn = useServerFn(startReelAiClip);
  const aiCollectFn = useServerFn(collectReelAiClip);
  /** Slide whose clip choices are open (0 is slide one), or null when closed. */
  const [clipFor, setClipFor] = useState<number | null>(null);
  const [aiProgress, setAiProgress] = useState<number | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const draftFn = useServerFn(draftQueueReelSlides);
  const [filling, setFilling] = useState<"article" | "ai" | null>(null);
  const rewriteFn = useServerFn(rewriteQueueVideoScript);
  const [length, setLength] = useState<VideoLengthId>(DEFAULT_VIDEO_LENGTH);
  const [rewriting, setRewriting] = useState(false);
  const [confirmRewrite, setConfirmRewrite] = useState(false);
  /** The script as a button last wrote it: a script that still matches has not been edited by hand. */
  const writtenRef = useRef<string | null>(null);
  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  const [broll, setBroll] = useState<Array<Slot | null>>(() =>
    Array.from({ length: sceneCount(spec.reelPhotos, spec.reelClips) - 1 }, () => null),
  );
  /** A clip on slide one plays instead of the main photograph. */
  const [lead, setLead] = useState<Slot | null>(null);
  const leadRef = useRef(lead);
  leadRef.current = lead;
  /** Slide number being filled: 0 is slide one, the rest follow the pictures of slides two onwards. */
  const [slotBusy, setSlotBusy] = useState<number | null>(null);
  const clipsSaved = useRef(Boolean(spec.reelClips?.some(Boolean)));
  /** A picture or clip is saved with the post the moment it is added, and stays until it is removed or replaced. */
  const persistPhotos = (next: Array<Slot | null>, first: Slot | null = leadRef.current) => {
    const photos = next.map((s) => (s && !s.clip && isStored(s.key) ? s.key : null));
    const clips = [first, ...next].map((s) => (s?.clip && isStored(s.key) ? s.key : null));
    onPhotos?.(photos);
    // Clips are only written once a post has one, so picture-only posts are saved exactly as before.
    const withClips = clipsSaved.current || clips.some(Boolean);
    if (withClips) {
      clipsSaved.current = true;
      onClips?.(clips);
    }
    const ids = rowIds?.length ? rowIds : rowId ? [rowId] : [];
    if (!ids.length) return;
    void savePhotosFn({ data: withClips ? { ids, photos, clips } : { ids, photos } }).catch(() =>
      toast.error(
        "This could not be saved with the post, so it will be gone when this editor closes.",
      ),
    );
  };
  /** Puts saved clips back on their slides; a slide that already has something keeps it. */
  const restoreClips = (urls: Array<string | null> | undefined) => {
    urls?.forEach((url, i) => {
      if (!url) return;
      void loadRemoteClip(url)
        .then(({ image, preview }) => {
          const slot: Slot = { key: url, image, preview, label: "Saved clip", clip: true };
          if (i === 0) setLead((cur) => cur ?? slot);
          else
            setBroll((cur) => {
              if (i - 1 >= cur.length || cur[i - 1]) return cur;
              const next = [...cur];
              next[i - 1] = slot;
              return next;
            });
        })
        .catch(() => {
          /* the slide stays empty and can be filled again */
        });
    });
  };
  /** Puts saved pictures back on their slides; a slide that already has a picture keeps it. */
  const restorePhotos = (urls: Array<string | null> | undefined) => {
    urls?.forEach((url, i) => {
      if (!url) return;
      void loadRemote(url)
        .then(({ image, preview }) =>
          setBroll((cur) => {
            if (i >= cur.length || cur[i]) return cur;
            const next = [...cur];
            next[i] = { key: url, image, preview, label: "Saved picture" };
            return next;
          }),
        )
        .catch(() => {
          /* the slide stays empty and can be filled again */
        });
    });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    restorePhotos(spec.reelPhotos);
    restoreClips(spec.reelClips);
  }, []);
  const clipInput = useRef<HTMLInputElement | null>(null);
  const fileRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [blob, setBlob] = useState<{ b: Blob; mime: string; poster: Blob; seconds: number } | null>(
    null,
  );
  const [posterUrl, setPosterUrl] = useState<string | undefined>(spec.videoPosterUrl);
  const [attaching, setAttaching] = useState(false);
  const [attached, setAttached] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [video, setVideo] = useState<{ url: string; ext: string } | null>(() =>
    spec.videoUrl
      ? { url: spec.videoUrl, ext: /\.webm/i.test(spec.videoUrl) ? "webm" : "mp4" }
      : null,
  );
  const [error, setError] = useState<string | null>(null);
  const { w, h } = cardSize(spec.aspect);
  const narrateFn = useServerFn(narrateReelSlides);
  const [voiceOn, setVoiceOn] = useState(true);
  const [voice, setVoice] = useState<ReelVoice>(DEFAULT_REEL_VOICE);
  const [captionsOn, setCaptionsOn] = useState(true);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [listening, setListening] = useState(false);
  /** Narrator readings already made, keyed by voice and script, so nothing is paid for twice. */
  const clipCache = useRef(new Map<string, AudioBuffer>());
  const [clipsMade, setClipsMade] = useState(0);
  const player = useRef<AudioContext | null>(null);
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(VOICE_KEY) ?? "null") as {
        on?: boolean;
        voice?: string;
        captions?: boolean;
      } | null;
      if (saved?.on === false) setVoiceOn(false);
      if (saved?.captions === false) setCaptionsOn(false);
      if (isReelVoice(saved?.voice)) setVoice(saved.voice);
    } catch {
      /* no saved choice */
    }
    return () => {
      void player.current?.close();
    };
  }, []);
  const stopListening = () => {
    void player.current?.close();
    player.current = null;
    setListening(false);
  };
  const chooseVoice = (on: boolean, next: ReelVoice, captions = captionsOn) => {
    setVoiceOn(on);
    setVoice(next);
    setCaptionsOn(captions);
    try {
      window.localStorage.setItem(VOICE_KEY, JSON.stringify({ on, voice: next, captions }));
    } catch {
      /* private browsing */
    }
    stopListening();
    setVideo(null);
    setBlob(null);
    setAttached(false);
    setSavedIds([]);
    setCleared(false);
  };
  const story = useMemo(() => reelStory(headline, kicker, slides), [headline, kicker, slides]);
  const spokenScript = JSON.stringify(story.texts);
  /** Complete beat recordings form one reading with exact anchors; cached readings are reused. */
  const ensureNarration = async (): Promise<AudioBuffer> => {
    const texts = reelStory(headlineRef.current, kicker, slidesRef.current).texts;
    if (!texts.some((text) => text.trim()))
      throw new Error("Write the script before the narrator can read it.");
    const key = `${voice}|${JSON.stringify(texts)}`;
    if (!clipCache.current.has(key)) {
      const segments = narrationSegments(texts);
      const decoder = new AudioContext();
      try {
        const read: AudioBuffer[] = [];
        for (let at = 0; at < segments.length; at += 8) {
          const parts = segments.slice(at, at + 8).map((segment) => narrationText(segment.text));
          const r = await narrateFn({ data: { texts: parts, voice } });
          if (r.error || r.clips.length !== parts.length)
            throw new Error(r.error || "The narrator voice could not be made.");
          for (const clip of r.clips)
            read.push(
              await decoder.decodeAudioData(
                Uint8Array.from(atob(clip), (c) => c.charCodeAt(0)).buffer,
              ),
            );
        }
        clipCache.current.set(
          key,
          joinTimedNarration(texts, segments, read, (channels, length, rate) =>
            decoder.createBuffer(channels, length, rate),
          ),
        );
      } finally {
        void decoder.close();
      }
      setClipsMade((n) => n + 1);
    }
    const cached = clipCache.current.get(key);
    if (!cached) throw new Error("The narrator voice could not be made.");
    return cached;
  };
  const listen = async () => {
    if (listening) {
      stopListening();
      return;
    }
    setVoiceBusy(true);
    setError(null);
    try {
      const clip = await ensureNarration();
      const ctx = new AudioContext();
      player.current = ctx;
      await ctx.resume();
      const source = ctx.createBufferSource();
      source.buffer = clip;
      source.connect(ctx.destination);
      source.onended = () => {
        if (player.current === ctx) stopListening();
      };
      source.start(ctx.currentTime + 0.1);
      setListening(true);
    } catch (e) {
      setError((e as Error).message || "The narrator voice could not be made.");
    } finally {
      setVoiceBusy(false);
    }
  };
  // With the reading in hand the exact length is known: the video runs until the script has been read.
  const voiceClip = useMemo(
    () => (voiceOn ? (clipCache.current.get(`${voice}|${spokenScript}`) ?? null) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [voiceOn, voice, spokenScript, clipsMade],
  );
  const plan = useMemo(
    () => planReel(story.texts, broll.length + 1, voiceClip),
    [story, broll.length, voiceClip],
  );
  const lengthKnown = !voiceOn || Boolean(voiceClip);

  useEffect(
    () => () => {
      if (video?.url.startsWith("blob:")) URL.revokeObjectURL(video.url);
    },
    [video],
  );
  useEffect(
    () => () => {
      if (posterUrl?.startsWith("blob:")) URL.revokeObjectURL(posterUrl);
    },
    [posterUrl],
  );

  const primaryKey = lead
    ? lead.key
    : photo && !spec.composed
      ? (spec.photoUrl ?? "primary")
      : null;
  const keys = [primaryKey, ...broll.map((s) => s?.key ?? null)];
  const scriptIssue = scriptReadiness(headline, slides);
  const resetVideo = () => {
    setVideo(null);
    setBlob(null);
    setAttached(false);
    setSavedIds([]);
    setCleared(false);
  };
  /** Takes a new set of beats: shown, saved with the post, and any video made from the old script dropped. */
  const applyBeats = (next: ReelSlide[], typed?: string) => {
    slidesRef.current = next;
    setSlides(next);
    setScript(typed ?? scriptText(next));
    onSlides?.(next);
    resetVideo();
  };
  const editHeadline = (value: string) => {
    headlineRef.current = value;
    setHeadline(value);
    onSpec?.({ reelHeadline: value });
    resetVideo();
  };
  const editScript = (typed: string) => {
    // A title at the top of a pasted script is the video's own headline.
    const top = scriptHeadline(typed);
    if (top && top !== headlineRef.current) editHeadline(top);
    applyBeats(applyScriptText(slidesRef.current, typed), typed);
  };
  /** Changes one part of one beat; the script box is laid out again to match. */
  const editBeat = (i: number, part: Partial<ReelSlide>) =>
    applyBeats(slides.map((s, n) => (n === i ? { ...s, ...part } : s)));
  const editKicker = (value: string) => {
    setKicker(value);
    onSpec?.({ reelKicker: value });
    resetVideo();
  };
  // The template preview: the opening scene with the headline, label and the chosen beat's strap line.
  const firstShot = lead?.image ?? (photo && !spec.composed ? photo : null);
  // The preview is redrawn once the video typefaces have arrived.
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    let live = true;
    void loadTvFonts().then(() => {
      if (live) setFontsReady(true);
    });
    return () => {
      live = false;
    };
  }, []);
  const shownBeat = Math.min(previewBeat, Math.max(0, story.texts.length - 1));
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      /* no canvas in this browser */
    }
    if (!ctx) return;
    canvas.width = w;
    canvas.height = h;
    drawReelStill(ctx, spec, firstShot, logo, story, shownBeat);
  }, [spec, firstShot, logo, story, shownBeat, w, h, fontsReady]);
  const queueId = rowId ?? rowIds?.[0];
  /**
   * Writes the beats the script is still missing, from the article or with the
   * AI tool. Lines an editor has typed are never replaced, including lines
   * typed while this runs.
   */
  const fillSlides = async (mode: "article" | "ai", quiet = false, want?: number) => {
    if (!queueId) return;
    setFilling(mode);
    try {
      const count = Math.min(
        MAX_REEL_BEATS,
        Math.max(MIN_REEL_BEATS, want ?? slidesRef.current.length),
      );
      const padded = (beats: ReelSlide[]) => [
        ...beats,
        ...Array.from({ length: Math.max(0, count - beats.length) }, () => ({
          headline: "",
          explainer: "",
        })),
      ];
      const r = await draftFn({
        data: { id: queueId, count, ai: mode === "ai", slides: padded(slidesRef.current) },
      });
      const latest = slidesRef.current;
      const mine = new Set(latest.map((s) => beatKey(s.explainer)));
      // A drafted line that says what the editor already wrote is left out.
      const added = fillMissingSlides(padded(latest), r.slides)
        .slice(latest.length)
        .filter((s) => s.explainer.trim() && !mine.has(beatKey(s.explainer)));
      const next = tidyStraps([...latest, ...added]);
      const changed = added.length > 0 || next.some((s, i) => s.headline !== latest[i]?.headline);
      if (changed) applyBeats(next);
      if (changed && !latest.length) writtenRef.current = scriptText(next);
      if (quiet) return;
      if (r.message) toast.warning(r.message);
      else if (!added.length)
        toast.info("The article has nothing more to add to this script. Write the line by hand.");
      else if (next.length < MIN_REEL_BEATS)
        toast.info("The article ran out of usable sentences: write the remaining lines by hand.");
      else
        toast.success(
          mode === "ai"
            ? "The AI tool wrote the missing lines. Check them before making the video."
            : "Script written from the article.",
        );
    } catch (e) {
      if (!quiet) toast.error((e as Error).message || "The script could not be written.");
    } finally {
      setFilling(null);
    }
  };
  /** Retells the article as a script written for video. Runs only when the editor asks: it uses AI credit. */
  const rewriteForVideo = async () => {
    if (!queueId) return;
    setConfirmRewrite(false);
    setRewriting(true);
    try {
      const r = await rewriteFn({ data: { id: queueId, length, portrait: h >= w } });
      if (!r.ok) {
        toast.warning(r.message);
        return;
      }
      editHeadline(r.headline.toUpperCase());
      if (r.label?.trim()) editKicker(r.label.trim().toUpperCase());
      const beats = tidyStraps(r.beats);
      applyBeats(beats);
      writtenRef.current = scriptText(beats);
      setPreviewBeat(0);
      toast.success(
        "Script rewritten for video. Read it through and check every fact before making the video.",
      );
    } catch (e) {
      toast.error((e as Error).message || "The script could not be rewritten.");
    } finally {
      setRewriting(false);
    }
  };
  /** A script someone has worked on is never replaced without asking. */
  const askRewrite = () => {
    if (slidesRef.current.length && script.trim() !== (writtenRef.current ?? "").trim())
      setConfirmRewrite(true);
    else void rewriteForVideo();
  };
  // A video opens with its script already written from the article, the same
  // way the still card arrives with its headline. No AI is used for this.
  const queueIdsKey = rowIds?.join(",") ?? rowId ?? "";
  useEffect(() => {
    if (!queueIdsKey) return;
    let cancelled = false;
    void listVideosFn({ data: { ids: queueIdsKey.split(",") } })
      .then((r) => {
        if (cancelled) return;
        const first = r.rows[0];
        const saved = first?.card_spec as CardSpec | null;
        if (saved?.videoUrl) {
          setVideo({ url: saved.videoUrl, ext: /\.webm/i.test(saved.videoUrl) ? "webm" : "mp4" });
          setPosterUrl(saved.videoPosterUrl);
          setAttached(true);
          setSavedIds(r.rows.map((row) => row.id));
          setCleared(r.rows.every((row) => row.approval_state === "approved"));
          setOutcomes(r.rows);
          const savedHeadline = saved.reelHeadline?.trim() || headlineRef.current;
          if (saved.reelHeadline?.trim()) setHeadline(savedHeadline);
          if (saved.reelKicker?.trim()) setKicker(saved.reelKicker.trim());
          if (saved.reelSlides?.length) {
            const beats = startingBeats(saved.reelSlides);
            setSlides(beats);
            setScript(scriptText(beats));
            slidesRef.current = beats;
            setBroll(
              Array.from(
                {
                  length:
                    sceneCount(
                      saved.reelPhotos ?? spec.reelPhotos,
                      saved.reelClips ?? spec.reelClips,
                    ) - 1,
                },
                () => null,
              ),
            );
          }
          restorePhotos(saved.reelPhotos ?? spec.reelPhotos);
          restoreClips(saved.reelClips ?? spec.reelClips);
        } else if (!spec.videoUrl && slidesRef.current.length < MIN_REEL_BEATS)
          void fillSlides("article", true);
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message || "Saved videos could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueIdsKey]);
  /** A further scene: one more picture or clip for the script to run over. It does not lengthen the video. */
  const addScene = () => {
    if (broll.length + 1 >= MAX_REEL_SHOTS) return;
    const next = [...broll, null];
    setBroll(next);
    persistPhotos(next);
    resetVideo();
  };
  const removeScene = (i: number) => {
    if (broll.length + 1 <= MIN_REEL_SHOTS || i < MIN_REEL_SHOTS) return;
    const removed = broll[i - 1];
    if (removed && removed.preview.startsWith("blob:")) URL.revokeObjectURL(removed.preview);
    const kept = broll.filter((_, n) => n !== i - 1);
    setBroll(kept);
    persistPhotos(kept);
    resetVideo();
  };
  const notReady = lead
    ? reelReadiness(keys)
    : spec.composed
      ? "This card is a finished image. Upload or generate the plain photograph first so the video can move it."
      : !photo
        ? "Add the main photograph first, or use a clip for shot 1."
        : reelReadiness(keys);

  const setSlot = (i: number, slot: Slot | null) => {
    const next = [...broll];
    const old = next[i];
    if (old && old.preview.startsWith("blob:")) URL.revokeObjectURL(old.preview);
    next[i] = slot;
    setBroll(next);
    persistPhotos(next);
    setVideo(null);
    setBlob(null);
    setAttached(false);
    setSavedIds([]);
    setCleared(false);
  };

  const accept = (
    i: number,
    key: string,
    image: HTMLImageElement,
    preview: string,
    label: string,
  ) => {
    if (keys.includes(key)) {
      toast.error("That picture is already in the reel. Use a different one.");
      return false;
    }
    if (!sharpEnough(image.naturalWidth, image.naturalHeight)) {
      toast.error(
        `Too small to stay sharp: use a picture at least ${MIN_BROLL_SIDE}px on its shortest side.`,
      );
      return false;
    }
    setSlot(i, { key, image, preview, label });
    return true;
  };

  /** Slide one's clip: set, replaced or removed, and saved with the post like any picture. */
  const setLeadClip = (slot: Slot | null) => {
    const old = leadRef.current;
    if (old && old.preview.startsWith("blob:")) URL.revokeObjectURL(old.preview);
    leadRef.current = slot;
    setLead(slot);
    persistPhotos(broll, slot);
    resetVideo();
  };

  const placeClip = (slide: number, slot: Slot) => {
    if (slide === 0) setLeadClip(slot);
    else setSlot(slide - 1, slot);
    setClipFor(null);
  };

  /** The still picture on a slide, when it has one, for the AI clip maker to animate. */
  const stillOn = (slide: number): Drawable | null => {
    if (slide === 0) return photo && !spec.composed ? photo : null;
    const slot = broll[slide - 1];
    return slot && !slot.clip ? slot.image : null;
  };

  /** Turns a slide's picture into a moving clip. Only runs when the editor asks: it uses AI credit. */
  const makeAiClip = async (slide: number) => {
    const still = stillOn(slide);
    if (!still || !queueId) return;
    setSlotBusy(slide);
    setAiProgress(0);
    try {
      const scale = Math.min(1, 1280 / Math.max(still.width, still.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(still.width * scale);
      canvas.height = Math.round(still.height * scale);
      canvas.getContext("2d")?.drawImage(still, 0, 0, canvas.width, canvas.height);
      const started = await aiStartFn({
        data: {
          image_base64: canvas.toDataURL("image/jpeg", 0.9),
          mime: "image/jpeg",
          portrait: h >= w,
        },
      });
      if (!started.jobId) throw new Error(started.error || "The AI clip could not be started.");
      // A clip takes about a minute; the editor can keep writing slides meanwhile.
      for (let tries = 0; tries < 75 && alive.current; tries += 1) {
        await new Promise((r) => setTimeout(r, 4000));
        const state = await aiCollectFn({ data: { id: queueId, job_id: started.jobId } });
        if (state.status === "failed") throw new Error(state.error);
        if (state.status === "working") {
          setAiProgress(state.progress);
          continue;
        }
        const { image, preview } = await loadRemoteClip(state.url);
        if (alive.current)
          placeClip(slide, { key: state.url, image, preview, label: "AI-made clip", clip: true });
        toast.success("The AI clip is on its slide. Play the video to check it before clearing.");
        return;
      }
      if (alive.current)
        throw new Error("The AI clip is taking too long. Try again in a few minutes.");
    } catch (e) {
      toast.error((e as Error).message || "The AI clip could not be made.");
    } finally {
      setSlotBusy(null);
      setAiProgress(null);
    }
  };

  /** Adds an editor's own footage to a slide (0 is slide one). It plays silently under the slide text. */
  const uploadClip = async (slide: number, file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_CLIP_BYTES) {
      toast.error(
        `That clip is too large: keep it under ${Math.round(MAX_CLIP_BYTES / 1024 / 1024)} MB. A few seconds of footage is enough for one slide.`,
      );
      return;
    }
    setSlotBusy(slide);
    const preview = URL.createObjectURL(file);
    try {
      const image = await loadReelClip(preview);
      let key = `file:${file.name}:${file.size}`;
      if (queueId) {
        const mime = /^video\/[a-z0-9.+-]+$/i.test(file.type)
          ? file.type.toLowerCase()
          : "application/octet-stream";
        const suffix = file.name.split(".").at(-1)?.toLowerCase();
        const extension = suffix && /^[a-z0-9]{1,10}$/.test(suffix) ? suffix : "video";
        try {
          key = (
            await clipFn({
              data: { id: queueId, data_base64: await readDataUrl(file), mime, extension },
            })
          ).url;
        } catch {
          toast.warning(
            "This clip could not be stored, so it will only last while this editor is open.",
          );
        }
      }
      placeClip(slide, { key, image, preview, label: file.name, clip: true });
    } catch (e) {
      URL.revokeObjectURL(preview);
      toast.error((e as Error).message || "The clip could not be added.");
    } finally {
      setSlotBusy(null);
    }
  };

  // The editor's Video clip tab uploads through the same path as the shot tiles.
  const clipActions = useRef({
    upload: uploadClip,
    remove: (shot: number) => {
      if (shot === 0) setLeadClip(null);
      else setSlot(shot - 1, null);
    },
  });
  clipActions.current = {
    upload: uploadClip,
    remove: (shot: number) => {
      if (shot === 0) setLeadClip(null);
      else setSlot(shot - 1, null);
    },
  };
  const clipShots = [Boolean(lead), ...broll.map((s) => Boolean(s?.clip))].join(",");
  useEffect(() => {
    onClipTools?.({
      shots: clipShots.split(",").map((v) => v === "true"),
      busy: slotBusy !== null,
      upload: (shot, file) => {
        void clipActions.current.upload(shot, file);
      },
      remove: (shot) => clipActions.current.remove(shot),
    });
  }, [onClipTools, clipShots, slotBusy]);
  useEffect(() => () => onClipTools?.(null), [onClipTools]);

  const upload = async (i: number, file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choose a picture file.");
      return;
    }
    setSlotBusy(i + 1);
    try {
      const preview = URL.createObjectURL(file);
      const image = await loadImage(preview);
      let key = `file:${file.name}:${file.size}`;
      // Stored with the post so the picture is still there when the editor reopens.
      if (queueId && sharpEnough(image.naturalWidth, image.naturalHeight) && !keys.includes(key)) {
        try {
          key = (await imageFn({ data: { id: queueId, data_base64: await readDataUrl(file) } }))
            .url;
        } catch {
          toast.warning(
            "This picture could not be stored, so it will only last while this editor is open.",
          );
        }
      }
      if (!accept(i, key, image, preview, file.name)) URL.revokeObjectURL(preview);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSlotBusy(null);
    }
  };

  /** Which beat is being read while a scene (0 is shot one) is on screen. */
  const shotBeat = (scene: number) => {
    const spokenEnd =
      plan.words.flat().reduce((a, word) => Math.max(a, word.endMs), 0) || plan.durationMs;
    return sceneBeat(plan.beatStarts, spokenEnd, scene, broll.length + 1);
  };
  const generate = async (i: number) => {
    const id = rowId ?? rowIds?.[0];
    if (!id) return;
    setSlotBusy(i + 1);
    try {
      // The picture is briefed on the beat being read while this scene is on screen, so it shows that moment of the story.
      const told = slidesRef.current.filter((s) => s.explainer.trim());
      const direction = sceneDirection({
        scene: i + 1,
        scenes: broll.length + 1,
        headline: headlineRef.current,
        beat: told[shotBeat(i + 1)],
      });
      const r = await photoFn({ data: { id, force: true, direction } });
      if (!r.url) {
        toast.warning(r.message || "No picture was generated. Upload one instead.");
        return;
      }
      const { image, preview } = await loadRemote(r.url);
      if (!accept(i, r.url, image, preview, "Generated picture")) URL.revokeObjectURL(preview);
    } catch (e) {
      toast.error((e as Error).message || "The picture could not be generated.");
    } finally {
      setSlotBusy(null);
    }
  };

  const make = async () => {
    const first = lead?.image ?? photo;
    if (notReady || scriptIssue || !first) return;
    setBusy(true);
    setError(null);
    setProgress(0);
    try {
      const extra = broll.flatMap((s) => (s ? [s.image] : []));
      if (extra.length !== broll.length)
        throw new Error("Add every scene's picture or clip before recording.");
      const shots = [first, ...extra];
      stopListening();
      const narration = voiceOn ? await ensureNarration() : null;
      const tooLong = reelLengthIssue(planReel(story.texts, shots.length, narration).durationMs);
      if (tooLong) throw new Error(tooLong);
      const poster = await renderReelPoster(spec, shots, logo, story);
      const {
        blob: b,
        ext,
        mime,
        durationMs,
      } = await renderMotionReel(spec, shots, logo, setProgress, story, narration, {
        captions: captionsOn,
      });
      const seconds = Math.round(durationMs / 1000);
      setBlob({ b, mime, poster, seconds });
      setAttached(false);
      setPosterUrl(URL.createObjectURL(poster));
      setVideo({ url: URL.createObjectURL(b), ext });
      if (rowIds?.length) await saveVideo(b, mime, poster, seconds);
    } catch (e) {
      setError((e as Error).message || "Video could not be made in this browser.");
    } finally {
      setBusy(false);
    }
  };

  const saveVideo = async (b: Blob, mime: string, poster: Blob, seconds: number) => {
    if (!rowIds?.length) return;
    setAttaching(true);
    try {
      const kind = mime.includes("mp4") ? "video/mp4" : "video/webm";
      // The file goes straight to storage, so a five-minute video is not limited by the size of a request.
      let sent: { video_path: string } | { data_base64: string } | null = null;
      try {
        const { auth } = await import("@/lib/firebase/client");
        await auth.authStateReady();
        const user = auth.currentUser;
        if (user) {
          const path = `${user.uid}/social/${rowIds[0]}/reel-${Date.now()}.${kind === "video/mp4" ? "mp4" : "webm"}`;
          const { uploadToFirebaseStorage } = await import("@/lib/firebase/storage");
          await uploadToFirebaseStorage(path, b, kind);
          sent = { video_path: path };
        }
      } catch {
        /* fall back below */
      }
      if (!sent) {
        if (b.size > 14_000_000)
          throw new Error(
            "The video could not be uploaded. Check your connection and press Save again.",
          );
        sent = {
          data_base64: await new Promise<string>((res, rej) => {
            const fr = new FileReader();
            fr.onload = () => res(String(fr.result));
            fr.onerror = () => rej(fr.error);
            fr.readAsDataURL(b);
          }),
        };
      }
      const posterData: string = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result));
        fr.onerror = () => rej(fr.error);
        fr.readAsDataURL(poster);
      });
      const saved = await attachFn({
        data: {
          ids: rowIds,
          ...sent,
          poster_base64: posterData,
          mime: kind,
          slides,
          card_spec: {
            ...spec,
            reelHeadline: headline,
            reelKicker: kicker,
            videoSeconds: seconds,
          } as unknown as Record<string, unknown>,
        },
      });
      setVideo({ url: saved.url, ext: mime.includes("mp4") ? "mp4" : "webm" });
      setPosterUrl(saved.posterUrl ?? undefined);
      setSavedIds(saved.ids);
      setAttached(true);
      setCleared(false);
      setOutcomes([]);
      toast.success("Video saved separately. Ready for manual clearance.");
    } catch (e) {
      setError((e as Error).message || "Could not save the video. Download it or retry saving.");
    } finally {
      setAttaching(false);
    }
  };
  const recover = async () => {
    setAttaching(true);
    setError(null);
    try {
      const result = await recoverFn({ data: { ids: queueIdsKey.split(",") } });
      setSavedIds(result.ids);
      setAttached(true);
      setCleared(false);
      toast.success("Saved reel recovered as an independent video.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAttaching(false);
    }
  };
  const clear = async () => {
    setAttaching(true);
    try {
      await clearFn({ data: { ids: savedIds } });
      setCleared(true);
      toast.success("Video cleared.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAttaching(false);
    }
  };
  const publish = async () => {
    setPublishing(true);
    setError(null);
    try {
      const result = await publishFn({ data: { ids: savedIds } });
      setOutcomes(result.rows);
      const failed = result.rows.filter(
        (row) => !["published", "sent", "scheduled"].includes(row.status),
      );
      if (failed.length)
        setError(
          failed.map((row) => `${row.platform}: ${row.last_error || row.status}`).join("; "),
        );
      else toast.success("Buffer accepted the video posts.");
    } catch (e) {
      setError((e as Error).message || "The saved video could not be published.");
    } finally {
      setPublishing(false);
    }
  };

  const thumbW = Math.floor((previewW - 16) / 3);
  const thumbH = Math.round((thumbW * h) / w);

  const downloadVideo = async () => {
    if (!video) return;
    try {
      const response = await fetch(video.url);
      if (!response.ok) throw new Error("The saved video could not be downloaded.");
      const href = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = href;
      link.download = `mwenendo-reel.${video.ext}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-border bg-surface p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-semibold">
          Story video ({w}×{h}, {lengthKnown ? "" : "about "}
          {reelLengthLabel(plan.durationMs)}, {broll.length + 1} scenes)
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !logo || Boolean(notReady) || Boolean(scriptIssue)}
          onClick={() => void make()}
        >
          {busy ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Film className="mr-1.5 h-3.5 w-3.5" />
          )}
          {busy
            ? `Recording ${Math.round(progress * 100)}%`
            : video
              ? "Re-make video"
              : "Make video"}
        </Button>
      </div>

      <div className="space-y-1">
        <canvas
          ref={previewRef}
          role="img"
          aria-label="Template preview"
          style={{ width: previewW, height: (previewW * h) / w }}
          className="rounded-lg border border-border bg-muted"
        />
        <p className="text-[10px] text-muted-foreground">
          Template preview: the opening scene with the title and subtitle of beat {shownBeat + 1}.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <div style={{ width: thumbW }} className="space-y-1">
          <div
            style={{ height: thumbH }}
            className="relative flex flex-col items-center justify-center gap-1 overflow-hidden rounded-md border border-border bg-muted p-1 text-center text-[10px] text-muted-foreground"
          >
            {lead ? (
              <>
                <video
                  src={lead.preview}
                  muted
                  playsInline
                  preload="metadata"
                  aria-label="Shot 1 clip"
                  className="absolute inset-0 h-full w-full object-cover"
                />
                <span className="absolute left-1 top-1 rounded bg-background/90 px-1 text-[9px] font-semibold text-foreground">
                  Clip
                </span>
                <button
                  type="button"
                  aria-label="Remove shot 1 clip"
                  onClick={() => setLeadClip(null)}
                  className="absolute right-1 top-1 rounded-full bg-background/90 p-0.5 text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </>
            ) : slotBusy === 0 ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <span>{photo && !spec.composed ? "Main photograph" : "No main photograph"}</span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[10px]"
                  aria-label="Use a clip for shot 1"
                  onClick={() => setClipFor(0)}
                >
                  <Video className="mr-1 h-3 w-3" /> Use a clip
                </Button>
              </>
            )}
          </div>
          <p className="text-[10px] text-muted-foreground">
            Shot 1: {lead ? "your clip" : "the main picture"}
          </p>
        </div>
        {broll.map((slot, i) => (
          <div key={i} style={{ width: thumbW }} className="space-y-1">
            <div
              style={{ height: thumbH }}
              className="relative overflow-hidden rounded-md border border-dashed border-border bg-muted"
            >
              {slot ? (
                <>
                  {slot.clip ? (
                    <>
                      <video
                        src={slot.preview}
                        muted
                        playsInline
                        preload="metadata"
                        aria-label={`Shot ${i + 2} clip`}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute left-1 top-1 rounded bg-background/90 px-1 text-[9px] font-semibold text-foreground">
                        Clip
                      </span>
                    </>
                  ) : (
                    <>
                      <img
                        src={slot.preview}
                        alt={`Shot ${i + 2}`}
                        className="h-full w-full object-cover"
                      />
                      {slotBusy === i + 1 ? (
                        <span className="absolute inset-0 flex items-center justify-center bg-background/70">
                          <Loader2 className="h-4 w-4 animate-spin" />
                        </span>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Use a clip for shot ${i + 2}`}
                          onClick={() => setClipFor(i + 1)}
                          className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded bg-background/90 px-1 py-0.5 text-[9px] font-semibold text-foreground"
                        >
                          <Video className="h-3 w-3" /> Clip
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove shot ${i + 2}`}
                    onClick={() => setSlot(i, null)}
                    className="absolute right-1 top-1 rounded-full bg-background/90 p-0.5 text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-1 p-1">
                  {slotBusy === i + 1 ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px]"
                        onClick={() => fileRefs.current[i]?.click()}
                      >
                        <Upload className="mr-1 h-3 w-3" /> Upload
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px]"
                        disabled={!rowId && !rowIds?.length}
                        onClick={() => void generate(i)}
                      >
                        <Sparkles className="mr-1 h-3 w-3" /> Generate
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px]"
                        aria-label={`Use a clip for shot ${i + 2}`}
                        onClick={() => setClipFor(i + 1)}
                      >
                        <Video className="mr-1 h-3 w-3" /> Clip
                      </Button>
                    </>
                  )}
                </div>
              )}
              <input
                ref={(el) => {
                  fileRefs.current[i] = el;
                }}
                type="file"
                accept="image/*"
                className="hidden"
                aria-label={`Upload shot ${i + 2}`}
                onChange={(e) => {
                  void upload(i, e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>
            <p className="flex items-center justify-between gap-1 text-[10px] text-muted-foreground">
              <span>
                Shot {i + 2}:{" "}
                {story.texts.length ? `shows beat ${shotBeat(i + 1) + 1}` : "another scene"}
              </span>
              {i + 1 >= MIN_REEL_SHOTS ? (
                <button
                  type="button"
                  onClick={() => removeScene(i + 1)}
                  className="shrink-0 underline hover:text-destructive"
                >
                  Remove scene {i + 2}
                </button>
              ) : null}
            </p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={busy || broll.length + 1 >= MAX_REEL_SHOTS}
          onClick={addScene}
        >
          <Plus className="mr-1.5 h-3.5 w-3.5" /> Add scene
        </Button>
        <p className="min-w-0 flex-1 text-[10px] text-muted-foreground">
          The scenes share the video's running time equally and change on their own while the script
          is read, so adding one does not make the video longer (up to {MAX_REEL_SHOTS}).
        </p>
      </div>
      <p className="text-[10px] text-muted-foreground">
        Any shot can be a video clip instead of a still: your own footage, free library footage or
        an AI-made clip. A clip plays without its own sound under the template, and repeats if it is
        shorter than its scene.
      </p>
      {clipFor !== null ? (
        <div
          role="group"
          aria-label={`Clip for shot ${clipFor + 1}`}
          className="space-y-2 rounded-md border border-border p-2"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] font-semibold">Clip for shot {clipFor + 1}</p>
            <button
              type="button"
              aria-label="Close clip choices"
              onClick={() => setClipFor(null)}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={slotBusy !== null}
              onClick={() => clipInput.current?.click()}
            >
              <Upload className="mr-1.5 h-3.5 w-3.5" /> Upload a clip
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={slotBusy !== null || !queueId || !stillOn(clipFor)}
              onClick={() => void makeAiClip(clipFor)}
            >
              {aiProgress !== null ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              )}
              {aiProgress !== null ? `Making AI clip ${aiProgress}%` : "Make AI clip from picture"}
            </Button>
            <input
              ref={clipInput}
              type="file"
              className="hidden"
              aria-label={`Upload clip for shot ${clipFor + 1}`}
              onChange={(e) => {
                void uploadClip(clipFor, e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          <p className="text-[10px] text-muted-foreground">
            Clips up to {Math.round(MAX_CLIP_BYTES / 1024 / 1024)} MB must be playable in your
            browser; there is no minimum resolution. The AI clip turns this shot's picture into{" "}
            {AI_CLIP_SECONDS} seconds of movement: it costs about 3 AI credits each time and takes
            about a minute
            {stillOn(clipFor) ? "" : ", and needs a picture on this shot first"}.
          </p>
        </div>
      ) : null}

      <div className="space-y-2 rounded-md border border-border p-2">
        <p className="text-[12px] font-semibold">Story script</p>
        <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <label className="block space-y-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Video headline
            <Input
              aria-label="Video headline"
              className="h-8 text-[12px] uppercase"
              value={headline}
              placeholder="RUTO DEFENDS HIS FOUR-YEAR RECORD"
              onChange={(e) => editHeadline(e.target.value)}
            />
          </label>
          <label className="block space-y-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Label above it
            <Input
              aria-label="Headline label"
              className="h-8 text-[12px] uppercase"
              value={kicker}
              placeholder="STATE OF THE NATION"
              maxLength={40}
              onChange={(e) => editKicker(e.target.value)}
            />
          </label>
        </div>
        <p className="text-[10px] text-muted-foreground">
          The headline ({VIDEO_HEADLINE_MAX_WORDS} words or fewer) sits in the white box, with the
          red label above it. A beat with a title of its own shows that title in the box while it is
          read.
        </p>
        {queueId ? (
          <div className="space-y-1.5 rounded-md border border-primary/30 bg-primary/5 p-2">
            <div className="flex flex-wrap items-end gap-2">
              <label className="block space-y-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Video length
                <select
                  aria-label="Video length"
                  className="block h-8 rounded-md border border-input bg-background px-2 text-[12px] font-normal normal-case tracking-normal text-foreground"
                  value={length}
                  disabled={rewriting}
                  onChange={(e) => setLength(videoLength(e.target.value).id)}
                >
                  {VIDEO_LENGTHS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                size="sm"
                disabled={busy || filling !== null || rewriting}
                onClick={askRewrite}
              >
                {rewriting ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                )}{" "}
                {rewriting ? "Writing the script" : "Rewrite for video"}
              </Button>
            </div>
            <p className="text-[10px] text-muted-foreground">
              Retells the story for viewers instead of reading the article out: an opening hook, a
              story that builds from beat to beat, spoken language and an ending that lands, at the
              length you choose. It keeps to the article's facts and figures. This uses the AI
              writer.
            </p>
          </div>
        ) : null}
        {queueId ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || filling !== null || slides.length >= MIN_REEL_BEATS}
              onClick={() => void fillSlides("article")}
            >
              {filling === "article" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileText className="mr-1.5 h-3.5 w-3.5" />
              )}{" "}
              Write script from article
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || filling !== null || slides.length >= MIN_REEL_BEATS}
              onClick={() => void fillSlides("ai")}
            >
              {filling === "ai" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              )}{" "}
              Write missing lines with AI
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                busy ||
                filling !== null ||
                slides.length < MIN_REEL_BEATS ||
                slides.length >= MAX_REEL_BEATS
              }
              onClick={() => void fillSlides("article", false, slides.length + 1)}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add a point from the article
            </Button>
          </div>
        ) : null}
        <Textarea
          aria-label="Story script"
          rows={Math.min(24, Math.max(8, slides.length * 5))}
          className="text-[12px] leading-relaxed"
          value={script}
          placeholder={
            "BEAT 1\nTITLE: Power bills climb again\nSUBTITLE: EPRA adds a new charge from December\nSCRIPT: EPRA has added KSh 4.56 to every unit of electricity from December. The regulator says a weaker shilling and costlier fuel are behind it.\n\nBEAT 2\nTITLE: ...\nSUBTITLE: ...\nSCRIPT: ..."
          }
          onChange={(e) => editScript(e.target.value)}
        />
        <p className="text-[10px] text-muted-foreground">
          {scriptWordCount(slides)} words, {slides.length} {slides.length === 1 ? "beat" : "beats"}.
          Write or paste the script beat by beat: BEAT (or SCENE), then TITLE, SUBTITLE and SCRIPT
          lines. The narrator reads only the SCRIPT lines, which can run to a few sentences so the
          story flows. {MIN_REEL_BEATS} to {MAX_REEL_BEATS} beats and no more than{" "}
          {SCRIPT_MAX_WORDS} words. A TITLE line above the first beat sets the video headline.
          Rewrite for video replaces the whole script; the other buttons only add beats that are
          missing.
        </p>
        {slides.length ? (
          <div className="space-y-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Beats: the title and subtitle change as each beat is read
            </p>
            {slides.map((beat, i) => (
              <div
                key={i}
                role="group"
                aria-label={`Beat ${i + 1}`}
                className="space-y-1 rounded-md border border-border p-2"
              >
                <p className="text-[10px] font-semibold text-muted-foreground">Beat {i + 1}</p>
                <Input
                  aria-label={`Title ${i + 1}`}
                  className="h-7 text-[12px]"
                  value={beat.title ?? ""}
                  placeholder="Title for this beat (leave empty to keep the video headline)"
                  onFocus={() => setPreviewBeat(i)}
                  onChange={(e) => editBeat(i, { title: e.target.value })}
                />
                <Input
                  aria-label={`Subtitle ${i + 1}`}
                  className="h-7 text-[12px]"
                  value={beat.headline}
                  placeholder="Subtitle: the line under the headline box"
                  onFocus={() => setPreviewBeat(i)}
                  onChange={(e) => editBeat(i, { headline: e.target.value })}
                />
                <Textarea
                  aria-label={`Script ${i + 1}`}
                  rows={4}
                  className="min-h-0 text-[12px] leading-relaxed"
                  value={beat.explainer}
                  placeholder="What the narrator reads for this beat"
                  onFocus={() => setPreviewBeat(i)}
                  onChange={(e) => editBeat(i, { explainer: e.target.value.replace(/\n+/g, " ") })}
                />
              </div>
            ))}
            <p className="text-[10px] text-muted-foreground">
              Titles take {BEAT_TITLE_MAX_WORDS} words or fewer and subtitles {STRAP_MAX_WORDS};
              they may use the same words as the script. A missing subtitle is written for you.
              Click a beat to see it on the template above.
            </p>
          </div>
        ) : null}
      </div>

      <div className="space-y-1 rounded-md border border-border p-2">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[12px] font-semibold">
            <input
              type="checkbox"
              checked={voiceOn}
              disabled={busy}
              onChange={(e) => chooseVoice(e.target.checked, voice)}
            />
            Narrator voice
          </label>
          <select
            aria-label="Narrator voice style"
            className="h-8 rounded-md border border-border bg-background px-2 text-[12px]"
            value={voice}
            disabled={!voiceOn || busy}
            onChange={(e) => {
              if (isReelVoice(e.target.value)) chooseVoice(voiceOn, e.target.value);
            }}
          >
            {REEL_VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="outline"
            disabled={!voiceOn || busy || voiceBusy || !slides.length}
            onClick={() => void listen()}
          >
            {voiceBusy ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : listening ? (
              <Square className="mr-1.5 h-3.5 w-3.5" />
            ) : (
              <Volume2 className="mr-1.5 h-3.5 w-3.5" />
            )}
            {listening ? "Stop" : "Listen"}
          </Button>
          <label className="flex items-center gap-1.5 text-[12px] font-semibold">
            <input
              type="checkbox"
              checked={captionsOn}
              disabled={busy}
              onChange={(e) => chooseVoice(voiceOn, voice, e.target.checked)}
            />
            Captions
          </label>
        </div>
        <p className="text-[10px] text-muted-foreground">
          {voiceOn
            ? "The narrator reads the whole script in one take (uses AI credit). The video runs until the script has been read, plus a one-second pause, and never shorter than 21 seconds."
            : "The video will be made without sound, paced for reading."}
          {captionsOn
            ? " Captions show the script at the top, word by word" +
              (voiceOn ? " with the voice." : ".")
            : " Without captions the script is heard but not shown."}
        </p>
      </div>

      {notReady ? <p className="text-[11px] text-muted-foreground">{notReady}</p> : null}
      {scriptIssue ? (
        <p role="alert" className="text-[11px] text-destructive">
          {scriptIssue}
        </p>
      ) : null}
      {error ? <p className="text-[11px] text-destructive">{error}</p> : null}
      {video ? (
        <>
          <ReelVideoPreview
            src={video.url}
            poster={posterUrl}
            style={{ width: previewW, height: (previewW * h) / w }}
            className="rounded-lg border border-border"
          />
          <Button size="sm" asChild>
            <a
              href={video.url}
              download={`mwenendo-reel.${video.ext}`}
              onClick={(event) => {
                event.preventDefault();
                void downloadVideo();
              }}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" /> Download video
            </a>
          </Button>
          {rowIds?.length && !attached ? (
            <Button
              size="sm"
              variant="outline"
              disabled={attaching || !blob}
              onClick={() => {
                if (blob) void saveVideo(blob.b, blob.mime, blob.poster, blob.seconds);
              }}
              className="ml-2"
            >
              {attaching ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="mr-1.5 h-3.5 w-3.5" />
              )}{" "}
              Save video
            </Button>
          ) : null}
          {spec.videoUrl && savedIds.length === 0 && !blob ? (
            <Button size="sm" variant="outline" disabled={attaching} onClick={() => void recover()}>
              <Save className="mr-1.5 h-3.5 w-3.5" />
              Recover saved video
            </Button>
          ) : null}
          {savedIds.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={attaching || cleared}
                onClick={() => void clear()}
              >
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                {cleared ? "Video cleared" : "Clear video"}
              </Button>
              <Button
                size="sm"
                disabled={
                  !cleared ||
                  publishing ||
                  (outcomes.every((r) => ["published", "sent", "scheduled"].includes(r.status)) &&
                    outcomes.length > 0)
                }
                onClick={() => void publish()}
              >
                <Send className="mr-1.5 h-3.5 w-3.5" />
                Publish video now
              </Button>
            </div>
          ) : null}
          {outcomes.map((outcome) => (
            <p key={outcome.platform} className="text-xs text-muted-foreground">
              {outcome.platform}: {outcome.status}
              {outcome.permalink ? (
                <a
                  href={outcome.permalink}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-2 text-primary"
                >
                  View post
                </a>
              ) : null}
            </p>
          ))}
        </>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          The video keeps the size of the picture and uses the TV template: the headline stays up
          while the scenes, the strap line and the captions move with the script.
        </p>
      )}
      <AlertDialog open={confirmRewrite} onOpenChange={setConfirmRewrite}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the current script?</AlertDialogTitle>
            <AlertDialogDescription>
              A new script written for video will take the place of everything in the script box,
              including the beat titles, subtitles and the video headline. Pictures and clips stay
              where they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep my script</AlertDialogCancel>
            <AlertDialogAction onClick={() => void rewriteForVideo()}>
              Replace script
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
