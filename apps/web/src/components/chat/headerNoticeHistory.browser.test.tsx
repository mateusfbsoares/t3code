import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { headerNoticeHistory } from "~/headerNoticeHistory";
import { headerThreadNotices } from "~/headerThreadNotices";
import { render } from "../../../test/render";
import { ToastProvider, toastManager } from "../ui/toast";
import { HeaderThreadNotices } from "./HeaderThreadNotices";

const navigate = vi.fn();

vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  useRouter: () => ({ navigate }) as never,
}));

vi.mock(import("~/state/entities"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useThreadShell: (ref) =>
      ref?.threadId === "live"
        ? ({
            id: ref.threadId,
            environmentId: ref.environmentId,
            title: "A live thread",
            lineage: {},
            itemCount: 0,
            visibleItemCount: 0,
          } as unknown as ReturnType<typeof actual.useThreadShell>)
        : null,
  };
});

const header = () => (
  <div style={{ width: 900 }} className="flex h-12 items-center">
    <HeaderThreadNotices className="ml-auto" />
  </div>
);

const history = () => page.getByRole("button", { name: "Notification history" });
const reset = {
  [Symbol.dispose]: () => {
    headerThreadNotices.closeAll();
    headerNoticeHistory.clear();
  },
};

it("lists the latest ten notifications on hover with no notice showing", async () => {
  await page.viewport(1000, 700);
  headerNoticeHistory.clear();
  using _reset = reset;
  await using screen = await render(header());
  await history().hover();
  await expect.element(page.getByText("No notifications yet")).toBeVisible();
  for (let index = 1; index <= 12; index += 1) {
    headerNoticeHistory.record({
      title: "Thread completed",
      description: `Thread ${index}`,
      tone: "success",
    });
  }
  await expect.element(page.getByText("Thread 12", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Thread 3", { exact: true })).toBeVisible();
  expect(page.getByText("Thread 2", { exact: true }).query()).toBeNull();
  expect(screen.container.querySelector("[data-slot=header-thread-notices]")).toBeNull();
});

it("keeps one entry per event, and opens its thread after the notice is gone", async () => {
  await page.viewport(1000, 700);
  headerNoticeHistory.clear();
  navigate.mockClear();
  using _reset = reset;
  const entry = {
    title: "Input needed",
    description: "A live thread",
    tone: "warning" as const,
    threadRef: {
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("live"),
    },
  };
  headerNoticeHistory.record(entry);
  headerNoticeHistory.record(entry);
  await using _screen = await render(header());
  await history().hover();
  await page.getByRole("button", { name: /Input needed/ }).click();
  expect(navigate).toHaveBeenCalledOnce();
});

it("remembers header feedback next to a notice that is still up", async () => {
  await page.viewport(1000, 700);
  headerNoticeHistory.clear();
  using _reset = reset;
  await using _screen = await render(<ToastProvider>{header()}</ToastProvider>);
  const toastId = toastManager.add({
    type: "success",
    title: "Default model set",
    description: "For new threads.",
    data: { placement: "chat-header" },
  });
  await history().hover();
  await expect.poll(() => page.getByText("Default model set").elements().length).toBe(2);
  toastManager.close(toastId);
  await expect.poll(() => page.getByText("Default model set").elements().length).toBe(1);
});

it("lists the notice being shown first, whole, and stays open under the mouse", async () => {
  await page.viewport(1000, 700);
  headerNoticeHistory.clear();
  using _reset = reset;
  await using _screen = await render(header());
  const description = `A title ${"much longer than the header can show ".repeat(4)}to its end`;
  headerThreadNotices.add({ tone: "success", title: "Thread completed", description, icon: null });
  headerNoticeHistory.record({ tone: "success", title: "Thread completed", description });
  headerNoticeHistory.record({ tone: "warning", title: "Input needed", description: "Newer" });
  await history().hover();
  const newer = page.getByText("Newer", { exact: true });
  await expect.element(newer).toBeVisible();
  await newer.hover();
  await expect.element(newer).toBeVisible();
  const full = page.getByText(description, { exact: true }).last().element();
  expect(full.scrollWidth).toBeLessThanOrEqual(full.clientWidth);
  expect(full.getBoundingClientRect().bottom).toBeLessThan(
    newer.element().getBoundingClientRect().top,
  );
});
