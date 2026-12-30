import { useGT } from "gt-react";
import { BookmarkIcon, GlobeIcon } from "lucide-react";
import { memo } from "react";

import { cn } from "~/lib/utils";
import { ComposerBanner } from "./ComposerBanner";

export const ComposerStashBadge = memo(function ComposerStashBadge(props: {
  threadCount: number;
  globalCount: number;
  menuOpen: boolean;
  /** Bumped per stash; each new key replays the pulse. 0 means never pulsed. */
  pulseKey: number;
  onToggleMenu: () => void;
}) {
  const gt = useGT();
  if (props.threadCount === 0 && props.globalCount === 0) return null;
  const pulsed = props.pulseKey > 0;
  const count = (
    <ComposerBanner.Count
      // Remounting the count per stash restarts its CSS pulse; no timer has to end it.
      key={props.pulseKey}
      className={cn(
        "flex items-center gap-1.5 text-muted-foreground",
        pulsed &&
          "animate-stash-pulse-count transition-[opacity,translate] duration-180 ease-out starting:translate-y-0.5 starting:opacity-0 motion-reduce:transition-none",
      )}
    >
      {props.threadCount > 0 ? <span data-stash-count="thread">{props.threadCount}</span> : null}
      {props.globalCount > 0 ? (
        // The globe is all that tells the two apart, so a lone global count stays distinct too.
        <span data-stash-count="global" className="flex items-center gap-0.5 opacity-70">
          <GlobeIcon aria-hidden className="size-3" />
          {props.globalCount}
        </span>
      ) : null}
    </ComposerBanner.Count>
  );

  return (
    <ComposerBanner.Root
      density="comfortable"
      width="content"
      data-composer-shoulder-tab
      className="ml-auto"
    >
      <ComposerBanner.Row
        render={<button type="button" />}
        data-prompt-stash-badge="true"
        aria-label={gt`Stashed prompts: ${{ thread: props.threadCount }} in this thread, ${{ global: props.globalCount }} global. Open stash.`}
        aria-expanded={props.menuOpen}
        className={cn(
          "transition-colors duration-200",
          props.menuOpen && "pointer-events-none",
          props.menuOpen ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          // The button keeps its identity (focus, hover) across stashes. Swapping between two
          // identical keyframes restarts the row's animation instead.
          pulsed &&
            (props.pulseKey % 2 === 0 ? "animate-stash-pulse-row-alt" : "animate-stash-pulse-row"),
        )}
        onPointerDown={(event) => event.preventDefault()}
        onClick={props.onToggleMenu}
      >
        <ComposerBanner.Icon>
          <BookmarkIcon />
        </ComposerBanner.Icon>
        <ComposerBanner.Content>
          {gt({ context: "noun, saved prompts set aside for later" })`Stash`}
        </ComposerBanner.Content>
        <ComposerBanner.Actions>{count}</ComposerBanner.Actions>
      </ComposerBanner.Row>
    </ComposerBanner.Root>
  );
});
