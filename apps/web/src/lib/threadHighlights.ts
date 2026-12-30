import { isElementOfAnyWindow, isHTMLElementOfAnyWindow } from "./ownerWindow";

export interface ThreadHighlightAnnotation {
  id: string;
  threadKey: string;
  kind: "highlight";
  messageId: string;
  text: string;
  start: number;
  end: number;
  prefix: string;
  suffix: string;
  comment: string;
  createdAt: number;
  updatedAt: number;
}

export interface ThreadNoteAnnotation {
  id: string;
  threadKey: string;
  kind: "note";
  comment: string;
  createdAt: number;
  updatedAt: number;
}

export type ThreadAnnotation = ThreadHighlightAnnotation | ThreadNoteAnnotation;

export interface SelectionHighlightAnchor {
  messageId: string;
  text: string;
  start: number;
  end: number;
  prefix: string;
  suffix: string;
}

export const THREAD_HIGHLIGHTS_STORAGE_KEY = "t3code:thread-highlights:v1";
const EMPTY_ANNOTATIONS: readonly ThreadAnnotation[] = [];
const CONTEXT_CHARS = 32;

type StoreMap = Record<string, ThreadAnnotation[]>;

let cachedRaw: string | null | undefined = undefined;
let cachedMap: StoreMap = {};
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

function readStoreMap(): StoreMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(THREAD_HIGHLIGHTS_STORAGE_KEY);
    if (raw === cachedRaw) return cachedMap;
    cachedRaw = raw;
    if (!raw) {
      cachedMap = {};
      return cachedMap;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      cachedMap = {};
      return cachedMap;
    }
    const next: StoreMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const valid = value.filter(isValidAnnotation);
      if (valid.length > 0) {
        next[key] = valid;
      }
    }
    cachedMap = next;
    return cachedMap;
  } catch {
    cachedMap = {};
    return cachedMap;
  }
}

function isValidAnnotation(value: unknown): value is ThreadAnnotation {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.threadKey !== "string" ||
    typeof record.comment !== "string" ||
    typeof record.createdAt !== "number" ||
    typeof record.updatedAt !== "number"
  ) {
    return false;
  }
  if (record.kind === "note") return true;
  if (
    record.kind === "highlight" &&
    typeof record.messageId === "string" &&
    typeof record.text === "string" &&
    typeof record.start === "number" &&
    typeof record.end === "number" &&
    typeof record.prefix === "string" &&
    typeof record.suffix === "string"
  ) {
    return true;
  }
  return false;
}

function writeStoreMap(map: StoreMap) {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(map);
    window.localStorage.setItem(THREAD_HIGHLIGHTS_STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedMap = map;
  } catch {
    // Ignore storage quota or private-mode errors.
  }
  notifyListeners();
}

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `hl-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function onStorage(event: StorageEvent) {
  if (event.key !== null && event.key !== THREAD_HIGHLIGHTS_STORAGE_KEY) return;
  const before = cachedMap;
  if (readStoreMap() !== before) notifyListeners();
}

export function subscribeThreadAnnotations(listener: () => void): () => void {
  if (typeof window !== "undefined" && listeners.size === 0) {
    window.addEventListener("storage", onStorage);
    readStoreMap();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined" && listeners.size === 0) {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function getThreadAnnotations(threadKey: string | null): readonly ThreadAnnotation[] {
  if (!threadKey) return EMPTY_ANNOTATIONS;
  const map = listeners.size === 0 ? readStoreMap() : cachedMap;
  return map[threadKey] ?? EMPTY_ANNOTATIONS;
}

export function addThreadHighlight(
  threadKey: string,
  anchor: SelectionHighlightAnchor,
  comment = "",
): ThreadHighlightAnnotation {
  const now = Date.now();
  const item: ThreadHighlightAnnotation = {
    id: generateId(),
    threadKey,
    kind: "highlight",
    messageId: anchor.messageId,
    text: anchor.text,
    start: anchor.start,
    end: anchor.end,
    prefix: anchor.prefix,
    suffix: anchor.suffix,
    comment: comment.trim(),
    createdAt: now,
    updatedAt: now,
  };
  const current = readStoreMap();
  const nextList = [...(current[threadKey] ?? []), item];
  writeStoreMap({ ...current, [threadKey]: nextList });
  return item;
}

export function addThreadNote(threadKey: string, comment: string): ThreadNoteAnnotation {
  const now = Date.now();
  const item: ThreadNoteAnnotation = {
    id: generateId(),
    threadKey,
    kind: "note",
    comment: comment.trim(),
    createdAt: now,
    updatedAt: now,
  };
  const current = readStoreMap();
  const nextList = [...(current[threadKey] ?? []), item];
  writeStoreMap({ ...current, [threadKey]: nextList });
  return item;
}

export function updateThreadAnnotationComment(
  threadKey: string,
  id: string,
  comment: string,
): void {
  const current = readStoreMap();
  const existing = current[threadKey];
  if (!existing) return;
  const trimmed = comment.trim();
  const nextList = existing.map((item) =>
    item.id === id ? { ...item, comment: trimmed, updatedAt: Date.now() } : item,
  );
  writeStoreMap({ ...current, [threadKey]: nextList });
}

export function removeThreadAnnotation(threadKey: string, id: string): void {
  const current = readStoreMap();
  const existing = current[threadKey];
  if (!existing) return;
  const nextList = existing.filter((item) => item.id !== id);
  const nextMap = { ...current };
  if (nextList.length > 0) {
    nextMap[threadKey] = nextList;
  } else {
    delete nextMap[threadKey];
  }
  writeStoreMap(nextMap);
}

interface TextSegment {
  node: Text;
  start: number;
  end: number;
}

function collectTextSegments(root: Element): { text: string; segments: TextSegment[] } {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segments: TextSegment[] = [];
  let text = "";
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const value = textNode.data;
    if (value.length > 0) {
      const start = text.length;
      text += value;
      segments.push({ node: textNode, start, end: text.length });
    }
    current = walker.nextNode();
  }
  return { text, segments };
}

function rangeOffsetInRoot(root: Element, container: Node, offset: number): number | null {
  try {
    const probe = root.ownerDocument.createRange();
    probe.setStart(root, 0);
    probe.setEnd(container, offset);
    return probe.toString().length;
  } catch {
    return null;
  }
}

export function findMessageContainer(node: Node | null, viewport: Element): HTMLElement | null {
  let current: Node | null = node;
  while (current && current !== viewport) {
    if (isHTMLElementOfAnyWindow(current) && current.dataset.messageId) {
      return current;
    }
    current = current.parentNode;
  }
  return null;
}

export function captureSelectionHighlightAnchor(
  viewport: Element,
  selection: Selection | null,
): SelectionHighlightAnchor | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!viewport.contains(range.commonAncestorContainer)) return null;

  const startContainer = findMessageContainer(range.startContainer, viewport);
  const endContainer = findMessageContainer(range.endContainer, viewport);
  if (!startContainer || !endContainer || startContainer !== endContainer) return null;

  const messageId = startContainer.dataset.messageId;
  if (!messageId) return null;

  const start = rangeOffsetInRoot(startContainer, range.startContainer, range.startOffset);
  const end = rangeOffsetInRoot(startContainer, range.endContainer, range.endOffset);
  if (start === null || end === null || end <= start) return null;

  const { text: fullText } = collectTextSegments(startContainer);
  const selectedText = fullText.slice(start, end);
  if (!selectedText.trim()) return null;

  return {
    messageId,
    text: selectedText,
    start,
    end,
    prefix: fullText.slice(Math.max(0, start - CONTEXT_CHARS), start),
    suffix: fullText.slice(end, Math.min(fullText.length, end + CONTEXT_CHARS)),
  };
}

function buildRangeFromOffsets(
  doc: Document,
  segments: TextSegment[],
  start: number,
  end: number,
): Range | null {
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;

  for (const segment of segments) {
    if (!startNode && segment.end > start) {
      startNode = segment.node;
      startOffset = Math.max(0, start - segment.start);
    }
    if (segment.end >= end) {
      endNode = segment.node;
      endOffset = Math.max(0, end - segment.start);
      break;
    }
  }

  if (!startNode || !endNode) return null;
  const range = doc.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

function resolveRangeInContainer(
  container: Element,
  { text: fullText, segments }: ReturnType<typeof collectTextSegments>,
  highlight: ThreadHighlightAnnotation,
): Range | null {
  if (segments.length === 0) return null;

  let matchStart = -1;
  if (
    highlight.start >= 0 &&
    highlight.end <= fullText.length &&
    fullText.slice(highlight.start, highlight.end) === highlight.text
  ) {
    matchStart = highlight.start;
  } else {
    const withContext = `${highlight.prefix}${highlight.text}${highlight.suffix}`;
    const contextIndex = withContext ? fullText.indexOf(withContext) : -1;
    if (contextIndex >= 0) {
      matchStart = contextIndex + highlight.prefix.length;
    } else {
      matchStart = fullText.indexOf(highlight.text);
    }
  }

  if (matchStart < 0) return null;
  return buildRangeFromOffsets(
    container.ownerDocument,
    segments,
    matchStart,
    matchStart + highlight.text.length,
  );
}

export function resolveHighlightRange(
  viewport: Element,
  highlight: ThreadHighlightAnnotation,
): Range | null {
  const container = viewport.querySelector(
    `[data-message-id="${CSS.escape(highlight.messageId)}"]`,
  );
  return container && resolveRangeInContainer(container, collectTextSegments(container), highlight);
}

export interface ResolvedHighlight {
  highlight: ThreadHighlightAnnotation;
  range: Range;
}

export interface HighlightRangeTracker {
  /** Returns the previous array and ranges wherever nothing they depend on changed. */
  resolve(highlights: readonly ThreadHighlightAnnotation[]): readonly ResolvedHighlight[];
  disconnect(): void;
}

interface TrackedHighlight {
  highlight: ThreadHighlightAnnotation;
  container: Element | undefined;
  resolved: ResolvedHighlight | null;
}

function sameAnchor(a: ThreadHighlightAnnotation, b: ThreadHighlightAnnotation): boolean {
  return (
    a === b ||
    (a.messageId === b.messageId &&
      a.text === b.text &&
      a.start === b.start &&
      a.end === b.end &&
      a.prefix === b.prefix &&
      a.suffix === b.suffix)
  );
}

function sameBoundaries(a: Range, b: Range): boolean {
  return (
    a.startContainer === b.startContainer &&
    a.startOffset === b.startOffset &&
    a.endContainer === b.endContainer &&
    a.endOffset === b.endOffset
  );
}

/**
 * Keeps highlight ranges for the rendered messages, walking a message's text again only after that
 * message changed. `onMutation` runs for any change that can move text, in any message.
 */
export function trackHighlightRanges(
  viewport: Element,
  onMutation: () => void,
): HighlightRangeTracker {
  let containers: Map<string, Element> | null = null;
  let dirty = new WeakSet<Node>();
  let tracked = new Map<string, TrackedHighlight>();
  let last: readonly ResolvedHighlight[] = [];

  const markMessages = (nodes: NodeList) => {
    for (const node of nodes) {
      if (!isElementOfAnyWindow(node)) continue;
      const messages = [...node.querySelectorAll("[data-message-id]")];
      if (node.hasAttribute("data-message-id")) messages.push(node);
      if (messages.length === 0) continue;
      containers = null;
      // Moving a row collapses the ranges inside it, even when the row and its text stay the same.
      for (const message of messages) dirty.add(message);
    }
  };

  const invalidate = (records: readonly MutationRecord[]): boolean => {
    let moved = false;
    for (const record of records) {
      const messages: Node[] = [];
      let node: Node | null = record.target;
      let ownInterface = false;
      while (node && node !== viewport) {
        if (isElementOfAnyWindow(node)) {
          if (node.hasAttribute("data-thread-highlight-ui")) {
            ownInterface = true;
            break;
          }
          if (node.hasAttribute("data-message-id")) messages.push(node);
        }
        node = node.parentNode;
      }
      if (ownInterface) continue;
      moved = true;
      if (record.type === "attributes") {
        if (record.attributeName === "data-message-id") containers = null;
        continue;
      }
      for (const message of messages) dirty.add(message);
      if (record.type === "childList") {
        markMessages(record.addedNodes);
        markMessages(record.removedNodes);
      }
    }
    return moved;
  };

  const observer = new MutationObserver((records) => {
    if (invalidate(records)) onMutation();
  });
  observer.observe(viewport, {
    attributes: true,
    attributeFilter: ["data-message-id", "data-timeline-row-id"],
    childList: true,
    subtree: true,
    characterData: true,
  });

  return {
    resolve(highlights) {
      // A layout effect can run before the observer hears about the same commit.
      invalidate(observer.takeRecords());
      if (!containers) {
        containers = new Map();
        for (const element of viewport.querySelectorAll("[data-message-id]")) {
          const id = element.getAttribute("data-message-id")!;
          if (!containers.has(id)) containers.set(id, element);
        }
      }
      const texts = new Map<Element, ReturnType<typeof collectTextSegments>>();
      const next = new Map<string, TrackedHighlight>();
      const result: ResolvedHighlight[] = [];
      for (const highlight of highlights) {
        const container = containers.get(highlight.messageId);
        const previous = tracked.get(highlight.id);
        const previousRange = previous?.resolved?.range;
        let resolved: ResolvedHighlight | null = null;
        if (
          previous &&
          previous.container === container &&
          sameAnchor(previous.highlight, highlight) &&
          (!container || !dirty.has(container)) &&
          (!previousRange || container?.contains(previousRange.commonAncestorContainer))
        ) {
          resolved =
            previous.highlight === highlight || !previousRange
              ? previous.resolved
              : { highlight, range: previousRange };
        } else if (container) {
          let text = texts.get(container);
          if (!text) {
            text = collectTextSegments(container);
            texts.set(container, text);
          }
          const range = resolveRangeInContainer(container, text, highlight);
          if (range) {
            resolved =
              previousRange && sameBoundaries(previousRange, range)
                ? previous.highlight === highlight
                  ? previous.resolved
                  : { highlight, range: previousRange }
                : { highlight, range };
          }
        }
        next.set(highlight.id, { highlight, container, resolved });
        if (resolved) result.push(resolved);
      }
      tracked = next;
      dirty = new WeakSet();
      if (result.length !== last.length || result.some((item, index) => item !== last[index])) {
        last = result;
      }
      return last;
    },
    disconnect() {
      observer.disconnect();
    },
  };
}

export function isPointInsideRange(range: Range, clientX: number, clientY: number): boolean {
  const rects = range.getClientRects();
  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects[i];
    if (!rect || rect.width === 0 || rect.height === 0) continue;
    if (
      clientX >= rect.left - 2 &&
      clientX <= rect.right + 2 &&
      clientY >= rect.top - 2 &&
      clientY <= rect.bottom + 2
    ) {
      return true;
    }
  }
  return false;
}
