import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  InboxIcon,
  LockIcon,
  StarIcon,
  TicketIcon,
  type LucideIcon,
} from "lucide-react";
import { Fragment, type ReactElement, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { PROVIDER_PRESENTATION } from "../usage/usageProviders";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import type { ProviderRow } from "./runUsage.logic";

export interface RunUsageGridRow {
  readonly driver: string;
  readonly name: string;
  readonly instanceId?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
  readonly pool?: ProviderRow["pool"];
  /** The run used this provider, or the chat will. */
  readonly own: boolean;
  /** The global default provider for new chats and unlocked threads. */
  readonly isDefault?: boolean | undefined;
  /** The reasoning level a new chat will use. */
  readonly effort?: string | null | undefined;
  readonly session?: LimitCell | undefined;
  readonly weekly?: LimitCell | undefined;
  readonly tokens?: { readonly input: string; readonly output: string } | undefined;
  readonly resets?: { readonly count: number; readonly timeLeft: string | null } | undefined;
  /** Threads on this provider right now; absent where no sidebar lists them. */
  readonly threads?: { readonly working: number; readonly inbox: number } | undefined;
}

/** Holds the place of a missing session limit, so the weekly one is not mistaken for it. */
const UNKNOWN = "–";

interface LimitCell {
  /** What the run used, when it was a lot; null otherwise. */
  readonly change: string | null;
  /** What the plan has left now; null on older responses. */
  readonly left: string | null;
  /** Time until the window refills; null when unknown. */
  readonly resetsIn: string | null;
  /** The last reading is too old to trust. */
  readonly stale: boolean;
}

/** The Usage page's colors, except Codex: its black or white would read as plain text here. */
function rowColor(driver: string): string {
  if (driver === "codex") return "var(--contrast-muted-foreground)";
  return (
    Object.values(PROVIDER_PRESENTATION).find((entry) => entry.driverKind === driver)?.color ??
    "var(--contrast-muted-foreground)"
  );
}

/** What the rows do when clicked; without it they only show numbers. */
export interface RunUsageActions {
  /** The provider this thread is locked to. */
  readonly locked: ProviderDriverKind | null;
  readonly onUnlock: () => void;
  readonly onSwitch: (
    driver: ProviderDriverKind,
    target?: { readonly pool?: ProviderRow["pool"] | undefined; readonly instanceId?: string | undefined },
  ) => void;
}

/** One line per provider, in columns, with an arrow at the one the run used or the chat will use. */
export function RunUsageGrid({
  rows,
  ownLabel,
  actions,
  compact = false,
  wrapRow,
}: {
  readonly rows: ReadonlyArray<RunUsageGridRow>;
  /** What the arrow means, for screen readers. */
  readonly ownLabel: string;
  readonly actions?: RunUsageActions | undefined;
  readonly compact?: boolean | undefined;
  /** Adds to a clickable row, such as a hover card. */
  readonly wrapRow?:
    | ((row: RunUsageGridRow, button: ReactElement<Record<string, unknown>>) => ReactNode)
    | undefined;
}) {
  const gt = useGT();
  const hasThreads = rows.some((row) => row.threads !== undefined);
  const hasResets = rows.some((row) => row.resets !== undefined);
  const hasTokens = rows.some((row) => row.tokens !== undefined);
  const columns = 4 + (hasResets ? 1 : 0) + (hasTokens ? 2 : 0) + (hasThreads ? 1 : 0);
  return (
    <span
      className={cn(
        "grid w-fit items-center text-xs tabular-nums",
        compact ? "gap-x-1" : "gap-x-3",
        actions ? "gap-y-0" : "gap-y-0.5",
      )}
      style={{ gridTemplateColumns: `repeat(${columns}, auto)` }}
    >
      {rows.map((row, index) => {
        const { driver, name, own } = row;
        const driverKind = ProviderDriverKind.make(driver);
        const firstProviderRow =
          rows[index - 1]?.driver !== driver ||
          (driver === "acpRegistry" && rows[index - 1]?.instanceId !== row.instanceId);
        const rowKey = row.pool
          ? `${driver}:${row.pool}`
          : driver === "acpRegistry" && row.instanceId
            ? `${driver}:${row.instanceId}`
            : driver;
        const switchLabel =
          row.pool === "gemini"
            ? gt`Switch every unlocked thread to ${{ name }} (Gemini).`
            : row.pool === "3p"
              ? gt`Switch every unlocked thread to ${{ name }} (other models).`
              : gt`Switch every unlocked thread to ${{ name }}.`;
        const button = actions ? (
          <button
            type="button"
            className={cn(
              ROW_CELLS,
              compact ? "px-1" : "px-1.5",
              "cursor-pointer rounded-md py-0.5 text-start outline-none transition-colors duration-100 hover:bg-foreground/[0.06] active:bg-foreground/[0.1] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            )}
            onClick={() =>
              actions.onSwitch(driverKind, {
                ...(row.pool ? { pool: row.pool } : {}),
                ...(row.instanceId ? { instanceId: row.instanceId } : {}),
              })
            }
          >
            <span className="sr-only">{switchLabel}</span>
            <RowCells row={row} compact={compact} hasResets={hasResets} columns={columns} />
          </button>
        ) : null;
        return (
          <span
            key={rowKey}
            data-quota-pool={row.pool}
            data-run-usage-provider={driver}
            data-own={own || undefined}
            data-default={row.isDefault || undefined}
            className={cn(
              "col-span-full grid grid-cols-subgrid items-center",
              row.pool === "3p" && "opacity-70",
              own && "font-semibold",
            )}
            style={{ color: rowColor(driver) }}
          >
            <span
              className={cn(
                "col-start-1 flex min-w-3 items-center justify-end gap-0.5",
                actions ? (compact ? "-mr-0.5" : "-mr-1.5") : "-mr-2",
              )}
            >
              {own ? (
                <>
                  <ChevronRightIcon aria-hidden className="size-3" strokeWidth={3} />
                  <span className="sr-only">{ownLabel}</span>
                </>
              ) : null}
              {firstProviderRow && actions?.locked === driver ? (
                <button
                  type="button"
                  aria-label={gt`Unlock ${{ name }} for this thread`}
                  className="flex cursor-pointer items-center justify-center rounded-sm p-0.5 outline-none transition-colors duration-100 hover:bg-foreground/[0.08] active:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={actions.onUnlock}
                >
                  <LockIcon aria-hidden className="size-3" strokeWidth={2.5} />
                </button>
              ) : null}
            </span>
            {button ? (
              <Fragment>{wrapRow ? wrapRow(row, button) : button}</Fragment>
            ) : (
              <span
                className={cn(
                  ROW_CELLS,
                  actions && "py-0.5",
                  actions && (compact ? "px-1" : "px-1.5"),
                )}
              >
                <RowCells row={row} compact={compact} hasResets={hasResets} columns={columns} />
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** Everything right of the arrow. Its columns line up across rows. */
const ROW_CELLS = "col-start-2 -col-end-1 grid grid-cols-subgrid items-center";

function RowCells({
  row,
  compact,
  hasResets,
  columns,
}: {
  readonly row: RunUsageGridRow;
  readonly compact: boolean;
  readonly hasResets: boolean;
  readonly columns: number;
}) {
  const gt = useGT();
  const {
    driver,
    name,
    acpRegistryAgentId,
    acpRegistryIconUrl,
    pool,
    isDefault,
    effort,
    session,
    weekly,
    tokens,
    resets,
    threads,
  } = row;
  const driverKind = ProviderDriverKind.make(driver);
  const gap = compact ? undefined : "ml-3";
  const shortName = name.replace(/^GitHub\s+/i, "");
  return (
    <>
      <span className="col-start-1 inline-flex items-center gap-1 whitespace-nowrap">
        {pool === "3p" ? (
          <>
            <svg
              aria-hidden
              viewBox="0 0 12 12"
              className="size-3 shrink-0 opacity-45"
              fill="none"
            >
              <path
                d="M6 0.5V7.5C6 8.6 6.9 9.5 8 9.5H11"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
            <span className="sr-only">
              {name} ({gt`Claude/GPT`})
            </span>
          </>
        ) : (
          <>
            <ProviderInstanceIcon
              driverKind={driverKind}
              displayName={PROVIDER_DISPLAY_NAMES[driverKind] ?? name}
              acpRegistryAgentId={acpRegistryAgentId}
              acpRegistryIconUrl={acpRegistryIconUrl}
              iconClassName="size-3"
            />
            <span className="sr-only">{name}</span>
          </>
        )}
        {isDefault ? (
          <>
            <StarIcon aria-hidden className="size-2.5 shrink-0 fill-current opacity-85" />
            <span className="sr-only">{gt`Default provider`}</span>
          </>
        ) : null}
        {effort ? <span>{effort}</span> : null}
      </span>
      {session || weekly ? (
        <span className="col-start-2 whitespace-nowrap">
          <span className="sr-only">{gt`Session`} </span>
          {session ? <Limit {...session} /> : UNKNOWN}
        </span>
      ) : driver === "acpRegistry" ? (
        // Stops before the thread counts, so they stay on this line.
        <span
          className={cn(
            "col-start-2 whitespace-nowrap opacity-80",
            threads ? "-col-end-2" : "-col-end-1",
          )}
        >
          {shortName}
        </span>
      ) : null}
      {weekly ? (
        <span className={cn("col-start-3 whitespace-nowrap", gap)}>
          <span className="sr-only">{gt`Weekly`} </span>
          <Limit {...weekly} />
        </span>
      ) : null}
      {resets ? (
        <span className={cn("col-start-4 inline-flex items-center whitespace-nowrap", gap)}>
          <span className="sr-only">{gt`Resets available`} </span>
          <span className={cn(resets.count === 1 && "sr-only")}>{resets.count}</span>
          <TicketIcon aria-hidden className="size-3 shrink-0" />
          {resets.timeLeft === null ? null : (
            <span className="ml-1 font-normal">({resets.timeLeft})</span>
          )}
        </span>
      ) : null}
      {tokens ? (
        <>
          <Figure
            icon={ArrowUpIcon}
            label={gt`Input tokens`}
            className={hasResets ? "col-start-5" : "col-start-4"}
          >
            {tokens.input}
          </Figure>
          <Figure
            icon={ArrowDownIcon}
            label={gt`Output tokens`}
            className={hasResets ? "col-start-6" : "col-start-5"}
          >
            {tokens.output}
          </Figure>
        </>
      ) : null}
      {threads ? (
        // The last column; the arrow sits outside this subgrid, so it counts one less here.
        <span
          className={cn("inline-flex items-center justify-end gap-1.5 whitespace-nowrap", gap)}
          style={{ gridColumnStart: columns - 1 }}
        >
          <ThreadCount
            icon={CircleDashedIcon}
            count={threads.working}
            label={gt`Working threads`}
            className="text-info-foreground"
          />
          <ThreadCount icon={InboxIcon} count={threads.inbox} label={gt`Inbox threads`} />
        </span>
      ) : null}
    </>
  );
}

function ThreadCount({
  icon: Icon,
  count,
  label,
  className,
}: {
  readonly icon: LucideIcon;
  readonly count: number;
  readonly label: string;
  readonly className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex min-w-7 items-center justify-end gap-0.5 font-normal",
        count === 0 ? "opacity-35" : className,
      )}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="sr-only">{label}</span>
      {count}
    </span>
  );
}

/** What is left, then the time until it refills. */
function Limit({ change, left, resetsIn, stale }: LimitCell) {
  const gt = useGT();
  if (left === null) return <span className="text-destructive">{change}</span>;
  return (
    <>
      <span className={cn(stale && "opacity-50")}>{left}</span>
      {change === null ? null : <span className="ml-1 text-destructive">({change})</span>}
      {resetsIn === null ? null : (
        <span className="ml-1 font-normal opacity-75">
          <span className="sr-only">{gt`resets in`} </span>
          {resetsIn}
        </span>
      )}
    </>
  );
}

/** A number told apart by its icon; the label is for screen readers. */
function Figure({
  icon: Icon,
  label,
  className,
  children,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap", className)}>
      <Icon aria-hidden className="size-3 shrink-0 opacity-70" />
      <span className="sr-only">{label}</span>
      {children}
    </span>
  );
}
