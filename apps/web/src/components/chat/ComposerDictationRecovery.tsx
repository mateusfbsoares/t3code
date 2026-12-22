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
  dictationDraft,
  discardDictationTake,
  isFoundOnOpening,
  markContinued,
  requestedRecovery,
  requestRecovery,
  useContinuesDictations,
  useRecoverableDictations,
  wasJustInterrupted,
  type CitedComment,
  type DictationTake,
  type SavedDictation,
} from "../../speech/dictationTakes";
import { useAllEnvironmentShellsBootstrapped, useThreadShell } from "../../state/entities";
import { buildDraftThreadRouteParams, buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { RelativeTime } from "../RelativeTime";
import { ComposerBanner } from "./ComposerBanner";

/**
 * Offers back a dictation that ended before its transcript reached the draft. A new thread is where
 * the app opens, so its composer also points to the dictations of other drafts, and takes over
 * those whose draft is gone. With automatic continuation it does
 * all that by itself, once, when the interruption just happened.
 */
export function ComposerDictationRecovery(input: {
  readonly ownerKey: string;
  readonly isNewThread: boolean;
  /** A dictation is already running, or another one holds the microphone. */
  readonly busy: boolean;
  readonly canRecover: boolean;
  /** Recovering needs no further choice from the user, and this composer is on screen. */
  readonly canContinue: boolean;
  readonly onRecover: (saved: SavedDictation) => void;
  readonly onOpenCitation: (citation: CitedComment) => boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const takes = useRecoverableDictations();
  const own = takes.find(
    (candidate) => dictationDraft(candidate.ownerKey).draftKey === input.ownerKey,
  );
  const isOwn = own !== undefined;
  const take: DictationTake | undefined = own ?? (input.isNewThread ? takes[0] : undefined);
  const draftKey = take ? dictationDraft(take.ownerKey).draftKey : null;

  const isDraft = useComposerDraftStore(
    (store) => draftKey !== null && store.draftThreadsByThreadKey[draftKey] !== undefined,
  );
  const threadRef = draftKey !== null && !own && !isDraft ? parseScopedThreadKey(draftKey) : null;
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
          params: buildDraftThreadRouteParams(DraftId.make(dictationDraft(ownerKey).draftKey)),
        }));
  });

  const continues = useContinuesDictations();
  const { canContinue } = input;
  const recover = useStableCallback((saved: SavedDictation, ownerKey: string) => {
    const { citation } = dictationDraft(ownerKey);
    // A comment goes on in its own field. Without its citation, the draft takes the words.
    if (isOwn && citation && input.onOpenCitation(citation)) requestRecovery(saved);
    else input.onRecover(saved);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resumes a dictation found in browser storage once the microphone's destination connects; no user event marks that moment
  useEffect(() => {
    if (!offered || !canContinue || document.visibilityState !== "visible") return;
    const automatic = continues && awaitsContinuation(offered) && wasJustInterrupted(offered);
    if (elsewhere) {
      // Only as the app opens: never pull someone away from what they are already doing.
      if (automatic && isFoundOnOpening(offered)) openDraft(offered.ownerKey);
      return;
    }
    // An answer to an agent's question belongs to its own thread, never to a new one.
    if (!isOwn && isQuestionAttachmentDraftKey(offered.ownerKey)) return;
    const saved = automatic
      ? { id: offered.id, thenRecord: true }
      : isOwn && requestedRecovery(offered);
    if (!saved) return;
    markContinued(offered);
    recover(saved, offered.ownerKey);
  }, [offered, continues, canContinue, elsewhere, isOwn, openDraft, recover]);

  if (!offered) return null;
  const threadLabel = thread?.title ?? offered.label ?? gt`Untitled thread`;
  const title = elsewhere
    ? gt`Unfinished dictation in “${{ thread: threadLabel }}”`
    : gt`Unfinished dictation`;
  const onRecover = () => {
    const saved = { id: offered.id, thenRecord: false };
    if (!elsewhere) {
      recover(saved, offered.ownerKey);
      return;
    }
    requestRecovery(saved);
    openDraft(offered.ownerKey);
  };
  return (
    <ComposerBanner.Root
      density="comfortable"
      width="content"
      data-composer-shoulder-tab
      data-dictation-recovery="true"
      // Sits beside the stash tab, which otherwise takes half of the free space.
      className="ml-auto min-w-0 flex-initial [&+*]:ml-0"
    >
      <ComposerBanner.Row>
        <ComposerBanner.Icon>
          <MicIcon />
        </ComposerBanner.Icon>
        <ComposerBanner.Content className="whitespace-nowrap text-muted-foreground">
          <span className="truncate text-foreground/80">{title}</span>
          <ComposerBanner.Separator />
          <span className="tabular-nums">{formatDuration(offered.durationMs, m)}</span>
          <span className="contents max-sm:hidden">
            <ComposerBanner.Separator />
            <RelativeTime timestamp={new Date(offered.startedAt).toISOString()} />
          </span>
        </ComposerBanner.Content>
        <ComposerBanner.Actions className="flex-nowrap ps-2">
          <Button
            size="xs"
            variant="outline"
            disabled={!elsewhere && !input.canRecover}
            onClick={onRecover}
          >
            {gt({ context: "verb, transcribes an unfinished dictation" })`Recover`}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => void discardDictationTake(offered.id)}>
            {gt({ context: "verb, deletes an unfinished dictation" })`Dismiss`}
          </Button>
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
    </ComposerBanner.Root>
  );
}

/** Recovers a dictation into the field it was recorded in once the composer has opened that field. */
export function useRequestedDictationRecovery(speech: {
  readonly ownerKey: string;
  readonly canContinue: boolean;
  readonly recover: (saved: SavedDictation) => Promise<void>;
}): void {
  const takes = useRecoverableDictations();
  const { ownerKey, canContinue, recover } = speech;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- answers a request made before this field mounted, once the microphone's destination connects
  useEffect(() => {
    const take = takes.find((candidate) => candidate.ownerKey === ownerKey);
    const saved = take && requestedRecovery(take);
    if (!saved || !canContinue) return;
    markContinued(take);
    void recover(saved);
  }, [takes, ownerKey, canContinue, recover]);
}
