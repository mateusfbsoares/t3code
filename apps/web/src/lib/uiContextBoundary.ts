import { toastManager } from "../components/ui/toast";

let disabled = false;
const releases = new Set<() => void>();

function stop() {
  disabled = true;
  for (const release of releases) {
    releases.delete(release);
    try {
      release();
    } catch {
      /* Still release the remaining listeners. */
    }
  }
}

export function beginRecording(reset: () => void) {
  stop();
  disabled = false;
  releases.add(reset);
  return stop;
}

export function ownListener(release: () => void) {
  if (disabled) release();
  else releases.add(release);
}

// Only wrap recorder work. Store mutations, prompt construction and dispatch stay outside.
export function optionalRecording<T>(operation: string, run: () => T): T | null {
  if (disabled) return null;
  try {
    return run();
  } catch (error) {
    stop();
    // Keep only line/column numbers. Messages, URLs and function names can contain user data.
    try {
      const build = import.meta.env.VITE_PATCH_BUILD ?? "development";
      const id = "ui-context:" + build + ":" + operation;
      const stack =
        error instanceof Error
          ? error.stack
              ?.split("\n")
              .slice(1, 7)
              .map((line) => line.match(/:\d+:\d+\)?$/)?.[0] ?? "")
          : [];
      const title = "UI context recording stopped. You can still type and send without it.";
      const detail =
        "The recorder failed during " +
        operation +
        ". Reload to retry or ask the patch maintainer for help.";
      const incident = {
        id,
        kind: "ui-context",
        build,
        operation,
        stack,
        title,
        detail,
        at: new Date().toISOString(),
      };
      console.warn(incident);
      try {
        localStorage.setItem("t3-patches:last-ui-context-incident", JSON.stringify(incident));
      } catch {
        /* Storage may be unavailable. */
      }
      toastManager.add({ type: "warning", title, description: detail });
    } catch {
      /* Reporting must never interrupt editing. */
    }
    return null;
  }
}

export function guarded<Args extends unknown[]>(operation: string, fn: (...args: Args) => void) {
  return (...args: Args) => {
    optionalRecording(operation, () => fn(...args));
  };
}
