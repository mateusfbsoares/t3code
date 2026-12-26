import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { CircleCheckIcon } from "lucide-react";
import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { headerThreadNotices } from "~/headerThreadNotices";
import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { stackedThreadToast, ToastProvider, toastManager } from "../ui/toast";
import { ChatHeader } from "./ChatHeader";

const environmentId = EnvironmentId.make("environment");

vi.mock(import("~/state/entities"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useThreadShell: (ref) =>
      ref?.threadId === "settled"
        ? ({ settledOverride: "settled" } as ReturnType<typeof actual.useThreadShell>)
        : ref?.threadId === "hover-completion"
          ? ({
              id: ref.threadId,
              environmentId: ref.environmentId,
              title: "Title before the latest answer",
              itemCount: 0,
              visibleItemCount: 0,
            } as ReturnType<typeof actual.useThreadShell>)
          : actual.useThreadShell(ref),
  };
});

function Header() {
  return (
    <div style={{ width: 1100 }} className="flex h-12 items-center">
      <ChatHeader
        activeThreadEnvironmentId={environmentId}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle="Thread completion popup placement"
        isServerThread={false}
        activeProject={null}
        originTitle={null}
        originDescription={null}
        onOpenOrigin={() => {}}
        rightPanelOpen={false}
      />
    </div>
  );
}

const add = (description: string, open = () => {}) =>
  headerThreadNotices.add({
    tone: "success",
    title: "Thread completed",
    description,
    icon: <CircleCheckIcon aria-hidden className="size-3.5" />,
    open,
  });

it("shows thread notices in the chat header only while one is mounted", async () => {
  await page.viewport(1200, 400);
  using _notices = { [Symbol.dispose]: () => headerThreadNotices.closeAll() };
  expect(headerThreadNotices.hasHost()).toBe(false);
  await using screen = await render(<Header />);
  expect(headerThreadNotices.hasHost()).toBe(true);

  const open = vi.fn();
  const onRemove = vi.fn();
  add("Older thread");
  headerThreadNotices.add({
    tone: "success",
    title: "Thread completed",
    description: "GNOME volume and shortcuts",
    icon: null,
    open,
    onRemove,
  });
  await expect
    .element(page.getByRole("button", { name: "Thread completed: GNOME volume and shortcuts" }))
    .toBeVisible();
  await page.getByRole("button", { name: "1 more" }).hover();
  await expect
    .element(page.getByRole("button", { name: "Thread completed: Older thread" }))
    .toBeVisible();

  await page.getByRole("button", { name: "Thread completed: GNOME volume and shortcuts" }).click();
  expect(open).toHaveBeenCalledOnce();
  expect(onRemove).toHaveBeenCalledOnce();
  expect(page.getByRole("button", { name: "1 more" }).query()).toBeNull();

  await page.getByRole("button", { name: "Dismiss" }).click();
  expect(screen.container.querySelector("[data-slot=header-thread-notices]")).toBeNull();
});

it("stops counting the header once it unmounts, so toasts come back", async () => {
  {
    await using _screen = await render(<Header />);
    expect(headerThreadNotices.hasHost()).toBe(true);
  }
  expect(headerThreadNotices.hasHost()).toBe(false);
});

it("shows model-switch feedback and its Undo action in the header", async () => {
  await page.viewport(1200, 400);
  using _notices = { [Symbol.dispose]: () => headerThreadNotices.closeAll() };
  await using screen = await render(
    <ToastProvider>
      <Header />
    </ToastProvider>,
  );
  expect(headerThreadNotices.hasHost()).toBe(true);
  const undo = vi.fn();
  const toastId = toastManager.add(
    stackedThreadToast({
      type: "success",
      title: "27 threads switched to GPT-6.2-Sol",
      description: "It applies from each thread's next message.",
      timeout: 0,
      actionProps: {
        children: "Undo",
        onClick: () => {
          undo();
          toastManager.close(toastId);
        },
      },
      data: { placement: "chat-header" },
    }),
  );
  await expect
    .element(page.getByText("27 threads switched to GPT-6.2-Sol", { exact: true }))
    .toBeVisible();
  expect(document.querySelector("[data-slot=toast-title]")).toBeNull();
  const pill = screen.container.querySelector("[data-header-thread-notice]")!;
  const status = screen.container.querySelector("[role=status]")!;
  const undoButton = page.getByRole("button", { name: "Undo", exact: true }).element();
  const pillRect = pill.getBoundingClientRect();
  const statusRect = status.getBoundingClientRect();
  const undoRect = undoButton.getBoundingClientRect();
  expect(undoRect.top).toBeGreaterThanOrEqual(pillRect.top);
  expect(undoRect.bottom).toBeLessThanOrEqual(pillRect.bottom);
  expect(statusRect.right).toBeLessThanOrEqual(undoRect.left);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(undo).toHaveBeenCalledOnce();
  expect(screen.container.querySelector("[data-slot=header-thread-notices]")).toBeNull();
});

it("opens the thread when a header notice from a toast is clicked", async () => {
  await page.viewport(1200, 400);
  using _notices = { [Symbol.dispose]: () => headerThreadNotices.closeAll() };
  await using screen = await render(
    <ToastProvider>
      <Header />
    </ToastProvider>,
  );
  const open = vi.fn();
  toastManager.add({
    type: "success",
    title: "Continued on another model",
    description: "Stopped at the usage limit.",
    data: { placement: "chat-header", open },
  });
  await page.getByText("Continued on another model", { exact: true }).click();
  expect(open).toHaveBeenCalledOnce();
  expect(screen.container.querySelector("[data-slot=header-thread-notices]")).toBeNull();
});

it("falls back to a toast when the chat header is absent", async () => {
  await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
  const toastId = toastManager.add({
    type: "success",
    title: "Default model set",
    description: "",
    data: { placement: "chat-header" },
  });
  using _toast = { [Symbol.dispose]: () => toastManager.close(toastId) };
  await expect.element(page.getByText("Default model set")).toBeVisible();
  expect(document.querySelector("[data-slot=header-thread-notices]")).toBeNull();
});

it("says when the finished thread is settled", async () => {
  using _notices = { [Symbol.dispose]: () => headerThreadNotices.closeAll() };
  await using _screen = await render(<Header />);
  headerThreadNotices.add({
    tone: "success",
    title: "Thread completed",
    description: "Cleanup",
    icon: null,
    open: () => {},
    completedThread: { environmentId, threadId: ThreadId.make("settled") },
  });
  await expect
    .element(page.getByRole("button", { name: "Thread completed, Settled: Cleanup" }))
    .toBeVisible();
  await expect.element(page.getByText("Settled", { exact: true })).toBeVisible();
});

it("shows the complete title and refreshes the description while a completion notice is hovered", async () => {
  await page.viewport(1200, 400);
  using _notices = { [Symbol.dispose]: () => headerThreadNotices.closeAll() };
  const title = "The complete title " + "with a detail ".repeat(10) + "at the end";
  const summary = { title, description: "The first answer" };
  const fetch = globalThis.fetch;
  const fetchSummary = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, options) =>
      input === "/thread-summaries.json"
        ? Promise.resolve(
            Response.json({ environmentId, threads: { "hover-completion": summary } }),
          )
        : fetch(input, options),
    );
  using _fetch = { [Symbol.dispose]: () => fetchSummary.mockRestore() };
  await using _screen = await render(
    <SharedTooltipProvider>
      <Header />
    </SharedTooltipProvider>,
  );
  const open = vi.fn();
  headerThreadNotices.add({
    tone: "success",
    title: "Thread completed",
    description: "Captured title",
    icon: null,
    open,
    completedThread: { environmentId, threadId: ThreadId.make("hover-completion") },
  });

  const button = page.getByRole("button", { name: "Thread completed: Captured title" });
  await button.hover();
  const previewText = (text: string) => page.getByText(text, { exact: true });
  await expect.element(previewText(title)).toBeVisible();
  await expect.element(previewText(summary.description)).toBeVisible();

  summary.description = "A later answer " + "with more detail ".repeat(16) + "through the end.";
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(previewText(summary.description)).toBeVisible();
  await button.click();
  expect(open).toHaveBeenCalledOnce();
});

it("gives the notice all the room the title leaves free", async () => {
  await page.viewport(1200, 400);
  using _notices = { [Symbol.dispose]: () => headerThreadNotices.closeAll() };
  await using screen = await render(<Header />);
  add("Short");
  await expect.element(page.getByRole("button", { name: "Thread completed: Short" })).toBeVisible();
  const notice = screen.container.querySelector('[data-slot="header-thread-notices"]')!;
  const header = notice.parentElement!;
  const style = getComputedStyle(header);
  const free =
    header.getBoundingClientRect().right -
    Number.parseFloat(style.paddingRight) -
    header.firstElementChild!.getBoundingClientRect().right -
    Number.parseFloat(style.columnGap);
  expect(notice.getBoundingClientRect().width).toBeCloseTo(free, 0);
  const pill = notice.querySelector("[data-header-thread-notice]")!;
  // The history button keeps its place after the notice.
  const history = notice.querySelector('[data-slot="header-notice-history"]')!;
  const taken =
    history.getBoundingClientRect().width + Number.parseFloat(getComputedStyle(notice).columnGap);
  expect(pill.getBoundingClientRect().width).toBeCloseTo(free - taken, 0);
});
