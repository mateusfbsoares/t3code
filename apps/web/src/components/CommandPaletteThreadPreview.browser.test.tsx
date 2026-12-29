import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import "~/components/ChatView";
import { openCommandPalette } from "~/commandPaletteBus";
import {
  answerRpc,
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  PROJECT_ID,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("names the thread at once and then shows the sidebar preview's conversation and composer", async () => {
  await page.viewport(1400, 900);
  const open = threadWithHistory("palette-open", 1);
  const other = threadWithHistory("palette-other", 3);
  using _environment = installFakeEnvironment([open, other], { acceptCommands: true });
  await using app = await openApp(`/${ENVIRONMENT_ID}/${open.id}`);
  await expect.element(page.getByText(`Answer 0 for ${open.id}.`)).toBeVisible();

  openCommandPalette({ query: other.title });
  const preview = page.getByTestId("command-palette-thread-preview");
  await vi.waitFor(() => {
    const title = document.querySelector('[data-testid="command-palette-preview-title"]');
    expect(title?.textContent).toContain(other.title);
    expect(preview.element().querySelector('[data-testid="composer-editor"]')).toBeNull();
  });
  await expect.element(preview.getByText(`Answer 2 for ${other.id}.`)).toBeVisible();
  expect(preview.element().querySelector("[data-side-chat-pane] code")?.textContent).toBe(
    "Sidebar.tsx",
  );
  // Previewing leaves the search box ready to type in.
  expect(document.activeElement?.getAttribute("role")).toBe("combobox");

  await preview.getByTestId("composer-editor").click();
  await userEvent.keyboard("Reply from the palette");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        threadId: other.id,
        type: "message.dispatch",
        text: "Reply from the palette",
      }),
    ),
  );
  expect(app.router.state.location.pathname).toContain(open.id);
});

it("starts on the message a search matched and highlights it", async () => {
  await page.viewport(1400, 900);
  const open = threadWithHistory("palette-open", 1);
  const other = threadWithHistory("palette-found", 14);
  using _environment = installFakeEnvironment([open, other], { threadFind: true });
  const messageId = MessageId.make(`${other.id}-assistant-3`);
  using _search = answerRpc(ORCHESTRATION_V2_WS_METHODS.searchThreads, () =>
    Effect.succeed({
      matches: [
        {
          threadId: other.id,
          projectId: PROJECT_ID,
          source: "assistant",
          snippet: `Answer 3 for ${other.id}.`,
          messageCreatedAt: null,
          quality: 1.25,
          messageId,
        },
      ],
    }),
  );
  using _find = answerRpc(ORCHESTRATION_V2_WS_METHODS.searchThread, () =>
    Effect.succeed({
      snapshotSequence: 1,
      totalMatches: 1,
      activeIndex: 0,
      match: { entryId: messageId, runId: `${other.id}-run-3`, occurrence: 0 },
    }),
  );
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${open.id}`);
  openCommandPalette({});
  await userEvent.fill(page.getByRole("combobox"), "Answer 3 for");
  const row = page.getByRole("option", { name: new RegExp(other.title) });
  await row.hover();
  const preview = page.getByTestId("command-palette-thread-preview");
  await expect.element(preview.getByText(`Answer 3 for ${other.id}.`)).toBeInViewport();
  await vi.waitFor(() => expect(CSS.highlights.size).toBeGreaterThan(0));
  expect(document.querySelector("[data-thread-find-bar]")).toBeNull();
});
