import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { AssistantCitationTarget } from "./AssistantCitationSource";

const STORAGE_KEY = "t3code:landed-citations:v1";
const MAX_LANDED_CITATIONS = 200;

/**
 * Quote activations that already took the reader to their source. The quote
 * stays in the thread's history entry, which can outlive a window reload or restart, so
 * coming back to that entry must not scroll to it again.
 */
const landedCitations = new Set<string>(readStored());

function readStored(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}

export const hasCitationLanded = (activation: string) => landedCitations.has(activation);

export function markCitationLanded(activation: string) {
  if (landedCitations.has(activation)) return;
  landedCitations.add(activation);
  const oldest = landedCitations.values().next().value;
  if (landedCitations.size > MAX_LANDED_CITATIONS && oldest !== undefined) {
    landedCitations.delete(oldest);
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...landedCitations]));
  } catch {
    // Blocked storage only replays the quote after a restart.
  }
}

/** Highlights a quote that is already in view, without scrolling to it. */
export function returnedQuoteTarget(citation: AssistantCitation, key: string) {
  const target: AssistantCitationTarget = {
    citation,
    key,
    activationRef: { current: { scrolled: true, dismissed: false } },
    onComplete: () => {},
  };
  return target;
}
