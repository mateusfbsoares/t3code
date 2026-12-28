import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import { createModelCapabilities } from "@t3tools/shared/model";
import * as Atom from "effect/reactivity/Atom";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { useComposerDraftStore } from "../../composerDraftStore";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { serverEnvironment } from "../../state/server";
import { makeThreadFixture } from "../../test-fixtures";
import { readProviderLocks, setProviderLock } from "../chat/providerLocks";
import { SidebarThreadModelControls } from "./SidebarThreadModelPicker";
import { type SidebarProviderEntry, useSidebarThreadModel } from "./SidebarThreadRow";
import { SidebarThreadTabs } from "./SidebarThreadTabs";

const environmentId = EnvironmentId.make("local");
const projectId = ProjectId.make("web");
const codexInstanceId = ProviderInstanceId.make("codex");
const claudeInstanceId = ProviderInstanceId.make("claudeAgent");

const effortCaps = createModelCapabilities({
  optionDescriptors: [
    {
      id: "reasoning_effort",
      label: "Effort",
      type: "select",
      role: "reasoning",
      currentValue: "medium",
      options: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
      ],
    },
  ],
});

const codexModels: ReadonlyArray<ServerProviderModel> = [
  { slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: effortCaps },
  { slug: "gpt-5.4-mini", name: "GPT-5.4 Mini", isCustom: false, capabilities: effortCaps },
];

const claudeModels: ReadonlyArray<ServerProviderModel> = [
  { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", isCustom: false, capabilities: effortCaps },
];

const providers: ReadonlyArray<ServerProvider> = [
  {
    instanceId: codexInstanceId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: codexModels,
    slashCommands: [],
    skills: [],
  },
  {
    instanceId: claudeInstanceId,
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: claudeModels,
    slashCommands: [],
    skills: [],
  },
];

const providerEntries = new Map<string, SidebarProviderEntry>([
  [
    codexInstanceId,
    {
      instanceId: codexInstanceId,
      driverKind: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      enabled: true,
      models: codexModels,
    },
  ],
  [
    claudeInstanceId,
    {
      instanceId: claudeInstanceId,
      driverKind: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude",
      enabled: true,
      models: claudeModels,
    },
  ],
]);

const initialDraftState = useComposerDraftStore.getState();

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.removeItem("t3code:provider-locks:v1");
  useComposerDraftStore.setState(initialDraftState, true);
});

function RowHarness({
  thread,
  onOpenRow,
}: {
  thread: ReturnType<typeof makeThreadFixture>;
  onOpenRow: () => void;
}) {
  const resolvedModel = useSidebarThreadModel(thread, providerEntries);
  return (
    <div role="button" aria-label="Thread row" tabIndex={0} onClick={onOpenRow} className="p-4">
      <SidebarThreadModelControls
        thread={thread}
        resolvedModel={resolvedModel}
        providerEntryByInstanceId={providerEntries}
        testId="sidebar-thread-model"
      >
        <span>{resolvedModel.label}</span>
      </SidebarThreadModelControls>
    </div>
  );
}

it("opens the model picker on left-click, supports Ctrl+Shift+H/J/K/L + Enter, and never opens the thread", async () => {
  vi.spyOn(serverEnvironment, "providersValueAtom").mockReturnValue(Atom.make(providers));
  const thread = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("sidebar-pick-thread"),
    title: "Sidebar pick thread",
    modelSelection: { instanceId: codexInstanceId, model: "gpt-5.4" },
  });
  const onOpenRow = vi.fn();

  await using screen = await render(<RowHarness thread={thread} onOpenRow={onOpenRow} />);

  await screen.getByTestId("sidebar-thread-model").click();
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toBeVisible();
  expect(isModelPickerOpen()).toBe(true);
  expect(onOpenRow).not.toHaveBeenCalled();

  // Navigate to GPT-5.4 Mini with Ctrl+Shift+J, pick it with Enter, move to High effort and close with Enter.
  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}{Enter}");
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{Control>}{Shift>}H{/Shift}{/Control}");
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{Control>}{Shift>}L{/Shift}{/Control}");
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}{Enter}");

  await expect.element(search).not.toBeInTheDocument();
  expect(isModelPickerOpen()).toBe(false);
  expect(onOpenRow).not.toHaveBeenCalled();
  await expect.element(screen.getByTestId("sidebar-thread-model")).toHaveTextContent("5.4 Mini High");

  const draft = useComposerDraftStore
    .getState()
    .getComposerDraft(scopeThreadRef(environmentId, thread.id));
  expect(draft?.modelSelectionByProvider[codexInstanceId]?.model).toBe("gpt-5.4-mini");
  expect(draft?.modelSelectionByProvider[codexInstanceId]?.options).toEqual([
    { id: "reasoning_effort", value: "high" },
  ]);
});

it("toggles the provider lock button beside the model without opening the thread", async () => {
  const threadId = ThreadId.make("sidebar-lock-thread");
  const thread = makeThreadFixture({
    environmentId,
    projectId,
    id: threadId,
    title: "Sidebar lock thread",
    modelSelection: { instanceId: codexInstanceId, model: "gpt-5.4" },
  });
  const onOpenRow = vi.fn();

  await using screen = await render(<RowHarness thread={thread} onOpenRow={onOpenRow} />);

  const lockButton = screen.getByRole("button", { name: "Lock this thread to Codex" });
  await expect.element(lockButton).toHaveAttribute("data-locked", "false");

  await lockButton.click();
  expect(onOpenRow).not.toHaveBeenCalled();
  expect(readProviderLocks()[threadId]).toBe("codex");

  const unlockButton = screen.getByRole("button", { name: "Locked to Codex. Unlock" });
  await expect.element(unlockButton).toHaveAttribute("data-locked", "true");

  await unlockButton.click();
  expect(onOpenRow).not.toHaveBeenCalled();
  expect(readProviderLocks()[threadId]).toBeUndefined();
});

it("keeps tab hover previews open while using the lock button and model picker across tabs", async () => {
  vi.spyOn(serverEnvironment, "providersValueAtom").mockReturnValue(Atom.make(providers));
  const workingThread = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("tab-preview-working"),
    title: "Working tab thread",
    modelSelection: { instanceId: codexInstanceId, model: "gpt-5.4" },
  });
  const settledThread = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("tab-preview-settled"),
    title: "Settled tab thread",
    settledOverride: "settled",
    settledAt: "2026-01-01T00:00:00.000Z",
    modelSelection: { instanceId: codexInstanceId, model: "gpt-5.4" },
  });
  const onOpenThread = vi.fn();

  await using screen = await render(
    <div className="w-80 p-2">
      <SidebarThreadTabs
        tab="inbox"
        tabs={{
          inbox: { count: 0, threads: [] },
          working: { count: 1, threads: [workingThread] },
          snoozed: { count: 0, threads: [] },
          archived: { count: 0, threads: [] },
          settled: { count: 1, threads: [settledThread] },
        }}
        projectNameOf={() => "Web"}
        environmentLabelOf={() => null}
        providerEntriesOf={() => providerEntries}
        onSelect={vi.fn()}
        onOpenThread={onOpenThread}
        onUnarchiveThread={vi.fn()}
      />
    </div>,
  );

  // Hover Settled tab, toggle its lock, and open its model picker without opening the thread.
  await screen.getByRole("tab", { name: "Settled 1" }).hover();
  const preview = page.getByTestId("sidebar-tab-preview");
  await expect.element(preview).toBeVisible();

  await preview.getByRole("button", { name: "Lock this thread to Codex" }).click();
  expect(readProviderLocks()[settledThread.id]).toBe("codex");
  expect(onOpenThread).not.toHaveBeenCalled();
  setProviderLock(settledThread.id, null);

  await preview.getByTestId("sidebar-tab-preview-model").click();
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toBeVisible();
  await expect.element(preview).toBeVisible();

  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}{Enter}");
  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}{Enter}");

  await expect.element(search).not.toBeInTheDocument();
  expect(onOpenThread).not.toHaveBeenCalled();
  await expect
    .element(preview.getByTestId("sidebar-tab-preview-model"))
    .toHaveTextContent("5.4 MiniHigh");
});
