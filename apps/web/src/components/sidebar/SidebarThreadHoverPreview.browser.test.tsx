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
import { openSidebarThreadHoverPreview } from "./SidebarThreadHoverPreview";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

it("shows the real conversation and composer in a sidebar hover", async () => {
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
  const editor = preview.getByTestId("composer-editor");
  await expect.element(preview).toBeVisible();
  await expect.element(preview.getByText(`${hovered.id}: question 2`)).toBeVisible();
  await expect.element(preview.getByText(`Answer 2 for ${hovered.id}.`)).toBeVisible();
  await expect.element(editor).toBeVisible();

  const mainAnswer = page.getByText(`Answer 0 for ${open.id}.`);
  const previewAnswer = preview.getByText(`Answer 2 for ${hovered.id}.`);
  expect(parseFloat(getComputedStyle(previewAnswer.element()).fontSize)).toBeLessThan(
    parseFloat(getComputedStyle(mainAnswer.element()).fontSize),
  );

  const chat = preview.element().querySelector("[data-side-chat-pane]")!;
  // The conversation starts at the top of the card, with no title or details above it.
  expect(preview.element().firstElementChild).toBe(chat);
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

it("loads the preview of an archived thread, which no thread list holds", async () => {
  await page.viewport(1400, 900);
  const open = threadWithHistory("hover-current", 1);
  const archived = { ...threadWithHistory("hover-archived", 1), archived: true as const };
  using _environment = installFakeEnvironment([open, archived], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${open.id}`);
  await expect.element(page.getByText(`Answer 0 for ${open.id}.`)).toBeVisible();

  openSidebarThreadHoverPreview({
    threadRef: scopeThreadRef(ENVIRONMENT_ID, archived.id),
    row: document.body,
    anchorRight: 260,
    anchorTop: 200,
    onOpenThread: () => {},
  });

  const preview = page.getByTestId("sidebar-thread-hover-preview");
  await expect.element(preview.getByText(`Answer 0 for ${archived.id}.`)).toBeVisible();
  await expect.element(preview.getByText("This thread is archived")).toBeVisible();
});
