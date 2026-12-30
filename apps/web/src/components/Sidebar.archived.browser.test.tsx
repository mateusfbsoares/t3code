// oxlint-disable t3code/no-mock-soup-in-tests -- Drives the whole sidebar, like Sidebar.tabs.browser.test.tsx.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../test/render";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useThreadActions } from "../hooks/useThreadActions";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { assignSubgroupIn } from "../lib/threadSubgroups";
import {
  useProjects,
  useQuietThreadShells,
  useServerConfigEnvironmentIds,
} from "../state/entities";
import { makeThreadFixture } from "../test-fixtures";
import Sidebar from "./Sidebar";
import { openSidebarThreadHoverPreview } from "./sidebar/SidebarThreadHoverPreview";
import { SidebarProvider } from "./ui/sidebar";

vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useThreadActions", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("../lib/archivedThreadsState", { spy: true });
vi.mock("@t3tools/client-runtime/state/models", { spy: true });
vi.mock("./sidebar/SidebarThreadHoverPreview", { spy: true });
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

const environmentId = EnvironmentId.make("local");
const projectId = ProjectId.make("web");
const thread = (id: string, archivedAt?: string) =>
  makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make(id),
    title: id,
    ...(archivedAt ? { archivedAt } : {}),
  });

it("lists archived threads newest first and opens one without unarchiving it", async () => {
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
  vi.mocked(useQuietThreadShells).mockReturnValue([thread("Idle")]);
  // The archived fixtures below are already presented, so presenting them again keeps them.
  const actualModels = await vi.importActual<typeof import("@t3tools/client-runtime/state/models")>(
    "@t3tools/client-runtime/state/models",
  );
  vi.mocked(presentThreadShell).mockImplementation((id, shell, pending) =>
    "environmentId" in shell
      ? (shell as never)
      : actualModels.presentThreadShell(id, shell, pending),
  );
  vi.mocked(useArchivedThreadSnapshots).mockReturnValue({
    snapshots: [
      {
        environmentId,
        snapshot: {
          threads: [
            {
              ...thread("Older", "2026-01-02T00:00:00.000Z"),
              snoozedAt: "2026-01-01T00:00:00.000Z",
              snoozedUntil: "2099-01-01T00:00:00.000Z",
            },
            thread("Newer", "2026-01-05T00:00:00.000Z"),
          ],
          projects: [],
        } as never,
      },
    ],
    error: null,
    isLoading: false,
    refresh: () => {},
  });
  const unarchiveThread = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
  const actual = await vi.importActual<typeof import("../hooks/useThreadActions")>(
    "../hooks/useThreadActions",
  );
  const settleThread = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
  vi.mocked(useThreadActions).mockImplementation(() => ({
    ...actual.useThreadActions(),
    unarchiveThread,
    settleThread,
  }));

  await using screen = await render(
    <SidebarProvider>
      <div className="flex min-w-0 flex-col bg-sidebar" style={{ width: 304 }}>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </div>
    </SidebarProvider>,
  );
  await screen.getByRole("tab", { name: "Archived 2" }).click();
  const list = screen.getByTestId("sidebar-archived");
  await expect
    .poll(() => [...list.element().querySelectorAll("li")].map((row) => row.textContent))
    .toEqual([expect.stringContaining("Newer"), expect.stringContaining("Older")]);
  expect(screen.container.querySelector("[data-thread-item]")).toBeNull();

  await list.getByText("Older").hover();
  expect(vi.mocked(openSidebarThreadHoverPreview)).toHaveBeenLastCalledWith(
    expect.objectContaining({ threadRef: scopeThreadRef(environmentId, ThreadId.make("Older")) }),
  );
  await list.getByText("Older").click();
  expect(unarchiveThread).not.toHaveBeenCalled();
  // The button shows only on hover, which headless runs do not always apply; click it directly.
  const olderRow = [...list.element().querySelectorAll("li")].find((row) =>
    row.textContent?.includes("Older"),
  );
  olderRow
    ?.querySelector<HTMLButtonElement>('button[aria-label="Unarchive without opening"]')
    ?.click();
  expect(unarchiveThread).toHaveBeenLastCalledWith(
    scopeThreadRef(environmentId, ThreadId.make("Older")),
  );

  olderRow?.querySelector<HTMLButtonElement>('button[aria-label="Unarchive and settle"]')?.click();
  await expect
    .poll(() => settleThread.mock.lastCall)
    .toEqual([scopeThreadRef(environmentId, ThreadId.make("Older"))]);

  // The tab's hover preview unarchives too, and shows no snooze.
  await screen.getByRole("tab", { name: /^Inbox/ }).click();
  await screen.getByRole("tab", { name: "Archived 2" }).hover();
  const preview = screen.getByTestId("sidebar-tab-preview");
  await expect.element(preview).toBeVisible();
  expect(preview.element().textContent).not.toContain("Snoozed");
  unarchiveThread.mockClear();
  await preview.getByRole("button", { name: "Unarchive" }).last().click();
  expect(unarchiveThread.mock.calls).toEqual([
    [scopeThreadRef(environmentId, ThreadId.make("Older"))],
  ]);
});

it("lists archived threads under their groups and subgroups", async () => {
  window.localStorage.removeItem("t3code:sidebar:tab");
  window.localStorage.removeItem("t3code:sidebar:collapsed-groups");
  const group = { id: "work", name: "Work" };
  const grouped = (id: string, archivedAt: string) => ({ ...thread(id, archivedAt), group });
  vi.mocked(useQuietThreadShells).mockReturnValue([thread("Idle")]);
  vi.mocked(useArchivedThreadSnapshots).mockReturnValue({
    snapshots: [
      {
        environmentId,
        snapshot: {
          threads: [
            grouped("Grouped", "2026-01-05T00:00:00.000Z"),
            thread("Loose", "2026-01-04T00:00:00.000Z"),
            grouped("Nested", "2026-01-03T00:00:00.000Z"),
          ],
          projects: [],
        } as never,
      },
    ],
    error: null,
    isLoading: false,
    refresh: () => {},
  });
  assignSubgroupIn([grouped("Nested", "2026-01-03T00:00:00.000Z")], "work", "Docs");

  await using screen = await render(
    <SidebarProvider>
      <div className="flex min-w-0 flex-col bg-sidebar" style={{ width: 304 }}>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </div>
    </SidebarProvider>,
  );
  await screen.getByRole("tab", { name: "Archived 3" }).click();
  const list = screen.getByTestId("sidebar-archived");
  const rows = () =>
    [...list.element().querySelectorAll("li")].map(
      (row) =>
        row.querySelector("[aria-expanded]")?.textContent ??
        row.querySelector("[data-sidebar-row]")?.getAttribute("data-sidebar-row"),
    );
  // Closed at first, like the groups of Settled.
  await expect.poll(rows).toEqual(["Work2", "local:Loose"]);
  await list.getByRole("button", { name: /^Work/ }).click();
  await expect
    .poll(rows)
    .toEqual(["Work2", "local:Grouped", "Docs1", "local:Nested", "local:Loose"]);
  await list.getByRole("button", { name: /^Docs/ }).click();
  await expect.poll(rows).toEqual(["Work2", "local:Grouped", "Docs1", "local:Loose"]);
});
