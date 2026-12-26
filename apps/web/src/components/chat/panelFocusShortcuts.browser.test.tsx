import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  compileResolvedKeybindingsConfig,
  mergeWithDefaultKeybindings,
} from "@t3tools/shared/keybindings";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { useChatShortcuts, type ChatShortcutCommands } from "./useChatShortcuts";

// The official server sends every saved rule, its own Ctrl+Tab thread rules included, because the
// patched defaults differ from its own. They come after the defaults they override.
const keybindings = mergeWithDefaultKeybindings(
  compileResolvedKeybindingsConfig([
    { key: "mod+shift+[", command: "thread.previous" },
    { key: "mod+shift+]", command: "thread.next" },
    { key: "ctrl+tab", command: "thread.next", when: "isDesktop" },
    { key: "ctrl+shift+tab", command: "thread.previous", when: "isDesktop" },
  ]),
);

function Harness(props: {
  readonly commands: ChatShortcutCommands;
  readonly isDesktop?: boolean;
  readonly sidebarOpen?: boolean;
}) {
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
      <div data-slot="sidebar" data-state={props.sidebarOpen === false ? "collapsed" : "expanded"}>
        <nav data-app-sidebar="" />
      </div>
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

it("routes focusMain, rightPanel.focus, and Ctrl+Tab by where focus is", async () => {
  const ran: string[] = [];
  const commands: ChatShortcutCommands = {
    "chat.focusMain": () => void ran.push("focusMain"),
    "rightPanel.focus": () => void ran.push("focusRightPanel"),
    "rightPanel.nextTab": () => void ran.push("nextTab"),
    "rightPanel.previousTab": () => void ran.push("previousTab"),
    "thread.next": () => void ran.push("nextThread"),
    "thread.previous": () => void ran.push("previousThread"),
  };

  await using _screen = await render(<Harness commands={commands} />);

  const mainInput = page.getByRole("textbox", { name: "Main composer" });
  const sideInput = page.getByRole("textbox", { name: "Side composer" });

  // From the main chat, Ctrl+Tab moves between threads.
  await mainInput.click();
  await userEvent.keyboard("{Control>}{Tab}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}{Tab}{/Shift}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}l{/Shift}{/Control}");
  // From the right panel, it moves between the panel's tabs.
  await sideInput.click();
  await userEvent.keyboard("{Control>}{Tab}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}{Tab}{/Shift}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}h{/Shift}{/Control}");

  expect(ran).toEqual([
    "nextThread",
    "previousThread",
    "focusRightPanel",
    "nextTab",
    "previousTab",
    "focusMain",
  ]);
});

it("moves between threads with Ctrl+Tab only while the thread list shows", async () => {
  const ran: string[] = [];
  const commands: ChatShortcutCommands = {
    "rightPanel.nextTab": () => void ran.push("nextTab"),
    "rightPanel.previousTab": () => void ran.push("previousTab"),
    "thread.next": () => void ran.push("nextThread"),
    "thread.previous": () => void ran.push("previousThread"),
  };

  await using _screen = await render(<Harness commands={commands} sidebarOpen={false} />);

  await page.getByRole("textbox", { name: "Main composer" }).click();
  await userEvent.keyboard("{Control>}{Tab}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}{Tab}{/Shift}{/Control}");
  // The side chat still cycles the panel's tabs.
  await page.getByRole("textbox", { name: "Side composer" }).click();
  await userEvent.keyboard("{Control>}{Tab}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}{Tab}{/Shift}{/Control}");

  expect(ran).toEqual(["nextTab", "previousTab"]);
});
