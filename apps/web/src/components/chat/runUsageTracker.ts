import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";

import {
  limitsReadGapMs,
  runLimitWindows,
  type RunLimitWindow,
  type RunSpend,
} from "./runUsage.logic";
import { markRunsOverlapping, readRunLimits, updateRunLimits } from "./runUsageStore";

/** A run first seen later than this has already spent something. */
const JUST_CHANGED_MS = 30_000;
const READING_TIMEOUT_MS = 20_000;
/** A reading this old may miss use from outside T3 Code. */
const BASELINE_MAX_AGE_MS = 10 * 60_000;
/** While other runs still spend the account, a reading this recent is close enough. */
const BUSY_MAX_AGE_MS = 60_000;

export interface Account {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
}

export interface AccountRun extends Account {
  readonly threadId: ThreadId;
  readonly runId: RunId;
}

interface TrackedRun extends AccountRun {
  readonly started: Promise<void>;
}

const ACTIVE = new Set<string>(ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES);
// Not spending yet: a queued run waits for the one before it.
const isActive = (status: string) => ACTIVE.has(status) && status !== "queued";
const isRecent = (iso: string | null, within: number) =>
  iso !== null && Math.abs(Date.now() - Date.parse(iso)) <= within;

/** Where readings come from: the live provider snapshot, and a request to read it again. */
export interface RunUsageSource {
  readonly read: (account: Account) => Pick<ServerProvider, "driver" | "usageLimits"> | undefined;
  readonly refresh: (account: Account) => Promise<unknown>;
  /** What a settled run used, read from its thread. */
  readonly spend: (run: AccountRun) => Promise<RunSpend | undefined>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createRunUsageTracker(source: RunUsageSource) {
  const tracked = new Map<RunId, TrackedRun>();
  /** Runs that settled before this are unknown, so older readings cannot be trusted either. */
  const createdAt = Date.now();
  /** When a run last settled on each account; an older reading misses what that run used. */
  const lastSettled = new Map<string, number>();
  const accountKey = ({ environmentId, instanceId }: Account) =>
    JSON.stringify([environmentId, instanceId]);
  const isBusy = (run: AccountRun) =>
    [...tracked.values()].some(
      (other) => other.runId !== run.runId && accountKey(other) === accountKey(run),
    );

  /** Runs that settled and still wait for the reading that ends them. */
  const awaitingEnd = new Map<RunId, TrackedRun>();
  const lastAsked = new Map<string, number>();
  /** Reads held back by the provider's gap. Later callers join, since the read is yet to happen. */
  const heldReads = new Map<string, Promise<boolean>>();

  /** Asks the provider for its limits again and waits for the result on the config stream. */
  const readAgain = async (account: Account, askedAt: number): Promise<boolean> => {
    const key = accountKey(account);
    const checkedAt = () => source.read(account)?.usageLimits?.checkedAt;
    const provider = source.read(account);
    if (!provider) return false;
    const last = Math.max(Date.parse(checkedAt() ?? "") || 0, lastAsked.get(key) ?? 0);
    await sleep(Math.max(0, last + limitsReadGapMs(provider) - askedAt));
    heldReads.delete(key);
    const before = checkedAt();
    // T3 Code read them itself meanwhile.
    if (Date.parse(before ?? "") > askedAt) return true;
    lastAsked.set(key, Date.now());
    await source.refresh(account);
    const deadline = Date.now() + READING_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (checkedAt() !== before) return true;
      await sleep(250);
    }
    return false;
  };
  const takeReading = async (
    account: Account,
  ): Promise<ReadonlyArray<RunLimitWindow> | undefined> => {
    if (!source.read(account)?.usageLimits?.windows.length) return undefined;
    const key = accountKey(account);
    let read = heldReads.get(key);
    if (!read) {
      read = readAgain(account, Date.now());
      heldReads.set(key, read);
    }
    const done = await read;
    const provider = source.read(account);
    return done && provider ? runLimitWindows(provider, account.model) : undefined;
  };

  /** Every read costs a provider request, and Claude rate limits those, so reuse what still holds. */
  const reuseReading = (account: Account, maxAge: number, since: number) => {
    const provider = source.read(account);
    const checkedAt = Date.parse(provider?.usageLimits?.checkedAt ?? "");
    if (!provider || !(checkedAt >= since) || Date.now() - checkedAt > maxAge) return undefined;
    return runLimitWindows(provider, account.model);
  };

  const recordSpend = (run: AccountRun) =>
    void source.spend(run).then((spend) => {
      if (spend) updateRunLimits(run.runId, { spend });
    });

  const recordStart = async (run: AccountRun) => {
    // No reading separates this run from ones still awaiting theirs, so they share the change.
    const unread = [...awaitingEnd.values()].filter(
      (other) => accountKey(other) === accountKey(run),
    );
    for (const other of unread) {
      const known = readRunLimits(other.runId);
      markRunsOverlapping(other.runId, run.runId);
      if (!known?.shared) recordSpend(other);
    }
    if (unread.length > 0) return;
    // An overlapping group is measured from its first run's start, so later ones need no read.
    const start =
      (isBusy(run)
        ? reuseReading(run, BASELINE_MAX_AGE_MS, createdAt)
        : reuseReading(run, BASELINE_MAX_AGE_MS, lastSettled.get(accountKey(run)) ?? createdAt)) ??
      (await takeReading(run));
    if (start?.length) updateRunLimits(run.runId, { start });
  };
  const recordEnd = async (run: TrackedRun) => {
    const endAt = Date.now();
    lastSettled.set(accountKey(run), endAt);
    awaitingEnd.set(run.runId, run);
    // Only an overlapping run needs its tokens here; reading them can load its thread.
    if (readRunLimits(run.runId)?.shared) recordSpend(run);
    await run.started;
    const end =
      (isBusy(run) ? reuseReading(run, BUSY_MAX_AGE_MS, createdAt) : undefined) ??
      (await takeReading(run));
    awaitingEnd.delete(run.runId);
    if (!end?.length) return;
    updateRunLimits(run.runId, { end, endAt });
  };

  const settleEnded = (active: ReadonlySet<RunId>) => {
    for (const [runId, run] of tracked) {
      if (active.has(runId)) continue;
      tracked.delete(runId);
      void recordEnd(run);
    }
  };

  return (threads: ReadonlyArray<EnvironmentThreadShell>) => {
    const active = new Set(
      threads.flatMap(({ latestRun }) =>
        latestRun && isActive(latestRun.status) ? [latestRun.runId] : [],
      ),
    );
    // Settle first: a queued follow-up can replace the run before it in one update.
    settleEnded(active);
    for (const thread of threads) {
      const run = thread.latestRun;
      if (!run) continue;
      const account: AccountRun = {
        threadId: thread.id,
        runId: run.runId,
        environmentId: thread.environmentId,
        instanceId: thread.providerInstanceId,
        model: thread.modelSelection.model,
      };
      if (!isActive(run.status)) {
        // The app reloaded mid-run and the run settled just before this list arrived.
        const stored = readRunLimits(run.runId);
        if (
          !tracked.has(run.runId) &&
          stored?.start &&
          !stored.end &&
          isRecent(run.completedAt, JUST_CHANGED_MS)
        ) {
          tracked.set(run.runId, { ...account, started: Promise.resolve() });
        }
        continue;
      }
      if (tracked.has(run.runId)) continue;
      for (const [otherId, other] of tracked) {
        if (
          active.has(otherId) &&
          other.environmentId === account.environmentId &&
          other.instanceId === account.instanceId
        ) {
          markRunsOverlapping(otherId, run.runId);
        }
      }
      const known = readRunLimits(run.runId)?.start !== undefined;
      const justStarted = isRecent(run.startedAt ?? run.requestedAt, JUST_CHANGED_MS);
      tracked.set(run.runId, {
        ...account,
        started: !known && justStarted ? recordStart(account) : Promise.resolve(),
      });
    }
    settleEnded(active);
  };
}
