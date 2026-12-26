import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, setLocalStorageItem } from "./hooks/useLocalStorage";
import {
  type ThreadPopout,
  type ThreadPopoutSize,
  useThreadPopoutStore,
} from "./threadPopoutStore";

const STORAGE_KEY = "t3code:thread-popouts:v1";

/**
 * How long this page must outlive a closed pop-out before the pop-out is forgotten. Quitting,
 * reloading and the desktop's own "close all windows" close the pop-outs and this page together,
 * and nothing tells a pop-out which of these, or the user, closed it.
 */
const FORGET_DELAY_MS = 1_000;

/** `outerWidth` and `outerHeight` can still be the previous ones when a resize event fires. */
const RESIZE_SETTLE_MS = 500;

const SavedThreadPopout = Schema.Struct({
  threadRef: ScopedThreadRef,
  width: Schema.Number,
  height: Schema.Number,
  maximized: Schema.optionalKey(Schema.Boolean),
});
type SavedThreadPopout = typeof SavedThreadPopout.Type;
const SavedThreadPopouts = Schema.Array(SavedThreadPopout);

function readSaved(): ReadonlyArray<SavedThreadPopout> {
  try {
    return getLocalStorageItem(STORAGE_KEY, SavedThreadPopouts) ?? [];
  } catch (error) {
    console.error("Could not read the saved thread windows.", error);
    return [];
  }
}

function writeSaved(saved: ReadonlyArray<SavedThreadPopout>): void {
  try {
    setLocalStorageItem(STORAGE_KEY, saved, SavedThreadPopouts);
  } catch (error) {
    console.error("Could not save the open thread windows.", error);
  }
}

/** The windows that were open when the app last closed or reloaded. */
export function readSavedThreadPopouts(): ReadonlyArray<{
  readonly threadRef: ScopedThreadRef;
  readonly size: ThreadPopoutSize;
}> {
  return readSaved().map(({ threadRef, width, height, maximized = false }) => ({
    threadRef,
    size: { width, height, maximized },
  }));
}

export function forgetThreadPopout(threadRef: ScopedThreadRef): void {
  const key = scopedThreadKey(threadRef);
  writeSaved(readSaved().filter((entry) => scopedThreadKey(entry.threadRef) !== key));
}

/**
 * No event or property says that a window is maximized. A maximized one has no shadow, which
 * `outerWidth` otherwise counts on Wayland, and leaves room only for the desktop's own bars, which
 * `availWidth` does not subtract there. A full screen window counts too.
 */
function isMaximized(view: Window): boolean {
  const zoom = window.desktopBridge?.getWindowZoomFactor?.() ?? 1;
  const hasShadow = view.outerWidth - view.innerWidth * zoom > 2;
  const fillsScreen =
    view.outerWidth >= view.screen.availWidth * 0.85 &&
    view.outerHeight >= view.screen.availHeight * 0.85;
  return fillsScreen && !hasShadow;
}

function savePopout({ key, threadRef, window: view }: ThreadPopout): void {
  const entry = {
    threadRef,
    width: view.outerWidth,
    height: view.outerHeight,
    maximized: isMaximized(view),
  };
  const saved = readSaved();
  const index = saved.findIndex((other) => scopedThreadKey(other.threadRef) === key);
  writeSaved(index < 0 ? [...saved, entry] : saved.with(index, entry));
}

function trackPopout(popout: ThreadPopout): void {
  // A restored window can still be on its way to the size it was saved with.
  const saved = readSaved().some((entry) => scopedThreadKey(entry.threadRef) === popout.key);
  if (!saved) savePopout(popout);
  let settling: number | undefined;
  popout.window.addEventListener("resize", () => {
    window.clearTimeout(settling);
    settling = window.setTimeout(() => {
      if (useThreadPopoutStore.getState().popouts.includes(popout)) savePopout(popout);
    }, RESIZE_SETTLE_MS);
  });
}

/** Keeps the list of open pop-outs, and their sizes, for the next time the app opens. */
export function startSavingThreadPopouts(): () => void {
  return useThreadPopoutStore.subscribe(({ popouts }, previous) => {
    if (popouts === previous.popouts) return;
    for (const popout of popouts) {
      if (!previous.popouts.includes(popout)) trackPopout(popout);
    }
    for (const popout of previous.popouts) {
      if (popouts.includes(popout)) continue;
      window.setTimeout(() => {
        const reopened = useThreadPopoutStore
          .getState()
          .popouts.some((other) => other.key === popout.key);
        if (!reopened) forgetThreadPopout(popout.threadRef);
      }, FORGET_DELAY_MS);
    }
  });
}
