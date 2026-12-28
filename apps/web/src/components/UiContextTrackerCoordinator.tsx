import { beginRecording, optionalRecording, ownListener } from "../lib/uiContextBoundary";
import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import { useComposerDraftStore } from "../composerDraftStore";
import { attachGlobalUiContextListeners, uiContextTracker } from "../lib/uiContextTracker";
import { subscribeGlobalVoiceInputSnapshot } from "../speech/voiceInputSession";

function hasAnyNonEmptyDraftPrompt(
  draftsByThreadKey: Record<string, { readonly prompt?: string | undefined } | undefined>,
): boolean {
  for (const draft of Object.values(draftsByThreadKey)) {
    if (draft?.prompt && draft.prompt.trim().length > 0) return true;
  }
  return false;
}

/**
 * Coordinates global T3 UI context recording from the first keystroke in a composer
 * or the start of dictation until the prompt is sent or cleared.
 */
export function UiContextTrackerCoordinator() {
  const pathname = useLocation({
    select: (location) => `${location.pathname}${location.searchStr}`,
  });

  useEffect(() => {
    const stop = beginRecording(() => uiContextTracker.reset());
    optionalRecording("setup", () => {
      attachGlobalUiContextListeners(uiContextTracker, document);

      ownListener(
        subscribeGlobalVoiceInputSnapshot((snapshot) => {
          optionalRecording("dictation", () => {
            uiContextTracker.recordDictationPhase(snapshot.state.phase);
          });
        }),
      );

      ownListener(
        useComposerDraftStore.subscribe((next, previous) => {
          optionalRecording("draft update", () => {
            for (const [key, nextDraft] of Object.entries(next.draftsByThreadKey)) {
              const nextPrompt = nextDraft?.prompt ?? "";
              const prevPrompt = previous.draftsByThreadKey[key]?.prompt ?? "";
              if (
                prevPrompt.length === 0 &&
                nextPrompt.length > 0 &&
                !uiContextTracker.isActive()
              ) {
                uiContextTracker.start("typing");
                return;
              }
            }

            if (
              uiContextTracker.isActive() &&
              !uiContextTracker.isDictationActive() &&
              !hasAnyNonEmptyDraftPrompt(next.draftsByThreadKey) &&
              hasAnyNonEmptyDraftPrompt(previous.draftsByThreadKey)
            ) {
              uiContextTracker.reset();
            }
          });
        }),
      );
    });
    return stop;
  }, []);

  useEffect(() => {
    optionalRecording("navigation", () =>
      uiContextTracker.recordNavigation(pathname, document.title),
    );
  }, [pathname]);
  return null;
}
