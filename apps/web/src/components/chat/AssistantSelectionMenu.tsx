import { useGT } from "gt-react";
import { MessagesSquareIcon, QuoteIcon, Volume2Icon } from "lucide-react";
import { Button } from "../ui/button";
import { use, type ComponentPropsWithRef, type MouseEventHandler, type Ref } from "react";
import { HiddenThreadContext } from "./backgroundThread";

export function AssistantSelectionMenu({
  ref,
  className = "fixed",
  headerSlot,
  onBlur,
  onKeyUp,
  citeButtonRef,
  sideChatButtonRef,
  tooLong,
  onCite,
  onAskInSideChat,
  onRead,
  dismiss,
}: Pick<ComponentPropsWithRef<"div">, "ref" | "className" | "onBlur" | "onKeyUp"> & {
  /** Set when the actions sit beside a thread's title instead of floating by the selection. */
  headerSlot?: HTMLElement | null;
  citeButtonRef?: Ref<HTMLButtonElement>;
  /** Passed where the side chat shortcut presses this button, so the chat leaves the key to it. */
  sideChatButtonRef?: Ref<HTMLButtonElement>;
  tooLong: boolean;
  onCite: MouseEventHandler<HTMLButtonElement> | undefined;
  onAskInSideChat: (() => void) | undefined;
  onRead?: (() => void) | undefined;
  dismiss: () => void;
}) {
  const hiddenThread = use(HiddenThreadContext);
  const gt = useGT();
  return (
    <div
      ref={ref}
      onBlur={onBlur}
      onKeyUp={onKeyUp}
      role="toolbar"
      data-assistant-selection-menu=""
      tabIndex={-1}
      aria-label={gt`Selection actions`}
      className={
        headerSlot
          ? // Without room for the names, the icons stand alone and screen readers still get the names.
            headerSlot.dataset.selectionActionsSlot === "icons"
            ? "flex gap-0.5 [&_button]:w-7 [&_button]:justify-start [&_button]:gap-4 [&_button]:overflow-hidden [&_button]:px-1.5"
            : "flex gap-0.5 @max-2xl/chat-header:[&_button]:w-7 @max-2xl/chat-header:[&_button]:justify-start @max-2xl/chat-header:[&_button]:gap-4 @max-2xl/chat-header:[&_button]:overflow-hidden @max-2xl/chat-header:[&_button]:px-1.5"
          : `${className} z-50 flex flex-wrap gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg`
      }
      onPointerDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      {onCite ? (
        <Button
          ref={citeButtonRef}
          type="button"
          size="sm"
          variant="ghost"
          disabled={tooLong}
          data-assistant-cite-action={hiddenThread ? undefined : tooLong ? "disabled" : "enabled"}
          aria-label={tooLong ? gt`Selection is too long to cite` : gt`Cite selection in composer`}
          onClick={onCite}
        >
          <QuoteIcon aria-hidden="true" />
          {tooLong
            ? gt`Shorten selection`
            : gt({ context: "verb, button that quotes the selected text" })`Cite`}
        </Button>
      ) : null}
      {onAskInSideChat ? (
        <Button
          ref={sideChatButtonRef}
          type="button"
          size="sm"
          variant="ghost"
          disabled={tooLong}
          data-assistant-side-chat-action={
            hiddenThread || !sideChatButtonRef ? undefined : tooLong ? "disabled" : "enabled"
          }
          onClick={onAskInSideChat}
        >
          <MessagesSquareIcon aria-hidden="true" />
          {gt`Ask in side chat`}
        </Button>
      ) : null}
      {onRead ? (
        <Button type="button" size="sm" variant="ghost" onClick={onRead}>
          <Volume2Icon aria-hidden="true" />
          {gt`Read from here`}
        </Button>
      ) : null}
    </div>
  );
}
