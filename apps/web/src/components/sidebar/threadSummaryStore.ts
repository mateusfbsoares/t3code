import { isAnyThreadWindowInView, subscribeThreadWindowVisibility } from "~/threadPopoutStore";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useCallback, useSyncExternalStore } from "react";

import { useThreadSnippet } from "./threadSnippetStore";

const POLL_MS = 3_000;
const MISSING_POLL_MS = 60_000;
const MANUAL_TITLES_STORAGE_KEY = "t3code:sidebar:manual-title-threads";

export interface ThreadSummary {
  readonly title: string;
  readonly description: string;
}

function readSummary(value: unknown): ThreadSummary | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const title =
    typeof record.title === "string"
      ? record.title
      : typeof record.subtitle === "string"
        ? record.subtitle
        : null;
  const description = typeof record.description === "string" ? record.description : null;
  return title !== null && description !== null ? { title, description } : null;
}

/** Reads the file the thread-summaries service writes, keeping unchanged entries identical. */
export function parseThreadSummaries(
  text: string,
  previous: ReadonlyMap<string, ThreadSummary>,
): ReadonlyMap<string, ThreadSummary> | null {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return null;
  }
  return readThreadSummaries(file, previous);
}

function readThreadSummaries(file: unknown, previous: ReadonlyMap<string, ThreadSummary>) {
  if (
    typeof file !== "object" ||
    file === null ||
    !("environmentId" in file) ||
    !("threads" in file) ||
    typeof file.threads !== "object" ||
    file.threads === null
  ) {
    return null;
  }
  const next = new Map<string, ThreadSummary>();
  for (const [threadId, value] of Object.entries(file.threads)) {
    const parsed = readSummary(value);
    if (parsed === null) continue;
    const key = `${String(file.environmentId)}:${threadId}`;
    const old = previous.get(key);
    next.set(
      key,
      old?.title === parsed.title && old.description === parsed.description ? old : parsed,
    );
  }
  return next;
}

function readTitleHistory(file: unknown): ReadonlyMap<string, readonly string[]> {
  const { environmentId, titleHistory } = file as {
    environmentId: string;
    titleHistory?: unknown;
  };
  const result = new Map<string, readonly string[]>();
  if (typeof titleHistory !== "object" || titleHistory === null) return result;
  for (const [threadId, titles] of Object.entries(titleHistory)) {
    if (Array.isArray(titles) && titles.every((title) => typeof title === "string")) {
      const key = `${environmentId}:${threadId}`;
      const previous = titleHistories.get(key);
      result.set(
        key,
        previous?.length === titles.length &&
          previous.every((title, index) => title === titles[index])
          ? previous
          : titles,
      );
    }
  }
  return result;
}

const EMPTY_HISTORY: readonly string[] = [];
let titleHistories: ReadonlyMap<string, readonly string[]> = new Map();

export function useThreadTitleHistory(environmentId: EnvironmentId, threadId: ThreadId) {
  const key = `${environmentId}:${threadId}`;
  return useSyncExternalStore(
    useThreadSubscription(key),
    () => titleHistories.get(key) ?? EMPTY_HISTORY,
    () => EMPTY_HISTORY,
  );
}

let summaries: ReadonlyMap<string, ThreadSummary> = new Map();
let manualTitleKeys: ReadonlySet<string> = new Set();
let manualTitlesLoaded = false;
let stateSnapshot = { summaries, manualTitleKeys };
let loadedText = "";
let loadedVersion: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let loading = false;
let releaseVisibility: (() => void) | undefined;
const listeners = new Set<() => void>();
const threadListeners = new Map<string, Set<() => void>>();
let readerCount = 0;

function notifyListeners(previousHistory = titleHistories) {
  const previous = stateSnapshot;
  stateSnapshot = { summaries, manualTitleKeys };
  for (const listener of listeners) listener();
  for (const [key, callbacks] of threadListeners) {
    if (
      previous.summaries.get(key) === summaries.get(key) &&
      previous.manualTitleKeys.has(key) === manualTitleKeys.has(key) &&
      previousHistory.get(key) === titleHistories.get(key)
    )
      continue;
    for (const callback of callbacks) callback();
  }
}

function readManualTitleKeysFromStorage(): ReadonlySet<string> {
  try {
    const raw = window.localStorage.getItem(MANUAL_TITLES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((entry): entry is string => typeof entry === "string"));
  } catch {
    return new Set();
  }
}

function ensureManualTitlesLoaded(): ReadonlySet<string> {
  if (!manualTitlesLoaded) {
    manualTitlesLoaded = true;
    manualTitleKeys = readManualTitleKeysFromStorage();
    stateSnapshot = { summaries, manualTitleKeys };
  }
  return manualTitleKeys;
}

function writeManualTitleKeysToStorage(keys: ReadonlySet<string>) {
  try {
    window.localStorage.setItem(MANUAL_TITLES_STORAGE_KEY, JSON.stringify([...keys]));
  } catch {
    // Ignore storage quota or unavailable localStorage errors.
  }
}

function handleStorage(event: StorageEvent) {
  if (event.key !== MANUAL_TITLES_STORAGE_KEY) return;
  manualTitlesLoaded = true;
  manualTitleKeys = readManualTitleKeysFromStorage();
  notifyListeners();
}

async function readVersion() {
  const response = await fetch("/thread-summaries.version", { cache: "no-store" });
  if (!response.ok) return null;
  const size = Number(response.headers.get("content-length"));
  if (size > 128) return null;
  const version = (await response.text()).trim();
  return /^[a-zA-Z0-9_-]{8,96}$/.test(version) ? version : null;
}

async function load() {
  clearTimeout(timer);
  timer = undefined;
  if (loading || !isAnyThreadWindowInView()) return;
  loading = true;
  let delay = MISSING_POLL_MS;
  try {
    const version = await readVersion().catch(() => null);
    if (version === null || version !== loadedVersion) {
      const response = await fetch("/thread-summaries.json", { cache: "no-cache" });
      const text = response.ok ? await response.text() : "";
      if (text !== "" && text === loadedText) {
        delay = POLL_MS;
        loadedVersion = version;
      } else {
        const file: unknown = text ? JSON.parse(text) : null;
        const next = readThreadSummaries(file, summaries);
        if (next !== null) {
          delay = POLL_MS;
          loadedText = text;
          loadedVersion = version;
          const previousHistory = titleHistories;
          summaries = next;
          titleHistories = readTitleHistory(file);
          notifyListeners(previousHistory);
        }
      }
    } else {
      delay = POLL_MS;
    }
  } catch {
    // The service is optional: rows fall back to the latest message.
  } finally {
    loading = false;
    if (readerCount > 0 && isAnyThreadWindowInView()) timer = setTimeout(() => void load(), delay);
  }
}

const loadWhenVisible = () => void load();

function subscribe(listener: () => void, key?: string) {
  ensureManualTitlesLoaded();
  if (readerCount++ === 0) {
    releaseVisibility = subscribeThreadWindowVisibility(loadWhenVisible);
    window.addEventListener("storage", handleStorage);
    void load();
  }
  let target = listeners;
  if (key !== undefined) {
    target = threadListeners.get(key) ?? new Set();
    threadListeners.set(key, target);
  }
  target.add(listener);
  return () => {
    target.delete(listener);
    if (key !== undefined && target.size === 0) threadListeners.delete(key);
    if (--readerCount > 0) return;
    releaseVisibility?.();
    releaseVisibility = undefined;
    window.removeEventListener("storage", handleStorage);
    clearTimeout(timer);
    timer = undefined;
  };
}

function useThreadSubscription(key: string | null) {
  return useCallback(
    (listener: () => void) => (key === null ? () => {} : subscribe(listener, key)),
    [key],
  );
}

/** Whether the user manually renamed this thread and locked its title against generated titles. */
export function hasManualThreadTitle(environmentId: EnvironmentId, threadId: ThreadId): boolean {
  return ensureManualTitlesLoaded().has(`${environmentId}:${threadId}`);
}

/** Reactively reports whether a thread's title is locked against live generated titles. */
export function useManualThreadTitle(environmentId: EnvironmentId, threadId: ThreadId): boolean {
  const key = `${environmentId}:${threadId}`;
  return useSyncExternalStore(
    useThreadSubscription(key),
    () => ensureManualTitlesLoaded().has(key),
    () => false,
  );
}

/** Keeps a manually renamed thread's title instead of overriding it with generated titles. */
export function lockManualThreadTitle(environmentId: EnvironmentId, threadId: ThreadId): void {
  const key = `${environmentId}:${threadId}`;
  const current = ensureManualTitlesLoaded();
  if (current.has(key)) return;
  const next = new Set(current);
  next.add(key);
  manualTitleKeys = next;
  writeManualTitleKeysToStorage(next);
  notifyListeners();
}

/** Resumes showing live generated titles for a previously manually renamed thread. */
export function unlockManualThreadTitle(environmentId: EnvironmentId, threadId: ThreadId): void {
  const key = `${environmentId}:${threadId}`;
  const current = ensureManualTitlesLoaded();
  if (!current.has(key)) return;
  const next = new Set(current);
  next.delete(key);
  manualTitleKeys = next;
  writeManualTitleKeysToStorage(next);
  notifyListeners();
}

/** The generated title right now, for a title read once, such as in an event handler. */
export function readThreadSummaryTitle(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): string | null {
  const key = `${environmentId}:${threadId}`;
  if (ensureManualTitlesLoaded().has(key)) return null;
  return summaries.get(key)?.title ?? null;
}

const subscribeNever = () => () => {};

/** Threads under their generated titles, so a list of them is matched and labelled like the sidebar. */
export function useThreadSummaryShells<
  T extends {
    readonly environmentId: EnvironmentId;
    readonly id: ThreadId;
    readonly title: string;
  },
>(shells: ReadonlyArray<T>, enabled = true): ReadonlyArray<T> {
  const current = useSyncExternalStore(
    enabled ? subscribe : subscribeNever,
    () => (enabled ? stateSnapshot : null),
    () => (enabled ? stateSnapshot : null),
  );
  if (!current) return shells;
  return withSummaryTitles(shells, current.summaries, current.manualTitleKeys);
}

// Search caches what it derives from a thread by object, so a renamed thread stays the same object.
const renamedShells = new WeakMap<object, { readonly title: string }>();

export function withSummaryTitles<
  T extends {
    readonly environmentId: EnvironmentId;
    readonly id: ThreadId;
    readonly title: string;
  },
>(
  shells: ReadonlyArray<T>,
  titles: ReadonlyMap<string, ThreadSummary>,
  lockedManualKeys?: ReadonlySet<string>,
): ReadonlyArray<T> {
  return shells.map((shell) => {
    const key = `${shell.environmentId}:${shell.id}`;
    if (lockedManualKeys?.has(key)) return shell;
    const title = titles.get(key)?.title;
    if (!title) return shell;
    const known = renamedShells.get(shell) as typeof shell | undefined;
    if (known?.title === title) return known;
    const renamed = { ...shell, title };
    renamedShells.set(shell, renamed);
    return renamed;
  });
}

/** Returns the generated title for a thread when the thread-summaries service has written one. */
export function useThreadSummaryTitle(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): string | null {
  const key = threadId === null ? null : `${environmentId}:${threadId}`;
  return useSyncExternalStore(
    useThreadSubscription(key),
    () => {
      if (key === null || ensureManualTitlesLoaded().has(key)) return null;
      return summaries.get(key)?.title ?? null;
    },
    () => null,
  );
}

/**
 * The generated title and description for a thread, or without the service no title override and
 * the latest message as the description. Manually renamed threads keep their manual title while
 * still showing the generated description.
 */
export function useThreadLines(
  thread: {
    readonly environmentId: EnvironmentId;
    readonly id: ThreadId;
    readonly updatedAt: string;
    readonly itemCount: number;
    readonly visibleItemCount: number;
  },
  preview = false,
): { readonly title: string | null; readonly description: string | null } {
  const gt = useGT();
  const key = `${thread.environmentId}:${thread.id}`;
  const subscribeToThread = useThreadSubscription(key);
  const summary = useSyncExternalStore(
    subscribeToThread,
    () => summaries.get(key) ?? null,
    () => null,
  );
  const isManualTitle = useSyncExternalStore(
    subscribeToThread,
    () => ensureManualTitlesLoaded().has(key),
    () => false,
  );
  const snippet = useThreadSnippet({
    environmentId: thread.environmentId,
    threadId: thread.id,
    updatedAt: thread.updatedAt,
    enabled: !preview && summary === null && (thread.itemCount > 0 || thread.visibleItemCount > 0),
  });
  if (summary !== null && !preview) {
    return isManualTitle ? { title: null, description: summary.description } : summary;
  }
  if (snippet === null) return { title: null, description: null };
  return {
    title: null,
    description: snippet.role === "user" ? gt`You: ${{ text: snippet.text }}` : snippet.text,
  };
}
