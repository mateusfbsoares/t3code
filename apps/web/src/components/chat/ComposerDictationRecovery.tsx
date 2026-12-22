import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { MicIcon } from "lucide-react";
import { useEffect } from "react";

import {
  DraftId,
  isQuestionAttachmentDraftKey,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  awaitsContinuation,
  discardDictationTake,
  isFoundOnOpening,
  markContinued,
  useContinuesDictations,
  useRecoverableDictations,
  wasJustInterrupted,
  type DictationTake,
} from "../../speech/dictationTakes";
import type { SavedDictation } from "../../speech/voiceInputSession";
import { useAllEnvironmentShellsBootstrapped, useThreadShell } from "../../state/entities";
import { buildDraftThreadRouteParams, buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/**
 * Offers back a dictation that ended before its transcript reached the draft. A new thread is where
 * the app opens, so its composer also points to the dictations of other drafts, and takes over
 * those whose draft is gone. With automatic continuation it does all that by itself, once per take.
 */
export function useDictationRecoveryBanner(input: {
  readonly ownerKey: string;
  readonly isNewThread: boolean;
  /** A dictation is already running, or another one holds the microphone. */
  readonly busy: boolean;
  readonly canRecover: boolean;
  /** Recovering needs no further choice from the user, and this composer is on screen. */
  readonly canContinue: boolean;
  readonly onRecover: (saved: SavedDictation) => void;
}): ComposerBannerStackItem | null {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const takes = useRecoverableDictations();
  const own = takes.find((candidate) => candidate.ownerKey === input.ownerKey);
  const isOwn = own !== undefined;
  const take: DictationTake | undefined = own ?? (input.isNewThread ? takes[0] : undefined);

  const isDraft = useComposerDraftStore(
    (store) => take !== undefined && store.draftThreadsByThreadKey[take.ownerKey] !== undefined,
  );
  const threadRef = take && !own && !isDraft ? parseScopedThreadKey(take.ownerKey) : null;
  const thread = useThreadShell(threadRef);
  const threadsLoaded = useAllEnvironmentShellsBootstrapped();

  // Until every thread is listed, a missing one may still turn up.
  const offered = !input.busy && (!threadRef || thread !== null || threadsLoaded) ? take : null;
  const elsewhere = !own && (isDraft || thread !== null);
  const openDraft = useStableCallback((ownerKey: string) => {
    void (thread && threadRef
      ? navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(threadRef),
        })
      : navigate({
          to: "/draft/$draftId",
          params: buildDraftThreadRouteParams(DraftId.make(ownerKey)),
        }));
  });

  const continues = useContinuesDictations();
  const { canContinue } = input;
  const recover = useStableCallback(input.onRecover);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resumes a dictation found in browser storage once the microphone's destination connects; no user event marks that moment
  useEffect(() => {
    if (!offered || !continues || !canContinue || !awaitsContinuation(offered)) return;
    if (document.visibilityState !== "visible") return;
    const thenRecord = wasJustInterrupted(offered);
    if (elsewhere) {
      // Only as the app opens: never pull someone away from what they are already doing.
      if (thenRecord && isFoundOnOpening(offered)) openDraft(offered.ownerKey);
      return;
    }
    // Words from a draft that is gone only follow the user while they are still fresh. An answer to
    // an agent's question belongs to its own thread.
    if (!isOwn && (!thenRecord || isQuestionAttachmentDraftKey(offered.ownerKey))) return;
    markContinued(offered);
    recover({ id: offered.id, thenRecord });
  }, [offered, continues, canContinue, elsewhere, isOwn, openDraft, recover]);

  if (!offered) return null;
  const duration = formatDuration(offered.durationMs, m);
  const threadLabel = thread?.title ?? offered.label ?? gt`Untitled thread`;
  return {
    id: "dictation-recovery",
    variant: "info",
    icon: <MicIcon />,
    title: elsewhere
      ? gt`Unfinished dictation in “${{ thread: threadLabel }}”`
      : gt`Unfinished dictation`,
    description:
      elsewhere || input.canRecover
        ? gt`${{ duration }} saved on this device`
        : gt`${{ duration }} saved. Voice input isn’t available right now.`,
    actions: (
      <>
        <Button size="xs" variant="ghost" onClick={() => void discardDictationTake(offered.id)}>
          {gt({ context: "verb, deletes an unfinished dictation" })`Discard`}
        </Button>
        {elsewhere ? (
          <Button size="xs" variant="outline" onClick={() => openDraft(offered.ownerKey)}>
            {gt({ context: "verb, opens a thread" })`Open`}
          </Button>
        ) : (
          <Button
            size="xs"
            variant="outline"
            disabled={!input.canRecover}
            onClick={() => input.onRecover({ id: offered.id, thenRecord: false })}
          >
            {gt({ context: "verb, transcribes an unfinished dictation" })`Recover`}
          </Button>
        )}
      </>
    ),
  };
}
