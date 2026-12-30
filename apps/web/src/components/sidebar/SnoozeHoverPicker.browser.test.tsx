import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SnoozeHoverPicker } from "./SnoozeHoverPicker";

it("opens snooze presets on hover and changes snooze without activating the parent row", async () => {
  const onParentClick = vi.fn();
  const onSnooze = vi.fn();
  const onUnsnooze = vi.fn();

  await using screen = await render(
    <div role="button" aria-label="Row" tabIndex={0} onClick={onParentClick} className="p-4">
      <SnoozeHoverPicker
        snoozedUntil={INDEFINITE_SNOOZE_UNTIL}
        environmentId={EnvironmentId.make("local")}
        timestampFormat="24-hour"
        onSnooze={onSnooze}
        onUnsnooze={onUnsnooze}
      >
        <span>∞ left</span>
      </SnoozeHoverPicker>
    </div>,
  );

  await screen.getByRole("button", { name: "Change snooze duration" }).hover();
  const picker = page.getByTestId("snooze-hover-picker");
  await expect.element(picker).toBeVisible();
  await expect.element(picker.getByRole("menuitem", { name: "Indefinitely" })).toBeVisible();
  await expect.element(picker.getByRole("menuitem", { name: "Wake now" })).toBeVisible();

  await picker.getByRole("menuitem", { name: /1 hour|Later today|Tomorrow/i }).first().click();
  expect(onSnooze).toHaveBeenCalledTimes(1);
  expect(onSnooze.mock.calls[0]?.[0]?.snoozedUntil).toEqual(expect.any(String));
  expect(onParentClick).not.toHaveBeenCalled();
  await expect.element(picker).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Change snooze duration" }).hover();
  await expect.element(picker).toBeVisible();
  await picker.getByRole("menuitem", { name: "Wake now" }).click();
  expect(onUnsnooze).toHaveBeenCalledTimes(1);
  expect(onParentClick).not.toHaveBeenCalled();
});
