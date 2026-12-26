import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { isIndefiniteSnooze } from "@t3tools/client-runtime/state/thread-settled";
import { T, useGT, useMessages } from "gt-react";
import { AlarmClockOffIcon, CheckIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "../Sidebar.snooze";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../ui/preview-card";

const OPEN_DELAY_MS = 100;
const CLOSE_DELAY_MS = 180;

/** Hovering a snoozed thread's remaining time opens a picker to change its snooze duration. */
export function SnoozeHoverPicker({
  snoozedUntil,
  environmentId,
  timestampFormat,
  onSnooze,
  onUnsnooze,
  onOpenChange,
  side = "right",
  align = "start",
  sideOffset = 8,
  className,
  children,
}: {
  snoozedUntil: string;
  environmentId: EnvironmentId;
  timestampFormat: TimestampFormat;
  onSnooze: (preset: Pick<SnoozePreset, "snoozedUntil">) => void;
  onUnsnooze?: (() => void) | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  side?: "right" | "bottom" | "left" | "top";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  className?: string;
  children: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  const presets = open
    ? // oxlint-disable-next-line react/purity -- Presets are resolved only while the picker is open, so each opening reads a fresh time.
      resolveSnoozePresets(new Date(), timestampFormat, environmentId, messages)
    : [];
  const currentIndefinite = isIndefiniteSnooze(snoozedUntil);

  return (
    <PreviewCard open={open} onOpenChange={handleOpenChange}>
      <PreviewCardTrigger
        delay={OPEN_DELAY_MS}
        closeDelay={CLOSE_DELAY_MS}
        render={
          <span
            role="button"
            tabIndex={0}
            aria-label={gt`Change snooze duration`}
            aria-haspopup="menu"
            aria-expanded={open}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              handleOpenChange(!open);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                handleOpenChange(!open);
              }
            }}
            className={cn(
              "inline-flex cursor-pointer items-center rounded-sm outline-hidden ring-ring focus-visible:ring-2",
              className,
            )}
          />
        }
      >
        {children}
      </PreviewCardTrigger>
      <PreviewCardPopup
        side={side}
        align={align}
        sideOffset={sideOffset}
        className="w-56 p-1"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div role="menu" aria-label={gt`Change snooze`} data-testid="snooze-hover-picker">
          <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
            <T>Change snooze</T>
          </p>
          {presets.map((preset) => {
            const isCurrent = preset.id === "indefinite" && currentIndefinite;
            return (
              <button
                key={preset.id}
                type="button"
                role="menuitem"
                onClick={(event) => {
                  event.stopPropagation();
                  const picked = pickSnoozePreset(
                    presets,
                    preset.id,
                    timestampFormat,
                    environmentId,
                    messages,
                  );
                  handleOpenChange(false);
                  if (picked) onSnooze(picked);
                }}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left text-xs outline-hidden hover:bg-accent focus-visible:bg-accent",
                  isCurrent && "font-medium text-info-foreground",
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  {preset.label}
                  {isCurrent ? <CheckIcon aria-hidden className="size-3 shrink-0" /> : null}
                </span>
                {preset.whenLabel ? (
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {preset.whenLabel}
                  </span>
                ) : null}
              </button>
            );
          })}
          {presets.length > 0 ? <div role="separator" className="my-1 h-px bg-border" /> : null}
          <button
            type="button"
            role="menuitem"
            onClick={async (event) => {
              event.stopPropagation();
              handleOpenChange(false);
              const choice = await requestCustomSnooze();
              if (choice) onSnooze(choice);
            }}
            className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left text-xs outline-hidden hover:bg-accent focus-visible:bg-accent"
          >
            <T>Custom…</T>
          </button>
          {onUnsnooze ? (
            <button
              type="button"
              role="menuitem"
              onClick={(event) => {
                event.stopPropagation();
                handleOpenChange(false);
                onUnsnooze();
              }}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1.5 text-left text-xs text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
            >
              <AlarmClockOffIcon aria-hidden className="size-3 shrink-0" />
              <T>Wake now</T>
            </button>
          ) : null}
        </div>
      </PreviewCardPopup>
    </PreviewCard>
  );
}
