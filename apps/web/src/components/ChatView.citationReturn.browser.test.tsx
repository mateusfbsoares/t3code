import "~/index.css";

import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its transform out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { assistantCitationNavigation } from "~/lib/assistantCitationNavigation";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("returning to a thread opened through a quote is already at the quote and highlights it", async () => {
  await page.viewport(1400, 900);
  const quoted = threadWithHistory("quote-source", 40);
  const other = threadWithHistory("quote-other", 1);
  using _environment = installFakeEnvironment([quoted, other]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${other.id}`] }),
  );
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; display: flex; flex-direction: column;";
  await using _app = await render(<AppRoot router={router} />, {
    container,
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText("Answer 0 for quote-other.")).toBeVisible();
  const text = "Answer 20 for quote-source.";
  const cited = quoted.items.find(
    (item) => item.type === "assistant_message" && item.text.includes(text),
  );
  if (cited?.type !== "assistant_message") throw new Error("expected the quoted answer");
  const openQuote = () =>
    act(() =>
      router.navigate(
        assistantCitationNavigation(
          {
            version: 1,
            environmentId: ENVIRONMENT_ID,
            threadId: quoted.id,
            messageId: cited.messageId,
            text,
            start: 0,
            end: text.length,
            prefix: "",
            suffix: "",
          },
          null,
        ),
      ),
    );
  const viewport = () => document.querySelector<HTMLElement>(".messages-timeline-scroll");
  const landed = () =>
    vi.waitFor(
      () =>
        expect(document.querySelector("[data-citation-highlighted]")?.textContent).toContain(text),
      { timeout: 5_000 },
    );
  const settle = () => new Promise((resolve) => setTimeout(resolve, 500));
  await openQuote();
  await landed();
  await settle();
  const position = viewport()!.scrollTop;
  expect(position).toBeGreaterThan(500);

  await act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` }));
  await expect.element(page.getByText("Answer 0 for quote-other.")).toBeVisible();
  const tops: number[] = [];
  let sampling = true;
  const sample = () => {
    const node = viewport();
    if (
      node?.textContent.includes("for quote-source.") &&
      getComputedStyle(node).visibility === "visible"
    ) {
      tops.push(Math.round(node.scrollTop));
    }
    if (sampling) requestAnimationFrame(sample);
  };
  sample();
  await act(async () => router.history.back());
  await vi.waitFor(() => expect(tops.length).toBeGreaterThan(5));
  await landed();
  await settle();
  sampling = false;
  expect(Math.max(...tops.map((top) => Math.abs(top - position)))).toBeLessThanOrEqual(2);

  // Scrolling away leaves the quote behind.
  viewport()!.scrollTop = 0;
  await settle();
  await act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` }));
  await expect.element(page.getByText("Answer 0 for quote-other.")).toBeVisible();
  await act(async () => router.history.back());
  await vi.waitFor(() => expect(viewport()?.textContent).toContain("for quote-source."));
  await settle();
  expect(viewport()!.scrollTop).toBeLessThanOrEqual(2);
  expect(document.querySelector("[data-citation-highlighted]")).toBeNull();

  // Opening the quote again is a new request, so it still goes there.
  await openQuote();
  await landed();
}, 30_000);
