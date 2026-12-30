import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ASSISTANT_CITATION_MAX_TEXT_LENGTH } from "@t3tools/contracts/assistantCitations";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its first transform out of the timeout.
import "~/components/ChatView";
import { readComposerDraftPrompt } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

// The socket is the only fake layer besides the microphone.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

// Which editor each recording starts in.
const recording = vi.hoisted(() => ({ owners: [] as string[], stopped: [] as string[] }));
vi.mock(import("~/speech/useEnvironmentSpeechInput"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentSpeechInput: (input) => ({
      ...actual.useEnvironmentSpeechInput(input),
      available: true,
      transcriptionEnvironmentLabel: "This computer",
      start: async () => void recording.owners.push(input.ownerKey),
      bindRecording: () => ({
        stop: async () => void recording.stopped.push(input.ownerKey),
        cancel: () => {},
      }),
    }),
  };
});

async function openThread(thread: FakeThread, settings: Partial<ClientSettings> = {}) {
  recording.owners = [];
  recording.stopped = [];
  const environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    ...settings,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  // AppRoot brings its own router.
  const app = await render(<AppRoot router={router} />, { router: false });
  return {
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      environment[Symbol.dispose]();
    },
  };
}

function highlight(node: Node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  getSelection()!.removeAllRanges();
  getSelection()!.addRange(range);
}

const pressDictation = () => userEvent.keyboard("{Control>}{Shift>}d{/Shift}{/Control}");

const isCitationComment = (owner: string) => owner.startsWith('["citation"');
const commentBox = () => page.getByRole("textbox", { name: "Comment on selected text" });

it("the dictation shortcut opens the comment on the highlighted reply and records there", async () => {
  const thread = threadWithHistory("thread-dictate-cite", 1);
  await using _app = await openThread(thread);
  const answer = page.getByText(`Answer 0 for ${thread.id}.`);
  await expect.element(answer).toBeVisible();
  await userEvent.click(page.getByTestId("composer-editor"));
  await cdp().send("Input.insertText", { text: "About this:" });

  highlight(answer.element());
  await pressDictation();

  await expect.element(commentBox()).toHaveFocus();
  await vi.waitFor(() => expect(recording.owners).toHaveLength(1));
  expect(recording.owners[0]).toSatisfy(isCitationComment);
  expect(readComposerDraftPrompt(scopeThreadRef(ENVIRONMENT_ID, thread.id))).toMatch(
    /^About this: \S.*Answer/,
  );
  expect(getSelection()!.toString()).toBe("");

  await userEvent.keyboard("{Escape}");
  await expect.element(commentBox()).not.toBeInTheDocument();
  expect(readComposerDraftPrompt(scopeThreadRef(ENVIRONMENT_ID, thread.id))).toBe("About this:");

  // The highlight is used up, so dictating again goes to the composer.
  await pressDictation();
  await vi.waitFor(() => expect(recording.owners).toHaveLength(2));
  expect(recording.owners[1]).not.toSatisfy(isCitationComment);
});

it("releasing a held shortcut finishes the recording in the comment", async () => {
  const thread = threadWithHistory("thread-dictate-hold", 1);
  await using _app = await openThread(thread, { voiceShortcutMode: "hold" });
  const answer = page.getByText(`Answer 0 for ${thread.id}.`);
  await expect.element(answer).toBeVisible();

  highlight(answer.element());
  await userEvent.keyboard("{Control>}{Shift>}{d>}");
  await vi.waitFor(() => expect(recording.owners).toHaveLength(1));
  expect(recording.stopped).toEqual([]);
  await userEvent.keyboard("{/d}{/Shift}{/Control}");
  await vi.waitFor(() => expect(recording.stopped).toEqual(recording.owners));
  expect(recording.stopped[0]).toSatisfy(isCitationComment);
});

it("dictation still starts, without a citation, when the highlight is too long", async () => {
  const thread = threadWithHistory("thread-dictate-long", 1);
  const long = "word ".repeat(ASSISTANT_CITATION_MAX_TEXT_LENGTH / 5 + 10).trim();
  const items = thread.items!.map((item) =>
    item.type === "assistant_message" ? { ...item, text: long } : item,
  );
  await using _app = await openThread({ ...thread, items });
  await expect.element(page.getByText(/^word word/).first()).toBeInTheDocument();

  highlight(document.querySelector("[data-assistant-citation-source] p")!);
  await pressDictation();

  await vi.waitFor(() => expect(recording.owners).toHaveLength(1));
  expect(recording.owners[0]).not.toSatisfy(isCitationComment);
  await expect.element(commentBox()).not.toBeInTheDocument();
  await expect.element(page.getByText("Selection is too long to cite").first()).toBeVisible();
});
