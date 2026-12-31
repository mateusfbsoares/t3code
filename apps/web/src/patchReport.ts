import { isElectron } from "./env";

/**
 * Sends the app's errors to t3-patches/services/patch-watch, which writes them to the journal so
 * broken patches get noticed. Stays on this machine. Without the service the requests fail quietly.
 */
const PATCH_LOG_URL = "http://127.0.0.1:47615/report";
const MAX_REPORTS = 50;
const sent = new Set<string>();

export function reportPatchProblem(kind: string, problem: unknown): void {
  const message = String(problem instanceof Error ? `${problem.name}: ${problem.message}` : problem);
  if (sent.size >= MAX_REPORTS || sent.has(message)) return;
  sent.add(message);
  const stack = problem instanceof Error ? (problem.stack ?? "") : "";
  void fetch(PATCH_LOG_URL, {
    method: "POST",
    body: JSON.stringify({ kind, message: message.slice(0, 600), stack: stack.slice(0, 900) }),
    keepalive: true,
    signal: AbortSignal.timeout(2_000),
  }).catch(() => undefined);
}

if (isElectron) {
  window.addEventListener("error", (event) =>
    reportPatchProblem("uncaught error", event.error ?? event.message),
  );
  window.addEventListener("unhandledrejection", (event) =>
    reportPatchProblem("unhandled rejection", event.reason),
  );
  // Error boundaries, where a broken component ends up, only say so through console.error.
  const consoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    consoleError(...args);
    const error = args.find((arg) => arg instanceof Error);
    reportPatchProblem("console error", error ?? args.filter((arg) => typeof arg === "string").join(" "));
  };
}
