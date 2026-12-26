import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { registerCommands } from "~/shortcuts/dispatcher";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { NavigationHistoryList, stepHistoryShortcut } from "./NavigationHistoryList";

const KEYBINDINGS = compileResolvedKeybindingsConfig([
  { key: "shift+j", command: "navigation.back" },
  { key: "shift+k", command: "navigation.forward" },
]);

const PAGES = ["/", "/usage", "/issues", "/workflows"] as const;

async function renderHistory() {
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <NavigationHistoryList />
        <Outlet />
      </>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren(
      PAGES.map((path) =>
        createRoute({
          getParentRoute: () => rootRoute,
          path,
          component: () => <p>{`Page ${path}`}</p>,
        }),
      ),
    ),
    history: createHashHistory(),
  });
  await router.load();
  await using stack = new AsyncDisposableStack();
  const go = (direction: "back" | "forward") => (event: KeyboardEvent) => {
    event.preventDefault();
    if (!stepHistoryShortcut(direction, event)) window.history[direction]();
  };
  stack.defer(
    registerCommands(
      { "navigation.back": go("back"), "navigation.forward": go("forward") },
      { capture: true, keybindings: () => KEYBINDINGS },
    ),
  );
  stack.use(await render(<RouterProvider router={router} />, { router: false }));
  for (const path of PAGES) {
    await act(() => router.navigate({ to: path }));
    await expect.element(page.getByText(`Page ${path}`)).toBeVisible();
  }
  return { app: stack.move() };
}

const list = () => page.getByRole("listbox", { name: "Navigation history" });
const selected = (name: string) => page.getByRole("option", { selected: true, name });

it("picks a stop while Shift is held and opens it on release", async () => {
  const { app } = await renderHistory();
  await using _app = app;

  await userEvent.keyboard("{Shift>}J");
  await expect.element(selected("Issues")).toBeVisible();
  await expect.element(page.getByRole("option", { name: "Workflows Current ⇧K" })).toBeVisible();
  await expect.element(page.getByRole("option", { name: "Usage ⇧J" })).toBeVisible();

  await userEvent.keyboard("J");
  await expect.element(selected("Usage")).toBeVisible();
  await userEvent.keyboard("K");
  await expect.element(selected("Issues")).toBeVisible();
  await expect.element(page.getByText("Page /workflows")).toBeVisible();

  await userEvent.keyboard("{/Shift}");
  await expect.element(page.getByText("Page /issues")).toBeVisible();
  await expect.element(list()).not.toBeInTheDocument();
});

it("navigates a quick tap once both keys are up, whichever is released first", async () => {
  const { app } = await renderHistory();
  await using _app = app;

  await userEvent.keyboard("{Shift>}J{/Shift}");
  await expect.element(page.getByText("Page /issues")).toBeVisible();
  await expect.element(list()).not.toBeInTheDocument();

  await userEvent.keyboard("{Shift>}{J>}{/Shift}");
  await expect.element(page.getByText("Page /issues")).toBeVisible();
  await userEvent.keyboard("{/J}");
  await expect.element(page.getByText("Page /usage")).toBeVisible();
});

it("stays on the current page after Escape", async () => {
  const { app } = await renderHistory();
  await using _app = app;

  await userEvent.keyboard("{Shift>}J");
  await expect.element(list()).toBeVisible();
  await userEvent.keyboard("{Escape}{/Shift}");
  await expect.element(list()).not.toBeInTheDocument();
  await expect.element(page.getByText("Page /workflows")).toBeVisible();
});

it("opens a clicked row", async () => {
  const { app } = await renderHistory();
  await using _app = app;

  await userEvent.keyboard("{Shift>}J");
  await userEvent.click(page.getByRole("option", { name: "Usage ⇧J" }));
  await expect.element(page.getByText("Page /usage")).toBeVisible();
  await userEvent.keyboard("{/Shift}");
});
