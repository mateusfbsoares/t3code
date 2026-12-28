import type * as Context from "effect/Context";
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

it("toggles previous titles from Settings > Patches", async () => {
  await page.viewport(1400, 900);
  const open = threadWithHistory("hover-current", 1);
  using _environment = installFakeEnvironment([open], { acceptCommands: true });
  await using app = await openApp("/settings/patches");

  const previousTitlesSwitch = page.getByRole("switch", { name: "Previous thread titles" });
  await expect.element(previousTitlesSwitch).toBeChecked();

  // Disable previous thread titles via the Patches settings page.
  await previousTitlesSwitch.click();
  await expect.element(previousTitlesSwitch).not.toBeChecked();

  await app.router.navigate({ to: "/$environmentId/$threadId", params: { environmentId: ENVIRONMENT_ID, threadId: open.id } });
  const headerTitle = page.getByRole("button", { name: `Thread actions for ${open.title}` });
  await headerTitle.hover();
  await expect.element(page.getByText("Earlier hover title")).not.toBeInTheDocument();
  updatePatchSettings({ showPreviousThreadTitles: true });
  await expect.element(page.getByText("Earlier hover title")).toBeVisible();
});
