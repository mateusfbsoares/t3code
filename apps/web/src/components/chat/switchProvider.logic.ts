import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type {
  ModelSelection,
  ProviderDriverKind,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";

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

/** The account a switch uses: one that reports plan limits, like the rows, else any enabled one. */
export function switchTarget(
  providers: ReadonlyArray<ServerProvider>,
  driver: ProviderDriverKind,
): ServerProvider | undefined {
  const enabled = providers.filter((entry) => entry.driver === driver && entry.enabled);
  return enabled.find(({ usageLimits }) => usageLimits?.windows.length) ?? enabled[0];
}

export type SwitchStep =
  /** Already on the provider. */
  | { readonly type: "none" }
  /** The thread itself runs on the provider, so dropping an unsent pick is enough. */
  | { readonly type: "restore"; readonly selection: ModelSelection }
  | { readonly type: "pick" };

/** What brings one thread to `driver`, given its own model and the composer's unsent pick. */
export function switchStep(
  driver: ProviderDriverKind,
  driverOf: (selection: ModelSelection) => string | undefined,
  own: ModelSelection | null,
  picked: ModelSelection | null,
): SwitchStep {
  const shown = picked ?? own;
  if (shown && driverOf(shown) === driver) return { type: "none" };
  if (own && driverOf(own) === driver) return { type: "restore", selection: own };
  return { type: "pick" };
}
