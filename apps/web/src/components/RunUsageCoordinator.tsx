import { isAnyThreadWindowInView, subscribeThreadWindowVisibility } from "~/threadPopoutStore";
import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { UsageDay } from "@t3tools/contracts/usage";
import { useEffect, useEffectEvent, useState } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomValue } from "@effect/atom-react";
import { useQuietThreadShells } from "../state/entities";
import { serverEnvironment } from "../state/server";
import { environmentThreadDetails } from "../state/threads";
import { recordResets } from "./chat/resetCredits";
import {
  limitsDue,
  modelTokenRates,
  runCost,
  runTokens,
  type RunTokens,
} from "./chat/runUsage.logic";
import {
  createRunUsageTracker,
  type AccountRun,
  type RunUsageSource,
} from "./chat/runUsageTracker";

const TOKENS_TIMEOUT_MS = 30_000;
const PRICE_HISTORY_DAYS = 30;
const LIMITS_CHECK_MS = 30_000;

/** Opens the run's thread just long enough to read the totals its provider reported. */
function readSettledTokens({ environmentId, threadId, runId }: AccountRun) {
  const atom = environmentThreadDetails.quietThreadAtom({ environmentId, threadId });
  return new Promise<{ tokens: RunTokens; model: string | undefined } | null>((resolve) => {
    const finish = (result: { tokens: RunTokens; model: string | undefined } | null) => {
      clearTimeout(timer);
      // The first value can arrive while subscribing, before there is anything to unsubscribe.
      queueMicrotask(() => unsubscribe());
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), TOKENS_TIMEOUT_MS);
    const unsubscribe = appAtomRegistry.subscribe(
      atom,
      (thread) => {
        const tokens = thread && runTokens(thread.projection, runId);
        if (!tokens) return;
        const attempts = new Set(
          thread.projection.attempts.filter((a) => a.runId === runId).map((a) => a.id),
        );
        const turn = thread.projection.providerTurns.findLast(
          ({ runAttemptId }) => runAttemptId !== null && attempts.has(runAttemptId),
        );
        finish({ tokens, model: turn?.turnTokenUsage?.models?.[0] });
      },
      { immediate: true },
    );
  });
}

async function readModelRates(environmentId: AccountRun["environmentId"], model: string) {
  const day = (time: number) => UsageDay.make(new Date(time).toISOString().slice(0, 10));
  const result = await executeAtomQuery(
    appAtomRegistry,
    serverEnvironment.usageSummary({
      environmentId,
      input: {
        sinceDay: day(Date.now() - PRICE_HISTORY_DAYS * 86_400_000),
        untilDay: day(Date.now()),
        timeZone: "UTC",
      },
    }),
    { reportFailure: false },
  );
  return result._tag === "Success" ? modelTokenRates(result.value.buckets, model) : null;
}

const source: RunUsageSource = {
  read: ({ environmentId, instanceId }) =>
    appAtomRegistry
      .get(serverEnvironment.providersValueAtom(environmentId))
      ?.find((provider) => provider.instanceId === instanceId),
  refresh: ({ environmentId, instanceId }) =>
    runAtomCommand(
      appAtomRegistry,
      serverEnvironment.refreshProviders,
      { environmentId, input: { instanceId, limitsOnly: true, fresh: true } },
      { reportFailure: false },
    ),
  spend: async (run) => {
    const settled = await readSettledTokens(run);
    if (!settled || settled.tokens.partial) return undefined;
    const model = settled.model ?? run.model;
    const rates = await readModelRates(run.environmentId, model);
    return {
      model,
      weight: runCost(settled.tokens),
      ...(rates ? { usd: runCost(settled.tokens, rates) } : {}),
    };
  },
};

/** Reads plan limits as each run starts and settles, so its response can show what it spent. */
export function RunUsageCoordinator() {
  const threads = useQuietThreadShells();
  const [track] = useState(() => createRunUsageTracker(source));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- run transitions trigger limit reads outside React
  useEffect(() => track(threads), [threads, track]);
  const environmentIds = new Set(threads.map(({ environmentId }) => environmentId));
  return [...environmentIds].map((environmentId) => (
    <ProviderLimitsWatcher key={environmentId} environmentId={environmentId} />
  ));
}

/** Keeps limits current between runs, and remembers resets across failed reads. */
function ProviderLimitsWatcher({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the last reported resets in storage across failed reads
  useEffect(() => {
    if (providers) recordResets(environmentId, providers);
  }, [environmentId, providers]);

  const [asked] = useState(() => new Map<string, number>());
  const readDueLimits = useEffectEvent((forceMissing = false) => {
    if (!isAnyThreadWindowInView()) return;
    const list = providers ?? [];
    if (forceMissing) {
      for (const { instanceId, usageLimits } of list) {
        if (!usageLimits?.windows.length) asked.delete(instanceId);
      }
    }
    const now = Date.now();
    for (const { instanceId } of limitsDue(list, asked, now)) {
      asked.set(instanceId, now);
      void runAtomCommand(
        appAtomRegistry,
        serverEnvironment.refreshProviders,
        { environmentId, input: { instanceId, limitsOnly: true } },
        { reportFailure: false },
      );
    }
  });
  useEffect(() => {
    const check = () => readDueLimits();
    const onOnline = () => readDueLimits(true);
    let timer: ReturnType<typeof setInterval> | undefined;
    const sync = () => {
      if (!isAnyThreadWindowInView()) {
        clearInterval(timer);
        timer = undefined;
      } else if (timer === undefined) {
        check();
        timer = setInterval(check, LIMITS_CHECK_MS);
      }
    };
    const release = subscribeThreadWindowVisibility(sync);
    sync();
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(timer);
      release();
      window.removeEventListener("online", onOnline);
    };
  }, []);
  return null;
}
