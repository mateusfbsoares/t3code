import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderTurn, OrchestrationV2RunAttempt } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { UsageBucket } from "@t3tools/contracts/usage";
import { planUsageWindows, windowLimitsModel } from "@t3tools/shared/usageLimits";

/** One plan window as the provider reported it, trimmed to what a finished run needs. */
export interface RunLimitWindow {
  readonly id: string;
  /** Absent from runs stored by the first version. */
  readonly kind?: "session" | "weekly";
  readonly label: string;
  readonly used: number;
  readonly resetsAt?: string;
}

export interface RunLimitReadings {
  /** When the run was first seen; the oldest entries are pruned first. */
  readonly at: number;
  readonly start?: ReadonlyArray<RunLimitWindow>;
  readonly end?: ReadonlyArray<RunLimitWindow>;
  /** Another run spent the same account meanwhile, so the readings cover both. */
  readonly shared?: true;
  /** The runs it overlapped, recorded on both sides. */
  readonly overlaps?: ReadonlyArray<string>;
  readonly endAt?: number;
  /** What an overlapping run used, to divide the change they caused together. */
  readonly spend?: RunSpend;
}

export interface ProviderLeft {
  readonly driver: string;
  readonly name: string;
  readonly session?: number;
  readonly weekly?: number;
  /** When each window refills; absent when unknown or already past. */
  readonly sessionResetsAt?: string;
  readonly weeklyResetsAt?: string;
  /** When the provider last reported these. */
  readonly checkedAt?: string;
}

export interface RunSpend {
  readonly model: string;
  /** Token cost weighted by the provider's usual price ratios. */
  readonly weight: number;
  /** API-equivalent cost at the model's own prices; absent when T3 Code has none. */
  readonly usd?: number;
}

export interface RunTokens {
  readonly input: number;
  readonly output: number;
  readonly cachedInput: number;
  readonly cacheWrite: number;
  /** The input part of `other`, whose cache split is unknown. */
  readonly otherInput: number;
  readonly reasoning: number;
  /** The part of the totals from native subagents and compaction. */
  readonly other: number;
  readonly partial: boolean;
}

/** Totals for a run, or null when its provider reported no counts. */
export function runTokens(
  projection: {
    readonly attempts: ReadonlyArray<Pick<OrchestrationV2RunAttempt, "id" | "runId">>;
    readonly providerTurns: ReadonlyArray<
      Pick<OrchestrationV2ProviderTurn, "runAttemptId" | "turnTokenUsage">
    >;
  },
  runId: RunId,
): RunTokens | null {
  const attempts = new Set(
    projection.attempts.filter((attempt) => attempt.runId === runId).map((attempt) => attempt.id),
  );
  const total = {
    input: 0,
    output: 0,
    cachedInput: 0,
    cacheWrite: 0,
    otherInput: 0,
    reasoning: 0,
    other: 0,
    partial: false,
  };
  let known = false;
  for (const { runAttemptId, turnTokenUsage: usage } of projection.providerTurns) {
    if (runAttemptId === null || !attempts.has(runAttemptId)) continue;
    if (usage?.usageStatus !== "complete") total.partial = true;
    if (usage === undefined) continue;
    if (usage.inputTokens === undefined && usage.outputTokens === undefined) continue;
    known = true;
    const otherInput = usage.otherUsage?.inputTokens ?? 0;
    const otherOutput = usage.otherUsage?.outputTokens ?? 0;
    total.input += (usage.inputTokens ?? 0) + otherInput;
    total.output += (usage.outputTokens ?? 0) + otherOutput;
    total.cachedInput += usage.cachedInputTokens ?? 0;
    total.cacheWrite += usage.cacheCreationTokens ?? 0;
    total.reasoning += usage.reasoningTokens ?? 0;
    total.other += otherInput + otherOutput;
    total.otherInput += otherInput;
  }
  return known ? total : null;
}

const ANTIGRAVITY_POOLS = ["gemini", "3p"] as const;
export type AntigravityPool = (typeof ANTIGRAVITY_POOLS)[number];

export function isCopilotProvider(provider: {
  readonly driver: string;
  readonly instanceId: string;
  readonly displayName?: string | undefined;
}): boolean {
  if (provider.driver !== "acpRegistry") return false;
  return (
    provider.instanceId.toLowerCase().includes("copilot") ||
    (provider.displayName ?? "").toLowerCase().includes("copilot")
  );
}

export function antigravityPool(windowId: string): AntigravityPool | undefined {
  return ANTIGRAVITY_POOLS.find((pool) => windowId.startsWith(pool + "-"));
}

export function antigravityModelPool(model: string): AntigravityPool | undefined {
  if (model.startsWith("gemini-")) return "gemini";
  if (/^(claude|gpt)-/.test(model)) return "3p";
  return undefined;
}

/** The session and weekly windows `model` spends. */
export function runLimitWindows(
  provider: Pick<ServerProvider, "driver" | "usageLimits">,
  model: string,
): ReadonlyArray<RunLimitWindow> {
  return planUsageWindows(provider.driver, provider.usageLimits?.windows ?? [])
    .filter((window) => {
      if (window.kind !== "session" && window.kind !== "weekly") return false;
      if (window.modelIds !== undefined && !window.modelIds.includes(model)) return false;
      if (!windowLimitsModel(window, model)) return false;
      // Antigravity meters Gemini and Claude/GPT models in separate pools.
      const pool = provider.driver === "antigravity" ? antigravityPool(window.id) : undefined;
      const modelPool = antigravityModelPool(model);
      return pool === undefined || modelPool === undefined || pool === modelPool;
    })
    .map(({ id, kind, label, usedPercent, resetsAt }) => ({
      id,
      kind: kind === "session" ? ("session" as const) : ("weekly" as const),
      label,
      used: usedPercent,
      ...(resetsAt === undefined ? {} : { resetsAt }),
    }));
}

/** The providers each response lists, top to bottom. */
export const COMBINED_PROVIDERS = [
  { driver: "codex", name: "Codex" },
  { driver: "claudeAgent", name: "Claude" },
  { driver: "antigravity", name: "Antigravity" },
] as const;

/** What the plan's session and weekly windows have left. A window past its reset counts as full. */
function windowsLeft(windows: ReadonlyArray<RunLimitWindow>, now: number) {
  // A model's own weekly limit follows the plan's, so the first of a kind is the plan's.
  const left = (kind: "session" | "weekly") => {
    const window = windows.find((entry) => limitKind(entry) === kind);
    if (!window) return {};
    const { resetsAt, used } = window;
    if (resetsAt === undefined) return { [kind]: 100 - used };
    if (Date.parse(resetsAt) <= now) return { [kind]: 100 };
    return { [kind]: 100 - used, [`${kind}ResetsAt`]: resetsAt };
  };
  return { ...left("session"), ...left("weekly") };
}

export interface ProviderRow extends ProviderLeft {
  readonly pool?: AntigravityPool;
  /** The account whose live limits this row displays. */
  readonly instanceId?: string;
  /** The run used this provider. */
  readonly own: boolean;
}

/**
 * What every listed provider has left now, always in the same order. Antigravity's pools
 * each keep their own row when the model changes. A run on any other provider adds its own row.
 */
export function liveProviderRows(
  providers: ReadonlyArray<
    Pick<ServerProvider, "driver" | "instanceId" | "enabled" | "usageLimits"> & {
      readonly displayName?: string | undefined;
    }
  >,
  own: {
    readonly driver: string;
    readonly name: string;
    readonly instanceId: string;
    readonly model: string;
  } | null,
  now: number,
): ReadonlyArray<ProviderRow> {
  const ownProvider = own
    ? providers.find(({ instanceId }) => instanceId === own.instanceId)
    : undefined;
  const row = (
    { driver, name }: { readonly driver: string; readonly name: string },
    provider: (typeof providers)[number] | undefined,
    model: string,
    isOwn: boolean,
    pool?: AntigravityPool,
  ): ProviderRow => {
    const windows = provider ? runLimitWindows(provider, model) : [];
    return {
      driver,
      name,
      ...(pool === undefined ? {} : { pool }),
      ...(provider ? { instanceId: provider.instanceId } : {}),
      ...windowsLeft(
        pool === undefined
          ? windows
          : windows.filter((window) => antigravityPool(window.id) === pool),
        now,
      ),
      ...(provider?.usageLimits ? { checkedAt: provider.usageLimits.checkedAt } : {}),
      own: isOwn,
    };
  };
  const listed = COMBINED_PROVIDERS.flatMap((entry): ReadonlyArray<ProviderRow> => {
    const isOwn = entry.driver === own?.driver;
    const provider = isOwn
      ? ownProvider
      : providers.find(
          ({ driver, enabled, usageLimits }) =>
            driver === entry.driver && enabled && usageLimits?.windows.length,
        );
    const hasLimits = (entry: ProviderRow) =>
      entry.session !== undefined || entry.weekly !== undefined;
    if (entry.driver === "antigravity") {
      const pools = ANTIGRAVITY_POOLS.map((pool) => row(entry, provider, "", false, pool)).filter(
        hasLimits,
      );
      if (pools.length > 0) {
        const selectedPool = antigravityModelPool(own?.model ?? "") ?? pools[0]?.pool;
        return pools.map((entry) => ({ ...entry, own: isOwn && entry.pool === selectedPool }));
      }
    }
    const other = row(entry, provider, isOwn ? own.model : "", isOwn);
    return isOwn || hasLimits(other) ? [other] : [];
  });
  const copilotProvider =
    own &&
    isCopilotProvider({
      driver: own.driver,
      instanceId: own.instanceId,
      displayName: own.name,
    })
      ? ownProvider
      : providers.find((entry) => entry.enabled && isCopilotProvider(entry));
  const withCopilot =
    copilotProvider !== undefined
      ? [
          ...listed,
          row(
            {
              driver: copilotProvider.driver,
              name: copilotProvider.displayName ?? "GitHub Copilot",
            },
            copilotProvider,
            own && own.instanceId === copilotProvider.instanceId ? own.model : "",
            own !== null && own.instanceId === copilotProvider.instanceId,
          ),
        ]
      : listed;
  return own === null ||
    withCopilot.some((entry) =>
      entry.driver === "acpRegistry"
        ? entry.instanceId === own.instanceId
        : entry.driver === own.driver,
    )
    ? withCopilot
    : [...withCopilot, row(own, ownProvider, own.model, true)];
}

/** Limits older than this are read again while the app is on screen. */
export const LIMITS_MAX_AGE_MS = 5 * 60_000;
/** Retry interval for a listed provider whose limits are currently missing (e.g. offline/wake). */
const MISSING_LIMITS_RETRY_MS = 60_000;
/** Older than this, reading again has failed at least once, so the number may be wrong. */
const LIMITS_STALE_MS = 2 * LIMITS_MAX_AGE_MS;

export const limitsAreStale = (checkedAt: string | undefined, now: number) =>
  checkedAt !== undefined && now - Date.parse(checkedAt) > LIMITS_STALE_MS;

/**
 * How far apart reads of a provider's limits must be. Each Claude read also asks Anthropic for
 * unused resets, which it refuses when asked about once a minute, and T3 Code then hides them. It
 * accepts one every five minutes indefinitely, so a refusal (no reset count) returns to that pace.
 */
export function limitsReadGapMs({
  driver,
  usageLimits,
}: Pick<ServerProvider, "driver" | "usageLimits">): number {
  if (driver !== "claudeAgent") return 0;
  return usageLimits?.resetCredits ? 3 * 60_000 : LIMITS_MAX_AGE_MS;
}

/** Listed providers whose limits are due for another read. `asked` holds the last request times. */
export function limitsDue<
  Provider extends Pick<ServerProvider, "driver" | "instanceId" | "enabled" | "usageLimits">,
>(
  providers: ReadonlyArray<Provider>,
  asked: ReadonlyMap<string, number>,
  now: number,
): ReadonlyArray<Provider> {
  return providers.filter(({ driver, instanceId, enabled, usageLimits }) => {
    if (!enabled || !COMBINED_PROVIDERS.some((entry) => entry.driver === driver)) return false;
    const hasWindows = usageLimits !== undefined && usageLimits.windows.length > 0;
    if (!hasWindows) {
      // Retry listed providers whose initial or post-wake read failed without spamming.
      return now - (asked.get(instanceId) ?? 0) >= MISSING_LIMITS_RETRY_MS;
    }
    return (
      now - Date.parse(usageLimits.checkedAt) >= LIMITS_MAX_AGE_MS &&
      // A refused read keeps its old time; asking again at once would only be refused again.
      now - (asked.get(instanceId) ?? 0) >= LIMITS_MAX_AGE_MS
    );
  });
}

/** Runs stored by the first version have no kind. */
export function limitKind({
  kind,
  label,
}: Pick<RunLimitChange, "kind" | "label">): "session" | "weekly" {
  return kind ?? (/session/i.test(label) ? "session" : "weekly");
}

export interface TokenRates {
  readonly input: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly output: number;
}

/** Typical price ratios to uncached input. */
const TYPICAL_RATES: TokenRates = { input: 1, cacheRead: 0.1, cacheWrite: 1.25, output: 5 };

/** What T3 Code's own usage history paid per token of `model`; null when it has no price. */
export function modelTokenRates(
  buckets: ReadonlyArray<Pick<UsageBucket, "model" | "totals" | "categoryCostUsd">>,
  model: string,
): TokenRates | null {
  const cost = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const count = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  for (const { model: name, totals, categoryCostUsd } of buckets) {
    if (name !== model || categoryCostUsd === undefined) continue;
    count.input += totals.uncachedInputTokens;
    count.cacheRead += totals.cachedInputTokens;
    count.cacheWrite += totals.cacheCreationTokens;
    count.output += totals.outputTokens;
    cost.input += categoryCostUsd.input;
    cost.cacheRead += categoryCostUsd.cacheRead;
    cost.cacheWrite += categoryCostUsd.cacheWrite;
    cost.output += categoryCostUsd.output;
  }
  if (count.output === 0 || cost.output === 0) return null;
  const output = cost.output / count.output;
  // A category this history never used is priced from output by the usual ratio.
  const rate = (key: keyof TokenRates) =>
    count[key] > 0 && cost[key] > 0
      ? cost[key] / count[key]
      : (output * TYPICAL_RATES[key]) / TYPICAL_RATES.output;
  return {
    input: rate("input"),
    cacheRead: rate("cacheRead"),
    cacheWrite: rate("cacheWrite"),
    output,
  };
}

export function runCost(tokens: RunTokens, rates: TokenRates = TYPICAL_RATES): number {
  const mainInput = tokens.input - tokens.otherInput;
  const uncached = Math.max(0, mainInput - tokens.cachedInput - tokens.cacheWrite);
  const inputCost =
    uncached * rates.input +
    tokens.cachedInput * rates.cacheRead +
    tokens.cacheWrite * rates.cacheWrite;
  // Subagent input arrives without a cache split, so it is assumed cached like the main agent's.
  const inputScale = mainInput > 0 ? tokens.input / mainInput : 1;
  return inputCost * inputScale + tokens.output * rates.output;
}

/** Every run linked to `runId` by overlaps, itself included. */
function overlapGroup(readings: Readonly<Record<string, RunLimitReadings>>, runId: string) {
  const group = new Set([runId]);
  // A Set visits entries added while it is iterated.
  for (const id of group) for (const other of readings[id]?.overlaps ?? []) group.add(other);
  return [...group].map((id) => readings[id]);
}

/**
 * A run's own part of the change its overlapping group caused, by token cost. The group is measured
 * from its first start to its last end, so every run's spending lies inside. Null while one is still
 * running or when one left no usable reading or token count.
 */
export function splitLimitChanges(
  readings: Readonly<Record<string, RunLimitReadings>>,
  runId: string,
): ReadonlyArray<RunLimitChange> | null {
  const own = readings[runId];
  if (!own?.end || !own.spend || !own.overlaps?.length) return null;
  const group: Array<RunLimitReadings & { readonly endAt: number; readonly spend: RunSpend }> = [];
  for (const run of overlapGroup(readings, runId)) {
    if (!run?.end || run.endAt === undefined || !run.spend) return null;
    group.push({ ...run, endAt: run.endAt, spend: run.spend });
  }
  const priced = group.every(({ spend }) => spend.usd !== undefined);
  // Without prices, token weights only compare runs of the same model.
  if (!priced && group.some(({ spend }) => spend.model !== own.spend?.model)) return null;
  const cost = (spend: RunSpend) => (priced ? spend.usd! : spend.weight);
  const total = group.reduce((sum, { spend }) => sum + cost(spend), 0);
  if (total <= 0) return null;
  const share = cost(own.spend) / total;
  const first = group.reduce((left, right) => (right.at < left.at ? right : left));
  const last = group.reduce((left, right) => (right.endAt > left.endAt ? right : left));
  if (!first.start || !last.end) return null;
  const changes = runLimitChanges({ at: first.at, start: first.start, end: last.end });
  return own.end.map(({ id, kind, label, used }) => {
    const change = changes.find((window) => window.id === id)?.change ?? null;
    return {
      id,
      kind,
      label,
      used,
      change: change === null ? null : change * share,
      group: change,
    };
  });
}

export interface RunLimitChange {
  readonly id: string;
  readonly kind?: "session" | "weekly" | undefined;
  readonly label: string;
  readonly used: number;
  /** Percentage points the window moved; null without a comparable reading from before the run. */
  readonly change: number | null;
  /** The measured change `change` is an estimated part of, when runs overlapped. */
  readonly group?: number | null;
}

/** Reset times can jitter by seconds between readings of the same window. */
const SAME_RESET_MS = 5 * 60_000;

export function runLimitChanges(
  readings: RunLimitReadings | undefined,
): ReadonlyArray<RunLimitChange> {
  return (readings?.end ?? []).map((end) => {
    const start = readings?.start?.find((window) => window.id === end.id);
    let change: number | null = null;
    if (start !== undefined) {
      const moved =
        start.resetsAt !== undefined &&
        end.resetsAt !== undefined &&
        Math.abs(Date.parse(end.resetsAt) - Date.parse(start.resetsAt)) > SAME_RESET_MS;
      // An untouched window can slide its reset time; it still counts from zero.
      if (!moved || start.used === 0) change = end.used - start.used;
      if (change !== null && change < 0) change = null;
    }
    return { id: end.id, kind: end.kind, label: end.label, used: end.used, change };
  });
}

/** Whether the rows list input and output tokens. The hover has them either way. */
export const SHOW_TOKENS: boolean = false;

/** A turn's plan use is only worth showing in the rows from here on; the hover has every amount. */
export const NOTABLE_CHANGE = 10;

/** Whole numbers from Claude and Codex, one decimal from providers that report fractions. */
export function formatRunPercent(value: number, locale: string | undefined): string {
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)}%`;
}

/**
 * Codex and Claude round to 1%, so no visible movement means "less than one", not zero. A change
 * shared with another run is only an upper bound.
 */
export function formatRunChange(
  {
    change,
    used,
    shared,
    group,
  }: { change: number; used: number; shared: boolean; group?: number | null },
  locale: string | undefined,
): string {
  if (group != null && group > 0) {
    return change < 0.1
      ? `<${formatRunPercent(0.1, locale)}`
      : `≈${formatRunPercent(change, locale)}`;
  }
  const step = Number.isInteger(change) && Number.isInteger(used) ? 1 : 0.1;
  const visible = formatRunPercent(Math.max(change, step), locale);
  if (shared && group == null) return `≤${visible}`;
  return change < step ? `<${visible}` : `-${visible}`;
}
