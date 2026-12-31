import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react";
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react";

import { useHoverPreviewGate } from "~/lib/hoverModals";
import { textDirection } from "~/textDirection";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../ui/preview-card";
import { closeSidebarThreadHoverPreview } from "./SidebarThreadHoverPreview";
import type { SidebarProviderEntry } from "./SidebarThreadRow";
import { PreviewThread } from "./SidebarThreadTabs";

const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();

export interface SidebarGroupPreviewSource {
  previewThreads?: readonly EnvironmentThreadShell[] | undefined;
  projectNameOf?: ((thread: EnvironmentThreadShell) => string | null) | undefined;
  environmentLabelOf?: ((thread: EnvironmentThreadShell) => string | null) | undefined;
  providerEntriesOf?:
    | ((thread: EnvironmentThreadShell) => ReadonlyMap<string, SidebarProviderEntry>)
    | undefined;
  onOpenThread?: ((thread: EnvironmentThreadShell) => void) | undefined;
}

/** Hovering a group or subgroup heading lists its threads beside it, like a sidebar tab does. */
export function SidebarGroupHoverPreview({
  name,
  previewThreads = [],
  projectNameOf,
  environmentLabelOf,
  providerEntriesOf,
  onOpenThread,
  suppressed = false,
  trigger,
  children,
  onClick,
}: SidebarGroupPreviewSource & {
  name: string;
  /** Hidden while something else holds the heading: its menu, a drag or the finished popover. */
  suppressed?: boolean | undefined;
  trigger: ReactElement;
  children: ReactNode;
  onClick?: ComponentProps<typeof PreviewCardTrigger>["onClick"];
}) {
  const gt = useGT();
  const [hovered, setHovered] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [threadPreviewOpen, setThreadPreviewOpen] = useState(false);
  const pinned = modelPickerOpen || threadPreviewOpen;
  const open = !suppressed && previewThreads.length > 0 && (hovered || pinned);
  const gate = useHoverPreviewGate(open);
  const shown = open && (gate.allowed || pinned);
  const close = () => {
    closeSidebarThreadHoverPreview();
    setHovered(false);
    setModelPickerOpen(false);
    setThreadPreviewOpen(false);
  };

  return (
    <PreviewCard
      open={open}
      onDismiss={close}
      onOpenChange={(next, details) => {
        // A thread dragged across the heading must not open a popup over the drop targets.
        if (next && "buttons" in details.event && details.event.buttons !== 0) return;
        setHovered(next);
      }}
    >
      <PreviewCardTrigger
        render={trigger}
        onClick={(event) => {
          close();
          onClick?.(event);
        }}
      >
        {children}
      </PreviewCardTrigger>
      <PreviewCardPopup
        shown={shown}
        side="right"
        align="start"
        sideOffset={8}
        onPointerEnter={() => {
          setHovered(true);
          gate.onPopupEnter();
        }}
        onPointerLeave={gate.onPopupLeave}
        // The popup is a React child of the heading, whose drag, menu and click handlers skip it.
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        className="max-h-(--available-height) w-max max-w-[min(42rem,calc(100vw-2rem))] min-w-72 overflow-y-auto"
      >
        <div className="p-1">
          <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
            <span className="text-foreground" dir={textDirection(name) ?? "auto"}>
              {name}
            </span>{" "}
            <span className="tabular-nums">{previewThreads.length}</span>
          </p>
          <ul aria-label={gt`Threads in ${{ name }}`} data-testid="sidebar-group-preview">
            {shown &&
              previewThreads.map((thread) => (
                <li key={`${thread.environmentId}:${thread.id}`}>
                  <PreviewThread
                    thread={thread}
                    projectName={projectNameOf?.(thread) ?? null}
                    environmentLabel={environmentLabelOf?.(thread) ?? null}
                    providerEntryByInstanceId={
                      providerEntriesOf?.(thread) ?? EMPTY_PROVIDER_ENTRIES
                    }
                    onModelPickerOpenChange={setModelPickerOpen}
                    onHoverPreviewOpenChange={setThreadPreviewOpen}
                    onOpen={() => {
                      close();
                      onOpenThread?.(thread);
                    }}
                  />
                </li>
              ))}
          </ul>
        </div>
      </PreviewCardPopup>
    </PreviewCard>
  );
}
