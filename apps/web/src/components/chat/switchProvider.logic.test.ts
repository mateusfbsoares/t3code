import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { activeThreads, sameSelection, switchTarget } from "./switchProvider.logic";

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

describe("sameSelection", () => {
  const pick = (model: string, options?: ModelSelection["options"]): ModelSelection => ({
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model,
    ...(options ? { options } : {}),
  });
  const effort = { id: "effort", value: "medium" };
  const thinking = { id: "thinking", value: true };

  it("tells apart models and options of one provider, whatever the option order", () => {
    expect(sameSelection(pick("opus-new"), pick("opus-old"))).toBe(false);
    expect(sameSelection(pick("opus", [effort]), pick("opus"))).toBe(false);
    expect(sameSelection(pick("opus", [effort, thinking]), pick("opus", [thinking, effort]))).toBe(
      true,
    );
  });
});

describe("switchTarget", () => {
  const provider = (instanceId: string, driver: string, enabled = true) =>
    ({
      instanceId: ProviderInstanceId.make(instanceId),
      driver: ProviderDriverKind.make(driver),
      enabled,
    }) as ServerProvider;

  it("prefers the requested instanceId when enabled", () => {
    const list = [
      provider("acpRegistry_other", "acpRegistry"),
      provider("acpRegistry_github_copilot", "acpRegistry"),
    ];
    expect(
      switchTarget(list, ProviderDriverKind.make("acpRegistry"), "acpRegistry_github_copilot")
        ?.instanceId,
    ).toBe("acpRegistry_github_copilot");
  });
});
