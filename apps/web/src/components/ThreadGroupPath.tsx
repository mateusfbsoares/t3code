import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { subgroupLabel, subgroupOf, useSubgroupStore } from "../lib/threadSubgroups";

type GroupedThread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "group">;

/** "Group › Subgroup" of the thread, or null when it is in no group. */
export function useThreadGroupPath(thread: GroupedThread | null | undefined): string | null {
  const subgroup = useSubgroupStore((state) =>
    thread ? subgroupOf(thread, state.byThread) : null,
  );
  if (!thread?.group) return null;
  return subgroup === null ? thread.group.name : `${thread.group.name} \u203a ${subgroupLabel(subgroup, " \u203a ")}`;
}

/** The thread's group and subgroup as one quiet line. Draws nothing for an ungrouped thread. */
export function ThreadGroupPath({
  thread,
  className,
}: {
  thread: GroupedThread | null | undefined;
  className?: string;
}) {
  const path = useThreadGroupPath(thread);
  if (path === null) return null;
  return (
    <div
      data-thread-group-path
      dir={textDirection(path)}
      className={cn(
        "truncate text-[color-mix(in_srgb,var(--foreground)_30%,var(--muted-foreground))]",
        className,
      )}
    >
      {path}
    </div>
  );
}
