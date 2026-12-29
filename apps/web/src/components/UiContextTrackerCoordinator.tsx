import { beginRecording, optionalRecording, ownListener } from "../lib/uiContextBoundary";
import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import { useThreadPopoutStore } from "../threadPopoutStore";
import { useComposerDraftStore } from "../composerDraftStore";
import { attachGlobalUiContextListeners, uiContextTracker } from "../lib/uiContextTracker";
import { subscribeGlobalVoiceInputSnapshot } from "../speech/voiceInputSession";

// Long enough to look around before finishing a prompt; hidden windows pause sampling on their own.
const SAMPLING_IDLE_MS = 30 * 60_000;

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
      ownListener(attachGlobalUiContextListeners(uiContextTracker, document));
      const popouts = new Map<Document, () => void>();
      const syncPopouts = () => {
        const documents = new Set(
          useThreadPopoutStore.getState().popouts.map((popout) => popout.window.document),
        );
        for (const [doc, release] of popouts) {
          if (documents.has(doc)) continue;
          release();
          popouts.delete(doc);
        }
        for (const doc of documents) {
          if (doc !== document && !popouts.has(doc))
            popouts.set(doc, attachGlobalUiContextListeners(uiContextTracker, doc));
        }
      };
      syncPopouts();
      const unsubscribePopouts = useThreadPopoutStore.subscribe((next, previous) => {
        if (next.popouts !== previous.popouts) optionalRecording("pop-out", syncPopouts);
      });
      ownListener(() => {
        unsubscribePopouts();
        for (const release of popouts.values()) release();
      });

      let draftKey: string | undefined;
      let idle: ReturnType<typeof setTimeout> | undefined;
      const resumeSampling = () => {
        clearTimeout(idle);
        uiContextTracker.setSamplingPaused(false);
        if (uiContextTracker.isActive() && !uiContextTracker.isDictationActive()) {
          idle = setTimeout(
            () =>
              optionalRecording("sampling", () => {
                uiContextTracker.setSamplingPaused(true);
              }),
            SAMPLING_IDLE_MS,
          );
        }
      };
      ownListener(() => clearTimeout(idle));
      ownListener(
        uiContextTracker.subscribeActivity((active) => {
          if (active) resumeSampling();
          else {
            draftKey = undefined;
            clearTimeout(idle);
          }
        }),
      );
      ownListener(
        subscribeGlobalVoiceInputSnapshot((snapshot) => {
          optionalRecording("dictation", () => {
            const active = uiContextTracker.isDictationActive();
            uiContextTracker.recordDictationPhase(snapshot.state.phase);
            if (active !== uiContextTracker.isDictationActive()) resumeSampling();
          });
        }),
      );

      ownListener(
        useComposerDraftStore.subscribe((next, previous) => {
          if (next.draftsByThreadKey === previous.draftsByThreadKey) return;
          optionalRecording("draft update", () => {
            if (draftKey !== undefined) {
              const update = next.draftsByThreadKey[draftKey]?.prompt;
              if (!update?.trim() && !uiContextTracker.isDictationActive()) {
                uiContextTracker.reset();
              } else if (update !== previous.draftsByThreadKey[draftKey]?.prompt) {
                resumeSampling();
                return;
              }
            }
            for (const [key, draft] of Object.entries(next.draftsByThreadKey)) {
              if (!draft.prompt.trim() || draft.prompt === previous.draftsByThreadKey[key]?.prompt)
                continue;
              if (
                draftKey !== undefined &&
                draftKey !== key &&
                !uiContextTracker.isDictationActive()
              ) {
                uiContextTracker.reset();
              }
              draftKey = key;
              uiContextTracker.start("typing");
              resumeSampling();
              return;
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
