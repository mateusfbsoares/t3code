import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderModel } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";

import { getComposerReasoningLabel } from "./composerProviderState";

const claude = ProviderDriverKind.make("claudeAgent");
const model = (optionDescriptors: ReadonlyArray<unknown>) =>
  [
    { slug: "opus", name: "Opus", isCustom: false, capabilities: { optionDescriptors } },
  ] as unknown as ReadonlyArray<ServerProviderModel>;
const context = { id: "contextWindow", label: "Context", type: "select", currentValue: "1m" };
const effort = { id: "effort", label: "Reasoning", type: "select", currentValue: "high" };
const models = model([
  { ...context, options: [{ id: "1m", label: "1M" }] },
  {
    ...effort,
    options: [
      { id: "high", label: "High", isDefault: true },
      { id: "max", label: "Max" },
    ],
  },
]);

it("names the picked reasoning level, or the model's default", () => {
  expect(getComposerReasoningLabel(models, "opus", claude, undefined)).toBe("High");
  const picked = [{ id: "effort", value: "max" }];
  expect(getComposerReasoningLabel(models, "opus", claude, picked)).toBe("Max");
});

it("has no level for a model without one", () => {
  expect(getComposerReasoningLabel(model([]), "opus", claude, undefined)).toBeNull();
});
