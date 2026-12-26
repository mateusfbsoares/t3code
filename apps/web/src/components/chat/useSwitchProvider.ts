import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isReasoningSelect } from "@t3tools/client-runtime/model-traits";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES, type ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  createModelSelection,
  getProviderOptionCurrentLabel,
  getProviderOptionDescriptors,
  normalizeSelectionOptions,
} from "@t3tools/shared/model";
import { part, plural, useGT } from "gt-react";

import {
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
  DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { readEnvironmentSettings } from "../../hooks/useSettings";
import { resolveAppModelSelectionForInstance } from "../../modelSelection";
import { getProviderModelCapabilities } from "../../providerModels";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { readVisibleThreadShells } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { readProviderLocks } from "./providerLocks";
import { antigravityModelPool, type AntigravityPool } from "./runUsage.logic";
import { activeThreads, sameSelection, switchTarget } from "./switchProvider.logic";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const UNDO_MS = 10_000;

/** Preferred model slug when switching to a provider via the usage rows, if available. */
const PREFERRED_MODEL_BY_DRIVER: Readonly<Record<string, string>> = {
  antigravity: "gemini-4-neon",
  claudeAgent: "claude-sonnet-5-6",
  codex: "gpt-6.2-sol",
};

/** Preferred model slug for each Antigravity quota pool. */
const PREFERRED_MODEL_BY_ANTIGRAVITY_POOL: Readonly<Record<AntigravityPool, string>> = {
  gemini: "gemini-4-neon",
  "3p": "claude-opus-5-5",
};

const readProviders = (environmentId: EnvironmentId) =>
  appAtomRegistry.get(serverEnvironment.providersValueAtom(environmentId)) ?? NO_PROVIDERS;

/** Sets the model's reasoning/thinking option to Medium when the model offers one. */
function withMediumReasoning(
  target: ServerProvider,
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  const caps = getProviderModelCapabilities(target.models, model, target.driver);
  const reasoning = getProviderOptionDescriptors({ caps, selections: options }).find(
    (entry) => entry.type === "select" && isReasoningSelect(entry),
  );
  if (!reasoning) return options;
  const medium = reasoning.options.find(
    (choice) => choice.id.toLowerCase() === "medium" || choice.label.toLowerCase() === "medium",
  );
  if (!medium) return options;
  const others = (options ?? []).filter((entry) => entry.id !== reasoning.id);
  return [...others, { id: reasoning.id, value: medium.id }];
}

/** The preferred model for the provider (or Antigravity pool), else last used or default, with Medium reasoning. */
function modelFor(
  environmentId: EnvironmentId,
  providers: ReadonlyArray<ServerProvider>,
  target: ServerProvider,
  pool?: AntigravityPool,
): ModelSelection | null {
  const { stickyModelSelectionByProvider, stickyOptionsByModelByProvider } =
    useComposerDraftStore.getState();
  const preferred =
    target.driver === "antigravity" && pool !== undefined
      ? PREFERRED_MODEL_BY_ANTIGRAVITY_POOL[pool]
      : PREFERRED_MODEL_BY_DRIVER[target.driver];
  const preferredAvailable =
    preferred !== undefined && target.models.some((candidate) => candidate.slug === preferred);
  const last = stickyModelSelectionByProvider[target.instanceId];
  const poolFallback =
    target.driver === "antigravity" && pool !== undefined
      ? last?.model && antigravityModelPool(last.model) === pool
        ? last.model
        : target.models.find((candidate) => antigravityModelPool(candidate.slug) === pool)?.slug
      : undefined;
  const model = resolveAppModelSelectionForInstance(
    target.instanceId,
    readEnvironmentSettings(environmentId),
    providers,
    preferredAvailable ? preferred : (poolFallback ?? last?.model),
  );
  if (!model) return null;
  const baseOptions =
    stickyOptionsByModelByProvider[target.instanceId]?.[model] ??
    (last?.model === model ? last.options : undefined);
  const options = withMediumReasoning(target, model, baseOptions);
  return normalizeSelectionOptions(
    createModelSelection(target.instanceId, model, options),
    target.driver,
    target.models.find((candidate) => candidate.slug === model)?.capabilities,
  );
}

type ModelFields = Pick<
  ComposerThreadDraftState,
  "modelSelectionByProvider" | "activeProvider" | "modelSelectionExplicit"
>;

/** Puts back each composer's earlier pick, except where the user has picked again since. */
function restorePicks(
  changed: ReadonlyMap<
    string,
    { readonly before: ModelFields | undefined; readonly after: ModelFields | undefined }
  >,
): void {
  useComposerDraftStore.setState((state) => {
    const draftsByThreadKey = { ...state.draftsByThreadKey };
    for (const [key, { before, after }] of changed) {
      const draft = draftsByThreadKey[key];
      if (!draft || draft.modelSelectionByProvider !== after?.modelSelectionByProvider) continue;
      const { modelSelectionExplicit: _explicit, ...rest } = draft;
      draftsByThreadKey[key] = {
        ...rest,
        modelSelectionByProvider: before?.modelSelectionByProvider ?? {},
        activeProvider: before?.activeProvider ?? null,
        ...(before?.modelSelectionExplicit ? { modelSelectionExplicit: true } : {}),
      };
    }
    return { draftsByThreadKey };
  });
}

/**
 * Selects a provider and its model in the composer of every unlocked active thread and new chat.
 * Like a pick in the model picker, it applies from each thread's next message, so running work is
 * not interrupted.
 */
export function useSwitchProvider(
  openThreadId: ThreadId | null,
  fallbackEnvironmentId?: EnvironmentId | null,
) {
  const gt = useGT();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const updateServerSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "server settings update",
    reportFailure: false,
  });
  return (
    driver: ProviderDriverKind,
    target?: { readonly pool?: AntigravityPool | undefined; readonly instanceId?: string | undefined },
  ) => {
    const targetPool = target?.pool;
    const targetInstanceId = target?.instanceId;
    const store = useComposerDraftStore.getState();
    const sticky = {
      stickyActiveProvider: store.stickyActiveProvider,
      stickyModelSelectionByProvider: store.stickyModelSelectionByProvider,
    };
    const locks = readProviderLocks();
    const changed = new Map<
      string,
      { before: ModelFields | undefined; after: ModelFields | undefined }
    >();
    let switched = 0;
    let locked = 0;
    let unavailable = 0;

    const apply = (
      target: ComposerThreadTarget,
      environmentId: EnvironmentId,
      own: ModelSelection | null,
    ): "none" | "switched" | "unavailable" => {
      const key = typeof target === "string" ? target : scopedThreadKey(target);
      const before = useComposerDraftStore.getState().draftsByThreadKey[key];
      // A started thread shows its own model unless the user picked another.
      const applies = own === null || before?.modelSelectionExplicit === true;
      const picked =
        applies && before?.activeProvider
          ? (before.modelSelectionByProvider[before.activeProvider] ?? null)
          : null;
      const providers = readProviders(environmentId);
      const shown = picked ?? own;
      const current = providers.find((entry) => entry.instanceId === shown?.instanceId);
      // A thread already on the same provider account keeps it and only takes the model.
      const provider =
        current?.driver === driver &&
        current.enabled &&
        (targetInstanceId === undefined || current.instanceId === targetInstanceId)
          ? current
          : switchTarget(providers, driver, targetInstanceId);
      const selection = provider ? modelFor(environmentId, providers, provider, targetPool) : null;
      if (!selection) return "unavailable";
      if (shown && sameSelection(shown, selection)) return "none";
      store.setModelSelection(target, selection, { explicit: true, replaceOptions: true });
      changed.set(key, { before, after: useComposerDraftStore.getState().draftsByThreadKey[key] });
      return "switched";
    };

    const threads = readVisibleThreadShells();
    const now = new Date().toISOString();
    for (const thread of activeThreads(threads, openThreadId, now)) {
      if (locks[thread.id] !== undefined) {
        if (locks[thread.id] !== driver) locked += 1;
        continue;
      }
      const result = apply(
        scopeThreadRef(thread.environmentId, thread.id),
        thread.environmentId,
        thread.modelSelection,
      );
      if (result === "switched") switched += 1;
      if (result === "unavailable") unavailable += 1;
    }
    const sent = new Set(threads.map(({ id }) => id));
    for (const [key, draft] of Object.entries(store.draftThreadsByThreadKey)) {
      if (draft.promotedTo || sent.has(draft.threadId)) continue;
      if (locks[draft.threadId] !== undefined) {
        if (draft.threadId === openThreadId && locks[draft.threadId] !== driver) locked += 1;
        continue;
      }
      const result = apply(DraftId.make(key), draft.environmentId, null);
      // Other unsent chats are out of sight, so only the open one counts.
      if (result === "switched" && draft.threadId === openThreadId) switched += 1;
    }
    // Update the default model (at Medium reasoning) on every connected environment, plus sticky fallback.
    const openEnvironmentId =
      (openThreadId === null
        ? undefined
        : (threads.find(({ id }) => id === openThreadId)?.environmentId ??
          Object.values(store.draftThreadsByThreadKey).find(
            ({ threadId }) => threadId === openThreadId,
          )?.environmentId)) ??
      fallbackEnvironmentId ??
      undefined;
    const targetEnvironments = new Set<EnvironmentId>(connectedEnvironmentIds);
    if (openEnvironmentId !== undefined) targetEnvironments.add(openEnvironmentId);
    const previousDefaults = new Map<EnvironmentId, ModelSelection | null>();
    let targetModelName: string | null = null;
    let targetProviderName: string | null = null;
    for (const envId of targetEnvironments) {
      const providers = readProviders(envId);
      const provider = switchTarget(providers, driver, targetInstanceId);
      const defaultSelection = provider
        ? modelFor(envId, providers, provider, targetPool)
        : null;
      if (provider && (envId === openEnvironmentId || targetProviderName === null)) {
        targetProviderName = provider.displayName ?? null;
      }
      if (
        provider &&
        defaultSelection &&
        (envId === openEnvironmentId || targetModelName === null)
      ) {
        const modelLabel =
          provider.models.find((candidate) => candidate.slug === defaultSelection.model)?.name ??
          defaultSelection.model;
        const caps = getProviderModelCapabilities(
          provider.models,
          defaultSelection.model,
          provider.driver,
        );
        const reasoning = getProviderOptionDescriptors({
          caps,
          selections: defaultSelection.options,
        }).find((entry) => entry.type === "select" && isReasoningSelect(entry));
        const level = getProviderOptionCurrentLabel(reasoning);
        targetModelName = level ? `${modelLabel} (${level})` : modelLabel;
      }
      if (envId === openEnvironmentId) {
        store.setStickyModelSelection(defaultSelection);
      }
      if (defaultSelection === null) continue;
      const currentDefault =
        appAtomRegistry.get(serverEnvironment.settingsValueAtom(envId))?.defaultModelSelection ??
        null;
      if (
        currentDefault?.instanceId !== defaultSelection.instanceId ||
        currentDefault?.model !== defaultSelection.model ||
        JSON.stringify(currentDefault?.options ?? null) !==
          JSON.stringify(defaultSelection.options ?? null)
      ) {
        previousDefaults.set(envId, currentDefault);
        void updateServerSettings({
          environmentId: envId,
          input: { patch: { defaultModelSelection: defaultSelection } },
        });
      }
    }
    const defaultChanged = previousDefaults.size > 0;

    const providerName = targetProviderName ?? PROVIDER_DISPLAY_NAMES[driver] ?? driver;
    const name = targetModelName ?? providerName;
    const notes = [
      ...(locked > 0
        ? [
            gt`${plural(
              { count: locked },
              {
                one: part`${{ count: locked }} locked thread kept its provider.`,
                other: part`${{ count: locked }} locked threads kept their provider.`,
              },
            )}`,
          ]
        : []),
      ...(unavailable > 0
        ? [
            gt`${plural(
              { count: unavailable },
              {
                one: part`${{ count: unavailable }} thread is on a machine without ${{ name: providerName }}.`,
                other: part`${{ count: unavailable }} threads are on machines without ${{ name: providerName }}.`,
              },
            )}`,
          ]
        : []),
    ];
    const canUndo = changed.size > 0 || defaultChanged;
    // The optional header patch picks this up; the regular toast is the fallback.
    const noticeData = { hideCopyButton: true, placement: "chat-header" as const };
    const toastId = toastManager.add(
      stackedThreadToast({
        type: "success",
        title:
          switched === 0
            ? defaultChanged
              ? gt`Default model set to ${{ name }}`
              : gt`No thread to switch to ${{ name }}`
            : gt`${plural(
                { count: switched },
                {
                  one: part`${{ count: switched }} thread switched to ${{ name }}`,
                  other: part`${{ count: switched }} threads switched to ${{ name }}`,
                },
              )}`,
        description: [
          ...(switched > 0 ? [gt`It applies from each thread's next message.`] : []),
          ...(defaultChanged && switched > 0 ? [gt`Default model updated.`] : []),
          ...notes,
        ].join(" "),
        timeout: UNDO_MS,
        ...(canUndo
          ? {
              actionProps: {
                children: gt`Undo`,
                onClick: () => {
                  toastManager.close(toastId);
                  restorePicks(changed);
                  useComposerDraftStore.setState(sticky);
                  for (const [envId, previousDefault] of previousDefaults) {
                    void updateServerSettings({
                      environmentId: envId,
                      input: { patch: { defaultModelSelection: previousDefault } },
                    });
                  }
                },
              },
            }
          : {}),
        data: noticeData,
      }),
    );
  };
}
