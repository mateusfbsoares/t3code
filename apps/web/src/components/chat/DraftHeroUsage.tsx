import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { getComposerReasoningLabel } from "./composerProviderState";
import { NewChatUsage } from "./RunUsageLine";
import { useComposerProviderModel } from "./useComposerProviderModel";

/** Plan limits above a new chat's composer, following the provider and model its picker selects. */
export function DraftHeroUsage({
  threadId,
  environmentId,
  ...composer
}: { readonly threadId: ThreadId; readonly environmentId: EnvironmentId } & Omit<
  Parameters<typeof useComposerProviderModel>[0],
  "promptInjectionState" | "threadStarted"
>) {
  const {
    selectedInstanceId,
    selectedProvider,
    selectedModel,
    selectedProviderModels,
    composerModelOptions,
  } = useComposerProviderModel({
    ...composer,
    promptInjectionState: "none",
    threadStarted: false,
  });
  return (
    // A window this short has no room above the composer.
    <div className="pointer-events-auto flex justify-center pt-3 [@media(max-height:24rem)]:hidden">
      <NewChatUsage
        threadId={threadId}
        environmentId={environmentId}
        instanceId={selectedInstanceId}
        driver={selectedProvider}
        model={selectedModel}
        effort={getComposerReasoningLabel(
          selectedProviderModels,
          selectedModel,
          selectedProvider,
          composerModelOptions?.[selectedInstanceId],
        )}
      />
    </div>
  );
}
