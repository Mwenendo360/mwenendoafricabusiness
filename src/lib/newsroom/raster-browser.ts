// Browser-side rasteriser for Mwenendo card artwork.
//
// The published server runtime does not allow WebAssembly, so the finished SVG
// composed on the server is turned into a PNG here, in the newsroom tab. The
// layout, wording, typeface and branding are unchanged: only the place where
// the picture is drawn moves.

import montserratUrl from "@/assets/montserrat-extrabold.ttf?url";

let ready: Promise<typeof import("@resvg/resvg-wasm")> | null = null;
let fontBytes: Promise<Uint8Array> | null = null;

async function loadEngine() {
  ready ??= (async () => {
    const mod = await import("@resvg/resvg-wasm");
    const response = await fetch("/wasm/resvg.wasm");
    if (!response.ok) throw new Error("The card drawing engine could not be loaded.");
    await mod.initWasm(response);
    return mod;
  })();
  return ready;
}

async function loadFont(): Promise<Uint8Array> {
  fontBytes ??= (async () => {
    const response = await fetch(montserratUrl);
    if (!response.ok) throw new Error("The card typeface could not be loaded.");
    return new Uint8Array(await response.arrayBuffer());
  })();
  return fontBytes;
}

/** Draws an SVG card into PNG bytes. */
export async function rasteriseCardSvg(svg: string): Promise<Uint8Array> {
  const [mod, font] = await Promise.all([loadEngine(), loadFont()]);
  const renderer = new mod.Resvg(svg, {
    font: { fontBuffers: [font], loadSystemFonts: false, defaultFontFamily: "Montserrat" },
    fitTo: { mode: "original" },
  });
  const rendered = renderer.render();
  const png = rendered.asPng();
  rendered.free();
  renderer.free();
  return png;
}

/** PNG bytes as a data URL, ready to send back to the newsroom store. */
export function pngDataUrl(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
  return `data:image/png;base64,${btoa(binary)}`;
}
