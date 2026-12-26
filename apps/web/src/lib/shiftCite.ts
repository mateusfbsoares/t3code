/** Dispatched on the document when a Shift-driven selection finishes and should be cited. */
export const SHIFT_CITE_EVENT = "t3:shift-cite";

/** Grace window after Shift release in which a lone Ctrl tap upgrades a main-chat cite to a side chat. */
export const DELAYED_CTRL_SIDE_CHAT_MS = 1000;

const SIDE_CHAT_HIGHLIGHT_NAME = "t3-assistant-citation";
const SIDE_CHAT_HIGHLIGHT_OPACITY = "--assistant-citation-highlight-opacity";
const SIDE_CHAT_HIGHLIGHT_PEAK = 0.45;
const SIDE_CHAT_HIGHLIGHT_HOLD_MS = 1600;
const SIDE_CHAT_HIGHLIGHT_FADE_MS = 500;
const SIDE_CHAT_HIGHLIGHT_TOTAL_MS = SIDE_CHAT_HIGHLIGHT_HOLD_MS + SIDE_CHAT_HIGHLIGHT_FADE_MS;

const activeFlashes = new WeakMap<Window, () => void>();

export type ShiftCiteDetail = {
  /** True when Ctrl was held or tapped together with Shift, routing the citation to a side chat. */
  readonly sideChat: boolean;
};

export function dispatchShiftCite(doc: Document, detail: ShiftCiteDetail): void {
  doc.dispatchEvent(new CustomEvent<ShiftCiteDetail>(SHIFT_CITE_EVENT, { detail }));
}

/**
 * Briefly highlights a cited range in the main thread so Shift+Ctrl side-chat citations give
 * immediate visual confirmation of what was selected.
 */
export function flashCitedRange(view: Window, source: HTMLElement, range: Range): () => void {
  activeFlashes.get(view)?.();
  // `Window` omits the realm's constructors; a pop-out window needs its own.
  const realm = view as Window & typeof globalThis;
  const registry = realm.CSS?.highlights;
  if (!realm.Highlight || !registry || !source.isConnected) return () => {};

  const cloned = range.cloneRange();
  const highlight = new realm.Highlight(cloned);
  registry.set(SIDE_CHAT_HIGHLIGHT_NAME, highlight);
  source.dataset.citationHighlighted = "true";

  let stopped = false;
  let animation: Animation | null = null;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    animation?.cancel();
    animation = null;
    if (registry.get(SIDE_CHAT_HIGHLIGHT_NAME) === highlight) {
      registry.delete(SIDE_CHAT_HIGHLIGHT_NAME);
      delete source.dataset.citationHighlighted;
    }
    if (activeFlashes.get(view) === cleanup) {
      activeFlashes.delete(view);
    }
  };
  activeFlashes.set(view, cleanup);

  const holdEnd = SIDE_CHAT_HIGHLIGHT_HOLD_MS / SIDE_CHAT_HIGHLIGHT_TOTAL_MS;
  animation = source.animate(
    [
      { offset: 0, [SIDE_CHAT_HIGHLIGHT_OPACITY]: SIDE_CHAT_HIGHLIGHT_PEAK },
      { offset: holdEnd, [SIDE_CHAT_HIGHLIGHT_OPACITY]: SIDE_CHAT_HIGHLIGHT_PEAK },
      { offset: 1, [SIDE_CHAT_HIGHLIGHT_OPACITY]: 0 },
    ],
    { duration: SIDE_CHAT_HIGHLIGHT_TOTAL_MS, easing: "ease-out" },
  );
  void animation.finished.then(cleanup, () => {});
  return cleanup;
}
