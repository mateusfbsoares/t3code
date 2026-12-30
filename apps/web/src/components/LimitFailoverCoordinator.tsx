import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { resolveThreadOpenRoute } from "~/lib/sideChatPane";
import { newMessageId } from "~/lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useQuietThreadShells } from "../state/entities";
import { serverEnvironment } from "../state/server";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { revealThreadPopout } from "../threadPopoutStore";
import { limitFailoverSelection, rememberHandled } from "./chat/limitFailover.logic";
import { readProviderLocks } from "./chat/providerLocks";
import { stackedThreadToast, toastManager } from "./ui/toast";

const STORAGE_KEY = "t3code:limit-failover:v1";
const WINDOW_LOCK = "t3code:limit-failover";
const RECHECK_MS = 60_000;

function readHandled(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function markHandled(runId: string) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rememberHandled(readHandled(), runId)));
  } catch {
    // Storage is blocked: the run id stays in memory below for this session.
  }
}

const handledThisSession = new Set<string>();

function needsUsageLimitCheck(thread: EnvironmentThreadShell) {
  return (
    thread.runtime?.status === "failed" &&
    thread.runtime.lastErrorClass === "usage_limit" &&
    thread.latestRun !== null &&
    !handledThisSession.has(thread.latestRun.runId)
  );
}

/**
 * When a thread's run stops at a usage limit and the Default Model is another model with limit
 * left, continues that run on the Default Model, unless the thread is locked to its provider.
 */
export function LimitFailoverCoordinator() {
  const gt = useGT();
  const router = useRouter();
  const threads = useQuietThreadShells();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });

  const continueThread = async (thread: EnvironmentThreadShell) => {
    const run = thread.latestRun;
    if (run === null) return;
    const handled = new Set([...readHandled(), ...handledThisSession]);
    const selection = limitFailoverSelection({
      thread,
      locked: readProviderLocks()[thread.id] !== undefined,
      settings: appAtomRegistry.get(serverEnvironment.settingsValueAtom(thread.environmentId)),
      providers:
        appAtomRegistry.get(serverEnvironment.providersValueAtom(thread.environmentId)) ?? [],
      handled,
      now: Date.now(),
    });
    if (selection === null) return;
    // Every window runs this; only the first to claim a run continues it.
    handledThisSession.add(run.runId);
    markHandled(run.runId);
    const result = await startTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        manualContinuationOfRunId: run.runId,
        modelSelection: selection,
        message: { messageId: newMessageId(), role: "user", text: "", attachments: [] },
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "start",
      },
    });
    const providers =
      appAtomRegistry.get(serverEnvironment.providersValueAtom(thread.environmentId)) ?? [];
    const target = providers.find((entry) => entry.instanceId === selection.instanceId);
    const name = target?.models.find((model) => model.slug === selection.model)?.name;
    const model = name ?? selection.model;
    const stoppedOn = providers.find(
      (entry) => entry.instanceId === thread.modelSelection.instanceId,
    );
    const provider =
      (stoppedOn && PROVIDER_DISPLAY_NAMES[stoppedOn.driver]) ?? thread.modelSelection.instanceId;
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    toastManager.add(
      stackedThreadToast({
        type: result._tag === "Success" ? "success" : "warning",
        title:
          result._tag === "Success"
            ? gt`Continued on ${{ model }}`
            : gt`Could not continue on ${{ model }}`,
        description: gt`${{ title: thread.title }} stopped at the ${{ provider }} usage limit.`,
        data: {
          threadRef,
          hideCopyButton: true,
          placement: "chat-header",
          open: () => {
            if (revealThreadPopout(threadRef)) return;
            void router.navigate({
              to: "/$environmentId/$threadId",
              params: resolveThreadOpenRoute(threadRef, thread, false),
            });
          },
        },
      }),
    );
  };

  const check = useEffectEvent((shells: ReadonlyArray<EnvironmentThreadShell>) => {
    const stopped = shells.filter(needsUsageLimitCheck);
    if (stopped.length === 0) return;
    const run = async () => {
      for (const thread of stopped) await continueThread(thread);
    };
    if (!("locks" in navigator)) {
      void run();
      return;
    }
    void navigator.locks.request(WINDOW_LOCK, { ifAvailable: true }, async (lock) => {
      if (lock !== null) await run();
    });
  });
  const recheck = useEffectEvent(() => {
    if (!threads.some(needsUsageLimitCheck)) return false;
    check(threads);
    return true;
  });
  const stoppedRuns = threads
    .filter(needsUsageLimitCheck)
    .map((thread) => thread.latestRun!.runId)
    .join("\0");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a run stopping at a limit starts a continuation on the server
  useEffect(() => check(threads), [threads]);
  // Settings and limits can arrive after the stop, so look again now and then.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer re-reads limits outside React
  useEffect(() => {
    if (!stoppedRuns) return;
    const timer = setInterval(() => {
      if (!recheck()) clearInterval(timer);
    }, RECHECK_MS);
    return () => clearInterval(timer);
  }, [stoppedRuns]);
  return null;
}
