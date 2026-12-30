import { cn } from "~/lib/utils";

/*
 * `tree` has one flag per level, from the group's own rows (level 0) down to the row's level:
 * "1" when that level lists more below the row.
 */

/** A row's indent: a step per level under the group. */
export const subgroupTreeIndent = (tree: string) => `calc(var(--spacing) * ${1 + tree.length * 4})`;

export function SubgroupTreeLines({
  tree,
  elbow,
  className,
}: {
  tree: string;
  /** The height at which the branch meets the row. */
  elbow: "h-1/2" | "h-[calc(--spacing(4.5)+1px)]";
  className: string;
}) {
  const level = tree.length - 1;
  const at = (depth: number) => ({ insetInlineStart: `calc(var(--spacing) * ${depth * 4})` });
  return (
    // One opacity group: the rail and the branch share pixels where they meet, and two
    // translucent lines add up there. It ends at the row surface.
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute start-3 -top-px bottom-0 text-sidebar-foreground",
        className,
      )}
      style={{ width: `calc(var(--spacing) * ${2 + level * 4})` }}
    >
      {Array.from(tree, (more, depth) =>
        more === "1" ? (
          <span key={depth} className="absolute inset-y-0 border-s border-current" style={at(depth)} />
        ) : null,
      )}
      <span
        className={cn("absolute top-0 w-2 rounded-es border-s border-b border-current", elbow)}
        style={at(level)}
      />
    </span>
  );
}
