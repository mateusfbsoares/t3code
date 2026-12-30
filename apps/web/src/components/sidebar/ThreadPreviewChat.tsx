import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T } from "gt-react";
import { lazy, Suspense, useEffect, useState } from "react";

import { ComposerHandleContext } from "~/composerHandleContext";
import { useQuietThreadShell, useThreadUpdatedAt } from "~/state/entities";
import { BackgroundThreadContext } from "../chat/backgroundThread";

const ChatView = lazy(() => import("../ChatView"));

const loadingThread = (
  <p className="p-4 text-sm text-muted-foreground" role="status">
    <T>Loading thread…</T>
  </p>
);

const CHAT_PREVIEW_DWELL_MS = 125;

/**
 * A thread's conversation and composer, as the sidebar and Ctrl+K previews show them. The chat
 * loads after a short dwell, so passing over threads costs nothing: key it by thread.
 */
export function ThreadPreviewChat(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onOpenThread: () => void;
  readonly onClose: () => void;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timeout = window.setTimeout(() => setReady(true), CHAT_PREVIEW_DWELL_MS);
    return () => window.clearTimeout(timeout);
  }, []);
  return (
    <div
      data-side-chat-pane
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground [--text-sm:0.8rem] [--text-base:0.9rem] [&_.composer-tiptap]:text-[calc(var(--font-size-prompt,0.875rem)*0.9)]"
    >
      {ready ? <LoadedThreadPreviewChat {...props} /> : loadingThread}
    </div>
  );
}

function LoadedThreadPreviewChat({
  threadRef,
  onOpenThread,
  onClose,
}: Parameters<typeof ThreadPreviewChat>[0]) {
  const shell = useQuietThreadShell(threadRef);
  // No thread list holds an archived thread, so wait for its own data instead.
  const unlistedUpdatedAt = useThreadUpdatedAt(shell === null ? threadRef : null);
  if (shell === null && unlistedUpdatedAt === null) return loadingThread;
  return (
    <Suspense fallback={loadingThread}>
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            routeKind="server"
            embedded={{
              hostRef: threadRef,
              openToolDiff: onOpenThread,
              runShellCommand: onOpenThread,
            }}
            hoverPreview
            onCloseTab={onClose}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </Suspense>
  );
}
