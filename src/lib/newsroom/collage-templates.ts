export type CollageTemplateId = "balanced" | "photo-led" | "data-led";

export type CollageTemplate = {
  id: CollageTemplateId;
  label: string;
  photoRatio: number;
  panelPaddingRatio: number;
  photoInsetRatio: number;
};

/**
 * Approved data-preview structures. Every option keeps the photograph at a
 * fixed three-quarters of the canvas; templates may vary spacing, never visual
 * priority.
 */
export const COLLAGE_TEMPLATES: readonly CollageTemplate[] = [
  {
    id: "balanced",
    label: "Image-first split",
    photoRatio: 0.75,
    panelPaddingRatio: 0.09,
    photoInsetRatio: 0,
  },
  {
    id: "photo-led",
    label: "Image-first split",
    photoRatio: 0.75,
    panelPaddingRatio: 0.1,
    photoInsetRatio: 0,
  },
  {
    id: "data-led",
    label: "Image-first split",
    photoRatio: 0.75,
    panelPaddingRatio: 0.085,
    photoInsetRatio: 0,
  },
] as const;

export function collageTemplate(id?: string | null): CollageTemplate {
  return COLLAGE_TEMPLATES.find((template) => template.id === id) ?? COLLAGE_TEMPLATES[0];
}

export function selectCollageTemplate(args: {
  topic?: string | null;
  itemCount?: number;
  panel?: "data" | "context";
}): CollageTemplate {
  const topic = (args.topic ?? "").toLowerCase();
  if (
    (args.itemCount ?? 0) >= 2 ||
    /(market|econom|inflation|rate|debt|trade|finance|tax)/.test(topic)
  ) {
    return collageTemplate("data-led");
  }
  if (
    args.panel === "context" ||
    /(entrepreneur|billionaire|people|leadership|company)/.test(topic)
  ) {
    return collageTemplate("photo-led");
  }
  return collageTemplate("balanced");
}
