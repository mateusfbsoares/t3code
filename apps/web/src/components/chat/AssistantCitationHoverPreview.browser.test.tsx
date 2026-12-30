import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { AssistantCitationHoverPreview } from "./AssistantCitationHoverPreview";

const citation = {
  version: 1 as const,
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
  messageId: MessageId.make("source"),
  text: "cited words",
  start: 4,
  end: 15,
  prefix: "the ",
  suffix: " here",
  comment: "my note\nsecond line",
};

function Timeline({ offset }: { offset: number }) {
  return (
    <div
      data-assistant-citation-viewport="true"
      data-thread-find-key="environment:thread"
      style={{ position: "fixed", top: 100, left: 0, width: 600, height: 200, overflow: "hidden" }}
    >
      <div data-timeline-root="true" style={{ position: "relative", top: offset }}>
        <div
          data-assistant-citation-source="source"
          data-assistant-citation-environment="environment"
          data-assistant-citation-thread="thread"
        >
          <p>the cited words here</p>
        </div>
      </div>
    </div>
  );
}

// The composer floats over the timeline's last 50px, as in the chat view.
function Composer({ hovered, comment }: { hovered: boolean; comment?: string }) {
  const [link, setLink] = useState<HTMLElement | null>(null);
  return (
    <div
      data-chat-composer-stack="true"
      style={{ position: "fixed", top: 250, left: 0, width: 600, height: 50 }}
    >
      <a ref={setLink}>citation</a>
      <AssistantCitationHoverPreview
        trigger={hovered ? link : null}
        citation={comment === undefined ? citation : { ...citation, comment }}
        onLeave={() => {}}
      />
    </div>
  );
}

const preview = () => document.querySelector<HTMLElement>("[data-citation-hover-preview]");

function firstTextBaseline(element: Element): number {
  const marker = document.createElement("span");
  marker.style.display = "inline-block";
  element.prepend(marker);
  const baseline = marker.getBoundingClientRect().bottom;
  marker.remove();
  return baseline;
}
const highlighted = () => CSS.highlights.get("t3-assistant-citation-hover")?.size ?? 0;

describe("hovered composer citation", () => {
  it("highlights a visible source, previews a hidden one at its edge, and clears on leave", async () => {
    for (const [offset, direction] of [
      [20, "inline"],
      [-400, "above"],
      [400, "below"],
      [160, "below"],
    ] as const) {
      await using screen = await render(
        <>
          <Timeline offset={offset} />
          <Composer hovered />
        </>,
      );
      await expect.poll(highlighted).toBe(1);
      expect(preview()?.dataset.citationHoverPreview ?? null).toBe(direction);
      const comment = preview()?.querySelector("[data-citation-hover-comment]");
      const label = comment?.previousElementSibling;
      expect(comment?.textContent).toBe("my note\nsecond line");
      expect(label?.textContent).toBe("You:");
      const labelRect = label!.getBoundingClientRect();
      const commentRect = comment!.getBoundingClientRect();
      expect(labelRect.right).toBeLessThan(commentRect.left);
      expect(firstTextBaseline(label!)).toBeCloseTo(firstTextBaseline(comment!));
      if (direction !== "inline") {
        expect(preview()?.querySelector("mark")?.textContent).toBe("cited words");
        expect(preview()?.textContent).not.toContain("the cited");
      }
      await screen.rerender(
        <>
          <Timeline offset={offset} />
          <Composer hovered={false} />
        </>,
      );
      expect(highlighted()).toBe(0);
      expect(preview()).toBeNull();
    }
  });

  it("shows no bubble beside a visible source without a comment", async () => {
    await using _screen = await render(
      <>
        <Timeline offset={20} />
        <Composer hovered comment="" />
      </>,
    );
    await expect.poll(highlighted).toBe(1);
    expect(preview()).toBeNull();
  });

  it("puts the bubble above a visible source when the composer leaves no room below", async () => {
    await using _screen = await render(
      <>
        <Timeline offset={130} />
        <Composer hovered />
      </>,
    );
    await expect.poll(highlighted).toBe(1);
    const bubble = preview();
    expect(bubble?.dataset.citationHoverPreview).toBe("inline");
    const source = document.querySelector("[data-assistant-citation-source] p")!;
    expect(bubble!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      source.getBoundingClientRect().top,
    );
  });

  it("shows a long comment whole and stays open on the way from the link to it", async () => {
    let left = 0;
    const long = Array.from({ length: 40 }, (_, line) => `line ${line}`).join("\n");
    function Hovered() {
      const [link, setLink] = useState<HTMLElement | null>(null);
      return (
        <div
          data-chat-composer-stack="true"
          style={{ position: "fixed", top: 250, left: 0, width: 600, height: 50 }}
        >
          <a ref={setLink}>citation</a>
          <AssistantCitationHoverPreview
            trigger={link}
            citation={{ ...citation, comment: long }}
            onLeave={() => left++}
          />
        </div>
      );
    }
    await using _screen = await render(
      <>
        <Timeline offset={20} />
        <Hovered />
      </>,
    );
    await expect.poll(preview).not.toBeNull();
    const box = preview()!;
    expect(box.getBoundingClientRect().bottom).toBeLessThanOrEqual(250);
    expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);
    expect(getComputedStyle(box).pointerEvents).toBe("auto");
    const link = document.querySelector("a")!.getBoundingClientRect();
    const target = box.getBoundingClientRect();
    const move = (clientX: number, clientY: number) =>
      document.body.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX, clientY }),
      );
    move((link.left + target.left) / 2 + 4, (link.top + target.bottom) / 2);
    move(target.left + 10, target.top + 10);
    expect(left).toBe(0);
    move(590, 10);
    expect(left).toBe(1);
  });
});
