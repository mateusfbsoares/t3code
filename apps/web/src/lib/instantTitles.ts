// The browser waits before showing a `title`, with no setting to change that, so draw it ourselves.
export function installInstantTitles(doc: Document = document) {
  let target: Element | null = null;
  let text = "";
  let addedLabel = false;
  let popup: HTMLDivElement | null = null;

  const hide = () => {
    popup?.remove();
    popup = null;
    if (!target) return;
    // A render may have set a new title meanwhile.
    if (!target.hasAttribute("title")) target.setAttribute("title", text);
    if (addedLabel) target.removeAttribute("aria-label");
    target = null;
  };

  const show = (event: PointerEvent) => {
    if (event.pointerType === "touch" || !(event.target instanceof Element)) return;
    if (target?.contains(event.target) && !event.target.closest("[title]:not(iframe)")) return;
    const next = event.target.closest("[title]:not(iframe)");
    hide();
    const title = next?.getAttribute("title");
    if (!next || !title) return;
    target = next;
    text = title;
    addedLabel = !next.hasAttribute("aria-label") && !next.textContent?.trim();
    if (addedLabel) next.setAttribute("aria-label", title);
    next.removeAttribute("title");

    popup = doc.createElement("div");
    popup.setAttribute("aria-hidden", "true");
    popup.className =
      "dropdown-glass pointer-events-none fixed z-[200] max-w-80 rounded-md px-2 py-1 text-xs break-words whitespace-pre-line text-popover-foreground shadow-md/5";
    popup.textContent = title;
    (next.closest("dialog") ?? doc.body).append(popup);
    const rect = next.getBoundingClientRect();
    const view = doc.documentElement;
    const { offsetWidth: width, offsetHeight: height } = popup;
    const left = rect.left + (rect.width - width) / 2;
    const above = rect.top - height - 4;
    popup.style.left = `${Math.max(4, Math.min(left, view.clientWidth - width - 4))}px`;
    popup.style.top = `${above >= 4 ? above : rect.bottom + 4}px`;
  };

  const leaveWindow = (event: PointerEvent) => {
    if (event.relatedTarget === null) hide();
  };

  doc.addEventListener("pointerover", show, true);
  doc.addEventListener("pointerout", leaveWindow, true);
  doc.addEventListener("pointerdown", hide, true);
  doc.addEventListener("keydown", hide, true);
  doc.addEventListener("scroll", hide, true);
  return () => {
    hide();
    doc.removeEventListener("pointerover", show, true);
    doc.removeEventListener("pointerout", leaveWindow, true);
    doc.removeEventListener("pointerdown", hide, true);
    doc.removeEventListener("keydown", hide, true);
    doc.removeEventListener("scroll", hide, true);
  };
}
