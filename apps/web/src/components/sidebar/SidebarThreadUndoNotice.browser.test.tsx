import "../../index.css";

import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";

import { showThreadUndoNotice } from "../../hooks/showThreadUndoNotice";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";

describe("undo history", () => {
  it("undoes just the row that is clicked", async () => {
    const [older, newer] = ["older", "newer"].map((title) => {
      const undo = vi.fn().mockResolvedValue({ _tag: "Success" });
      showThreadUndoNotice({
        action: title === "older" ? "Settled" : "Unpinned",
        title,
        undo,
        failureTitle: "Failed",
        claim: ThreadUndo.begin("pin", `env/${title}`),
      });
      return undo;
    });
    await using _screen = await render(
      <ul style={{ position: "fixed", bottom: 0, right: 0, display: "flex", width: 280 }}>
        <SidebarThreadUndoNotice />
      </ul>,
    );
    await userEvent.hover(page.getByRole("button", { name: "Undo history" }));
    await userEvent.click(page.getByRole("button", { name: /older/ }));
    await expect.poll(() => older!.mock.calls.length).toBe(1);
    expect(newer).not.toHaveBeenCalled();
    await expect.element(page.getByRole("button", { name: /newer/ })).toBeVisible();
  });
});
