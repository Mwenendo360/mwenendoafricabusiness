const DYNAMIC_IMPORT_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk|Outdated Optimize Dep/i;

const RELOAD_COOLDOWN_MS = 15_000;

export function isDynamicImportError(error: unknown): boolean {
  if (!error) return false;
  const msg =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === "string"
        ? error
        : typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";
  return DYNAMIC_IMPORT_RE.test(msg);
}

/**
 * Reloads the page at most once per 15 seconds per path when a lazy route or
 * dynamically imported module fails to load (e.g. stale asset hashes after a
 * restart or deployment).
 */
export function reloadForStaleModules(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const key = `mwenendo:chunk-reload:${window.location.pathname}`;
    const last = Number(window.sessionStorage.getItem(key) ?? "0");
    const now = Date.now();
    if (Number.isFinite(last) && now - last < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(key, String(now));
    window.location.reload();
    return true;
  } catch {
    window.location.reload();
    return true;
  }
}
