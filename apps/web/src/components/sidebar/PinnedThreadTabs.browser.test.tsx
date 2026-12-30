import "~/index.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { useDeskNowItems, useNowThreadsStore } from "~/nowThreadsStore";
import { pinThreadTab, usePinnedThreadTabsStore } from "~/pinnedThreadTabsStore";
import { SidebarThreadHoverPreviewPortal } from "./SidebarThreadHoverPreview";
import { render } from "../../../test/render";
import { PinnedThreadTabs } from "./PinnedThreadTabs";

const shells = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/entities")>()),
  useThreadShell: (ref: { threadId: string } | null) => shells.get(ref?.threadId ?? "") ?? null,
  useThreadRefs: () =>
    ["thread-0", "thread-1"].map((threadId) => ({ environmentId: "environment", threadId })),
}));

vi.mock("./ThreadPreviewChat", () => ({
  ThreadPreviewChat: ({ threadRef }: { threadRef: { threadId: string } }) => (
    <div>Preview of {threadRef.threadId}</div>
  ),
}));

function pinTabs(count: number) {
  localStorage.clear();
  usePinnedThreadTabsStore.setState({ tabs: [] });
  for (let index = 0; index < count; index += 1) {
    pinThreadTab(
      scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make(`thread-${index}`)),
    );
  }
}

it("stacks pinned tabs vertically in one full-width column while rows fit", async () => {
  pinTabs(4);
  await using _tabs = await render(
    <div style={{ display: "flex", width: 240, height: 72, overflow: "hidden" }}>
      <PinnedThreadTabs onBackdrop={false} />
    </div>,
  );
  const tabs = page.getByRole("button", { name: /^Open pinned tab/ });
  await expect.element(tabs.nth(3)).toBeVisible();
  const lefts = tabs.elements().map((element) => element.getBoundingClientRect().left);
  expect(new Set(lefts).size).toBe(1);
  expect(page.getByRole("button", { name: "More pinned tabs" }).elements()).toHaveLength(0);
});

it("shows as many pinned tabs as fit and puts the rest in the overflow menu", async () => {
  pinTabs(4);
  await using _tabs = await render(
    <div style={{ display: "flex", width: 140, height: 34, overflow: "hidden" }}>
      <PinnedThreadTabs onBackdrop={false} />
    </div>,
  );
  await expect.element(page.getByRole("button", { name: /^Open pinned tab/ })).toBeVisible();
  expect(page.getByRole("button", { name: /^Open pinned tab/ }).elements()).toHaveLength(1);

  await page.getByRole("button", { name: "More pinned tabs" }).click();
  await vi.waitFor(() => expect(page.getByRole("menuitem").elements()).toHaveLength(3));
});

it("unpins a tab via its close button and hides when empty", async () => {
  pinTabs(1);
  await using _tabs = await render(
    <div className="flex" style={{ width: 240 }}>
      <PinnedThreadTabs onBackdrop={false} />
    </div>,
  );
  await expect.element(page.getByRole("button", { name: /^Open pinned tab/ })).toBeVisible();

  await page.getByRole("button", { name: /^Unpin tab/ }).click({ force: true });
  await vi.waitFor(() =>
    expect(page.getByRole("button", { name: /^Open pinned tab/ }).elements()).toHaveLength(0),
  );
  expect(usePinnedThreadTabsStore.getState().tabs).toHaveLength(0);
});

it("returns to the previous thread when clicking an active pinned tab again", async () => {
  pinTabs(1);
  const rootRoute = createRootRoute({
    component: () => (
      <div className="flex" style={{ width: 240 }}>
        <PinnedThreadTabs onBackdrop={false} />
        <Outlet />
      </div>
    ),
  });
  const threadRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/$environmentId/$threadId",
    component: () => null,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([threadRoute]),
    history: createMemoryHistory({ initialEntries: ["/environment/thread-prev"] }),
  });

  await using _tabs = await render(<RouterProvider router={router} />, { router: false });
  const tab = page.getByRole("button", { name: /^Open pinned tab/ });
  await expect.element(tab).toBeVisible();

  await tab.click();
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/environment/thread-0"));

  await tab.click();
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/environment/thread-prev"));

  // Leaving the pinned tab for another thread clears the return target.
  await tab.click();
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/environment/thread-0"));
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: "environment", threadId: "thread-other" },
  });
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: "environment", threadId: "thread-0" },
  });
  await tab.click();
  expect(router.state.location.pathname).toBe("/environment/thread-0");
});

it("shows each thread's status at the right edge of its tab and nothing when idle", async () => {
  pinTabs(3);
  const idle = {
    environmentId: "environment",
    runtime: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    interactionMode: "default",
  };
  shells.set("thread-0", { ...idle, id: "thread-0", hasPendingUserInput: true });
  shells.set("thread-1", { ...idle, id: "thread-1", runtime: { status: "running" } });
  shells.set("thread-2", { ...idle, id: "thread-2" });
  await using _tabs = await render(
    <div className="flex" style={{ width: 240, height: 72 }}>
      <PinnedThreadTabs onBackdrop={false} />
    </div>,
  );
  await expect.element(page.getByRole("img", { name: "Input" })).toBeVisible();
  await expect.element(page.getByRole("img", { name: "Working" })).toBeVisible();
  expect(page.getByRole("img").elements()).toHaveLength(2);
  shells.clear();
});

it("shows Now threads first with their countdown, once each", async () => {
  pinTabs(2);
  vi.spyOn(window, "fetch").mockRejectedValue(new Error("no service in tests"));
  useNowThreadsStore.setState({
    entries: [{ threadId: "thread-1", until: null, reason: "", addedAt: "2026-12-26T00:00:00Z" }],
  });
  useDeskNowItems.setState({
    items: [{ id: "alert", title: "Review alert", url: "http://127.0.0.1:8792/inbox" }],
  });
  await using _tabs = await render(
    <div style={{ display: "flex", width: 240, height: 72, overflow: "hidden" }}>
      <PinnedThreadTabs onBackdrop={false} />
    </div>,
  );
  const now = page.getByRole("button", { name: /^Open Now thread/ });
  await expect.element(now).toBeVisible();
  const desk = page.getByRole("button", { name: "Open urgent Desk item: Review alert" });
  await expect.element(desk).toBeVisible();
  expect(desk.element().getBoundingClientRect().top).toBeLessThan(
    now.element().getBoundingClientRect().top,
  );
  await expect.element(now).toHaveTextContent("now");
  const level = () =>
    document.querySelector("[data-now-thread-tab]")?.getAttribute("data-now-thread-tab");
  const epoch = Date.parse("2026-12-26T20:00:00Z");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(epoch);
  const due = (minutes: number) =>
    useNowThreadsStore.setState({
      entries: [
        {
          threadId: "thread-1",
          until: new Date(epoch + minutes * 60_000).toISOString(),
          reason: "",
          addedAt: "2026-12-26T00:00:00Z",
        },
      ],
    });
  due(-90);
  await vi.waitFor(() => expect(level()).toBe("late"));
  due(5 * 60);
  await vi.waitFor(() => expect(level()).toBe("soon"));
  // Three days or more away: no Now tab, and the pinned tab is back.
  due(4 * 1440);
  await vi.waitFor(() => expect(level()).toBeUndefined());
  expect(page.getByRole("button", { name: /^Open pinned tab/ }).elements()).toHaveLength(2);
  due(10);
  await vi.waitFor(() => expect(level()).toBe("now"));
  vi.useRealTimers();
  expect(page.getByRole("button", { name: /^Open pinned tab/ }).elements()).toHaveLength(1);
  expect(now.element().getBoundingClientRect().top).toBeLessThan(
    page
      .getByRole("button", { name: /^Open pinned tab/ })
      .element()
      .getBoundingClientRect().top,
  );
  useNowThreadsStore.setState({ entries: [] });
  useDeskNowItems.setState({ items: [] });
});

it("previews a Now thread beside the sidebar while Ctrl is held", async () => {
  // The preview needs room to the right of the sidebar.
  await page.viewport(1400, 900);
  pinTabs(0);
  vi.spyOn(window, "fetch").mockRejectedValue(new Error("no service in tests"));
  useDeskNowItems.setState({ items: [] });
  useNowThreadsStore.setState({
    entries: [{ threadId: "thread-1", until: null, reason: "", addedAt: "2026-12-26T00:00:00Z" }],
  });
  await using _tabs = await render(
    <>
      <div data-slot="sidebar-container" style={{ display: "flex", width: 300, height: 72 }}>
        <div style={{ display: "flex", width: 160 }}>
          <PinnedThreadTabs onBackdrop={false} />
        </div>
      </div>
      <SidebarThreadHoverPreviewPortal />
    </>,
  );
  const preview = page.getByTestId("sidebar-thread-hover-preview");
  await page.getByRole("button", { name: /^Open Now thread/ }).hover();
  expect(preview.elements()).toHaveLength(0);
  await userEvent.keyboard("{Control>}");
  await expect.element(preview).toHaveTextContent("Preview of thread-1");
  const sidebar = document.querySelector('[data-slot="sidebar-container"]')!;
  expect(preview.element().getBoundingClientRect().left).toBeGreaterThanOrEqual(
    sidebar.getBoundingClientRect().right,
  );
  await userEvent.keyboard("{/Control}");
  await vi.waitFor(() => expect(preview.elements()).toHaveLength(0));
  useNowThreadsStore.setState({ entries: [] });
});
