/** Which threads are on a provider row, grouped as its hover menu shows them. */
export interface ProviderThreadSelection {
  readonly driver: string;
  readonly instanceId: string;
  /** Antigravity's quota pool; undefined for other providers. */
  readonly pool?: "gemini" | "3p" | undefined;
  readonly effort: string | null;
}

export interface ProviderTarget {
  readonly driver: string;
  readonly instanceId?: string | undefined;
  readonly pool?: "gemini" | "3p" | undefined;
}

export function isOnProvider(selection: ProviderThreadSelection, target: ProviderTarget): boolean {
  if (selection.driver !== target.driver) return false;
  if (target.pool !== undefined) return selection.pool === target.pool;
  // Each ACP registry agent has its own row.
  return target.driver !== "acpRegistry" || selection.instanceId === target.instanceId;
}

const EFFORT_RANK: ReadonlyArray<readonly [RegExp, number]> = [
  [/ultra/, 8],
  [/max/, 7],
  [/x-?high|extra high/, 6],
  [/high/, 5],
  [/medium/, 4],
  [/minimal/, 2],
  [/low|light/, 3],
];

export function effortRank(effort: string | null): number {
  const label = effort?.toLowerCase() ?? "";
  return EFFORT_RANK.find(([pattern]) => pattern.test(label))?.[1] ?? 0;
}

/** The threads on this row, highest reasoning first; equal effort keeps the list's order. */
export function threadsOnProvider<T>(
  threads: ReadonlyArray<T>,
  selectionOf: (thread: T) => ProviderThreadSelection | null,
  target: ProviderTarget,
): ReadonlyArray<T> {
  return threads
    .flatMap((thread) => {
      const selection = selectionOf(thread);
      return selection && isOnProvider(selection, target)
        ? [{ thread, rank: effortRank(selection.effort) }]
        : [];
    })
    .toSorted((left, right) => right.rank - left.rank)
    .map(({ thread }) => thread);
}
