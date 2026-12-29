import { useAtomValue } from "@effect/atom-react";
import { composerModelMentionsToPlainText } from "@t3tools/client-runtime/composer-model-mentions";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { graphemePrefix } from "@t3tools/shared/graphemes";
import { mSource, msg, T, useGT, useMessages, Var, plural, part } from "gt-react";
import { BookmarkIcon, FileIcon, FileTextIcon, MessageSquareTextIcon } from "lucide-react";
import { memo, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";

import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { useThreadSummaryTitle } from "../sidebar/threadSummaryStore";
import type { MessageResolver } from "~/i18n/messages";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { useThreadTitle } from "~/state/threadTitles";
import { cn } from "~/lib/utils";
import { markdownProseDirection, type TextDirection } from "~/textDirection";
import { type PromptStashEntry, type PromptStashScope } from "../../promptStashStore";
import { ComposerBanner } from "./ComposerBanner";
import { modelMentionKey, modelMentionKeysAtom } from "./ModelMentionChip";

const SNIPPET_MAX_CHARS = 600;
const COMPOSER_TEXTBOX_SELECTOR = 'textarea, [role="textbox"]';
const NO_MODEL_KEYS: ReadonlySet<string> = new Set();

// The drawer portals out of its composer, so DOM ancestry cannot name the form it serves.
const drawerForms = new WeakMap<Element, RefObject<HTMLFormElement | null>>();

/** Whether an open stash drawer closes on Escape pressed at this target. */
export function stashDrawerTakesEscape(drawer: Element, target: Element) {
  return (
    target === target.ownerDocument.body ||
    !!target.closest('[data-prompt-stash-badge="true"]') ||
    drawer.contains(target) ||
    !!drawerForms.get(drawer)?.current?.contains(target)
  );
}

// A stash action can close the menu before the held key stops repeating.
function suppressHeldKey(key: "Backspace" | "Enter", composerForm: HTMLFormElement | null) {
  const view = composerForm?.ownerDocument.defaultView;
  if (!view || !composerForm) return;
  const heldKey = new AbortController();
  const capture = { capture: true, signal: heldKey.signal };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== key) return;
    // A fresh press also clears the listener if the browser missed the keyup.
    if (event.type === "keyup" || !event.repeat) {
      heldKey.abort();
      return;
    }
    if (!isElementOfAnyWindow(event.target) || !composerForm.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  view.addEventListener("keydown", onKey, capture);
  view.addEventListener("keyup", onKey, capture);
  view.addEventListener("blur", () => heldKey.abort(), { signal: heldKey.signal });
}

function missingImageCount(entry: PromptStashEntry): number {
  return entry.droppedImageNames.length + (entry.unreadableImageNames?.length ?? 0);
}

/**
 * The row shows a prompt on one line, but its direction is read before the line breaks go:
 * a tilde fence is only a fence at the start of a line.
 */
export function stashEntrySnippet(
  entry: PromptStashEntry,
  resolve: MessageResolver = mSource,
  modelKeys: ReadonlySet<string> = NO_MODEL_KEYS,
): { readonly text: string; readonly direction: TextDirection | undefined } {
  // Only a model the composer draws as a chip reads as its slug, as in the thread's title.
  const lines = assistantCitationsToPlainText(
    composerModelMentionsToPlainText(
      composerFileLinksToPlainText(
        replaceComposerContextReferences(entry.prompt, (reference) => reference.label),
      ),
      (_source, { instanceId, model }) =>
        modelKeys.has(modelMentionKey(instanceId, model)) ? model : undefined,
    ),
  )
    .trim()
    .replace(/\s+/g, (space) => (/[\r\n]/.test(space) ? "\n" : " "));
  if (lines.length > 0) {
    const trimmed = lines.replaceAll("\n", " ");
    if (trimmed.length <= SNIPPET_MAX_CHARS) {
      return { text: trimmed, direction: markdownProseDirection(lines, { flatten: true }) };
    }
    const end = graphemePrefix(trimmed, SNIPPET_MAX_CHARS).length;
    return {
      text: `${trimmed.slice(0, end).trimEnd()}…`,
      direction: markdownProseDirection(lines.slice(0, end), { flatten: true }),
    };
  }
  const text = stashAttachmentSummary(entry, resolve);
  return { text, direction: markdownProseDirection(text) };
}

function stashAttachmentSummary(entry: PromptStashEntry, resolve: MessageResolver): string {
  const imageCount =
    entry.attachments.length + missingImageCount(entry) + (entry.pendingImageCount ?? 0);
  const fileCount = entry.files?.length ?? 0;
  const attachmentCount = imageCount + fileCount;
  if (attachmentCount === 0) {
    return resolve(msg("(empty)"));
  }
  if (imageCount > 0 && fileCount > 0) {
    return resolve(
      msg`${plural(
        { count: attachmentCount },
        {
          one: part`(${{ count: attachmentCount }} attachment)`,
          other: part`(${{ count: attachmentCount }} attachments)`,
        },
      )}`,
    );
  }
  return fileCount > 0
    ? resolve(
        msg`${plural(
          { count: attachmentCount },
          {
            one: part`(${{ count: attachmentCount }} file)`,
            other: part`(${{ count: attachmentCount }} files)`,
          },
        )}`,
      )
    : resolve(
        msg`${plural(
          { count: attachmentCount },
          {
            one: part`(${{ count: attachmentCount }} image)`,
            other: part`(${{ count: attachmentCount }} images)`,
          },
        )}`,
      );
}

function stashMotionDirection(event: KeyboardEvent): 1 | -1 | null {
  if (
    (event.key === "ArrowDown" || event.key === "ArrowUp") &&
    !event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.ctrlKey
  ) {
    return event.key === "ArrowDown" ? 1 : -1;
  }
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey) {
    if (event.code === "KeyJ") return 1;
    if (event.code === "KeyK") return -1;
  }
  return null;
}

function isStashDeleteShortcut(event: KeyboardEvent): boolean {
  return event.key === "Backspace" && (event.metaKey || event.ctrlKey) && !event.altKey;
}

/** The chat's window capture listener can run before the open drawer's listener. */
export function stashDrawerTakesThreadShortcut(event: KeyboardEvent, doc: Document): boolean {
  return (
    event.shiftKey &&
    (isStashDeleteShortcut(event) || stashMotionDirection(event) !== null) &&
    doc.querySelector('[data-composer-stash-drawer="true"]') !== null
  );
}

function isStashCommentShortcut(event: KeyboardEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    !event.altKey &&
    event.code === "KeyM"
  );
}

function StashEntryInspector(props: {
  readonly entry: PromptStashEntry;
  readonly environmentId: EnvironmentId | null;
  readonly editing: boolean;
  readonly draftComment: string;
  readonly commentInputRef: RefObject<HTMLTextAreaElement | null>;
  readonly onDraftCommentChange: (value: string) => void;
  readonly onStartEditComment?: (() => void) | undefined;
  readonly onSaveComment: () => void;
  readonly onCancelEditComment: () => void;
  readonly onOpenThread?: ((threadId: ThreadId, environmentId: EnvironmentId) => void) | undefined;
}) {
  const {
    entry,
    environmentId,
    editing,
    draftComment,
    commentInputRef,
    onDraftCommentChange,
    onStartEditComment,
    onSaveComment,
    onCancelEditComment,
    onOpenThread,
  } = props;
  const sourceEnvId = entry.sourceEnvironmentId ?? null;
  const sourceThreadId = entry.sourceThreadId ?? null;
  const sourceRef =
    sourceEnvId && sourceThreadId
      ? { environmentId: sourceEnvId, threadId: sourceThreadId }
      : null;
  const liveSummaryTitle = useThreadSummaryTitle(
    sourceEnvId ?? ("" as EnvironmentId),
    sourceEnvId ? sourceThreadId : null,
  );
  const liveThreadTitle = useThreadTitle(
    sourceRef,
    environmentId ?? sourceEnvId ?? ("" as EnvironmentId),
  );
  const createdName = entry.sourceThreadTitle?.trim() || null;
  const currentName = (liveSummaryTitle ?? liveThreadTitle)?.trim() || null;
  const namesDiffer = Boolean(createdName && currentName && createdName !== currentName);
  const singleName = currentName ?? createdName;
  const canOpenSource = Boolean(sourceEnvId && sourceThreadId && onOpenThread);
  const openSource = () => {
    if (sourceEnvId && sourceThreadId && onOpenThread) {
      onOpenThread(sourceThreadId, sourceEnvId);
    }
  };

  return (
    <div
      data-stash-inspector="true"
      className="mb-1.5 shrink-0 rounded-xl border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg"
    >
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted-foreground">
        <span className="shrink-0 font-medium text-foreground/75">Thread:</span>
        {namesDiffer && createdName && currentName ? (
          <>
            {canOpenSource ? (
              <button
                type="button"
                data-stash-source-created="true"
                className="max-w-full cursor-pointer truncate underline decoration-border underline-offset-2 hover:text-foreground"
                onPointerDown={(event) => event.preventDefault()}
                onClick={openSource}
              >
                {createdName}
              </button>
            ) : (
              <span data-stash-source-created="true" className="truncate text-foreground/85">
                {createdName}
              </span>
            )}
            <span aria-hidden="true" className="shrink-0 text-muted-foreground/70">
              →
            </span>
            <span className="shrink-0 text-muted-foreground/80">now</span>
            {canOpenSource ? (
              <button
                type="button"
                data-stash-source-current="true"
                className="max-w-full cursor-pointer truncate font-medium text-foreground underline decoration-border underline-offset-2 hover:text-primary"
                onPointerDown={(event) => event.preventDefault()}
                onClick={openSource}
              >
                {currentName}
              </button>
            ) : (
              <span data-stash-source-current="true" className="truncate font-medium text-foreground">
                {currentName}
              </span>
            )}
          </>
        ) : singleName ? (
          canOpenSource ? (
            <button
              type="button"
              data-stash-source-thread="true"
              className="max-w-full cursor-pointer truncate font-medium text-foreground underline decoration-border underline-offset-2 hover:text-primary"
              onPointerDown={(event) => event.preventDefault()}
              onClick={openSource}
            >
              {singleName}
            </button>
          ) : (
            <span data-stash-source-thread="true" className="truncate text-foreground/85">
              {singleName}
            </span>
          )
        ) : canOpenSource ? (
          <button
            type="button"
            data-stash-source-thread="true"
            className="cursor-pointer font-medium text-foreground underline decoration-border underline-offset-2 hover:text-primary"
            onPointerDown={(event) => event.preventDefault()}
            onClick={openSource}
          >
            Open thread
          </button>
        ) : (
          <span className="italic text-muted-foreground/75">Unknown thread</span>
        )}
      </div>

      {editing ? (
        <div className="mt-2 border-t border-border/60 pt-2">
          <textarea
            ref={commentInputRef}
            data-stash-comment-input="true"
            value={draftComment}
            onChange={(event) => onDraftCommentChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onCancelEditComment();
              } else if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.stopPropagation();
                onSaveComment();
              }
            }}
            rows={2}
            placeholder="Add a comment for this stash…"
            className="field-sizing-content block max-h-32 min-h-12 w-full resize-none rounded-md bg-transparent px-1 py-1 text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
          <div className="mt-1.5 flex items-center justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              tabIndex={-1}
              onPointerDown={(event) => event.preventDefault()}
              onClick={onCancelEditComment}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="xs"
              data-stash-comment-save="true"
              onPointerDown={(event) => event.preventDefault()}
              onClick={onSaveComment}
            >
              Save ↵
            </Button>
          </div>
        </div>
      ) : entry.comment ? (
        <div className="mt-1.5 flex items-start gap-1.5 border-t border-border/60 pt-1.5">
          <MessageSquareTextIcon
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
          />
          <p
            data-stash-entry-comment="true"
            className="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground"
          >
            {entry.comment}
          </p>
          {onStartEditComment ? (
            <button
              type="button"
              className="shrink-0 cursor-pointer text-2xs text-muted-foreground hover:text-foreground"
              onPointerDown={(event) => event.preventDefault()}
              onClick={onStartEditComment}
            >
              Ctrl+Shift+M
            </button>
          ) : null}
        </div>
      ) : onStartEditComment ? (
        <div className="mt-1.5 border-t border-border/60 pt-1.5">
          <button
            type="button"
            className="cursor-pointer text-2xs text-muted-foreground/80 hover:text-foreground"
            onPointerDown={(event) => event.preventDefault()}
            onClick={onStartEditComment}
          >
            Press Ctrl+Shift+M to add a comment
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Window capture gives the open menu priority over composer key handlers. */
export const ComposerStashMenu = memo(function ComposerStashMenu(props: {
  environmentId?: EnvironmentId | null;
  entries: ReadonlyArray<PromptStashEntry>;
  scope?: PromptStashScope;
  threadCount?: number;
  globalCount?: number;
  onChangeScope?: (scope: PromptStashScope) => void;
  stashShortcutLabel: string | null;
  composerFormRef: RefObject<HTMLFormElement | null>;
  onRestore: (entry: PromptStashEntry) => void;
  onDelete: (entry: PromptStashEntry) => void;
  onUpdateComment?: (entryId: string, comment: string) => void;
  onOpenThread?: (threadId: ThreadId, environmentId: EnvironmentId) => void;
  onClose: () => void;
}) {
  const {
    entries,
    scope = "global",
    threadCount,
    globalCount,
    onChangeScope,
    stashShortcutLabel,
    composerFormRef,
    onRestore,
    onDelete,
    onUpdateComment,
    onOpenThread,
    onClose,
  } = props;
  const modelKeys = useAtomValue(modelMentionKeysAtom(props.environmentId ?? ""));
  const view = useOwnerWindow();
  const gt = useGT();
  const m = useMessages();
  const [highlightedId, setHighlightedId] = useState<string | null>(entries[0]?.id ?? null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [draftComment, setDraftComment] = useState("");

  const highlightedEntry = entries.find((entry) => entry.id === highlightedId) ?? entries[0];
  const isEditingHighlightedComment =
    editingCommentId !== null && highlightedEntry?.id === editingCommentId;
  const drawerRef = useRef<HTMLDivElement>(null);
  const commentInputRef = useRef<HTMLTextAreaElement | null>(null);
  const focusBeforeOpenRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isEditingHighlightedComment) {
      const input = commentInputRef.current;
      if (input) {
        input.focus({ preventScroll: true });
        const end = input.value.length;
        input.setSelectionRange(end, end);
      }
    }
  }, [isEditingHighlightedComment]);

  const startEditingComment = (entry: PromptStashEntry) => {
    if (!onUpdateComment) return;
    setEditingCommentId(entry.id);
    setDraftComment(entry.comment ?? "");
  };

  const saveComment = () => {
    if (!highlightedEntry || !onUpdateComment) return;
    onUpdateComment(highlightedEntry.id, draftComment);
    setEditingCommentId(null);
    drawerRef.current?.focus({ preventScroll: true });
  };

  const cancelEditComment = () => {
    setEditingCommentId(null);
    drawerRef.current?.focus({ preventScroll: true });
  };

  // Both listeners read entries, highlight and callbacks at event time, so they subscribe
  // once for the menu's lifetime instead of on every highlight change.
  const closeOnOutsidePointer = useEffectEvent((event: PointerEvent) => {
    const drawer = drawerRef.current;
    if (
      (drawer && event.composedPath().includes(drawer)) ||
      (isElementOfAnyWindow(event.target) &&
        event.target.closest('[data-prompt-stash-badge="true"]'))
    ) {
      return;
    }
    onClose();
  });

  const handleDelete = (entry: PromptStashEntry) => {
    const index = entries.findIndex(({ id }) => id === entry.id);
    const neighbor = entries[index + 1] ?? entries[index - 1];
    setHighlightedId(neighbor?.id ?? null);
    onDelete(entry);
  };

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    const drawer = drawerRef.current;
    if (!drawer) return;
    const target = event.target;
    if (!isElementOfAnyWindow(target)) return;
    if (isEditingHighlightedComment) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelEditComment();
        return;
      }
      if (isStashCommentShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        commentInputRef.current?.focus({ preventScroll: true });
        return;
      }
      return;
    }
    // Escape from any composer control (such as Stop voice input) closes the drawer, because
    // dictation leaves Escape to it; other keys stay with the composer's buttons.
    if (event.key === "Escape") {
      if (!stashDrawerTakesEscape(drawer, target)) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      const focusBeforeOpen = focusBeforeOpenRef.current;
      if (focusBeforeOpen?.isConnected) focusBeforeOpen.focus({ preventScroll: true });
      return;
    }
    if (
      target !== view.document.body &&
      !target.closest('[data-prompt-stash-badge="true"]') &&
      !drawer.contains(target) &&
      !composerFormRef.current?.querySelector(COMPOSER_TEXTBOX_SELECTOR)?.contains(target)
    ) {
      return;
    }
    if (isStashCommentShortcut(event)) {
      if (!highlightedEntry || !onUpdateComment) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      startEditingComment(highlightedEntry);
      return;
    }
    const motionOffset = stashMotionDirection(event);
    if (motionOffset !== null) {
      if (entries.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const currentIndex = entries.findIndex((entry) => entry.id === highlightedEntry?.id);
      const normalizedIndex = currentIndex >= 0 ? currentIndex : motionOffset === 1 ? -1 : 0;
      const nextIndex = (normalizedIndex + motionOffset + entries.length) % entries.length;
      setHighlightedId(entries[nextIndex]?.id ?? null);
      const nextButton =
        drawer.querySelectorAll<HTMLButtonElement>("[data-stash-restore]")[nextIndex];
      nextButton?.scrollIntoView({ block: "nearest" });
      if (drawer.contains(view.document.activeElement)) {
        nextButton?.focus({ preventScroll: true });
      }
      return;
    }
    if (event.key === "Enter") {
      if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) {
        // A focused restore button would otherwise fire its native click.
        if (drawer.contains(target) && target.closest("[data-stash-restore]")) {
          event.preventDefault();
        }
        return;
      }
      // Enter on a restore button follows the highlight, which can move without focus.
      if (
        drawer.contains(target) &&
        target.closest("button[aria-label]:not([data-stash-restore])")
      ) {
        return;
      }
      if (!highlightedEntry) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      suppressHeldKey("Enter", composerFormRef.current);
      onRestore(highlightedEntry);
      return;
    }
    if (isStashDeleteShortcut(event)) {
      if (!highlightedEntry) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      suppressHeldKey("Backspace", composerFormRef.current);
      handleDelete(highlightedEntry);
    }
  });

  const focusOnOpen = useEffectEvent(() => {
    const drawer = drawerRef.current;
    const active = view.document.activeElement as HTMLElement | null;
    if (!drawer || !active || active === view.document.body || drawer.contains(active)) return;
    // StrictMode replays this effect after focus has moved, so keep the first opener.
    if (typeof active.focus === "function" && !focusBeforeOpenRef.current) {
      focusBeforeOpenRef.current = active;
    }
    if (active.closest('[data-prompt-stash-badge="true"], [role="dialog"], [role="alertdialog"]')) {
      return;
    }
    const textbox = composerFormRef.current?.querySelector<HTMLElement>(COMPOSER_TEXTBOX_SELECTOR);
    if (textbox?.contains(active)) return;
    const disabledSelector =
      ':disabled, [aria-disabled="true"], [aria-readonly="true"], [contenteditable="false"]';
    if (textbox && !textbox.matches(disabledSelector)) textbox.focus({ preventScroll: true });
    if (!textbox?.contains(view.document.activeElement)) drawer.focus({ preventScroll: true });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the drawer's form, moves initial focus when opened from outside the composer and subscribes capture-phase listeners
  useEffect(() => {
    const drawer = drawerRef.current;
    if (drawer) drawerForms.set(drawer, composerFormRef);
    focusOnOpen();
    const onPointerDown = (event: PointerEvent) => closeOnOutsidePointer(event);
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event);
    view.document.addEventListener("pointerdown", onPointerDown, true);
    view.addEventListener("keydown", onKeyDown, true);
    return () => {
      view.document.removeEventListener("pointerdown", onPointerDown, true);
      view.removeEventListener("keydown", onKeyDown, true);
    };
  }, [composerFormRef, view]);

  return (
    <div
      ref={drawerRef}
      tabIndex={-1}
      className="flex min-h-0 flex-col focus:outline-none"
      data-composer-stash-drawer="true"
      data-stash-scope={scope}
    >
      {highlightedEntry ? (
        <StashEntryInspector
          entry={highlightedEntry}
          environmentId={props.environmentId ?? null}
          editing={isEditingHighlightedComment}
          draftComment={draftComment}
          commentInputRef={commentInputRef}
          onDraftCommentChange={setDraftComment}
          onStartEditComment={
            onUpdateComment ? () => startEditingComment(highlightedEntry) : undefined
          }
          onSaveComment={saveComment}
          onCancelEditComment={cancelEditComment}
          onOpenThread={onOpenThread}
        />
      ) : null}
      <ComposerBanner.Root className="flex min-h-0 flex-col after:shrink-0">
        <ComposerBanner.Row
          render={<button type="button" />}
          aria-label={gt`Close stash`}
          aria-expanded="true"
          onPointerDown={(event) => event.preventDefault()}
          onClick={onClose}
        >
          <ComposerBanner.Icon>
            <BookmarkIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="text-muted-foreground">
            {scope === "thread" ? "Thread stash" : "Global stash"}
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            {onChangeScope ? (
              <span
                className="flex items-center gap-1"
                onClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.preventDefault()}
              >
                <button
                  type="button"
                  data-stash-scope-tab="thread"
                  className={cn(
                    "cursor-pointer rounded px-1.5 py-0.5 text-2xs transition-colors",
                    scope === "thread"
                      ? "bg-accent text-accent-foreground font-medium"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => onChangeScope("thread")}
                >
                  Thread{threadCount !== undefined ? ` (${threadCount})` : ""}
                </button>
                <button
                  type="button"
                  data-stash-scope-tab="global"
                  className={cn(
                    "cursor-pointer rounded px-1.5 py-0.5 text-2xs transition-colors",
                    scope === "global"
                      ? "bg-accent text-accent-foreground font-medium"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => onChangeScope("global")}
                >
                  Global{globalCount !== undefined ? ` (${globalCount})` : ""}
                </button>
              </span>
            ) : null}
            <ComposerBanner.Count>{entries.length}</ComposerBanner.Count>
            <ComposerBanner.ToggleIcon expanded />
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        <ComposerBanner.Scroll className="flex flex-col">
          <ComposerBanner.Children render={<ul role="list" />} aria-label={gt`Stashed prompts`}>
            {entries.length === 0 ? (
              <ComposerBanner.Row render={<li />}>
                <ComposerBanner.Icon />
                <ComposerBanner.Content className="text-muted-foreground">
                  {scope === "thread"
                    ? "Nothing in this thread's stash yet."
                    : "Nothing in the global stash yet."}
                  {stashShortcutLabel ? (
                    <>
                      {" "}
                      <T>
                        Press <Var>{stashShortcutLabel}</Var> with a prompt in the composer to stash
                        it.
                      </T>
                    </>
                  ) : null}
                </ComposerBanner.Content>
              </ComposerBanner.Row>
            ) : (
              entries.map((entry) => {
                const { text: snippet, direction } = stashEntrySnippet(entry, m, modelKeys);
                return (
                  <ComposerBanner.Row
                    render={<li />}
                    key={entry.id}
                    data-stash-entry={entry.id}
                    data-highlighted={highlightedEntry?.id === entry.id || undefined}
                    className={cn(
                      "relative rounded-sm",
                      highlightedEntry?.id === entry.id &&
                        "bg-accent text-accent-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
                    )}
                    onMouseMove={() => {
                      if (highlightedId !== entry.id && !isEditingHighlightedComment) {
                        setHighlightedId(entry.id);
                      }
                    }}
                    onFocus={() => setHighlightedId(entry.id)}
                  >
                    <ComposerBanner.Icon>
                      <FileTextIcon />
                    </ComposerBanner.Icon>
                    <ComposerBanner.Content>
                      <button
                        type="button"
                        className="min-w-0 flex-1 cursor-pointer text-start break-words text-foreground/80 line-clamp-3 outline-none before:absolute before:inset-0 before:rounded-sm focus-visible:before:ring-2 focus-visible:before:ring-inset focus-visible:before:ring-ring"
                        data-stash-restore={entry.id}
                        dir={direction}
                        aria-label={gt`Restore stashed prompt: ${{ snippet }}`}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => onRestore(entry)}
                      >
                        {snippet}
                      </button>
                    </ComposerBanner.Content>
                    <ComposerBanner.Actions>
                      {entry.comment ? (
                        <MessageSquareTextIcon
                          aria-label="Has comment"
                          className="size-3 shrink-0 text-muted-foreground"
                        />
                      ) : null}
                      {entry.pendingImageCount ? (
                        <span className="shrink-0 text-muted-foreground">
                          {gt`${plural(
                            { count: entry.pendingImageCount },
                            {
                              one: part`saving ${{ count: entry.pendingImageCount }} image…`,
                              other: part`saving ${{ count: entry.pendingImageCount }} images…`,
                            },
                          )}`}
                        </span>
                      ) : missingImageCount(entry) > 0 ? (
                        <span className="shrink-0 text-warning-foreground">
                          {gt`${plural(
                            { count: missingImageCount(entry) },
                            {
                              one: part`${{ count: missingImageCount(entry) }} image dropped`,
                              other: part`${{ count: missingImageCount(entry) }} images dropped`,
                            },
                          )}`}
                        </span>
                      ) : null}
                      {entry.attachments.length > 0 ? (
                        <span className="flex shrink-0 items-center -space-x-1.5">
                          {entry.attachments.slice(0, 3).map((attachment) => (
                            <img
                              key={attachment.id}
                              src={attachment.dataUrl}
                              alt=""
                              aria-hidden="true"
                              className="size-4 rounded border border-border/70 object-cover"
                            />
                          ))}
                        </span>
                      ) : null}
                      {(entry.files?.length ?? 0) > 0 ? (
                        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
                          <FileIcon className="size-3" aria-hidden />
                          {entry.files!.length}
                        </span>
                      ) : null}
                      <time
                        dateTime={entry.createdAt}
                        className="shrink-0 text-muted-foreground tabular-nums max-sm:hidden"
                      >
                        <RelativeTime timestamp={entry.createdAt} />
                      </time>
                      <ComposerBanner.Dismiss
                        className="z-10"
                        aria-label={gt`Delete stashed prompt`}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => handleDelete(entry)}
                      />
                    </ComposerBanner.Actions>
                  </ComposerBanner.Row>
                );
              })
            )}
          </ComposerBanner.Children>
        </ComposerBanner.Scroll>
      </ComposerBanner.Root>
    </div>
  );
});
