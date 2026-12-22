import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { MicIcon } from "lucide-react";

import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import {
  discardDictationTake,
  useRecoverableDictations,
  type DictationTake,
} from "../../speech/dictationTakes";
import { useAllEnvironmentShellsBootstrapped, useThreadShell } from "../../state/entities";
import { buildDraftThreadRouteParams, buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/**
 * Offers back a dictation that ended before its transcript reached the draft. A new thread is where
 * the app opens, so its composer also points to the dictations of other drafts, and takes over
 * those whose draft is gone.
 */
export function useDictationRecoveryBanner(input: {
  readonly ownerKey: string;
  readonly isNewThread: boolean;
  /** A dictation is already running, or another one holds the microphone. */
  readonly busy: boolean;
  readonly canRecover: boolean;
  readonly onRecover: (takeId: string) => void;
}): ComposerBannerStackItem | null {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const takes = useRecoverableDictations();
  const own = takes.find((candidate) => candidate.ownerKey === input.ownerKey);
  const take: DictationTake | undefined = own ?? (input.isNewThread ? takes[0] : undefined);

  const isDraft = useComposerDraftStore(
    (store) => take !== undefined && store.draftThreadsByThreadKey[take.ownerKey] !== undefined,
  );
  const threadRef = take && !own && !isDraft ? parseScopedThreadKey(take.ownerKey) : null;
  const thread = useThreadShell(threadRef);
  const threadsLoaded = useAllEnvironmentShellsBootstrapped();

  if (!take || input.busy) return null;
  // Until every thread is listed, a missing one may still turn up.
  if (threadRef && !thread && !threadsLoaded) return null;

  const duration = formatDuration(take.durationMs, m);
  const threadLabel = thread?.title ?? take.label ?? gt`Untitled thread`;
  const elsewhere = !own && (isDraft || thread !== null);
  const openDraft = () =>
    void (thread && threadRef
      ? navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(threadRef),
        })
      : navigate({
          to: "/draft/$draftId",
          params: buildDraftThreadRouteParams(DraftId.make(take.ownerKey)),
        }));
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
        <Button size="xs" variant="ghost" onClick={() => void discardDictationTake(take.id)}>
          {gt({ context: "verb, deletes an unfinished dictation" })`Discard`}
        </Button>
        {elsewhere ? (
          <Button size="xs" variant="outline" onClick={openDraft}>
            {gt({ context: "verb, opens a thread" })`Open`}
          </Button>
        ) : (
          <Button
            size="xs"
            variant="outline"
            disabled={!input.canRecover}
            onClick={() => input.onRecover(take.id)}
          >
            {gt({ context: "verb, transcribes an unfinished dictation" })`Recover`}
          </Button>
        )}
      </>
    ),
  };
}
