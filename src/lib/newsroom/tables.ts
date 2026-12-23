// Markdown table hygiene.
//
// A data table only renders when its separator row is well formed. Cleanup
// passes (em dash removal, whitespace tidying, AI copy quirks) can mangle that
// row into things like "|, - |, - |", and the whole table then ships to the
// reader as a wall of pipe characters. These helpers rebuild the table so it
// always renders as a table, or nothing at all.
//
// Pure functions: safe on client and server.

const PIPE_LINE = /^\s*\|.*\|?\s*$/;

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function isSeparatorish(line: string): boolean {
  if (!PIPE_LINE.test(line)) return false;
  const cs = cells(line);
  if (cs.length < 2) return false;
  // A separator cell holds only dashes, colons, commas, spaces or dash-like
  // characters left behind by a cleanup pass.
  return cs.every((c) => c.length > 0 && /^[-–—:,\s.]+$/.test(c) && /[-–—]/.test(c));
}

function separatorFor(count: number): string {
  return `| ${Array.from({ length: count }, () => "---").join(" | ")} |`;
}

function normaliseRow(row: string[], width: number): string {
  const padded = [...row];
  while (padded.length < width) padded.push("");
  return `| ${padded.slice(0, width).join(" | ")} |`;
}

/** True when the body contains pipe rows that will not render as a table. */
export function hasBrokenTable(body: string): boolean {
  const lines = (body ?? "").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    if (!PIPE_LINE.test(lines[i]!) || cells(lines[i]!).length < 2) continue;
    const next = lines[i + 1] ?? "";
    const ok = PIPE_LINE.test(next) && cells(next).every((c) => /^:?-{3,}:?$/.test(c));
    if (!ok) return true;
    // Skip past this table.
    i += 1;
    while (i + 1 < lines.length && PIPE_LINE.test(lines[i + 1]!)) i += 1;
  }
  return false;
}

/**
 * Rebuild every pipe-delimited block into a valid GFM table.
 * Idempotent: clean tables come back unchanged.
 */
export function normaliseMarkdownTables(body: string): string {
  if (!body || !body.includes("|")) return body ?? "";
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!PIPE_LINE.test(line) || cells(line).length < 2) {
      out.push(line);
      i += 1;
      continue;
    }

    // Collect the whole pipe block. Blank lines between rows are tolerated:
    // a cleanup pass can split a table's header away from its body, and the
    // rows still belong to one table.
    const block: string[] = [];
    while (i < lines.length) {
      const l = lines[i]!;
      if (PIPE_LINE.test(l) && cells(l).length >= 2) {
        block.push(l);
        i += 1;
        continue;
      }
      if (!l.trim()) {
        // Look ahead: keep going only when more table rows follow.
        let k = i;
        while (k < lines.length && !lines[k]!.trim()) k += 1;
        const next = lines[k];
        if (next && PIPE_LINE.test(next) && cells(next).length >= 2) {
          i = k;
          continue;
        }
      }
      break;
    }

    const rows = block.filter((l) => !isSeparatorish(l)).map(cells);
    if (rows.length < 2) {
      // A single stray pipe row is not a table: keep it as plain text.
      out.push(...block.map((l) => cells(l).filter(Boolean).join(", ")));
      continue;
    }

    const width = Math.max(...rows.map((r) => r.length));
    const header = rows[0]!;
    out.push("");
    out.push(normaliseRow(header, width));
    out.push(separatorFor(width));
    for (const r of rows.slice(1)) out.push(normaliseRow(r, width));
    out.push("");
  }

  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
