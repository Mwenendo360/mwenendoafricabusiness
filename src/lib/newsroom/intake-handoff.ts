/**
 * Lightweight in-app handoff so discovery tools (social pulse, headlines)
 * can push notes + source links straight into the News source intake tab.
 */
export type IntakeHandoff = {
  notes: string;
  urls: string[];
  meta?: { source_name?: string; platform?: string; captured_at?: string };
  /** Exported from the Mwenendo Media Agent Brief: facts and links verified. */
  agent_brief?: boolean;
};

export const INTAKE_HANDOFF_EVENT = "mwenendo:intake-handoff";

let pending: IntakeHandoff | null = null;

export function sendToIntake(payload: IntakeHandoff) {
  pending = payload;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(INTAKE_HANDOFF_EVENT));
  }
}

export function consumeIntakeHandoff(): IntakeHandoff | null {
  const p = pending;
  pending = null;
  return p;
}
