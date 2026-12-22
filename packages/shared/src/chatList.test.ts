import { describe, expect, it } from "vite-plus/test";
import { CHAT_LIST_ANCHOR_OFFSET, resolveChatListAnchoredEndSpace } from "./chatList";

describe("resolveChatListAnchoredEndSpace", () => {
  const items = [
    { id: "u1", role: "user" as const },
    { id: "a1", role: "assistant" as const },
    { id: "u2", role: "user" as const },
    { id: "a2", role: "assistant" as const },
  ];
  const getAnchorId = (item: (typeof items)[number]) => (item.role === "user" ? item.id : null);

  it("matches the first user message", () => {
    expect(resolveChatListAnchoredEndSpace(items, "u1", getAnchorId)).toEqual({
      anchorIndex: 0,
      anchorOffset: CHAT_LIST_ANCHOR_OFFSET,
    });
  });

  it("matches subsequent user messages", () => {
    expect(resolveChatListAnchoredEndSpace(items, "u2", getAnchorId, { anchorOffset: 24 })).toEqual(
      {
        anchorIndex: 2,
        anchorOffset: 24,
      },
    );
  });

  it("returns undefined when the anchor is null or absent", () => {
    expect(resolveChatListAnchoredEndSpace(items, null, getAnchorId)).toBeUndefined();
    expect(resolveChatListAnchoredEndSpace(items, "u3", getAnchorId)).toBeUndefined();
  });
});
