import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { cdp, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { startShiftSelection } from "~/lib/shiftSelection";
import { render } from "../../../test/render";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";
import { ShiftTapSelect } from "./ShiftTapSelect";

const threadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};

function Harness(props: {
  onCite: (citation: AssistantCitation) => boolean;
  onAskInSideChat?: (citation: AssistantCitation) => boolean;
}) {
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentText, setCommentText] = useState("");
  return (
    <>
      <div ref={setViewport} data-testid="viewport" style={{ width: 600, height: 300, padding: 16 }}>
        <ShiftTapSelect viewport={viewport} />
        <div data-assistant-citation-source="msg-1">
          <p id="para-1">First paragraph of the reply, long enough to highlight.</p>
          <p id="para-2">Second paragraph of the reply.</p>
        </div>
      </div>
      <AssistantSelectionToolbar
        viewport={viewport}
        isWorking={false}
        threadRef={threadRef}
        onCite={(citation) => {
          const accepted = props.onCite(citation);
          if (accepted) {
            setCommentText("");
            setCommentOpen(true);
          }
          return accepted;
        }}
        {...(props.onAskInSideChat ? { onAskInSideChat: props.onAskInSideChat } : {})}
      />
      {commentOpen ? (
        <div
          data-citation-comment-editor="true"
          data-testid="comment-editor"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setCommentOpen(false);
            }
          }}
        >
          <textarea
            aria-label="Comment on selected text"
            value={commentText}
            onChange={(event) => setCommentText(event.currentTarget.value)}
          />
        </div>
      ) : null}
    </>
  );
}

function move(x: number, y: number, modifiers = 0) {
  const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
  return cdp().send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: frame.left + x,
    y: frame.top + y,
    button: "none",
    buttons: 0,
    modifiers,
  });
}

function pointAt(id: string, offset: number) {
  const text = document.getElementById(id)!.firstChild!;
  const range = document.createRange();
  range.setStart(text, offset);
  range.setEnd(text, offset);
  const box = range.getBoundingClientRect();
  return [Math.round(box.left), Math.round(box.top + box.height / 2)] as const;
}

async function setup() {
  const onCite = vi.fn((_citation: AssistantCitation) => true);
  const onAskInSideChat = vi.fn((_citation: AssistantCitation) => true);
  const screen = await render(<Harness onCite={onCite} onAskInSideChat={onAskInSideChat} />, {
    router: false,
  });
  const stop = startShiftSelection(window);
  return { screen, stop, onCite, onAskInSideChat };
}

it("auto-cites on Shift hold release, and cites in side chat when Ctrl is held before or during", async () => {
  const { screen, stop, onCite, onAskInSideChat } = await setup();
  await using _screen = screen;
  using stack = new DisposableStack();
  stack.defer(stop);

  // Plain Shift hold-select -> cites in main chat on Shift release.
  await move(...pointAt("para-1", 0), 0);
  await userEvent.keyboard("{Shift>}");
  await move(...pointAt("para-1", 15), 8);
  expect(onCite).not.toHaveBeenCalled();
  await userEvent.keyboard("{/Shift}");

  expect(onCite).toHaveBeenCalledOnce();
  expect(onCite.mock.calls[0]![0].text).toBe("First paragraph");
  expect(onAskInSideChat).not.toHaveBeenCalled();
  expect(getSelection()!.isCollapsed).toBe(true);
  await userEvent.keyboard("{Escape}");

  // Ctrl held before Shift -> cites in side chat on Shift release.
  onCite.mockClear();
  await move(...pointAt("para-2", 0), 0);
  await userEvent.keyboard("{Control>}{Shift>}");
  await move(...pointAt("para-2", 16), 10);
  await userEvent.keyboard("{/Shift}{/Control}");

  expect(onAskInSideChat).toHaveBeenCalledOnce();
  expect(onAskInSideChat.mock.calls[0]![0].text).toBe("Second paragraph");
  expect(onCite).not.toHaveBeenCalled();

  // Ctrl tapped mid-Shift-hold -> keeps selecting and cites in side chat on Shift release.
  onAskInSideChat.mockClear();
  await move(...pointAt("para-1", 0), 0);
  await userEvent.keyboard("{Shift>}");
  await move(...pointAt("para-1", 5), 8);
  await userEvent.keyboard("{Control}");
  await move(...pointAt("para-1", 15), 8);
  await userEvent.keyboard("{/Shift}");

  expect(onAskInSideChat).toHaveBeenCalledOnce();
  expect(onAskInSideChat.mock.calls[0]![0].text).toBe("First paragraph");
  expect(onCite).not.toHaveBeenCalled();
});

it("auto-cites on Shift tap and upgrades to side chat on Ctrl together or delayed", async () => {
  const { screen, stop, onCite, onAskInSideChat } = await setup();
  await using _screen = screen;
  using stack = new DisposableStack();
  stack.defer(stop);

  // Plain Shift tap -> cites closest block immediately.
  await move(...pointAt("para-2", 5), 0);
  await userEvent.keyboard("{Shift}");

  expect(onCite).toHaveBeenCalledOnce();
  expect(onCite.mock.calls[0]![0].text).toBe("Second paragraph of the reply.");
  expect(onAskInSideChat).not.toHaveBeenCalled();

  // Delayed lone Ctrl tap right after -> cancels the open empty comment and opens side chat.
  await expect.element(screen.getByTestId("comment-editor")).toBeVisible();
  await userEvent.keyboard("{Control}");

  await expect.element(screen.getByTestId("comment-editor")).not.toBeInTheDocument();
  expect(onAskInSideChat).toHaveBeenCalledOnce();
  expect(onAskInSideChat.mock.calls[0]![0].text).toBe("Second paragraph of the reply.");

  // Ctrl held + Shift tap -> goes straight to side chat without calling onCite.
  onCite.mockClear();
  onAskInSideChat.mockClear();
  await move(...pointAt("para-1", 5), 0);
  await userEvent.keyboard("{Control>}{Shift}{/Control}");

  expect(onAskInSideChat).toHaveBeenCalledOnce();
  expect(onAskInSideChat.mock.calls[0]![0].text).toBe(
    "First paragraph of the reply, long enough to highlight.",
  );
  expect(onCite).not.toHaveBeenCalled();
  // Confirm the cited range is visibly highlighted in the source message.
  const source = document.querySelector<HTMLElement>("[data-assistant-citation-source]")!;
  expect(source.dataset.citationHighlighted).toBe("true");
  expect(CSS.highlights?.get("t3-assistant-citation")?.size).toBe(1);
});

it("ignores Ctrl+key chords after citing and Ctrl+Shift+key shortcuts", async () => {
  const { screen, stop, onCite, onAskInSideChat } = await setup();
  await using _screen = screen;
  using stack = new DisposableStack();
  stack.defer(stop);

  // Ctrl+Shift+H is a shortcut, not a Shift tap.
  await move(...pointAt("para-1", 5), 0);
  await userEvent.keyboard("{Control>}{Shift>}h{/Shift}{/Control}");
  expect(onCite).not.toHaveBeenCalled();
  expect(onAskInSideChat).not.toHaveBeenCalled();

  // Shift tap -> comment opens -> Ctrl+A (not a lone Ctrl tap) does NOT switch to side chat.
  await userEvent.keyboard("{Shift}");
  expect(onCite).toHaveBeenCalledOnce();
  await expect.element(screen.getByTestId("comment-editor")).toBeVisible();
  await userEvent.keyboard("{Control>}a{/Control}");
  expect(onAskInSideChat).not.toHaveBeenCalled();
  await expect.element(screen.getByTestId("comment-editor")).toBeVisible();
});
