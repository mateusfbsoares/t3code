import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { isProviderAvailable, type ServerProvider } from "@t3tools/contracts/server";
import { resolveProjectProviderInstanceEnabled, type ServerSettings } from "@t3tools/contracts/settings";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";

/** Usage-limit stops already continued elsewhere, newest last, so a reload never repeats one. */
const HANDLED_LIMIT = 200;

/**
 * The default model to continue a thread on after its run stopped at a usage limit, or null.
 * Locked threads, settled or archived threads, and defaults that are the same model, unavailable
 * or also out of limit are left alone.
 */
export function limitFailoverSelection(input: {
  readonly thread: Pick<
    EnvironmentThreadShell,
    "runtime" | "latestRun" | "modelSelection" | "archivedAt" | "settledOverride" | "projectId"
  >;
  readonly locked: boolean;
  readonly settings: ServerSettings | null | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly handled: ReadonlySet<string>;
  readonly now: number;
}): ModelSelection | null {
  const { thread, settings, providers, now } = input;
  const run = thread.latestRun;
  if (
    input.locked ||
    run === null ||
    input.handled.has(run.runId) ||
    run.status !== "failed" ||
    thread.runtime?.status !== "failed" ||
    thread.runtime.lastErrorClass !== "usage_limit" ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled"
  )
    return null;
  const target = settings?.defaultModelSelection ?? null;
  if (target === null) return null;
  const current = thread.modelSelection;
  if (current.instanceId === target.instanceId && current.model === target.model) return null;
  const provider = providers.find((entry) => entry.instanceId === target.instanceId);
  if (
    provider === undefined ||
    !provider.enabled ||
    !provider.installed ||
    provider.auth.status === "unauthenticated" ||
    !isProviderAvailable(provider) ||
    exhaustedUsageWindow(provider, now, target.model) !== undefined ||
    (settings &&
      !resolveProjectProviderInstanceEnabled(settings, thread.projectId, provider.instanceId))
  )
    return null;
  return target;
}

export function rememberHandled(handled: ReadonlyArray<string>, runId: string): string[] {
  return [...handled.filter((id) => id !== runId), runId].slice(-HANDLED_LIMIT);
}
