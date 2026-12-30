import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { resetPatchSettings } from "~/hooks/usePatchSettings";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "~/components/ui/preview-card";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { useState } from "react";
import { render } from "../../test/render";
import { useHoverPreviewGate } from "./hoverModals";

function GatedCard({ onDismiss }: { onDismiss?: () => void }) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;
  const gate = useHoverPreviewGate(open);
  return (
    <PreviewCard
      open={open}
      onOpenChange={setHovered}
      onDismiss={() => {
        setHovered(false);
        setPinned(false);
        onDismiss?.();
      }}
    >
      <PreviewCardTrigger render={<button type="button">Row</button>} />
      <PreviewCardPopup
        side="right"
        shown={gate.allowed || pinned}
        onPointerEnter={() => {
          setHovered(true);
          gate.onPopupEnter();
        }}
        onPointerLeave={gate.onPopupLeave}
      >
        <button type="button" onClick={() => setPinned(true)}>
          Pin card
        </button>
      </PreviewCardPopup>
    </PreviewCard>
  );
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 60));

beforeEach(() => {
  resetPatchSettings();
});
afterEach(async () => {
  await userEvent.keyboard("{/Control}");
});

it("opens on Ctrl, closes on release and stays while the pointer is inside", async () => {
  await using _screen = await render(<GatedCard />);
  const card = page.getByRole("button", { name: "Pin card" });
  await page.getByRole("button", { name: "Row" }).hover();
  await pause();
  await expect.element(card).not.toBeInTheDocument();
  await userEvent.keyboard("{Control>}");
  await expect.element(card).toBeVisible();
  await userEvent.keyboard("{/Control}");
  await expect.element(card).not.toBeInTheDocument();
  await userEvent.keyboard("{Control>}");
  await card.hover();
  await userEvent.keyboard("{/Control}");
  await pause();
  await expect.element(card).toBeVisible();
});

it("does not open for a shortcut, or while typing with the pointer at rest", async () => {
  await using _screen = await render(<GatedCard />);
  const card = page.getByRole("button", { name: "Pin card" });
  await page.getByRole("button", { name: "Row" }).hover();
  await userEvent.keyboard("{Control>}");
  await expect.element(card).toBeVisible();
  await userEvent.keyboard("c");
  await expect.element(card).not.toBeInTheDocument();
  await userEvent.keyboard("{/Control}");
  await userEvent.keyboard("{Control>}");
  await pause();
  await expect.element(card).not.toBeInTheDocument();
});

it("closes every hover modal on one Escape and keeps the key from anything else", async () => {
  const onDismiss = vi.fn();
  const onEscape = vi.fn();
  await using _screen = await render(
    <>
      <GatedCard onDismiss={onDismiss} />
      <div style={{ height: 240 }} />
      <Popover>
        <PopoverTrigger openOnHover render={<button type="button">Notices</button>} />
        <PopoverPopup side="bottom">Notice list</PopoverPopup>
      </Popover>
    </>,
  );
  const listener = (event: KeyboardEvent) => {
    if (event.key === "Escape") onEscape();
  };
  window.addEventListener("keydown", listener);
  const card = page.getByRole("button", { name: "Pin card" });
  await page.getByRole("button", { name: "Row" }).hover();

  // A card still waiting for Ctrl is not on screen, so it must not swallow Escape.
  await userEvent.keyboard("{Escape}");
  expect(onEscape).toHaveBeenCalledTimes(1);

  await page.getByRole("button", { name: "Notices" }).hover();
  await expect.element(page.getByText("Notice list")).toBeVisible();
  await page.getByRole("button", { name: "Row" }).hover();
  await userEvent.keyboard("{Control>}");
  await card.click();
  await userEvent.keyboard("{/Control}");
  await page.getByRole("button", { name: "Notices" }).hover();
  await expect.element(card).toBeVisible();
  await expect.element(page.getByText("Notice list")).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect.element(card).not.toBeInTheDocument();
  await expect.element(page.getByText("Notice list")).not.toBeInTheDocument();
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(onEscape).toHaveBeenCalledTimes(1);
  window.removeEventListener("keydown", listener);
});
