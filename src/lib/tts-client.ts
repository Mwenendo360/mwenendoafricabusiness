// Browser-based TTS using the Web Speech API (SpeechSynthesis).
// Free, no server calls, no credits. On Chrome/Edge the default voices are
// Google-provided ("Google US English", etc.). We prefer those when available.
//
// Public API is kept compatible with the previous server TTS client:
//   await streamTTS({ text, voice }, { onStart, onEnd, onError });
//   stopTTS();
//   chunkForTTS(text);

let _currentUtterance: SpeechSynthesisUtterance | null = null;
let _stopped = false;

function synth(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  return window.speechSynthesis ?? null;
}

export function stopTTS() {
  _stopped = true;
  _currentUtterance = null;
  try {
    synth()?.cancel();
  } catch {}
}

export interface TTSRequest {
  text: string;
  voice?: string;
  provider?: "auto" | "gemini" | "elevenlabs";
  speed?: number;
  instructions?: string;
}

export interface TTSCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: Error) => void;
}

// Voices populate asynchronously in some browsers.
function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    const s = synth();
    if (!s) return resolve([]);
    const existing = s.getVoices();
    if (existing && existing.length) return resolve(existing);
    let done = false;
    const handler = () => {
      if (done) return;
      done = true;
      resolve(s.getVoices());
    };
    s.addEventListener("voiceschanged", handler, { once: true });
    // Fallback in case the event never fires
    setTimeout(() => {
      if (done) return;
      done = true;
      resolve(s.getVoices());
    }, 1500);
  });
}

export async function listBrowserVoices(): Promise<SpeechSynthesisVoice[]> {
  return loadVoices();
}

function pickVoice(
  voices: SpeechSynthesisVoice[],
  requested?: string,
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  if (requested) {
    const exact = voices.find((v) => v.name === requested || v.voiceURI === requested);
    if (exact) return exact;
  }
  // Prefer Google English voices
  const google = voices.find((v) => /google/i.test(v.name) && /en[-_]/i.test(v.lang));
  if (google) return google;
  const anyGoogle = voices.find((v) => /google/i.test(v.name));
  if (anyGoogle) return anyGoogle;
  const en = voices.find((v) => /^en\b/i.test(v.lang));
  return en ?? voices[0];
}

export async function streamTTS(req: TTSRequest, cbs: TTSCallbacks = {}): Promise<void> {
  stopTTS();
  _stopped = false;

  const s = synth();
  if (!s) {
    cbs.onError?.(new Error("Speech synthesis not supported in this browser"));
    return;
  }

  const text = (req.text ?? "").trim();
  if (!text) {
    cbs.onEnd?.();
    return;
  }

  const voices = await loadVoices();
  if (_stopped) return;
  const voice = pickVoice(voices, req.voice);

  return new Promise<void>((resolve) => {
    const utter = new SpeechSynthesisUtterance(text);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    }
    utter.rate = Math.min(2, Math.max(0.5, req.speed ?? 1));
    utter.pitch = 1;
    utter.volume = 1;
    utter.onstart = () => cbs.onStart?.();
    utter.onend = () => {
      _currentUtterance = null;
      cbs.onEnd?.();
      resolve();
    };
    utter.onerror = (e) => {
      _currentUtterance = null;
      // "canceled"/"interrupted" fire whenever we stop on purpose — ignore those.
      const errName = (e as SpeechSynthesisErrorEvent).error;
      if (errName !== "canceled" && errName !== "interrupted") {
        cbs.onError?.(new Error(`Speech error: ${errName ?? "unknown"}`));
      }
      resolve();
    };
    _currentUtterance = utter;
    s.speak(utter);
  });
}

// Kept for API compatibility with prior chunked callers. The Web Speech API
// handles arbitrarily long text itself, so we return a single chunk.
export function chunkForTTS(text: string, _maxWords = 400): string[] {
  const trimmed = (text ?? "").trim();
  return trimmed ? [trimmed] : [];
}
