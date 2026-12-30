import { isMacPlatform } from "./utils";

/**
 * In the desktop app, F5 reloads and Mod+Shift+R does not, because it reads aloud. The View menu
 * keeps Force Reload on Mod+Shift+R, and only gets a key that the page left alone.
 */
export function startReloadKeys(
  view: Window,
  reload: () => void = () => window.location.reload(),
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const mod = isMacPlatform(navigator.platform)
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey;
    if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === "r") {
      event.preventDefault();
    } else if (
      event.key === "F5" &&
      !event.repeat &&
      !event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      reload();
    }
  };
  view.addEventListener("keydown", onKeyDown);
  return () => view.removeEventListener("keydown", onKeyDown);
}
