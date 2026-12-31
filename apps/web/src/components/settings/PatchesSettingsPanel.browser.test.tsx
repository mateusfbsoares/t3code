import type * as Context from "effect/Context";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import "~/components/ChatView";
import { resetPatchSettings } from "~/hooks/usePatchSettings";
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

afterEach(() => {
  resetPatchSettings();
});

it("shows sidebar previews only while Ctrl is held, until turned off in Settings > Patches", async () => {
  resetPatchSettings();
  await page.viewport(1400, 900);
  const open = threadWithHistory("hover-current", 1);
  const hovered = threadWithHistory("hover-preview", 2);
  using _environment = installFakeEnvironment([open, hovered], { acceptCommands: true });
  await using app = await openApp("/settings/patches");
  const ctrlSwitch = page.getByRole("switch", { name: "Hold Ctrl for hover previews" });
  await expect.element(ctrlSwitch).toBeChecked();

  await app.router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: open.id },
  });
  const title = page.getByRole("button", { name: `Thread actions for ${open.title}` });
  await title.hover();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(document.querySelector('[data-slot="tooltip-popup"]')).toBeNull();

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
  const preview = page.getByTestId("sidebar-thread-hover-preview");
  await row.hover();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await expect.element(preview).not.toBeInTheDocument();
  expect(document.querySelector('[data-slot="tooltip-popup"]')).toBeNull();

  await userEvent.keyboard("{Control>}");
  await expect.element(preview).toBeVisible();
  await userEvent.keyboard("{/Control}");
  await expect.element(preview).not.toBeInTheDocument();
  await userEvent.keyboard("{Control>}");
  await expect.element(preview).toBeVisible();

  // Letting go inside the preview keeps it, so it can be read and typed in.
  await preview.getByTestId("composer-editor").hover();
  await userEvent.keyboard("{/Control}");
  await new Promise((resolve) => setTimeout(resolve, 50));
  await expect.element(preview).toBeVisible();

  const pathname = app.router.state.location.pathname;
  await userEvent.keyboard("{Escape}");
  await expect.element(preview).not.toBeInTheDocument();
  expect(app.router.state.location.pathname).toBe(pathname);

  await app.router.navigate({ to: "/settings/patches" });
  await ctrlSwitch.click();
  await expect.element(ctrlSwitch).not.toBeChecked();
});
