import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";

import { ComposerStashBadge } from "./ComposerStashBadge";

const badge = (threadCount: number, globalCount: number) => (
  <ComposerStashBadge
    threadCount={threadCount}
    globalCount={globalCount}
    menuOpen={false}
    pulseKey={0}
    onToggleMenu={() => {}}
  />
);
const count = (scope: string) =>
  document.querySelector(`[data-stash-count="${scope}"]`)?.textContent ?? null;

it("counts thread and global stashes apart, leaving out an empty one", async () => {
  const screen = await render(badge(1, 3));
  expect([count("thread"), count("global")]).toEqual(["1", "3"]);
  await screen.rerender(badge(2, 0));
  expect([count("thread"), count("global")]).toEqual(["2", null]);
  await screen.rerender(badge(0, 4));
  expect([count("thread"), count("global")]).toEqual([null, "4"]);
  await screen.rerender(badge(0, 0));
  expect(document.querySelector("[data-prompt-stash-badge]")).toBeNull();
});
