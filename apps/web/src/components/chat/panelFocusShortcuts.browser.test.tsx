import { ThreadId } from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig, DEFAULT_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { useChatShortcuts, type ChatShortcutCommands } from "./useChatShortcuts";

const keybindings = compileResolvedKeybindingsConfig(
  DEFAULT_KEYBINDINGS.filter(
    (rule) =>
      rule.command === "chat.focusMain" ||
      rule.command === "rightPanel.focus" ||
      rule.command === "rightPanel.nextTab" ||
      rule.command === "rightPanel.previousTab",
  ),
);

function Harness(props: { readonly commands: ChatShortcutCommands; readonly isDesktop?: boolean }) {
  const [mainComposer, setMainComposer] = useState<HTMLDivElement | null>(null);
  const [sideComposer, setSideComposer] = useState<HTMLDivElement | null>(null);
  const getShortcutContext = () => ({
    terminalFocus: false,
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    rightPanelOpen: true,
    editableFocus: true,
    composerFocus: true,
    composerEmpty: true,
    draftThreadRoute: false,
    turnRunning: false,
    modelPickerOpen: false,
    usagePageOpen: false,
    isDesktop: props.isDesktop ?? true,
    isWeb: false,
    isMac: false,
  });

  useChatShortcuts({
    enabled: true,
    embedded: false,
    composerElement: mainComposer,
    keybindings,
    scriptKeybindings: [],
    getShortcutContext,
    threadFindActive: false,
    threadFindKey: null,
    composerRef: { current: null },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: props.commands,
    fallback: () => undefined,
  });

  useChatShortcuts({
    enabled: true,
    embedded: true,
    composerElement: sideComposer,
    keybindings,
    scriptKeybindings: [],
    getShortcutContext,
    threadFindActive: false,
    threadFindKey: null,
    composerRef: { current: null },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: {},
    fallback: () => undefined,
  });

  return (
    <div>
      <div ref={setMainComposer}>
        <textarea aria-label="Main composer" />
      </div>
      <div data-side-chat-pane={ThreadId.make("side-1")}>
        <div ref={setSideComposer}>
          <textarea aria-label="Side composer" />
        </div>
      </div>
    </div>
  );
}

it("routes focusMain, rightPanel.focus, and panel tab cycling from both main and side chat", async () => {
  const ran: string[] = [];
  const commands: ChatShortcutCommands = {
    "chat.focusMain": () => void ran.push("focusMain"),
    "rightPanel.focus": () => void ran.push("focusRightPanel"),
    "rightPanel.nextTab": () => void ran.push("nextTab"),
    "rightPanel.previousTab": () => void ran.push("previousTab"),
  };

  await render(<Harness commands={commands} />);

  const mainInput = page.getByRole("textbox", { name: "Main composer" });
  const sideInput = page.getByRole("textbox", { name: "Side composer" });

  await mainInput.click();
  await userEvent.keyboard("{Control>}{Shift>}l{/Shift}{/Control}");
  await userEvent.keyboard("{Control>}{Tab}{/Control}");
  await sideInput.click();
  await userEvent.keyboard("{Control>}{Shift>}h{/Shift}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}{Tab}{/Shift}{/Control}");

  expect(ran).toEqual(["focusRightPanel", "nextTab", "focusMain", "previousTab"]);
});
