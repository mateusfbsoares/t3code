import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const rows = () =>
  [...document.querySelectorAll<HTMLElement>("[data-thread-item]")].map((row) =>
    row.dataset.threadItem!.replace(`${ENVIRONMENT_ID}:`, ""),
  );

it("lists an idle thread in Working while its side chats run, and opens the one clicked", async () => {
  window.localStorage.removeItem("t3code:sidebar:tab");
  const working = { working: true as const };
  const idle = threadWithHistory("idle", 1);
  const parent = threadWithHistory("parent", 1);
  const both = { ...threadWithHistory("both", 1), ...working };
  const shelved = { ...threadWithHistory("shelved", 1), settled: true as const };
  const side = (id: string, sideChatOf: typeof parent.id, running = true) => ({
    ...threadWithHistory(id, 1),
    sideChatOf,
    ...(running ? working : {}),
  });
  using _environment = installFakeEnvironment([
    idle,
    parent,
    side("first", parent.id),
    side("second", parent.id),
    side("finished", parent.id, false),
    both,
    side("alongside", both.id),
    shelved,
    side("late", shelved.id),
  ]);
  await page.viewport(1400, 900);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${idle.id}`);

  await expect.element(page.getByRole("tab", { name: "Inbox 1", exact: true })).toBeVisible();
  await expect.element(page.getByRole("tab", { name: "Settled 0", exact: true })).toBeVisible();
  const tab = page.getByRole("tab", { name: "Working 3", exact: true });

  // The hover preview lists them too.
  await tab.hover();
  const preview = page.getByTestId("sidebar-tab-preview");
  await expect.element(preview.getByRole("button", { name: /^Side chat Thread first/ })).toBeVisible();
  await expect.element(preview.getByText("Thread finished")).not.toBeInTheDocument();

  await tab.click();
  await expect.poll(() => rows().toSorted()).toEqual(["both", "parent", "shelved"]);
  const row = (id: string) =>
    document.querySelector<HTMLElement>(`[data-thread-item="${ENVIRONMENT_ID}:${id}"]`)!;
  const sideChats = (id: string) =>
    [...row(id).querySelectorAll("[data-testid=sidebar-working-side-chat] bdi")].map(
      (title) => title.textContent,
    );
  const surface = (id: string) => row(id).querySelector("[data-sidebar-row]")!.textContent;
  expect(sideChats("parent")).toEqual(["Thread first", "Thread second"]);
  expect(surface("parent")).toContain("2 side chats");
  expect(surface("parent")).not.toContain("Working");
  expect(sideChats("both")).toEqual(["Thread alongside"]);
  expect(surface("both")).toContain("Working");
  expect(sideChats("shelved")).toEqual(["Thread late"]);

  await page.getByRole("button", { name: /^Side chat Thread second/ }).click();
  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${parent.id}`),
  );
  await expect.element(page.getByText("Answer 0 for second.")).toBeVisible();
});
