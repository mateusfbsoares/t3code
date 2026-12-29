import { RegistryProvider } from "@effect/atom-react";
import { formatComposerModelMention } from "@t3tools/client-runtime/composer-model-mentions";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useRef, useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { Dialog, DialogPopup } from "../ui/dialog";
import type { PromptStashEntry } from "../../promptStashStore";
import { ComposerStashMenu, stashEntrySnippet } from "./ComposerStashMenu";
import { modelMentionKey, modelMentionKeysAtom } from "./ModelMentionChip";

function Composer({
  dialog = false,
  disabled = false,
  initialOpen = true,
  entryIds = ["first", "second"],
}: {
  dialog?: boolean;
  disabled?: boolean;
  initialOpen?: boolean;
  entryIds?: readonly string[];
}) {
  const composerFormRef = useRef<HTMLFormElement>(null);
  const [entries, setEntries] = useState(
    entryIds.map((id) => ({
      id,
      createdAt: "2026-10-01T00:00:00.000Z",
      prompt: `${id} prompt`,
      attachments: [],
      droppedImageNames: [],
    })),
  );
  const [draft, setDraft] = useState("Unsent draft");
  const [open, setOpen] = useState(initialOpen);
  const [dialogOpen, setDialogOpen] = useState(dialog);
  const [answer, setAnswer] = useState<string | null>(null);
  return (
    <div
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "s") {
          event.preventDefault();
          setOpen(true);
        }
      }}
    >
      <div tabIndex={-1} role="region" aria-label="Message timeline">
        <button type="button">Fork from this response</button>
      </div>
      <form ref={composerFormRef}>
        <textarea
          aria-label="Message"
          disabled={disabled}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="button" onClick={() => setAnswer("Continue")}>
          Continue
        </button>
        <p role="status">{answer ? `Selected: ${answer}` : "Choose an answer"}</p>
      </form>
      <input aria-label="Search threads" />
      <button
        type="button"
        data-prompt-stash-badge="true"
        aria-label={`Stashed prompts: ${entries.length}. Open stash.`}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => setOpen((current) => !current)}
      >
        Open stash
      </button>
      {open && (
        <ComposerStashMenu
          composerFormRef={composerFormRef}
          entries={entries}
          stashShortcutLabel="Ctrl+S"
          onRestore={(entry) => {
            setDraft(entry.prompt);
            setEntries((current) => current.filter(({ id }) => id !== entry.id));
            setOpen(false);
          }}
          onDelete={(entry) => {
            setEntries((current) => current.filter(({ id }) => id !== entry.id));
            if (entries.length === 1) setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogPopup aria-label="Command palette">
          <input aria-label="Search commands" />
        </DialogPopup>
      </Dialog>
    </div>
  );
}

const editor = () => page.getByRole("textbox", { name: "Message" });
const stash = () => page.getByRole("list", { name: "Stashed prompts" });
const press = (keys: string) => userEvent.keyboard(keys);
const focus = (element: Element) => act(async () => (element as HTMLElement).focus());

it("restores the highlighted prompt on Enter from the stash badge while keeping drawer button Enter native", async () => {
  await using _screen = await render(<Composer initialOpen={false} />);
  const badge = page.getByRole("button", { name: /Open stash/ }).element();
  await focus(badge);
  await press("{Enter}");
  await expect.element(stash()).toBeInTheDocument();

  await press("{ArrowDown}{Enter}");
  await expect.element(editor()).toHaveValue("second prompt");
  await expect.element(stash()).not.toBeInTheDocument();

  await focus(badge);
  await press("{Enter}");
  await expect.element(stash()).toBeInTheDocument();
  await focus(page.getByRole("button", { name: "Delete stashed prompt" }).element());
  await press("{Enter}");
  await expect.element(stash()).not.toBeInTheDocument();
  await expect.element(editor()).toHaveValue("second prompt");
});

it("ignores Alt and deletes the highlighted stash entry with Mod+Shift+Backspace", async () => {
  await using _screen = await render(<Composer entryIds={["first", "second", "third"]} />);
  await focus(editor().element());

  await press("{Meta>}{Alt>}{Backspace}{/Alt}{/Meta}");
  await expect.element(stash().getByText("first prompt")).toBeVisible();
  await expect.element(stash().getByText("second prompt")).toBeVisible();

  await press("{ArrowDown}");
  let bubbledShiftBackspace = false;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Backspace") bubbledShiftBackspace = true;
  };
  window.addEventListener("keydown", onKeyDown);
  try {
    await press("{Control>}{Shift>}{Backspace}{/Shift}{/Control}");
  } finally {
    window.removeEventListener("keydown", onKeyDown);
  }
  expect(bubbledShiftBackspace).toBe(false);
  await expect.element(stash().getByText("second prompt")).not.toBeInTheDocument();

  await press("{Meta>}{Backspace}{/Meta}");
  await expect.element(stash().getByText("third prompt")).not.toBeInTheDocument();
  await expect.element(stash().getByText("first prompt")).toBeVisible();

  await press("{Control>}{Backspace}{/Control}");
  await expect.element(stash()).not.toBeInTheDocument();
});

it("keeps a stashed Arabic prompt right-to-left when it holds a tilde-fenced code block", () => {
  const snippet = stashEntrySnippet({
    id: "arabic",
    createdAt: "2026-10-01T00:00:00.000Z",
    prompt:
      "تحقق:\n~~~\nconst total = items.map(x => x.price).filter(Boolean);\nconsole.log(total)\n~~~\nهل يعمل؟",
    attachments: [],
    droppedImageNames: [],
  });
  expect(snippet.text).toMatch(/^تحقق: ~~~ const total/);
  expect(snippet.direction).toBe("rtl");
});

it("shows a listed model mention in a stashed prompt as its slug and leaves other text alone", async () => {
  const environmentId = EnvironmentId.make("stash-models");
  await using _screen = await render(
    <RegistryProvider
      initialValues={[
        [
          modelMentionKeysAtom(environmentId),
          new Set([
            modelMentionKey("codex", "gpt-6.1"),
            modelMentionKey("opencode", "anthropic/opus"),
          ]),
        ],
      ]}
    >
      <ComposerStashMenu
        environmentId={environmentId}
        composerFormRef={{ current: null }}
        entries={[
          {
            id: "models",
            createdAt: "2026-10-01T00:00:00.000Z",
            prompt: `Compare ${formatComposerModelMention("codex", "gpt-6.1")} with (${formatComposerModelMention("opencode", "anthropic/opus")}). on data model:a/b`,
            attachments: [],
            droppedImageNames: [],
          },
        ]}
        stashShortcutLabel={null}
        onRestore={() => {}}
        onDelete={() => {}}
        onClose={() => {}}
      />
    </RegistryProvider>,
  );
  await expect
    .element(stash().getByRole("button", { name: /Compare/ }))
    .toHaveTextContent("Compare gpt-6.1 with (anthropic/opus). on data model:a/b");
});

it("navigates with Ctrl+Shift+J/K, edits comments with Ctrl+Shift+M, and opens source thread", async () => {
  const environmentId = EnvironmentId.make("stash-nav-env");
  const threadId = ThreadId.make("stash-nav-thread");
  const restored: string[] = [];
  const opened: Array<{ threadId: string; environmentId: string }> = [];
  const comments: Array<{ id: string; comment: string }> = [];
  const first: PromptStashEntry = {
    id: "first",
    createdAt: "2026-10-01T00:00:00.000Z",
    prompt: "first prompt",
    sourceEnvironmentId: environmentId,
    sourceThreadId: threadId,
    sourceThreadTitle: "Old Thread Title",
    attachments: [],
    droppedImageNames: [],
  };
  const second: PromptStashEntry = {
    id: "second",
    createdAt: "2026-10-01T00:00:01.000Z",
    prompt: "second prompt",
    sourceEnvironmentId: environmentId,
    sourceThreadId: threadId,
    sourceThreadTitle: "Second Thread",
    comment: "existing note",
    attachments: [],
    droppedImageNames: [],
  };

  await using _screen = await render(
    <ComposerStashMenu
      environmentId={environmentId}
      composerFormRef={{ current: null }}
      entries={[first, second]}
      scope="thread"
      stashShortcutLabel="Ctrl+S"
      onRestore={(entry) => restored.push(entry.id)}
      onDelete={() => {}}
      onUpdateComment={(id, comment) => comments.push({ id, comment })}
      onOpenThread={(tid, eid) => opened.push({ threadId: tid, environmentId: eid })}
      onClose={() => {}}
    />,
  );

  // Clicking source thread name opens that thread.
  await page.getByRole("button", { name: "Old Thread Title" }).click();
  expect(opened).toEqual([{ threadId, environmentId }]);

  // Ctrl+Shift+J moves down to the second entry, which shows its comment in the top modal.
  await userEvent.keyboard("{Control>}{Shift>}J{/Shift}{/Control}");
  await expect.element(page.getByText("existing note")).toBeVisible();

  // Ctrl+Shift+M opens the comment editor prefilled with the existing comment; Enter saves.
  await userEvent.keyboard("{Control>}{Shift>}M{/Shift}{/Control}");
  const input = page.getByPlaceholder("Add a comment for this stash…");
  await expect.element(input).toBeVisible();
  await expect.element(input).toHaveValue("existing note");
  await userEvent.keyboard(" updated{Enter}");
  expect(comments).toEqual([{ id: "second", comment: "existing note updated" }]);

  // Ctrl+Shift+K moves back up to first, Enter restores it.
  await userEvent.keyboard("{Control>}{Shift>}K{/Shift}{/Control}");
  await userEvent.keyboard("{Enter}");
  expect(restored).toEqual(["first"]);
});
