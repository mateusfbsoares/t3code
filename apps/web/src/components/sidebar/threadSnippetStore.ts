import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useSyncExternalStore } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadStateAtom } from "~/state/threads";

const STORAGE_KEY = "t3code:sidebar:thread-snippets";
const MAX_CACHED_SNIPPETS = 200;
const MAX_SNIPPET_LENGTH = 140;
const MAX_CONCURRENT_FETCHES = 2;
const FETCH_TIMEOUT_MS = 5_000;

export interface ThreadSnippet {
  readonly role: "user" | "assistant";
  readonly text: string;
}

interface CachedThreadSnippet extends ThreadSnippet {
  readonly updatedAt: string;
}

type SnippetMessage = Pick<
  OrchestrationV2ConversationMessage,
  "role" | "text" | "workflowScript" | "notification" | "idleCompaction"
>;

/** Collapses markdown and whitespace into a compact single-line preview. */
export function formatSnippetText(raw: string): string {
  const cleaned = raw
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(^|\n)\s*(?:#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)/g, " ")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= MAX_SNIPPET_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_SNIPPET_LENGTH - 1).trimEnd()}…`;
}

/** Picks the latest non-empty user prompt or assistant answer from a thread's messages. */
export function extractLatestThreadSnippet(
  messages: ReadonlyArray<SnippetMessage>,
): ThreadSnippet | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (
      !message ||
      message.role === "system" ||
      message.workflowScript === true ||
      message.notification !== undefined ||
      message.idleCompaction !== undefined
    ) {
      continue;
    }
    const text = formatSnippetText(message.text);
    if (text.length > 0) {
      return { role: message.role, text };
    }
  }
  return null;
}

const cache = new Map<string, CachedThreadSnippet | null>();
const listenersByKey = new Map<string, Set<() => void>>();
const fetchedUpdatedAt = new Map<string, string>();

interface QueueItem {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly updatedAt: string;
}

const queue = new Map<string, QueueItem>();
const inFlight = new Set<string>();
let storageLoaded = false;
let persistTimer: ReturnType<typeof setTimeout> | undefined;

function loadStorageOnce() {
  if (storageLoaded) return;
  storageLoaded = true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    for (const [key, value] of Object.entries(parsed)) {
      if (
        value &&
        typeof value === "object" &&
        "updatedAt" in value &&
        "role" in value &&
        "text" in value &&
        typeof value.updatedAt === "string" &&
        (value.role === "user" || value.role === "assistant") &&
        typeof value.text === "string"
      ) {
        cache.set(key, {
          updatedAt: value.updatedAt,
          role: value.role,
          text: value.text,
        });
      }
    }
    trimMemory();
  } catch {
    // Ignore corrupt or unavailable localStorage.
  }
}

function schedulePersist() {
  if (persistTimer !== undefined) return;
  persistTimer = setTimeout(() => {
    persistTimer = undefined;
    try {
      const entries = [...cache.entries()]
        .filter((entry): entry is [string, CachedThreadSnippet] => entry[1] !== null)
        .slice(-MAX_CACHED_SNIPPETS);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // Ignore storage quota errors.
    }
  }, 500);
}

function notifyKey(key: string) {
  const listeners = listenersByKey.get(key);
  if (!listeners) return;
  for (const listener of listeners) listener();
}

function trimMemory() {
  for (const key of cache.keys()) {
    if (cache.size <= MAX_CACHED_SNIPPETS) break;
    if (!listenersByKey.has(key)) {
      cache.delete(key);
      fetchedUpdatedAt.delete(key);
    }
  }
  for (const key of fetchedUpdatedAt.keys()) {
    if (fetchedUpdatedAt.size <= MAX_CACHED_SNIPPETS) break;
    if (!listenersByKey.has(key) && !cache.has(key)) fetchedUpdatedAt.delete(key);
  }
}

function setCachedSnippet(key: string, next: CachedThreadSnippet | null) {
  const prev = cache.get(key) ?? null;
  if (
    prev === next ||
    (prev !== null &&
      next !== null &&
      prev.updatedAt === next.updatedAt &&
      prev.role === next.role &&
      prev.text === next.text)
  ) {
    return;
  }
  // Keep recently updated entries at the end so eviction drops the oldest ones.
  cache.delete(key);
  cache.set(key, next);
  trimMemory();
  notifyKey(key);
  schedulePersist();
}

function pumpQueue() {
  while (inFlight.size < MAX_CONCURRENT_FETCHES && queue.size > 0) {
    const first = queue.entries().next();
    if (first.done) break;
    const [key, item] = first.value;
    queue.delete(key);
    if (inFlight.has(key)) continue;
    startFetch(item);
  }
}

function startFetch(item: QueueItem) {
  inFlight.add(item.key);
  let settled = false;
  let unmount: (() => void) | null = null;
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const finish = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    unsubscribe?.();
    unmount?.();
    inFlight.delete(item.key);
    trimMemory();
    pumpQueue();
  };

  try {
    const atom = environmentThreadStateAtom(item.environmentId, item.threadId);
    const inspect = () => {
      const result = appAtomRegistry.get(atom);
      if (!AsyncResult.isSuccess(result)) return;
      const state = result.value;
      if (state.status === "deleted" || Option.isSome(state.error)) {
        fetchedUpdatedAt.set(item.key, item.updatedAt);
        finish();
        return;
      }
      if (Option.isSome(state.data)) {
        const snippet = extractLatestThreadSnippet(state.data.value.messages);
        if (snippet !== null) {
          fetchedUpdatedAt.set(item.key, item.updatedAt);
          setCachedSnippet(item.key, { ...snippet, updatedAt: item.updatedAt });
          finish();
          return;
        }
        if (state.status === "live") {
          fetchedUpdatedAt.set(item.key, item.updatedAt);
          setCachedSnippet(item.key, null);
          finish();
        }
      } else if (state.status === "live") {
        fetchedUpdatedAt.set(item.key, item.updatedAt);
        finish();
      }
    };

    unmount = appAtomRegistry.mount(atom);
    unsubscribe = appAtomRegistry.subscribe(atom, inspect);
    inspect();
    if (!settled) {
      timer = setTimeout(() => {
        fetchedUpdatedAt.set(item.key, item.updatedAt);
        finish();
      }, FETCH_TIMEOUT_MS);
    }
  } catch {
    finish();
  }
}

function enqueueSnippetRefresh(item: QueueItem) {
  if (fetchedUpdatedAt.get(item.key) === item.updatedAt) return;
  const existing = cache.get(item.key);
  if (existing && existing.updatedAt === item.updatedAt) {
    fetchedUpdatedAt.set(item.key, item.updatedAt);
    return;
  }
  if (inFlight.has(item.key)) return;
  queue.set(item.key, item);
  pumpQueue();
}

/**
 * Returns a single-line deterministic snippet of the latest user prompt or assistant reply
 * for a sidebar thread row, refreshing whenever `updatedAt` changes.
 */
export function useThreadSnippet(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly updatedAt: string;
  readonly enabled: boolean;
}): ThreadSnippet | null {
  loadStorageOnce();
  const key = `${input.environmentId}:${input.threadId}`;
  const cached = useSyncExternalStore(
    (onStoreChange) => {
      let set = listenersByKey.get(key);
      if (!set) {
        set = new Set();
        listenersByKey.set(key, set);
      }
      set.add(onStoreChange);
      return () => {
        set.delete(onStoreChange);
        if (set.size === 0) {
          listenersByKey.delete(key);
          trimMemory();
        }
      };
    },
    () => cache.get(key) ?? null,
    () => null,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules a throttled read of the thread's latest message when its updatedAt advances
  useEffect(() => {
    if (!input.enabled) return;
    enqueueSnippetRefresh({
      key,
      environmentId: input.environmentId,
      threadId: input.threadId,
      updatedAt: input.updatedAt,
    });
  }, [key, input.environmentId, input.threadId, input.updatedAt, input.enabled]);

  return cached;
}
