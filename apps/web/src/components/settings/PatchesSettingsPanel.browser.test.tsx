import type * as Context from "effect/Context";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import "~/components/ChatView";
import { resetPatchSettings, updatePatchSettings } from "~/hooks/usePatchSettings";
import {
  ENVIRONMENT_ID,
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

vi.mock(import("../sidebar/threadSummaryStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadTitleHistory: (_environmentId, threadId) =>
    threadId === "hover-current" ? ["Earlier hover title", "Original hover title"] : [],
}));

afterEach(() => {
  resetPatchSettings();
});

it("toggles previous titles and the sidebar hover preview top section from Settings > Patches", async () => {
  await page.viewport(1400, 900);
  const open = threadWithHistory("hover-current", 1);
  const hovered = threadWithHistory("hover-preview", 2);
  using _environment = installFakeEnvironment([open, hovered], { acceptCommands: true });
  await using app = await openApp("/settings/patches");

  const previousTitlesSwitch = page.getByRole("switch", { name: "Previous thread titles" });
  const previewDetailsSwitch = page.getByRole("switch", {
    name: "Sidebar hover preview details",
  });
  await expect.element(previousTitlesSwitch).toBeChecked();
  await expect.element(previewDetailsSwitch).toBeChecked();

  // Disable previous thread titles via the Patches settings page.
  await previousTitlesSwitch.click();
  await expect.element(previousTitlesSwitch).not.toBeChecked();

  await app.router.navigate({ to: "/$environmentId/$threadId", params: { environmentId: ENVIRONMENT_ID, threadId: open.id } });
  const headerTitle = page.getByRole("button", { name: `Thread actions for ${open.title}` });
  await headerTitle.hover();
  await expect.element(page.getByText("Earlier hover title")).not.toBeInTheDocument();
  updatePatchSettings({ showPreviousThreadTitles: true });
  await expect.element(page.getByText("Earlier hover title")).toBeVisible();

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
  await expect.element(details).toBeVisible();

  // Disable the top details section completely; the conversation and composer remain visible.
  updatePatchSettings({ showThreadPreviewDetails: false });
  await expect.element(details).not.toBeInTheDocument();
  await expect.element(preview.getByText(`${hovered.id}: question 1`)).toBeVisible();
  await expect.element(preview.getByTestId("composer-editor")).toBeVisible();
});
