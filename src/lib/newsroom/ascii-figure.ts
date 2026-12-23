// Mwenendo — rescue ASCII-art "tables" that occasionally slip into copy.
// Instead of rendering a monospace box of dashes and pipes, we parse the block
// into a title plus one or more labelled columns of points, which the article
// renderer then draws as a proper panel figure. Anything unparseable is dropped
// rather than shown as sketchy ASCII.

export type AsciiFigure = {
  title: string | null;
  columns: Array<{ heading: string | null; points: string[] }>;
};

const BORDER_CHARS = /^[\s+\-=_.,*~|<>#'`]+$/;
const ART_HINT = /(^|\n)\s*[+|][\s\S]*[|+]\s*(\n|$)/;

/** True when a code block is an ASCII drawing rather than real code. */
export function looksLikeAsciiArt(block: string): boolean {
  const lines = block.split("\n").filter((l) => l.trim());
  if (lines.length < 3) return false;
  const piped = lines.filter((l) => l.trim().startsWith("|") || l.trim().startsWith("+")).length;
  return piped / lines.length > 0.6 && ART_HINT.test(block);
}

function tidy(cell: string): string {
  return cell
    .replace(/^[\s\-•*]+/, "")
    .replace(/[\s|]+$/, "")
    .trim();
}

function cells(line: string): string[] {
  const inner = line.replace(/^\s*[|+]/, "").replace(/[|+]\s*$/, "");
  let parts = inner
    .split(/\s{2,}|\s*\|\s*/)
    .map(tidy)
    .filter(Boolean);
  // Whitespace is often collapsed before the block reaches us, so fall back to
  // the bullet dashes that separated the original columns.
  if (parts.length === 1) {
    const bullets = inner
      .split(/\s+-\s+/)
      .map(tidy)
      .filter(Boolean);
    if (bullets.length > 1) parts = bullets;
  }
  return parts;
}

/** Split a run-together header such as "PHASE A PHASE B" into `n` even parts. */
function splitHeading(text: string, n: number): string[] | null {
  const words = text.split(/\s+/).filter(Boolean);
  if (n < 2 || words.length < n * 2 || words.length % n !== 0) return null;
  const size = words.length / n;
  return Array.from({ length: n }, (_, i) => words.slice(i * size, (i + 1) * size).join(" "));
}

/** Parse an ASCII table/diagram into a structured figure. Null when hopeless. */
export function parseAsciiFigure(block: string): AsciiFigure | null {
  const rows = block
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim() && !BORDER_CHARS.test(l))
    .map(cells)
    .filter((r) => r.length > 0);

  if (rows.length < 2) return null;

  let title: string | null = null;
  let idx = 0;
  if (rows[0].length === 1) {
    title = rows[0][0];
    idx = 1;
  }

  const width = Math.min(Math.max(...rows.slice(idx).map((r) => r.length), 1), 3);
  if (width < 1) return null;

  // A header row is one whose cells are short and title-like.
  let headings: (string | null)[] = Array.from({ length: width }, () => null);
  const first = rows[idx];
  const firstAsHeading =
    first && first.length === width
      ? first
      : first && first.length === 1 && width > 1
        ? splitHeading(first[0], width)
        : null;
  if (
    firstAsHeading &&
    firstAsHeading.every((c) => c.length <= 40 && !/[.;]$/.test(c)) &&
    rows.length - idx > 1
  ) {
    headings = firstAsHeading;
    idx += 1;
  }

  const columns: AsciiFigure["columns"] = headings.map((h) => ({ heading: h, points: [] }));
  for (const row of rows.slice(idx)) {
    if (row.length === 1 && columns.length > 1) {
      // A ragged single-cell row belongs to whichever column is still short.
      const target = columns.reduce((a, b) => (b.points.length <= a.points.length ? b : a));
      target.points.push(row[0]);
      continue;
    }
    row.forEach((cell, i) => {
      if (i < columns.length && cell) columns[i].points.push(cell);
    });
  }

  const total = columns.reduce((a, c) => a + c.points.length, 0);
  if (total < 2) return null;

  const kept = columns.filter((c) => c.points.length > 0 || c.heading);
  return { title, columns: regroup(kept) };
}

/** A short, colon-free, title-like point is really a group label. */
function isGroupLabel(point: string): boolean {
  const t = point.trim();
  if (!t || t.includes(":") || t.length > 32) return false;
  if (t.split(/\s+/).length > 4) return false;
  if (/[.;,]$/.test(t)) return false;
  return t === t.toUpperCase() || /^[A-Z][a-z]+(\s[A-Z][a-z]+)*$/.test(t);
}

/**
 * Collapsed ASCII tables often arrive as one long column where each group
 * label sits inline with its own points ("KENYA", "Share: 6%", "UGANDA", ...).
 * Split that back into one column per label so the figure reads as a
 * comparison again.
 */
function regroup(columns: AsciiFigure["columns"]): AsciiFigure["columns"] {
  if (columns.length !== 1) return columns;
  const [only] = columns;
  const labels = only.points.filter(isGroupLabel);
  if (labels.length < 1 || only.points.length < 4) return columns;

  const out: AsciiFigure["columns"] = [];
  let current: AsciiFigure["columns"][number] = { heading: only.heading, points: [] };
  for (const p of only.points) {
    if (isGroupLabel(p)) {
      if (current.points.length || current.heading) out.push(current);
      current = { heading: p, points: [] };
      continue;
    }
    current.points.push(p);
  }
  if (current.points.length || current.heading) out.push(current);
  const usable = out.filter((c) => c.points.length);
  return usable.length >= 2 && usable.length <= 4 ? usable : columns;
}

export type ProseSegment = { type: "md"; value: string } | { type: "figure"; figure: AsciiFigure };

/**
 * Split markdown into prose and rescued ASCII figures. Fenced or indented
 * ASCII drawings are replaced by structured figures, or removed entirely when
 * they carry no salvageable content.
 */
export function extractAsciiFigures(md: string): ProseSegment[] {
  const out: ProseSegment[] = [];
  const re = /```[^\n]*\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) {
    const block = m[1];
    if (!looksLikeAsciiArt(block)) continue;
    const before = md.slice(last, m.index);
    if (before.trim()) out.push({ type: "md", value: before });
    const figure = parseAsciiFigure(block);
    if (figure) out.push({ type: "figure", figure });
    last = m.index + m[0].length;
  }
  const tail = md.slice(last);
  if (tail.trim()) out.push({ type: "md", value: tail });
  return out.length ? out : [{ type: "md", value: md }];
}
