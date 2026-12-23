// The podcast studio: one screen to set an episode's topic, cast it, write the
// conversation and make the video. Voices and the written conversation are
// only made when the editor presses for them.
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Camera,
  CheckCircle2,
  Clapperboard,
  Download,
  Loader2,
  Mic,
  Pencil,
  Play,
  Plus,
  Save,
  Search,
  Send,
  Smile,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserPlus,
  Video,
  Volume2,
  X,
} from "lucide-react";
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
import { MWENENDO_LOGO_URL } from "@/components/brand/MwenendoLogo";
import { displayNewsMediaUrl, newsMediaDownloadUrl } from "@/lib/newsroom/media-url";
import { REEL_VOICES, narrationText, type ReelVoice } from "@/lib/newsroom/reel-narration";
import { loadTvFonts } from "@/lib/newsroom/reel-template";
import { loadReelClip, reelLengthLabel } from "@/lib/newsroom/card-motion";
import {
  MAX_PODCAST_SPEAKERS,
  PODCAST_FORMATS,
  PODCAST_LENGTHS,
  PODCAST_SEATS,
  PODCAST_SHAPES,
  castIssue,
  conversationIssues,
  parsePodcastScript,
  podcastFormat,
  podcastLength,
  podcastReadiness,
  podcastSeconds,
  podcastShape,
  podcastWordCount,
  seatLabel,
  turnDelivery,
  turnGapMs,
  type PodcastSeat,
  type PodcastSpeaker,
} from "@/lib/newsroom/podcast-script";
import {
  PODCAST_TITLE_MAX_WORDS,
  punchyLength,
  quickPodcastTitle,
} from "@/lib/newsroom/podcast-title";
import { joinConversation } from "@/lib/newsroom/podcast-voice";
import {
  drawPodcastAt,
  drawPodcastCoverFor,
  podcastPlan,
  renderPodcast,
  renderPodcastPoster,
  seekPodcastTalk,
  type PodcastScene,
} from "@/lib/newsroom/podcast-render";
import { PODCAST_CAMERAS, podcastCamera } from "@/lib/newsroom/podcast-camera";
import { podcastOutstanding } from "@/lib/newsroom/podcast-social";
import {
  clearPodcastEpisode,
  deletePodcastCharacter,
  draftPodcastScript,
  publishPodcastEpisode,
  rewritePodcastTitle,
  savePodcastCharacter,
  savePodcastEpisode,
  savePodcastVideo,
  searchPodcastStories,
  setPodcastPortrait,
  voicePodcastTurns,
  type PodcastCharacter,
  type PodcastEpisode,
} from "@/lib/newsroom/podcast.functions";
import {
  checkPodcastListenClip,
  checkPodcastPresenterClip,
  listPodcastListenClips,
  preparePodcastPresenter,
  startPodcastListenClip,
  startPodcastPresenterClip,
} from "@/lib/newsroom/podcast-presenter.functions";
import { ReelVideoPreview } from "./ReelVideoPreview";
import podcastBackdropUrl from "@/assets/studio-podcast.jpg";

type Drawable = HTMLImageElement;
type Story = { id: string; title: string; publishedAt: string | null };

function loadPicture(src: string): Promise<Drawable | null> {
  return new Promise((resolve) => {
    const img = new Image();
    // Stored pictures are served through a redirect to another address, so every picture is asked for in a way that leaves the studio picture exportable.
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Puts a profile picture in the editor's own folder and returns where it is kept. */
async function uploadPortrait(file: File): Promise<string> {
  const ext =
    file.type === "image/png"
      ? "png"
      : file.type === "image/webp"
        ? "webp"
        : file.type === "image/jpeg"
          ? "jpg"
          : null;
  if (!ext) throw new Error("Use a JPEG, PNG or WebP picture.");
  if (file.size > 6_000_000)
    throw new Error("That picture is larger than 6 MB. Use a smaller one.");
  const { auth } = await import("@/lib/firebase/client");
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error("You are signed out. Sign in again.");
  const path = `${user.uid}/podcast/portraits/p-${Date.now()}.${ext}`;
  const { uploadToFirebaseStorage } = await import("@/lib/firebase/storage");
  try {
    await uploadToFirebaseStorage(path, file, file.type);
  } catch {
    throw new Error("The picture could not be uploaded. Check your connection and try again.");
  }
  return path;
}

/** Fetches a finished presenter clip into the page, so drawing it never trips the browser's cross-site guard. It plays once, in step with the turn. */
async function loadTalk(url: string): Promise<HTMLVideoElement> {
  const res = await fetch(displayNewsMediaUrl(url));
  if (!res.ok)
    throw new Error("A presenter clip could not be loaded. Animate the presenters again.");
  const clip = await loadReelClip(URL.createObjectURL(await res.blob()));
  clip.loop = false;
  return clip;
}

/** How many presenter clips D-ID makes at once. */
const PRESENTER_BATCH = 3;
const PRESENTER_POLL_MS = 4000;
const PRESENTER_WAIT_MS = 6 * 60_000;
/** Where the editor's last camera choice is remembered on this device. */
const CAMERA_KEY = "mwenendo.podcast.camera";

const firstFree = (taken: ReelVoice[]): ReelVoice =>
  REEL_VOICES.find((v) => !taken.includes(v.id))?.id ?? "onyx";

const BLANK_CHARACTER = {
  id: null,
  name: "",
  title: "",
  seat: "guest" as PodcastSeat,
  voice: "coral" as ReelVoice,
  file: null,
};

/** Where a made episode stands: waiting for clearance, cleared, or published. */
type Stage = "ready" | "cleared" | "published";

export function PodcastStudio({
  episode,
  characters: savedCharacters,
  onClose,
  onChanged,
  onEpisode,
}: {
  episode: PodcastEpisode | null;
  characters: PodcastCharacter[];
  onClose: () => void;
  onChanged: () => void;
  /** Tells the queue which episode the studio is working on, so it can show that episode when the studio closes. */
  onEpisode?: (id: string) => void;
}) {
  const clearFn = useServerFn(clearPodcastEpisode);
  const publishFn = useServerFn(publishPodcastEpisode);
  const saveEpisodeFn = useServerFn(savePodcastEpisode);
  const saveCharacterFn = useServerFn(savePodcastCharacter);
  const deleteCharacterFn = useServerFn(deletePodcastCharacter);
  const draftFn = useServerFn(draftPodcastScript);
  const voiceFn = useServerFn(voicePodcastTurns);
  const saveVideoFn = useServerFn(savePodcastVideo);
  const searchFn = useServerFn(searchPodcastStories);
  const titleFn = useServerFn(rewritePodcastTitle);
  const portraitFn = useServerFn(setPodcastPortrait);
  const prepareFn = useServerFn(preparePodcastPresenter);
  const startClipFn = useServerFn(startPodcastPresenterClip);
  const checkClipFn = useServerFn(checkPodcastPresenterClip);
  const listListenFn = useServerFn(listPodcastListenClips);
  const startListenFn = useServerFn(startPodcastListenClip);
  const checkListenFn = useServerFn(checkPodcastListenClip);

  const [episodeId, setEpisodeId] = useState<string | null>(episode?.id ?? null);
  const [source, setSource] = useState<"story" | "topic">(
    episode && !episode.postId ? "topic" : "story",
  );
  const [postId, setPostId] = useState<string | null>(episode?.postId ?? null);
  const [storyTitle, setStoryTitle] = useState(episode?.storyTitle ?? "");
  const [title, setTitle] = useState(episode?.title ?? "");
  const [notes, setNotes] = useState(episode?.topicNotes ?? "");
  const [format, setFormat] = useState(podcastFormat(episode?.format).id);
  const [shape, setShape] = useState(podcastShape(episode?.shape).id);
  const [length, setLength] = useState(podcastLength(episode?.length).id);
  const [speakers, setSpeakers] = useState<PodcastSpeaker[]>(episode?.speakers ?? []);
  // Keep successful profile saves visible until the queue's refreshed read arrives.
  const [characterVoices, setCharacterVoices] = useState<Record<string, ReelVoice>>({});
  const characters = savedCharacters.map((c) => ({
    ...c,
    voice: characterVoices[c.id] ?? c.voice,
  }));
  const [script, setScript] = useState(episode?.script ?? "");
  const [captions, setCaptions] = useState(true);
  const [camera, setCamera] = useState(podcastCamera(null).id);
  useEffect(() => {
    try {
      setCamera(podcastCamera(window.localStorage.getItem(CAMERA_KEY)).id);
    } catch {
      /* the choice simply starts at everyone side by side */
    }
  }, []);
  const chooseCamera = (id: string) => {
    const next = podcastCamera(id).id;
    setCamera(next);
    try {
      window.localStorage.setItem(CAMERA_KEY, next);
    } catch {
      /* not remembered on this device */
    }
  };
  const [video, setVideo] = useState<{
    url: string;
    stored: string;
    poster: string | null;
    seconds: number | null;
  } | null>(
    episode?.videoUrl
      ? {
          url: displayNewsMediaUrl(episode.videoUrl),
          stored: episode.videoUrl,
          poster: episode.posterUrl ? displayNewsMediaUrl(episode.posterUrl) : null,
          seconds: episode.seconds,
        }
      : null,
  );
  const [stage, setStage] = useState<Stage>(
    episode?.status === "published" ? "published" : episode?.cleared ? "cleared" : "ready",
  );
  useEffect(() => {
    if (episodeId)
      onEpisode?.(episodeId); /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [episodeId]);

  const [query, setQuery] = useState("");
  const [stories, setStories] = useState<Story[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<
    | null
    | "save"
    | "write"
    | "title"
    | "voices"
    | "presenters"
    | "video"
    | "upload"
    | "clear"
    | "publish"
  >(null);
  const [titleOptions, setTitleOptions] = useState<string[]>([]);
  const [photoBusy, setPhotoBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draftCharacter, setDraftCharacter] = useState<{
    id: string | null;
    name: string;
    title: string;
    seat: PodcastSeat;
    voice: ReelVoice;
    file: File | null;
  }>(BLANK_CHARACTER);

  const [logo, setLogo] = useState<Drawable | null>(null);
  const [portraits, setPortraits] = useState<Record<string, Drawable | null>>({});
  const [fontsReady, setFontsReady] = useState(false);
  const [backdrop, setBackdrop] = useState<Drawable | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const coverRef = useRef<HTMLCanvasElement | null>(null);
  const [moving, setMoving] = useState(false);
  const voiceCache = useRef(new Map<string, AudioBuffer>());
  // Each turn's own recording, kept beside the joined one: D-ID animates a speaker from the recording of their turn.
  const turnAudio = useRef(new WeakMap<AudioBuffer, Array<{ b64: string; seconds: number }>>());
  // Lip-synced clips of speakers saying their turns, kept while the studio is open.
  const [talks, setTalks] = useState<Record<string, HTMLVideoElement>>({});
  // Each speaker's listening clip from the shared library, by photo; null once the library has been asked and has none.
  const [listens, setListens] = useState<Record<string, HTMLVideoElement | null>>({});
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const player = useRef<AudioContext | null>(null);

  useEffect(() => {
    void loadPicture(MWENENDO_LOGO_URL).then(setLogo);
    void loadPicture(podcastBackdropUrl).then(setBackdrop);
    void loadTvFonts().then(() => setFontsReady(true));
  }, []);
  useEffect(
    () => () => {
      void player.current?.close();
    },
    [],
  );

  // Portraits are loaded once per picture and kept while the studio is open.
  const portraitKey = speakers.map((s) => s.portraitUrl ?? "").join("|");
  useEffect(() => {
    let live = true;
    for (const url of new Set(
      speakers.map((s) => s.portraitUrl).filter((u): u is string => Boolean(u)),
    )) {
      if (url in portraits) continue;
      void loadPicture(displayNewsMediaUrl(url)).then((img) => {
        if (live) setPortraits((p) => ({ ...p, [url]: img }));
      });
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portraitKey]);

  // Listening clips already in the library are picked up as soon as a photo is on the episode; this costs nothing.
  useEffect(() => {
    const wanted = [
      ...new Set(speakers.map((s) => s.portraitUrl).filter((u): u is string => Boolean(u))),
    ].filter((u) => !(u in listens));
    if (!wanted.length) return;
    let live = true;
    void (async () => {
      try {
        const { clips } = await listListenFn({ data: { portrait_urls: wanted } });
        const loaded = await Promise.all(
          clips.map(
            async (c) => [c.portraitUrl, await loadTalk(c.videoUrl).catch(() => null)] as const,
          ),
        );
        if (live)
          setListens((held) => ({
            ...Object.fromEntries(wanted.map((u) => [u, null])),
            ...held,
            ...Object.fromEntries(loaded),
          }));
      } catch {
        /* the photos keep their in-app movement */
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portraitKey]);

  const runSearch = async (q: string) => {
    setSearching(true);
    try {
      setStories((await searchFn({ data: { q } })).stories);
    } catch {
      setStories([]);
    } finally {
      setSearching(false);
    }
  };
  useEffect(() => {
    if (source === "story" && !postId)
      void runSearch(""); /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [source, postId]);

  const parsed = useMemo(() => parsePodcastScript(script, speakers), [script, speakers]);
  const cast = castIssue(speakers, format);
  const topicIssue =
    title.trim().length < 3
      ? "Give the episode a title."
      : source === "story" && !postId
        ? "Choose the story this episode is about, or switch to your own topic."
        : null;
  const scriptIssue = script.trim() ? podcastReadiness(speakers, format, script) : cast;
  const advice = useMemo(
    () =>
      parsed.turns.length && !scriptIssue
        ? conversationIssues(parsed.turns, speakers, "", podcastLength(length)).slice(0, 2)
        : [],
    [parsed.turns, speakers, length, scriptIssue],
  );
  const size = podcastShape(shape);
  // A clip belongs to one speaker's photo and voice saying one line; change any of them and it no longer fits.
  const talkKeys = useMemo(
    () =>
      parsed.turns.map((t, i) => {
        const s = speakers[t.speaker];
        return s?.portraitUrl
          ? JSON.stringify([
              s.portraitUrl,
              s.voice,
              s.seat,
              t.text,
              t.tone ?? "",
              turnDelivery(parsed.turns, i, speakers),
            ])
          : null;
      }),
    [parsed.turns, speakers],
  );
  const animated = talkKeys.filter((k) => k && talks[k]).length;

  const scene: PodcastScene = useMemo(
    () => ({
      shape,
      format,
      title: title.trim() || "Episode title",
      speakers,
      portraits: speakers.map((s) => (s.portraitUrl ? (portraits[s.portraitUrl] ?? null) : null)),
      turns: parsed.turns,
      logo,
      backdrop,
      talks: talkKeys.map((k) => (k ? (talks[k] ?? null) : null)),
      listens: speakers.map((s) => (s.portraitUrl ? (listens[s.portraitUrl] ?? null) : null)),
      camera,
    }),
    [
      shape,
      format,
      title,
      speakers,
      portraits,
      parsed.turns,
      logo,
      backdrop,
      talkKeys,
      talks,
      listens,
      camera,
    ],
  );
  const withPhoto = [
    ...new Set(speakers.map((s) => s.portraitUrl).filter((u): u is string => Boolean(u))),
  ];
  const lively = withPhoto.filter((u) => listens[u]).length;

  // The still shows the studio as the episode opens.
  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const plan = podcastPlan(
      scene.turns.length ? scene.turns : [{ speaker: 0, text: "", cutIn: false }],
    );
    if (!moving) {
      drawPodcastAt(ctx, scene, plan, null, 0, false);
      return;
    }
    // Plays the episode's movement without sound, round and round, until the editor stops it.
    const began = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const at = (now - began) % plan.durationMs;
      void seekPodcastTalk(scene, plan, at);
      drawPodcastAt(ctx, scene, plan, null, at, false, true);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [scene, fontsReady, size.w, size.h, moving, video]);

  // The cover readers see before the episode plays.
  useEffect(() => {
    const ctx = coverRef.current?.getContext("2d");
    if (ctx) drawPodcastCoverFor(ctx, scene);
  }, [scene, fontsReady, size.w, size.h]);

  const payload = () => ({
    post_id: source === "story" ? postId : null,
    title: title.trim(),
    topic_notes: notes,
    format,
    shape,
    length,
    speakers,
  });

  /** Saves what is on screen. An episode changed since its video was made goes back to production, and its video and clearance go with it. */
  const store = async (
    quiet: boolean,
  ): Promise<{ id: string; status: "draft" | "ready" } | null> => {
    if (topicIssue) {
      setError(topicIssue);
      return null;
    }
    setBusy("save");
    setError(null);
    try {
      const saved = await saveEpisodeFn({
        data: { ...(episodeId ? { id: episodeId } : {}), ...payload(), script },
      });
      setEpisodeId(saved.id);
      if (saved.status === "draft") {
        setVideo(null);
        setStage("ready");
      }
      onChanged();
      if (!quiet) toast.success("Episode saved.");
      return saved;
    } catch (e) {
      setError((e as Error).message || "The episode could not be saved.");
      return null;
    } finally {
      setBusy(null);
    }
  };
  const saveDraft = async (quiet = false): Promise<string | null> =>
    (await store(quiet))?.id ?? null;

  /** The video on screen, saved and still matching the episode; null with the reason shown when it does not. */
  const madeEpisode = async (): Promise<string | null> => {
    if (!video) {
      setError("Make the episode first.");
      return null;
    }
    const saved = await store(true);
    if (!saved) return null;
    if (saved.status !== "ready") {
      setError(
        "The episode was changed after its video was made. Make the episode again, then clear it.",
      );
      return null;
    }
    return saved.id;
  };

  /** Clears the made episode for Mwenendo TV and the social pages. Nothing goes out until Publish now. */
  const clearEpisode = async () => {
    const id = await madeEpisode();
    if (!id) return;
    setBusy("clear");
    setError(null);
    try {
      await clearFn({ data: { id } });
      setStage("cleared");
      onChanged();
      toast.success("Episode cleared. Press Publish now to send it out.");
    } catch (e) {
      setError((e as Error).message || "The episode could not be cleared.");
    } finally {
      setBusy(null);
    }
  };

  /** Publish now: puts the cleared episode on Mwenendo TV and sends it to the social pages and YouTube. */
  const publishEpisode = async () => {
    const id = await madeEpisode();
    if (!id) return;
    setBusy("publish");
    setError(null);
    try {
      const r = await publishFn({ data: { id } });
      setStage("published");
      onChanged();
      const missed = podcastOutstanding(r.pages);
      if (missed.length)
        toast.warning(
          `Episode is on Mwenendo TV. Not sent to ${missed.map((p) => p.label).join(", ")}: ${missed[0]?.error ?? "the page did not accept it"}`,
        );
      else
        toast.success(
          r.pages.length
            ? `Episode published on Mwenendo TV and sent to ${r.pages.map((p) => p.label).join(", ")}.`
            : "Episode published on Mwenendo TV.",
        );
    } catch (e) {
      setError((e as Error).message || "The episode could not be published.");
    } finally {
      setBusy(null);
    }
  };

  const write = async () => {
    if (topicIssue || cast) {
      setError(topicIssue ?? cast);
      return;
    }
    if (
      script.trim() &&
      !window.confirm("Replace the script in the box with a newly written conversation?")
    )
      return;
    setBusy("write");
    setError(null);
    try {
      const { shape: _shape, ...brief } = payload();
      const result = await draftFn({ data: brief });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setScript(result.script);
      toast.success("Conversation written. Read it through before making the episode.");
    } catch (e) {
      setError((e as Error).message || "The conversation could not be written.");
    } finally {
      setBusy(null);
    }
  };

  /** Asks for short, punchy titles written from the story or notes; the editor picks one. */
  const rewriteTitle = async () => {
    if (source === "story" && !postId) {
      setError("Choose the story first, so the title can be written from it.");
      return;
    }
    setBusy("title");
    setError(null);
    try {
      const result = await titleFn({
        data: {
          post_id: source === "story" ? postId : null,
          title: source === "story" ? storyTitle : title.trim(),
          topic_notes: notes,
        },
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setTitleOptions(result.titles);
      const [best] = result.titles;
      if (best) setTitle(best);
    } catch (e) {
      setError((e as Error).message || "The title could not be written.");
    } finally {
      setBusy(null);
    }
  };

  /** Adds or changes a speaker's profile picture; the saved character gets it too, so it is there next episode. */
  const changePhoto = async (index: number, file: File | undefined) => {
    const speaker = speakers[index];
    if (!file || !speaker) return;
    setPhotoBusy(speaker.id);
    setError(null);
    try {
      const portrait_path = await uploadPortrait(file);
      // A speaker's id is their saved character's; one whose character has been removed simply keeps the photo on this episode.
      const saved = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        speaker.id,
      );
      const { portraitUrl } = await portraitFn({
        data: { portrait_path, ...(saved ? { character_id: speaker.id } : {}) },
      });
      patchSpeaker(index, { portraitUrl });
      if (saved) onChanged();
      toast.success(`Photo added for ${speaker.name}.`);
    } catch (e) {
      setError((e as Error).message || "The photo could not be added.");
    } finally {
      setPhotoBusy(null);
    }
  };

  /** Every turn read in its speaker's voice and joined into one recording; a recording already made is reused. */
  const ensureVoices = async (): Promise<AudioBuffer> => {
    const turns = parsed.turns;
    const briefs = turns.map((t, i) => ({
      seat: speakers[t.speaker]?.seat ?? "guest",
      delivery: turnDelivery(turns, i, speakers),
      ...(t.tone ? { tone: t.tone } : {}),
    }));
    const key = JSON.stringify(
      turns.map((t, i) => [speakers[t.speaker]?.voice, t.text, t.cutIn, briefs[i]]),
    );
    const cached = voiceCache.current.get(key);
    if (cached) return cached;
    const decoder = new AudioContext();
    try {
      const clips: AudioBuffer[] = [];
      const raw: string[] = [];
      for (let at = 0; at < turns.length; at += 6) {
        const part = turns.slice(at, at + 6).map((t, i) => ({
          text: narrationText(t.text),
          voice: speakers[t.speaker]?.voice ?? "onyx",
          ...briefs[at + i]!,
        }));
        const r = await voiceFn({ data: { topic: title.trim().slice(0, 200), turns: part } });
        if (r.error || r.clips.length !== part.length)
          throw new Error(r.error || "The voices could not be made.");
        raw.push(...r.clips);
        for (const clip of r.clips)
          clips.push(
            await decoder.decodeAudioData(
              Uint8Array.from(atob(clip), (c) => c.charCodeAt(0)).buffer,
            ),
          );
        setProgress(Math.min(1, (at + part.length) / turns.length));
      }
      const joined = joinConversation(
        turns.map((t) => t.text),
        clips,
        turns.map((t, i) => turnGapMs(t, turns[i - 1])),
        (channels, len, rate) => decoder.createBuffer(channels, len, rate),
      );
      voiceCache.current.set(key, joined);
      turnAudio.current.set(
        joined,
        raw.map((b64, i) => ({ b64, seconds: clips[i]?.duration ?? 0 })),
      );
      return joined;
    } finally {
      void decoder.close();
    }
  };

  const stopListening = () => {
    void player.current?.close();
    player.current = null;
    setListening(false);
  };
  const listen = async () => {
    if (listening) {
      stopListening();
      return;
    }
    if (scriptIssue || !parsed.turns.length) {
      setError(scriptIssue ?? "Write the conversation first.");
      return;
    }
    setBusy("voices");
    setError(null);
    setProgress(0);
    try {
      const clip = await ensureVoices();
      const ctx = new AudioContext();
      player.current = ctx;
      await ctx.resume();
      const src = ctx.createBufferSource();
      src.buffer = clip;
      src.connect(ctx.destination);
      src.onended = () => {
        if (player.current === ctx) stopListening();
      };
      src.start();
      setListening(true);
    } catch (e) {
      setError((e as Error).message || "The voices could not be made.");
    } finally {
      setBusy(null);
    }
  };

  /** Waits for D-ID to finish one clip and returns where it is kept. */
  const waitForClip = async (talkId: string, listeningFor?: string): Promise<string> => {
    const until = Date.now() + PRESENTER_WAIT_MS;
    while (alive.current && Date.now() < until) {
      const r = listeningFor
        ? await checkListenFn({ data: { talk_id: talkId, portrait_url: listeningFor } })
        : await checkClipFn({ data: { talk_id: talkId } });
      if (r.state === "done") return r.videoUrl;
      if (r.state === "failed") throw new Error(r.message);
      await new Promise((resolve) => setTimeout(resolve, PRESENTER_POLL_MS));
    }
    throw new Error(
      "D-ID is taking too long with a presenter clip. Animate the presenters again; clips already made are kept.",
    );
  };

  /** Has D-ID make a short clip of each speaker listening, once per photo; the clips go into the shared library and are used in every later episode. */
  const enliven = async () => {
    const todo = speakers.filter(
      (s, i) =>
        s.portraitUrl &&
        !listens[s.portraitUrl] &&
        speakers.findIndex((o) => o.portraitUrl === s.portraitUrl) === i,
    );
    if (!todo.length) {
      setError(
        withPhoto.length
          ? "Every speaker with a photo already has a listening clip."
          : "Add a photo for at least one speaker first.",
      );
      return;
    }
    if (
      !window.confirm(
        `Make a listening clip for ${todo.map((s) => s.name).join(", ")} with D-ID? Each uses about 8 seconds of the D-ID allowance, once. The clips are kept and used in every later episode.`,
      )
    )
      return;
    setBusy("presenters");
    setError(null);
    setProgress(0);
    let done = 0;
    try {
      // One at a time: a refusal (no credits, no face found) then stops before the next photo is sent.
      for (const speaker of todo) {
        const portrait = speaker.portraitUrl;
        if (!portrait || !alive.current) break;
        const prepared = await prepareFn({ data: { portrait_url: portrait } });
        if (!prepared.ok) throw new Error(`${speaker.name}: ${prepared.message}`);
        const started = await startListenFn({ data: { source_url: prepared.sourceUrl } });
        if (!started.ok) throw new Error(`${speaker.name}: ${started.message}`);
        const clip = await loadTalk(await waitForClip(started.talkId, portrait));
        if (!alive.current) return;
        setListens((held) => ({ ...held, [portrait]: clip }));
        done += 1;
        setProgress(done / todo.length);
      }
      toast.success(
        video
          ? "Listening clips made. Make the episode again to use them."
          : "Listening clips made. Make the episode to use them.",
      );
    } catch (e) {
      setError((e as Error).message || "The listening clips could not be made.");
    } finally {
      setBusy(null);
    }
  };

  /** Has D-ID make each speaker's photo talk in step with their recorded turns. Only when the editor asks: it uses D-ID credits. */
  const animate = async () => {
    const issue =
      topicIssue ?? scriptIssue ?? (!parsed.turns.length ? "Write the conversation first." : null);
    if (issue) {
      setError(issue);
      return;
    }
    const todo = parsed.turns.flatMap((t, i) => {
      const key = talkKeys[i];
      const speaker = speakers[t.speaker];
      return key && speaker?.portraitUrl && !talks[key]
        ? [{ i, key, name: speaker.name, portrait: speaker.portraitUrl }]
        : [];
    });
    if (!todo.length) {
      setError(
        talkKeys.some(Boolean)
          ? "Every turn with a photo is already animated. Make the episode to use the clips."
          : "Add a photo for at least one speaker before animating the presenters.",
      );
      return;
    }
    if (
      !window.confirm(
        `Animate ${todo.length} turn${todo.length === 1 ? "" : "s"} with D-ID? This uses credits on the D-ID account, and recording the voices uses AI credit.`,
      )
    )
      return;
    stopListening();
    setBusy("voices");
    setError(null);
    setProgress(0);
    try {
      const voice = await ensureVoices();
      const audio = turnAudio.current.get(voice);
      if (!audio)
        throw new Error(
          "The voices have to be recorded again before the presenters can be animated.",
        );
      setBusy("presenters");
      setProgress(0);
      // Each photo goes to D-ID once, however many turns its speaker has.
      const sources = new Map<string, Promise<string>>();
      const sourceFor = (item: (typeof todo)[number]) => {
        let source = sources.get(item.portrait);
        if (!source) {
          source = prepareFn({ data: { portrait_url: item.portrait } }).then((r) => {
            if (!r.ok) throw new Error(`${item.name}: ${r.message}`);
            return r.sourceUrl;
          });
          sources.set(item.portrait, source);
        }
        return source;
      };
      let next = 0;
      let done = 0;
      let failed: Error | null = null;
      const worker = async () => {
        while (!failed && alive.current) {
          const item = todo[next++];
          if (!item) return;
          try {
            const recording = audio[item.i];
            if (!recording)
              throw new Error(
                "The voices have to be recorded again before the presenters can be animated.",
              );
            const started = await startClipFn({
              data: {
                source_url: await sourceFor(item),
                audio_base64: recording.b64,
                seconds: Math.max(0.2, recording.seconds),
              },
            });
            if (!started.ok) throw new Error(started.message);
            const clip = await loadTalk(await waitForClip(started.talkId));
            if (!alive.current) return;
            setTalks((held) => ({ ...held, [item.key]: clip }));
            done += 1;
            setProgress(done / todo.length);
          } catch (e) {
            failed = e instanceof Error ? e : new Error("The presenters could not be animated.");
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(PRESENTER_BATCH, todo.length) }, worker));
      if (failed) throw failed;
      toast.success(
        video
          ? "Presenters animated. Make the episode again to use them."
          : "Presenters animated. Make the episode to use them.",
      );
    } catch (e) {
      setError((e as Error).message || "The presenters could not be animated.");
    } finally {
      setBusy(null);
    }
  };

  const make = async () => {
    const issue =
      topicIssue ?? scriptIssue ?? (!parsed.turns.length ? "Write the conversation first." : null);
    if (issue) {
      setError(issue);
      return;
    }
    stopListening();
    const id = await saveDraft(true);
    if (!id) return;
    setError(null);
    setProgress(0);
    try {
      setBusy("voices");
      const voice = await ensureVoices();
      setBusy("video");
      setProgress(0);
      const poster = await renderPodcastPoster(scene);
      const made = await renderPodcast(scene, voice, setProgress, { captions });
      const seconds = Math.round(made.durationMs / 1000);
      setBusy("upload");
      const { auth } = await import("@/lib/firebase/client");
      await auth.authStateReady();
      const user = auth.currentUser;
      if (!user)
        throw new Error("You are signed out. Sign in again and make the episode once more.");
      const path = `${user.uid}/podcast/${id}/episode-${Date.now()}.${made.ext}`;
      const { uploadToFirebaseStorage } = await import("@/lib/firebase/storage");
      try {
        await uploadToFirebaseStorage(path, made.blob, made.mime);
      } catch {
        throw new Error(
          "The video could not be uploaded. Check your connection and make the episode again.",
        );
      }
      const posterData: string = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result));
        fr.onerror = () => rej(fr.error);
        fr.readAsDataURL(poster);
      });
      const saved = await saveVideoFn({
        data: { id, video_path: path, poster_base64: posterData, seconds },
      });
      setVideo({
        url: displayNewsMediaUrl(saved.videoUrl),
        stored: saved.videoUrl,
        poster: saved.posterUrl ? displayNewsMediaUrl(saved.posterUrl) : null,
        seconds,
      });
      // A new video has to be cleared again before it goes anywhere.
      setStage("ready");
      onChanged();
      toast.success("Episode made and saved. Clear it, then press Publish now.");
    } catch (e) {
      setError((e as Error).message || "The episode could not be made in this browser.");
    } finally {
      setBusy(null);
    }
  };

  const addSpeaker = (c: PodcastCharacter) => {
    setSpeakers((list) => {
      if (list.length >= MAX_PODCAST_SPEAKERS || list.some((s) => s.id === c.id)) return list;
      const taken = list.map((s) => s.voice);
      // One host an episode, and no two speakers on the same voice.
      const seat: PodcastSeat =
        c.seat === "host" && list.some((s) => s.seat === "host") ? "co_presenter" : c.seat;
      return [
        ...list,
        {
          id: c.id,
          name: c.name,
          title: c.title,
          seat,
          voice: taken.includes(c.voice) ? firstFree(taken) : c.voice,
          portraitUrl: c.portraitUrl,
        },
      ];
    });
  };
  const patchSpeaker = (i: number, patch: Partial<PodcastSpeaker>) =>
    setSpeakers((list) => list.map((s, at) => (at === i ? { ...s, ...patch } : s)));

  /** A voice selected on the speaker row becomes that character's voice next episode too. */
  const keepVoice = async (speaker: PodcastSpeaker, voice: ReelVoice) => {
    const c = characters.find((item) => item.id === speaker.id);
    // Older episodes can contain a character that has since been removed.
    if (!c) {
      setSpeakers((list) => list.map((s) => (s.id === speaker.id ? { ...s, voice } : s)));
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const { character } = await saveCharacterFn({
        data: { id: c.id, name: c.name, title: c.title, seat: c.seat, voice },
      });
      setCharacterVoices((held) => ({ ...held, [character.id]: character.voice }));
      setSpeakers((list) =>
        list.map((s) => (s.id === speaker.id ? { ...s, voice: character.voice } : s)),
      );
      onChanged();
      toast.success(`${c.name}'s voice saved for future episodes.`);
    } catch (e) {
      setError((e as Error).message || "The voice could not be saved. Try again.");
    } finally {
      setBusy(null);
    }
  };

  /** Saves the character form: a new character joins the episode, a changed one is updated wherever they appear. */
  const saveCharacter = async () => {
    const d = draftCharacter;
    const name = d.name.trim();
    const role = d.title.trim();
    if (name.length < 2) {
      setError(d.id ? "The character needs a name." : "Give the new character a name.");
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const portrait_path = d.file ? await uploadPortrait(d.file) : undefined;
      const { character } = await saveCharacterFn({
        data: {
          ...(d.id ? { id: d.id } : {}),
          name,
          title: role,
          seat: d.seat,
          voice: d.voice,
          ...(portrait_path ? { portrait_path } : {}),
        },
      });
      setCharacterVoices((held) => ({ ...held, [character.id]: character.voice }));
      if (d.id) {
        const before = speakers.find((s) => s.id === d.id);
        // The role and voice chosen for this episode stay as they are; the name, title and a new photo follow the profile.
        setSpeakers((list) =>
          list.map((s) =>
            s.id === d.id
              ? {
                  ...s,
                  name: character.name,
                  title: character.title,
                  ...(portrait_path ? { portraitUrl: character.portraitUrl } : {}),
                }
              : s,
          ),
        );
        if (before && before.name !== character.name) {
          // The conversation names its speakers at the start of each line, so a new name is carried into it.
          const was = before.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          setScript((text) =>
            text.replace(
              new RegExp(`^(\\s*)${was}(?=\\s*[(:])`, "gim"),
              (_all, lead: string) => `${lead}${character.name}`,
            ),
          );
        }
        toast.success(`${character.name}'s profile updated.`);
      } else {
        addSpeaker(character);
        toast.success(`${character.name} added to your characters.`);
      }
      setAdding(false);
      setDraftCharacter(BLANK_CHARACTER);
      onChanged();
    } catch (e) {
      setError((e as Error).message || "The character could not be saved.");
    } finally {
      setBusy(null);
    }
  };
  const editCharacter = (c: PodcastCharacter) => {
    setDraftCharacter({
      id: c.id,
      name: c.name,
      title: c.title,
      seat: c.seat,
      voice: c.voice,
      file: null,
    });
    setAdding(true);
    setError(null);
  };
  /** Keeps a title typed on the speaker's row as that character's title from now on. */
  const keepTitle = async (speaker: PodcastSpeaker, c: PodcastCharacter) => {
    setBusy("save");
    setError(null);
    try {
      const { character } = await saveCharacterFn({
        data: { id: c.id, name: c.name, title: speaker.title.trim(), seat: c.seat, voice: c.voice },
      });
      setCharacterVoices((held) => ({ ...held, [character.id]: character.voice }));
      onChanged();
      toast.success(`${c.name}'s title saved to their profile.`);
    } catch (e) {
      setError((e as Error).message || "The title could not be saved.");
    } finally {
      setBusy(null);
    }
  };
  const removeCharacter = async (c: PodcastCharacter) => {
    if (!window.confirm(`Remove ${c.name} from your characters? Episodes already made keep them.`))
      return;
    try {
      await deleteCharacterFn({ data: { id: c.id } });
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const available = characters.filter((c) => !speakers.some((s) => s.id === c.id));
  const working = busy !== null;
  const published = stage === "published";
  const words = podcastWordCount(parsed.turns);
  const previewW = shape === "tall" ? 200 : 420;

  return (
    <div className="space-y-5">
      {/* Topic */}
      <section className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wide">1. Topic</h4>
          <div className="inline-flex rounded-lg border border-border p-0.5 text-[11px] font-semibold">
            {(["story", "topic"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSource(s)}
                className={`rounded-md px-3 py-1.5 transition ${source === s ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                {s === "story" ? "From a published story" : "Own topic"}
              </button>
            ))}
          </div>
        </div>
        {source === "story" &&
          (postId ? (
            <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3 text-xs">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Story
                </p>
                <p className="font-medium">{storyTitle || "Selected story"}</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setPostId(null);
                  setStoryTitle("");
                }}
              >
                Change
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runSearch(query);
                }}
              >
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search published stories by headline"
                  aria-label="Search published stories"
                  className="h-9 text-xs"
                />
                <Button type="submit" size="sm" variant="outline" disabled={searching}>
                  {searching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                </Button>
              </form>
              <div className="max-h-44 space-y-1 overflow-y-auto">
                {stories.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setPostId(s.id);
                      setStoryTitle(s.title);
                      setTitleOptions([]);
                      if (!title.trim()) setTitle(quickPodcastTitle(s.title));
                    }}
                    className="block w-full rounded-md border border-border px-3 py-2 text-left text-xs hover:bg-muted"
                  >
                    {s.title}
                    {s.publishedAt && (
                      <span className="ml-2 text-[10px] text-muted-foreground">
                        {new Date(s.publishedAt).toLocaleDateString("en-GB", {
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                    )}
                  </button>
                ))}
                {!searching && stories.length === 0 && (
                  <p className="py-3 text-center text-xs text-muted-foreground">
                    No published stories match.
                  </p>
                )}
              </div>
            </div>
          ))}
        <div className="space-y-1.5">
          <Label htmlFor="podcast-title" className="text-xs">
            Episode title
          </Label>
          <div className="flex gap-2">
            <Input
              id="podcast-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
              placeholder="Short and punchy. Shown in the bar at the bottom of the episode"
              className="h-9 text-sm"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 shrink-0"
              disabled={working}
              onClick={() => void rewriteTitle()}
            >
              {busy === "title" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              )}{" "}
              Rewrite title
            </Button>
          </div>
          {titleOptions.length > 1 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Title suggestions">
              {titleOptions.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={title === option}
                  onClick={() => setTitle(option)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${title === option ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
          <p
            className={`text-[11px] ${title.trim() && !punchyLength(title.trim()) ? "text-destructive" : "text-muted-foreground"}`}
          >
            {title.trim() && !punchyLength(title.trim())
              ? `This title is long for the bottom bar and will be shown smaller. Aim for ${PODCAST_TITLE_MAX_WORDS} words or fewer, or press Rewrite title.`
              : "Not the story's headline: a short, catchy line. Rewrite title writes three from the story, which uses AI credit."}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="podcast-notes" className="text-xs">
            {source === "story" ? "Angle or notes (optional)" : "Background notes"}
          </Label>
          <Textarea
            id="podcast-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={source === "story" ? 2 : 6}
            maxLength={12000}
            className="text-xs"
            placeholder={
              source === "story"
                ? "What should the speakers focus on?"
                : "The verified facts, figures and quotes the speakers should discuss. They will use nothing else."
            }
          />
          {source === "topic" && (
            <p className="text-[11px] text-muted-foreground">
              The speakers only discuss what is written here, so include every fact and figure you
              want mentioned.
            </p>
          )}
        </div>
      </section>

      {/* Format */}
      <section className="space-y-3 rounded-xl border border-border p-4">
        <h4 className="text-xs font-bold uppercase tracking-wide">2. Format</h4>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Conversation</Label>
            <Select value={format} onValueChange={(v) => setFormat(podcastFormat(v).id)}>
              <SelectTrigger aria-label="Conversation format" className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PODCAST_FORMATS.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Shape</Label>
            <Select value={shape} onValueChange={(v) => setShape(podcastShape(v).id)}>
              <SelectTrigger aria-label="Episode shape" className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PODCAST_SHAPES.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Length</Label>
            <Select value={length} onValueChange={(v) => setLength(podcastLength(v).id)}>
              <SelectTrigger aria-label="Episode length" className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PODCAST_LENGTHS.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {podcastFormat(format).about} Takes {podcastFormat(format).minSpeakers} to{" "}
          {podcastFormat(format).maxSpeakers} speakers.
        </p>
      </section>

      {/* Speakers */}
      <section className="space-y-3 rounded-xl border border-border p-4">
        <h4 className="text-xs font-bold uppercase tracking-wide">3. Speakers</h4>
        {speakers.length === 0 && (
          <p className="text-xs text-muted-foreground">
            Nobody is in this episode yet. Choose characters below.
          </p>
        )}
        <div className="space-y-2">
          {speakers.map((s, i) => {
            const saved = characters.find((c) => c.id === s.id);
            return (
              <div
                key={s.id}
                className="grid items-center gap-2 rounded-lg border border-border bg-muted/30 p-2 sm:grid-cols-[auto_minmax(0,1fr)_120px_170px_auto]"
              >
                <div className="flex items-center gap-2">
                  {s.portraitUrl ? (
                    <img
                      src={displayNewsMediaUrl(s.portraitUrl)}
                      alt={`Photo of ${s.name}`}
                      className="h-11 w-11 shrink-0 rounded-full border border-border object-cover object-top"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-dashed border-border text-[11px] font-bold text-muted-foreground"
                    >
                      {s.name
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((part) => part.charAt(0).toUpperCase())
                        .join("")}
                    </span>
                  )}
                  <div className="flex flex-col items-start gap-0.5">
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium hover:bg-muted">
                      {photoBusy === s.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Camera className="h-3 w-3" />
                      )}{" "}
                      {s.portraitUrl ? "Change photo" : "Upload photo"}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        aria-label={`${s.portraitUrl ? "Change" : "Upload"} photo of ${s.name}`}
                        disabled={photoBusy !== null}
                        onChange={(e) => {
                          void changePhoto(i, e.target.files?.[0]);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {s.portraitUrl && (
                      <button
                        type="button"
                        className="text-[10px] text-muted-foreground underline-offset-2 hover:text-destructive hover:underline"
                        onClick={() => patchSpeaker(i, { portraitUrl: null })}
                      >
                        Remove from this episode
                      </button>
                    )}
                  </div>
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1">
                    <p className="truncate text-xs font-semibold">{s.name}</p>
                    {saved && (
                      <button
                        type="button"
                        aria-label={`Edit ${s.name}'s profile`}
                        onClick={() => editCharacter(saved)}
                        className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <Input
                    aria-label={`Title or bio of ${s.name}`}
                    value={s.title}
                    onChange={(e) => patchSpeaker(i, { title: e.target.value })}
                    maxLength={90}
                    placeholder={`${seatLabel(s.seat)} (add a title or short bio)`}
                    className="h-7 text-[11px]"
                  />
                  {saved && s.title.trim() !== saved.title && (
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => void keepTitle(s, saved)}
                      className="text-[10px] font-medium text-primary underline-offset-2 hover:underline disabled:opacity-50"
                    >
                      Save this title to {s.name}'s profile
                    </button>
                  )}
                </div>
                <Select
                  value={s.seat}
                  onValueChange={(v) => patchSpeaker(i, { seat: v as PodcastSeat })}
                >
                  <SelectTrigger aria-label={`Role of ${s.name}`} className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PODCAST_SEATS.map((seat) => (
                      <SelectItem key={seat.id} value={seat.id}>
                        {seat.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={s.voice}
                  disabled={working}
                  onValueChange={(v) => {
                    void keepVoice(s, v as ReelVoice);
                  }}
                >
                  <SelectTrigger aria-label={`Voice of ${s.name}`} className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REEL_VOICES.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Take ${s.name} out of the episode`}
                  onClick={() => setSpeakers((list) => list.filter((_, at) => at !== i))}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            );
          })}
        </div>
        {speakers.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            A photo fills the speaker's place in the studio; without one their initials show. JPEG,
            PNG or WebP, up to 6 MB. A head-and-shoulders picture works best.
          </p>
        )}
        {cast && speakers.length > 0 && <p className="text-[11px] text-destructive">{cast}</p>}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold text-muted-foreground">Your characters</p>
          <div className="flex flex-wrap gap-1.5">
            {available.map((c) => (
              <span
                key={c.id}
                className="inline-flex items-center overflow-hidden rounded-full border border-border text-[11px]"
              >
                <button
                  type="button"
                  disabled={speakers.length >= MAX_PODCAST_SPEAKERS}
                  onClick={() => addSpeaker(c)}
                  className="inline-flex items-center gap-1 py-1 pl-2.5 pr-1.5 font-medium hover:bg-muted disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" /> {c.name}
                  <span className="text-muted-foreground">· {seatLabel(c.seat)}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Edit ${c.name}'s profile`}
                  onClick={() => editCharacter(c)}
                  className="border-l border-border px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${c.name} from your characters`}
                  onClick={() => void removeCharacter(c)}
                  className="border-l border-border px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            ))}
            {available.length === 0 && (
              <span className="text-[11px] text-muted-foreground">
                Every character is in this episode.
              </span>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[11px]"
              onClick={() => {
                setDraftCharacter(BLANK_CHARACTER);
                setAdding((v) => !v || draftCharacter.id !== null);
              }}
            >
              <UserPlus className="mr-1 h-3 w-3" /> New character
            </Button>
          </div>
        </div>
        {adding && (
          <div className="grid gap-2 rounded-lg border border-dashed border-border p-3 sm:grid-cols-2">
            <p className="text-xs font-semibold sm:col-span-2">
              {draftCharacter.id
                ? `Edit ${characters.find((c) => c.id === draftCharacter.id)?.name ?? "character"}'s profile`
                : "New character"}
            </p>
            <div className="space-y-1">
              <Label htmlFor="pc-name" className="text-xs">
                Name
              </Label>
              <Input
                id="pc-name"
                value={draftCharacter.name}
                onChange={(e) => setDraftCharacter((d) => ({ ...d, name: e.target.value }))}
                maxLength={60}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pc-title" className="text-xs">
                Title or short bio shown under the name
              </Label>
              <Input
                id="pc-title"
                value={draftCharacter.title}
                onChange={(e) => setDraftCharacter((d) => ({ ...d, title: e.target.value }))}
                maxLength={90}
                placeholder="Markets Analyst"
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Role</Label>
              <Select
                value={draftCharacter.seat}
                onValueChange={(v) => setDraftCharacter((d) => ({ ...d, seat: v as PodcastSeat }))}
              >
                <SelectTrigger aria-label="Character role" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PODCAST_SEATS.map((seat) => (
                    <SelectItem key={seat.id} value={seat.id}>
                      {seat.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Voice</Label>
              <Select
                value={draftCharacter.voice}
                onValueChange={(v) => setDraftCharacter((d) => ({ ...d, voice: v as ReelVoice }))}
              >
                <SelectTrigger aria-label="Character voice" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REEL_VOICES.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="pc-portrait" className="text-xs">
                {draftCharacter.id ? "New profile photo (optional)" : "Profile photo (optional)"}
              </Label>
              <label
                htmlFor="pc-portrait"
                className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted"
              >
                <Upload className="h-3.5 w-3.5" />
                {draftCharacter.file?.name ??
                  (draftCharacter.id
                    ? "Choose a picture to replace the current one."
                    : "Choose a picture. Without one the character shows their initials.")}
              </label>
              <input
                id="pc-portrait"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) =>
                  setDraftCharacter((d) => ({ ...d, file: e.target.files?.[0] ?? null }))
                }
              />
            </div>
            <div className="flex gap-2 sm:col-span-2">
              <Button size="sm" disabled={working} onClick={() => void saveCharacter()}>
                {draftCharacter.id ? "Save changes" : "Save character"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAdding(false);
                  setDraftCharacter(BLANK_CHARACTER);
                }}
              >
                Cancel
              </Button>
            </div>
            {draftCharacter.id && (
              <p className="text-[11px] text-muted-foreground sm:col-span-2">
                The role and voice here are the ones this character starts new episodes with. An
                episode they are already in keeps the role and voice chosen for it.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Script */}
      <section className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wide">4. Conversation</h4>
          <Button size="sm" variant="outline" disabled={working} onClick={() => void write()}>
            {busy === "write" ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
            )}{" "}
            Write the conversation
          </Button>
        </div>
        <Textarea
          aria-label="Conversation script"
          value={script}
          onChange={(e) => setScript(e.target.value)}
          rows={14}
          className="font-mono text-xs leading-relaxed"
          placeholder={`One speaker per line, starting with their name:\n\n${speakers[0]?.name ?? "Host"}: Welcome. Today we ask who really pays when fuel goes up.\n\n${speakers[1]?.name ?? "Guest"}: Almost everyone, as it turns out.\n\n${speakers[0]?.name ?? "Host"} (cutting in): Everyone?`}
        />
        <p className="text-[11px] text-muted-foreground">
          Start each line with the speaker's name and a colon. After a name you can add (cutting in)
          when they interrupt, and how the line is said, such as (amused) or (cutting in, firmly);
          the voice follows it.
          {parsed.turns.length > 0 && (
            <>
              {" "}
              {parsed.turns.length} turns, {words} words, about{" "}
              {reelLengthLabel(podcastSeconds(parsed.turns) * 1000)}.
            </>
          )}
        </p>
        {script.trim() && scriptIssue && (
          <p className="text-[11px] text-destructive">{scriptIssue}</p>
        )}
        {advice.map((a) => (
          <p key={a} className="text-[11px] text-muted-foreground">
            Suggestion: {a}
          </p>
        ))}
      </section>

      {/* Episode */}
      <section className="space-y-3 rounded-xl border border-border p-4">
        <h4 className="text-xs font-bold uppercase tracking-wide">5. Episode</h4>
        <div className="flex flex-wrap items-start gap-4">
          {video ? (
            <ReelVideoPreview
              src={video.url}
              {...(video.poster ? { poster: video.poster } : {})}
              style={{ width: previewW }}
              className="rounded-lg border border-border bg-black"
            />
          ) : (
            <figure className="space-y-1.5">
              <canvas
                ref={canvasRef}
                width={size.w}
                height={size.h}
                style={{ width: previewW }}
                className="rounded-lg border border-border bg-black"
                aria-label="Studio preview"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1.5 text-[11px]"
                aria-pressed={moving}
                onClick={() => setMoving((m) => !m)}
              >
                {moving ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                {moving ? "Stop movement" : "Preview movement"}
              </Button>
              <figcaption
                className="text-[11px] text-muted-foreground"
                style={{ maxWidth: previewW }}
              >
                Silent preview of how the speakers move. In the episode they follow the recorded
                voices.
              </figcaption>
            </figure>
          )}
          <figure className="space-y-1">
            <canvas
              ref={coverRef}
              width={size.w}
              height={size.h}
              style={{ width: previewW }}
              className="rounded-lg border border-border bg-black"
              aria-label="Episode cover"
            />
            <figcaption
              className="text-[11px] text-muted-foreground"
              style={{ maxWidth: previewW }}
            >
              Cover, shown before the episode plays. It follows the title and the speakers.
            </figcaption>
          </figure>
          <div className="min-w-[220px] flex-1 space-y-2.5">
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={captions}
                onChange={(e) => setCaptions(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />{" "}
              Show captions as people speak
            </label>
            <div className="max-w-xs space-y-1">
              <Label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Camera
              </Label>
              <Select value={camera} onValueChange={chooseCamera}>
                <SelectTrigger aria-label="Camera" className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PODCAST_CAMERAS.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {camera === "follow"
                  ? "The picture moves in on whoever is making a longer point and back out to everyone as they finish. Everyone stays on screen."
                  : "Everyone stays the same size for the whole episode."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={working && !listening}
                onClick={() => void listen()}
              >
                {listening ? (
                  <>
                    <Square className="mr-1.5 h-3.5 w-3.5" /> Stop
                  </>
                ) : busy === "voices" ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Making voices
                  </>
                ) : (
                  <>
                    <Volume2 className="mr-1.5 h-3.5 w-3.5" /> Listen
                  </>
                )}
              </Button>
              <Button
                size="sm"
                variant={video ? "outline" : "default"}
                disabled={working || !logo || published}
                onClick={() => void make()}
              >
                {busy === "video" || busy === "upload" ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Video className="mr-1.5 h-3.5 w-3.5" />
                )}{" "}
                {video ? "Make the episode again" : "Make the episode"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={working || published}
                onClick={() => void animate()}
              >
                {busy === "presenters" ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Clapperboard className="mr-1.5 h-3.5 w-3.5" />
                )}{" "}
                Animate presenters
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={
                  working || published || (withPhoto.length > 0 && lively === withPhoto.length)
                }
                onClick={() => void enliven()}
              >
                <Smile className="mr-1.5 h-3.5 w-3.5" /> Bring listeners to life
              </Button>
              {video && (
                <a
                  href={newsMediaDownloadUrl(video.stored, `mwenendo-podcast-${title.trim()}`)}
                  download
                  className="inline-flex h-8 items-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted"
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" /> Download
                </a>
              )}
            </div>
            {withPhoto.length > 0 && (
              <p className="text-[11px] text-muted-foreground" role="status">
                {lively === withPhoto.length
                  ? "Every speaker with a photo blinks and reacts while listening."
                  : `Listening clips ready for ${lively} of ${withPhoto.length} speakers with a photo. Without one, a speaker's photo sways and nods while they listen.`}
              </p>
            )}
            {animated > 0 && (
              <p className="text-[11px] font-semibold text-emerald-600" role="status">
                Lip-synced presenters ready for {animated} of {parsed.turns.length} turns.{" "}
                {video ? "Make the episode again to use them." : "Make the episode to use them."}
              </p>
            )}
            {video && (
              <div
                className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-2.5"
                role="group"
                aria-label="Clear and publish"
              >
                <div className="flex flex-wrap items-center gap-2">
                  {stage === "ready" && (
                    <Button size="sm" disabled={working} onClick={() => void clearEpisode()}>
                      {busy === "clear" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                      )}{" "}
                      Clear
                    </Button>
                  )}
                  {stage === "cleared" && (
                    <span className="inline-flex h-8 items-center rounded-md bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-600">
                      Cleared to publish
                    </span>
                  )}
                  {stage === "cleared" && (
                    <Button size="sm" disabled={working} onClick={() => void publishEpisode()}>
                      {busy === "publish" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="mr-1.5 h-3.5 w-3.5" />
                      )}{" "}
                      Publish now
                    </Button>
                  )}
                  {published && (
                    <span className="inline-flex h-8 items-center rounded-md bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-600">
                      Published
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {stage === "ready"
                    ? "Clear the episode once you have watched it. Nothing goes out until you press Publish now."
                    : stage === "cleared"
                      ? "Publish now puts the episode on Mwenendo TV and sends it to Facebook, X, LinkedIn and YouTube."
                      : "This episode is on Mwenendo TV. To change it, take it off Mwenendo TV in the Podcast queue first."}
                </p>
                {busy === "publish" && (
                  <p className="text-[11px] text-muted-foreground" role="status">
                    Sending the episode to the social pages. Keep this window open.
                  </p>
                )}
              </div>
            )}
            {(busy === "voices" ||
              busy === "presenters" ||
              busy === "video" ||
              busy === "upload") && (
              <div className="space-y-1" role="status">
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${Math.round((busy === "upload" ? 1 : progress) * 100)}%` }}
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {busy === "voices"
                    ? "Recording each speaker's voice"
                    : busy === "presenters"
                      ? "D-ID is animating the presenters, a few turns at a time. Keep this window open."
                      : busy === "video"
                        ? "Making the video. Keep this window open."
                        : "Saving the episode"}
                </p>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              <Mic className="mr-1 inline h-3 w-3" />
              Listen and Make the episode record the voices, which uses AI credit. A recording is
              reused until the script or a voice changes.
            </p>
            <p className="text-[11px] text-muted-foreground">
              <Clapperboard className="mr-1 inline h-3 w-3" />
              Animate presenters has D-ID make each speaker's photo talk in step with their voice.
              It uses credits on the D-ID account, needs a JPEG or PNG photo of the speaker, and the
              clips are kept until this window closes. Without it the photos move as before.
            </p>
            {video && (
              <p className="text-[11px] text-muted-foreground">
                Saved{video.seconds ? `, ${reelLengthLabel(video.seconds * 1000)}` : ""}. It is also
                in the Podcast queue, where it can be cleared and published too.
              </p>
            )}
          </div>
        </div>
      </section>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={working || published}
          onClick={() => void saveDraft()}
        >
          {busy === "save" ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="mr-1.5 h-3.5 w-3.5" />
          )}{" "}
          Save episode
        </Button>
      </div>
    </div>
  );
}
