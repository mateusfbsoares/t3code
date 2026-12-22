import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { useState } from "react";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { AssistantSelectionToolbar } from "~/components/chat/AssistantSelectionToolbar";
import { render } from "../../test/render";
import { startShiftSelection } from "./shiftSelection";

const threadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};

function Timeline() {
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  return (
    <>
      <div ref={setViewport} data-testid="viewport" style={{ height: 200, overflowY: "auto" }}>
        <div data-assistant-citation-source="message">
          {Array.from({ length: 40 }, (_, index) => (
            <p key={index}>Line {index} of the reply, long enough to highlight.</p>
          ))}
        </div>
      </div>
      <button type="button">Unrelated button</button>
      <AssistantSelectionToolbar
        viewport={viewport}
        isWorking={false}
        threadRef={threadRef}
        onCite={() => true}
      />
    </>
  );
}

const selected = () => String(getSelection());

function move(x: number, y: number, shift = true) {
  const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
  return cdp().send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: frame.left + x,
    y: frame.top + y,
    button: "none",
    buttons: 0,
    modifiers: shift ? 8 : 0,
  });
}

/** The point just before a character of a line. */
function pointAt(line: number, offset: number) {
  const text = document.querySelectorAll("p")[line]!.firstChild!.parentElement!;
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode()!;
  let left = offset;
  while (left > node.textContent!.length) {
    left -= node.textContent!.length;
    node = walker.nextNode()!;
  }
  const range = document.createRange();
  range.setStart(node, left);
  range.setEnd(node, left);
  const box = range.getBoundingClientRect();
  return [Math.round(box.left), Math.round(box.top + box.height / 2)] as const;
}

async function setup() {
  const screen = await render(<Timeline />, { router: false });
  const stop = startShiftSelection(window);
  return Object.assign(screen, { stop });
}

it("highlights while Shift is held, and offers Cite where it was let go", async () => {
  await using screen = await setup();
  using stack = new DisposableStack();
  stack.defer(screen.stop);
  await move(...pointAt(0, 0), false);
  await move(...pointAt(0, 6), false);
  expect(selected()).toBe("");

  await move(...pointAt(0, 0), false);
  await userEvent.keyboard("{Shift>}");
  await move(...pointAt(0, 4));
  await move(...pointAt(1, 6));
  await vi.waitFor(() => expect(selected()).toMatch(/^Line 0 of the reply.*\s+Line 1$/s));
  await expect.element(page.getByRole("toolbar")).not.toBeInTheDocument();

  await userEvent.keyboard("{/Shift}");
  await expect.element(page.getByRole("toolbar")).toBeVisible();
  const [x, y] = pointAt(1, 6);
  const toolbar = page.getByRole("toolbar").element().getBoundingClientRect();
  expect(Math.abs(toolbar.top - y)).toBeLessThan(60);
  expect(Math.abs(toolbar.left - x)).toBeLessThan(60);

  const kept = selected();
  await move(...pointAt(3, 3), false);
  expect(selected()).toBe(kept);
});

it("scrolls down to more text with the wheel", async () => {
  await using screen = await setup();
  using stack = new DisposableStack();
  stack.defer(screen.stop);
  const viewport = screen.getByTestId("viewport").element();
  const wheels = vi.fn((event: Event) => (event as WheelEvent).shiftKey);
  viewport.addEventListener("wheel", wheels);
  await move(...pointAt(0, 0), false);
  await userEvent.keyboard("{Shift>}");
  const [x, y] = pointAt(2, 6);
  await move(x, y);
  const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: frame.left + x,
    y: frame.top + y,
    deltaX: 0,
    deltaY: 300,
    modifiers: 8,
  });
  await vi.waitFor(() => expect(viewport.scrollTop).toBe(300));
  expect(wheels).toHaveLastReturnedWith(false);
  expect(selected()).toMatch(/^Line 0 /);
  expect(selected()).toContain("Line 10 ");
  await userEvent.keyboard("{/Shift}");
  await expect.element(page.getByRole("toolbar")).toBeVisible();
});

it("starts at the first text reached, and never on controls", async () => {
  await using screen = await setup();
  using stack = new DisposableStack();
  stack.defer(screen.stop);
  const button = screen.getByRole("button", { name: "Unrelated button" }).element();
  const box = button.getBoundingClientRect();
  await move(box.left + 5, box.top + 8, false);
  await userEvent.keyboard("{Shift>}");
  await move(box.left + 40, box.top + 8);
  expect(selected()).toBe("");
  await move(...pointAt(1, 0));
  await move(...pointAt(1, 6));
  await vi.waitFor(() => expect(selected()).toBe("Line 1"));
  await userEvent.keyboard("{/Shift}");
});

it.each(["editor", "textarea"] as const)(
  "keeps typing in the %s when a capital letter is typed with the mouse moving",
  async (kind) => {
    await using screen = await setup();
    using stack = new DisposableStack();
    stack.defer(screen.stop);
    const host = stack.adopt(document.body.appendChild(document.createElement("div")), (element) =>
      element.remove(),
    );
    let read: () => string;
    if (kind === "editor") {
      const editor = new Editor({
        element: host,
        extensions: [StarterKit],
        content: "<p>onetwo</p>",
      });
      stack.defer(() => editor.destroy());
      editor.commands.focus(4);
      read = () => editor.getText();
    } else {
      const area = host.appendChild(document.createElement("textarea"));
      area.value = "onetwo";
      area.focus();
      area.setSelectionRange(3, 3);
      read = () => area.value;
    }
    await move(...pointAt(0, 0), false);
    await userEvent.keyboard("{Shift>}");
    await move(...pointAt(0, 10));
    await vi.waitFor(() => expect(selected()).toBe("Line 0 of "));
    await userEvent.keyboard("A");
    expect(read()).toBe("oneAtwo");
    await move(...pointAt(0, 20));
    await userEvent.keyboard("B{/Shift}c");
    expect(read()).toBe("oneABctwo");
  },
);

it("puts back the earlier highlight on Escape, and keeps the new one for a shortcut", async () => {
  await using screen = await setup();
  using stack = new DisposableStack();
  stack.defer(screen.stop);
  const text = document.querySelectorAll("p")[3]!;
  getSelection()!.selectAllChildren(text);
  const earlier = selected();
  const escaped = vi.fn();
  window.addEventListener("keydown", escaped);
  stack.defer(() => window.removeEventListener("keydown", escaped));

  await move(...pointAt(0, 0), false);
  await userEvent.keyboard("{Shift>}");
  await move(...pointAt(0, 6));
  await vi.waitFor(() => expect(selected()).toBe("Line 0"));
  escaped.mockClear();
  await userEvent.keyboard("{Escape}{/Shift}");
  expect(escaped).not.toHaveBeenCalled();
  expect(selected()).toBe(earlier);

  await move(...pointAt(0, 0), false);
  await userEvent.keyboard("{Shift>}");
  await move(...pointAt(0, 6));
  await userEvent.keyboard("{Control>}");
  await move(...pointAt(2, 6));
  expect(selected()).toBe("Line 0");
  await userEvent.keyboard("{/Control}{/Shift}");
  expect(selected()).toBe("Line 0");
});

it("clears the highlight when Shift is tapped, but not when it is used for something else", async () => {
  await using screen = await setup();
  using stack = new DisposableStack();
  stack.defer(screen.stop);
  const highlight = () => getSelection()!.selectAllChildren(document.querySelectorAll("p")[2]!);
  highlight();
  await expect.element(page.getByRole("toolbar")).toBeVisible();
  await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
  await userEvent.keyboard("{Control>}{Shift>}{/Shift}{/Control}");
  await userEvent.keyboard("{Shift>}{F8}{/Shift}");
  expect(selected()).not.toBe("");
  await userEvent.keyboard("{Shift>}{/Shift}");
  expect(selected()).toBe("");
  await expect.element(page.getByRole("toolbar")).not.toBeInTheDocument();
});

it.each(["editor", "textarea"] as const)("leaves the caret in the %s on a tap", async (kind) => {
  await using screen = await setup();
  using stack = new DisposableStack();
  stack.defer(screen.stop);
  const host = stack.adopt(document.body.appendChild(document.createElement("div")), (element) =>
    element.remove(),
  );
  let read: () => string;
  if (kind === "editor") {
    const editor = new Editor({
      element: host,
      extensions: [StarterKit],
      content: "<p>onetwo</p>",
    });
    stack.defer(() => editor.destroy());
    editor.commands.setTextSelection({ from: 1, to: 4 });
    editor.view.focus();
    expect(selected()).toBe("one");
    read = () => editor.getText();
  } else {
    const area = host.appendChild(document.createElement("textarea"));
    area.value = "onetwo";
    area.focus();
    area.setSelectionRange(0, 3);
    read = () => area.value;
  }
  await userEvent.keyboard("{Shift>}{/Shift}x");
  expect(read()).toBe("onextwo");
});
