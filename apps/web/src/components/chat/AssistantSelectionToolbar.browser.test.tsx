import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";

const threadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};

function Harness(props: {
  onCite: () => boolean;
  onAskInSideChat?: (citation: AssistantCitation) => boolean;
}) {
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  return (
    <>
      <div ref={setViewport} style={{ height: 300, paddingTop: 100 }}>
        <p data-assistant-citation-source="message">Side chats keep the main thread clean.</p>
      </div>
      <textarea aria-label="Composer" />
      <AssistantSelectionToolbar
        viewport={viewport}
        isWorking={false}
        threadRef={threadRef}
        {...props}
      />
    </>
  );
}

function selectAnswer() {
  // Earlier renders stay in the document.
  const text = [...document.querySelectorAll("[data-assistant-citation-source]")].at(
    -1,
  )!.firstChild!;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, "Side chats".length);
  getSelection()!.removeAllRanges();
  getSelection()!.addRange(range);
}

const pressShortcut = () => userEvent.keyboard("{Control>}{Alt>}c{/Alt}{/Control}");

it("opens a side chat citing the selection from the keyboard", async () => {
  const onCite = vi.fn(() => true);
  const onAskInSideChat = vi.fn((_citation: AssistantCitation) => true);
  await render(<Harness onCite={onCite} onAskInSideChat={onAskInSideChat} />);

  await pressShortcut();
  expect(onAskInSideChat).not.toHaveBeenCalled();

  selectAnswer();
  await expect.element(page.getByRole("button", { name: "Ask in side chat" })).toBeVisible();
  await pressShortcut();

  expect(onAskInSideChat).toHaveBeenCalledOnce();
  expect(onAskInSideChat.mock.calls[0]![0]).toMatchObject({
    ...threadRef,
    messageId: "message",
    text: "Side chats",
  });
  expect(onCite).not.toHaveBeenCalled();
  expect(getSelection()!.isCollapsed).toBe(true);
  await expect.element(page.getByRole("toolbar")).not.toBeInTheDocument();
});

it("leaves the shortcut alone where side chats are unavailable", async () => {
  const onCite = vi.fn(() => true);
  await render(<Harness onCite={onCite} />);
  selectAnswer();
  await expect.element(page.getByRole("toolbar")).toBeVisible();
  const passedThrough = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
  window.addEventListener("keydown", passedThrough);
  await pressShortcut();
  window.removeEventListener("keydown", passedThrough);

  expect(passedThrough).toHaveLastReturnedWith(false);
  expect(onCite).not.toHaveBeenCalled();
  await expect.element(page.getByRole("toolbar")).toBeVisible();
});
