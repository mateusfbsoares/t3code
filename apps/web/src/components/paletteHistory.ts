import { useEffect, useState } from "react";
import {
  foldSearchQuery,
  messageMatcher,
  messageSearchTokens,
} from "@t3tools/shared/paletteSearch";
import type { CommandPaletteActionItem, CommandPaletteGroup } from "./CommandPalette.logic";

type Message = { id: string; source: "user" | "assistant"; text: string; prompt?: string };
type HistoryRow = {
  title: string;
  generated: string | null;
  titles: string[];
  descriptions: string[];
  messages: Message[];
  activity: string;
  settled: boolean;
  sideChat?: boolean;
  parentThreadId?: string | null;
};
type Snapshot = {
  version: string;
  environmentId: string;
  threads: Record<string, HistoryRow | null>;
};
type PaletteHistory = { environmentId: string; rows: Map<string, HistoryRow> };
let cachedBase: Snapshot | undefined;

async function readSnapshot(name: string, signal: AbortSignal): Promise<Snapshot> {
  const response = await fetch("/thread-search" + name + ".json", { cache: "no-store", signal });
  if (!response.ok) throw new Error("Search snapshot unavailable");
  const data: Snapshot = await response.json();
  if (!data.version || !data.threads) throw new Error("Invalid snapshot");
  return data;
}

// Fetch only while Ctrl+K is open. A version mismatch means a new base landed between reads.
export function usePaletteHistory(paused: boolean) {
  const [history, setHistory] = useState<PaletteHistory | null>(null);
  useEffect(() => {
    if (paused) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let last = "";
    async function refresh() {
      try {
        const delta = await readSnapshot("", signal);
        const key = JSON.stringify(delta);
        if (key !== last) {
          if (cachedBase?.version !== delta.version) {
            const candidate = await readSnapshot("-base", signal);
            if (!signal.aborted && candidate.version === delta.version) cachedBase = candidate;
          }
          if (cachedBase?.version === delta.version && !signal.aborted) {
            const rows = new Map<string, HistoryRow>();
            for (const [id, row] of Object.entries({ ...cachedBase.threads, ...delta.threads })) {
              if (row) rows.set(id, row);
            }
            setHistory({ environmentId: delta.environmentId, rows });
            last = key;
          }
        }
      } catch {
        // The local service is optional. Native title and full-text search still run.
        if (!signal.aborted) setHistory(null);
        last = "";
      }
      if (!signal.aborted) timer = setTimeout(refresh, 1000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [paused]);
  return history;
}

type Field = {
  source: "title" | "description" | "user" | "assistant";
  text: string;
  id?: string;
  prompt?: string;
};
const prepared = new WeakMap<HistoryRow, { fields: Field[]; folded: string }>();
function prepare(row: HistoryRow) {
  const known = prepared.get(row);
  if (known) return known;
  const titles = new Set([row.title, row.generated, ...row.titles]);
  const fields: Field[] = [];
  for (const text of titles) if (text) fields.push({ source: "title", text });
  for (const text of row.descriptions) if (text) fields.push({ source: "description", text });
  for (let index = 0; index < row.messages.length; index += 1) {
    const message = row.messages[index]!;
    let prompt = message.prompt;
    if (message.source === "assistant" && !prompt) {
      // Messages are newest-first, so the first user message after an assistant reply is its prompt.
      const precedingUser = row.messages.slice(index + 1).find((item) => item.source === "user");
      if (precedingUser) prompt = precedingUser.text;
    }
    fields.push(
      prompt ? { ...message, prompt: prompt.replace(/\s+/g, " ").trim().slice(0, 180) } : message,
    );
  }
  const folded = fields.map((field) => normalize(field.text)).join("\n");
  const value = { fields, folded };
  prepared.set(row, value);
  return value;
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’‘]/g, "'");
}

export function historyMatcher(query: string) {
  const { words, exact } = messageSearchTokens(query);
  const tokens = words.map(normalize).filter(Boolean);
  if (tokens.length === 0) return null;
  const match = messageMatcher(query);
  const parts =
    exact || tokens.length < 2
      ? []
      : tokens.map((word) => ({ word, matches: messageMatcher(word) }));
  return (row: HistoryRow, title: string) => {
    const { fields, folded } = prepare(row);
    const name = normalize(title);
    if (!tokens.every((word) => name.includes(word) || folded.includes(word))) return null;
    if (match(title)) return { source: "current" as const };
    for (const field of fields) {
      const hit = match(field.text);
      if (!hit) continue;
      return excerpt(field, hit.offset, query);
    }
    // Allow words remembered from different parts of the same thread.
    let evidence = null;
    for (const { word, matches } of parts) {
      if (matches(title)) continue;
      let found = false;
      for (const field of fields) {
        const hit = matches(field.text);
        if (hit) {
          evidence ??= excerpt(field, hit.offset, word);
          found = true;
          break;
        }
      }
      if (!found) return null;
    }
    return evidence;
  };
}

function excerpt(field: Field, offset: number, query: string) {
  let start = Math.max(0, offset - 36);
  if (start > 0 && /[\uDC00-\uDFFF]/.test(field.text.charAt(start))) start--;
  const text = field.text.slice(start, offset + 140).replace(/\s+/g, " ");
  return {
    source: field.source,
    snippet: (start ? "…" : "") + text,
    query,
    id: field.id,
    ...(field.prompt ? { prompt: field.prompt } : {}),
  };
}

export function mergeHistoryResults(
  groups: CommandPaletteGroup[],
  matches: CommandPaletteActionItem[],
  label: string,
  query: string,
) {
  if (!query.trim()) return groups;
  const threadByValue = new Map<string, CommandPaletteActionItem>();
  for (const item of matches) {
    threadByValue.set(item.value, item);
  }
  const remaining: CommandPaletteGroup[] = [];
  for (const group of groups) {
    if (group.value.startsWith("threads-")) {
      for (const item of group.items) {
        if (item.kind !== "action") continue;
        const existing = threadByValue.get(item.value);
        if (!existing) {
          threadByValue.set(item.value, item);
        } else if (!existing.threadContentMatch && item.threadContentMatch) {
          const mergedActivityAt =
            (item.activityAt ?? "") > (existing.activityAt ?? "")
              ? item.activityAt
              : existing.activityAt;
          threadByValue.set(item.value, {
            ...existing,
            threadContentMatch: item.threadContentMatch,
            ...(mergedActivityAt ? { activityAt: mergedActivityAt } : {}),
          });
        }
      }
      continue;
    }
    const items = group.items.filter((item) => !threadByValue.has(item.value));
    if (items.length) remaining.push({ ...group, items });
  }
  if (threadByValue.size === 0) return remaining;
  const merged = [...threadByValue.values()].toSorted((left, right) => {
    const secondaryDelta = Number(left.secondary ?? false) - Number(right.secondary ?? false);
    if (secondaryDelta !== 0) return secondaryDelta;
    return (right.activityAt ?? "").localeCompare(left.activityAt ?? "");
  });
  // Preserve direct command shortcuts such as "new" for "New thread".
  const first = remaining[0]?.items[0];
  const commandFirst =
    first &&
    !first.threadRef &&
    typeof first.title === "string" &&
    foldSearchQuery(first.title).startsWith(foldSearchQuery(query));
  remaining.splice(commandFirst ? 1 : 0, 0, { value: "threads-history", label, items: merged });
  return remaining;
}
