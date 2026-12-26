import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { RunId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { limitFailoverSelection, rememberHandled } from "./limitFailover.logic";

const now = Date.parse("2026-12-23T23:40:00.000Z");
const codex = ProviderInstanceId.make("codex");
const claude = ProviderInstanceId.make("claudeAgent");
const defaultSelection = { instanceId: claude, model: "claude-opus-5-5" };

const stopped = (fields: Partial<EnvironmentThreadShell> = {}) =>
  ({
    runtime: { status: "failed", lastErrorClass: "usage_limit" },
    latestRun: { runId: RunId.make("run-1"), status: "failed" },
    modelSelection: { instanceId: codex, model: "gpt-6.2-sol" },
    archivedAt: null,
    settledOverride: null,
    projectId: null,
    ...fields,
  }) as EnvironmentThreadShell;

const provider = (usedPercent: number) =>
  ({
    instanceId: claude,
    driver: "claudeAgent",
    enabled: true,
    installed: true,
    status: "ready",
    availability: "available",
    auth: { status: "authenticated" },
    models: [],
    usageLimits: {
      windows: [{ id: "five_hour", usedPercent, resetsAt: "2026-12-24T02:40:00.000Z" }],
    },
  }) as unknown as ServerProvider;

const pick = (overrides: Partial<Parameters<typeof limitFailoverSelection>[0]> = {}) =>
  limitFailoverSelection({
    thread: stopped(),
    locked: false,
    settings: {
      defaultModelSelection: defaultSelection,
      providerInstances: {},
    } as unknown as ServerSettings,
    providers: [provider(83)],
    handled: new Set(),
    now,
    ...overrides,
  });

describe("limitFailoverSelection", () => {
  it("continues a usage-limit stop on a default that has limit left", () => {
    expect(pick()).toEqual(defaultSelection);
  });

  it("leaves locked, handled, settled and other failures alone", () => {
    expect(pick({ locked: true })).toBeNull();
    expect(pick({ handled: new Set(["run-1"]) })).toBeNull();
    expect(pick({ thread: stopped({ settledOverride: "settled" }) })).toBeNull();
    expect(
      pick({
        thread: stopped({
          runtime: { status: "failed", lastErrorClass: "provider_error" },
        } as Partial<EnvironmentThreadShell>),
      }),
    ).toBeNull();
  });

  it("does nothing when the default is the stopped model or is out of limit too", () => {
    expect(pick({ thread: stopped({ modelSelection: defaultSelection }) })).toBeNull();
    expect(pick({ providers: [provider(100)] })).toBeNull();
  });
});

describe("rememberHandled", () => {
  it("keeps the newest runs once, newest last", () => {
    expect(rememberHandled(["a", "b"], "a")).toEqual(["b", "a"]);
    expect(
      rememberHandled(
        Array.from({ length: 200 }, (_, i) => `${i}`),
        "new",
      ),
    ).toHaveLength(200);
  });
});
