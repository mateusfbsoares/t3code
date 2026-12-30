import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_READ_ALOUD_SETTINGS } from "@t3tools/contracts/readAloud";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import "~/index.css";
import { startReloadKeys } from "~/lib/reloadKeys";
import { readAloudController } from "~/speech/readAloud";
import { markReadAloudStart, readAloudHighlightRoot } from "~/speech/readAloudHighlight";
import { render } from "../../../test/render";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";
import { ReadAloudBar } from "./ReadAloudBar";

const environmentId = EnvironmentId.make("environment");

function Chat({
  name,
  read,
}: {
  name: string;
  read: (messageId: string, node: Node, offset: number) => void;
}) {
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  return (
    <div style={{ width: 300 }}>
      <div ref={setViewport} data-assistant-citation-viewport="true" style={{ height: 300 }}>
        <div data-assistant-citation-source={`${name}-first`}>
          <p>Alpha bravo charlie.</p>
          <pre>code block</pre>
        </div>
        <p>My own prompt.</p>
        <div data-assistant-citation-source={`${name}-second`}>
          <p>Delta echo foxtrot.</p>
        </div>
        <div data-assistant-citation-source={`${name}-streaming`}>
          <p>Still being written.</p>
        </div>
      </div>
      <AssistantSelectionToolbar
        viewport={viewport}
        isWorking={false}
        threadRef={{ environmentId, threadId: ThreadId.make(name) }}
        readFromHere={{ canRead: (id) => !id.endsWith("streaming"), read }}
      />
    </div>
  );
}

const press = () => userEvent.keyboard("{Control>}{Shift>}r{/Shift}{/Control}");

function pointAt(text: Node, word: string) {
  const range = document.createRange();
  const at = text.textContent!.indexOf(word);
  range.setStart(text, at);
  range.setEnd(text, at + word.length);
  const box = range.getBoundingClientRect();
  document.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  );
  return at;
}

it("reads from the selection, or else from the word nearest the mouse, in the chat it is in", async () => {
  const main = vi.fn();
  const side = vi.fn();
  await using screen = await render(
    <div style={{ display: "flex" }}>
      <Chat name="main" read={main} />
      <Chat name="side" read={side} />
    </div>,
  );
  const texts = [...screen.container.querySelectorAll("p, pre")].map((p) => p.firstChild!);
  const [alpha, code, prompt, delta, streaming, , , , sideDelta] = texts;

  let at = pointAt(alpha!, "charlie");
  await press();
  expect(main).toHaveBeenLastCalledWith("main-first", alpha, at);
  at = pointAt(sideDelta!, "echo");
  await press();
  expect(side).toHaveBeenLastCalledWith("side-second", sideDelta, at);
  expect(main).toHaveBeenCalledOnce();

  // Not spoken: a code block, a prompt, and a reply that is still being written.
  pointAt(code!, "code");
  await press();
  expect(main).toHaveBeenLastCalledWith("main-first", alpha, expect.any(Number));
  pointAt(prompt!, "prompt");
  await press();
  expect(main.mock.lastCall![0]).toMatch(/first|second/);
  at = pointAt(streaming!, "Still");
  await press();
  expect(main).toHaveBeenLastCalledWith("main-second", delta, 0);

  // A selection wins over the mouse, also from the other chat.
  getSelection()!.setBaseAndExtent(alpha!, 6, alpha!, 11);
  await expect.element(page.getByRole("button", { name: "Read from here" })).toBeVisible();
  pointAt(sideDelta!, "foxtrot");
  await press();
  expect(main).toHaveBeenLastCalledWith("main-first", alpha, 6);
  expect(side).toHaveBeenCalledOnce();
  expect(getSelection()!.isCollapsed).toBe(true);
  await press();
  expect(side).toHaveBeenCalledTimes(2);
});

it("stops reading on Escape before anything else hears it", async () => {
  vi.spyOn(speechSynthesis, "speak").mockImplementation(() => {});
  onTestFinished(() => {
    readAloudController.stop();
    vi.restoreAllMocks();
  });
  await using screen = await render(
    <>
      <textarea aria-label="Composer" />
      <ReadAloudBar />
    </>,
  );
  const stopAgent = vi.fn();
  window.addEventListener("keydown", stopAgent);
  onTestFinished(() => window.removeEventListener("keydown", stopAgent));
  await screen.getByRole("textbox").click();
  void readAloudController.start("reply", "Read me.", {
    ...DEFAULT_READ_ALOUD_SETTINGS,
    provider: "system",
  });
  await expect.element(screen.getByRole("toolbar", { name: "Read aloud" })).toBeVisible();

  await userEvent.keyboard("{Escape}");
  expect(readAloudController.getSnapshot().status).toBe("idle");
  expect(stopAgent).not.toHaveBeenCalled();
  await expect.element(screen.getByRole("toolbar", { name: "Read aloud" })).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  expect(stopAgent).toHaveBeenCalledOnce();
});

it("tints the starting word while speech is prepared, until reading stops", async () => {
  vi.spyOn(speechSynthesis, "speak").mockImplementation(() => {});
  onTestFinished(() => {
    readAloudController.stop();
    vi.restoreAllMocks();
  });
  const screen = await render(<p ref={readAloudHighlightRoot("reply")}>Alpha bravo charlie.</p>);
  const words = () =>
    [...(CSS.highlights.get("t3-read-aloud-word") ?? [])].map((range) => String(range));

  void readAloudController.start("reply", "Alpha bravo charlie.", {
    ...DEFAULT_READ_ALOUD_SETTINGS,
    provider: "system",
  });
  markReadAloudStart(screen.container.querySelector("p")!.firstChild!, 6);
  await Promise.resolve();
  expect(words()).toEqual(["bravo"]);

  readAloudController.stop();
  await expect.poll(words).toEqual([]);
});

it("reloads with F5 and keeps Mod+Shift+R from the app menu", async () => {
  const reload = vi.fn();
  onTestFinished(startReloadKeys(window, reload));
  const prevented = new Map<string, boolean>();
  const last = (event: KeyboardEvent) => {
    prevented.set(event.key.toLowerCase(), event.defaultPrevented);
    event.preventDefault();
  };
  window.addEventListener("keydown", last);
  onTestFinished(() => window.removeEventListener("keydown", last));
  await press();
  expect(prevented.get("r")).toBe(true);
  expect(reload).not.toHaveBeenCalled();
  await userEvent.keyboard("{F5}");
  expect(reload).toHaveBeenCalledOnce();
  await userEvent.keyboard("{Control>}r{/Control}");
  expect(prevented.get("r")).toBe(false);
});
