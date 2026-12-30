import { PreviewCard as PreviewCardPrimitive } from "@base-ui/react/preview-card";
import { createContext, use } from "react";

import { useHoverModal } from "~/lib/hoverModals";
import { cn } from "~/lib/utils";
import { usePopupActionsRef } from "./open-popups";
import { usePortalContainer } from "./portal-container";

const DismissContext = createContext<() => void>(() => {});

/** `onDismiss` closes a card that something besides the hover also keeps open, such as a picker. */
function PreviewCard<Payload = unknown>({
  onDismiss,
  ...props
}: PreviewCardPrimitive.Root.Props<Payload> & { onDismiss?: () => void }) {
  const actionsRef = usePopupActionsRef(props.actionsRef);
  return (
    <DismissContext value={onDismiss ?? (() => actionsRef.current?.close())}>
      <PreviewCardPrimitive.Root
        {...props}
        actionsRef={actionsRef}
        onOpenChange={(open, details) => {
          // Shown cards take Escape in hoverModals; one waiting for Ctrl must let it through.
          if (details.reason === "escape-key") {
            details.cancel();
            details.allowPropagation();
            return;
          }
          props.onOpenChange?.(open, details);
        }}
      />
    </DismissContext>
  );
}

/** Rendered inside the portal, so it is mounted exactly while the card shows. */
function HoverModalRegistration() {
  useHoverModal(true, use(DismissContext));
  return null;
}

function PreviewCardTrigger(props: PreviewCardPrimitive.Trigger.Props) {
  return <PreviewCardPrimitive.Trigger
      data-slot="preview-card-trigger"
      {...props}
      delay={0}
      closeDelay={0}
    />;
}

function PreviewCardPopup({
  className,
  align = "start",
  side = "top",
  sideOffset = 6,
  shown = true,
  ...props
}: PreviewCardPrimitive.Popup.Props & {
  align?: PreviewCardPrimitive.Positioner.Props["align"];
  side?: PreviewCardPrimitive.Positioner.Props["side"];
  sideOffset?: PreviewCardPrimitive.Positioner.Props["sideOffset"];
  /** False keeps a hovered card out of sight, such as while it waits for Ctrl. */
  shown?: boolean;
}) {
  const container = usePortalContainer();
  if (!shown) return null;
  return (
    <PreviewCardPrimitive.Portal container={container}>
      <HoverModalRegistration />
      <PreviewCardPrimitive.Positioner
        align={align}
        className="z-[140] max-w-(--available-width) data-anchor-hidden:pointer-events-none data-anchor-hidden:opacity-0"
        data-slot="preview-card-positioner"
        side={side}
        sideOffset={sideOffset}
      >
        <PreviewCardPrimitive.Popup
          className={cn(
            "origin-(--transform-origin) rounded-lg border bg-popover text-popover-foreground shadow-lg outline-none transition-[scale,opacity] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0",
            className,
          )}
          data-slot="preview-card-popup"
          {...props}
        />
      </PreviewCardPrimitive.Positioner>
    </PreviewCardPrimitive.Portal>
  );
}

export { PreviewCard, PreviewCardPopup, PreviewCardTrigger };
