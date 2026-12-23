// Draws pending card artwork in the newsroom tab.
//
// The published runtime cannot rasterise images on the server, so any Picture
// Post or Data Focus card created without artwork is finished here from the
// same deterministic template. No AI, no credits.

import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  attachComposedCardImage,
  listPendingCardImages,
} from "@/lib/newsroom/social-control.functions";
import {
  getDataCardSvg,
  listPendingDataCardImages,
  saveDataCardImage,
} from "@/lib/newsroom/data-card.functions";
import {
  CARD_TEMPLATE_VERSION,
  cardSize,
  drawCard,
  mergeCardSpec,
} from "@/lib/newsroom/card-canvas";
import { MWENENDO_LOGO_URL } from "@/components/brand/MwenendoLogo";
import { displayNewsMediaUrl } from "@/lib/newsroom/media-url";

const POLL_MS = 60_000;

function loadImage(src: string, cors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (cors) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("load failed"));
    image.src = src;
  });
}

/** Loads a picture without tainting the canvas, so the card can be exported. */
async function loadPhoto(rawUrl: string): Promise<HTMLImageElement | null> {
  const url = displayNewsMediaUrl(rawUrl);
  if (!url) return null;
  if (url.startsWith("data:") || url.startsWith("blob:")) {
    return loadImage(url, false).catch(() => null);
  }
  const relay = url.startsWith("/") ? url : `/api/public/img-proxy?url=${encodeURIComponent(url)}`;
  for (const href of [relay, url]) {
    try {
      const res = await fetch(href, { mode: href === url ? "cors" : "same-origin" });
      if (!res.ok) continue;
      const objectUrl = URL.createObjectURL(await res.blob());
      const image = await loadImage(objectUrl, false);
      URL.revokeObjectURL(objectUrl);
      return image;
    } catch {
      /* try the next route */
    }
  }
  return loadImage(url, true).catch(() => null);
}

export function useCardImageWorker(enabled = true) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const listPicture = useServerFn(listPendingCardImages);
  const attachPicture = useServerFn(attachComposedCardImage);
  const listData = useServerFn(listPendingDataCardImages);
  const cardSvg = useServerFn(getDataCardSvg);
  const saveData = useServerFn(saveDataCardImage);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      // Picture Posts: compose the house card over the stored photograph.
      const { rows } = await listPicture();
      if (rows.length) {
        const logo = await loadImage(MWENENDO_LOGO_URL, true).catch(() => null);
        for (const row of rows) {
          try {
            const spec = mergeCardSpec(JSON.parse(row.cardSpecJson) as unknown);
            // A card with no photograph yet is still drawn: the headline,
            // chip and ribbon must be visible the moment the post is created.
            const photo = spec.photoUrl ? await loadPhoto(spec.photoUrl) : null;
            if (!logo) continue;
            const { w, h } = cardSize(spec.aspect);
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) continue;
            drawCard(ctx, { ...spec, composed: false }, photo, logo);
            await attachPicture({
              data: {
                id: row.id,
                data_base64: canvas.toDataURL("image/png"),
                template_version: CARD_TEMPLATE_VERSION,
              },
            });
          } catch (e) {
            console.warn("[card-worker] picture post failed", (e as Error)?.message);
          }
        }
      }

      // Data Focus cards: rasterise the composed SVG.
      const { ids } = await listData();
      if (ids.length) {
        const { pngDataUrl, rasteriseCardSvg } = await import("@/lib/newsroom/raster-browser");
        for (const id of ids) {
          try {
            const { svg } = await cardSvg({ data: { id } });
            const png = await rasteriseCardSvg(svg);
            await saveData({ data: { id, png_base64: pngDataUrl(png) } });
          } catch (e) {
            console.warn("[card-worker] data card failed", (e as Error)?.message);
          }
        }
      }
    } catch (e) {
      console.warn("[card-worker] sweep failed", (e as Error)?.message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [attachPicture, cardSvg, listData, listPicture, saveData]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      void run();
    };
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled, run]);

  return { busy, run };
}
