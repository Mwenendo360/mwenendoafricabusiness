// Browser-only: writes a story video file one frame at a time instead of
// filming the screen as it plays. Every frame is drawn for its own exact
// moment and the narrator's reading is laid in at its exact offset, so the
// picture, captions and voice cannot drift apart or stall, however busy the
// computer is or whether the editor's tab is in view.

/** The moment, in milliseconds, each frame of a video shows: evenly spaced, none skipped. */
export function reelFrameTimes(durationMs: number, fps: number): number[] {
  const frames = Math.max(1, Math.round((durationMs * fps) / 1000));
  return Array.from({ length: frames }, (_, i) => (i * 1000) / fps);
}

/** How many sound samples a video of this length carries, so the sound ends on the last frame. */
export function reelSoundSamples(durationMs: number, fps: number, sampleRate: number): number {
  return Math.round((reelFrameTimes(durationMs, fps).length / fps) * sampleRate);
}

const SOUND_RATE = 48_000;

/** Lets the page repaint. Unlike a timer, this is not slowed down when the tab is in the background. */
const breathe = () =>
  new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });

/** The narrator's reading placed on a silent track exactly as long as the video. */
async function soundTrack(
  voice: AudioBuffer,
  leadMs: number,
  durationMs: number,
  fps: number,
): Promise<AudioBuffer> {
  const offline = new OfflineAudioContext(
    1,
    reelSoundSamples(durationMs, fps, SOUND_RATE),
    SOUND_RATE,
  );
  const source = offline.createBufferSource();
  source.buffer = voice;
  source.connect(offline.destination);
  source.start(leadMs / 1000);
  return offline.startRendering();
}

export type EncodedReel = { blob: Blob; mime: string; ext: string };

/**
 * Makes the video file from a canvas. `drawFrame` paints the canvas for a
 * moment in the video and resolves when it is ready to be captured. Returns
 * null when this browser cannot write video files this way, so the caller can
 * fall back to recording the screen.
 */
export async function encodeReel(input: {
  canvas: HTMLCanvasElement;
  durationMs: number;
  fps: number;
  bitrate: number;
  drawFrame: (ms: number) => Promise<void> | void;
  voice?: AudioBuffer | null;
  voiceLeadMs?: number;
  onProgress?: (p: number) => void;
}): Promise<EncodedReel | null> {
  if (typeof VideoEncoder === "undefined" || typeof OfflineAudioContext === "undefined")
    return null;
  const {
    Output,
    Mp4OutputFormat,
    WebMOutputFormat,
    BufferTarget,
    CanvasSource,
    AudioBufferSource,
    getFirstEncodableVideoCodec,
    getFirstEncodableAudioCodec,
  } = await import("mediabunny");
  const { canvas, durationMs, fps, bitrate, voice } = input;
  // MP4 with H.264 and AAC plays everywhere the video is posted; WebM is the fallback.
  const kinds = [
    {
      format: new Mp4OutputFormat({ fastStart: "in-memory" }),
      video: ["avc"] as const,
      audio: ["aac"] as const,
      mime: "video/mp4",
      ext: "mp4",
    },
    {
      format: new WebMOutputFormat(),
      video: ["vp9", "vp8"] as const,
      audio: ["opus"] as const,
      mime: "video/webm",
      ext: "webm",
    },
  ];
  for (const kind of kinds) {
    const videoCodec = await getFirstEncodableVideoCodec([...kind.video], {
      width: canvas.width,
      height: canvas.height,
      bitrate,
    });
    const audioCodec = voice
      ? await getFirstEncodableAudioCodec([...kind.audio], {
          numberOfChannels: 1,
          sampleRate: SOUND_RATE,
          bitrate: 128_000,
        })
      : null;
    if (!videoCodec || (voice && !audioCodec)) continue;
    const output = new Output({ format: kind.format, target: new BufferTarget() });
    const picture = new CanvasSource(canvas, { codec: videoCodec, bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(picture, { frameRate: fps });
    const sound =
      voice && audioCodec ? new AudioBufferSource({ codec: audioCodec, bitrate: 128_000 }) : null;
    if (sound) output.addAudioTrack(sound);
    try {
      await output.start();
      const times = reelFrameTimes(durationMs, fps);
      for (let i = 0; i < times.length; i += 1) {
        const ms = times[i] ?? 0;
        await input.drawFrame(ms);
        await picture.add(ms / 1000, 1 / fps);
        if (i % 6 === 0) {
          input.onProgress?.(i / times.length);
          await breathe();
        }
      }
      if (sound && voice)
        await sound.add(await soundTrack(voice, input.voiceLeadMs ?? 0, durationMs, fps));
      await output.finalize();
    } catch (e) {
      await output.cancel().catch(() => {
        /* already closed */
      });
      throw e;
    }
    const buffer = output.target.buffer;
    if (!buffer) return null;
    input.onProgress?.(1);
    return { blob: new Blob([buffer], { type: kind.mime }), mime: kind.mime, ext: kind.ext };
  }
  return null;
}
