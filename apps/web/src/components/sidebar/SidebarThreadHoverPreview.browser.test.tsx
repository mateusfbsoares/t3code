import type * as Context from "effect/Context";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import "~/components/ChatView";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";

vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("./threadSummaryStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadTitleHistory: (_environmentId, threadId) =>
    threadId === "hover-preview" ? ["Earlier hover title", "Original hover title"] : [],
}));

it("shows the real conversation and composer below details in a sidebar hover", async () => {
  await page.viewport(1400, 900);
  const open = threadWithHistory("hover-current", 1);
  const hovered = threadWithHistory("hover-preview", 3);
  using _environment = installFakeEnvironment([open, hovered], { acceptCommands: true });
  await using app = await openApp(`/${ENVIRONMENT_ID}/${open.id}`);
  const hoveredKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, hovered.id));
  const row = page.elementLocator(
    await vi.waitFor(() => {
      const target = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${hoveredKey}"]`,
      );
      expect(target).not.toBeNull();
      return target!;
    }),
  );

  await row.hover();
  const preview = page.getByTestId("sidebar-thread-hover-preview");
  const details = preview.getByTestId("sidebar-thread-preview-details");
  const editor = preview.getByTestId("composer-editor");
  await expect.element(details).toBeVisible();
  const chat = preview.element().querySelector("[data-side-chat-pane]")!;
  await expect.element(preview.getByText(`${hovered.id}: question 2`)).toBeVisible();
  await expect.element(preview.getByText(`Answer 2 for ${hovered.id}.`)).toBeVisible();
  await expect.element(editor).toBeVisible();

  const title = details.getByText(hovered.title, { exact: true }).element();
  const history = details.getByRole("list", { name: "Previous titles" });
  expect([...history.element().querySelectorAll("bdi")].map((item) => item.textContent))
    .toEqual(["Earlier hover title", "Original hover title"]);
  await expect.element(details.getByText("Previous titles", { exact: true })).not.toBeInTheDocument();
  expect(history.element().getBoundingClientRect().left).toBeGreaterThanOrEqual(
    title.getBoundingClientRect().right,
  );

  const mainAnswer = page.getByText(`Answer 0 for ${open.id}.`);
  const previewAnswer = preview.getByText(`Answer 2 for ${hovered.id}.`);
  expect(parseFloat(getComputedStyle(previewAnswer.element()).fontSize)).toBeLessThan(
    parseFloat(getComputedStyle(mainAnswer.element()).fontSize),
  );

  expect(details.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    chat.getBoundingClientRect().top,
  );
  expect(chat.getBoundingClientRect().width).toBe(details.element().getBoundingClientRect().width);
  expect(chat.querySelector("code")?.textContent).toBe("Sidebar.tsx");

  await editor.click();
  await cdp().send("Input.insertText", { text: "Reply from the hover" });
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        threadId: hovered.id,
        type: "message.dispatch",
        text: "Reply from the hover",
      }),
    ),
  );
  expect(app.router.state.location.pathname).toContain(open.id);

  await editor.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(preview).not.toBeInTheDocument();
});

