import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { AnchorIcon } from "lucide-react";
import { type MouseEvent as ReactMouseEvent, useRef } from "react";

import { cn } from "~/lib/utils";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  lockManualThreadTitle,
  unlockManualThreadTitle,
  useManualThreadTitle,
} from "./threadSummaryStore";

export function SidebarThreadTitleLockButton({
  environmentId,
  threadId,
  threadTitle,
  displayTitle,
  disabled,
  className,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly displayTitle: string;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const gt = useGT();
  const locked = useManualThreadTitle(environmentId, threadId);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata);
  const pendingRef = useRef(false);
  const label = locked
    ? gt`Title locked. Resume generated title`
    : gt`Lock title so it stops regenerating`;

  if (disabled) {
    return (
      <span
        data-title-lock=""
        data-locked={locked ? "true" : "false"}
        className={cn(
          "inline-flex size-4 shrink-0 items-center justify-center",
          locked ? "text-foreground/85" : "text-secondary-label/45 opacity-45",
          className,
        )}
      >
        <AnchorIcon aria-hidden className="size-2.5" strokeWidth={locked ? 2.4 : 1.75} />
      </span>
    );
  }

  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (pendingRef.current) return;
    if (locked) {
      unlockManualThreadTitle(environmentId, threadId);
      return;
    }
    const trimmed = displayTitle.trim();
    if (
      trimmed.length === 0 ||
      trimmed === threadTitle.trim() ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      lockManualThreadTitle(environmentId, threadId);
      return;
    }
    pendingRef.current = true;
    void updateThreadMetadata({
      environmentId,
      input: { threadId, title: trimmed },
    })
      .then((result) => {
        if (result._tag === "Success") {
          lockManualThreadTitle(environmentId, threadId);
        }
      })
      .finally(() => {
        pendingRef.current = false;
      });
  };

  return (
    <Tooltip disableHoverablePopup>
      <TooltipTrigger
        delay={0}
        render={
          <button
            type="button"
            data-title-lock=""
            data-locked={locked ? "true" : "false"}
            aria-label={label}
            aria-pressed={locked}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onClick={handleClick}
            className={cn(
              "pointer-events-auto inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm outline-hidden ring-ring transition-colors hover:bg-foreground/[0.08] focus-visible:ring-2",
              locked
                ? "text-foreground/85 hover:text-foreground"
                : "text-secondary-label/45 opacity-45 group-hover/sidebar-row:opacity-70 hover:text-foreground hover:opacity-100 focus-visible:opacity-100",
              className,
            )}
          />
        }
      >
        <AnchorIcon aria-hidden className="size-2.5" strokeWidth={locked ? 2.4 : 1.75} />
      </TooltipTrigger>
      <TooltipPopup className="pointer-events-none">{label}</TooltipPopup>
    </Tooltip>
  );
}
