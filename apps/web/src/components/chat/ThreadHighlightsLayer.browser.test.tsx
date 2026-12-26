import { useState } from "react";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import "~/index.css";
import {
  addThreadHighlight,
  addThreadNote,
  THREAD_HIGHLIGHTS_STORAGE_KEY,
} from "~/lib/threadHighlights";
import { render } from "../../../test/render";
import { ThreadHighlightsLayer } from "./ThreadHighlightsLayer";

function Harness({ wide }: { wide: boolean }) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  return (
    <div
      ref={setViewport}
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        width: wide ? 960 : 480,
        height: 420,
        overflow: "auto",
      }}
    >
      <div data-timeline-root="true" style={{ width: 420, marginLeft: 40, paddingTop: 24 }}>
        <div data-message-id="msg-1" data-message-role="assistant">
          <p>First important sentence to highlight in pastel yellow.</p>
        </div>
      </div>
      <ThreadHighlightsLayer
        viewport={viewport}
        threadRef={{ environmentId: "env", threadId: "thread" }}
      />
    </div>
  );
}

function tapShiftAlt() {
  const press = (type: string, init: KeyboardEventInit) =>
    window.dispatchEvent(new KeyboardEvent(type, { ...init, bubbles: true }));
  press("keydown", { key: "Shift", code: "ShiftLeft", shiftKey: true });
  press("keydown", { key: "Meta", code: "AltLeft", shiftKey: true, altKey: true });
  press("keyup", { key: "Meta", code: "AltLeft", shiftKey: true });
  press("keyup", { key: "Shift", code: "ShiftLeft" });
}

describe("ThreadHighlightsLayer", () => {
  beforeEach(() => {
    window.localStorage.removeItem(THREAD_HIGHLIGHTS_STORAGE_KEY);
  });

  it("registers pastel yellow CSS highlights and renders margin comment cards with connecting lines in wide viewports", async () => {
    const hl = addThreadHighlight(
      "env:thread",
      {
        messageId: "msg-1",
        text: "pastel yellow",
        start: 41,
        end: 54,
        prefix: "highlight in ",
        suffix: ".",
      },
      "Remember to revisit this point",
    );

    const screen = await render(<Harness wide />);

    await expect.poll(() => CSS.highlights.get("t3-thread-highlight")?.size ?? 0).toBe(1);

    const card = document.querySelector(`[data-thread-highlight-card="${hl.id}"]`);
    expect(card?.textContent).toContain("Remember to revisit this point");
    expect(document.querySelectorAll("svg path").length).toBeGreaterThan(0);

    await screen.unmount();
  });

  it("shows a compact comment badge in narrow viewports and supports standalone thread notes", async () => {
    const hl = addThreadHighlight(
      "env:thread",
      {
        messageId: "msg-1",
        text: "pastel yellow",
        start: 41,
        end: 54,
        prefix: "highlight in ",
        suffix: ".",
      },
      "Narrow comment",
    );

    const screen = await render(<Harness wide={false} />);

    await expect
      .poll(() => document.querySelector(`[data-thread-highlight-badge="${hl.id}"]`))
      .not.toBeNull();

    // The highlight is already listed, so a new note starts from the list's button.
    const noteTab = document.querySelector<HTMLButtonElement>("[data-thread-note-tab]");
    expect(noteTab).not.toBeNull();
    noteTab?.click();
    const addNote = () => document.querySelector<HTMLButtonElement>("[data-thread-note-add]");
    await expect.poll(addNote).not.toBeNull();
    addNote()?.click();

    await expect
      .poll(() => document.querySelector("[data-thread-note-editor='new']"))
      .not.toBeNull();

    await screen.unmount();
  });

  it("moves the note tab below the thread details card while the card covers its corner", async () => {
    const screen = await render(<Harness wide />);
    const tab = () => document.querySelector<HTMLElement>("[data-thread-note-tab]")!;
    await expect.poll(() => tab()?.getBoundingClientRect().top).toBe(0);
    // Centred between the column's content (ends at 456) and the chat's edge (960).
    const rect = tab().getBoundingClientRect();
    expect(Math.abs(rect.left - 456 - (960 - rect.right))).toBeLessThanOrEqual(1);

    const card = document.createElement("div");
    card.setAttribute("data-thread-details-card", "");
    Object.assign(card.style, {
      position: "fixed",
      top: "12px",
      left: "600px",
      width: "360px",
      height: "200px",
    });
    document.body.append(card);
    await expect.poll(() => tab().getBoundingClientRect().top).toBe(220);

    card.remove();
    await expect.poll(() => tab().getBoundingClientRect().top).toBe(0);
    await screen.unmount();
  });

  it("highlights the block under the pointer on Shift+Alt tap and keeps it as a plain highlight when OK is pressed empty", async () => {
    const screen = await render(<Harness wide />);

    const para = document.querySelector<HTMLElement>("[data-message-id='msg-1'] p")!;
    const rect = para.getBoundingClientRect();
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: rect.left + 20,
        clientY: rect.top + rect.height / 2,
        bubbles: true,
      }),
    );
    tapShiftAlt();

    await expect
      .poll(() => document.querySelector("[data-thread-highlight-editor]"))
      .not.toBeNull();

    const okBtn = document.querySelector<HTMLButtonElement>("[data-thread-highlight-ok]");
    okBtn?.click();

    await expect.poll(() => document.querySelector("[data-thread-highlight-editor]")).toBeNull();
    await expect.poll(() => CSS.highlights.get("t3-thread-highlight")?.size ?? 0).toBe(1);
    expect(document.querySelector("[data-thread-highlight-card]")).toBeNull();

    await screen.unmount();
  });

  it("leaves Alt alone to the desktop menu", async () => {
    const screen = await render(<Harness wide />);

    const para = document.querySelector<HTMLElement>("[data-message-id='msg-1'] p")!;
    const rect = para.getBoundingClientRect();
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: rect.left + 20,
        clientY: rect.top + rect.height / 2,
        bubbles: true,
      }),
    );
    for (const type of ["keydown", "keyup"]) {
      window.dispatchEvent(new KeyboardEvent(type, { key: "Alt", code: "AltLeft", bubbles: true }));
    }

    expect(document.querySelector("[data-thread-highlight-editor]")).toBeNull();
    expect(window.getSelection()?.toString()).toBe("");

    await screen.unmount();
  });

  it("cancels and removes a newly created highlight when Escape is pressed", async () => {
    const screen = await render(<Harness wide />);

    const para = document.querySelector<HTMLElement>("[data-message-id='msg-1'] p")!;
    const rect = para.getBoundingClientRect();
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: rect.left + 20,
        clientY: rect.top + rect.height / 2,
        bubbles: true,
      }),
    );
    tapShiftAlt();

    await expect
      .poll(() => document.querySelector("[data-thread-highlight-editor] textarea"))
      .not.toBeNull();

    const textarea = document.querySelector<HTMLTextAreaElement>(
      "[data-thread-highlight-editor] textarea",
    )!;
    // The comment field takes focus as soon as the box shows up.
    await expect.poll(() => document.activeElement).toBe(textarea);

    // Escape from outside the field brings focus back instead of discarding the highlight.
    textarea.blur();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.activeElement).toBe(textarea);
    expect(document.querySelector("[data-thread-highlight-editor]")).not.toBeNull();

    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    await expect.poll(() => document.querySelector("[data-thread-highlight-editor]")).toBeNull();
    await expect.poll(() => CSS.highlights.get("t3-thread-highlight")?.size ?? 0).toBe(0);

    await screen.unmount();
  });

  it("shows thread notes only while the pointer is over the note tab or its list", async () => {
    addThreadNote("env:thread", "Come back to this");
    const screen = await render(<Harness wide />);
    const card = () => document.querySelector("[data-thread-note-card]");
    await expect.poll(() => document.querySelector("[data-thread-note-tab]")).not.toBeNull();
    const container = document.querySelector("[data-thread-notes-container]")!;
    expect(card()).toBeNull();

    container.dispatchEvent(
      new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body }),
    );
    await expect.poll(card).not.toBeNull();
    container.dispatchEvent(
      new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }),
    );
    await expect.poll(card).toBeNull();

    await screen.unmount();
  });

  it.each([
    [
      "Shift first, with Alt reported as Super",
      [
        { key: "Shift", code: "ShiftLeft", shiftKey: true },
        { key: "Meta", code: "AltLeft", shiftKey: true, metaKey: true },
      ],
    ],
    [
      "Alt first, with no Alt flag on Shift",
      [
        { key: "Alt", code: "AltLeft", altKey: true },
        { key: "Shift", code: "ShiftLeft", shiftKey: true },
      ],
    ],
  ])("opens the comment box on a Linux Shift+Alt tap: %s", async (_name, presses) => {
    const screen = await render(<Harness wide />);
    const rect = document.querySelector("[data-message-id='msg-1'] p")!.getBoundingClientRect();
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: rect.left + 20,
        clientY: rect.top + rect.height / 2,
      }),
    );
    for (const init of presses) window.dispatchEvent(new KeyboardEvent("keydown", init));
    for (const init of presses.toReversed()) {
      window.dispatchEvent(new KeyboardEvent("keyup", init));
    }

    await expect
      .poll(() => document.querySelector("[data-thread-highlight-editor]"))
      .not.toBeNull();

    await screen.unmount();
  });

  it("lists highlights with and without comments beside the thread notes", async () => {
    const anchor = {
      messageId: "msg-1",
      text: "pastel yellow",
      start: 41,
      end: 54,
      prefix: "highlight in ",
      suffix: ".",
    };
    const plain = addThreadHighlight("env:thread", anchor, "");
    const commented = addThreadHighlight("env:thread", anchor, "Why yellow");
    addThreadNote("env:thread", "Come back to this");
    const screen = await render(<Harness wide />);
    const tab = () => document.querySelector<HTMLButtonElement>("[data-thread-note-tab]");
    await expect.poll(() => tab()?.textContent).toBe("3");
    tab()!.click();

    const entry = (id: string) => document.querySelector(`[data-thread-note-highlight="${id}"]`);
    await expect.poll(() => entry(plain.id)?.textContent).toBe("pastel yellow");
    expect(entry(commented.id)?.textContent).toBe("pastel yellowWhy yellow");
    expect(document.querySelectorAll("[data-thread-note-card]")).toHaveLength(1);

    entry(plain.id)!.querySelector<HTMLButtonElement>("[aria-label='Remove highlight']")!.click();
    await expect.poll(() => entry(plain.id)).toBeNull();
    await expect.poll(() => tab()?.textContent).toBe("2");
    await screen.unmount();
  });
});
