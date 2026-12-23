// Aligns a script with the cast of a multi-speaker video format.
// A monologue is split across the selected characters, and an existing
// dialogue script is relabelled so its speaker names match the cast.

import { parseScript, splitText } from "./script-parser";

/** Distribute a script across `names`, labelling every line "Name: text". */
export function applyCastToScript(script: string, names: string[]): string {
  const cast = names.map((n) => n.trim()).filter(Boolean);
  if (cast.length < 2) return script;
  const raw = script.trim();
  if (!raw) return raw;

  const { lines, speakers } = parseScript(raw);
  if (!lines.length) return raw;

  const labelled = speakers.length > 1 || speakers[0] !== "Narrator";

  if (labelled) {
    // Map each detected speaker onto a cast member, preserving turn order.
    const map = new Map<string, string>();
    speakers.forEach((s, i) => {
      const exact = cast.find((c) => c.toLowerCase() === s.toLowerCase());
      map.set(s, exact ?? cast[i % cast.length]!);
    });
    return lines.map((l) => `${map.get(l.speaker) ?? cast[0]}: ${l.text}`).join("\n\n");
  }

  // Monologue: break it into speakable chunks and alternate across the cast.
  const chunks = lines.flatMap((l) => splitText(l.text, 320));
  return chunks.map((text, i) => `${cast[i % cast.length]}: ${text}`).join("\n\n");
}

/** True when the script already labels at least two distinct speakers. */
export function hasDialogueSpeakers(script: string): boolean {
  const { speakers } = parseScript(script);
  return speakers.length > 1;
}
