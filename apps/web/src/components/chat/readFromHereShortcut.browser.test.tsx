import { EnvironmentId, ThreadId } from "@t3tools/contracts";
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

function Harness({ read }: { read: (messageId: string, node: Node, offset: number) => void }) {
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  return (
    <>
      <div ref={setViewport} style={{ height: 300, paddingTop: 100 }}>
        <p data-assistant-citation-source="message">Read this part aloud.</p>
      </div>
      <AssistantSelectionToolbar
        viewport={viewport}
        isWorking={false}
        threadRef={threadRef}
        readFromHere={{ canRead: () => true, read }}
      />
    </>
  );
}

it("reads from the selection, and leaves the key alone without one", async () => {
  const read = vi.fn();
  await using screen = await render(<Harness read={read} />);
  using stack = new DisposableStack();
  // The last listener on the way up: whatever it sees unprevented would reach the app menu.
  const reached = vi.fn((event: KeyboardEvent) => {
    const prevented = event.defaultPrevented;
    event.preventDefault();
    return prevented;
  });
  window.addEventListener("keydown", reached);
  stack.defer(() => window.removeEventListener("keydown", reached));
  const press = () => userEvent.keyboard("{Control>}{Shift>}R{/Shift}{/Control}");

  await press();
  expect(read).not.toHaveBeenCalled();
  expect(reached).toHaveLastReturnedWith(false);

  const text = screen.container.querySelector("p")!.firstChild!;
  getSelection()!.setBaseAndExtent(text, 5, text, 14);
  await expect.element(page.getByRole("button", { name: "Read from here" })).toBeVisible();
  reached.mockClear();
  await press();
  expect(read).toHaveBeenCalledExactlyOnceWith("message", text, 5);
  expect(reached.mock.calls.some(([event]) => event.key.toLowerCase() === "r")).toBe(false);
  expect(getSelection()!.isCollapsed).toBe(true);
});
