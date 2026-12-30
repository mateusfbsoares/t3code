import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { useThreadPopoutStore, type ThreadPopout } from "~/threadPopoutStore";
import { render } from "../../../test/render";
import { ThreadPopoutList } from "./ThreadPopoutList";

function openWindows(count: number) {
  const popouts = Array.from({ length: count }, (_, index) => ({
    key: `popout-${index}`,
    name: `popout-${index}`,
    window,
    threadRef: {
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make(`thread-${index}`),
    },
  }));
  useThreadPopoutStore.setState({ popouts: popouts as unknown as ReadonlyArray<ThreadPopout> });
  return { [Symbol.dispose]: () => useThreadPopoutStore.setState({ popouts: [] }) };
}

it("shows as many windows as fit and lists the others in a menu", async () => {
  using _windows = openWindows(4);
  await using _list = await render(
    <div className="flex" style={{ width: 240 }}>
      <ThreadPopoutList onBackdrop={false} />
    </div>,
  );
  await expect.element(page.getByRole("button", { name: /^Show window/ }).nth(1)).toBeVisible();
  expect(page.getByRole("button", { name: /^Show window/ }).elements()).toHaveLength(2);

  await page.getByRole("button", { name: "More open thread windows" }).click();
  await vi.waitFor(() => expect(page.getByRole("menuitem").elements()).toHaveLength(2));
});

it("keeps only the menu in a narrow header, and nothing without windows", async () => {
  using windows = openWindows(2);
  await using _list = await render(
    <div className="flex" style={{ width: 60 }}>
      <ThreadPopoutList onBackdrop={false} />
    </div>,
  );
  await expect.element(page.getByRole("button", { name: "Open thread windows" })).toBeVisible();
  expect(page.getByRole("button", { name: /^Show window/ }).elements()).toHaveLength(0);

  windows[Symbol.dispose]();
  await vi.waitFor(() => expect(page.getByRole("button").elements()).toHaveLength(0));
});
