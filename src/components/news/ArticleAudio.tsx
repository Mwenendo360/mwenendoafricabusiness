import { useEffect, useMemo, useRef, useState } from "react";
import { Headphones, Pause, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { narrationChunks, narrationText } from "@/lib/newsroom/narration";

/**
 * Listen-to-this-article player.
 *
 * Narration runs on the browser's built-in speech synthesis: it is free,
 * offline, instant, and consumes zero AI credits. Nothing here calls a paid
 * model. Browsers without the API simply hide the player.
 */
export function ArticleAudio({
  title,
  excerpt,
  body,
  author,
  className = "",
}: {
  title: string;
  excerpt?: string | null;
  body: string;
  author?: string | null;
  className?: string;
}) {
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<"idle" | "playing" | "paused">("idle");
  const [progress, setProgress] = useState(0);
  const idxRef = useRef(0);
  const stoppedRef = useRef(false);

  const chunks = useMemo(
    () => narrationChunks(narrationText({ title, excerpt, body, author })),
    [title, excerpt, body, author],
  );

  useEffect(() => {
    setSupported(typeof window !== "undefined" && "speechSynthesis" in window);
  }, []);

  // Never leave a page still talking.
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window)
        window.speechSynthesis.cancel();
    };
  }, []);

  const speakFrom = (start: number) => {
    const synth = window.speechSynthesis;
    stoppedRef.current = false;
    const next = (i: number) => {
      if (stoppedRef.current || i >= chunks.length) {
        if (!stoppedRef.current) {
          setState("idle");
          setProgress(100);
          idxRef.current = 0;
        }
        return;
      }
      idxRef.current = i;
      setProgress(Math.round((i / chunks.length) * 100));
      const u = new SpeechSynthesisUtterance(chunks[i]);
      u.rate = 1;
      u.pitch = 1;
      u.lang = "en-GB";
      u.onend = () => next(i + 1);
      u.onerror = () => next(i + 1);
      synth.speak(u);
    };
    next(start);
  };

  const play = () => {
    if (!chunks.length) return;
    const synth = window.speechSynthesis;
    if (state === "paused") {
      synth.resume();
      setState("playing");
      return;
    }
    synth.cancel();
    setState("playing");
    speakFrom(0);
  };

  const pause = () => {
    window.speechSynthesis.pause();
    setState("paused");
  };

  const stop = () => {
    stoppedRef.current = true;
    window.speechSynthesis.cancel();
    setState("idle");
    setProgress(0);
    idxRef.current = 0;
  };

  if (!supported || !chunks.length) return null;

  return (
    <div
      className={`flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 ${className}`}
    >
      <Headphones className="h-4 w-4 shrink-0 text-primary" />
      <Button
        type="button"
        size="sm"
        variant={state === "playing" ? "secondary" : "default"}
        onClick={state === "playing" ? pause : play}
        aria-label={state === "playing" ? "Pause article audio" : "Play article audio"}
      >
        {state === "playing" ? (
          <Pause className="mr-1.5 h-4 w-4" />
        ) : (
          <Play className="mr-1.5 h-4 w-4" />
        )}
        {state === "playing" ? "Pause" : state === "paused" ? "Resume" : "Listen"}
      </Button>
      {state !== "idle" && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={stop}
          aria-label="Stop article audio"
        >
          <Square className="h-4 w-4" />
        </Button>
      )}
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${progress}%` }}
        />
      </div>
      <span className="hidden text-[11px] text-muted-foreground sm:inline">
        Listen to this article
      </span>
    </div>
  );
}
