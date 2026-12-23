/**
 * Master operating mode (Autonomous / Assisted) and legacy restriction report.
 * Browser-safe and read-only: it describes the state, it never changes
 * publishing behaviour or queued work.
 */
import type { NewsroomConfig } from "./config";

export type OperatingMode = "autonomous" | "hybrid" | "manual" | "assisted";

export type LegacyRestriction = {
  key: string;
  label: string;
  affects: "website" | "social" | "all";
};

export type OperatingModeStatus = {
  mode: OperatingMode;
  /** True only in Autonomous mode with no legacy setting holding work back. */
  fullyAutonomous: boolean;
  restrictions: LegacyRestriction[];
  label: string;
};

export function resolveOperatingMode(cfg: Partial<NewsroomConfig>): OperatingMode {
  if (cfg.operating_mode === "manual") return "manual";
  if (cfg.operating_mode === "hybrid") return "hybrid";
  if (cfg.operating_mode === "assisted") return "assisted";
  return "autonomous";
}

export function legacyRestrictions(cfg: Partial<NewsroomConfig>): LegacyRestriction[] {
  const out: LegacyRestriction[] = [];
  const pub = cfg.publishing;
  const ap = cfg.autopost;
  if (pub && pub.auto_publish === false)
    out.push({
      key: "publishing.auto_publish",
      label: "Auto publish is off: articles wait for an editor to release them",
      affects: "website",
    });
  if (pub?.queue_paused)
    out.push({
      key: "publishing.queue_paused",
      label: "The publication queue is paused",
      affects: "website",
    });
  if (ap) {
    if (ap.enabled === false)
      out.push({
        key: "autopost.enabled",
        label: "Social distribution is switched off",
        affects: "social",
      });
    if (ap.emergency_pause)
      out.push({
        key: "autopost.emergency_pause",
        label: "Social emergency pause is on",
        affects: "social",
      });
    if (ap.control_mode && ap.control_mode !== "auto")
      out.push({
        key: "autopost.control_mode",
        label: `Social posting mode is ${ap.control_mode}: new posts wait for an editor`,
        affects: "social",
      });
    if (ap.require_social_review)
      out.push({
        key: "autopost.require_social_review",
        label: "Social Review is required before posts go out",
        affects: "social",
      });
    if (ap.require_approval)
      out.push({
        key: "autopost.require_approval",
        label: "Queue approval is required before posts go out",
        affects: "social",
      });
  }
  return out;
}

export function operatingModeStatus(
  cfg: Partial<NewsroomConfig>,
  extra: LegacyRestriction[] = [],
): OperatingModeStatus {
  const mode = resolveOperatingMode(cfg);
  const restrictions = [...legacyRestrictions(cfg), ...extra];
  const fullyAutonomous = mode === "autonomous" && restrictions.length === 0;
  const label =
    mode === "manual"
      ? "Manual (Human Only)"
      : mode === "hybrid"
        ? "Hybrid (Review Required)"
        : mode === "assisted"
          ? "Assisted: approval required"
          : fullyAutonomous
            ? "Autonomous"
            : "Autonomous (restricted by legacy settings)";
  return { mode, fullyAutonomous, restrictions, label };
}

/** Per-row manual exceptions (manual/hybrid queue rows, editor locks) as an explicit restriction. */
export function manualExceptionRestriction(count: number): LegacyRestriction[] {
  return count > 0
    ? [
        {
          key: "queue.manual_rows",
          label: `${count} queued post${count === 1 ? "" : "s"} set to manual or editor-locked`,
          affects: "social",
        },
      ]
    : [];
}

export type ApprovalTarget = {
  text: string;
  imageUrl?: string | null;
  imageText?: string | null;
  platform: string;
  destination?: string | null;
};

function canon(t: ApprovalTarget): string {
  return JSON.stringify([
    (t.text ?? "").replace(/\s+/g, " ").trim(),
    t.imageUrl ?? "",
    (t.imageText ?? "").replace(/\s+/g, " ").trim(),
    t.platform.toLowerCase(),
    t.destination ?? "",
  ]);
}

/** SHA-256 fingerprint of the exact version an editor approves. */
export async function approvalFingerprint(t: ApprovalTarget): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canon(t)));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** An approval holds only while the current version matches the approved fingerprint. */
export async function approvalStillValid(
  approved: string | null | undefined,
  current: ApprovalTarget,
): Promise<boolean> {
  if (!approved) return false;
  return approved === (await approvalFingerprint(current));
}

/** Non-autonomous modes (hybrid, assisted, manual) require an editor approval stamp before release. */
export function assistedReleaseAllowed(
  cfg: Partial<NewsroomConfig>,
  row: { approved_fingerprint?: string | null; approval_state?: string | null },
): boolean {
  const mode = resolveOperatingMode(cfg);
  if (mode === "autonomous") return true;
  return row.approval_state === "approved" && Boolean(row.approved_fingerprint);
}
