import { describe, expect, it } from "vite-plus/test";

import { extractLatestThreadSnippet, formatSnippetText } from "./threadSnippetStore";

describe("threadSnippetStore", () => {
  it("strips markdown noise and collapses whitespace into one line", () => {
    expect(
      formatSnippetText(
        "### Heading\n\n- Check [Sidebar.tsx](file:///tmp/a) and `SidebarThreadRow`\n> **done**",
      ),
    ).toBe("Heading Check Sidebar.tsx and SidebarThreadRow done");
  });

  it("truncates long text with an ellipsis", () => {
    const out = formatSnippetText("word ".repeat(50));
    expect(out.length).toBeLessThanOrEqual(140);
    expect(out.endsWith("…")).toBe(true);
  });

  it("picks the latest non-empty user or assistant message and skips system/workflow scripts", () => {
    const snippet = extractLatestThreadSnippet([
      { role: "user", text: "First prompt" },
      { role: "assistant", text: "Finished updating the sidebar tabs." },
      { role: "system", text: "Internal system note" },
      { role: "user", text: "workflow script", workflowScript: true },
      { role: "assistant", text: "   \n  " },
    ]);
    expect(snippet).toEqual({
      role: "assistant",
      text: "Finished updating the sidebar tabs.",
    });
  });

  it("returns user role when the latest message is a prompt", () => {
    const snippet = extractLatestThreadSnippet([
      { role: "assistant", text: "Old reply" },
      { role: "user", text: "Add the snooze clock icon to snoozed" },
    ]);
    expect(snippet).toEqual({
      role: "user",
      text: "Add the snooze clock icon to snoozed",
    });
  });
});
