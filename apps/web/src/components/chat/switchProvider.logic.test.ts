import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ProviderDriverKind, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { activeThreads, switchStep } from "./switchProvider.logic";

const now = "2026-12-22T18:00:00.000Z";
const thread = (id: string, fields: Partial<EnvironmentThreadShell> = {}) =>
  ({
    id: ThreadId.make(id),
    archivedAt: null,
    settledOverride: null,
    handoff: null,
    lineage: { relationshipToParent: null },
    ...fields,
  }) as EnvironmentThreadShell;

describe("activeThreads", () => {
  it("leaves out threads that are put away, except the open one", () => {
    const threads = [
      thread("active"),
      thread("settled", { settledOverride: "settled" }),
      thread("open", { settledOverride: "settled" }),
      thread("snoozed", { snoozedUntil: "2026-12-23T18:00:00.000Z" }),
      thread("archived", { archivedAt: now }),
      thread("subagent", {
        lineage: { relationshipToParent: "subagent" } as EnvironmentThreadShell["lineage"],
      }),
    ];
    const reached = activeThreads(threads, ThreadId.make("open"), now);
    expect(reached.map(({ id }) => id)).toEqual(["active", "open"]);
  });
});

describe("switchStep", () => {
  const claude = ProviderDriverKind.make("claudeAgent");
  const codexModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt" };
  const claudeModel = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "opus" };
  const step = (...picks: [typeof codexModel | null, typeof codexModel | null]) =>
    switchStep(claude, ({ instanceId }) => instanceId, ...picks);

  it("changes only a thread that shows another provider", () => {
    expect(step(codexModel, null)).toEqual({ type: "pick" });
    expect(step(claudeModel, null)).toEqual({ type: "none" });
    expect(step(codexModel, claudeModel)).toEqual({ type: "none" });
  });

  it("returns a thread to its own model when only an unsent pick moved it away", () => {
    expect(step(claudeModel, codexModel)).toEqual({ type: "restore", selection: claudeModel });
  });
});
