import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";

type SwitchableThread = Pick<
  EnvironmentThreadShell,
  "id" | "archivedAt" | "settledOverride" | "lineage" | "handoff"
> &
  Parameters<typeof effectiveSnoozed>[0];

/**
 * The threads a provider switch reaches: what the sidebar lists as active, and the open thread
 * whatever its state. Subagents take no messages, and a thread moved to another machine is a copy.
 */
export function activeThreads<Thread extends SwitchableThread>(
  threads: ReadonlyArray<Thread>,
  openThreadId: ThreadId | null,
  now: string,
): ReadonlyArray<Thread> {
  return threads.filter(
    (thread) =>
      thread.lineage.relationshipToParent !== "subagent" &&
      thread.handoff === null &&
      thread.archivedAt === null &&
      ((openThreadId !== null && thread.id === openThreadId) ||
        (thread.settledOverride !== "settled" && !effectiveSnoozed(thread, { now }))),
  );
}

/** The account a switch uses: the requested instance when enabled, else one reporting limits, else any enabled one. */
export function switchTarget(
  providers: ReadonlyArray<ServerProvider>,
  driver: ProviderDriverKind,
  instanceId?: string,
): ServerProvider | undefined {
  const enabled = providers.filter((entry) => entry.driver === driver && entry.enabled);
  if (instanceId !== undefined) {
    const exact = enabled.find((entry) => entry.instanceId === instanceId);
    if (exact) return exact;
  }
  return enabled.find(({ usageLimits }) => usageLimits?.windows.length) ?? enabled[0];
}

/** Whether two picks run the same way: account, model and options, in any order. */
export function sameSelection(a: ModelSelection, b: ModelSelection): boolean {
  const key = ({ instanceId, model, options }: ModelSelection) =>
    JSON.stringify([
      instanceId,
      model,
      (options ?? [])
        .map(({ id, value }) => [id, value])
        .toSorted(([x], [y]) => (x! < y! ? -1 : 1)),
    ]);
  return key(a) === key(b);
}
