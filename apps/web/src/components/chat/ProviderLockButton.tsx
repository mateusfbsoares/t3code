import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { useGT } from "gt-react";
import { LockIcon, LockOpenIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerControl, ComposerControlIcon } from "./ComposerControl";
import { setProviderLock } from "./providerLocks";

/** Keeps this thread on its provider when a click on the usage rows switches the others. */
export function ProviderLockButton({
  threadId,
  locked,
  selected,
  size,
}: {
  readonly threadId: ThreadId;
  readonly locked: ProviderDriverKind | null;
  readonly selected: ProviderDriverKind;
  readonly size: NonNullable<ComponentProps<typeof ComposerControl>["size"]>;
}) {
  const gt = useGT();
  const driver = locked ?? selected;
  const name = PROVIDER_DISPLAY_NAMES[driver] ?? driver;
  const label =
    locked === null ? gt`Lock this thread to ${{ name }}` : gt`Locked to ${{ name }}. Unlock`;
  return (
    <SharedTooltipTrigger
      render={
        <ComposerControl
          type="button"
          size={size}
          data-provider-lock=""
          aria-label={label}
          className={locked === null ? "px-1 opacity-60 hover:opacity-100" : "px-1"}
          onClick={() => setProviderLock(threadId, locked === null ? selected : null)}
        />
      }
      label={label}
    >
      <ComposerControlIcon
        icon={locked === null ? LockOpenIcon : LockIcon}
        size="xs"
        className={locked === null ? undefined : "text-foreground"}
      />
    </SharedTooltipTrigger>
  );
}
