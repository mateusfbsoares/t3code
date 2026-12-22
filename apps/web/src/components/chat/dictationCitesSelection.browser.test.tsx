import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ASSISTANT_CITATION_MAX_TEXT_LENGTH } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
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

// What the composer hands over at the moment recording starts.
type Draft = { text: string; selection: { start: number; end: number } };
const recording = vi.hoisted(() => ({ drafts: [] as unknown[] }));
vi.mock(import("~/speech/useEnvironmentSpeechInput"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentSpeechInput: (input) => ({
      ...actual.useEnvironmentSpeechInput(input),
      available: true,
      start: async () => void recording.drafts.push(input.readDraft()),
    }),
  };
});

async function openThread(thread: FakeThread) {
  recording.drafts = [];
  const environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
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

it("the dictation shortcut cites the highlighted reply before what is dictated", async () => {
  const thread = threadWithHistory("thread-dictate-cite", 1);
  await using _app = await openThread(thread);
  const answer = page.getByText(`Answer 0 for ${thread.id}.`);
  await expect.element(answer).toBeVisible();
  await userEvent.click(page.getByTestId("composer-editor"));
  await cdp().send("Input.insertText", { text: "About this:" });

  highlight(answer.element());
  await pressDictation();

  await vi.waitFor(() => expect(recording.drafts).toHaveLength(1));
  const draft = recording.drafts[0] as Draft;
  expect(draft.text).toMatch(/^About this: \S/);
  expect(draft.text).toContain("Answer");
  // The transcript goes after the citation.
  expect(draft.selection).toEqual({ start: draft.text.length, end: draft.text.length });
  expect(readComposerDraftPrompt(scopeThreadRef(ENVIRONMENT_ID, thread.id))).toBe(draft.text);
  expect(getSelection()!.toString()).toBe("");
  await expect
    .element(page.getByRole("textbox", { name: "Comment on selected text" }))
    .not.toBeInTheDocument();

  // The highlight is used up, so dictating again cites nothing more.
  await pressDictation();
  await vi.waitFor(() => expect(recording.drafts).toHaveLength(2));
  expect((recording.drafts[1] as Draft).text).toBe(draft.text);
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

  await vi.waitFor(() => expect(recording.drafts).toHaveLength(1));
  expect((recording.drafts[0] as Draft).text).toBe("");
  await expect.element(page.getByText("Selection is too long to cite").first()).toBeVisible();
});
