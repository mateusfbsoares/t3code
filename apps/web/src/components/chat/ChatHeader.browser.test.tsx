import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const persisted = vi.hoisted(() => ({ title: "" }));
const { openMenu, readMenu, readLocalApi, threadShell } = vi.hoisted(() => ({
  openMenu: vi.fn(),
  readMenu: vi.fn(() => null as unknown),
  readLocalApi: vi.fn(() => null as unknown),
  threadShell: vi.fn(() => null as unknown),
}));
vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useQuietThreadShell: () => threadShell() as never,
  useServerConfigEnvironmentIds: () => new Set([EnvironmentId.make("environment")]),
}));
vi.mock(import("~/localApi"), async (importOriginal) => ({
  ...(await importOriginal()),
  readLocalApi: () => readLocalApi() as never,
}));
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
  useEnvironmentScopeDenied: () => false,
  readEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() =>
    async ({ input }: { input: { title: string } }) => {
      persisted.title = input.title;
      return { _tag: "Success" };
    }) as never,
}));
vi.mock(import("~/hooks/useThreadActionMenu"), () => ({
  useThreadActionMenu: ({ threadRef }) => ({
    openMenu: () => openMenu(threadRef?.threadId),
    closeMenu: () => {},
    readMenu: () => readMenu() as never,
  }),
}));

import { render } from "../../../test/render";
import { registerSettleAndAdvance } from "../../settleAndAdvance";
import { assignSubgroupIn } from "../../lib/threadSubgroups";
import { ChatHeader } from "./ChatHeader";

function header(title: string) {
  return (
    <>
      <ChatHeader
        activeThreadEnvironmentId={EnvironmentId.make("environment")}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle={title}
        isServerThread
        activeProject={null}
        originTitle={null}
        originDescription={null}
        onOpenOrigin={() => {}}
        rightPanelOpen={false}
        onNewThreadInProject={() => {}}
      />
      <div tabIndex={0}>Outside rename</div>
    </>
  );
}

it.each(["blur", "Enter"] as const)(
  "preserves a concurrent title update when an untouched rename ends with %s",
  async (finish) => {
    persisted.title = "New thread";
    await using screen = await render(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for New thread" }).dblClick();
    const input = screen.getByRole("textbox", { name: "Thread title" });
    await expect.element(input).toHaveValue("New thread");

    persisted.title = "Fix login redirect";
    await screen.rerender(header(persisted.title));
    openMenu.mockClear();
    const outside = screen.getByText("Outside rename");
    if (finish === "Enter") await userEvent.keyboard("{Enter}");
    else await outside.click();

    await expect.element(input).not.toBeInTheDocument();
    await expect
      .element(
        finish === "Enter"
          ? screen.getByRole("button", { name: "Thread actions for Fix login redirect" })
          : outside,
      )
      .toHaveFocus();
    expect(openMenu).not.toHaveBeenCalled();
    expect(persisted.title).toBe("Fix login redirect");

    await screen.rerender(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for Fix login redirect" }).dblClick();
    await screen.getByRole("textbox", { name: "Thread title" }).fill("My edited title");
    persisted.title = "Another concurrent title";
    await screen.rerender(header(persisted.title));
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("textbox", { name: "Thread title" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Thread actions for Another concurrent title" }))
      .toHaveFocus();
    expect(persisted.title).toBe("My edited title");
  },
);

it("does not open the current thread's menu when the parent is right-clicked", async () => {
  openMenu.mockClear();
  await using screen = await render(
    <ChatHeader
      activeThreadEnvironmentId={EnvironmentId.make("environment")}
      activeThreadId={ThreadId.make("thread")}
      activeThreadTitle="Child thread"
      isServerThread
      activeProject={null}
      originTitle="Parent thread"
      originDescription="Open parent thread: Parent thread"
      onOpenOrigin={() => {}}
      originThreadEnvironmentId={EnvironmentId.make("environment")}
      originThreadId={ThreadId.make("parent")}
      rightPanelOpen={false}
    />,
  );
  await screen
    .getByRole("button", { name: "Open parent thread: Parent thread" })
    .click({ button: "right" });
  expect(openMenu).not.toHaveBeenCalledWith("thread");
  expect(openMenu).toHaveBeenLastCalledWith("parent");

  await screen
    .getByRole("button", { name: "Thread actions for Child thread" })
    .click({ button: "right" });
  expect(openMenu).toHaveBeenLastCalledWith("thread");
});

afterEach(() => {
  readMenu.mockReset();
  readLocalApi.mockReset();
  threadShell.mockReset();
});

it("uses the open thread's actions and offers the existing snooze choices", async () => {
  threadShell.mockReturnValue({ archivedAt: null, settledOverride: null });
  const snoozeChoices = [{ id: "snooze:custom", label: "Custom…" }];
  const show = vi.fn().mockResolvedValue("snooze:custom");
  const run = vi.fn();
  readLocalApi.mockReturnValue({ contextMenu: { show } });
  readMenu.mockReturnValue({
    items: [{ id: "snooze", children: snoozeChoices }, { id: "archive" }, { id: "settle" }],
    run,
  });
  await using screen = await render(header("Triage this thread"));
  await screen.getByRole("button", { name: "Snooze thread" }).click();
  expect(show).toHaveBeenCalledWith(snoozeChoices, expect.any(Object), "mouse");
  await screen.getByRole("button", { name: "Archive thread" }).click();
  await screen.getByRole("button", { name: "Settle thread" }).click();
  expect(run.mock.calls).toEqual([["snooze:custom"], ["archive"], ["settle"]]);

  threadShell.mockReturnValue({ archivedAt: null, settledOverride: "settled" });
  await screen.rerender(header("Settled thread"));
  await expect
    .element(screen.getByRole("button", { name: "Settle thread" }))
    .not.toBeInTheDocument();
  const leave = vi.fn();
  const unregister = registerSettleAndAdvance(leave);
  await screen.getByRole("button", { name: "Close thread" }).click();
  expect(leave).toHaveBeenCalledWith({ environmentId: "environment", threadId: "thread" });
  unregister();

  threadShell.mockReturnValue({ archivedAt: "2026-12-25T12:00:00Z" });
  await screen.rerender(header("Archived thread"));
  await expect
    .element(screen.getByRole("button", { name: "Archive thread" }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Snooze thread" }))
    .not.toBeInTheDocument();
});

it("offers no locate button on a new thread", async () => {
  await using screen = await render(
    <ChatHeader
      activeThreadEnvironmentId={EnvironmentId.make("environment")}
      activeThreadId={ThreadId.make("draft")}
      activeThreadTitle="New thread"
      isServerThread={false}
      canLocateInSidebar
      activeProject={null}
      originTitle={null}
      originDescription={null}
      onOpenOrigin={() => {}}
      rightPanelOpen={false}
    />,
  );
  await expect
    .element(screen.getByRole("button", { name: "Locate thread in sidebar" }))
    .not.toBeInTheDocument();
});

it("places the locate button to the left of snooze in the header actions", async () => {
  threadShell.mockReturnValue({ archivedAt: null, settledOverride: null });
  await using screen = await render(
    <ChatHeader
      activeThreadEnvironmentId={EnvironmentId.make("environment")}
      activeThreadId={ThreadId.make("thread")}
      activeThreadTitle="Locate me"
      isServerThread
      canLocateInSidebar
      activeProject={null}
      originTitle={null}
      originDescription={null}
      onOpenOrigin={() => {}}
      rightPanelOpen={false}
    />,
  );
  const actions = screen.container.querySelector("[data-header-triage-actions]");
  const labels = [...(actions?.querySelectorAll("button") ?? [])].map((button) =>
    button.getAttribute("aria-label"),
  );
  expect(labels.slice(0, 2)).toEqual(["Locate thread in sidebar", "Snooze thread"]);
});

it("shows the group and subgroup above the thread name, only for grouped threads", async () => {
  const member = {
    environmentId: EnvironmentId.make("environment"),
    id: ThreadId.make("thread"),
    group: { id: "group", name: "To settle" },
    archivedAt: null,
    settledOverride: null,
  };
  threadShell.mockReturnValue(member);
  assignSubgroupIn([member as never], "group", "T3 patches");
  await using screen = await render(header("Grouped thread"));
  await expect.element(screen.getByText("To settle › T3 patches")).toBeVisible();

  assignSubgroupIn([member as never], "group", null);
  await expect.element(screen.getByText("To settle", { exact: true })).toBeVisible();

  threadShell.mockReturnValue({ ...member, group: undefined });
  await screen.rerender(header("Orphan thread"));
  await expect.element(screen.getByText("To settle")).not.toBeInTheDocument();
});
