// Browser-safe podcast studio template: a dark studio with every speaker on
// screen side by side for the whole episode. The one talking is lit with a red
// frame and moving sound bars; the others are dimmed. The pictures are never
// still: everyone breathes and sways, the speaker leans in and nods with their
// voice, listeners turn towards them and nod now and then, and a speaker with a
// listening clip is drawn from it whenever they are not talking, so they blink
// and react like someone in the room. A speaker's photo is
// always shown whole inside its frame, over a soft copy of itself that fills the
// rest, so no head or shoulder is cropped. A slim top line carries
// the Mwenendo logo, a PODCAST label and the wordmark; the episode title sits
// in a broadcast-style bar at the foot, with the captions just above it.
import { CARD_CRIMSON, CARD_GREEN, CARD_INK, drawLogoFitted } from "./card-canvas";
import { drawCaption, type CaptionWord } from "./reel-captions";
import { tvTextFont, tvTitleFont } from "./reel-template";
import { seatLabel, type PodcastSeat } from "./podcast-script";

type Drawable = CanvasImageSource & { width: number; height: number };

export type StudioSpeaker = {
  name: string;
  title: string;
  seat: PodcastSeat;
  portrait: Drawable | null;
  /** A moving picture of this speaker saying the current turn, already at the right frame; drawn in place of the still photo. */
  talking?: Drawable | null;
  /** A moving picture of this speaker listening (blinking, small reactions), already at the right frame; drawn whenever they have no talking clip. */
  listening?: Drawable | null;
};
export type StudioFrame = {
  title: string;
  /** "Interview", "Panel discussion" or "Debate". */
  format: string;
  speakers: StudioSpeaker[];
  /** Who is talking, and who was before them (fading out). */
  active: number;
  previous: number;
  /** How long the current speaker has had the floor. */
  sinceMs: number;
  /** How loud the voice is at this moment, 0 to 1. */
  level: number;
  /** The same loudness smoothed over a moment, which moves the speaker's picture; the level is used when absent. */
  energy?: number;
  ms: number;
  logo: Drawable | null;
  /** The words of the current turn, when captions are on. */
  words?: CaptionWord[] | undefined;
  /** The speakers' frames for this moment, when the camera has moved in on someone; the even layout is used when absent. */
  tiles?: Tile[] | undefined;
};

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
/** How long the light takes to move from one speaker to the next. */
export const SPEAKER_SWITCH_MS = 240;

export type Tile = { x: number; y: number; w: number; h: number };

/** How a presenter's picture is moved at one moment: shift in pixels, turn in radians, and size. */
export type PresenterPose = { dx: number; dy: number; rotate: number; scale: number };
/** A photo takes at most this share of its frame each way, which leaves it room to move without touching an edge. */
export const PORTRAIT_FIT = 0.92;
/** How far in from each side a photo fades into the soft copy behind it, as a share of its shorter side. */
const PORTRAIT_FEATHER = 0.05;
const TURN = Math.PI * 2;
const DEG = Math.PI / 180;
/** How far a listener's frame is darkened: enough to show who has the floor, light enough that their face and reactions stay clear. */
export const LISTENER_SHADE = 0.28;
/** Frame sizes the photo layers are made for, in steps of this many pixels. */
const LAYER_STEP = 48;
/** How long a listener's nod takes. */
const NOD_MS = 800;

/**
 * Where a presenter's picture sits at a moment of the episode. It depends only
 * on the time, so any frame can be drawn on its own and the preview matches the
 * recording.
 * - Everyone breathes and sways a little, each at their own pace.
 * - The one talking (lit towards 1) leans in and dips with the strength of their voice.
 * - Listeners turn slightly towards the speaker (toward: -1 left, 1 right) and nod every few seconds.
 * `unit` is the frame's height divided by 600, so movement keeps its proportion at any size.
 */
export function presenterPose(
  index: number,
  lit: number,
  energy: number,
  ms: number,
  toward: number,
  unit: number,
): PresenterPose {
  const on = clamp01(lit);
  const quiet = 1 - on;
  const voice = clamp01(energy) * on;
  const breath = Math.sin((ms / (3600 + index * 430)) * TURN + index * 1.7);
  const sway = Math.sin((ms / (7300 + index * 910)) * TURN + index * 2.3);
  const drift = Math.sin((ms / (11000 + index * 1300)) * TURN + index * 0.9);
  const every = 6000 + ((index * 1700) % 3000);
  const into = (ms + index * 2300) % every;
  const nod = into < NOD_MS ? Math.sin((into / NOD_MS) * Math.PI) ** 2 : 0;
  return {
    dx: (drift * 1.2 + toward * 2 * quiet) * unit,
    dy: (-breath * 1.6 - 2 * on + voice * 3.5 + nod * 1.8 * quiet) * unit,
    rotate: (sway * 0.35 + toward * 0.45 * quiet + voice * 0.25 * Math.sin(ms / 900 + index)) * DEG,
    scale: 1 + 0.002 * breath + 0.028 * on,
  };
}

/** Where a speaker's photo sits in its frame: the whole photo, as large as the frame allows, in the middle. Nothing is cropped. */
export function portraitBox(pw: number, ph: number, tile: Tile): Tile {
  const scale = Math.min(tile.w / Math.max(1, pw), tile.h / Math.max(1, ph)) * PORTRAIT_FIT;
  const w = pw * scale;
  const h = ph * scale;
  return { x: tile.x + (tile.w - w) / 2, y: tile.y + (tile.h - h) / 2, w, h };
}

type PortraitLayers = { back: HTMLCanvasElement; front: HTMLCanvasElement };
const portraitLayers = new WeakMap<object, Map<string, PortraitLayers>>();

/**
 * The two pictures a frame is built from, made once per photo and frame size: a soft, dark copy that fills
 * the frame, and the whole photo with its sides faded so it sits on that copy without a hard line.
 * Null where no canvas can be made (outside a browser); the photo is then drawn as it is.
 */
function layersFor(portrait: Drawable, tile: Tile, box: Tile): PortraitLayers | null {
  if (typeof document === "undefined") return null;
  const key = `${Math.round(tile.w)}x${Math.round(tile.h)}`;
  let sizes = portraitLayers.get(portrait);
  if (!sizes) {
    sizes = new Map();
    portraitLayers.set(portrait, sizes);
  }
  const ready = sizes.get(key);
  if (ready) return ready;
  const pw = portrait.width || tile.w;
  const ph = portrait.height || tile.h;
  const make = (w: number, h: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w));
    canvas.height = Math.max(1, Math.round(h));
    return canvas;
  };
  // Soft copy: the photo filling the frame, drawn very small and scaled back up, which blurs it in every browser.
  const small = make(tile.w / 24, tile.h / 24);
  const smallCtx = small.getContext("2d");
  const back = make(tile.w, tile.h);
  const backCtx = back.getContext("2d");
  const front = make(box.w, box.h);
  const frontCtx = front.getContext("2d");
  if (!smallCtx || !backCtx || !frontCtx) return null;
  const fill = Math.max(small.width / pw, small.height / ph) * 1.25;
  smallCtx.drawImage(
    portrait,
    (small.width - pw * fill) / 2,
    (small.height - ph * fill) * 0.3,
    pw * fill,
    ph * fill,
  );
  backCtx.imageSmoothingEnabled = true;
  backCtx.imageSmoothingQuality = "high";
  backCtx.drawImage(small, 0, 0, back.width, back.height);
  backCtx.fillStyle = "rgba(11,11,12,0.5)";
  backCtx.fillRect(0, 0, back.width, back.height);
  // The photo itself, whole, with each side faded out.
  frontCtx.imageSmoothingEnabled = true;
  frontCtx.imageSmoothingQuality = "high";
  frontCtx.drawImage(portrait, 0, 0, front.width, front.height);
  const fade = Math.min(front.width, front.height) * PORTRAIT_FEATHER;
  frontCtx.globalCompositeOperation = "destination-in";
  for (const across of [true, false]) {
    const length = across ? front.width : front.height;
    const edge = Math.min(0.5, fade / length);
    const mask = across
      ? frontCtx.createLinearGradient(0, 0, length, 0)
      : frontCtx.createLinearGradient(0, 0, 0, length);
    mask.addColorStop(0, "rgba(0,0,0,0)");
    mask.addColorStop(edge, "rgba(0,0,0,1)");
    mask.addColorStop(1 - edge, "rgba(0,0,0,1)");
    mask.addColorStop(1, "rgba(0,0,0,0)");
    frontCtx.fillStyle = mask;
    frontCtx.fillRect(0, 0, front.width, front.height);
  }
  if (sizes.size >= 16) sizes.clear();
  const layers = { back, front };
  sizes.set(key, layers);
  return layers;
}

/** Where everything sits for a frame size: the top line, the speakers, the captions and the title bar at the foot. */
export function studioLayout(w: number, h: number) {
  const tall = h > w;
  const side = tall ? 36 : 44;
  const stripe = 8;
  const titleH = tall ? 232 : 112;
  const titleBottom = h - stripe - (tall ? 28 : 16);
  const titleTop = titleBottom - titleH;
  const captionH = tall ? 96 : 68;
  const captionY = titleTop - (tall ? 14 : 8) - captionH / 2;
  return {
    tall,
    side,
    stripe,
    head: { y: tall ? 40 : 20, logo: tall ? 84 : 56 },
    stage: { top: tall ? 148 : 92, bottom: captionY - captionH / 2 - (tall ? 12 : 8) },
    caption: { centreY: captionY, size: tall ? 38 : 30 },
    title: { x: side, y: titleTop, w: w - side * 2, h: titleH },
  };
}

/** Where each speaker sits: one row on a wide picture, a column (or two by two for four) on a vertical one. */
export function studioTiles(count: number, w: number, h: number): Tile[] {
  const { tall, side, stage } = studioLayout(w, h);
  const { top, bottom } = stage;
  const gap = tall ? 18 : 22;
  const n = Math.max(1, count);
  const cols = tall ? (n === 4 ? 2 : 1) : n;
  const rows = Math.ceil(n / cols);
  const tw = (w - side * 2 - gap * (cols - 1)) / cols;
  const th = (bottom - top - gap * (rows - 1)) / rows;
  return Array.from({ length: n }, (_, i) => ({
    x: side + (i % cols) * (tw + gap),
    y: top + Math.floor(i / cols) * (th + gap),
    w: tw,
    h: th,
  }));
}

/** Breaks a title into lines that fit, shrinking the type until it takes `maxLines` or fewer; the last line is cut if it still runs over. */
export function fitTitle(
  measure: (text: string, px: number) => number,
  title: string,
  room: number,
  maxLines: number,
  maxPx: number,
  minPx: number,
): { lines: string[]; px: number } {
  const wrap = (px: number) => {
    const lines: string[] = [];
    let line = "";
    for (const word of title.split(" ").filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, px) > room) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  };
  let px = maxPx;
  let lines = wrap(px);
  while (
    (lines.length > maxLines || lines.some((line) => measure(line, px) > room)) &&
    px > minPx
  ) {
    px -= 2;
    lines = wrap(px);
  }
  if (lines.length > maxLines)
    lines = [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(" ")];
  return { lines, px };
}

export function fitLine(ctx: CanvasRenderingContext2D, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > room) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");

function drawTile(
  ctx: CanvasRenderingContext2D,
  tile: Tile,
  speaker: StudioSpeaker,
  index: number,
  lit: number,
  level: number,
  ms: number,
  energy: number,
  toward: number,
) {
  const { x, y, w, h } = tile;
  const radius = Math.min(26, w * 0.06);
  // The speaker with the floor sits a touch larger.
  const grow = 1 + 0.018 * lit;
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.scale(grow, grow);
  ctx.translate(-(x + w / 2), -(y + h / 2));

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.clip();
  const wall = ctx.createLinearGradient(x, y, x, y + h);
  wall.addColorStop(0, "#232327");
  wall.addColorStop(1, "#101012");
  ctx.fillStyle = wall;
  ctx.fillRect(x, y, w, h);
  // The whole photo is shown, never cropped; a soft copy of it fills whatever the photo leaves of the frame.
  const box = speaker.portrait
    ? portraitBox(speaker.portrait.width || w, speaker.portrait.height || h, tile)
    : null;
  // The layers are made for a few frame sizes only and drawn to fit, so a frame that is changing size does not make new ones every moment.
  const made = {
    x: 0,
    y: 0,
    w: Math.ceil(w / LAYER_STEP) * LAYER_STEP,
    h: Math.ceil(h / LAYER_STEP) * LAYER_STEP,
  };
  const layers =
    speaker.portrait && box
      ? layersFor(
          speaker.portrait,
          made,
          portraitBox(speaker.portrait.width || w, speaker.portrait.height || h, made),
        )
      : null;
  if (layers) ctx.drawImage(layers.back, x, y, w, h);
  // The person moves inside the frame, turning about the chest line; the frame, name and light stay put.
  // A lip-synced clip carries the speaker's own movement, so the nod that follows the voice is left out.
  // A listening clip carries blinks and small reactions; the turn towards the speaker and the nods are still added to it.
  const live = speaker.portrait ? (speaker.talking ?? speaker.listening ?? null) : null;
  const pose = presenterPose(
    index,
    lit,
    speaker.portrait && speaker.talking ? 0 : energy,
    ms,
    toward,
    h / 600,
  );
  const pivotX = x + w / 2;
  const pivotY = y + h * 0.62;
  ctx.save();
  ctx.translate(pivotX + pose.dx, pivotY + pose.dy);
  ctx.rotate(pose.rotate);
  ctx.scale(pose.scale, pose.scale);
  ctx.translate(-pivotX, -pivotY);
  if (speaker.portrait && box) {
    ctx.drawImage(live ?? (layers ? layers.front : speaker.portrait), box.x, box.y, box.w, box.h);
  } else {
    const r = Math.min(w, h) * 0.24;
    const cx = x + w / 2;
    const cy = y + h * 0.4;
    const fills = [CARD_CRIMSON, CARD_GREEN, "#F4F4F5", "#3A3A40"];
    const fill = fills[index % fills.length] ?? CARD_CRIMSON;
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.beginPath();
    ctx.arc(cx, cy, r * (1.22 + 0.1 * level * lit), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fill === "#F4F4F5" ? CARD_INK : "#FFFFFF";
    ctx.font = tvTitleFont(700, Math.round(r * 0.82));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initials(speaker.name), cx, cy + r * 0.04);
  }
  ctx.restore();
  // Name plate: a dark fade so the name reads over any picture.
  const plate = ctx.createLinearGradient(x, y + h * 0.56, x, y + h);
  plate.addColorStop(0, "rgba(11,11,12,0)");
  plate.addColorStop(0.5, "rgba(11,11,12,0.8)");
  plate.addColorStop(1, "rgba(11,11,12,0.96)");
  ctx.fillStyle = plate;
  ctx.fillRect(x, y + h * 0.56, w, h * 0.44);
  // People who are listening sit back in the dark.
  ctx.fillStyle = `rgba(11,11,12,${LISTENER_SHADE * (1 - lit)})`;
  ctx.fillRect(x, y, w, h);

  const pad = Math.max(16, w * 0.045);
  const nameSize = Math.round(Math.min(34, Math.max(20, w * 0.062)));
  const titleSize = Math.round(nameSize * 0.6);
  const seatSize = Math.round(nameSize * 0.44);
  const barsRoom = nameSize * 1.9;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const baseY = y + h - pad;
  ctx.font = tvTextFont(500, titleSize);
  ctx.fillStyle = "rgba(255,255,255,0.78)";
  if (speaker.title.trim())
    ctx.fillText(fitLine(ctx, speaker.title.trim(), w - pad * 2 - barsRoom), x + pad, baseY);
  const nameY = speaker.title.trim() ? baseY - titleSize * 1.45 : baseY;
  ctx.font = tvTitleFont(700, nameSize);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(fitLine(ctx, speaker.name, w - pad * 2 - barsRoom), x + pad, nameY);
  // Seat label above the name: the host in red, everyone else outlined.
  const seat = seatLabel(speaker.seat).toUpperCase();
  ctx.font = tvTitleFont(700, seatSize);
  const seatW = ctx.measureText(seat).width + seatSize * 1.3;
  const seatH = seatSize * 1.9;
  const seatY = nameY - nameSize * 1.05 - seatH;
  ctx.beginPath();
  ctx.roundRect(x + pad, seatY, seatW, seatH, seatH / 2);
  if (speaker.seat === "host") {
    ctx.fillStyle = CARD_CRIMSON;
    ctx.fill();
  } else {
    ctx.fillStyle = "rgba(11,11,12,0.55)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.6)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.fillStyle = "#FFFFFF";
  ctx.textBaseline = "middle";
  ctx.fillText(seat, x + pad + seatSize * 0.65, seatY + seatH / 2 + seatSize * 0.05);

  // Sound bars beside the name move with the speaker's own voice.
  if (lit > 0.02) {
    const bars = 5;
    const barW = Math.max(4, nameSize * 0.16);
    const barGap = barW * 0.7;
    const maxH = nameSize * 1.5;
    const startX = x + w - pad - bars * barW - (bars - 1) * barGap;
    ctx.globalAlpha = lit;
    ctx.fillStyle = "#FFFFFF";
    for (let i = 0; i < bars; i += 1) {
      const wave = 0.55 + 0.45 * Math.sin(ms / 85 + i * 1.9);
      const bh = Math.max(barW, maxH * (0.14 + 0.86 * clamp01(level) * wave));
      ctx.beginPath();
      ctx.roundRect(startX + i * (barW + barGap), baseY - maxH / 2 - bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // Frame: a quiet line for listeners, red with a glow for the speaker.
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.lineWidth = 2;
  ctx.stroke();
  if (lit > 0.02) {
    ctx.globalAlpha = lit;
    ctx.shadowColor = CARD_CRIMSON;
    ctx.shadowBlur = 28;
    ctx.strokeStyle = CARD_CRIMSON;
    ctx.lineWidth = 6;
    ctx.stroke();
  }
  ctx.restore();
}

/** Draws one frame of a podcast episode. */
export function drawPodcastFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: StudioFrame,
) {
  const layout = studioLayout(w, h);
  const { tall, side, stripe } = layout;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = CARD_INK;
  ctx.fillRect(0, 0, w, h);
  // Studio light: a soft red wash from one top corner and green from the opposite bottom one.
  const red = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(w, h) * 0.75);
  red.addColorStop(0, "rgba(200,16,46,0.30)");
  red.addColorStop(1, "rgba(200,16,46,0)");
  ctx.fillStyle = red;
  ctx.fillRect(0, 0, w, h);
  const green = ctx.createRadialGradient(w, h, 0, w, h, Math.max(w, h) * 0.7);
  green.addColorStop(0, "rgba(0,132,61,0.22)");
  green.addColorStop(1, "rgba(0,132,61,0)");
  ctx.fillStyle = green;
  ctx.fillRect(0, 0, w, h);

  // Top line: logo and PODCAST label on the left, the wordmark on the right. Nothing else, so the speakers have the room.
  const { y: headY, logo: logoBox } = layout.head;
  if (frame.logo) drawLogoFitted(ctx, frame.logo, side, headY, logoBox);
  const midY = headY + logoBox / 2;
  const pillSize = tall ? 22 : 18;
  ctx.font = tvTitleFont(700, pillSize);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const pillText = "PODCAST";
  const pillW = ctx.measureText(pillText).width + pillSize * 1.5;
  const pillH = pillSize * 1.9;
  const pillX = side + logoBox + (tall ? 18 : 14);
  ctx.fillStyle = CARD_CRIMSON;
  ctx.beginPath();
  ctx.roundRect(pillX, midY - pillH / 2, pillW, pillH, 6);
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(pillText, pillX + pillSize * 0.75, midY + 1);
  ctx.font = tvTitleFont(600, tall ? 22 : 18);
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.textAlign = "right";
  ctx.fillText("mwenendoafrica.business", w - side, midY + 1);
  ctx.textAlign = "left";

  const tiles =
    frame.tiles?.length === frame.speakers.length
      ? frame.tiles
      : studioTiles(frame.speakers.length, w, h);
  const arrive = ease(frame.sinceMs / SPEAKER_SWITCH_MS);
  const speaking = tiles[frame.active];
  frame.speakers.forEach((speaker, i) => {
    const tile = tiles[i];
    if (!tile) return;
    const lit =
      i === frame.active
        ? frame.previous === frame.active
          ? 1
          : arrive
        : i === frame.previous
          ? 1 - arrive
          : 0;
    // Which way the speaker is from here; people stacked one above the other do not turn.
    const toward =
      speaking && i !== frame.active
        ? Math.sign(Math.round(speaking.x + speaking.w / 2 - tile.x - tile.w / 2))
        : 0;
    drawTile(
      ctx,
      tile,
      speaker,
      i,
      lit,
      i === frame.active ? frame.level : 0,
      frame.ms,
      i === frame.active ? (frame.energy ?? frame.level) : 0,
      toward,
    );
  });

  if (frame.words?.length) drawCaption(ctx, w, h, side, frame.words, frame.ms, layout.caption);

  // Title bar at the foot: a red edge, the kind of conversation, then the episode title in large type.
  const bar = layout.title;
  const edge = tall ? 10 : 8;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(bar.x, bar.y, bar.w, bar.h, 14);
  ctx.clip();
  const plate = ctx.createLinearGradient(bar.x, 0, bar.x + bar.w, 0);
  plate.addColorStop(0, "rgba(255,255,255,0.13)");
  plate.addColorStop(1, "rgba(255,255,255,0.04)");
  ctx.fillStyle = plate;
  ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
  ctx.fillStyle = CARD_CRIMSON;
  ctx.fillRect(bar.x, bar.y, edge, bar.h);
  ctx.restore();

  const padX = edge + (tall ? 24 : 22);
  const textX = bar.x + padX;
  const room = bar.w - padX - (tall ? 24 : 22);
  const kickerSize = tall ? 22 : 17;
  const kickerY = bar.y + (tall ? 40 : 26);
  ctx.textBaseline = "middle";
  ctx.fillStyle = CARD_GREEN;
  ctx.beginPath();
  ctx.arc(textX + kickerSize * 0.28, kickerY, kickerSize * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = tvTitleFont(700, kickerSize);
  ctx.fillStyle = "rgba(255,255,255,0.78)";
  ctx.fillText(frame.format.toUpperCase(), textX + kickerSize * 0.95, kickerY + 1);

  const title = frame.title.replace(/\s+/g, " ").trim();
  const measure = (text: string, px: number) => {
    ctx.font = tvTitleFont(700, px);
    return ctx.measureText(text).width;
  };
  const fitted = fitTitle(measure, title, room, tall ? 3 : 2, tall ? 52 : 44, tall ? 30 : 24);
  const lineH = fitted.px * 1.14;
  const areaTop = kickerY + kickerSize * 0.9;
  const areaBottom = bar.y + bar.h - (tall ? 22 : 12);
  const startY =
    areaTop + Math.max(0, (areaBottom - areaTop - lineH * fitted.lines.length) / 2) + lineH / 2;
  ctx.font = tvTitleFont(700, fitted.px);
  ctx.fillStyle = "#FFFFFF";
  fitted.lines.forEach((line, i) =>
    ctx.fillText(fitLine(ctx, line, room), textX, startY + i * lineH),
  );

  // Foot: the brand stripe.
  ctx.fillStyle = CARD_CRIMSON;
  ctx.fillRect(0, h - stripe, w / 3, stripe);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(w / 3, h - stripe, w / 3, stripe);
  ctx.fillStyle = CARD_GREEN;
  ctx.fillRect((w / 3) * 2, h - stripe, w / 3 + 1, stripe);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
}
