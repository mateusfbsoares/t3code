import { useAtomValue } from "@effect/atom-react";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
} from "@t3tools/contracts/assistantCitations";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  DELAYED_CTRL_SIDE_CHAT_MS,
  flashCitedRange,
  SHIFT_CITE_EVENT,
  type ShiftCiteDetail,
} from "~/lib/shiftCite";
import {
  type MouseEvent,
  use,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { resolveShortcutCommand, type ShortcutMatchContext } from "~/keybindings";
import {
  captureAssistantTextSelection,
  withCiteClick,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import { isEditableFocused } from "~/lib/editableFocus";
import { useClientSettings } from "~/hooks/useSettings";
import { distanceToRect, lastPointer, type Point, trackPointer } from "~/lib/lastPointer";
import { markReadAloudStart, nearestSpokenWord } from "~/speech/readAloudHighlight";
import {
  intersectSelectionRects,
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
  selectionClipRects,
} from "~/lib/selectionActions";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { findSelectionActionsSlot, isInSelectionActionsSlot } from "~/lib/selectionActionsSlot";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { AssistantSelectionMenu } from "./AssistantSelectionMenu";
import { usePortalContainer } from "../ui/portal-container";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";

/** Reads the highlighted reply text on demand, also while the toolbar itself is not showing. */
export type CitableSelectionHandle = {
  /** The highlighted text, or null when nothing citable is highlighted on screen. */
  read: () => { citation: AssistantCitation; sourceAnchor: AssistantCitationSourceAnchor } | null;
  clear: () => void;
};

export function AssistantSelectionToolbar({
  viewport,
  isWorking,
  threadRef,
  onCite,
  getShortcutContext,
  onAskInSideChat,
  readFromHere,
  citableSelectionRef,
}: {
  viewport: HTMLElement | null;
  isWorking: boolean;
  threadRef: ScopedThreadRef;
  onCite?: (citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) => boolean;
  getShortcutContext?: ((target?: EventTarget | null) => ShortcutMatchContext) | undefined;
  /** Starts a side chat whose unsent draft cites the selection; false keeps the selection. */
  onAskInSideChat?: (citation: AssistantCitation) => boolean;
  /** Reads a reply aloud from the start of the selection. */
  readFromHere?: {
    readonly canRead: (messageId: MessageId) => boolean;
    readonly read: (messageId: MessageId, node: Node, offset: number) => void;
  };
  citableSelectionRef?: Ref<CitableSelectionHandle> | undefined;
}) {
  const [selection, setSelection] = useState<{
    citation: AssistantCitation;
    placement: Pick<
      Parameters<typeof resolveSelectionToolbarPosition>[0],
      "bounds" | "selection" | "anchorLeft" | "releaseX"
    >;
    sourceAnchor: AssistantCitationSourceAnchor & { range: Range };
  } | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const citeButtonRef = useRef<HTMLButtonElement>(null);
  const sideChatButtonRef = useRef<HTMLButtonElement>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  useImperativeHandle(citableSelectionRef, () => ({
    read: () => {
      if (!viewport || hiddenThread) return null;
      const captured = captureAssistantTextSelection(viewport, view.getSelection());
      const messageId = captured?.source.dataset.assistantCitationSource;
      if (
        !captured ||
        !messageId ||
        !isSelectionRectVisible(captured.range.getBoundingClientRect(), [
          viewport.getBoundingClientRect(),
        ])
      ) {
        return null;
      }
      return {
        citation: {
          version: 1,
          ...threadRef,
          messageId: MessageId.make(messageId),
          ...captured.selector,
        },
        sourceAnchor: { source: captured.source, range: captured.range, viewport },
      };
    },
    clear: () => {
      view.getSelection()?.removeAllRanges();
      actionsRef.current?.cancel();
      setSelection(null);
    },
  }));
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const toolbar = toolbarRef.current;
    if (!toolbar || event.isComposing || event.defaultPrevented) return;
    if (citeButtonRef.current || sideChatButtonRef.current) {
      const context = getShortcutContext?.(event.target) ?? {
        editableFocus: isEditableFocused(event.target),
      };
      const command = resolveShortcutCommand(event, keybindings, { context });
      const button =
        command === "chat.citeSelection"
          ? citeButtonRef.current
          : command === "chat.askInSideChat"
            ? sideChatButtonRef.current
            : null;
      if (
        button &&
        !button.disabled &&
        // Screen readers can select reply text while focus stays in the composer.
        (!context.editableFocus ||
          (viewport !== null && captureAssistantTextSelection(viewport, view.getSelection())))
      ) {
        event.preventDefault();
        event.stopPropagation();
        button.click();
        return;
      }
    }
    if (
      backgroundThread ||
      toolbar.contains(event.target as Node) ||
      event.key !== "Tab" ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const action = toolbar.querySelector<HTMLButtonElement>("button:enabled");
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action.focus({ preventScroll: true });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint; its size follows the actions shown
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection || isInSelectionActionsSlot(toolbar)) return;
    const viewport = { width: view.innerWidth, height: view.innerHeight };
    // Set before measuring: a narrow timeline wraps the actions, which changes the height, and
    // an earlier position near the right edge would wrap them sooner.
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: selection.placement.bounds, viewport })}px`;
    const position = resolveSelectionToolbarPosition({
      ...selection.placement,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  });

  const skipCodeBlocks = useClientSettings((settings) => settings.readAloud.skipCodeBlocks);
  const handleReadShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!viewport || !readFromHere || event.isComposing || event.defaultPrevented) return;
    const context = getShortcutContext?.(event.target) ?? {
      editableFocus: isEditableFocused(event.target),
    };
    if (resolveShortcutCommand(event, keybindings, { context }) !== "chat.readFromHere") return;
    const pointer = lastPointer(view);
    // The main chat and a side chat both listen. The selection picks one, or else the mouse.
    if (readingViewport(view, pointer) !== viewport) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    const selected = captureAssistantTextSelection(viewport, view.getSelection());
    const selectedId = selected?.source.dataset.assistantCitationSource;
    if (selected && selectedId && readFromHere.canRead(MessageId.make(selectedId))) {
      const { startContainer, startOffset } = selected.range;
      readFromHere.read(MessageId.make(selectedId), startContainer, startOffset);
      markReadAloudStart(startContainer, startOffset);
      view.getSelection()?.removeAllRanges();
      actionsRef.current?.cancel();
      setSelection(null);
      return;
    }
    const readable = [
      ...viewport.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
    ].filter((source) =>
      readFromHere.canRead(MessageId.make(source.dataset.assistantCitationSource!)),
    );
    const bounds = viewport.getBoundingClientRect();
    const word = nearestSpokenWord(
      readable,
      bounds,
      pointer ?? { x: bounds.left, y: bounds.top },
      skipCodeBlocks,
    );
    if (!word) return;
    readFromHere.read(
      MessageId.make(word.source.dataset.assistantCitationSource!),
      word.node,
      word.offset,
    );
    markReadAloudStart(word.node, word.offset);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to document keydown while this timeline is on screen
  useEffect(() => {
    if (hiddenThread) return;
    trackPointer(view);
    const doc = view.document;
    doc.addEventListener("keydown", handleReadShortcut, true);
    return () => doc.removeEventListener("keydown", handleReadShortcut, true);
  }, [hiddenThread, view]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the working row can move the selection without a scroll or selectionchange
  useEffect(() => {
    if (!isWorking && toolbarRef.current) actionsRef.current?.selectionChanged();
  }, [isWorking]);

  const delayedSideChatCleanupRef = useRef<(() => void) | null>(null);
  const handleShiftCite = useEffectEvent((event: Event) => {
    if (!viewport || hiddenThread) return;
    const { sideChat } = (event as CustomEvent<ShiftCiteDetail>).detail;
    const captured = captureAssistantTextSelection(viewport, view.getSelection());
    const messageId = captured?.source.dataset.assistantCitationSource;
    if (
      !captured ||
      !messageId ||
      !isSelectionRectVisible(captured.range.getBoundingClientRect(), [
        viewport.getBoundingClientRect(),
      ])
    ) {
      return;
    }
    const citation: AssistantCitation = {
      version: 1,
      ...threadRef,
      messageId: MessageId.make(messageId),
      ...captured.selector,
    };
    if (citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) return;

    delayedSideChatCleanupRef.current?.();
    delayedSideChatCleanupRef.current = null;

    if (sideChat) {
      const rangeSnapshot = captured.range.cloneRange();
      if (!onAskInSideChat?.(citation)) return;
      view.getSelection()?.removeAllRanges();
      actionsRef.current?.cancel();
      setSelection(null);
      flashCitedRange(view, captured.source, rangeSnapshot);
      return;
    }

    const rangeSnapshot = captured.range.cloneRange();
    const sourceAnchor: AssistantCitationSourceAnchor = {
      source: captured.source,
      range: captured.range,
      viewport,
    };
    if (!onCite?.(citation, sourceAnchor)) return;
    view.getSelection()?.removeAllRanges();
    actionsRef.current?.cancel();
    setSelection(null);

    if (!onAskInSideChat) return;
    const expiresAt = performance.now() + DELAYED_CTRL_SIDE_CHAT_MS;
    const controller = new AbortController();
    let ctrlDown = false;
    const disarm = () => {
      controller.abort();
      if (delayedSideChatCleanupRef.current === disarm) {
        delayedSideChatCleanupRef.current = null;
      }
    };
    const opts = { capture: true, signal: controller.signal };
    view.addEventListener(
      "keydown",
      (keyEvent) => {
        if (keyEvent.key === "Control") {
          if (
            !keyEvent.repeat &&
            !keyEvent.altKey &&
            !keyEvent.metaKey &&
            !keyEvent.shiftKey &&
            !keyEvent.isComposing &&
            performance.now() <= expiresAt
          ) {
            ctrlDown = true;
          } else if (!keyEvent.repeat) {
            disarm();
          }
          return;
        }
        disarm();
      },
      opts,
    );
    view.addEventListener(
      "keyup",
      (keyEvent) => {
        if (keyEvent.key !== "Control" || !ctrlDown) return;
        disarm();
        const editor = view.document.querySelector<HTMLElement>(
          '[data-citation-comment-editor="true"]',
        );
        const textarea = editor?.querySelector<HTMLTextAreaElement>("textarea");
        if (editor && textarea && textarea.value === "") {
          editor.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          );
          if (onAskInSideChat(citation)) {
            flashCitedRange(view, captured.source, rangeSnapshot);
          }
        }
      },
      opts,
    );
    view.addEventListener("pointerdown", disarm, opts);
    view.addEventListener("blur", disarm, { signal: controller.signal });
    delayedSideChatCleanupRef.current = disarm;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to Shift-selection auto-cite events on this document
  useEffect(() => {
    if (!viewport || hiddenThread) return;
    const doc = view.document;
    doc.addEventListener(SHIFT_CITE_EVENT, handleShiftCite);
    return () => {
      doc.removeEventListener(SHIFT_CITE_EVENT, handleShiftCite);
      delayedSideChatCleanupRef.current?.();
      delayedSideChatCleanupRef.current = null;
    };
  }, [hiddenThread, view, viewport]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to document selectionchange and keydown to track text selections in the viewport
  useEffect(() => {
    if (!viewport) return;
    const clear = () => setSelection(null);
    const update = (releaseX: number | null) => {
      const nativeSelection = view.getSelection();
      const captured = captureAssistantTextSelection(viewport, nativeSelection);
      const messageId = captured?.source.dataset.assistantCitationSource;
      if (!captured || !messageId) {
        clear();
        return;
      }
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRectVisible(rect, [viewportRect])) {
        clear();
        return;
      }
      // A selection can cross blocks with different clipping ancestors.
      const common = captured.range.commonAncestorContainer;
      const walker = view.document.createTreeWalker(common, NodeFilter.SHOW_TEXT);
      let node = common.nodeType === Node.TEXT_NODE ? common : walker.nextNode();
      let visible = false;
      for (; node && !visible; node = walker.nextNode()) {
        if (!captured.range.intersectsNode(node)) continue;
        if (node.parentElement && getComputedStyle(node.parentElement).userSelect === "none")
          continue;
        const fragment = view.document.createRange();
        fragment.selectNodeContents(node);
        if (node === captured.range.startContainer) {
          fragment.setStart(node, captured.range.startOffset);
        }
        if (node === captured.range.endContainer) {
          fragment.setEnd(node, captured.range.endOffset);
        }
        if (!fragment.toString().trim()) continue;
        const lines = Array.from(fragment.getClientRects());
        if (!lines.some((line) => isSelectionRectVisible(line, [viewportRect]))) continue;
        const clips = [viewportRect, ...selectionClipRects(node.parentElement, viewport)];
        visible = lines.some((line) => isSelectionRectVisible(line, clips));
      }
      if (!visible) {
        clear();
        return;
      }
      setSelection({
        sourceAnchor: { source: captured.source, range: captured.range, viewport },
        citation: {
          version: 1,
          ...threadRef,
          messageId: MessageId.make(messageId),
          ...captured.selector,
        },
        placement: {
          // The toolbar may cover the composer to stay below text at the end of the timeline.
          bounds: {
            left: viewportRect.left,
            top: viewportRect.top,
            right: viewportRect.right,
            bottom: view.innerHeight,
          },
          // Text scrolled out of a code block must not push the toolbar away from the rest.
          selection: intersectSelectionRects(rect, [
            viewportRect,
            ...selectionClipRects(
              common.nodeType === Node.ELEMENT_NODE ? (common as Element) : common.parentElement,
              viewport,
            ),
          ]),
          // The message's own edge, so selections without a release point share one column.
          anchorLeft: captured.source.getBoundingClientRect().left,
          releaseX,
        },
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    // Cite and Ask in side chat belong to whichever visible timeline owns the selection; Tab stays foreground-only.
    if (!hiddenThread) view.document.addEventListener("keydown", handleKeyDown, true);
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      view.document.removeEventListener("keydown", handleKeyDown, true);
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [hiddenThread, threadRef, view, viewport]);

  if (!selection) return null;
  const tooLong = selection.citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
  const dismiss = () => {
    actionsRef.current?.cancel();
    setSelection(null);
  };
  const cite = (event: MouseEvent<HTMLButtonElement>) => {
    // Keep the comment beside the selection when Cite was clicked in the header.
    const sourceAnchor = isInSelectionActionsSlot(event.currentTarget)
      ? selection.sourceAnchor
      : withCiteClick(selection.sourceAnchor, event);
    if (tooLong || !onCite?.(selection.citation, sourceAnchor)) return false;
    view.getSelection()?.removeAllRanges();
    dismiss();
    return true;
  };
  const askInSideChat = () => {
    if (tooLong || !onAskInSideChat?.(selection.citation)) return;
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  const { messageId } = selection.citation;
  const readable = readFromHere?.canRead(messageId) === true;
  const read = () => {
    const { range } = selection.sourceAnchor;
    readFromHere?.read(messageId, range.startContainer, range.startOffset);
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  if (!onCite && !onAskInSideChat && !readable) return null;
  const slot = viewport && findSelectionActionsSlot(viewport);
  return createPortal(
    <AssistantSelectionMenu
      ref={toolbarRef}
      headerSlot={slot}
      citeButtonRef={citeButtonRef}
      sideChatButtonRef={sideChatButtonRef}
      tooLong={tooLong}
      onCite={onCite && cite}
      onAskInSideChat={onAskInSideChat && askInSideChat}
      onRead={readable ? read : undefined}
      dismiss={dismiss}
    />,
    slot ?? portalContainer ?? document.body,
  );
}

/** The visible timeline that holds the selection, or else the one at or nearest to the mouse. */
function readingViewport(view: Window, pointer: Point | null) {
  const viewports = [
    ...view.document.querySelectorAll<HTMLElement>("[data-assistant-citation-viewport]"),
  ].filter((element) => element.checkVisibility({ visibilityProperty: true }));
  const selection = view.getSelection();
  const selected = viewports.find((element) => captureAssistantTextSelection(element, selection));
  if (selected || !pointer) return selected ?? viewports[0];
  const distance = (element: HTMLElement) =>
    distanceToRect(pointer, element.getBoundingClientRect());
  return viewports.toSorted((a, b) => distance(a) - distance(b))[0];
}
