export const NAIROBI_TIME_ZONE = "Africa/Nairobi";

function parseIso(iso: string | Date | null | undefined): Date | null {
  if (!iso) return null;
  const d = iso instanceof Date ? iso : new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 12-hour time in Nairobi (EAT), e.g. "2:35 PM EAT". */
export function formatNairobiTime(iso: string | Date | null | undefined, fallback = "—"): string {
  const d = parseIso(iso);
  if (!d) return fallback;
  const formatted = d.toLocaleTimeString("en-KE", {
    timeZone: NAIROBI_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${formatted.toUpperCase()} EAT`;
}

/** Date in Nairobi (EAT), e.g. "17 Dec 2026". */
export function formatNairobiDate(iso: string | Date | null | undefined, fallback = "—"): string {
  const d = parseIso(iso);
  if (!d) return fallback;
  return d.toLocaleDateString("en-GB", {
    timeZone: NAIROBI_TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Date + 12-hour time in Nairobi (EAT), e.g. "17 Dec 2026, 2:35 PM EAT". */
export function formatNairobiDateTime(
  iso: string | Date | null | undefined,
  options?: { short?: boolean; fallback?: string },
): string {
  const fallback = options?.fallback ?? "—";
  const d = parseIso(iso);
  if (!d) return fallback;
  const datePart = d.toLocaleDateString("en-GB", {
    timeZone: NAIROBI_TIME_ZONE,
    day: "numeric",
    month: "short",
    ...(options?.short ? {} : { year: "numeric" }),
  });
  const timePart = d
    .toLocaleTimeString("en-KE", {
      timeZone: NAIROBI_TIME_ZONE,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
    .toUpperCase();
  return `${datePart}, ${timePart} EAT`;
}
