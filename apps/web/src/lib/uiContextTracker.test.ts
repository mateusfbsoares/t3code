import { describe, expect, it } from "vite-plus/test";
import {
  isUiContextFile,
  uiContextRecordForPrompt,
  UiContextSessionTracker,
  stripUiContextFromPrompt,
} from "./uiContextTracker";

function fakeElement(options: {
  tagName?: string;
  attrs?: Record<string, string>;
  text?: string;
  regionAttr?: [string, string];
}): Element {
  const attrs = new Map<string, string>(Object.entries(options.attrs ?? {}));
  const regionAttr = options.regionAttr;
  const el = {
    isConnected: true,
    tagName: (options.tagName ?? "button").toUpperCase(),
    textContent: options.text ?? "",
    getAttribute: (name: string) => attrs.get(name) ?? null,
    hasAttribute: (name: string) => attrs.has(name),
    matches: () => false,
    querySelector: () => null,
    closest: (selector: string) => {
      if (regionAttr) {
        const [k, v] = regionAttr;
        if (selector.includes(`[${k}="${v}"]`) || selector.includes(`[${k}='${v}']`)) {
          return el;
        }
      }
      const tag = (options.tagName ?? "button").toLowerCase();
      if (selector.split(",").some((part) => part.trim() === tag)) return el;
      for (const key of attrs.keys()) {
        if (selector.includes(`[${key}]`)) return el;
      }
      return null;
    },
  };
  return el as unknown as Element;
}

describe("uiContextTracker", () => {
  it("stays idle before typing or dictation begins", () => {
    const tracker = new UiContextSessionTracker();
    const btn = fakeElement({
      tagName: "button",
      attrs: { "aria-label": "Toggle details" },
      regionAttr: ["data-slot", "chat-header"],
    });

    tracker.recordPointerTarget(btn, 1000);
    tracker.recordClick(btn, 1500);
    expect(tracker.isActive()).toBe(false);
    expect(tracker.peekFormattedContext(2000)).toBeNull();
  });

  it("logs hover trail, clicks, overlays, and dictation window once started", () => {
    const tracker = new UiContextSessionTracker();
    const tab = fakeElement({
      tagName: "button",
      attrs: { role: "tab", "aria-selected": "true" },
      text: "Snoozed 4",
      regionAttr: ["data-slot", "sidebar"],
    });
    const thread = fakeElement({
      tagName: "a",
      attrs: { "data-thread-id": "thr_abc123" },
      text: "Fix sidebar tabs",
      regionAttr: ["data-slot", "sidebar"],
    });

    tracker.recordDictationPhase("recording", 10_000);
    tracker.recordPointerTarget(tab, 10_400);
    tracker.recordPointerTarget(thread, 12_200);
    tracker.recordOverlay("hover-card", "opened", "Fix sidebar tabs — Snoozed 2h", 12_700);
    tracker.recordClick(thread, 13_000);
    tracker.recordDictationPhase("idle", 14_000);

    const block = tracker.peekFormattedContext(15_000);
    expect(block).not.toBeNull();
    expect(block).toContain("<t3_ui_context>");
    expect(block).toContain("started by dictation; dictation 0.0s-4.0s");
    expect(block).toContain(
      'Hovering now: [sidebar] Thread "Fix sidebar tabs" (thread:thr_abc123)',
    );
    expect(block).toContain("Hover trail:");
    expect(block).toContain("Snoozed 4");
    expect(block).toContain('hover-card opened: "Fix sidebar tabs — Snoozed 2h"');
    expect(block).toContain('click [sidebar] Thread "Fix sidebar tabs" (thread:thr_abc123)');
    expect(block).toContain("</t3_ui_context>");

    tracker.reset();
    expect(tracker.isActive()).toBe(false);
    expect(tracker.peekFormattedContext(16_000)).toBeNull();
  });

  it("filters out brief pass-through hovers while keeping current hover at send", () => {
    const tracker = new UiContextSessionTracker();
    const fleeting = fakeElement({
      tagName: "button",
      text: "Fleeting",
      regionAttr: ["data-slot", "sidebar"],
    });
    const finalTarget = fakeElement({
      tagName: "button",
      text: "Final target",
      regionAttr: ["data-slot", "chat-header"],
    });

    tracker.start("typing", 1000);
    tracker.recordPointerTarget(fleeting, 1100);
    tracker.recordPointerTarget(finalTarget, 1150);

    const block = tracker.peekFormattedContext(1180);
    expect(block).not.toContain("Fleeting");
    expect(block).toContain("Final target");
  });

  it("records context for the writer, skips slash commands, and still strips old inline blocks", () => {
    const block = "<t3_ui_context>\nWindow: 2.0s (started by typing)\n</t3_ui_context>";
    const record = (prompt: string, context: string | null = block) =>
      uiContextRecordForPrompt({ threadId: "thr_1", prompt, context, sentAt: "2026-12-23T22:00:00Z" });

    expect(record("/compact")).toBeNull();
    expect(record("   /clear")).toBeNull();
    expect(record("Move this", null)).toBeNull();
    expect(record("  Move this")).toEqual({
      threadId: "thr_1",
      sentAt: "2026-12-23T22:00:00Z",
      prompt: "Move this",
      context: block,
    });
    expect(record("x".repeat(300))?.prompt).toHaveLength(200);
    expect(isUiContextFile({ name: "t3-ui-context.txt", source: { _tag: "pasted-text" } })).toBe(true);
    expect(isUiContextFile({ name: "t3-ui-context.txt" })).toBe(false);

    const combined = `Move this button here\n\n${block}`;
    const stripped = stripUiContextFromPrompt(combined);
    expect(stripped.text).toBe("Move this button here");
    expect(stripped.uiContext).toBe("Window: 2.0s (started by typing)");

    expect(stripUiContextFromPrompt("Plain message")).toEqual({
      text: "Plain message",
      uiContext: null,
    });
  });
});
