import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { createRef, StrictMode, useState } from "react";
import { beforeEach, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import {
  ComposerPromptEditorTiptap as ComposerPromptEditor,
  type ComposerPromptEditorHandle,
} from "./ComposerPromptEditorTiptap";

const STORAGE_KEY = "t3code:open-citation-comments:v1";
const prompt = `See ${serializeAssistantCitation({
  version: 1,
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
  messageId: MessageId.make("source"),
  text: "hello",
  start: 0,
  end: 5,
  prefix: "",
  suffix: "",
  comment: "saved",
})} `;

function Composer({ editorRef }: { editorRef: React.RefObject<ComposerPromptEditorHandle | null> }) {
  const [value, setValue] = useState(prompt);
  return (
    <>
      <output data-prompt={value} />
      <ComposerPromptEditor
        draftKey="thread"
        editorRef={editorRef}
        value={value}
        cursor={0}
        contextRecords={new Map()}
        skills={[]}
        disabled={false}
        placeholder=""
        onChange={setValue}
        onPaste={() => {}}
      />
    </>
  );
}

beforeEach(() => window.localStorage.removeItem(STORAGE_KEY));

const comment = () => page.getByLabelText("Comment on selected text");

/** What a reload leaves behind after pagehide, without any React unmount having run. */
async function typeThenReload(text: string) {
  const editorRef = createRef<ComposerPromptEditorHandle>();
  const first = await render(<Composer editorRef={editorRef} />);
  await page.getByRole("button", { name: "Edit citation comment" }).click();
  await expect.element(comment()).toHaveFocus();
  if (text) await userEvent.keyboard(text);
  window.dispatchEvent(new Event("pagehide"));
  const left = window.localStorage.getItem(STORAGE_KEY);
  await first.unmount();
  window.localStorage.setItem(STORAGE_KEY, left!);
}

it("reopens the comment with its unsaved text after a reload, and saves it", async () => {
  await typeThenReload(" and more");

  await using screen = await render(<Composer editorRef={createRef()} />);
  await expect.element(comment()).toHaveValue("saved and more");
  await expect.element(comment()).toHaveFocus();
  await userEvent.keyboard("!{Enter}");

  await expect.element(comment()).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status"))
    .toHaveAttribute("data-prompt", expect.stringContaining("comment=saved+and+more%21"));
  expect(window.localStorage.getItem(STORAGE_KEY)).toBe("{}");
});

it("saves the restored text when the comment is closed without further typing", async () => {
  await typeThenReload(" and more");

  await using screen = await render(<Composer editorRef={createRef()} />);
  await expect.element(comment()).toHaveValue("saved and more");
  await act(async () => userEvent.click(document.body, { position: { x: 1, y: 1 } }));

  await expect.element(comment()).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status"))
    .toHaveAttribute("data-prompt", expect.stringContaining("comment=saved+and+more"));
});

it("keeps the restored comment through a remount of its effects", async () => {
  await typeThenReload(" and more");

  await using _screen = await render(
    <StrictMode>
      <Composer editorRef={createRef()} />
    </StrictMode>,
  );
  await expect.element(comment()).toHaveValue("saved and more");
});

it("still removes a just-added citation on Cancel after a reload", async () => {
  await typeThenReload("");
  const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
  stored.thread.removeOnCancel = { before: false, after: true };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));

  await using screen = await render(<Composer editorRef={createRef()} />);
  await expect.element(comment()).toHaveFocus();
  await page.getByRole("button", { name: "Cancel" }).click();

  await expect.element(screen.getByRole("status")).toHaveAttribute("data-prompt", "See ");
  expect(window.localStorage.getItem(STORAGE_KEY)).toBe("{}");
});

it("stays closed after a comment the user closed", async () => {
  const first = await render(<Composer editorRef={createRef()} />);
  await page.getByRole("button", { name: "Edit citation comment" }).click();
  await expect.element(comment()).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(comment()).not.toBeInTheDocument();
  await first.unmount();

  await using _screen = await render(<Composer editorRef={createRef()} />);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await expect.element(comment()).not.toBeInTheDocument();
});
