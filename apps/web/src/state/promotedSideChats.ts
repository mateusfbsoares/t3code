import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { promotedSideChatsAtom } from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { readEnvironmentThreadRefs, readThreadShell } from "./entities";

export function promoteSideChat(ref: ScopedThreadRef) {
  const promoted = appAtomRegistry.get(promotedSideChatsAtom);
  appAtomRegistry.set(promotedSideChatsAtom, new Set([...promoted, ref.threadId]));
}

/** Titles of the promoted threads the server still deletes or archives along with `parent`. */
export function promotedSideChatTitles(parent: ScopedThreadRef): ReadonlyArray<string> {
  const promoted = appAtomRegistry.get(promotedSideChatsAtom);
  if (promoted.size === 0) return [];
  return readEnvironmentThreadRefs(parent.environmentId).flatMap((ref) => {
    if (!promoted.has(ref.threadId)) return [];
    const shell = readThreadShell(scopeThreadRef(parent.environmentId, ref.threadId));
    return shell !== null && shell.lineage.parentThreadId === parent.threadId ? [shell.title] : [];
  });
}
