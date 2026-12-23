// Speaker detection / script import for the Conversation Studio.
// Handles screenplay-style scripts, "Name: line" scripts, Markdown, and
// subtitle files (SRT / VTT).

export interface ParsedLine {
  speaker: string;
  text: string;
}

const SRT_INDEX = /^\d+$/;
const TIMECODE = /-->/;

function stripSubtitleMarkup(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .filter((l) => !TIMECODE.test(l) && !SRT_INDEX.test(l.trim()) && l.trim() !== "WEBVTT")
    .map((l) => l.replace(/<[^>]+>/g, "").trim());
}

function isSubtitle(raw: string) {
  return /WEBVTT/.test(raw) || /\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(raw);
}

function cleanMarkdown(line: string) {
  return line
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[-*]\s+/, "")
    .replace(/\*\*/g, "")
    .replace(/[_*`]/g, "")
    .trim();
}

/**
 * Strips everything a narrator must NOT say out loud: stage directions in
 * brackets or parentheses ("[music swells]", "(smiling)"), asterisk actions
 * ("*laughs*"), camera/edit cues ("CUT TO:", "SFX:", "FADE IN"), and any
 * leading direction before the actual spoken words. Returns only speakable
 * text; an empty string means the row was pure direction and should be dropped.
 */
export function spokenOnly(text: string): string {
  let out = text;
  // Bracketed and parenthesised directions anywhere in the line.
  out = out.replace(/\[[^\]]*\]/g, " ");
  out = out.replace(/\([^)]*\)/g, " ");
  out = out.replace(/\{[^}]*\}/g, " ");
  // Asterisk-wrapped actions that survived markdown cleaning.
  out = out.replace(/\*[^*]*\*/g, " ");
  // Camera / production cues, whole-line or leading.
  out = out.replace(
    /^(?:CUT TO|FADE (?:IN|OUT)|SFX|MUSIC|SOUND|CAMERA|ANGLE ON|CLOSE-?UP|WIDE SHOT|B-?ROLL|GRAPHIC|CAPTION|SUPER|TITLE CARD|PAUSE|BEAT|V\.?O\.?|O\.?S\.?|CONT'?D)\s*[:\-–]?\s*/i,
    "",
  );
  // Em dash is banned in house style; narrators would trip over it anyway.
  out = out.replace(/\u2014/g, ", ");
  return out.replace(/\s{2,}/g, " ").trim();
}

/** A plausible speaker label: short, no sentence punctuation. */
function speakerFromLabel(candidate: string): string | null {
  const name = candidate.trim().replace(/\s*\(.*?\)\s*$/, "");
  if (!name || name.length > 40) return null;
  if (/[.!?;]$/.test(name)) return null;
  if (name.split(/\s+/).length > 4) return null;
  return name.replace(/\s+/g, " ");
}

export function parseScript(raw: string): { lines: ParsedLine[]; speakers: string[] } {
  const source = isSubtitle(raw) ? stripSubtitleMarkup(raw).join("\n") : raw;
  const rows = source.split(/\r?\n/).map(cleanMarkdown);

  const lines: ParsedLine[] = [];
  let current: ParsedLine | null = null;

  const push = () => {
    if (current && current.text.trim()) lines.push({ ...current, text: current.text.trim() });
    current = null;
  };

  for (const row of rows) {
    if (!row) {
      // blank line ends a block only when we already have text
      if (current && current.text.trim()) push();
      continue;
    }

    // "Host: Welcome everyone."  /  "Host:" on its own line
    const colon = row.match(/^([^:]{1,40}):\s*(.*)$/);
    if (colon) {
      const speaker = speakerFromLabel(colon[1]);
      if (speaker) {
        push();
        current = { speaker, text: spokenOnly(colon[2] ?? "") };
        continue;
      }
    }

    // Screenplay style: an ALL-CAPS name on its own line
    if (/^[A-Z][A-Z0-9 .'\-]{1,30}$/.test(row) && row.split(/\s+/).length <= 4) {
      push();
      current = { speaker: titleCase(row), text: "" };
      continue;
    }

    if (current) current.text += (current.text ? " " : "") + spokenOnly(row);
    else {
      // Unattributed rows that are pure direction are dropped entirely.
      const spoken = spokenOnly(row);
      if (spoken) current = { speaker: "Narrator", text: spoken };
    }
  }
  push();

  const speakers: string[] = [];
  for (const l of lines) if (!speakers.includes(l.speaker)) speakers.push(l.speaker);
  return { lines, speakers };
}

export function titleCase(s: string) {
  return s
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** Split a long dialogue block into sentence-sized chunks. */
export function splitText(text: string, maxChars = 220): string[] {
  const sentences = text.match(/[^.!?]+[.!?]*\s*/g) ?? [text];
  const out: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if ((buf + s).length > maxChars && buf) {
      out.push(buf.trim());
      buf = s;
    } else buf += s;
  }
  if (buf.trim()) out.push(buf.trim());
  return out.length > 1 ? out : [text];
}
