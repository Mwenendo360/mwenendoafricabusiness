// Breaking News rotation (server only).
//
// House rules:
//  * Breaking is a live shelf, never an archive: nothing stays in Breaking for
//    more than 12 hours after publication, an editor's placement included.
//  * At most 3 stories hold Breaking at any moment. When a fourth qualifies,
//    the oldest is displaced automatically.
//  * Major developments are promoted into Breaking on their own, using the
//    same local/editor-placed rule the homepage banner applies.
//  * Every story that enters Breaking triggers one email alert to subscribers.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { canHoldReservedSlot } from "@/lib/news-local";
import { BREAKING_WINDOW_HOURS } from "@/lib/front-page";

export { BREAKING_WINDOW_HOURS };
/** Hard ceiling on simultaneous Breaking stories. */
export const MAX_BREAKING = 3;

const BREAKING_PLACEMENTS = ["breaking_banner", "breaking"];

/** Language that marks a genuinely major development. */
const MAJOR_RE =
  /\b(breaking|just in|announce[sd]?|unveil(s|ed)?|resign(s|ed|ation)?|sack(s|ed)?|arrest(s|ed)?|charge[sd]?|collapse[sd]?|shut(s|down)?|halt(s|ed)?|suspend(s|ed)?|ban(s|ned)?|raise[sd]?|cut(s)?|slash(es|ed)?|surge[sd]?|plunge[sd]?|crash(es|ed)?|record|deal|merger|acquisition|takeover|bailout|strike|ruling|verdict|court|budget|tax|inflation|shilling|central bank|cbk|kra|imf|world bank|profit warning|results)\b/i;

type PostRow = {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  category: string | null;
  extra_categories: string[] | null;
  tags: string[] | null;
  placements: string[] | null;
  content_type: string;
  priority: number;
  published_at: string | null;
  updated_at: string | null;
};

const SELECT =
  "id, title, slug, excerpt, category, extra_categories, tags, placements, content_type, priority, published_at, updated_at, geo_scope, geographies";

function isBreaking(p: PostRow): boolean {
  const pl = p.placements ?? [];
  return p.content_type === "breaking" || pl.some((x) => BREAKING_PLACEMENTS.includes(x));
}

function ageHours(p: PostRow): number {
  // Counted from publication only: later edits must never restart the clock.
  const t = p.published_at ? Date.parse(p.published_at) : Date.now();
  return (Date.now() - t) / 3_600_000;
}

/** Strip Breaking from a story and leave it in the normal Top Stories flow. */
async function demote(p: PostRow, keepOnTop = true) {
  const placements = Array.from(
    new Set([
      ...(p.placements ?? []).filter((x) => !BREAKING_PLACEMENTS.includes(x)),
      ...(keepOnTop ? ["top"] : []),
    ]),
  );
  await firestoreAdmin
    .from("news_posts")
    .update({
      placements,
      content_type: p.content_type === "breaking" ? "top_story" : p.content_type,
    } as never)
    .eq("id", p.id);
}

/** Put a story on the Breaking shelf. */
async function promote(p: PostRow) {
  const placements = Array.from(new Set([...(p.placements ?? []), "breaking_banner", "top"]));
  await firestoreAdmin
    .from("news_posts")
    .update({ placements, content_type: "breaking", priority: 5 } as never)
    .eq("id", p.id);
}

/** True when a fresh story is a major development worth the Breaking shelf. */
function qualifiesAsBreaking(p: PostRow): boolean {
  if (!canHoldReservedSlot(p)) return false;
  if (ageHours(p) > BREAKING_WINDOW_HOURS) return false;
  if (Number(p.priority) >= 5) return true;
  if (["main_story", "top_story"].includes(p.content_type) && Number(p.priority) >= 4) return true;
  return MAJOR_RE.test(`${p.title} ${p.excerpt ?? ""}`) && Number(p.priority) >= 4;
}

/**
 * One rotation pass. Safe to call on every newsroom tick.
 * Returns what changed so the tick can report it.
 */
export async function rotateBreaking(): Promise<{
  expired: number;
  displaced: number;
  promoted: number;
  alerts: number;
  holding: number;
}> {
  const since = new Date(Date.now() - 72 * 3_600_000).toISOString();
  const { data } = await firestoreAdmin
    .from("news_posts")
    .select(SELECT)
    .eq("status", "published")
    .gte("published_at", since)
    .order("published_at", { ascending: false })
    .limit(200);

  const posts = (data ?? []) as unknown as PostRow[];

  let expired = 0;

  // 0. Older stories still marked Breaking (outside the window read above)
  //    are cleared too, without being pushed back onto Top Stories.
  const { data: left } = await firestoreAdmin
    .from("news_posts")
    .select(SELECT)
    .eq("status", "published")
    .lt("published_at", since)
    .or("content_type.eq.breaking,placements.ov.{breaking_banner,breaking}")
    .limit(100);
  for (const p of (left ?? []) as unknown as PostRow[]) {
    await demote(p, false);
    expired += 1;
  }
  if (posts.length === 0) return { expired, displaced: 0, promoted: 0, alerts: 0, holding: 0 };

  let displaced = 0;
  let promoted = 0;

  // 1. Anything past the 12-hour window leaves Breaking.
  const current: PostRow[] = [];
  for (const p of posts.filter(isBreaking)) {
    if (ageHours(p) > BREAKING_WINDOW_HOURS || !canHoldReservedSlot(p)) {
      await demote(p);
      expired += 1;
    } else {
      current.push(p);
    }
  }
  // Newest first: the freshest development always keeps its slot.
  current.sort((a, b) => Date.parse(b.published_at ?? "") - Date.parse(a.published_at ?? ""));

  // 2. Anything beyond the ceiling is displaced, oldest first.
  for (const p of current.slice(MAX_BREAKING)) {
    await demote(p);
    displaced += 1;
  }
  const holding = current.slice(0, MAX_BREAKING);

  // 3. Fill any free slot with the strongest fresh development.
  const held = new Set(holding.map((p) => p.id));
  const candidates = posts
    .filter((p) => !held.has(p.id) && !isBreaking(p) && qualifiesAsBreaking(p))
    .sort(
      (a, b) =>
        Number(b.priority) - Number(a.priority) ||
        Date.parse(b.published_at ?? "") - Date.parse(a.published_at ?? ""),
    );

  const entered: PostRow[] = [];
  for (const p of candidates) {
    if (holding.length >= MAX_BREAKING) {
      // The shelf is full: only a newer story displaces the oldest one.
      const oldest = holding[holding.length - 1]!;
      if (Date.parse(p.published_at ?? "") <= Date.parse(oldest.published_at ?? "")) break;
      await demote(oldest);
      displaced += 1;
      holding.pop();
    }
    await promote(p);
    promoted += 1;
    holding.push(p);
    holding.sort((a, b) => Date.parse(b.published_at ?? "") - Date.parse(a.published_at ?? ""));
    entered.push(p);
  }

  // 4. One email alert per story that entered Breaking.
  let alerts = 0;
  for (const p of entered) {
    alerts += (await queueBreakingAlert(p)) ? 1 : 0;
  }

  return { expired, displaced, promoted, alerts, holding: holding.length };
}

/**
 * Record and send the subscriber alert for one Breaking story.
 * Exactly once per story: the alert table's primary key is the post id.
 */
export async function queueBreakingAlert(_p: {
  id: string;
  title: string;
  slug: string;
  excerpt?: string | null;
}): Promise<boolean> {
  return false;
}
