// Browser-safe and server-safe limits for a story video, kept apart from the
// renderer so server code can read them without loading any drawing code.

/** A real B-roll needs at least three different pictures. */
export const MIN_REEL_SHOTS = 3;
/** An editor may add scenes, up to this many: enough for a change every ten seconds of a five-minute video. */
export const MAX_REEL_SHOTS = 30;
/** A script has at least this many beats and at most this many. */
export const MIN_REEL_BEATS = 3;
export const MAX_REEL_BEATS = 40;
