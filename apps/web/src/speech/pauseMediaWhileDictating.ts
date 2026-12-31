import { isElectron } from "../env";

/**
 * The local service in t3-patches/services/media-pause pauses the Linux players that are playing
 * and later resumes only those. Without it, these requests fail quietly and dictation goes on.
 */
const MEDIA_PAUSE_URL = "http://127.0.0.1:47614";
/** The service gives the players back if a window stops holding them, such as after a crash. */
const HOLD_EVERY_MS = 15_000;
const REQUEST_WAIT_MS = 2_000;

// Each window dictates on its own; the service resumes once no window holds the players.
const client = crypto.randomUUID();
let paused = false;
let holding: ReturnType<typeof setInterval> | null = null;

function send(action: "pause" | "hold" | "resume"): void {
  void fetch(`${MEDIA_PAUSE_URL}/${action}?client=${client}`, {
    method: "POST",
    keepalive: true,
    signal: AbortSignal.timeout(REQUEST_WAIT_MS),
  }).catch(() => undefined);
}

function release(): void {
  if (!paused) return;
  paused = false;
  if (holding !== null) clearInterval(holding);
  holding = null;
  window.removeEventListener("pagehide", release);
  send("resume");
}

/** Called with whether any dictation is preparing or recording in this window. */
export function setMediaPausedForDictation(recording: boolean): void {
  if (!isElectron) return;
  if (!recording) return release();
  if (paused) return;
  paused = true;
  send("pause");
  holding = setInterval(() => send("hold"), HOLD_EVERY_MS);
  window.addEventListener("pagehide", release);
}
