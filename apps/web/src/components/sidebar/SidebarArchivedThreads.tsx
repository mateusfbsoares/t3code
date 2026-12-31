import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react";
import { ArchiveRestoreIcon, CheckIcon } from "lucide-react";

import { textDirection } from "~/textDirection";
import { RelativeTime } from "../RelativeTime";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useThreadLines } from "./threadSummaryStore";

/** Archived threads, newest first. Opening one leaves it archived. */
export function SidebarArchivedThreads({
  threads,
  projectNameOf,
  onOpen,
  onUnarchive,
  onSettle,
}: {
  threads: readonly EnvironmentThreadShell[];
  projectNameOf: (thread: EnvironmentThreadShell) => string | null;
  onOpen: (thread: EnvironmentThreadShell) => void;
  onUnarchive: (thread: EnvironmentThreadShell) => void;
  onSettle: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  return (
    <ul aria-label={gt({ context: "sidebar section" })`Archived`} data-testid="sidebar-archived">
      {threads.map((thread) => (
        <li key={`${thread.environmentId}:${thread.id}`}>
          <ArchivedThreadRow
            thread={thread}
            projectName={projectNameOf(thread)}
            onOpen={() => onOpen(thread)}
            onUnarchive={() => onUnarchive(thread)}
            onSettle={() => onSettle(thread)}
          />
        </li>
      ))}
    </ul>
  );
}

function ArchivedThreadRow({
  thread,
  projectName,
  onOpen,
  onUnarchive,
  onSettle,
}: {
  thread: EnvironmentThreadShell;
  projectName: string | null;
  onOpen: () => void;
  onUnarchive: () => void;
  onSettle: () => void;
}) {
  const gt = useGT();
  const lines = useThreadLines(thread);
  const title = lines.title ?? thread.title;
  const unarchiveLabel = gt`Unarchive without opening`;
  const settleLabel = gt`Unarchive and settle`;
  return (
    <div
      role="button"
      data-sidebar-row={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
      tabIndex={0}
      title={gt`Open (stays archived)`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className="group/archived flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-xs outline-hidden ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset"
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <span
          className="min-w-0 flex-1 truncate text-sidebar-foreground"
          dir={textDirection(title) ?? "auto"}
        >
          {title}
        </span>
        <span className="shrink-0 text-2xs text-sidebar-muted-foreground/70 tabular-nums group-any-hover/archived:hidden">
          {thread.archivedAt ? <RelativeTime timestamp={thread.archivedAt} /> : null}
        </span>
        <SharedTooltipTrigger
          label={unarchiveLabel}
          render={
            <button
              type="button"
              aria-label={unarchiveLabel}
              onClick={(event) => {
                event.stopPropagation();
                onUnarchive();
              }}
              className="hidden size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground hover:text-sidebar-foreground group-any-hover/archived:inline-flex focus-visible:inline-flex"
            />
          }
        >
          <ArchiveRestoreIcon aria-hidden className="size-3.5" />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          label={settleLabel}
          render={
            <button
              type="button"
              aria-label={settleLabel}
              onClick={(event) => {
                event.stopPropagation();
                onSettle();
              }}
              className="hidden size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground hover:text-sidebar-foreground group-any-hover/archived:inline-flex focus-visible:inline-flex"
            />
          }
        >
          <CheckIcon aria-hidden className="size-3.5" />
        </SharedTooltipTrigger>
      </span>
      {lines.description || projectName ? (
        <span
          className="w-full truncate text-sidebar-muted-foreground/75"
          dir={textDirection(lines.description ?? projectName ?? "") ?? "auto"}
        >
          {lines.description ?? projectName}
        </span>
      ) : null}
    </div>
  );
}
