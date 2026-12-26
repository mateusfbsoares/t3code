import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { MessageSquarePlusIcon } from "lucide-react";

import { useScratchProject } from "../../hooks/useScratchProject";
import { shortcutLabelForCommand } from "../../keybindings";
import { cn } from "../../lib/utils";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** Opens a new thread without a project, as Chat: New Without Project (and Escape). */
export function NewThreadButton({
  environmentId = null,
  className,
}: {
  environmentId?: EnvironmentId | null;
  className?: string;
}) {
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { scratchEnvironmentId, startScratchThread } = useScratchProject();
  const target = scratchEnvironmentId(environmentId);
  if (target === null) return null;
  const label = gt`New thread without project`;
  const shortcut = shortcutLabelForCommand(keybindings, "chat.newWithoutProject");
  return (
    <Tooltip>
      <TooltipTrigger
        delay={0}
        render={
          <button
            type="button"
            aria-label={label}
            className={cn(
              "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              className,
            )}
            onClick={() => void startScratchThread(target)}
          />
        }
      >
        <MessageSquarePlusIcon aria-hidden className="size-4" />
      </TooltipTrigger>
      <TooltipPopup side="bottom">{shortcut ? `${label} (${shortcut})` : label}</TooltipPopup>
    </Tooltip>
  );
}
