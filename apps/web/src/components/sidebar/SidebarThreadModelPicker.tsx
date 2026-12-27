import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  createModelSelection,
  normalizeModelSlug,
  normalizeSelectionOptions,
} from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { LockIcon, LockOpenIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import {
  isSameModel,
  useComposerDraftModelState,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import {
  type AppModelOption,
  getAppModelOptionsForInstance,
  resolveAppModelSelectionForInstance,
} from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import type { SidebarThreadSummary } from "../../types";
import { ComposerEffortColumn } from "../chat/ComposerModelEffort";
import { resolveComposerTraitsInput } from "../chat/composerProviderState";
import { setProviderLock, useProviderLock } from "../chat/providerLocks";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { useApplyThreadModelPick } from "../chat/useApplyThreadModelPick";
import { rememberedModelOptions } from "../chat/useComposerSelection";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { SidebarProviderEntry, SidebarThreadModelDisplay } from "./SidebarThreadRow";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

type SidebarModelThread = Pick<
  SidebarThreadSummary,
  "id" | "environmentId" | "projectId" | "worktreePath" | "modelSelection" | "runtime"
>;

function SidebarThreadLockButton({
  threadId,
  selectedDriver,
  disabled,
}: {
  readonly threadId: SidebarThreadSummary["id"];
  readonly selectedDriver: ProviderDriverKind | null;
  readonly disabled?: boolean | undefined;
}) {
  const gt = useGT();
  const locked = useProviderLock(threadId);
  const driver = locked ?? selectedDriver;
  if (driver === null) return null;
  const name = PROVIDER_DISPLAY_NAMES[driver] ?? driver;
  const label =
    locked === null ? gt`Lock this thread to ${{ name }}` : gt`Locked to ${{ name }}. Unlock`;
  const Icon = locked === null ? LockOpenIcon : LockIcon;

  if (disabled) {
    return (
      <span
        data-provider-lock=""
        data-locked={locked !== null ? "true" : "false"}
        className={cn(
          "inline-flex size-4 shrink-0 items-center justify-center",
          locked === null ? "opacity-45" : "text-foreground",
        )}
      >
        <Icon aria-hidden className="size-2.5" />
      </span>
    );
  }

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          data-provider-lock=""
          data-locked={locked !== null ? "true" : "false"}
          aria-label={label}
          aria-pressed={locked !== null}
          onClick={(event) => {
            event.stopPropagation();
            setProviderLock(threadId, locked === null ? driver : null);
          }}
          className={cn(
            "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm outline-hidden ring-ring transition-colors hover:bg-foreground/[0.08] focus-visible:ring-2",
            locked === null
              ? "text-secondary-label/60 opacity-60 hover:text-foreground hover:opacity-100"
              : "text-foreground",
          )}
        />
      }
      label={label}
    >
      <Icon aria-hidden className="size-2.5" />
    </SharedTooltipTrigger>
  );
}

/** Mounted only while a sidebar thread's model picker is open, keeping closed rows lightweight. */
function SidebarThreadModelPickerPopup({
  thread,
  trigger,
  onClose,
}: {
  readonly thread: SidebarModelThread;
  readonly trigger: ReactElement;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const providerStatuses =
    useAtomValue(serverEnvironment.providersValueAtom(thread.environmentId)) ?? NO_PROVIDERS;
  const settings = useEnvironmentSettings(thread.environmentId);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const draftModelState = useComposerDraftModelState(threadRef);
  const providerLock = useProviderLock(thread.id);
  const applyThreadModelPick = useApplyThreadModelPick();

  const providerInstanceEntries = providerInstanceEntriesFor(
    providerStatuses,
    settings,
    thread.projectId,
  );
  const queuedSelection =
    draftModelState.modelSelectionExplicit && draftModelState.activeProvider !== null
      ? (draftModelState.modelSelectionByProvider[draftModelState.activeProvider] ?? null)
      : null;
  const activeInstanceId =
    queuedSelection?.instanceId ??
    thread.runtime?.providerInstanceId ??
    thread.modelSelection.instanceId;
  const activeModel = queuedSelection?.model ?? thread.modelSelection.model;
  const activeOptions = queuedSelection?.options ?? thread.modelSelection.options;
  const activeEntry =
    providerInstanceEntries.find((entry) => entry.instanceId === activeInstanceId) ?? null;
  const selectedProvider = activeEntry?.driverKind ?? providerInstanceEntries[0]?.driverKind ?? null;
  const selectedProviderModels = activeEntry?.models ?? [];

  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
  for (const entry of providerInstanceEntries) {
    modelOptionsByInstance.set(
      entry.instanceId,
      getAppModelOptionsForInstance(
        settings,
        entry,
        entry.instanceId === activeInstanceId ? activeModel : null,
        { keepHiddenSelection: true },
      ),
    );
  }
  const currentOptions = modelOptionsByInstance.get(activeInstanceId) ?? [];
  const modelForPicker = currentOptions.some((option) => option.slug === activeModel)
    ? activeModel
    : selectedProvider
      ? (normalizeModelSlug(activeModel, selectedProvider) ?? activeModel)
      : activeModel;

  const traitsInput = selectedProvider
    ? resolveComposerTraitsInput({
        provider: selectedProvider,
        instanceId: activeInstanceId,
        threadRef,
        onDraftModelOptionsChange: () => {
          void applyThreadModelPick(threadRef);
        },
        model: modelForPicker,
        models: selectedProviderModels,
        modelOptions: activeOptions,
        reportedModelSelection: thread.modelSelection,
        promptUltrathink: "none",
        onPromptEdit: () => {},
      })
    : null;

  const handleInstanceModelChange = (instanceId: ProviderInstanceId, model: string) => {
    const entry = providerStatuses.find((snapshot) => snapshot.instanceId === instanceId);
    if (providerLock !== null && entry && entry.driver !== providerLock) {
      return;
    }
    const resolvedModel = resolveAppModelSelectionForInstance(
      instanceId,
      settings,
      providerStatuses,
      model,
      {
        preserveUnavailableSelection: true,
        preserveHiddenSelection:
          thread.modelSelection.instanceId === instanceId && thread.modelSelection.model === model,
      },
    );
    if (!resolvedModel) return;
    if (instanceId === activeInstanceId && resolvedModel === activeModel) {
      void applyThreadModelPick(threadRef);
      return;
    }
    const rememberedOptions = rememberedModelOptions(instanceId, resolvedModel);
    const pickOptions =
      rememberedOptions !== undefined && rememberedOptions.length > 0
        ? rememberedOptions
        : thread.modelSelection.instanceId === instanceId &&
            entry !== undefined &&
            isSameModel(
              { providers: providerStatuses, selectedProvider: entry.driver, settings },
              thread.modelSelection,
              { instanceId, model: resolvedModel },
            )
          ? thread.modelSelection.options
          : undefined;
    const nextModelSelection = normalizeSelectionOptions(
      createModelSelection(instanceId, resolvedModel, pickOptions),
      entry?.driver,
      entry?.models.find((candidate) => candidate.slug === resolvedModel)?.capabilities,
    );
    const store = useComposerDraftStore.getState();
    store.setModelSelection(threadRef, nextModelSelection, {
      explicit: true,
      replaceOptions: true,
    });
    store.setStickyModelSelection(nextModelSelection);
    void applyThreadModelPick(threadRef);
  };

  return (
    <ProviderModelPicker
      environmentId={thread.environmentId}
      workspaceCwd={thread.worktreePath}
      activeInstanceId={activeInstanceId}
      model={modelForPicker}
      lockedProvider={providerLock}
      instanceEntries={providerInstanceEntries}
      keybindings={keybindings}
      modelOptionsByInstance={modelOptionsByInstance}
      triggerAriaLabel={gt`Choose model`}
      open
      popupSide="right"
      popupAlign="start"
      customTrigger={trigger}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onInstanceModelChange={handleInstanceModelChange}
      effortColumn={<ComposerEffortColumn traits={traitsInput} />}
    />
  );
}

/**
 * Renders the provider lock toggle and clickable model trigger for a sidebar thread row or
 * tab hover preview, opening the full composer model + effort picker without opening the thread.
 */
export function SidebarThreadModelControls({
  thread,
  resolvedModel,
  providerEntryByInstanceId,
  children,
  testId,
  className,
  disabled,
  onOpenChange,
}: {
  readonly thread: SidebarModelThread;
  readonly resolvedModel: SidebarThreadModelDisplay;
  readonly providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
  readonly children: ReactNode;
  readonly testId: string;
  readonly className?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const [pickerOpen, setPickerOpen] = useState(false);
  const effectiveInstanceId = resolvedModel.nextInstanceId ?? resolvedModel.displayInstanceId;
  const selectedDriver = providerEntryByInstanceId.get(effectiveInstanceId)?.driverKind ?? null;
  const triggerAriaLabel = resolvedModel.label
    ? gt`Change model (${{ model: resolvedModel.label }})`
    : gt`Change model`;
  const triggerClassName = cn(
    "inline-flex h-4 min-w-0 max-w-full shrink items-center gap-1 rounded-sm px-0.5 text-left outline-hidden ring-ring transition-colors focus-visible:ring-2",
    !disabled && "cursor-pointer hover:bg-foreground/[0.08] hover:text-foreground",
    pickerOpen && "bg-foreground/[0.08] text-foreground",
  );
  const closePicker = () => {
    setPickerOpen(false);
    onOpenChange?.(false);
  };

  return (
    <span
      className={cn(
        "pointer-events-auto inline-flex min-w-0 max-w-full shrink items-center gap-0.5",
        className,
      )}
      // Stop both direct clicks/keys and portaled popup events from activating the parent row.
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <SidebarThreadLockButton
        threadId={thread.id}
        selectedDriver={selectedDriver}
        disabled={disabled}
      />
      {disabled ? (
        <span data-testid={testId} className={triggerClassName}>
          {children}
        </span>
      ) : pickerOpen ? (
        <SidebarThreadModelPickerPopup
          thread={thread}
          onClose={closePicker}
          trigger={
            <button
              type="button"
              data-testid={testId}
              aria-label={triggerAriaLabel}
              className={triggerClassName}
            >
              {children}
            </button>
          }
        />
      ) : (
        <button
          type="button"
          data-testid={testId}
          aria-label={triggerAriaLabel}
          aria-haspopup="dialog"
          aria-expanded={false}
          onClick={() => {
            setPickerOpen(true);
            onOpenChange?.(true);
          }}
          className={triggerClassName}
        >
          {children}
        </button>
      )}
    </span>
  );
}
