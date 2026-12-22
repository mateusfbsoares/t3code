import type { ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useEffect } from "react";

import { restoreFocusOnThreadEnter } from "../../lib/terminalFocus";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";

/** Focuses a side chat's message input, or its pane when it has none, once the panel mounts it. */
export function focusSideThread(threadId: ThreadId, hasComposer: boolean, doc: Document) {
  const pane = `[data-side-chat-pane="${CSS.escape(threadId)}"]`;
  requestWorkspaceFocus(
    {
      area: "panel",
      selector: hasComposer
        ? `${pane} [data-workspace-area="composer"] [contenteditable="true"]`
        : pane,
    },
    doc,
  );
}

/** Restores thread focus as soon as the composer mounts. */
export function useFocusComposerOnThreadOpen(
  threadRef: ScopedThreadRef | null,
  root: HTMLElement | null,
  enabled: boolean,
  terminalOpen: boolean,
  focusComposer: () => void,
  focusSideThread: (threadId: ThreadId, hasComposer: boolean, doc: Document) => void,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores DOM focus on thread entry and after the drawer opens or closes
  useEffect(() => {
    if (!threadRef || !enabled || !root) return;
    // Keep focus on a sidebar rename input or the draft project picker trigger.
    const keepsFocus = () =>
      root.ownerDocument.activeElement?.matches(
        "[data-sidebar-row] input, [data-draft-project-trigger]",
      ) ?? false;
    return restoreFocusOnThreadEnter(threadRef, {
      root,
      focusComposer: () => {
        if (!keepsFocus()) focusComposer();
      },
      focusSideThread: (threadId, hasComposer) => {
        if (!keepsFocus()) focusSideThread(threadId, hasComposer, root.ownerDocument);
      },
    });
  }, [
    threadRef,
    root,
    enabled,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Drawer visibility changes also restore focus after explicit open/close actions.
    terminalOpen,
    focusComposer,
    focusSideThread,
  ]);
}
