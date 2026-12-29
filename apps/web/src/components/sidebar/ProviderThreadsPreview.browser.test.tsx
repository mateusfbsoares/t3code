import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { createModelCapabilities } from "@t3tools/shared/model";
import * as Atom from "effect/reactivity/Atom";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { serverEnvironment } from "../../state/server";
import { makeThreadFixture } from "../../test-fixtures";
import { RunUsageGrid } from "../chat/RunUsageGrid";
import { NewChatUsage } from "../chat/RunUsageLine";
import { ProviderThreadsPreview, useProviderThreads } from "./ProviderThreadsPreview";
import { clearProviderThreads, publishProviderThreads } from "./providerThreadsStore";
import type { SidebarProviderEntry } from "./SidebarThreadRow";

const environmentId = EnvironmentId.make("local");
const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const models = [
  {
    slug: "gpt-5.4",
    name: "GPT-5.4",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoning_effort",
          label: "Effort",
          type: "select",
          role: "reasoning",
          currentValue: "low",
          options: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
        },
      ],
    }),
  },
];
const provider = {
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-26T12:00:00.000Z",
  models,
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt: new Date().toISOString(),
    windows: [
      { id: "five_hour", kind: "session", label: "5h", usedPercent: 7 },
      { id: "seven_day", kind: "weekly", label: "7d", usedPercent: 16 },
    ],
  },
} as unknown as ServerProvider;
const entries = new Map<string, SidebarProviderEntry>([
  [instanceId, { instanceId, driverKind: driver, displayName: "Codex", enabled: true, models }],
]);
const thread = (id: string, title: string, effort: string) =>
  makeThreadFixture({
    environmentId,
    projectId: ProjectId.make("web"),
    id: ThreadId.make(id),
    title,
    modelSelection: {
      instanceId,
      model: "gpt-5.4",
      options: [{ id: "reasoning_effort", value: effort }],
    },
  });

const published = (onOpenThread: () => void): Parameters<typeof publishProviderThreads>[0] => ({
    groups: {
      working: [thread("w", "Working one", "low")],
      inbox: [thread("a", "Low effort", "low"), thread("b", "High effort", "high")],
      snoozed: [],
      archived: [thread("z", "Old one", "low")],
    },
    entriesByEnvironment: new Map([[environmentId, entries]]),
    timestampFormat: "24-hour",
    actions: {
      projectNameOf: () => "web",
      environmentLabelOf: () => null,
      onOpenThread,
      onUnarchiveThread: vi.fn(),
      onOpenSideChat: vi.fn(),
      onSnoozeThread: vi.fn(),
      onUnsnoozeThread: vi.fn(),
    },
  });

function MenuHarness() {
  const { value, threadsOf } = useProviderThreads();
  return value ? (
    <ProviderThreadsPreview
      name="Codex"
      target={{ driver: "codex" }}
      value={value}
      threadsOf={threadsOf}
      trigger={<button type="button">Codex row</button>}
    />
  ) : null;
}

afterEach(() => {
  vi.restoreAllMocks();
  clearProviderThreads();
});

it("lists a provider's threads on hover, highest reasoning first", async () => {
  vi.spyOn(serverEnvironment, "providersValueAtom").mockReturnValue(Atom.make([provider]));
  const onOpenThread = vi.fn();
  publishProviderThreads(published(onOpenThread));

  await using screen = await render(<MenuHarness />);
  const row = screen.getByRole("button", { name: "Codex row" });
  await row.hover();
  const preview = page.getByTestId("provider-threads-preview");
  await expect.element(preview).toBeVisible();
  const text = preview.element().textContent ?? "";
  expect(text.indexOf("Working one")).toBeLessThan(text.indexOf("High effort"));
  expect(text.indexOf("High effort")).toBeLessThan(text.indexOf("Low effort"));
  expect(text.indexOf("Low effort")).toBeLessThan(text.indexOf("Old one"));
  await preview.getByText("High effort").click();
  expect(onOpenThread).toHaveBeenCalledOnce();
});

it("opens no menu from the chat's usage rows", async () => {
  vi.spyOn(serverEnvironment, "providersValueAtom").mockReturnValue(Atom.make([provider]));
  publishProviderThreads(published(vi.fn()));

  await using screen = await render(
    <NewChatUsage
      threadId={ThreadId.make("new")}
      environmentId={environmentId}
      instanceId={instanceId}
      driver={driver}
      model="gpt-5.4"
      effort="Low"
    />,
  );

  const row = screen.getByRole("button", { name: /Switch every unlocked thread to Codex/ });
  await expect.poll(() => row.element().textContent).toContain("Working threads1Inbox threads2");
  await row.hover();
  await expect.element(page.getByTestId("provider-threads-preview")).not.toBeInTheDocument();
});

it("keeps a row without limits on one line, with its counts", async () => {
  await using screen = await render(
    <RunUsageGrid
      ownLabel="Current"
      rows={[
        {
          driver: "acpRegistry",
          name: "GitHub Copilot",
          own: false,
          threads: { working: 0, inbox: 3 },
        },
      ]}
    />,
  );
  const middle = (text: string) => {
    const box = screen.getByText(text, { exact: true }).element().getBoundingClientRect();
    return box.top + box.height / 2;
  };
  const countMiddle = () => {
    const box = screen.getByText("Inbox threads").element().parentElement!.getBoundingClientRect();
    return box.top + box.height / 2;
  };
  expect(Math.abs(middle("Copilot") - countMiddle())).toBeLessThan(8);
});
