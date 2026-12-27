/** Where the thread note tab hangs, measured from the chat's top right corner. */
export interface NoteTabPlacement {
  readonly top: number;
  readonly right: number;
  readonly maxHeight: number;
}

interface Box {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

const MIN_EDGE_GAP = 4;
const CARD_GAP = 8;
/** Padding of a chat row: its visible content ends this far inside the column. */
const ROW_INSET = 4;

/**
 * Centres the tab in the gap between the chat column and the chat's right edge. The thread
 * details card floats over that corner, so while it is open the tab moves below it, or beside
 * it when the card reaches down to the composer.
 */
export function placeNoteTab(input: {
  readonly chat: Box;
  /** Right edge of the chat column, or null before any row is drawn. */
  readonly columnRight: number | null;
  readonly cards: ReadonlyArray<Box>;
  readonly composerTop: number;
  readonly tab: { readonly width: number; readonly height: number };
}): NoteTabPlacement {
  const { chat, columnRight, cards, composerTop, tab } = input;
  let right =
    columnRight === null
      ? MIN_EDGE_GAP
      : Math.max(MIN_EDGE_GAP, (chat.right - (columnRight - ROW_INSET) - tab.width) / 2);
  let top = 0;
  const covering = cards.find(
    (card) =>
      card.left < chat.right - right &&
      card.right > chat.right - right - tab.width &&
      card.top < chat.top + tab.height + CARD_GAP &&
      card.bottom > chat.top,
  );
  if (covering) {
    const below = covering.bottom - chat.top + CARD_GAP;
    if (chat.top + below + tab.height <= composerTop) top = below;
    else right = chat.right - covering.left + CARD_GAP;
  }
  const maxHeight = Math.max(
    tab.height,
    Math.min((chat.bottom - chat.top) * 0.6, composerTop - chat.top - top - CARD_GAP),
  );
  return { top: Math.round(top), right: Math.round(right), maxHeight: Math.round(maxHeight) };
}
