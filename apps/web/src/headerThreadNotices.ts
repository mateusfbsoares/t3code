import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useSyncExternalStore, type ComponentPropsWithoutRef, type ReactNode } from "react";

export type HeaderThreadNoticeTone = "success" | "warning" | "error" | "info";

export type HeaderThreadNotice = {
  id: number;
  title: string;
  description: string;
  tone: HeaderThreadNoticeTone;
  icon: ReactNode;
  /** The finished thread, so its notice can say once it is settled. */
  completedThread?: ScopedThreadRef;
  open?: () => void;
  actionProps?: ComponentPropsWithoutRef<"button">;
  onRemove?: () => void;
};

type NewNotice = Omit<HeaderThreadNotice, "id">;

let nextId = 0;
let notices: ReadonlyArray<HeaderThreadNotice> = [];
let mountedHosts = 0;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

/**
 * Thread notices shown in the chat header, newest first, instead of as floating toasts.
 * They stay until opened, dismissed or closed by the notification coordinator.
 */
export const headerThreadNotices = {
  /** True while a chat header can show notices; otherwise callers keep using toasts. */
  hasHost: () => mountedHosts > 0,
  add(notice: NewNotice): number {
    nextId += 1;
    const id = nextId;
    notices = [{ ...notice, id }, ...notices];
    emit();
    return id;
  },
  close(id: number) {
    const removed = notices.find((notice) => notice.id === id);
    if (!removed) return;
    notices = notices.filter((notice) => notice.id !== id);
    emit();
    removed.onRemove?.();
  },
  closeAll() {
    for (const notice of notices) headerThreadNotices.close(notice.id);
  },
  /** Counts a mounted header; the returned function uncounts it. */
  registerHost(): () => void {
    mountedHosts += 1;
    return () => {
      mountedHosts -= 1;
    };
  },
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => notices;

export function useHeaderThreadNotices(): ReadonlyArray<HeaderThreadNotice> {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
