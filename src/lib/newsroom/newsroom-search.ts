// What the newsroom page keeps in its address: the open section, its view and the
// article list's filters. Browser-safe.
export type NewsroomSearch = {
  section?: string;
  view?: string;
  tab?: string;
  q?: string;
  stage?: string;
  pillar?: string;
  mine?: boolean;
  page?: number;
};

/** How a new article is started: written by hand, or from source material. */
export type NewArticleStart = "write" | "sources";

export function parseNewArticleSearch(search: Record<string, unknown>): {
  start?: NewArticleStart;
} {
  return search["start"] === "sources" ? { start: "sources" } : {};
}

export function parseNewsroomSearch(search: Record<string, unknown>): NewsroomSearch {
  const out: NewsroomSearch = {};
  const text = (key: "section" | "view" | "tab" | "q" | "stage" | "pillar") => {
    const v = search[key];
    if (typeof v === "string" && v.trim()) out[key] = v.trim().slice(0, 120);
  };
  text("section");
  text("view");
  text("tab");
  text("q");
  text("stage");
  text("pillar");
  const mine = search["mine"];
  if (mine === true || mine === "true") out.mine = true;
  const page = Number(search["page"]);
  if (Number.isInteger(page) && page > 0) out.page = page;
  return out;
}
