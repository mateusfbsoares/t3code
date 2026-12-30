import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import {
  addThreadHighlight,
  addThreadNote,
  removeThreadAnnotation,
  THREAD_HIGHLIGHTS_STORAGE_KEY,
} from "~/lib/threadHighlights";
import { render } from "../../../test/render";
import { ThreadNotesCount } from "./ThreadNotesCount";

describe("ThreadNotesCount", () => {
  it("counts a thread's highlights and notes, and shows nothing without any", async () => {
    window.localStorage.removeItem(THREAD_HIGHLIGHTS_STORAGE_KEY);
    const screen = await render(<ThreadNotesCount threadKey="env:thread" />);
    const badge = () => document.querySelector("[data-testid='sidebar-thread-notes-count']");
    expect(badge()).toBeNull();
    const note = addThreadNote("env:thread", "Come back");
    await expect.poll(() => badge()?.textContent).toBe("1");
    removeThreadAnnotation("env:thread", note.id);
    await expect.poll(badge).toBeNull();
    await screen.unmount();
  });

  it("lists the passages and comments in a card on hover", async () => {
    window.localStorage.removeItem(THREAD_HIGHLIGHTS_STORAGE_KEY);
    addThreadHighlight(
      "env:thread",
      { messageId: "m", text: "pastel yellow", start: 0, end: 13, prefix: "", suffix: "" },
      "Why yellow",
    );
    addThreadNote("env:thread", "Come back");
    const opened: boolean[] = [];
    const screen = await render(
      <ThreadNotesCount threadKey="env:thread" onOpenChange={(open) => opened.push(open)} />,
    );
    await userEvent.hover(page.getByTestId("sidebar-thread-notes-count"));
    const preview = page.getByTestId("sidebar-thread-notes-preview");
    const text = () => preview.element().textContent;
    await expect.poll(text).toBe("pastel yellowWhy yellowCome back");
    expect(opened).toEqual([true]);
    await screen.unmount();
  });
});
