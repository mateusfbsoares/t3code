import * as AsyncResult from "effect/reactivity/AsyncResult";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { toastManager } from "../components/ui/toast";
import {
  noteThreadUndoFieldEdit,
  showThreadUndoNotice,
  threadUndoClaimsShortcut,
  undoThreadHistoryEntry,
  useThreadUndoNotice,
} from "./showThreadUndoNotice";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";

vi.mock("../lib/announce", () => ({ announce: vi.fn(), cancelAnnouncement: vi.fn() }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const key of ["env/thread", "env/next", "env/later"]) ThreadUndo.invalidate("pin", key);
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const add = vi.spyOn(toastManager, "add").mockReturnValue("error-toast");
  const undo = vi.fn(async () => AsyncResult.success(undefined));
  const claim = ThreadUndo.begin("pin", "env/thread");
  const options = { action: "Unpinned" as const, failureTitle: "Restore failed", undo, claim };
  return { add, undo, claim, options };
}

function notice() {
  const value = useThreadUndoNotice.getState().notice;
  if (!value) throw new Error("Undo notice is missing");
  return value;
}

describe("thread undo notice", () => {
  it("drops invalidated claims immediately and rejects a captured stale undo", async () => {
    const { undo, options } = setup();
    showThreadUndoNotice(options);
    const stale = notice();
    ThreadUndo.invalidate("pin", "env/thread");
    expect(useThreadUndoNotice.getState().notice).toBeNull();
    showThreadUndoNotice({ ...options, claim: ThreadUndo.begin("pin", "env/thread") });
    await stale.undo();
    expect(undo).not.toHaveBeenCalled();
    await notice().undo();
    expect(undo).toHaveBeenCalledOnce();
  });

  it("claims mod+z from a text field until it is edited, then again for a new action", () => {
    const { options } = setup();
    const field = new EventTarget();
    expect(threadUndoClaimsShortcut(field)).toBe(false);
    showThreadUndoNotice(options);
    expect(threadUndoClaimsShortcut(field)).toBe(true);
    noteThreadUndoFieldEdit(field);
    expect(threadUndoClaimsShortcut(field)).toBe(false);
    showThreadUndoNotice({ ...options, claim: ThreadUndo.begin("pin", "env/next") });
    expect(threadUndoClaimsShortcut(field)).toBe(true);
  });

  it("hides the notice after 10 seconds but keeps the action undoable", async () => {
    const { undo, options } = setup();
    showThreadUndoNotice(options);
    vi.advanceTimersByTime(9_999);
    expect(notice().visible).toBe(true);
    vi.advanceTimersByTime(1);
    expect(notice().visible).toBe(false);
    vi.advanceTimersByTime(3_600_000);
    await notice().undo();
    expect(undo).toHaveBeenCalledOnce();
  });

  it("does not group actions further apart than the notice", () => {
    const { options } = setup();
    showThreadUndoNotice(options);
    vi.advanceTimersByTime(10_000);
    showThreadUndoNotice({ ...options, claim: ThreadUndo.begin("pin", "env/later") });
    expect(notice().count).toBe(1);
  });

  it("lists one history row per undo, newest first", () => {
    const { options } = setup();
    showThreadUndoNotice({ ...options, title: "first" });
    vi.advanceTimersByTime(10_000);
    showThreadUndoNotice({
      ...options,
      title: "second",
      claim: ThreadUndo.begin("pin", "env/next"),
    });
    showThreadUndoNotice({
      ...options,
      title: "third",
      claim: ThreadUndo.begin("pin", "env/later"),
    });
    expect(notice().history.map(({ title, count }) => [title, count])).toEqual([
      ["third", 2],
      ["first", 1],
    ]);
  });

  it("undoes one history row and keeps the others in order", async () => {
    const { options } = setup();
    const undos = ["env/thread", "env/next", "env/later"].map((key) => {
      const undo = vi.fn().mockResolvedValue({ _tag: "Success" });
      showThreadUndoNotice({ ...options, title: key, undo, claim: ThreadUndo.begin("pin", key) });
      vi.advanceTimersByTime(10_000);
      return undo;
    });
    undoThreadHistoryEntry(notice().history[1]!.id);
    await vi.runAllTimersAsync();
    expect(undos.map((undo) => undo.mock.calls.length)).toEqual([0, 1, 0]);
    expect(notice().history.map(({ title }) => title)).toEqual(["env/later", "env/thread"]);
  });

  it("leaves a refused older row where it was", async () => {
    const { options } = setup();
    showThreadUndoNotice({
      ...options,
      title: "older",
      undo: async () => ({ _tag: "Refused", message: "busy" }),
    });
    vi.advanceTimersByTime(10_000);
    showThreadUndoNotice({
      ...options,
      title: "newer",
      claim: ThreadUndo.begin("pin", "env/next"),
    });
    undoThreadHistoryEntry(notice().history[1]!.id);
    await vi.runAllTimersAsync();
    expect(notice().history.map(({ title }) => title)).toEqual(["newer", "older"]);
  });
});
