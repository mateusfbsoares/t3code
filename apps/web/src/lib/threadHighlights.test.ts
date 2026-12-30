import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  addThreadHighlight,
  addThreadNote,
  getThreadAnnotations,
  removeThreadAnnotation,
  THREAD_HIGHLIGHTS_STORAGE_KEY,
  updateThreadAnnotationComment,
} from "./threadHighlights";

function installMemoryStorage() {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, "window", {
    value: {
      localStorage: storage,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    configurable: true,
    writable: true,
  });
}

describe("threadHighlights store", () => {
  beforeEach(() => {
    installMemoryStorage();
    window.localStorage.removeItem(THREAD_HIGHLIGHTS_STORAGE_KEY);
  });

  it("adds, updates, and removes highlights and standalone notes per thread", () => {
    const key = "env-1:thread-1";
    const hl = addThreadHighlight(
      key,
      {
        messageId: "msg-1",
        text: "pastel yellow",
        start: 10,
        end: 23,
        prefix: "highlight ",
        suffix: " text",
      },
      "",
    );
    expect(getThreadAnnotations(key)).toHaveLength(1);
    expect(hl.comment).toBe("");

    updateThreadAnnotationComment(key, hl.id, "Check this later");
    expect(getThreadAnnotations(key)[0]?.comment).toBe("Check this later");

    const note = addThreadNote(key, "Come back after lunch");
    expect(getThreadAnnotations(key)).toHaveLength(2);
    expect(note.kind).toBe("note");

    removeThreadAnnotation(key, hl.id);
    expect(getThreadAnnotations(key)).toHaveLength(1);
    expect(getThreadAnnotations(key)[0]?.id).toBe(note.id);

    removeThreadAnnotation(key, note.id);
    expect(getThreadAnnotations(key)).toHaveLength(0);
    expect(getThreadAnnotations("env-1:other-thread")).toHaveLength(0);
  });
});
