import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { render } from "../../../test/render";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";
import { ChatHeader } from "./ChatHeader";

const environmentId = EnvironmentId.make("environment");
const threadRef = { environmentId, threadId: ThreadId.make("thread") };

function Chat(props: {
  title: string;
  width: number;
  onCite: (citation: unknown, anchor: AssistantCitationSourceAnchor) => boolean;
}) {
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  return (
    <div style={{ width: props.width }}>
      <div className="flex h-12 items-center">
        <ChatHeader
          activeThreadEnvironmentId={environmentId}
          activeThreadId={threadRef.threadId}
          activeThreadTitle={props.title}
          isServerThread
          activeProject={null}
          originTitle={null}
          originDescription={null}
          onOpenOrigin={() => {}}
          rightPanelOpen={false}
        />
      </div>
      <div ref={setViewport} style={{ height: 300, paddingTop: 100 }}>
        <p data-assistant-citation-source="message">Highlight this answer.</p>
      </div>
      <AssistantSelectionToolbar
        viewport={viewport}
        isWorking={false}
        threadRef={threadRef}
        onCite={props.onCite}
        onAskInSideChat={() => true}
        readFromHere={{ canRead: () => true, read: () => {} }}
      />
    </div>
  );
}

it.each([
  [900, "Short title"],
  [420, "A thread title that is much too long to fit next to three buttons"],
])("shows the actions beside the title in a %ipx chat", async (width, title) => {
  const onCite = vi.fn((_citation: unknown, _anchor: AssistantCitationSourceAnchor) => true);
  await using screen = await render(<Chat title={title} width={width} onCite={onCite} />);
  const header = screen.container.querySelector("nav")!;
  const titleBox = () => screen.container.querySelector("h2")!.getBoundingClientRect();
  const { top } = titleBox();
  getSelection()!.selectAllChildren(screen.container.querySelector("p")!);

  const cite = page.getByRole("button", { name: "Cite selection in composer" });
  await expect.element(cite).toBeVisible();
  const box = cite.element().getBoundingClientRect();
  const heading = titleBox();
  expect(header.contains(cite.element())).toBe(true);
  expect(box.left).toBeGreaterThanOrEqual(heading.right);
  expect(box.left - heading.right).toBeLessThan(40);
  expect(heading.width).toBeGreaterThan(20);
  expect(box.width > 40).toBe(width === 900);
  const last = page.getByRole("button", { name: "Read from here" }).element();
  expect(last.getBoundingClientRect().right).toBeLessThanOrEqual(width);
  expect(heading.top).toBeCloseTo(top, 0);

  await cite.click();
  expect(onCite).toHaveBeenCalledOnce();
  // The comment box opens beside the text, not up in the header.
  expect(onCite.mock.calls[0]![1].clickedAt).toBeUndefined();
  await expect.element(cite).not.toBeInTheDocument();
});
