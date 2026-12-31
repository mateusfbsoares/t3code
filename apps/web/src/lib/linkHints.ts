// Link hints, as in Vimium: Alt+F puts a yellow letter mark on everything clickable in view, and
// typing a mark clicks it. Escape or Alt+F again cancels.

const ALPHABET = "sadfjklewcmpgh";

const CLICKABLE = [
  "a[href]",
  "area[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "label",
  "[contenteditable]:not([contenteditable=false])",
  "[onclick]",
  ...[
    "button",
    "link",
    "tab",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "checkbox",
    "radio",
    "switch",
    "combobox",
    "treeitem",
  ].map((role) => `[role=${role}]`),
].join(",");

// Also how scrolling areas are made keyboard reachable, so it counts only around nothing else.
const FOCUSABLE = "[tabindex]:not([tabindex^='-'])";

/** `count` marks, none of them the start of another, as short as the alphabet allows. */
export function hintLabels(count: number, alphabet: string = ALPHABET): string[] {
  const labels = [""];
  let used = 0;
  while (labels.length - used < count || labels.length === 1) {
    const prefix = labels[used++]!;
    for (const letter of alphabet) labels.push(prefix + letter);
  }
  return labels.slice(used, used + count);
}

interface Target {
  readonly element: HTMLElement;
  /** Where a click lands. */
  readonly x: number;
  readonly y: number;
  readonly markX: number;
  readonly markY: number;
}

interface Hint extends Target {
  readonly label: string;
  readonly mark: HTMLElement;
}

function parentOf(node: Node): Node | null {
  return node.parentNode ?? (node as ShadowRoot).host ?? null;
}

function isInside(node: Node | null, ancestor: Node): boolean {
  while (node !== null && node !== ancestor) node = parentOf(node);
  return node !== null;
}

/** The deepest element at a point, looking into shadow roots such as the diff and file trees. */
function elementAt(doc: Document, x: number, y: number): Element | null {
  let element = doc.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const inner = element.shadowRoot.elementFromPoint(x, y);
    if (inner === null || inner === element) break;
    element = inner;
  }
  return element;
}

/** A point of the element that a mouse could click now, or null when it is hidden or covered. */
function clickablePoint(element: HTMLElement, view: Window): Target | null {
  if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
  for (const rect of element.getClientRects()) {
    const left = Math.max(rect.left, 0);
    const top = Math.max(rect.top, 0);
    const width = Math.min(rect.right, view.innerWidth) - left;
    const height = Math.min(rect.bottom, view.innerHeight) - top;
    if (width < 3 || height < 3) continue;
    for (const [fx, fy] of [
      [0.5, 0.5],
      [0.1, 0.5],
      [0.9, 0.5],
    ] as const) {
      const x = left + width * fx;
      const y = top + height * fy;
      const hit = elementAt(view.document, x, y);
      if (hit === null || !isInside(hit, element)) continue;
      const corner = elementAt(view.document, left + 1, y);
      const markX = corner !== null && isInside(corner, element) ? left : x;
      return { element, x, y, markX, markY: top };
    }
  }
  return null;
}

function findTargets(view: Window): Target[] {
  const found: { readonly target: Target; readonly guessed: boolean }[] = [];
  const visit = (root: Document | ShadowRoot) => {
    for (const element of root.querySelectorAll<HTMLElement>("*")) {
      if (element.shadowRoot) visit(element.shadowRoot);
      if (element.matches(":disabled, [aria-disabled=true]")) continue;
      // A box that only takes focus, around other targets, is not a button itself.
      let guessed = false;
      if (!element.matches(CLICKABLE)) {
        if (element.matches(FOCUSABLE)) guessed = true;
        else {
          // A pointer cursor is inherited, so only the outermost element showing it counts.
          const parent = element.parentElement;
          if (view.getComputedStyle(element).cursor !== "pointer") continue;
          if (parent && view.getComputedStyle(parent).cursor === "pointer") continue;
          if (parent?.closest(CLICKABLE)) continue;
        }
      }
      const target = clickablePoint(element, view);
      if (target !== null) found.push({ target, guessed });
    }
  };
  visit(view.document);
  return found
    .filter(
      ({ target, guessed }) =>
        !guessed ||
        !found.some(
          (other) => other.target !== target && isInside(other.target.element, target.element),
        ),
    )
    .map(({ target }) => target);
}

/** The events of a real left click, since menus and selects open on the press, not the click. */
function click(element: HTMLElement, view: Window & typeof globalThis): void {
  if (!element.isConnected) return;
  const point = clickablePoint(element, view);
  const rect = element.getBoundingClientRect();
  const { x, y } = point ?? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const hit = elementAt(view.document, x, y);
  const target = hit !== null && isInside(hit, element) ? (hit as HTMLElement) : element;
  const init = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view,
    button: 0,
    clientX: x,
    clientY: y,
    detail: 1,
  };
  const pointer = { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true };
  target.dispatchEvent(new view.PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
  if (target.dispatchEvent(new view.MouseEvent("mousedown", { ...init, buttons: 1 }))) {
    element.focus({ preventScroll: true });
  }
  target.dispatchEvent(new view.PointerEvent("pointerup", pointer));
  target.dispatchEvent(new view.MouseEvent("mouseup", init));
  target.dispatchEvent(new view.MouseEvent("click", init));
}

function drawHints(view: Window): { overlay: HTMLElement; hints: Hint[] } {
  const doc = view.document;
  const targets = findTargets(view);
  const labels = hintLabels(targets.length);
  const overlay = doc.createElement("div");
  overlay.dataset.linkHints = "";
  // The top layer keeps the marks above open dialogs and menus.
  overlay.popover = "manual";
  overlay.style.cssText =
    "position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;" +
    "padding:0;border:0;background:transparent;overflow:hidden;pointer-events:none;";
  const hints = targets.map((target, index): Hint => {
    const mark = doc.createElement("span");
    mark.textContent = labels[index]!.toUpperCase();
    mark.style.cssText =
      `position:absolute;left:${Math.max(target.markX - 4, 0)}px;top:${Math.max(target.markY - 5, 0)}px;padding:1px 3px;` +
      "background:linear-gradient(#fff785,#ffc542);color:#302505;border:1px solid #c38a22;" +
      "border-radius:3px;box-shadow:0 2px 5px rgb(0 0 0/0.35);white-space:nowrap;" +
      "font:700 11px/12px ui-monospace,monospace;letter-spacing:0.5px;";
    overlay.append(mark);
    return { ...target, label: labels[index]!, mark };
  });
  doc.body.append(overlay);
  overlay.showPopover();
  return { overlay, hints };
}

/** Installs link hints in a window. Returns the function that removes them. */
export function startLinkHints(view: Window = window): () => void {
  let active: { overlay: HTMLElement; hints: Hint[]; typed: string } | null = null;
  const swallowed = new Set<string>();

  const cancel = () => {
    active?.overlay.remove();
    active = null;
  };
  const consume = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    swallowed.add(event.code);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    // Layouts without latin letters fall back to the key's position.
    const letter = /^[a-z]$/.test(key)
      ? key
      : (/^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase() ?? "");
    const toggle =
      letter === "f" && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

    if (active === null) {
      if (!toggle || event.defaultPrevented || event.isComposing) return;
      const focused = view.document.activeElement;
      // A terminal keeps Alt+F (forward one word), and a shortcut being recorded gets its keys.
      if (focused?.closest(".xterm, [data-keybinding-capture]")) return;
      consume(event);
      if (!event.repeat) active = { ...drawHints(view), typed: "" };
      return;
    }

    if (["Alt", "Shift", "Control", "Meta", "AltGraph", "CapsLock"].includes(event.key)) return;
    // Other shortcuts still work, and leave the marks behind.
    if (event.ctrlKey || event.metaKey || (event.altKey && !toggle)) {
      cancel();
      return;
    }
    consume(event);
    if (event.repeat) return;
    if (toggle || event.key === "Escape") {
      cancel();
      return;
    }
    if (event.key === "Backspace") active.typed = active.typed.slice(0, -1);
    else if (letter !== "") {
      const typed = active.typed + letter;
      if (!active.hints.some((hint) => hint.label.startsWith(typed))) return;
      active.typed = typed;
      const chosen = active.hints.find((hint) => hint.label === typed);
      if (chosen) {
        cancel();
        click(chosen.element, view as Window & typeof globalThis);
        return;
      }
    }
    for (const hint of active.hints) {
      const matches = hint.label.startsWith(active.typed);
      hint.mark.style.display = matches ? "" : "none";
      hint.mark.textContent = hint.label.slice(active.typed.length).toUpperCase();
    }
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (swallowed.delete(event.code)) event.stopImmediatePropagation();
  };
  // The marks no longer sit on their targets once the mouse, the wheel or the window moves things.
  const events = ["mousedown", "wheel", "resize", "blur"] as const;
  const onLeave = (event: Event) => {
    // Focus moving between elements also reaches a capturing blur listener.
    if (event.type !== "blur" || event.target === view) cancel();
  };

  view.addEventListener("keydown", onKeyDown, true);
  view.addEventListener("keyup", onKeyUp, true);
  for (const name of events) view.addEventListener(name, onLeave, true);
  return () => {
    cancel();
    view.removeEventListener("keydown", onKeyDown, true);
    view.removeEventListener("keyup", onKeyUp, true);
    for (const name of events) view.removeEventListener(name, onLeave, true);
  };
}
