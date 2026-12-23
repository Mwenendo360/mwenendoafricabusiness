import { useState, useCallback, useEffect } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Play, Square, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { streamTTS, stopTTS, listBrowserVoices } from "@/lib/tts-client";

interface Props {
  text: string;
  defaultVoice?: string;
  className?: string;
  size?: "sm" | "default" | "lg" | "icon";
  variant?: "default" | "outline" | "ghost" | "secondary";
  label?: string;
}

export function TTSButton({
  text,
  defaultVoice,
  className,
  size = "sm",
  variant = "outline",
  label = "Listen",
}: Props) {
  const [voice, setVoice] = useState<string | undefined>(defaultVoice);
  const [playing, setPlaying] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    let cancelled = false;
    listBrowserVoices().then((vs) => {
      if (cancelled) return;
      setVoices(vs);
      if (!voice) {
        const google = vs.find((v) => /google/i.test(v.name) && /en[-_]/i.test(v.lang));
        if (google) setVoice(google.name);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [voice]);

  useEffect(() => () => stopTTS(), []);

  const handleStop = useCallback(() => {
    stopTTS();
    setPlaying(false);
  }, []);

  const handlePlay = useCallback(async () => {
    const trimmed = (text ?? "").trim();
    if (!trimmed) {
      toast.error("Nothing to read");
      return;
    }
    setPlaying(true);
    await new Promise<void>((resolve) => {
      streamTTS(
        { text: trimmed, voice },
        {
          onEnd: () => resolve(),
          onError: (err) => {
            toast.error(err.message);
            resolve();
          },
        },
      );
    });
    setPlaying(false);
  }, [text, voice]);

  // Group voices: Google first, then the rest. Limit to English by default.
  const englishVoices = voices.filter((v) => /^en\b/i.test(v.lang));
  const otherVoices = voices.filter((v) => !/^en\b/i.test(v.lang));

  return (
    <div className={className}>
      <div className="inline-flex items-center gap-1">
        <Button
          type="button"
          size={size}
          variant={variant}
          onClick={playing ? handleStop : handlePlay}
        >
          {playing ? <Square className="size-4" /> : <Play className="size-4" />}
          <span className="ml-1.5">{playing ? "Stop" : label}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size={size} variant={variant} title="Voice">
              <Volume2 className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-[60vh] overflow-y-auto">
            <DropdownMenuLabel>Browser voices (Google TTS)</DropdownMenuLabel>
            {englishVoices.length === 0 && (
              <DropdownMenuItem disabled className="text-xs">
                Loading voices…
              </DropdownMenuItem>
            )}
            {englishVoices.map((v) => (
              <DropdownMenuItem
                key={v.voiceURI}
                onSelect={() => setVoice(v.name)}
                className={voice === v.name ? "bg-accent" : ""}
              >
                {v.name} <span className="ml-2 text-[10px] text-muted-foreground">{v.lang}</span>
              </DropdownMenuItem>
            ))}
            {otherVoices.length > 0 && (
              <>
                <DropdownMenuLabel>Other languages</DropdownMenuLabel>
                {otherVoices.map((v) => (
                  <DropdownMenuItem
                    key={v.voiceURI}
                    onSelect={() => setVoice(v.name)}
                    className={voice === v.name ? "bg-accent" : ""}
                  >
                    {v.name}{" "}
                    <span className="ml-2 text-[10px] text-muted-foreground">{v.lang}</span>
                  </DropdownMenuItem>
                ))}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
