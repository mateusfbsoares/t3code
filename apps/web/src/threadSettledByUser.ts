import type { ScopedThreadRef } from "@t3tools/contracts/environment";

type Listener = (threadRef: ScopedThreadRef) => void;

const listeners = new Set<Listener>();

/** Threads you settled in this app, so their completions are not announced to you. */
export const threadSettledByUser = {
  announce(threadRef: ScopedThreadRef) {
    for (const listener of listeners) listener(threadRef);
  },
  subscribe(listener: Listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
