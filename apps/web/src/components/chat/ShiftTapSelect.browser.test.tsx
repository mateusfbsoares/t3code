import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ShiftTapSelect } from "./ShiftTapSelect";

function Harness() {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setViewport} style={{ width: 600, height: 400, padding: 16 }}>
      <ShiftTapSelect viewport={viewport} />
      <div data-timeline-row-kind="message" data-message-role="assistant">
        <div data-assistant-citation-source="msg-1">
          <p id="para-1">First paragraph of the reply.</p>
          <ul>
            <li id="bullet-1">
              Parent bullet text
              <ul>
                <li id="bullet-sub">Nested child bullet</li>
              </ul>
            </li>
            <li id="bullet-2">Second bullet point</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function movePointerTo(element: HTMLElement, offsetX = 0) {
  const rect = element.getBoundingClientRect();
  window.dispatchEvent(
    new PointerEvent("pointermove", {
      clientX: rect.left + rect.width / 2 + offsetX,
      clientY: rect.top + rect.height / 2,
      bubbles: true,
    }),
  );
}

it("selects the closest block on Shift tap, clears on Escape, and ignores chords and Shift drags", async () => {
  await using _rendered = await render(<Harness />);
  const para = document.getElementById("para-1")!;
  const bullet2 = document.getElementById("bullet-2")!;

  // Tap Shift with mouse over the second bullet -> selects that bullet.
  movePointerTo(bullet2);
  await userEvent.keyboard("{Shift}");
  expect(window.getSelection()?.toString().trim()).toBe("Second bullet point");

  // Tap Shift over another block while something is selected -> switches selection to the new block.
  movePointerTo(para);
  await userEvent.keyboard("{Shift}");
  expect(window.getSelection()?.toString().trim()).toBe("First paragraph of the reply.");

  // Press Escape -> unselects.
  await userEvent.keyboard("{Escape}");
  expect(window.getSelection()?.isCollapsed ?? true).toBe(true);

  // Shift + A chord must not select.
  await userEvent.keyboard("{Shift>}a{/Shift}");
  expect(window.getSelection()?.isCollapsed ?? true).toBe(true);

  // Highlighting with Shift held keeps its own selection.
  await userEvent.keyboard("{Shift>}");
  document.dispatchEvent(new CustomEvent("t3:shift-selection", { detail: { phase: "start" } }));
  await userEvent.keyboard("{/Shift}");
  expect(window.getSelection()?.isCollapsed ?? true).toBe(true);

  // Moving the pointer >= 8px while Shift is held is not a tap.
  movePointerTo(para, 0);
  await userEvent.keyboard("{Shift>}");
  movePointerTo(para, 12);
  await userEvent.keyboard("{/Shift}");
  expect(window.getSelection()?.isCollapsed ?? true).toBe(true);
});
