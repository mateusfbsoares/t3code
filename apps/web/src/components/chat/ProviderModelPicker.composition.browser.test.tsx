import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderModel } from "@t3tools/contracts/server";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { createPortal } from "react-dom";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { OwnerWindowContext } from "../../lib/ownerWindow";
import { act, render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { PortalContainerContext } from "../ui/portal-container";
import { ComposerEffortColumn } from "./ComposerModelEffort";
import { ProviderModelPicker } from "./ProviderModelPicker";

const instanceId = ProviderInstanceId.make("codex");

function Picker({
  keybindings = [],
  onToggleModel,
}: {
  keybindings?: ResolvedKeybindingsConfig;
  onToggleModel?: (instance: ProviderInstanceId, model: string) => void;
}) {
  const [model, setModel] = useState("original");
  return (
    <>
      <output aria-label="Selected model">{model}</output>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={deriveProviderInstanceEntries([
          {
            instanceId,
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: "2026-01-01T00:00:00.000Z",
            models: [],
            slashCommands: [],
            skills: [],
          },
        ])}
        keybindings={keybindings}
        modelOptionsByInstance={
          new Map([
            [
              instanceId,
              [
                { slug: "original", name: "Original model" },
                { slug: "target", name: "Target model" },
              ],
            ],
          ])
        }
        settingLabel="Fallback model"
        {...(onToggleModel ? { onToggleModel } : {})}
        onInstanceModelChange={(_, selected) => setModel(selected)}
      />
    </>
  );
}

it("keeps composition, modified and repeated keys out of model selection and dismissal", async () => {
  await using screen = await render(<Picker />);
  await page.getByRole("button", { name: "Fallback model: Original model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("Target");
  await expect.element(page.getByRole("option", { name: /Target model/ })).toBeVisible();

  for (const nativeEvent of [
    { isComposing: true },
    { keyCode: 229 },
    { ctrlKey: true },
    { repeat: true },
  ]) {
    for (const key of ["Enter", "Escape"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        ...nativeEvent,
        bubbles: true,
        cancelable: true,
      });
      await act(() => search.element().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
      await expect.element(search).toBeVisible();
      await expect
        .element(screen.getByRole("status", { name: "Selected model" }))
        .toHaveTextContent("original");
    }
  }

  await userEvent.keyboard("{Enter}");
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("target");
  await page.getByRole("button", { name: "Fallback model: Target model" }).click();
  await expect.element(search).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
});

it("toggles the highlighted model with Shift+Enter", async () => {
  const onToggleModel = vi.fn();
  await using _screen = await render(<Picker onToggleModel={onToggleModel} />);
  await page.getByRole("button", { name: "Fallback model: Original model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("Target");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  expect(onToggleModel).toHaveBeenCalledExactlyOnceWith(instanceId, "target");
  await expect.element(search).toBeVisible();
});

it("moves through the models with Ctrl+Shift+J and Ctrl+Shift+K", async () => {
  await using screen = await render(<Picker />);
  await page.getByRole("button", { name: "Fallback model: Original model" }).click();
  const target = page.getByRole("option", { name: /Target model/ });
  await expect.element(target).toBeVisible();

  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}");
  await expect.element(target).toHaveAttribute("data-highlighted");
  await userEvent.keyboard("{Control>}{Shift>}K{/Shift}{/Control}");
  await expect.element(target).not.toHaveAttribute("data-highlighted");
  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}{Enter}");
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("target");
});

const dockedModels: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "original",
    name: "Original model",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoning_effort",
          label: "Effort",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
      ],
    }),
  },
  {
    slug: "target",
    name: "Target model",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoning_effort",
          label: "Effort",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
      ],
    }),
  },
];

function DockedPicker() {
  const [model, setModel] = useState("original");
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const effort = options.find((option) => option.id === "reasoning_effort")?.value ?? "medium";
  return (
    <>
      <output aria-label="Selected model">{model}</output>
      <output aria-label="Selected effort">{String(effort)}</output>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={deriveProviderInstanceEntries([
          {
            instanceId,
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: "2026-01-01T00:00:00.000Z",
            models: dockedModels,
            slashCommands: [],
            skills: [],
          },
        ])}
        keybindings={[]}
        modelOptionsByInstance={new Map([[instanceId, dockedModels]])}
        triggerLabel="Choose model"
        onInstanceModelChange={(_, selected) => setModel(selected)}
        effortColumn={
          <ComposerEffortColumn
            traits={{
              provider: ProviderDriverKind.make("codex"),
              instanceId,
              models: dockedModels,
              model,
              modelOptions: options,
              onModelOptionsChange: (next) => setOptions(next ?? []),
            }}
          />
        }
      />
    </>
  );
}

it("moves between models and effort with Ctrl+Shift+H/J/K/L and closes on Enter in effort", async () => {
  await using screen = await render(<DockedPicker />);
  await page.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toBeVisible();

  // Enter on a model selects it without closing the docked picker.
  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}{Enter}");
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("target");
  await expect.element(search).toBeVisible();
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();

  // Ctrl+Shift+H returns focus to the model list; Ctrl+Shift+L moves back to effort.
  await userEvent.keyboard("{Control>}{Shift>}H{/Shift}{/Control}");
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{Control>}{Shift>}L{/Shift}{/Control}");
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();

  // Ctrl+Shift+J/K move through effort levels, and Enter picks the level and closes the picker.
  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}");
  await expect.element(page.getByRole("radio", { name: "High" })).toHaveFocus();
  await userEvent.keyboard("{Control>}{Shift>}K{/Shift}{/Control}");
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}{Enter}");

  await expect
    .element(screen.getByRole("status", { name: "Selected effort" }))
    .toHaveTextContent("high");
  await expect.element(search).not.toBeInTheDocument();
});

it("locks background scroll on the owning pop-out window instead of the main window", async () => {
  const popout = window.open("about:blank", "", "popup,width=640,height=480");
  if (popout === null) throw new Error("expected pop-out window to open");
  using _popout = { [Symbol.dispose]: () => popout.close() };

  await using _screen = await render(
    createPortal(
      <OwnerWindowContext value={popout}>
        <PortalContainerContext value={popout.document.body}>
          <Picker />
        </PortalContainerContext>
      </OwnerWindowContext>,
      popout.document.body,
    ),
  );

  const trigger = popout.document.querySelector<HTMLButtonElement>(
    'button[aria-label="Fallback model: Original model"]',
  );
  if (trigger === null) throw new Error("expected model picker trigger in pop-out");
  await act(() => trigger.click());
  const pickerContent = await vi.waitFor(() => {
    const node = popout.document.querySelector<HTMLElement>("[data-model-picker-content]");
    expect(node).not.toBeNull();
    return node!;
  });

  const PopoutWheelEvent = (popout as typeof window).WheelEvent;
  const wheel = (target: EventTarget, Wheel: typeof WheelEvent = PopoutWheelEvent) => {
    const event = new Wheel("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  expect(wheel(popout.document.body)).toBe(true);
  expect(popout.document.body.style.overflow).toBe("hidden");
  expect(wheel(pickerContent)).toBe(false);
  expect(wheel(document.body, WheelEvent)).toBe(false);
  expect(document.body.style.overflow).not.toBe("hidden");

  await act(() => trigger.click());
  await vi.waitFor(() =>
    expect(popout.document.querySelector("[data-model-picker-content]")).toBeNull(),
  );
  expect(wheel(popout.document.body)).toBe(false);
  expect(popout.document.body.style.overflow).toBe("");
});
