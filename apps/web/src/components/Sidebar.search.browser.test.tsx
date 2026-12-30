import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import * as primaryAuth from "~/environments/primary/auth";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

vi.mock("~/environments/primary/auth", { spy: true });
vi.mock("~/components/ThreadRouteView", () => ({ ThreadRouteView: () => null }));

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const thread = threadWithHistory("search-first", 1);

// The command palette (Ctrl+K) searches threads, so the sidebar header has no search button.
it("keeps only projects and new thread in the sidebar header", async () => {
  using _environment = installFakeEnvironment([thread], {
    scratchWorkspaceRoot: "/workspace/scratch",
  });
  using _auth = vi
    .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
    .mockResolvedValue({ status: "authenticated" });
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const projects = page.getByRole("combobox", { name: "Projects" });
  const newThread = page.getByRole("button", { name: "New thread without project" });
  await expect.element(newThread).toBeVisible();
  await expect.element(projects).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Search threads" }))
    .not.toBeInTheDocument();
  // Projects sits left of new thread, level with the brand.
  const left = projects.element().getBoundingClientRect();
  const right = newThread.element().getBoundingClientRect();
  const brand = page.getByRole("link", { name: "T3 Code home" }).element().getBoundingClientRect();
  expect(left.right).toBeLessThanOrEqual(right.left);
  expect(Math.abs(right.top + right.height / 2 - (brand.top + brand.height / 2))).toBeLessThan(3);
});
