import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  CloudDownload,
  Download,
  FileUp,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Save,
  Send,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AFRICAN_GDP,
  MARKET_SIZES,
  marketCsv,
  marketDatasetSchema,
  marketValue,
  marketYears,
  readMarketCsv,
  readMarketFigures,
  type MarketDataset,
  type MarketShape,
  type MarketUnit,
} from "@/lib/newsroom/market-race";
import {
  drawMarketRace,
  loadMarketArt,
  marketPaint,
  type MarketArt,
} from "@/lib/newsroom/market-race-canvas";
import {
  clearMarketChart,
  fetchMarketTopic,
  publishMarketChart,
  saveMarketChart,
  setMarketChartAirTime,
} from "@/lib/newsroom/market-race.functions";
import { MARKET_TOPICS } from "@/lib/newsroom/market-topics";
import { MARKET_IDEAS, MARKET_IDEA_GROUPS, marketIdea } from "@/lib/newsroom/market-ideas";
import {
  DEFAULT_MARKET_SOUND_STYLE,
  DEFAULT_MARKET_SOUND_VOLUME,
  MARKET_SOUND_STYLES,
  marketCues,
  marketEntrantCues,
  marketSoundSummary,
  playMarketUiSound,
  renderMarketSound,
  type MarketSoundStyle,
  type MarketUiSoundKind,
} from "@/lib/newsroom/market-sound";
import { AirTimeControl } from "./AirTimeControl";
import { MarketResearch } from "./MarketResearch";
import type { ResearchRecord } from "@/lib/newsroom/market-research";
import {
  marketChartSchema,
  marketProjectSchema as projectSchema,
  type MarketProject,
} from "@/lib/newsroom/market-social";
import { podcastOutstanding, type PodcastDelivery } from "@/lib/newsroom/podcast-social";
import { MWENENDO_LOGO_URL } from "@/components/brand/MwenendoLogo";
import { loadTvFonts } from "@/lib/newsroom/reel-template";

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** The most rows the figures table draws; the full list is in Download figures. */
const FIGURES_SHOWN = 300;
/** A chart title from an imported file's name: "kenya-bank-profits.csv" reads "Kenya bank profits". */
const titleFromFile = (name: string) => {
  const text = name
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Imported figures";
};

/** A chart reopened from the card: its saved figures and settings, and where it stands. `id` is null for a new version of a published chart. */
export type MarketStudioChart = {
  id: string | null;
  project: MarketProject;
  stage: "draft" | "cleared";
  airAt: string | null;
  ideaId: string | null;
};

export function MarketRaceEditor({
  initial,
  onChanged,
  onStageChange,
}: {
  initial?: MarketStudioChart;
  onChanged?: () => void;
  onStageChange?: (stage: "draft" | "cleared" | "published") => void;
}) {
  const first = initial?.project;
  const [data, setData] = useState<MarketDataset>(first?.dataset ?? AFRICAN_GDP);
  const [csv, setCsv] = useState(() => marketCsv(first?.dataset ?? AFRICAN_GDP));
  const [shape, setShape] = useState<MarketShape>(first?.shape ?? "wide");
  const [seconds, setSeconds] = useState(first?.seconds ?? 60);
  const [fps, setFps] = useState<30 | 60>(first?.fps ?? 30);
  const [top, setTop] = useState<5 | 10>(first?.top ?? 10);
  const [start, setStart] = useState(first?.start ?? 2000);
  const [end, setEnd] = useState(first?.end ?? 2025);
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [encoded, setEncoded] = useState(0);
  const [error, setError] = useState("");
  const [fontReady, setFontReady] = useState(false);
  const [art, setArt] = useState<MarketArt | null>(null);
  const [sound, setSound] = useState(first?.sound ?? true);
  const [soundStyle, setSoundStyle] = useState<MarketSoundStyle>(
    first?.soundStyle ?? DEFAULT_MARKET_SOUND_STYLE,
  );
  const [soundVolume, setSoundVolume] = useState<number>(
    first?.soundVolume ?? DEFAULT_MARKET_SOUND_VOLUME,
  );
  const [topic, setTopic] = useState(initial?.ideaId ?? "gdp");
  const [ideaId, setIdeaId] = useState<string | null>(initial?.ideaId ?? null);
  const [saving, setSaving] = useState(false);
  const idea = marketIdea(topic);
  const importFor = useRef<string | null>(null);
  const saveFn = useServerFn(saveMarketChart);
  const [fetching, setFetching] = useState(false);
  const fetchFn = useServerFn(fetchMarketTopic);
  const speaker = useRef<AudioContext | null>(null);
  const previewGain = useRef<GainNode | null>(null);
  const lastScrubPeriod = useRef<number | undefined>(undefined);
  const lastUiTickAt = useRef(0);
  const unlockAudio = () => {
    if (typeof AudioContext === "undefined") return null;
    try {
      const ctx = (speaker.current ??= new AudioContext());
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      return ctx;
    } catch {
      return null;
    }
  };
  const triggerUiSound = (
    kind: MarketUiSoundKind,
    opts?: { style?: MarketSoundStyle; volume?: number; force?: boolean },
  ) => {
    if (!sound && !opts?.force) return;
    const ctx = unlockAudio();
    if (!ctx) return;
    playMarketUiSound(ctx, kind, opts?.style ?? soundStyle, opts?.volume ?? soundVolume);
  };
  // Where this chart stands on the social pages. Any change to the chart sends it back to be cleared again.
  const [stage, setStage] = useState<"draft" | "cleared" | "published">(initial?.stage ?? "draft");
  const [sending, setSending] = useState<null | "clear" | "publish">(null);
  const [pages, setPages] = useState<PodcastDelivery[]>([]);
  const chartId = useRef(initial?.id ?? "");
  const firstRun = useRef<unknown[] | null>(null);
  const clearFn = useServerFn(clearMarketChart);
  const publishFn = useServerFn(publishMarketChart);
  const airFn = useServerFn(setMarketChartAirTime);
  const [airAt, setAirAt] = useState<string | null>(initial?.airAt ?? null);
  const [airBusy, setAirBusy] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [importError, setImportError] = useState("");
  const figuresBox = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const years = useMemo(() => marketYears(data), [data]);
  const selected = useMemo(() => years.filter((y) => y >= start && y <= end), [years, start, end]);
  const validRange = selected.length >= 2 && start < end;
  const dims = MARKET_SIZES[shape];
  const period =
    selected[
      Math.min(selected.length - 1, Math.floor(progress * Math.max(0, selected.length - 1)))
    ];
  const latestRows = data.rows.filter((r) => r.year === period).length;
  // The figures behind the chart, newest year first and largest first, so an editor can check what was loaded.
  const loaded = useMemo(
    () => ({
      names: new Set(data.rows.map((r) => r.country)).size,
      rows: [...data.rows]
        .sort((a, b) => b.year - a.year || b.value - a.value || a.country.localeCompare(b.country))
        .slice(0, FIGURES_SHOWN),
    }),
    [data.rows],
  );
  useEffect(() => {
    mounted.current = true;
    void loadTvFonts()
      .then(() => {
        if (mounted.current) setFontReady(true);
      })
      .catch(() => {
        if (mounted.current)
          setError("The chart font could not load. Reopen the studio to try again.");
      });
    return () => {
      mounted.current = false;
    };
  }, []);
  const countries = useMemo(
    () => [...new Set(data.rows.map((r) => r.country))].sort().join("|"),
    [data.rows],
  );
  useEffect(() => {
    let live = true;
    void loadMarketArt(data, MWENENDO_LOGO_URL).then((loaded) => {
      if (live) setArt(loaded);
    });
    return () => {
      live = false;
    };
    // Flags are loaded again only when the list of countries changes.
  }, [countries]);
  useEffect(() => {
    if (canvas.current && fontReady)
      drawMarketRace(
        canvas.current,
        data,
        selected,
        progress,
        top,
        marketPaint(canvas.current),
        art ?? undefined,
      );
  }, [data, selected, progress, top, shape, fontReady, art]);
  useEffect(() => {
    // Only a real change counts: the first pass, and a repeated one, compare equal.
    const now = [data, shape, seconds, top, fps, start, end, sound, soundStyle, soundVolume];
    const was = firstRun.current;
    firstRun.current = now;
    if (!was || was.every((v, i) => v === now[i])) return;
    // A changed chart is a new video: it has to be cleared again, and a published one starts a new post.
    setStage((was) => {
      if (was === "published") chartId.current = "";
      return "draft";
    });
    setPages([]);
    setAirAt(null);
  }, [data, shape, seconds, top, fps, start, end, sound, soundStyle, soundVolume]);
  useEffect(() => {
    if (!playing) return;
    const began = performance.now();
    const initial = progress;
    let raf = 0;
    const tick = (now: number) => {
      const next = Math.min(1, initial + (now - began) / (seconds * 1000));
      setProgress(next);
      if (next === 1) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // Each playback starts at the current position; frames do not restart it.
  }, [playing, seconds]);
  const cues = useMemo(
    () => (validRange ? marketCues(data, selected, top, seconds) : []),
    [data, selected, top, seconds, validRange],
  );
  const entrants = useMemo(
    () => (validRange ? marketEntrantCues(data, selected, top, seconds) : []),
    [data, selected, top, seconds, validRange],
  );
  const soundStats = useMemo(() => marketSoundSummary(cues, entrants), [cues, entrants]);
  const activeCue = useMemo(() => {
    if (!playing || !sound) return null;
    const t = progress * seconds;
    if (t < 0.75) return "Opening sting";
    for (const c of cues) {
      if (c.kind === "finish" && t >= c.at && t <= c.at + 1.4) return "Finale chord";
      if (c.kind === "lead" && Math.abs(t - c.at) <= 0.45) return "New leader chime";
      if (c.kind === "overtake" && Math.abs(t - c.at) <= 0.35) return "Overtake sweep";
      if (c.kind === "year" && Math.abs(t - c.at) <= 0.2) return "Year tick";
    }
    for (const e of entrants) {
      if (Math.abs(t - e.at) <= 0.35) return "New entrant ping";
    }
    return null;
  }, [playing, sound, progress, seconds, cues, entrants]);
  useEffect(() => {
    if (previewGain.current && speaker.current) {
      previewGain.current.gain.setTargetAtTime(soundVolume, speaker.current.currentTime, 0.02);
    }
  }, [soundVolume]);
  useEffect(() => {
    if (!playing || !sound || !cues.length) return;
    let live = true;
    let node: AudioBufferSourceNode | null = null;
    let gain: GainNode | null = null;
    const began = performance.now();
    const from = progress * seconds;
    // Preview renders normalized at volume 1; live GainNode scales instantaneously as the editor moves the slider.
    void renderMarketSound(cues, seconds, { style: soundStyle, volume: 1, entrants })
      .then((buffer) => {
        if (!live) return;
        const ctx = unlockAudio();
        if (!ctx) return;
        // The sound joins at the moment the picture has reached, however long it took to prepare.
        const at = from + (performance.now() - began) / 1000;
        if (at >= buffer.duration) return;
        gain = ctx.createGain();
        gain.gain.value = soundVolume;
        gain.connect(ctx.destination);
        previewGain.current = gain;
        node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        node.start(0, at);
      })
      .catch(() => {
        /* The chart still plays without sound. */
      });
    return () => {
      live = false;
      previewGain.current = null;
      try {
        node?.stop();
      } catch {
        /* not started */
      }
      try {
        gain?.disconnect();
      } catch {
        /* already disconnected */
      }
    };
    // Sound follows play, pause and style; the position is read once when playback starts and volume uses GainNode.
  }, [playing, sound, soundStyle, cues, entrants, seconds]);
  useEffect(
    () => () => {
      void speaker.current?.close().catch(() => undefined);
    },
    [],
  );
  const openDataset = (next: MarketDataset) => {
    const periods = marketYears(next);
    setData(next);
    setCsv(marketCsv(next));
    setStart(periods[0] ?? 2000);
    setEnd(periods.at(-1) ?? 2025);
    setProgress(0);
    setPlaying(false);
    setError("");
    setImportError("");
  };
  /** Starts a new chart from a listed topic, with figures fetched from the public source. */
  const fetchTopic = async () => {
    setFetching(true);
    setPlaying(false);
    setError("");
    try {
      const r = await fetchFn({ data: { topic } });
      if (!mounted.current) return;
      const next = marketDatasetSchema.parse(r.dataset);
      openDataset(next);
      setIdeaId(topic);
      triggerUiSound("loaded");
      toast.success(
        `${next.rows.length.toLocaleString("en-GB")} figures loaded for ${marketYears(next)[0]} to ${marketYears(next).at(-1)}.`,
      );
    } catch (e) {
      if (mounted.current)
        setError(e instanceof Error ? e.message : "The figures could not be fetched.");
    } finally {
      if (mounted.current) setFetching(false);
    }
  };
  /** Figures brought in by Research: the record's own name, measure and source come with them. */
  const applyResearch = (
    found: MarketDataset,
    about: { record: ResearchRecord; negatives: number },
  ) => {
    try {
      const next = marketDatasetSchema.parse(found);
      setPlaying(false);
      openDataset(next);
      setIdeaId(idea?.id ?? null);
      triggerUiSound("loaded");
      toast.success(
        `${next.rows.length.toLocaleString("en-GB")} figures loaded from ${about.record.source} for ${marketYears(next)[0]} to ${marketYears(next).at(-1)}.${about.negatives ? ` ${about.negatives} below zero were left out.` : ""} Check the title before clearing.`,
      );
    } catch (e) {
      setError(
        e instanceof z.ZodError
          ? (e.issues[0]?.message ?? "Those figures could not be charted.")
          : "Those figures could not be charted.",
      );
    }
  };
  const patch = (key: "title" | "metric" | "sourceName" | "sourceUrl" | "note", value: string) => {
    setPlaying(false);
    setData((d) => ({ ...d, [key]: value }));
  };
  const applyData = () => {
    try {
      const next = marketDatasetSchema.parse({
        ...data,
        rows: readMarketCsv(csv),
        sourceUpdated: "Editor supplied",
        capturedAt: new Date().toISOString().slice(0, 10),
      });
      const periods = marketYears(next);
      setData(next);
      setStart(periods[0] ?? 2000);
      setEnd(periods.at(-1) ?? 2025);
      setProgress(0);
      setPlaying(false);
      setError("");
      toast.success("Dataset applied.");
    } catch (e) {
      setError(
        e instanceof z.ZodError
          ? (e.issues[0]?.message ?? "Invalid dataset.")
          : e instanceof Error
            ? e.message
            : "Invalid dataset.",
      );
    }
  };
  const saveProject = () => {
    const parsed = projectSchema.safeParse({
      dataset: data,
      shape,
      seconds,
      top,
      fps,
      start,
      end,
      sound,
      soundStyle,
      soundVolume,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the project settings.");
      return;
    }
    download(
      new Blob([JSON.stringify(parsed.data, null, 2)], { type: "application/json" }),
      "mwenendo-market-project.json",
    );
    triggerUiSound("saved");
  };
  /** Keeps the chart under Waiting clearance on the Animated Market Data card, to finish and clear later. */
  const saveToQueue = async () => {
    const parsed = projectSchema.safeParse({
      dataset: data,
      shape,
      seconds,
      top,
      fps,
      start,
      end,
      sound,
      soundStyle,
      soundVolume,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the project settings.");
      return;
    }
    if (!chartId.current) chartId.current = crypto.randomUUID();
    setSaving(true);
    setError("");
    try {
      await saveFn({ data: { id: chartId.current, project: parsed.data, idea_id: ideaId } });
      triggerUiSound("saved");
      toast.success("Chart saved under Waiting clearance.");
      onChanged?.();
    } catch (e) {
      if (mounted.current)
        setError(e instanceof Error ? e.message : "The chart could not be saved.");
    } finally {
      if (mounted.current) setSaving(false);
    }
  };
  const importFile = async (file: File) => {
    // Figures imported for a listed idea take that idea's title, measure and source.
    const chosen = importFor.current ? marketIdea(importFor.current) : null;
    importFor.current = null;
    try {
      if (file.size > 3_000_000) throw new Error("Use a file smaller than 3 MB.");
      const text = await file.text();
      if (file.name.toLowerCase().endsWith(".json")) {
        const p = projectSchema.parse(JSON.parse(text));
        setData(p.dataset);
        setCsv(marketCsv(p.dataset));
        setShape(p.shape);
        setSeconds(p.seconds);
        setTop(p.top);
        setFps(p.fps);
        setStart(p.start);
        setEnd(p.end);
        setSound(p.sound);
        setSoundStyle(p.soundStyle ?? DEFAULT_MARKET_SOUND_STYLE);
        setSoundVolume(p.soundVolume ?? DEFAULT_MARKET_SOUND_VOLUME);
        setProgress(0);
        setPlaying(false);
        setError("");
        setImportError("");
        if (p.sound) triggerUiSound("loaded", { force: true, style: p.soundStyle ?? DEFAULT_MARKET_SOUND_STYLE, volume: p.soundVolume ?? DEFAULT_MARKET_SOUND_VOLUME });
      } else {
        const read = readMarketFigures(text);
        const note =
          "Figures supplied by the editor from the named source. Missing observations are excluded, never treated as zero. Movement between years is visual interpolation, not additional observations.";
        // A listed idea brings its own title, measure and source; any other file is named after itself, never after the chart it replaces.
        const about = chosen
          ? {
              title: chosen.title,
              metric: chosen.metric,
              unit: chosen.unit,
              sourceName: chosen.sources || "Editor supplied",
              sourceUrl: "https://mwenendoafrica.business",
              note,
            }
          : {
              title: titleFromFile(file.name),
              metric: (read.valueLabel || "Reported value").slice(0, 100),
              unit: "number" as const,
              sourceName: "Editor supplied",
              sourceUrl: "https://mwenendoafrica.business",
              note,
            };
        const next = marketDatasetSchema.parse({
          ...data,
          ...about,
          rows: read.rows,
          sourceUpdated: "Editor supplied",
          capturedAt: new Date().toISOString().slice(0, 10),
        });
        openDataset(next);
        setIdeaId(chosen?.id ?? null);
        setSourceOpen(true);
        triggerUiSound("loaded");
        const span = marketYears(next);
        toast.success(
          `${next.rows.length.toLocaleString("en-GB")} figures loaded for ${span[0]} to ${span.at(-1)}. ${chosen ? "Check the title, the measure and the source address." : "Set the title, what is measured and the source."}`,
        );
        figuresBox.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      }
    } catch (e) {
      // Nothing is replaced by a file that cannot be read: the reason is shown beside the import buttons and as a notice.
      const why =
        e instanceof z.ZodError
          ? (e.issues[0]?.message ?? "This file could not be read.")
          : e instanceof SyntaxError
            ? "This project file is damaged and could not be opened."
            : e instanceof Error
              ? e.message
              : "Could not import this file.";
      setImportError(why);
      toast.error(`Nothing was imported. ${why}`);
    }
  };
  /** Draws every frame into a video file. Export and Clear both use this, so what is posted is what was previewed. */
  const makeVideo = async () => {
    const parsed = projectSchema.safeParse({
      dataset: data,
      shape,
      seconds,
      top,
      fps,
      start,
      end,
      sound,
      soundStyle,
      soundVolume,
    });
    if (!parsed.success)
      throw new Error(parsed.error.issues[0]?.message ?? "Check the project settings.");
    const preview = canvas.current;
    if (!preview) throw new Error("The chart is not ready yet.");
    const output = document.createElement("canvas");
    output.width = dims.width;
    output.height = dims.height;
    const paint = marketPaint(preview);
    const pictures = art ?? undefined;
    const { encodeReel } = await import("@/lib/newsroom/reel-encode");
    const voice =
      sound && cues.length
        ? await renderMarketSound(cues, seconds, { style: soundStyle, volume: soundVolume, entrants })
        : null;
    const result = await encodeReel({
      canvas: output,
      durationMs: seconds * 1000,
      fps,
      bitrate: 2_400_000,
      voice,
      drawFrame: (ms) => {
        if (!mounted.current) throw new Error("Export cancelled.");
        drawMarketRace(
          output,
          data,
          selected,
          Math.min(1, ms / Math.max(1, seconds * 1000 - 1000 / fps)),
          top,
          paint,
          pictures,
        );
      },
      onProgress: (p) => {
        if (mounted.current) setEncoded(p);
      },
    });
    if (!result)
      throw new Error(
        "Video export is not supported in this browser. Try an up-to-date Chrome or Edge.",
      );
    // The cover is the final ranking.
    drawMarketRace(output, data, selected, 1, top, paint, pictures);
    return { ...result, cover: output.toDataURL("image/jpeg", 0.9) };
  };
  const exportVideo = async () => {
    if (!validRange || !fontReady) return;
    setPlaying(false);
    setExporting(true);
    setEncoded(0);
    setError("");
    try {
      const result = await makeVideo();
      download(result.blob, `mwenendo-market-${start}-${end}.${result.ext}`);
      triggerUiSound("exported");
      toast.success(`${result.ext.toUpperCase()} downloaded.`);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : "Could not export the video.");
    } finally {
      if (mounted.current) setExporting(false);
    }
  };
  /** Clear: makes the video, saves it and holds it for the social pages. Nothing goes out until Publish now. */
  const clearChart = async () => {
    if (!validRange || !fontReady) return;
    if (!chartId.current) chartId.current = crypto.randomUUID();
    const chart = marketChartSchema.safeParse({
      id: chartId.current,
      title: data.title,
      metric: data.metric,
      sourceName: data.sourceName,
      shape,
      top,
      start,
      end,
      seconds: Math.round(seconds),
    });
    if (!chart.success) {
      setError(chart.error.issues[0]?.message ?? "Check the chart title and settings.");
      return;
    }
    setPlaying(false);
    setExporting(true);
    setSending("clear");
    setEncoded(0);
    setError("");
    try {
      const made = await makeVideo();
      const { auth } = await import("@/lib/firebase/client");
      await auth.authStateReady();
      const user = auth.currentUser;
      if (!user)
        throw new Error("You are signed out. Sign in again and clear the chart once more.");
      const path = `${user.uid}/market/${chart.data.id}/chart-${Date.now()}.${made.ext}`;
      const { uploadToFirebaseStorage } = await import("@/lib/firebase/storage");
      try {
        await uploadToFirebaseStorage(path, made.blob, made.mime);
      } catch (uploadErr) {
        const reason = uploadErr instanceof Error ? uploadErr.message.trim() : "";
        throw new Error(
          reason
            ? `The video could not be uploaded: ${reason}`
            : "The video could not be uploaded. Check your connection and clear the chart again.",
        );
      }
      const project = projectSchema.safeParse({
        dataset: data,
        shape,
        seconds,
        top,
        fps,
        start,
        end,
        sound,
        soundStyle,
        soundVolume,
      });
      await clearFn({
        data: {
          chart: chart.data,
          video_path: path,
          poster_base64: made.cover,
          ...(project.success ? { project: project.data } : {}),
          idea_id: ideaId,
        },
      });
      onChanged?.();
      onStageChange?.("cleared");
      if (mounted.current) {
        setStage("cleared");
        setAirAt(null);
        triggerUiSound("cleared");
        toast.success("Chart cleared. Press Publish now to send it out.");
      }
    } catch (e) {
      if (mounted.current)
        setError(e instanceof Error ? e.message : "The chart could not be cleared.");
    } finally {
      if (mounted.current) {
        setExporting(false);
        setSending(null);
      }
    }
  };
  /** Sets or removes the cleared chart's planned air time for the Mwenendo TV ticker. Nothing is posted when it arrives. */
  const planAir = async (at: string | null) => {
    if (stage !== "cleared" || !chartId.current) return;
    setAirBusy(true);
    setError("");
    try {
      const r = await airFn({ data: { id: chartId.current, air_at: at } });
      onChanged?.();
      if (mounted.current) {
        setAirAt(r.airAt);
        toast.success(
          r.airAt ? "Air time set. It now shows on the Mwenendo TV ticker." : "Air time removed.",
        );
      }
    } catch (e) {
      if (mounted.current)
        setError(e instanceof Error ? e.message : "The air time could not be saved.");
    } finally {
      if (mounted.current) setAirBusy(false);
    }
  };
  /** Publish now: sends the cleared chart (or retries unsent pages) to the social pages and YouTube. */
  const unsentPages = useMemo(() => podcastOutstanding(pages), [pages]);
  const retryablePages = useMemo(
    () => unsentPages.filter((p) => p.state !== "held"),
    [unsentPages],
  );
  const publishChart = async () => {
    if (
      !chartId.current ||
      (stage !== "cleared" && !(stage === "published" && retryablePages.length > 0))
    )
      return;
    setSending("publish");
    setError("");
    try {
      const r = await publishFn({ data: { id: chartId.current } });
      onChanged?.();
      onStageChange?.("published");
      if (!mounted.current) return;
      setStage("published");
      setPages(r.pages);
      const missed = podcastOutstanding(r.pages);
      if (missed.length)
        toast.warning(
          `Not sent to ${missed.map((p) => p.label).join(", ")}: ${missed[0]?.error ?? "the page did not accept it"}`,
        );
      else {
        triggerUiSound("published");
        toast.success(`Chart sent to ${r.pages.map((p) => p.label).join(", ")}.`);
      }
    } catch (e) {
      if (mounted.current)
        setError(e instanceof Error ? e.message : "The chart could not be published.");
    } finally {
      if (mounted.current) setSending(null);
    }
  };
  return (
    <div className="market-chart-studio space-y-5">
      <section
        aria-label="Start a new chart"
        className="space-y-3 rounded-lg border border-border bg-muted/30 p-3"
      >
        <ol className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          <li>1 · Pick a topic or research one</li>
          <li>2 · Check title, years and length</li>
          <li>3 · Clear</li>
          <li>4 · Publish now</li>
        </ol>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="min-w-0 space-y-1.5">
            <Label>New chart topic</Label>
            <Select value={topic} onValueChange={setTopic} disabled={fetching || exporting}>
              <SelectTrigger aria-label="New chart topic">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-[60dvh]">
                <SelectGroup>
                  <SelectLabel>Ready topics · figures fetched for you</SelectLabel>
                  {MARKET_TOPICS.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
                {MARKET_IDEA_GROUPS.map((g) => (
                  <SelectGroup key={g.id}>
                    <SelectLabel>{g.label} · bring the figures</SelectLabel>
                    {MARKET_IDEAS.filter((i) => i.group === g.id).map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {i.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>
          {idea ? (
            <Button
              disabled={exporting}
              onClick={() => {
                importFor.current = idea.id;
                upload.current?.click();
              }}
            >
              <FileUp className="mr-2 h-4 w-4" /> Import figures for this idea
            </Button>
          ) : (
            <Button disabled={fetching || exporting} onClick={() => void fetchTopic()}>
              {fetching ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CloudDownload className="mr-2 h-4 w-4" />
              )}
              {fetching ? "Fetching figures" : "Fetch latest figures"}
            </Button>
          )}
        </div>
        {idea ? (
          <div
            className="space-y-1 text-xs leading-relaxed text-muted-foreground"
            aria-label="About this idea"
          >
            <p className="text-foreground">{idea.brief}</p>
            <p>
              <span className="font-semibold text-foreground">Measure:</span> {idea.metric}
              {idea.sources ? (
                <>
                  {" "}
                  ·{" "}
                  <span className="font-semibold text-foreground">
                    Where to find the figures:
                  </span>{" "}
                  {idea.sources}
                </>
              ) : null}
            </p>
            <p>
              This idea has no figures yet. Research them below if a public record covers it, or
              collect them from the source, one row per year and name (use the template), and import
              them. The chart needs at least two years and ranks the top 5 or 10.
            </p>
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Figures come straight from the World Bank for every African economy, from 2000 to the
            newest year reported. Nothing is typed or generated, and fetching is free.
          </p>
        )}
        <MarketResearch
          key={idea?.id ?? "topics"}
          hint={idea ? (idea.metric.split(",")[0] ?? "").trim() : ""}
          disabled={fetching || exporting}
          onDataset={applyResearch}
        />
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <span className="text-xs font-semibold">Another topic?</span>
          <Button
            size="sm"
            variant="outline"
            disabled={exporting}
            onClick={() => upload.current?.click()}
          >
            <FileUp className="mr-2 h-4 w-4" /> Import your own figures
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              download(
                new Blob(
                  [
                    "year,country,value\n2023,Kenya,100\n2023,Nigeria,250\n2024,Kenya,120\n2024,Nigeria,240\n",
                  ],
                  { type: "text/csv" },
                ),
                "mwenendo-chart-template.csv",
              )
            }
          >
            <Download className="mr-2 h-4 w-4" /> Template
          </Button>
          <span className="text-xs text-muted-foreground">
            One row per year and name, or one row per name with a column for each year. Companies,
            banks or counties work as well as countries.
          </span>
        </div>
        {importError && (
          <p role="alert" className="text-sm font-medium text-destructive">
            Nothing was imported. {importError}
          </p>
        )}
      </section>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_290px]">
        <div className="min-w-0 space-y-3">
          <div className="flex min-h-40 justify-center overflow-hidden bg-brand-ink">
            <canvas
              ref={canvas}
              width={dims.width}
              height={dims.height}
              aria-label="Animated ranking preview"
              className="h-auto max-h-[55dvh] w-auto max-w-full object-contain"
            />
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="icon"
              title={playing ? "Pause" : "Play"}
              aria-label={playing ? "Pause animation" : "Play animation"}
              disabled={!fontReady || !validRange || exporting}
              onClick={() => {
                // Unlock AudioContext inside the user gesture so browser autoplay policies never mute playback.
                if (sound) unlockAudio();
                if (progress >= 1) setProgress(0);
                setPlaying((p) => !p);
              }}
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Restart"
              aria-label="Restart animation"
              disabled={exporting}
              onClick={() => {
                setProgress(0);
                setPlaying(false);
              }}
            >
              <RotateCcw className="h-4 w-4" />
            </Button>
            <input
              type="range"
              aria-label="Animation timeline"
              min={0}
              max={1000}
              value={Math.round(progress * 1000)}
              disabled={exporting}
              onChange={(e) => {
                const nextProgress = Number(e.target.value) / 1000;
                setPlaying(false);
                setProgress(nextProgress);
                const nextPeriod =
                  selected[
                    Math.min(selected.length - 1, Math.floor(nextProgress * Math.max(0, selected.length - 1)))
                  ];
                const nowMs = performance.now();
                if (
                  sound &&
                  nextPeriod !== undefined &&
                  lastScrubPeriod.current !== undefined &&
                  nextPeriod !== lastScrubPeriod.current &&
                  nowMs - lastUiTickAt.current > 65
                ) {
                  lastUiTickAt.current = nowMs;
                  triggerUiSound("yearTick");
                }
                lastScrubPeriod.current = nextPeriod;
              }}
              className="min-w-0 flex-1 accent-brand"
            />
            <Button
              variant="ghost"
              size="icon"
              title={sound ? "Sound on" : "Sound off"}
              aria-label={sound ? "Turn sound off" : "Turn sound on"}
              aria-pressed={sound}
              disabled={exporting}
              onClick={() => {
                setSound((on) => {
                  const next = !on;
                  if (next) triggerUiSound("toggle", { force: true });
                  return next;
                });
              }}
            >
              {sound ? (
                soundVolume <= 0.01 ? (
                  <VolumeX className="h-4 w-4" />
                ) : soundVolume < 0.5 ? (
                  <Volume1 className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )
              ) : (
                <VolumeX className="h-4 w-4" />
              )}
            </Button>
            <output
              className="w-14 text-right text-sm font-semibold tabular-nums"
              aria-label="Current year"
            >
              {period}
            </output>
          </div>
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-muted/25 px-3 py-2"
            aria-label="Sound effects"
          >
            <div className="flex min-w-[180px] flex-1 items-center gap-2">
              <Label htmlFor="market-sound-style" className="shrink-0 text-[11px] font-semibold">
                Sound style
              </Label>
              <Select
                value={soundStyle}
                onValueChange={(v) => {
                  const next = v as MarketSoundStyle;
                  setSoundStyle(next);
                  if (sound) triggerUiSound("preview", { style: next });
                }}
                disabled={!sound || exporting}
              >
                <SelectTrigger id="market-sound-style" aria-label="Sound style" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MARKET_SOUND_STYLES.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="market-sound-volume" className="text-[11px] font-semibold">
                Volume
              </Label>
              <input
                id="market-sound-volume"
                type="range"
                aria-label="Sound volume"
                min={0}
                max={100}
                value={Math.round(soundVolume * 100)}
                disabled={!sound || exporting}
                onChange={(e) => setSoundVolume(Number(e.target.value) / 100)}
                className="w-20 accent-brand"
              />
              <span className="w-8 text-right text-[11px] tabular-nums text-muted-foreground">
                {Math.round(soundVolume * 100)}%
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={!sound || exporting}
              onClick={() => triggerUiSound("preview")}
            >
              <Volume2 className="mr-1.5 h-3.5 w-3.5" /> Test sound
            </Button>
          </div>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>
              {latestRows} available economies in {period} ·{" "}
              {data.rows.length.toLocaleString("en-GB")} source observations ·{" "}
              {sound
                ? `${soundStats.years} year ticks · ${soundStats.overtakes} sweeps · ${soundStats.leads} lead chimes${soundStats.entrants ? ` · ${soundStats.entrants} new entrants` : ""}`
                : "Silent video"}
            </span>
            {activeCue && (
              <span
                className="inline-flex items-center rounded bg-brand/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand"
                aria-live="polite"
              >
                {activeCue}
              </span>
            )}
          </p>
          <a
            className="block text-xs text-brand underline break-words"
            href={data.sourceUrl.startsWith("https://") ? data.sourceUrl : undefined}
            target="_blank"
            rel="noreferrer"
          >
            Source: {data.sourceName}
          </a>
          <p className="text-xs text-muted-foreground">
            Snapshot {data.capturedAt} · Source updated {data.sourceUpdated}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">{data.note}</p>
          <section
            ref={figuresBox}
            aria-label="Figures in this chart"
            className="space-y-2 border-t border-border pt-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="text-sm font-semibold">Figures loaded</h3>
              <p className="text-xs text-muted-foreground">
                {data.rows.length.toLocaleString("en-GB")} figures ·{" "}
                {loaded.names.toLocaleString("en-GB")} names · {years[0]} to {years.at(-1)}
              </p>
            </div>
            <div className="max-h-64 overflow-auto rounded-md border border-border bg-background">
              <table aria-label="Figures loaded" className="w-full text-left text-xs tabular-nums">
                <thead className="sticky top-0 bg-muted text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-1.5 font-semibold">
                      Year
                    </th>
                    <th scope="col" className="px-3 py-1.5 font-semibold">
                      Name
                    </th>
                    <th scope="col" className="px-3 py-1.5 text-right font-semibold">
                      Figure
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loaded.rows.map((r) => (
                    <tr key={`${r.year}:${r.country}`}>
                      <td className="px-3 py-1.5">{r.year}</td>
                      <td className="px-3 py-1.5">{r.country}</td>
                      <td className="px-3 py-1.5 text-right">{marketValue(r.value, data.unit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.rows.length > FIGURES_SHOWN && (
              <p className="text-xs text-muted-foreground">
                Showing the newest {FIGURES_SHOWN.toLocaleString("en-GB")} of{" "}
                {data.rows.length.toLocaleString("en-GB")}. Download figures gives the full list.
              </p>
            )}
          </section>
        </div>
        <fieldset disabled={exporting} className="min-w-0 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="market-title">Title</Label>
            <Input
              id="market-title"
              maxLength={100}
              value={data.title}
              onChange={(e) => patch("title", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="market-metric">Metric</Label>
            <Input
              id="market-metric"
              maxLength={100}
              value={data.metric}
              onChange={(e) => patch("metric", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Format</Label>
            <Select
              value={shape}
              onValueChange={(v) => {
                setShape(v as MarketShape);
                setPlaying(false);
              }}
            >
              <SelectTrigger aria-label="Chart format">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="wide">16:9 · Landscape</SelectItem>
                <SelectItem value="vertical">9:16 · Vertical</SelectItem>
                <SelectItem value="square">1:1 · Square</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>From</Label>
              <Select
                value={String(start)}
                onValueChange={(v) => {
                  setStart(Number(v));
                  setProgress(0);
                  setPlaying(false);
                }}
              >
                <SelectTrigger aria-label="Start year">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years
                    .filter((y) => y < end)
                    .map((y) => (
                      <SelectItem key={y} value={String(y)}>
                        {y}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>To</Label>
              <Select
                value={String(end)}
                onValueChange={(v) => {
                  setEnd(Number(v));
                  setProgress(0);
                  setPlaying(false);
                }}
              >
                <SelectTrigger aria-label="End year">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years
                    .filter((y) => y > start)
                    .map((y) => (
                      <SelectItem key={y} value={String(y)}>
                        {y}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="market-seconds">Seconds</Label>
              <Input
                id="market-seconds"
                type="number"
                min={10}
                max={180}
                value={seconds}
                onChange={(e) => {
                  setSeconds(Number(e.target.value));
                  setPlaying(false);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Ranking</Label>
              <Select value={String(top)} onValueChange={(v) => setTop(v === "5" ? 5 : 10)}>
                <SelectTrigger aria-label="Ranking size">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="5">Top 5</SelectItem>
                  <SelectItem value="10">Top 10</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Frame rate</Label>
            <Select value={String(fps)} onValueChange={(v) => setFps(v === "60" ? 60 : 30)}>
              <SelectTrigger aria-label="Frame rate">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="30">30 fps</SelectItem>
                <SelectItem value="60">60 fps</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground">
            {dims.width} × {dims.height} · MP4 where supported, otherwise WebM
          </p>
          <Button
            className="w-full bg-brand text-brand-foreground hover:bg-brand/90"
            disabled={exporting || !fontReady || !validRange}
            onClick={() => void exportVideo()}
          >
            {exporting ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Download className="mr-2 h-4 w-4" />
            )}
            {exporting && sending !== "clear"
              ? `Exporting ${Math.round(encoded * 100)}%`
              : "Export video"}
          </Button>
          <div
            className="space-y-2 rounded-lg border border-border bg-muted/30 p-2.5"
            role="group"
            aria-label="Clear and publish"
          >
            <div className="flex flex-wrap items-center gap-2">
              {stage === "draft" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={exporting || !fontReady || !validRange}
                  onClick={() => void clearChart()}
                >
                  {sending === "clear" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {sending === "clear" ? `Making video ${Math.round(encoded * 100)}%` : "Clear"}
                </Button>
              )}
              {stage === "cleared" && (
                <span className="inline-flex h-8 items-center rounded-md bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-600">
                  Cleared to publish
                </span>
              )}
              {stage === "cleared" && (
                <Button
                  size="sm"
                  className="bg-brand text-brand-foreground hover:bg-brand/90"
                  disabled={sending !== null}
                  onClick={() => void publishChart()}
                >
                  {sending === "publish" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="mr-1.5 h-3.5 w-3.5" />
                  )}{" "}
                  Publish now
                </Button>
              )}
              {stage === "published" && (
                <span className="inline-flex h-8 items-center rounded-md bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-600">
                  Published
                </span>
              )}
              {stage === "published" && retryablePages.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={sending !== null}
                  onClick={() => void publishChart()}
                >
                  {sending === "publish" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="mr-1.5 h-3.5 w-3.5" />
                  )}{" "}
                  Send to {retryablePages.map((p) => p.label).join(", ")}
                </Button>
              )}
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {stage === "draft"
                ? "Clear makes the video and holds it for the social pages. Nothing goes out until you press Publish now."
                : stage === "cleared"
                  ? "Publish now sends the chart to Facebook, X, LinkedIn and YouTube."
                  : "Change the chart to make and clear a new post."}
            </p>
            {stage === "cleared" && (
              <AirTimeControl
                name={data.title}
                airAt={airAt}
                busy={airBusy || sending !== null}
                onSet={(at) => void planAir(at)}
              />
            )}
            {sending === "publish" && (
              <p className="text-[11px] text-muted-foreground" role="status">
                Sending the chart to the social pages. Keep this window open.
              </p>
            )}
            {stage === "published" && pages.length > 0 && (
              <ul className="space-y-0.5 text-[11px]">
                {pages.map((page) => (
                  <li key={page.platform}>
                    {page.label}:{" "}
                    {page.state === "live" ? (
                      page.permalink ? (
                        <a
                          className="text-brand underline"
                          href={page.permalink}
                          target="_blank"
                          rel="noreferrer"
                        >
                          sent
                        </a>
                      ) : (
                        "sent"
                      )
                    ) : (
                      (page.error ?? "not sent")
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </fieldset>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <Button
          size="sm"
          disabled={exporting || saving || stage !== "draft"}
          title={
            stage === "draft"
              ? "Keep this chart on the card under Waiting clearance"
              : "Nothing has changed since this chart was cleared"
          }
          onClick={() => void saveToQueue()}
        >
          {saving ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Save className="mr-2 h-4 w-4" />
          )}{" "}
          Save to Waiting clearance
        </Button>
        <Button size="sm" variant="outline" disabled={exporting} onClick={saveProject}>
          <Download className="mr-2 h-4 w-4" /> Download project
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={exporting}
          onClick={() => upload.current?.click()}
        >
          <FileUp className="mr-2 h-4 w-4" /> Open project
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            download(
              new Blob([marketCsv(data)], { type: "text/csv" }),
              "mwenendo-chart-figures.csv",
            )
          }
        >
          <Download className="mr-2 h-4 w-4" /> Download figures
        </Button>
        <input
          ref={upload}
          type="file"
          accept=".csv,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importFile(file);
            e.target.value = "";
          }}
        />
      </div>
      <details
        open={sourceOpen}
        onToggle={(e) => setSourceOpen(e.currentTarget.open)}
        className="border-t border-border pt-3"
      >
        <summary className="cursor-pointer text-sm font-semibold">Dataset and source</summary>
        <fieldset disabled={exporting} className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="market-source">Source name</Label>
              <Input
                id="market-source"
                value={data.sourceName}
                maxLength={120}
                onChange={(e) => patch("sourceName", e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="market-source-url">Source URL</Label>
              <Input
                id="market-source-url"
                type="url"
                value={data.sourceUrl}
                onChange={(e) => patch("sourceUrl", e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="market-note">Methodology</Label>
            <Textarea
              id="market-note"
              value={data.note}
              maxLength={1200}
              onChange={(e) => patch("note", e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label>Figures are</Label>
            <Select
              value={data.unit}
              onValueChange={(v) => {
                setPlaying(false);
                setData((d) => ({ ...d, unit: v as MarketUnit }));
              }}
            >
              <SelectTrigger aria-label="Figures are">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="usd">US Dollars</SelectItem>
                <SelectItem value="number">Counts, written in full</SelectItem>
                <SelectItem value="percent">Per cent</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="market-csv">Figures · year, name, value · written in full</Label>
            <Textarea
              id="market-csv"
              className="h-40 font-mono text-xs"
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
            />
          </div>
          <Button size="sm" variant="outline" onClick={applyData}>
            Apply dataset
          </Button>
        </fieldset>
      </details>
    </div>
  );
}
