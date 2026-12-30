import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useAtomValue } from "@effect/atom-react";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { use } from "react";
import { useShallow } from "zustand/react/shallow";

import { useComposerDraftModelState, useComposerDraftStore } from "../../composerDraftStore";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { useQuietThreadProjection, useQuietThreadShell } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { resolveActiveThreadRouteRef } from "../../threadRoutes";
import { getModelEffortLabel } from "./modelEffortLabel";
import { usableResets, useKnownResets, type KnownResets } from "./resetCredits";
import {
  antigravityModelPool,
  antigravityPool,
  formatRunChange,
  formatRunPercent,
  limitKind,
  limitsAreStale,
  NOTABLE_CHANGE,
  liveProviderRows,
  runLimitChanges,
  runTokens,
  SHOW_TOKENS,
  splitLimitChanges,
  type ProviderRow,
} from "./runUsage.logic";
import { ProviderThreadsPreview, useProviderThreads } from "../sidebar/ProviderThreadsPreview";
import { useProviderLock, setProviderLock } from "./providerLocks";
import { RunUsageGrid, type RunUsageGridRow } from "./RunUsageGrid";
import { useRunLimits } from "./runUsageStore";
import { useSwitchProvider } from "./useSwitchProvider";
import { TimelineRowCtx } from "./timelineRowContext";

/**
 * What one prompt and its response used. The newest response also shows what each provider's plan
 * has left right now; an older one would repeat those numbers or show outdated ones.
 */
export function RunUsageLine({ runId }: { readonly runId: RunId | null }) {
  const { threadRef } = use(TimelineRowCtx);
  if (threadRef === null || runId === null) return null;
  return <RunUsage threadRef={threadRef} runId={runId} />;
}

/** How the rows write what a provider has left. */
function usePlanText(now: number) {
  const m = useMessages();
  const locale = useFormattingLocale();
  const percent = (value: number) => formatRunPercent(value, locale);
  const timeLeft = (until: string) => formatDuration(Date.parse(until) - now, m);

  const cell = (row: ProviderRow, kind: "session" | "weekly", change: string | null) => {
    const value = row[kind];
    const resetsAt = row[`${kind}ResetsAt`];
    if (value === undefined && change === null) return undefined;
    return {
      left: value === undefined ? null : percent(Math.round(value)),
      change,
      resetsIn: resetsAt === undefined ? null : timeLeft(resetsAt),
      stale: limitsAreStale(row.checkedAt, now),
    };
  };
  const resetFigure = (resets: ReadonlyArray<KnownResets>, driver: string) => {
    const reset = resets.find((entry) => entry.driver === driver);
    return (
      reset && {
        count: reset.count,
        timeLeft: reset.expiresAt === undefined ? null : timeLeft(reset.expiresAt),
      }
    );
  };
  return { cell, resetFigure };
}

/** The global default provider (and Antigravity pool) for new chats and unlocked threads. */
function useDefaultTarget(
  environmentId: EnvironmentId,
  providers: ReadonlyArray<ServerProvider> | null | undefined,
): {
  readonly driver: ProviderDriverKind;
  readonly instanceId: ProviderInstanceId;
  readonly pool?: ProviderRow["pool"];
} | null {
  const defaultModelSelection = useEnvironmentSettings(
    environmentId,
    (settings) => settings.defaultModelSelection,
  );
  const stickyActiveProvider = useComposerDraftStore((store) => store.stickyActiveProvider);
  const stickyModelSelectionByProvider = useComposerDraftStore(
    (store) => store.stickyModelSelectionByProvider,
  );
  const instanceId = defaultModelSelection?.instanceId ?? stickyActiveProvider;
  if (!instanceId) return null;
  const provider = providers?.find((entry) => entry.instanceId === instanceId);
  if (!provider) return null;
  const model =
    defaultModelSelection?.model ?? stickyModelSelectionByProvider[instanceId]?.model ?? "";
  const pool =
    provider.driver === "antigravity" ? (antigravityModelPool(model) ?? "gemini") : undefined;
  return { driver: provider.driver, instanceId: provider.instanceId, ...(pool ? { pool } : {}) };
}

function isDefaultRow(
  row: ProviderRow,
  defaultTarget: ReturnType<typeof useDefaultTarget>,
): boolean {
  if (!defaultTarget || row.driver !== defaultTarget.driver) return false;
  if (row.pool !== undefined) return defaultTarget.pool === row.pool;
  if (row.driver === "acpRegistry" && row.instanceId !== undefined) {
    return row.instanceId === defaultTarget.instanceId;
  }
  return true;
}

function acpRegistryBranding(
  instanceId: string | undefined,
  providers: ReadonlyArray<ServerProvider> | null | undefined,
  providerInstances: Readonly<Record<string, { readonly config?: unknown }>> | undefined,
): { readonly acpRegistryAgentId?: string; readonly acpRegistryIconUrl?: string } {
  if (!instanceId) return {};
  const provider = providers?.find((entry) => entry.instanceId === instanceId);
  if (provider?.driver !== "acpRegistry") return {};
  const explicit =
    providerInstances && Object.hasOwn(providerInstances, instanceId)
      ? providerInstances[instanceId]
      : undefined;
  const config =
    explicit?.config !== null && typeof explicit?.config === "object"
      ? (explicit.config as Readonly<Record<string, unknown>>)
      : null;
  if (config?.source === "local") return {};
  const agentId =
    typeof config?.agentId === "string" && config.agentId.trim()
      ? config.agentId.trim()
      : undefined;
  const iconUrl =
    typeof config?.registryIconUrl === "string" && config.registryIconUrl.trim()
      ? config.registryIconUrl.trim()
      : provider.iconUrl;
  return {
    ...(agentId ? { acpRegistryAgentId: agentId } : {}),
    ...(iconUrl ? { acpRegistryIconUrl: iconUrl } : {}),
  };
}

/** What each provider's plan has left before a new chat starts, marking the selected one. */
export function NewChatUsage({
  threadId,
  environmentId,
  instanceId,
  driver,
  model,
  effort,
}: {
  readonly threadId: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly model: string;
  readonly effort: string | null;
}) {
  const gt = useGT();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const providerInstances = useEnvironmentSettings(
    environmentId,
    (settings) => settings.providerInstances,
  );
  const defaultTarget = useDefaultTarget(environmentId, providers);
  const knownResets = useKnownResets(environmentId);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const text = usePlanText(now);
  const provider = providers?.find((entry) => entry.instanceId === instanceId);
  const rows = liveProviderRows(
    providers ?? [],
    { driver, name: provider?.displayName ?? driver, instanceId, model },
    now,
  );
  if (!rows.some(({ session, weekly }) => session !== undefined || weekly !== undefined)) {
    return null;
  }
  const resets = usableResets(knownResets, now);
  return (
    <UsageRows
      threadId={threadId}
      environmentId={environmentId}
      ownLabel={gt`Selected for this chat`}
      rows={rows.map((row) => ({
        driver: row.driver,
        name: row.name,
        instanceId: row.instanceId,
        ...acpRegistryBranding(row.instanceId, providers, providerInstances),
        pool: row.pool,
        own: row.own,
        isDefault: isDefaultRow(row, defaultTarget),
        effort: row.own ? effort : null,
        session: text.cell(row, "session", null),
        weekly: text.cell(row, "weekly", null),
        resets: text.resetFigure(resets, row.driver),
      }))}
    />
  );
}

function UsageRows({
  threadId,
  environmentId,
  interactive: interactiveProp,
  compact = false,
  className,
  rows,
  ownLabel,
}: {
  /** The open thread for locking/unlocking; null on older responses or when no thread is open. */
  readonly threadId: ThreadId | null;
  readonly environmentId?: EnvironmentId | null | undefined;
  /** Makes the rows switch providers; false on older responses, which show only their own use. */
  readonly interactive?: boolean | undefined;
  readonly compact?: boolean | undefined;
  readonly className?: string | undefined;
  readonly rows: ReadonlyArray<RunUsageGridRow>;
  readonly ownLabel: string;
}) {
  const interactive = interactiveProp ?? threadId !== null;
  return (
    <div
      data-run-usage=""
      className={cn(
        "mt-1 w-fit max-w-full",
        compact ? "overflow-x-auto" : "overflow-hidden",
        className,
      )}
    >
      {interactive ? (
        <SwitchableGrid
          threadId={threadId}
          environmentId={environmentId}
          rows={rows}
          ownLabel={ownLabel}
          compact={compact}
        />
      ) : (
        <RunUsageGrid rows={rows} ownLabel={ownLabel} compact={compact} />
      )}
    </div>
  );
}

function SwitchableGrid({
  threadId,
  environmentId,
  rows,
  ownLabel,
  compact,
}: {
  readonly threadId: ThreadId | null;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly rows: ReadonlyArray<RunUsageGridRow>;
  readonly ownLabel: string;
  readonly compact: boolean;
}) {
  const locked = useProviderLock(threadId);
  const onSwitch = useSwitchProvider(threadId, environmentId);
  const onUnlock = () => {
    if (threadId !== null) setProviderLock(threadId, null);
  };
  const { value, threadsOf, countsOf } = useProviderThreads();
  const target = (row: RunUsageGridRow) => ({
    driver: row.driver,
    instanceId: row.instanceId,
    pool: row.pool,
  });
  const counts = countsOf(rows.map(target));
  return (
    <RunUsageGrid
      rows={counts ? rows.map((row, index) => ({ ...row, threads: counts[index]! })) : rows}
      // The menu belongs to the sidebar's rows; the chat's rows only switch.
      wrapRow={
        value && compact
          ? (row, button) => (
              <ProviderThreadsPreview
                name={row.name}
                target={target(row)}
                value={value}
                threadsOf={threadsOf}
                trigger={button}
              />
            )
          : undefined
      }
      ownLabel={ownLabel}
      compact={compact}
      actions={{ locked, onSwitch, onUnlock }}
    />
  );
}

/** Live provider limits in the sidebar above the thread inbox tabs, with the same switch & lock actions. */
export function SidebarUsage() {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const routeTarget = useShownThreadRouteTarget().shownTarget;
  const routeDraftThread = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const routeDraftRedirect = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getPromotedDraftRedirect(routeTarget.draftId) : null,
  );
  const routeThreadRef = resolveActiveThreadRouteRef(
    routeTarget,
    routeDraftThread,
    routeDraftRedirect,
  );
  const threadShell = useQuietThreadShell(routeThreadRef);
  const composerDraft = useComposerDraftModelState(
    routeThreadRef ?? (routeTarget?.kind === "draft" ? routeTarget.draftId : null),
  );
  const stickyActiveProvider = useComposerDraftStore((store) => store.stickyActiveProvider);
  const stickyModelSelectionByProvider = useComposerDraftStore(
    (store) => store.stickyModelSelectionByProvider,
  );

  const environmentId =
    routeThreadRef?.environmentId ?? routeDraftThread?.environmentId ?? primaryEnvironmentId;
  if (!environmentId) return null;

  const openThreadId = routeThreadRef?.threadId ?? routeDraftThread?.threadId ?? null;
  let activeInstanceId: ProviderInstanceId | null = null;
  let activeModel = "";
  if (routeThreadRef !== null) {
    if (composerDraft.modelSelectionExplicit === true && composerDraft.activeProvider) {
      activeInstanceId = composerDraft.activeProvider;
      activeModel = composerDraft.modelSelectionByProvider[activeInstanceId]?.model ?? "";
    } else if (threadShell) {
      activeInstanceId = threadShell.modelSelection.instanceId;
      activeModel = threadShell.modelSelection.model;
    }
  } else if (routeTarget?.kind === "draft") {
    activeInstanceId = composerDraft.activeProvider ?? stickyActiveProvider;
    activeModel =
      (activeInstanceId
        ? (composerDraft.modelSelectionByProvider[activeInstanceId]?.model ??
          stickyModelSelectionByProvider[activeInstanceId]?.model)
        : undefined) ?? "";
  } else {
    activeInstanceId = stickyActiveProvider;
    activeModel =
      (activeInstanceId ? stickyModelSelectionByProvider[activeInstanceId]?.model : undefined) ??
      "";
  }

  return (
    <SidebarUsageRows
      environmentId={environmentId}
      openThreadId={openThreadId}
      activeInstanceId={activeInstanceId}
      activeModel={activeModel}
    />
  );
}

function SidebarUsageRows({
  environmentId,
  openThreadId,
  activeInstanceId,
  activeModel,
}: {
  readonly environmentId: EnvironmentId;
  readonly openThreadId: ThreadId | null;
  readonly activeInstanceId: ProviderInstanceId | null;
  readonly activeModel: string;
}) {
  const gt = useGT();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const providerInstances = useEnvironmentSettings(
    environmentId,
    (settings) => settings.providerInstances,
  );
  const defaultTarget = useDefaultTarget(environmentId, providers);
  const knownResets = useKnownResets(environmentId);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const text = usePlanText(now);
  const activeProvider = activeInstanceId
    ? providers?.find((entry) => entry.instanceId === activeInstanceId)
    : undefined;
  const rows = liveProviderRows(
    providers ?? [],
    activeProvider
      ? {
          driver: activeProvider.driver,
          name: activeProvider.displayName ?? activeProvider.driver,
          instanceId: activeProvider.instanceId,
          model: activeModel,
        }
      : null,
    now,
  );
  if (!rows.some(({ session, weekly }) => session !== undefined || weekly !== undefined)) {
    return null;
  }
  const resets = usableResets(knownResets, now);
  return (
    <UsageRows
      threadId={openThreadId}
      environmentId={environmentId}
      interactive
      compact
      className="mt-1.5"
      ownLabel={gt`Selected provider`}
      rows={rows.map((row) => ({
        driver: row.driver,
        name: row.name,
        instanceId: row.instanceId,
        ...acpRegistryBranding(row.instanceId, providers, providerInstances),
        pool: row.pool,
        own: row.own,
        isDefault: isDefaultRow(row, defaultTarget),
        session: text.cell(row, "session", null),
        weekly: text.cell(row, "weekly", null),
        resets: text.resetFigure(resets, row.driver),
      }))}
    />
  );
}

function RunUsage({
  threadRef,
  runId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly runId: RunId;
}) {
  const thread = useQuietThreadProjection(threadRef);
  const stored = useRunLimits(runId);
  const run = thread?.projection.runs.find(({ id }) => id === runId);
  if (!thread || !run) return null;
  const newest =
    thread.projection.runs.findLast(
      ({ completedAt, status }) => completedAt !== null && status !== "rolled_back",
    )?.id === runId;
  const readings = stored[runId];
  const limits = splitLimitChanges(stored, runId) ?? runLimitChanges(readings);
  // Even with tokens hidden, a token reading alone can enable the live plan grid.
  const tokens =
    SHOW_TOKENS || (newest && limits.length === 0) ? runTokens(thread.projection, runId) : null;
  if (
    !tokens &&
    (newest
      ? !limits.length
      : !limits.some(({ change }) => change !== null && change >= NOTABLE_CHANGE))
  ) {
    return null;
  }

  const data = { threadRef, run, tokens, limits, shared: readings?.shared === true };
  return newest ? <LiveRunUsage {...data} /> : <HistoricalRunUsage {...data} />;
}

type RunUsageData = {
  threadRef: ScopedThreadRef;
  run: NonNullable<ReturnType<typeof useQuietThreadProjection>>["projection"]["runs"][number];
  tokens: ReturnType<typeof runTokens>;
  limits: ReturnType<typeof runLimitChanges>;
  shared: boolean;
};

function HistoricalRunUsage(data: RunUsageData) {
  const provider = useAtomValue(
    serverEnvironment.providersValueAtom(data.threadRef.environmentId),
    useShallow((providers: ReadonlyArray<ServerProvider> | null | undefined) => {
      const entry = providers?.find((item) => item.instanceId === data.run.providerInstanceId);
      if (!entry) return undefined;
      const { driver, displayName, models } = entry;
      return { driver, displayName, models };
    }),
  );
  return <RunUsageDetails {...data} provider={provider} />;
}

function LiveRunUsage(data: RunUsageData) {
  const { threadRef, run } = data;
  const threadShell = useQuietThreadShell(threadRef);
  const queuedSelection = useComposerDraftStore((store) => {
    const draft = store.getComposerDraft(threadRef);
    return draft?.modelSelectionExplicit && draft.activeProvider
      ? draft.modelSelectionByProvider[draft.activeProvider]
      : undefined;
  });
  const providers = useAtomValue(serverEnvironment.providersValueAtom(threadRef.environmentId));
  const providerInstances = useEnvironmentSettings(
    threadRef.environmentId,
    (settings) => settings.providerInstances,
  );
  const defaultTarget = useDefaultTarget(threadRef.environmentId, providers);
  const knownResets = useKnownResets(threadRef.environmentId);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const provider = providers?.find(({ instanceId }) => instanceId === run.providerInstanceId);
  const driver = provider?.driver ?? run.providerInstanceId;
  const selectedInstanceId =
    queuedSelection?.instanceId ?? threadShell?.modelSelection.instanceId ?? run.providerInstanceId;
  const selectedModel =
    queuedSelection?.model ?? threadShell?.modelSelection.model ?? run.modelSelection.model;
  const selectedProvider = providers?.find(({ instanceId }) => instanceId === selectedInstanceId);
  const selectedDriver = selectedProvider?.driver ?? driver;
  const rows = liveProviderRows(
    providers ?? [],
    {
      driver: selectedDriver,
      name: selectedProvider?.displayName ?? selectedDriver,
      instanceId: selectedInstanceId,
      model: selectedModel,
    },
    now,
  ).map((row) => ({
    ...row,
    ...acpRegistryBranding(row.instanceId, providers, providerInstances),
    isDefault: isDefaultRow(row, defaultTarget),
  }));
  return (
    <RunUsageDetails
      {...data}
      provider={provider}
      live={{
        rows,
        now,
        resets: usableResets(knownResets, now),
        selectedDriver,
        selection: queuedSelection ?? threadShell?.modelSelection ?? run.modelSelection,
        selectedProvider,
      }}
    />
  );
}

function RunUsageDetails({
  threadRef,
  run,
  tokens,
  limits,
  shared,
  provider,
  live,
}: RunUsageData & {
  provider: Pick<ServerProvider, "driver" | "displayName" | "models"> | undefined;
  live?: {
    rows: ReadonlyArray<
      ProviderRow & Pick<RunUsageGridRow, "acpRegistryAgentId" | "acpRegistryIconUrl" | "isDefault">
    >;
    now: number;
    resets: ReadonlyArray<KnownResets>;
    selectedDriver: string;
    selection: RunUsageData["run"]["modelSelection"];
    selectedProvider: ServerProvider | undefined;
  };
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const text = usePlanText(live?.now ?? 0);
  const driver = provider?.driver ?? run.providerInstanceId;
  const ownProvider = live ? live.selectedProvider : provider;
  const ownEffort = getModelEffortLabel(
    live?.selection ?? run.modelSelection,
    ownProvider?.models,
    ownProvider?.driver,
  );
  const rows: ReadonlyArray<ProviderRow> = live?.rows ?? [
    { driver, name: provider?.displayName ?? driver, own: true },
  ];
  const short = (value: number) => formatContextWindowTokens(value, locale);
  const atLeast = tokens?.partial ? "≥" : "";
  const changes = limits.map((limit) => ({
    kind: limitKind(limit),
    pool: driver === "antigravity" ? antigravityPool(limit.id) : undefined,
    notable: limit.change !== null && limit.change >= NOTABLE_CHANGE,
    change:
      limit.change === null
        ? null
        : formatRunChange(
            {
              change: limit.change,
              used: limit.used,
              shared,
              ...(limit.group === undefined ? {} : { group: limit.group }),
            },
            locale,
          ),
  }));

  const runPool =
    antigravityModelPool(run.modelSelection.model) ??
    changes.find((change) => change.pool !== undefined)?.pool ??
    rows.find((row) => row.instanceId === run.providerInstanceId)?.pool;
  const gridRows = rows.map((row) => {
    const isRunProvider =
      row.driver === driver &&
      (row.pool === undefined ||
        (row.instanceId === run.providerInstanceId && row.pool === runPool));
    const cell = (kind: "session" | "weekly") => {
      const used = isRunProvider
        ? changes.find(
            (entry) => entry.kind === kind && (row.pool === undefined || entry.pool === row.pool),
          )
        : undefined;
      return text.cell(row, kind, used?.notable ? used.change : null);
    };
    return {
      ...row,
      effort: row.own ? ownEffort : null,
      session: cell("session"),
      weekly: cell("weekly"),
      tokens:
        SHOW_TOKENS && isRunProvider && tokens
          ? { input: atLeast + short(tokens.input), output: atLeast + short(tokens.output) }
          : undefined,
      resets: live && text.resetFigure(live.resets, row.driver),
    };
  });

  // An older response that used little of the plan has nothing to show.
  if (!gridRows.some(({ session, weekly, tokens }) => session || weekly || tokens)) return null;

  return (
    <UsageRows
      threadId={live ? threadRef.threadId : null}
      environmentId={threadRef.environmentId}
      rows={gridRows}
      ownLabel={
        live && live.selectedDriver !== driver
          ? gt`Selected for next message`
          : gt`Used for this response`
      }
    />
  );
}
