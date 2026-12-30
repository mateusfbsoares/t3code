import { describe, expect, it } from "vite-plus/test";

import { placeNoteTab } from "./noteTabPlacement";

const chat = { top: 48, right: 1200, bottom: 948, left: 500 };
const tab = { width: 36, height: 32 };
const card = { top: 60, right: 1188, bottom: 350, left: 855 };
const place = (over: Partial<Parameters<typeof placeNoteTab>[0]> = {}) =>
  placeNoteTab({ chat, columnRight: 1144, cards: [], composerTop: 800, tab, ...over });

describe("placeNoteTab", () => {
  it("centres the tab between the chat column and the chat's edge", () => {
    // Content ends at 1140, the chat at 1200: 12px on each side of a 36px tab.
    expect(place()).toMatchObject({ top: 0, right: 12 });
    expect(place({ columnRight: 1200 }).right).toBe(4);
  });

  it("hangs below the details card while it is open", () => {
    expect(place({ cards: [card] })).toMatchObject({ top: 310, right: 12 });
  });

  it("moves beside a card that reaches the composer", () => {
    expect(place({ cards: [{ ...card, bottom: 790 }] })).toMatchObject({ top: 0, right: 353 });
  });

  it("ignores a card that does not cover its corner", () => {
    expect(place({ cards: [{ ...card, left: 500, right: 700 }] })).toMatchObject({ top: 0 });
  });
});
