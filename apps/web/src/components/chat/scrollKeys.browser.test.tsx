import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { compileResolvedKeybindingsConfig, DEFAULT_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { useChatShortcuts, type ChatShortcutCommands } from "./useChatShortcuts";

const keybindings = compileResolvedKeybindingsConfig(
  DEFAULT_KEYBINDINGS.filter(
    (rule) =>
      rule.command === "thread.scrollDown" ||
      rule.command === "thread.scrollUp" ||
      rule.command === "preview.toggle" ||
      rule.command === "pullRequest.copyNumber",
  ),
);

function Harness(props: {
  readonly main: ChatShortcutCommands;
  readonly side: ChatShortcutCommands;
  readonly modelPickerOpen: () => boolean;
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
    modelPickerOpen: props.modelPickerOpen(),
    usagePageOpen: false,
    isDesktop: true,
    isWeb: false,
    isMac: false,
  });
  const shared = {
    enabled: true,
    keybindings,
    scriptKeybindings: [],
    getShortcutContext,
    threadFindActive: false,
    threadFindKey: null,
    composerRef: { current: null },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    fallback: () => undefined,
  };
  useChatShortcuts({
    ...shared,
    embedded: false,
    composerElement: mainComposer,
    commands: props.main,
  });
  useChatShortcuts({
    ...shared,
    embedded: true,
    composerElement: sideComposer,
    commands: props.side,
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

const recorder = (ran: string[], chat: string): ChatShortcutCommands => ({
  "thread.scrollDown": () => void ran.push(`${chat} down`),
  "thread.scrollUp": () => void ran.push(`${chat} up`),
  "preview.toggle": () => void ran.push(`${chat} preview`),
  "pullRequest.copyNumber": () => void ran.push(`${chat} copy PR`),
});

it("scrolls the chat that has focus, unless the model picker is open", async () => {
  const ran: string[] = [];
  let modelPickerOpen = false;
  await render(
    <Harness
      main={recorder(ran, "main")}
      side={recorder(ran, "side")}
      modelPickerOpen={() => modelPickerOpen}
    />,
  );

  await page.getByRole("textbox", { name: "Main composer" }).click();
  await userEvent.keyboard("{Control>}{Shift>}j{/Shift}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}k{/Shift}{/Control}");
  await page.getByRole("textbox", { name: "Side composer" }).click();
  await userEvent.keyboard("{Control>}{Shift>}j{/Shift}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}k{/Shift}{/Control}");
  expect(ran).toEqual(["main down", "main up", "side down", "side up"]);

  // Model Picker Motions moves through the model list with these keys.
  modelPickerOpen = true;
  ran.length = 0;
  await page.getByRole("textbox", { name: "Main composer" }).click();
  await userEvent.keyboard("{Control>}{Shift>}j{/Shift}{/Control}");
  expect(ran).not.toContain("main down");
});
