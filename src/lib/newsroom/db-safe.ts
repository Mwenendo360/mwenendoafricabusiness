// Strip NUL characters and the literal escape sequence "\u0000" from text and
// JSON payloads. Model output and scraped pages occasionally carry both, which
// can corrupt stored records or break serialization.
// Everything written to Firestore passes through here first.

const NUL_ESCAPE = /\\+u0000/gi;
// Control characters that carry no editorial meaning (keep \t \n \r).
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Make a string safe to store in Firestore text and JSON fields. */
export function dbSafeText(input: string): string {
  if (!input) return "";
  return input.replace(NUL_ESCAPE, "").replace(CONTROL, "");
}

/** Deep-clean any JSON-serialisable value (objects, arrays, strings). */
export function dbSafeJson<T>(value: T): T {
  if (typeof value === "string") return dbSafeText(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => dbSafeJson(v)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[dbSafeText(k)] = dbSafeJson(v);
    }
    return out as unknown as T;
  }
  return value;
}
