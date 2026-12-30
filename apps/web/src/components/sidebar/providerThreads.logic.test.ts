import { describe, expect, it } from "vite-plus/test";

import { threadsOnProvider, type ProviderThreadSelection } from "./providerThreads.logic";

const on = (
  driver: string,
  effort: string | null,
  pool?: "gemini" | "3p",
): ProviderThreadSelection => ({ driver, instanceId: driver, effort, pool });

describe("threadsOnProvider", () => {
  const threads = [
    { id: "low", selection: on("codex", "Low") },
    { id: "other", selection: on("claudeAgent", "Max") },
    { id: "xhigh", selection: on("codex", "Extra High") },
    { id: "none", selection: on("codex", null) },
    { id: "high", selection: on("codex", "High") },
    { id: "gemini", selection: on("antigravity", "Low", "gemini") },
    { id: "claude-gpt", selection: on("antigravity", "Low", "3p") },
  ];
  const ids = (driver: string, pool?: "gemini" | "3p") =>
    threadsOnProvider(threads, (thread) => thread.selection, { driver, pool }).map(({ id }) => id);

  it("keeps the provider's threads, highest reasoning first", () => {
    expect(ids("codex")).toEqual(["xhigh", "high", "low", "none"]);
  });

  it("splits Antigravity by quota pool", () => {
    expect(ids("antigravity", "3p")).toEqual(["claude-gpt"]);
  });
});
