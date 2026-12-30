import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  SidebarDoneHoverPreview,
  resolveCompletionVisitedAt,
  unacknowledgedDoneThreads,
} from "./SidebarDoneHoverPreview";

function makeDoneThread(overrides: {
  id: string;
  title: string;
  completedAt: string;
  lastVisitedAt?: string | null;
}): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(overrides.id),
    projectId: ProjectId.make("proj-1"),
    title: overrides.title,
    createdAt: "2026-12-26T08:00:00.000Z",
    updatedAt: overrides.completedAt,
    archivedAt: null,
    settledAt: null,
    settledOverride: null,
    snoozedAt: null,
    snoozedUntil: null,
    pinnedAt: null,
    lastVisitedAt:
      overrides.lastVisitedAt === undefined
        ? "2026-12-26T08:30:00.000Z"
        : overrides.lastVisitedAt,
    latestUserMessageAt: "2026-12-26T08:40:00.000Z",
    branch: null,
    worktreePath: null,
    group: { id: "grp-1", name: "Todo" },
    goal: null,
    lineage: { sideChat: false },
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    },
    providerInstanceHistory: [],
    runtimeMode: "full-access",
    interactionMode: "default",
    latestRun: {
      status: "completed",
      startedAt: "2026-12-26T08:40:00.000Z",
      completedAt: overrides.completedAt,
    },
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingBackgroundTasks: [],
    linkedPullRequest: null,
    branchPullRequest: null,
    pullRequests: [],
    issues: [],
    workingSideChats: [],
    titleRegeneration: null,
    source: {},
  } as unknown as EnvironmentThreadShell;
}

it("filters and orders unacknowledged finished threads and computes visitedAt", () => {
  const older = makeDoneThread({
    id: "t-old",
    title: "Older finished",
    completedAt: "2026-12-26T09:00:00.000Z",
  });
  const newer = makeDoneThread({
    id: "t-new",
    title: "Newer finished",
    completedAt: "2026-12-26T09:15:00.000Z",
  });
  const alreadyRead = makeDoneThread({
    id: "t-read",
    title: "Already read",
    completedAt: "2026-12-26T09:05:00.000Z",
    lastVisitedAt: "2026-12-26T09:10:00.000Z",
  });

  const done = unacknowledgedDoneThreads([older, alreadyRead, newer], {});
  expect(done.map((t) => t.id)).toEqual(["t-new", "t-old"]);
  expect(resolveCompletionVisitedAt(newer)).toBe("2026-12-26T09:15:00.000Z");
});

it("lists finished threads on hover and supports per-thread and global acknowledgement without toggling parent", async () => {
  const onParentToggle = vi.fn();
  const onOpenThread = vi.fn();
  const initialThreads = [
    makeDoneThread({
      id: "t-1",
      title: "First finished thread",
      completedAt: "2026-12-26T09:20:00.000Z",
    }),
    makeDoneThread({
      id: "t-2",
      title: "Second finished thread",
      completedAt: "2026-12-26T09:10:00.000Z",
    }),
    makeDoneThread({
      id: "t-3",
      title: "Third finished thread",
      completedAt: "2026-12-26T09:05:00.000Z",
    }),
  ];

  function Harness() {
    const [threads, setThreads] = useState(initialThreads);
    return (
      <button type="button" onClick={onParentToggle} className="p-4">
        <span>Todo</span>
        {threads.length > 0 ? (
          <SidebarDoneHoverPreview
            groupName="Todo"
            threads={threads}
            projectNameOf={() => "No project"}
            onOpenThread={onOpenThread}
            onAcknowledgeThread={(target) =>
              setThreads((prev) => prev.filter((t) => t.id !== target.id))
            }
            onAcknowledgeAll={() => setThreads([])}
          >
            <span>Done</span>
          </SidebarDoneHoverPreview>
        ) : null}
      </button>
    );
  }

  await using screen = await render(<Harness />);

  await screen.getByTestId("sidebar-group-done-trigger").hover();
  const preview = page.getByTestId("sidebar-done-preview");
  await expect.element(preview).toBeVisible();
  await expect.element(preview.getByText("First finished thread")).toBeVisible();
  await expect.element(preview.getByText("Second finished thread")).toBeVisible();
  await expect.element(preview.getByText("Third finished thread")).toBeVisible();

  // Per-thread acknowledge removes just that thread without opening it or toggling the group.
  await preview.getByTestId("sidebar-done-preview-ack").first().click();
  await expect.element(preview.getByText("First finished thread")).not.toBeInTheDocument();
  await expect.element(preview.getByText("Second finished thread")).toBeVisible();
  expect(onOpenThread).not.toHaveBeenCalled();
  expect(onParentToggle).not.toHaveBeenCalled();

  // Clicking a thread opens it without toggling the group.
  await preview.getByText("Second finished thread").click();
  expect(onOpenThread).toHaveBeenCalledTimes(1);
  expect(onOpenThread.mock.calls[0]?.[0]?.id).toBe("t-2");
  expect(onParentToggle).not.toHaveBeenCalled();
  await expect.element(preview).not.toBeInTheDocument();

  // Re-hover and acknowledge all remaining threads; trigger and modal both disappear.
  await screen.getByTestId("sidebar-group-done-trigger").hover();
  await expect.element(page.getByTestId("sidebar-done-preview")).toBeVisible();
  await page.getByTestId("sidebar-done-preview-ack-all").click();
  await expect.element(page.getByTestId("sidebar-done-preview")).not.toBeInTheDocument();
  await expect.element(screen.getByTestId("sidebar-group-done-trigger")).not.toBeInTheDocument();
  expect(onParentToggle).not.toHaveBeenCalled();
});
