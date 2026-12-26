import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderModel } from "@t3tools/contracts/server";

import { getComposerReasoningLabel } from "./composerProviderState";

/** The effort the composer would show for this selection, or null when the model has none. */
export function getModelEffortLabel(
  selection: Pick<ModelSelection, "model" | "options"> | null | undefined,
  models: ReadonlyArray<ServerProviderModel> | undefined,
  driver: ProviderDriverKind | null | undefined,
): string | null {
  if (!selection || !driver || !models?.some((model) => model.slug === selection.model))
    return null;
  return getComposerReasoningLabel(models, selection.model, driver, selection.options);
}

export function withEffort(label: string, effort: string | null): string {
  return effort ? `${label} ${effort}` : label;
}
