// oxlint-disable t3code/no-mock-soup-in-tests -- Drives the whole sidebar, like Sidebar.browser.test.tsx.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import {
  useProjects,
  useQuietThreadShells,
  useServerConfigEnvironmentIds,
} from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { assignSubgroupIn, toggleSubgroup } from "../lib/threadSubgroups";
import { makeThreadFixture } from "../test-fixtures";
import Sidebar from "./Sidebar";
import { LOCATE_SIDEBAR_THREAD_EVENT } from "./sidebar/locateThread";
import { SidebarProvider } from "./ui/sidebar";

vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

const NOW = Date.parse("2026-01-10T12:00:00.000Z");
const environmentId = EnvironmentId.make("local");
const projectId = ProjectId.make("web");
const running = {
  runtime: {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
};
const thread = (id: string, overrides: Partial<EnvironmentThreadShell> = {}) =>
  makeThreadFixture({ environmentId, projectId, id: ThreadId.make(id), title: id, ...overrides });

const threads = [
  thread("Idle"),
  thread("Pinned running", { pinnedAt: "2026-01-01T00:00:00.000Z", ...running }),
  thread("Running", running),
  thread("Later", {
    snoozedAt: "2026-01-01T00:00:00.000Z",
    snoozedUntil: "2099-01-01T00:00:00.000Z",
  }),
];
const settled = thread("Old", {
  settledOverride: "settled",
  settledAt: "2026-01-01T00:00:00.000Z",
});

function setup() {
  window.localStorage.removeItem("t3code:sidebar:tab");
  vi.mocked(useProjects).mockReturnValue([
    {
      id: projectId,
      environmentId,
      title: "web",
      workspaceRoot: "/projects/web",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      scripts: [],
    },
  ]);
  vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([environmentId]));
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: { environmentId, projectId },
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn().mockResolvedValue(null),
    routeDraftId: null,
    routeThreadRef: null,
  });
}

const ui = (width: number) => (
  <SidebarProvider>
    <div className="flex min-w-0 flex-col bg-sidebar" style={{ width }}>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </div>
  </SidebarProvider>
);

it("shows one section at a time and keeps the counts live", async () => {
  setup();
  vi.mocked(useQuietThreadShells).mockReturnValue([...threads, settled]);
  await using screen = await render(ui(304));
  const shown = () =>
    [...screen.container.querySelectorAll<HTMLElement>("[data-thread-item]")].map((row) =>
      row.dataset.threadItem!.replace("local:", ""),
    );
  const tab = (name: string) => screen.getByRole("tab", { name });

  await expect.element(tab("Inbox 1")).toHaveAttribute("aria-selected", "true");
  await expect.poll(shown).toEqual(["Idle"]);
  await tab("Working 2").click();
  await expect.poll(() => shown().toSorted()).toEqual(["Pinned running", "Running"]);
  await tab("Snoozed 1").click();
  await expect.poll(shown).toEqual(["Later"]);
  await tab("Settled 1").click();
  await expect.poll(shown).toEqual(["Old"]);

  await tab("Working 2").click();
  await expect.element(tab("Working 2")).toHaveClass("text-info-foreground");
  expect(tab("Working 2").element().querySelector("svg")).not.toBeNull();
  expect(tab("Snoozed 1").element().querySelector("svg")).not.toBeNull();
  vi.mocked(useQuietThreadShells).mockReturnValue([threads[0]!, threads[3]!, settled]);
  await screen.rerender(ui(304));
  await expect.element(tab("Working 0")).toBeInTheDocument();
  await expect.element(tab("Working 0")).not.toHaveClass("text-info-foreground");
  expect(tab("Working 0").element().querySelector("svg")).toBeNull();
  await expect.element(screen.getByText("No threads are working")).toBeVisible();
});

it("lists a tab's threads on hover and opens the one clicked", async () => {
  setup();
  vi.mocked(useQuietThreadShells).mockReturnValue([...threads, settled]);
  await using screen = await render(ui(304));
  await screen.getByRole("tab", { name: "Working 2" }).hover();
  const preview = page.getByTestId("sidebar-tab-preview");
  await expect.element(preview.getByText("Pinned running")).toBeVisible();
  await expect.element(preview.getByText("Idle")).not.toBeInTheDocument();
  await preview.getByRole("button", { name: /^Working Running/ }).click();
  await expect.poll(() => screen.router!.state.location.pathname).toBe("/local/Running");
  await expect.element(preview).not.toBeInTheDocument();
  // Looking at a tab does not switch to it.
  await expect
    .element(screen.getByRole("tab", { name: "Inbox 1" }))
    .toHaveAttribute("aria-selected", "true");
});

it("replaces titles with generated titles and descriptions in every tab and hover, with the time in that state", async () => {
  setup();
  vi.setSystemTime(NOW);
  const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
  const lines = (id: string) => ({
    title: `${id} generated title`,
    description: `${id} description ${"that wraps ".repeat(16)}to its end`,
  });
  const realFetch = window.fetch.bind(window);
  const fetchSpy = vi.spyOn(window, "fetch").mockImplementation(async (input, init) =>
    input === "/thread-summaries.json"
      ? Response.json({
          environmentId,
          threads: Object.fromEntries(
            ["Idle", "Running", "Later", "Old"].map((id) => [id, lines(id)]),
          ),
        })
      : realFetch(input, init),
  );
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threads[0]!,
    thread("Running", {
      runtime: { ...running.runtime, activeRunId: RunId.make("run") },
      latestRun: {
        runId: RunId.make("run"),
        status: "running",
        requestedAt: ago(2),
        startedAt: ago(2),
        completedAt: null,
      } as NonNullable<EnvironmentThreadShell["latestRun"]>,
    }),
    { ...threads[3]!, snoozedAt: ago(5), snoozedUntil: ago(-48) },
    { ...settled, settledAt: ago(72) },
  ]);
  await using screen = await render(ui(365));
  const preview = page.getByTestId("sidebar-tab-preview");
  for (const [tab, id, time] of [
    ["Working 1", "Running", /Working for 2h\s0m/],
    ["Snoozed 1", "Later", /Snoozed for 5h, 2d left/],
    ["Settled 1", "Old", /Settled for 3d/],
  ] as const) {
    await screen.getByRole("tab", { name: "Inbox 1" }).click();
    await expect.element(screen.getByText("Idle generated title")).toBeVisible();
    await expect.element(screen.getByText("Idle", { exact: true })).not.toBeInTheDocument();
    await screen.getByRole("tab", { name: tab }).hover();
    await expect.element(preview.getByText(`${id} generated title`)).toBeVisible();
    await expect.element(preview.getByText(id, { exact: true })).not.toBeInTheDocument();
    await expect
      .element(preview.getByText(new RegExp(`^${id} description .* to its end$`)))
      .toBeVisible();
    await expect.poll(() => preview.element().textContent).toMatch(time);
    await screen.getByRole("tab", { name: tab }).click();
    await expect.element(screen.getByText(`${id} generated title`)).toBeVisible();
    const row = screen.getByTestId("sidebar-thread-description");
    await expect
      .element(row.getByText(new RegExp(`^${id} description .* to its end$`)))
      .toBeVisible();
    const surface = row.element().closest("[data-sidebar-row]")!;
    expect(surface.scrollHeight).toBeLessThanOrEqual(surface.clientHeight);
    // Working keeps the whole description; Snoozed and Settled cut it at one line, as Archived does.
    const height = row.element().getBoundingClientRect().height;
    if (id === "Running") expect(height).toBeGreaterThan(40);
    else expect(height).toBeLessThan(20);
  }
  fetchSpy.mockRestore();
  vi.useRealTimers();
});

it("leaves this computer's sleep out of local working time and shows it as idle", async () => {
  setup();
  vi.setSystemTime(NOW);
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(environmentId);
  window.localStorage.setItem(
    "t3-patches:idle-time:v1",
    JSON.stringify({ lastMark: NOW, spans: [[NOW - 90 * 60_000, NOW - 30 * 60_000]] }),
  );
  window.dispatchEvent(new Event("focus"));
  const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
  vi.mocked(useQuietThreadShells).mockReturnValue([
    thread("Running", {
      runtime: { ...running.runtime, activeRunId: RunId.make("run") },
      latestRun: {
        runId: RunId.make("run"),
        status: "running",
        requestedAt: ago(2),
        startedAt: ago(2),
        completedAt: null,
      } as NonNullable<EnvironmentThreadShell["latestRun"]>,
    }),
  ]);
  await using screen = await render(ui(365));
  await screen.getByRole("tab", { name: "Working 1" }).hover();
  await expect
    .poll(() => page.getByTestId("sidebar-tab-preview").element().textContent)
    .toMatch(/Working for 1h 0m, plus 1h 0m idle \(computer asleep or app closed\)/);
  await screen.getByRole("tab", { name: "Working 1" }).click();
  await expect.element(screen.getByText("1h 0m · 1h 0m idle")).toBeVisible();
  vi.mocked(usePrimaryEnvironmentId).mockRestore();
  window.localStorage.removeItem("t3-patches:idle-time:v1");
  window.dispatchEvent(new Event("focus"));
  vi.useRealTimers();
});

it("keeps a readable title in tab previews when the details are long", async () => {
  setup();
  await page.viewport(1753, 957);
  vi.setSystemTime(NOW);
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(environmentId);
  window.localStorage.setItem(
    "t3-patches:idle-time:v1",
    JSON.stringify({ lastMark: NOW, spans: [[NOW - 90 * 60_000, NOW - 30 * 60_000]] }),
  );
  window.dispatchEvent(new Event("focus"));
  const ago = new Date(NOW - 2 * 3_600_000).toISOString();
  vi.mocked(useQuietThreadShells).mockReturnValue([
    thread("T3 Code local patches > Fixing failed alternate-send patch", {
      runtime: { ...running.runtime, activeRunId: RunId.make("run") },
      latestRun: {
        runId: RunId.make("run"),
        status: "running",
        requestedAt: ago,
        startedAt: ago,
        completedAt: null,
      } as NonNullable<EnvironmentThreadShell["latestRun"]>,
    }),
  ]);
  await using screen = await render(ui(304));
  await screen.getByRole("tab", { name: "Working 1" }).hover();
  const title = page.getByTestId("sidebar-tab-preview-title");
  await expect.element(title).toBeVisible();
  await expect.poll(() => title.element().getBoundingClientRect().width).toBeGreaterThan(300);
  vi.mocked(usePrimaryEnvironmentId).mockRestore();
  window.localStorage.removeItem("t3-patches:idle-time:v1");
  window.dispatchEvent(new Event("focus"));
  vi.useRealTimers();
});

it("says when only the inbox is empty", async () => {
  setup();
  vi.mocked(useQuietThreadShells).mockReturnValue([threads[3]!]);
  await using screen = await render(ui(304));
  await expect.element(screen.getByText("Inbox is empty")).toBeVisible();
});

it("shows the model label on thread cards and in tab hover previews", async () => {
  setup();
  vi.mocked(useQuietThreadShells).mockReturnValue([
    thread("Idle", {
      modelSelection: {
        instanceId: ProviderInstanceId.make("claude"),
        model: "claude-opus-4-6",
      },
    }),
    thread("Running", {
      ...running,
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4",
      },
    }),
    {
      ...threads[3]!,
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.3-codex",
      },
    },
    {
      ...settled,
      modelSelection: {
        instanceId: ProviderInstanceId.make("claude"),
        model: "claude-sonnet-4-6",
      },
    },
  ]);
  await using screen = await render(ui(340));
  const cardModel = screen.getByTestId("sidebar-thread-model");
  await expect.element(cardModel.getByText("Claude Opus 4.6")).toBeVisible();

  const preview = page.getByTestId("sidebar-tab-preview");
  for (const [tabName, expectedModel] of [
    ["Working 1", "GPT-5.4"],
    ["Snoozed 1", "GPT-5.3-Codex"],
    ["Settled 1", "Claude Sonnet 4.6"],
  ] as const) {
    await screen.getByRole("tab", { name: tabName }).hover();
    await expect
      .element(preview.getByTestId("sidebar-tab-preview-model").getByText(expectedModel))
      .toBeVisible();
  }
});

it("shows current → next for working threads with a queued model and next for idle ones", async () => {
  setup();
  const initialDraftState = useComposerDraftStore.getState();
  try {
    vi.mocked(useQuietThreadShells).mockReturnValue([
      thread("Idle switched", {
        modelSelection: {
          instanceId: ProviderInstanceId.make("claude"),
          model: "claude-opus-4-6",
        },
      }),
      thread("Running switched", {
        ...running,
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.4",
        },
      }),
      thread("Running same", {
        ...running,
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.3-codex",
        },
      }),
    ]);
    const store = useComposerDraftStore.getState();
    store.setModelSelection(
      scopeThreadRef(environmentId, ThreadId.make("Idle switched")),
      {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4",
      },
      { explicit: true },
    );
    store.setModelSelection(
      scopeThreadRef(environmentId, ThreadId.make("Running switched")),
      {
        instanceId: ProviderInstanceId.make("claude"),
        model: "claude-opus-4-6",
      },
      { explicit: true },
    );

    await using screen = await render(ui(340));
    const idleCardModel = screen.getByTestId("sidebar-thread-model");
    await expect.element(idleCardModel.getByText("GPT-5.4")).toBeVisible();
    await expect.element(idleCardModel).not.toHaveTextContent("→");

    const preview = page.getByTestId("sidebar-tab-preview");
    await screen.getByRole("tab", { name: "Working 2" }).hover();
    await expect
      .poll(() =>
        preview
          .getByTestId("sidebar-tab-preview-model")
          .all()
          .map((item) => item.element().textContent?.replace(/\s+/g, " ").trim())
          .sort(),
      )
      .toEqual(["GPT-5.3-Codex", "GPT-5.4→Claude Opus 4.6"]);

    await screen.getByRole("tab", { name: "Working 2" }).click();
    await expect
      .poll(() =>
        screen
          .getByTestId("sidebar-thread-model")
          .all()
          .map((item) => item.element().textContent?.replace(/\s+/g, " ").trim())
          .sort(),
      )
      .toEqual(["GPT-5.3-Codex", "GPT-5.4→Claude Opus 4.6"]);
  } finally {
    useComposerDraftStore.setState(initialDraftState, true);
  }
});

it.each([208, 240, 256, 280, 304, 340, 365])("fits every tab in a %ipx sidebar", async (width) => {
  setup();
  vi.mocked(useQuietThreadShells).mockReturnValue([
    ...Array.from({ length: 12 }, (_, index) => thread(`Idle ${index}`)),
    ...Array.from({ length: 11 }, (_, index) => thread(`Running ${index}`, running)),
    ...Array.from({ length: 10 }, (_, index) => ({
      ...threads[3]!,
      id: ThreadId.make(`L${index}`),
    })),
    ...Array.from({ length: 120 }, (_, index) => ({ ...settled, id: ThreadId.make(`S${index}`) })),
  ]);
  await using screen = await render(ui(width));
  await expect.element(screen.getByRole("tab", { name: "Settled 120" })).toBeVisible();
  const list = screen.getByRole("tablist").element();
  expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  await expect.element(screen.getByText("Working", { exact: true }).first()).toBeVisible();
  for (const count of ["12", "11", "10", "120"]) {
    await expect
      .element(screen.getByRole("tablist").getByText(count, { exact: true }))
      .toBeVisible();
  }
});

it("shows working group indicators in the inbox without listing working members", async () => {
  setup();
  const mixed = { id: "mixed-working", name: "Mixed group" };
  const allWorking = { id: "all-working", name: "All-working group" };
  const idleMember = thread("Idle member", { group: mixed });
  const workingMember = thread("Working member", { group: mixed, ...running });
  const onlyMember = thread("Only member", { group: allWorking, ...running });
  vi.mocked(useQuietThreadShells).mockReturnValue([idleMember, workingMember, onlyMember]);
  await using screen = await render(ui(304));

  await expect.element(screen.getByRole("tab", { name: "Inbox 1" })).toBeVisible();
  await expect.element(screen.getByRole("tab", { name: "Working 2" })).toBeVisible();
  await expect.element(screen.getByText("Idle member", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Working member", { exact: true })).not.toBeInTheDocument();
  await expect.element(screen.getByText("Only member", { exact: true })).not.toBeInTheDocument();
  const heading = (id: string) =>
    screen.container.querySelector<HTMLButtonElement>(
      `button[data-sidebar-row="group:active:${id}"]`,
    );
  const spinner = (element: Element | null | undefined) =>
    element?.querySelector(".lucide-circle-dashed") ?? null;
  expect(spinner(heading(mixed.id))).not.toBeNull();
  expect(spinner(screen.getByText("All-working group").element().closest("li"))).not.toBeNull();

  heading(mixed.id)!.click();
  await expect.poll(() => heading(mixed.id)?.getAttribute("aria-expanded")).toBe("false");
  expect(spinner(heading(mixed.id))).not.toBeNull();
  heading(mixed.id)!.click();
  await expect.poll(() => heading(mixed.id)?.getAttribute("aria-expanded")).toBe("true");
  await screen.getByRole("tab", { name: "Working 2" }).click();
  await expect.element(screen.getByText("Working member", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Only member", { exact: true })).toBeVisible();

  vi.mocked(useQuietThreadShells).mockReturnValue([
    idleMember,
    workingMember,
    {
      ...onlyMember,
      runtime: null,
    },
  ]);
  await screen.rerender(ui(304));
  await screen.getByRole("tab", { name: "Inbox 2" }).click();
  await expect.element(screen.getByText("Only member", { exact: true })).toBeVisible();
  await expect.poll(() => heading(allWorking.id)).not.toBeNull();
  expect(spinner(heading(allWorking.id))).toBeNull();
});

it("counts only listed threads beside status icons on group headings", async () => {
  setup();
  const failedGroup = { id: "failed-group", name: "Failed group" };
  const mixedGroup = { id: "mixed-group", name: "Mixed group" };
  const workingGroup = { id: "working-group", name: "Working group" };
  const failedMember = thread("Failed member", {
    group: failedGroup,
    runtime: { ...running.runtime, status: "failed", lastError: "boom" },
  });
  const mixedIdleMember = thread("Mixed idle member", { group: mixedGroup });
  const mixedWorkingMember = thread("Mixed working member", { group: mixedGroup, ...running });
  const workingMember = thread("Working member", { group: workingGroup, ...running });
  vi.mocked(useQuietThreadShells).mockReturnValue([
    failedMember,
    mixedIdleMember,
    mixedWorkingMember,
    workingMember,
  ]);
  await using screen = await render(ui(304));

  const allWorkingHeading = screen.getByText("Working group").element().closest("li");
  expect(allWorkingHeading?.querySelector(".lucide-circle-dashed")).not.toBeNull();
  expect(allWorkingHeading?.textContent).toMatch(/0$/);

  const mixedHeading = screen.container.querySelector<HTMLButtonElement>(
    `button[data-sidebar-row="group:active:${mixedGroup.id}"]`,
  );
  expect(mixedHeading?.querySelector(".lucide-circle-dashed")).not.toBeNull();
  expect(mixedHeading?.textContent).toMatch(/1$/);

  const failedHeading = () =>
    screen.container.querySelector<HTMLButtonElement>(
      `button[data-sidebar-row="group:active:${failedGroup.id}"]`,
    );
  failedHeading()!.click();
  await expect.poll(() => failedHeading()?.getAttribute("aria-expanded")).toBe("false");
  expect(failedHeading()?.textContent).toMatch(/Failed.*1$/);
});

it("also lists the waiting group's working threads in the inbox", async () => {
  setup();
  const group = { id: "waiting-trigger", name: "Waiting trigger to continue" };
  const member = thread("Waiting member", { group, ...running });
  vi.mocked(useQuietThreadShells).mockReturnValue([thread("Idle"), member]);
  await using screen = await render(ui(304));

  await expect.element(screen.getByRole("tab", { name: "Inbox 1" })).toBeVisible();
  await expect.element(screen.getByText("Waiting member", { exact: true })).toBeVisible();
  const heading = screen.container.querySelector(
    `button[data-sidebar-row="group:active:${group.id}"]`,
  );
  expect(heading?.textContent).toMatch(/1$/);
  await screen.getByRole("tab", { name: "Working 1" }).click();
  await expect.element(screen.getByText("Waiting member", { exact: true })).toBeVisible();
});

it("locates the open working thread, expands its group and subgroup, and restores the sidebar on a second click", async () => {
  setup();
  const group = { id: "locate-working", name: "Locate group" };
  const member = thread("Locate me", { group, ...running });
  const threadRef = scopeThreadRef(environmentId, member.id);
  vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
  assignSubgroupIn([member], group.id, "Locate subgroup");
  toggleSubgroup(group.id, "Locate subgroup");
  const collapseKey = "t3code:sidebar:collapsed-groups";
  window.localStorage.setItem(collapseKey, JSON.stringify([group.id]));
  const inboxFillers = Array.from({ length: 25 }, (_, index) => thread(`Inbox filler ${index}`));
  const workingFillers = Array.from({ length: 35 }, (_, index) =>
    thread(`Filler ${index}`, running),
  );
  vi.mocked(useQuietThreadShells).mockReturnValue([...inboxFillers, ...workingFillers, member]);

  await using screen = await render(
    <SidebarProvider>
      <div className="flex h-64 w-80 flex-col bg-sidebar">
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </div>
    </SidebarProvider>,
  );
  const viewport = screen.container.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]")!;
  const locate = () => window.dispatchEvent(new Event(LOCATE_SIDEBAR_THREAD_EVENT));
  const highlighted = () =>
    [...screen.container.querySelectorAll("[data-sidebar-row]")].filter((row) =>
      row.getAnimations().some((animation) => animation.id === "sidebar-thread-location"),
    );
  const scroll = vi.spyOn(viewport, "scrollBy");
  try {
    await expect
      .element(screen.getByRole("tab", { name: "Inbox 25" }))
      .toHaveAttribute("aria-selected", "true");
    viewport.scrollTop = 180;
    const savedScrollTop = viewport.scrollTop;
    expect(savedScrollTop).toBeGreaterThan(0);

    // First click locates the thread in Working and expands its group and subgroup.
    locate();
    await expect
      .element(screen.getByRole("tab", { name: "Working 36" }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(screen.getByRole("button", { name: /^Locate group/ }))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(screen.getByRole("button", { name: /^Locate subgroup/ }))
      .toHaveAttribute("aria-expanded", "true");
    await expect.poll(() => highlighted().length).toBe(3);

    // Second click restores the prior tab, scroll position, and collapsed group/subgroup state.
    locate();
    await expect
      .element(screen.getByRole("tab", { name: "Inbox 25" }))
      .toHaveAttribute("aria-selected", "true");
    await expect.poll(() => viewport.scrollTop).toBe(savedScrollTop);
    await expect.poll(() => highlighted().length).toBe(0);

    // Switching manually to Working shows both group and subgroup were collapsed again.
    await screen.getByRole("tab", { name: "Working 36" }).click();
    await expect
      .element(screen.getByRole("button", { name: /^Locate group/ }))
      .toHaveAttribute("aria-expanded", "false");

    // Locating again re-expands both, and a far scroll uses the bounded-motion path.
    locate();
    await expect
      .element(screen.getByRole("button", { name: /^Locate group/ }))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(screen.getByRole("button", { name: /^Locate subgroup/ }))
      .toHaveAttribute("aria-expanded", "true");
    await expect.poll(() => highlighted().length).toBe(3);

    // Clicking Inbox then Working clears the restore snapshot so locate runs fresh.
    await screen.getByRole("tab", { name: "Inbox 25" }).click();
    await screen.getByRole("tab", { name: "Working 36" }).click();
    const row = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="local:Locate me"]',
    )!;
    const offset =
      row.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
    const farTop = offset > viewport.scrollHeight / 2 ? 0 : viewport.scrollHeight;
    viewport.scrollTop = farTop;
    const actualFarTop = viewport.scrollTop;
    scroll.mockClear();
    locate();
    await expect.poll(() => scroll.mock.calls[0]?.[0]).toMatchObject({ behavior: "instant" });
    // Second click after a scroll-only locate restores the previous scroll position.
    locate();
    await expect.poll(() => viewport.scrollTop).toBe(actualFarTop);

    // When the thread is already visible and nothing changes, locate highlights without scrolling.
    locate();
    await expect.poll(() => highlighted().length).toBe(3);
    // Clear restore snapshot by switching tab and returning with the row already in view.
    const visibleTop = viewport.scrollTop;
    await screen.getByRole("tab", { name: "Inbox 25" }).click();
    await screen.getByRole("tab", { name: "Working 36" }).click();
    viewport.scrollTop = visibleTop;
    scroll.mockClear();
    locate();
    await expect.poll(() => highlighted().length).toBe(3);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    expect(scroll).not.toHaveBeenCalled();
    expect(viewport.scrollTop).toBe(visibleTop);
  } finally {
    scroll.mockRestore();
    assignSubgroupIn([member], group.id, null);
    window.localStorage.removeItem(collapseKey);
  }
});

it("shows the group of the hovered thread below the tabs and in its card, else of the open one", async () => {
  setup();
  const group = { id: "path-group", name: "Path group" };
  const open = thread("Open member", { group });
  const orphan = thread("Orphan");
  assignSubgroupIn([open], group.id, "Path subgroup");
  vi.mocked(useThreadRouteTarget).mockReturnValue({
    kind: "server",
    threadRef: scopeThreadRef(environmentId, open.id),
  });
  vi.mocked(useQuietThreadShells).mockReturnValue([open, orphan]);
  try {
    await using screen = await render(ui(304));
    const line = screen.getByTestId("sidebar-thread-path");
    const row = (id: string) =>
      screen.container.querySelector<HTMLElement>(`[data-sidebar-row="local:${id}"]`)!;
    await expect.element(line).toHaveTextContent("Path group \u203a Path subgroup");
    const height = line.element().getBoundingClientRect().height;

    await userEvent.hover(row("Orphan"));
    await expect.element(line).toHaveTextContent("No group");
    expect(line.element().getBoundingClientRect().height).toBe(height);

    await userEvent.hover(row("Open member"));
    await expect.element(line).toHaveTextContent("Path group \u203a Path subgroup");
    await expect
      .poll(
        () =>
          [...document.querySelectorAll("[data-thread-group-path]")].filter(
            (path) => !line.element().contains(path),
          ).length,
      )
      .toBe(1);

    await userEvent.hover(row("Orphan"));
    await expect.element(line).toHaveTextContent("No group");
    await userEvent.hover(screen.getByRole("tab", { name: "Inbox 2" }));
    await expect.element(line).toHaveTextContent("Path group \u203a Path subgroup");
  } finally {
    assignSubgroupIn([open], group.id, null);
  }
});

it("closes the thread preview while a preview row's snooze picker is open", async () => {
  setup();
  await page.viewport(1753, 957);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  await using screen = await render(ui(304));
  await screen.getByRole("tab", { name: "Snoozed 1" }).hover();
  const preview = page.getByTestId("sidebar-tab-preview");
  await preview.getByRole("button", { name: "Change snooze duration" }).hover();
  await expect.element(page.getByTestId("snooze-hover-picker")).toBeVisible();
  await expect.element(page.getByTestId("sidebar-thread-hover-preview")).not.toBeInTheDocument();
});

it("lists a group's and a subgroup's threads when their headings are hovered", async () => {
  setup();
  await page.viewport(1753, 957);
  const group = { id: "hovered", name: "Hovered group" };
  const nested = thread("Nested member", { group });
  vi.mocked(useQuietThreadShells).mockReturnValue([
    thread("Idle member", { group }),
    thread("Working member", { group, ...running }),
    nested,
    thread("Only member", { group: { id: "busy", name: "Busy group" }, ...running }),
  ]);
  assignSubgroupIn([nested], group.id, "Nested");
  await using screen = await render(ui(304));
  const preview = page.getByTestId("sidebar-group-preview");
  const shown = () => preview.element().textContent;

  await userEvent.hover(screen.getByText("Hovered group", { exact: true }).element());
  await expect.poll(shown).toContain("Working member");
  expect(shown()).toContain("Idle member");
  expect(shown()).toContain("Nested member");
  await userEvent.hover(screen.getByText("Nested", { exact: true }).element());
  await expect.poll(shown).not.toContain("Idle member");
  expect(shown()).toContain("Nested member");
  await userEvent.hover(screen.getByText("Busy group", { exact: true }).element());
  await expect.poll(shown).toContain("Only member");
});

it("lists subgroups in Settled", async () => {
  setup();
  const group = { id: "work", name: "Work" };
  const inGroup = thread("Done", {
    group,
    settledOverride: "settled",
    settledAt: "2026-01-01T00:00:00.000Z",
  });
  assignSubgroupIn([inGroup], "work", "Docs");
  vi.mocked(useQuietThreadShells).mockReturnValue([inGroup]);
  await using screen = await render(ui(304));
  await screen.getByRole("tab", { name: "Settled 1" }).click();
  await screen.getByRole("button", { name: /^Work/ }).click();
  await expect.element(screen.getByRole("button", { name: /^Docs/ })).toBeVisible();
  await screen.getByRole("button", { name: /^Docs/ }).click();
  await expect.poll(() => screen.container.querySelector("[data-thread-item]")).toBeNull();
});
