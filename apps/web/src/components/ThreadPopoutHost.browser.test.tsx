import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its transform out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { readSavedThreadPopouts } from "~/savedThreadPopouts";
import { closeThreadPopout, openThreadPopout, threadPopoutWindow } from "~/threadPopoutStore";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const loadChat = () => import("./threadPopoutChat");

async function openApp() {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    threadPopoutWindowsEnabled: true,
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  // AppRoot brings its own router.
  return render(<AppRoot router={router} />, { router: false });
}

it("reopens every thread window that was open when the app closed", async () => {
  const threads = [threadWithHistory("popout-a", 1), threadWithHistory("popout-b", 1)];
  const refs = threads.map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _environment = installFakeEnvironment(threads);
  {
    await using _app = await openApp();
    for (const ref of refs) expect(await openThreadPopout(ref, loadChat)).toBe(true);
  }
  for (const ref of refs) expect(threadPopoutWindow(ref)).toBeUndefined();

  await using _app = await openApp();
  for (const [index, ref] of refs.entries()) {
    await vi.waitFor(
      () =>
        expect(threadPopoutWindow(ref)?.document.body.textContent).toContain(
          `Answer 0 for ${threads[index]!.id}.`,
        ),
      { timeout: 5_000 },
    );
  }
  for (const ref of refs) closeThreadPopout(ref);
  await vi.waitFor(() => expect(readSavedThreadPopouts()).toEqual([]), { timeout: 3_000 });
});

it("forgets a thread window closed while the app stays open", async () => {
  const thread = threadWithHistory("popout-closed", 1);
  const ref = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp();
  expect(await openThreadPopout(ref, loadChat)).toBe(true);
  expect(readSavedThreadPopouts()).toMatchObject([{ threadRef: ref }]);

  closeThreadPopout(ref);

  // Quitting closes the windows too, so the list keeps them while this page may be closing.
  expect(readSavedThreadPopouts()).toMatchObject([{ threadRef: ref }]);
  await vi.waitFor(() => expect(readSavedThreadPopouts()).toEqual([]), { timeout: 3_000 });
});

it("forgets a saved window whose thread no longer exists", async () => {
  const thread = threadWithHistory("popout-deleted", 1);
  const ref = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([threadWithHistory("popout-other", 1)]);
  localStorage.setItem(
    "t3code:thread-popouts:v1",
    JSON.stringify([{ threadRef: ref, width: 900, height: 700, maximized: false }]),
  );
  await using _app = await openApp();

  await vi.waitFor(() => expect(readSavedThreadPopouts()).toEqual([]), { timeout: 5_000 });
  expect(threadPopoutWindow(ref)).toBeUndefined();
});
