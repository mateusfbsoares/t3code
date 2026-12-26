import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { ArchiveIcon } from "lucide-react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** Says an open thread is archived. Only the button unarchives it. */
export function useArchivedThreadBannerItem(
  shell: Pick<EnvironmentThreadShell, "environmentId" | "id" | "archivedAt"> | null | undefined,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const { unarchiveThread } = useThreadActions();
  if (shell == null || shell.archivedAt == null) return null;
  return {
    id: `thread-archived:${shell.id}`,
    variant: "info",
    icon: <ArchiveIcon />,
    title: gt`This thread is archived`,
    description: gt`Unarchive it to send messages.`,
    actions: (
      <Button
        size="xs"
        variant="ghost"
        onClick={() => void unarchiveThread(scopeThreadRef(shell.environmentId, shell.id))}
      >
        {gt`Unarchive`}
      </Button>
    ),
  };
}
