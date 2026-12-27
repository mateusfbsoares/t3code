import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import { textDirection } from "~/textDirection";

import { usePatchSetting } from "~/hooks/usePatchSettings";
import { useThreadTitleHistory } from "./sidebar/threadSummaryStore";

export function ThreadTitleHistory({
  threadRef,
  currentTitle,
  inline = false,
}: {
  threadRef: ScopedThreadRef;
  currentTitle: string;
  inline?: boolean;
}) {
  const gt = useGT();
  const showPreviousThreadTitles = usePatchSetting("showPreviousThreadTitles");
  const history = useThreadTitleHistory(threadRef.environmentId, threadRef.threadId);
  if (!showPreviousThreadTitles) return null;
  const previous = history[0] === currentTitle ? history.slice(1) : history;
  if (previous.length === 0) return null;

  if (inline) {
    return (
      <ul
        aria-label={gt`Previous titles`}
        className="flex min-w-0 flex-1 basis-1/2 flex-wrap gap-x-2 gap-y-0.5 text-2xs text-muted-foreground/75"
      >
        {previous.map((title, index) => (
          <li className="min-w-0 wrap-anywhere" key={history.length - index}>
            {index > 0 ? <span aria-hidden className="me-2">·</span> : null}
            <bdi dir={textDirection(title)}>{title}</bdi>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section className="border-t border-border/60 pt-2 text-xs text-muted-foreground">
      <div className="mb-1 font-medium text-foreground">
        <T>Previous titles</T>
      </div>
      <ul className="list-disc space-y-1 ps-4">
        {previous.map((title, index) => (
          <li className="wrap-anywhere whitespace-normal" key={history.length - index}>
            <bdi dir={textDirection(title)}>{title}</bdi>
          </li>
        ))}
      </ul>
    </section>
  );
}
