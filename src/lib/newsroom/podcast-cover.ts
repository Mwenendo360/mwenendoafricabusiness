// Browser-safe podcast episode cover: the Mwenendo podcast studio picture with
// the episode's title, the kind of conversation and the people in it. On a
// vertical cover the picture fills the frame and the words sit over its foot;
// on a wide cover the picture stands whole on the left with the words beside it.
import { CARD_CRIMSON, CARD_GREEN, CARD_INK } from "./card-canvas";
import { tvTextFont, tvTitleFont } from "./reel-template";
import { seatLabel } from "./podcast-script";
import { fitLine, fitTitle, initials, type StudioSpeaker } from "./podcast-template";

type Drawable = CanvasImageSource & { width: number; height: number };

export type PodcastCover = {
  title: string;
  /** "Interview", "Panel discussion" or "Debate". */
  format: string;
  speakers: StudioSpeaker[];
  /** The studio picture every cover is built on. */
  backdrop: Drawable;
};

/** Where the picture and the words sit for a cover size. */
export function coverLayout(w: number, h: number, speakerCount: number) {
  const tall = h > w;
  const stripe = 8;
  const columns = Math.min(2, Math.max(1, speakerCount));
  const rows = Math.ceil(Math.max(1, speakerCount) / columns);
  if (tall) {
    const side = 44;
    return {
      tall,
      stripe,
      columns,
      rows,
      pictureW: w,
      text: { x: side, w: w - side * 2, top: h * 0.4, bottom: h - stripe - 40 },
      title: { maxPx: 76, minPx: 42, lines: 3 },
      avatar: 31,
    };
  }
  // The picture is three wide by four high, so on a wide cover it keeps its full height and takes the left side.
  const pictureW = Math.round(h * 0.78);
  const x = pictureW + 52;
  return {
    tall,
    stripe,
    columns,
    rows,
    pictureW,
    text: { x, w: w - x - 52, top: 44, bottom: h - stripe - 44 },
    title: { maxPx: 70, minPx: 38, lines: 3 },
    avatar: 29,
  };
}

function drawFilled(
  ctx: CanvasRenderingContext2D,
  img: Drawable,
  x: number,
  y: number,
  w: number,
  h: number,
  anchorY: number,
) {
  const iw = img.width || w;
  const ih = img.height || h;
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) * anchorY, dw, dh);
}

function drawPerson(
  ctx: CanvasRenderingContext2D,
  speaker: StudioSpeaker,
  index: number,
  x: number,
  y: number,
  room: number,
  r: number,
) {
  const cx = x + r;
  const cy = y + r;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (speaker.portrait) drawFilled(ctx, speaker.portrait, x, y, r * 2, r * 2, 0.15);
  else {
    const fills = [CARD_CRIMSON, CARD_GREEN, "#F4F4F5", "#3A3A40"];
    const fill = fills[index % fills.length] ?? CARD_CRIMSON;
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, r * 2, r * 2);
    ctx.fillStyle = fill === "#F4F4F5" ? CARD_INK : "#FFFFFF";
    ctx.font = tvTitleFont(700, Math.round(r * 0.8));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initials(speaker.name), cx, cy + r * 0.05);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = speaker.seat === "host" ? CARD_CRIMSON : "#FFFFFF";
  ctx.lineWidth = 3;
  ctx.stroke();

  const textX = x + r * 2 + 14;
  const textRoom = room - r * 2 - 14;
  const nameSize = Math.round(r * 0.74);
  const roleSize = Math.round(r * 0.54);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = tvTitleFont(700, nameSize);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(fitLine(ctx, speaker.name, textRoom), textX, cy - 3);
  ctx.font = tvTextFont(500, roleSize);
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.fillText(
    fitLine(ctx, speaker.title.trim() || seatLabel(speaker.seat), textRoom),
    textX,
    cy + roleSize + 3,
  );
}

/** Draws an episode's cover. */
export function drawPodcastCover(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cover: PodcastCover,
) {
  const speakers = cover.speakers.slice(0, 4);
  const layout = coverLayout(w, h, speakers.length);
  const { tall, stripe, text, avatar } = layout;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = CARD_INK;
  ctx.fillRect(0, 0, w, h);

  if (tall) drawFilled(ctx, cover.backdrop, 0, 0, w, h, 0);
  else {
    // Behind the words: the same picture, out of focus and dark, so the two halves belong together.
    ctx.save();
    ctx.filter = "blur(28px)";
    drawFilled(ctx, cover.backdrop, -40, -40, w + 80, h + 80, 0.35);
    ctx.restore();
    ctx.fillStyle = "rgba(11,11,12,0.8)";
    ctx.fillRect(0, 0, w, h);
    // The picture itself, cut on a slant with a red and white edge.
    const lean = 58;
    const edge = (shift: number) => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(layout.pictureW + shift, 0);
      ctx.lineTo(layout.pictureW + shift - lean, h);
      ctx.lineTo(0, h);
      ctx.closePath();
    };
    ctx.fillStyle = "#FFFFFF";
    edge(16);
    ctx.fill();
    ctx.fillStyle = CARD_CRIMSON;
    edge(11);
    ctx.fill();
    ctx.save();
    edge(0);
    ctx.clip();
    drawFilled(ctx, cover.backdrop, 0, 0, layout.pictureW, h, 0);
    ctx.restore();
  }

  // Measure the words first, so they can sit as one block.
  const pillSize = tall ? 22 : 19;
  const pillH = pillSize * 1.9;
  const title = cover.title.replace(/\s+/g, " ").trim();
  const measure = (t: string, px: number) => {
    ctx.font = tvTitleFont(700, px);
    return ctx.measureText(t).width;
  };
  const fitted = fitTitle(
    measure,
    title,
    text.w,
    layout.title.lines,
    layout.title.maxPx,
    layout.title.minPx,
  );
  const lineH = fitted.px * 1.1;
  const rowH = avatar * 2 + 16;
  const peopleH = speakers.length ? layout.rows * rowH - 16 : 0;
  const blockH =
    pillH + 20 + lineH * fitted.lines.length + (speakers.length ? 22 + 4 + 22 + peopleH : 0);
  const top = tall
    ? Math.max(text.top, text.bottom - blockH)
    : text.top + Math.max(0, (text.bottom - text.top - blockH) / 2);

  if (tall) {
    // The foot of the picture goes dark under the words.
    const shade = ctx.createLinearGradient(0, top - 260, 0, h);
    shade.addColorStop(0, "rgba(11,11,12,0)");
    shade.addColorStop(0.42, "rgba(11,11,12,0.86)");
    shade.addColorStop(1, "rgba(11,11,12,0.97)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, top - 260, w, h - top + 260);
  }

  // The kind of conversation.
  let y = top;
  ctx.font = tvTitleFont(700, pillSize);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const pillText = cover.format.toUpperCase();
  const pillW = ctx.measureText(pillText).width + pillSize * 1.5;
  ctx.fillStyle = CARD_CRIMSON;
  ctx.beginPath();
  ctx.roundRect(text.x, y, pillW, pillH, 6);
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(pillText, text.x + pillSize * 0.75, y + pillH / 2 + 1);
  y += pillH + 20;

  // The episode title.
  ctx.font = tvTitleFont(700, fitted.px);
  ctx.fillStyle = "#FFFFFF";
  fitted.lines.forEach((line, i) =>
    ctx.fillText(fitLine(ctx, line, text.w), text.x, y + lineH * i + lineH / 2),
  );
  y += lineH * fitted.lines.length;

  // Who is in it.
  if (speakers.length) {
    y += 22;
    ctx.fillStyle = CARD_GREEN;
    ctx.fillRect(text.x, y, 72, 4);
    y += 4 + 22;
    const gap = 20;
    const cell = (text.w - gap * (layout.columns - 1)) / layout.columns;
    speakers.forEach((speaker, i) =>
      drawPerson(
        ctx,
        speaker,
        i,
        text.x + (i % layout.columns) * (cell + gap),
        y + Math.floor(i / layout.columns) * rowH,
        cell,
        avatar,
      ),
    );
  }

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
