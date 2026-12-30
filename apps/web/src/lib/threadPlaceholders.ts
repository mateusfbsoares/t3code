/** Placeholder titles keep sidebar groups present without adding a visible thread. */
export function isVisibleThread(thread: { readonly title: string }): boolean {
  const title = thread.title.trim().toLowerCase();
  return title !== "pin" && title !== "📌" && title !== "📌\uFE0F";
}
