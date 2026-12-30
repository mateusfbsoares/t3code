import { isWindowInView, subscribeWindowInView } from "./documentActivity";
import { isElementOfAnyWindow } from "./ownerWindow";
import { guarded } from "./uiContextBoundary";
import {
  formatLayout,
  mergeLayoutRegions,
  readLayoutRegions,
  recognizePointerGestures,
  regionAt,
  type LayoutRect,
  type PointerSample,
} from "./uiContextGestures";
import {
  describeHtmlRenderTarget,
  formatHtmlRenderSpot,
  type HtmlRenderPointerPayload,
  type HtmlRenderPointerSpot,
} from "./uiContextHtmlRender";
/**
 * Records T3 Code UI activity (hover trail, pointer gestures, clicks, overlays, navigation,
 * selection, dictation) from the first composer keystroke or dictation start until send or clear.
 * On send it goes to the local writer service (~/.t3/ui-context), never into the message.
 */

export const T3_UI_CONTEXT_TAG = "t3_ui_context";

const OPEN_TAG = `<${T3_UI_CONTEXT_TAG}>\n`;
const CLOSE_TAG = `\n</${T3_UI_CONTEXT_TAG}>`;

const MIN_HOVER_TRAIL_DWELL_MS = 120;
const POINTER_THROTTLE_MS = 75;
const MAX_HOVER_TRAIL_ITEMS = 28;
const MAX_EVENT_ITEMS = 32;
const MAX_FORMATTED_CHARS = 5_000;
const POINTER_SAMPLE_MS = 30;
const MAX_POINTER_SAMPLES = 4_000;
const LAYOUT_REFRESH_MS = 1_000;

export type UiContextTrigger = "typing" | "dictation";

export interface DescribedUiTarget {
  readonly region: string;
  readonly summary: string;
  readonly key: string;
}

interface HoverTrailEntry {
  readonly key: string;
  readonly region: string;
  readonly summary: string;
  readonly firstOffsetMs: number;
  dwellMs: number;
  lastEnteredAt: number;
}

interface UiContextEventEntry {
  readonly offsetMs: number;
  readonly text: string;
}

interface ActiveHoverState {
  readonly target: DescribedUiTarget;
  readonly enteredAt: number;
  readonly trailIndex: number;
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncateText(value: string, maxChars: number): string {
  const normalized = collapseWhitespace(value);
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function formatSeconds(ms: number): string {
  const clamped = Math.max(0, ms);
  return `${(clamped / 1000).toFixed(1)}s`;
}

function readElementText(element: Element, maxChars = 90): string {
  const tag = element.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA") {
    const label =
      element.getAttribute("aria-label") ||
      element.getAttribute("placeholder") ||
      element.getAttribute("name") ||
      "";
    return truncateText(label, maxChars);
  }
  // Never leak the live composer draft body into hover summaries.
  if (
    element.getAttribute("contenteditable") === "true" ||
    element.closest('[contenteditable="true"]')
  ) {
    return "";
  }
  const raw = element.textContent ?? "";
  return truncateText(raw.slice(0, maxChars * 4), maxChars);
}

function extractThreadIdFromElement(element: Element): string | null {
  const withData = element.closest("[data-thread-id]");
  const direct = withData?.getAttribute("data-thread-id")?.trim();
  if (direct) return direct;

  const sideChat = element.closest("[data-side-chat-pane]");
  const sideChatId = sideChat?.getAttribute("data-side-chat-pane")?.trim();
  if (sideChatId) return sideChatId;

  const anchor = element.closest("a[href]");
  const href = anchor?.getAttribute("href") ?? "";
  const match = href.match(/\/(?:threads\/[^/]+|_chat\/[^/]+)\/([A-Za-z0-9_-]{6,})/);
  if (match?.[1]) return match[1];
  return null;
}

function detectUiRegion(element: Element): string {
  if (element.closest('[data-slot="tooltip-popup"], [role="tooltip"]')) return "tooltip";
  if (element.closest('[data-slot="hover-card-popup"], [data-slot="hover-card-content"]')) {
    return "hover-card";
  }
  if (element.closest('[data-slot="menu-popup"], [role="menu"], [role="listbox"]')) return "menu";
  if (element.closest('[data-slot="popover-popup"], [data-slot="popover-content"]')) {
    return "popover";
  }
  if (
    element.closest(
      '[data-slot="dialog-popup"], [data-slot="alert-dialog-popup"], [data-slot="command-dialog-popup"], [role="dialog"], [role="alertdialog"]',
    )
  ) {
    return "dialog";
  }
  if (element.closest("[data-sonner-toast], [data-slot='toast'], [data-slot='toast-popup']")) {
    return "toast";
  }
  if (element.closest("[data-side-chat-pane]")) return "side-chat";
  if (
    element.closest(
      '[data-slot="composer-shell"], [data-workspace-area="composer"], [data-composer-prompt-surface="true"]',
    )
  ) {
    return "composer";
  }
  if (
    element.closest(
      '[data-workspace-area="panel"], [data-workspace-area="details"], [data-slot="right-panel"]',
    )
  ) {
    return "right-panel";
  }
  if (element.closest('[data-slot="sidebar"], aside, nav[aria-label*="Sidebar" i]')) {
    return "sidebar";
  }
  if (element.closest("header, [data-slot='chat-header']")) return "header";
  if (element.closest("[data-message-id], [data-timeline-row], [role='log'], main")) {
    return "timeline";
  }
  return "app";
}

function findSemanticTarget(element: Element): Element {
  const interactive = element.closest(
    [
      "button",
      "a[href]",
      "[role='button']",
      "[role='tab']",
      "[role='menuitem']",
      "[role='option']",
      "[role='checkbox']",
      "[role='switch']",
      "[role='link']",
      "[data-composer-shortcut]",
      "[data-thread-id]",
      "[data-composer-item-id]",
      "[data-slot='sidebar-menu-button']",
      "[data-slot='context-chip']",
      "[data-message-id]",
      "summary",
      "input",
      "textarea",
      "select",
    ].join(", "),
  );
  if (interactive) return interactive;

  const landmark = element.closest(
    [
      "[data-slot='hover-card-popup']",
      "[data-slot='popover-popup']",
      "[data-slot='dialog-popup']",
      "[data-slot='tooltip-popup']",
      "[data-slot='composer-shell']",
      "[data-workspace-area]",
      "article",
      "pre",
      "table",
      "h1",
      "h2",
      "h3",
      "header",
    ].join(", "),
  );
  return landmark ?? element;
}

function classifyElementKind(target: Element): string {
  const role = target.getAttribute("role");
  const tag = target.tagName.toLowerCase();
  if (role === "tab") return "Tab";
  if (role === "menuitem" || role === "option") return "MenuItem";
  if (role === "switch" || role === "checkbox") return "Toggle";
  if (target.hasAttribute("data-thread-id")) return "Thread";
  if (target.hasAttribute("data-message-id")) return "Message";
  if (tag === "button" || role === "button") return "Button";
  if (tag === "a" || role === "link") return "Link";
  if (tag === "input" || tag === "textarea" || tag === "select") return "Input";
  if (tag === "pre") return "CodeBlock";
  if (tag === "h1" || tag === "h2" || tag === "h3") return "Heading";
  const slot = target.getAttribute("data-slot");
  if (slot) return slot;
  const area = target.getAttribute("data-workspace-area");
  if (area) return area;
  return tag;
}

export function describeUiElement(element: Element | null): DescribedUiTarget | null {
  if (!element || !element.isConnected) return null;
  const region = detectUiRegion(element);
  const target = findSemanticTarget(element);
  const kind = classifyElementKind(target);

  const ariaLabel = target.getAttribute("aria-label")?.trim() ?? "";
  const titleAttr = target.getAttribute("title")?.trim() ?? "";
  const shortcut = target.getAttribute("data-composer-shortcut")?.trim() ?? "";
  const state =
    target.getAttribute("aria-selected") === "true"
      ? "selected"
      : target.getAttribute("aria-expanded") === "true"
        ? "expanded"
        : target.getAttribute("aria-checked") === "true" ||
            target.getAttribute("data-state") === "checked"
          ? "checked"
          : target.getAttribute("data-active") === "true"
            ? "active"
            : "";

  const label = truncateText(ariaLabel || titleAttr || readElementText(target, 90) || shortcut, 90);
  const threadId = extractThreadIdFromElement(target);

  // Skip completely anonymous container hovers unless they are a named region.
  if (!label && !threadId && (kind === "div" || kind === "span")) {
    return null;
  }

  const parts: string[] = [`[${region}]`, kind];
  if (label) parts.push(`"${label}"`);
  const meta: string[] = [];
  if (threadId && !label.includes(threadId)) meta.push(`thread:${threadId}`);
  if (shortcut && !label.includes(shortcut)) meta.push(`cmd:${shortcut}`);
  if (state) meta.push(state);
  if (meta.length > 0) parts.push(`(${meta.join(", ")})`);

  const summary = parts.join(" ");
  const key = `${region}|${kind}|${label}|${threadId ?? ""}`;
  return { region, summary, key };
}

/** Like describeUiElement, but big containers (conversation, header, composer box) count as empty space. */
export function describePointedElement(element: Element | null): string | null {
  if (!element || !element.isConnected) return null;
  const target = findSemanticTarget(element);
  if (target.matches("[data-workspace-area], header, [data-slot='composer-shell']")) return null;
  return describeUiElement(element)?.summary ?? null;
}

function readCurrentViewSnapshot(doc: Document): string {
  const parts: string[] = [];
  const path =
    typeof window !== "undefined" && window.location
      ? `${window.location.pathname}${window.location.search}`
      : "";
  if (path) parts.push(`path=${path}`);

  const headerBreadcrumb = doc.querySelector<HTMLElement>(
    '[data-slot="workspace-breadcrumb-text"]',
  );
  const headerHeading =
    headerBreadcrumb?.textContent?.trim() ||
    doc.querySelector<HTMLElement>("header h1, header h2")?.textContent?.trim() ||
    "";
  if (headerHeading) {
    parts.push(`thread="${truncateText(headerHeading, 70)}"`);
  } else if (doc.title) {
    parts.push(`title="${truncateText(doc.title, 70)}"`);
  }

  const activeRightTab = doc.querySelector<HTMLElement>(
    '[data-workspace-area="panel"] [role="tab"][aria-selected="true"], [data-workspace-area="details"] [role="tab"][aria-selected="true"]',
  );
  const rightTabText = activeRightTab ? readElementText(activeRightTab, 40) : "";
  if (rightTabText) parts.push(`rightPanel="${rightTabText}"`);

  const openDialog = doc.querySelector<HTMLElement>(
    ':is([data-slot="dialog-popup"], [data-slot="alert-dialog-popup"], [data-slot="command-dialog-popup"]):not([data-ending-style])',
  );
  if (openDialog) {
    const dialogLabel =
      openDialog.getAttribute("aria-label") ||
      openDialog.querySelector("h1, h2, h3")?.textContent ||
      "";
    parts.push(`dialog="${truncateText(dialogLabel || "open", 50)}"`);
  }

  return parts.join(" | ");
}

function describeOverlayNode(node: Element): { kind: string; summary: string } | null {
  const match = node.matches(
    [
      '[data-slot="hover-card-popup"]',
      '[data-slot="hover-card-content"]',
      '[data-slot="popover-popup"]',
      '[data-slot="popover-content"]',
      '[data-slot="tooltip-popup"]',
      '[data-slot="menu-popup"]',
      '[data-slot="dialog-popup"]',
      '[data-slot="alert-dialog-popup"]',
      '[data-slot="command-dialog-popup"]',
      "[data-sonner-toast]",
      '[role="dialog"]',
      '[role="alertdialog"]',
      '[role="tooltip"]',
    ].join(", "),
  )
    ? node
    : node.querySelector(
        [
          '[data-slot="hover-card-popup"]',
          '[data-slot="popover-popup"]',
          '[data-slot="tooltip-popup"]',
          '[data-slot="menu-popup"]',
          '[data-slot="dialog-popup"]',
          '[data-slot="alert-dialog-popup"]',
          '[data-slot="command-dialog-popup"]',
          "[data-sonner-toast]",
        ].join(", "),
      );
  if (!match) return null;

  const slot = match.getAttribute("data-slot") ?? "";
  const kind = slot.includes("hover-card")
    ? "hover-card"
    : slot.includes("tooltip") || match.getAttribute("role") === "tooltip"
      ? "tooltip"
      : slot.includes("popover")
        ? "popover"
        : slot.includes("menu")
          ? "menu"
          : match.hasAttribute("data-sonner-toast")
            ? "toast"
            : "dialog";
  const label = match.getAttribute("aria-label")?.trim() || readElementText(match, 110);
  if (!label) return null;
  return { kind, summary: truncateText(label, 110) };
}

export class UiContextSessionTracker {
  private active = false;
  private activityListeners = new Set<(active: boolean) => void>();
  private samplingListeners = new Set<(active: boolean) => void>();
  private samplingPaused = false;

  isSampling(): boolean {
    return this.active && !this.samplingPaused;
  }

  subscribeSampling(listener: (active: boolean) => void): () => void {
    this.samplingListeners.add(listener);
    listener(this.isSampling());
    return () => this.samplingListeners.delete(listener);
  }

  setSamplingPaused(paused: boolean): void {
    if (paused === this.samplingPaused) return;
    this.samplingPaused = paused;
    this.notifySampling();
  }

  private notifySampling(): void {
    for (const listener of this.samplingListeners) listener(this.isSampling());
  }

  subscribeActivity(listener: (active: boolean) => void): () => void {
    this.activityListeners.add(listener);
    listener(this.active);
    return () => this.activityListeners.delete(listener);
  }
  private startedAt = 0;
  private trigger: UiContextTrigger | null = null;
  private dictationActive = false;
  private dictationIntervals: Array<{ startMs: number; endMs: number | null }> = [];
  private hoverTrail: HoverTrailEntry[] = [];
  private activeHover: ActiveHoverState | null = null;
  private events: UiContextEventEntry[] = [];
  private lastRoute = "";
  private lastSelection = "";
  private lastOverlaySignature = "";
  private pointerSamples: PointerSample[] = [];
  private lastPointerSampleAt = 0;
  private lastHtmlRenderHoverAt = 0;
  private layout: Map<string, LayoutRect> = new Map();
  private layoutReadAt = 0;
  private pointedCache = new WeakMap<Element, string | null>();

  isActive(): boolean {
    return this.active;
  }

  isDictationActive(): boolean {
    return this.dictationActive;
  }

  start(trigger: UiContextTrigger, now = Date.now()): void {
    if (this.active) return;
    this.active = true;
    this.samplingPaused = false;
    this.startedAt = now;
    this.trigger = trigger;
    this.hoverTrail = [];
    this.activeHover = null;
    this.events = [];
    this.dictationIntervals = [];
    this.lastOverlaySignature = "";
    this.lastSelection = "";
    this.clearPointer();
    this.lastRoute =
      typeof window !== "undefined" && window.location
        ? `${window.location.pathname}${window.location.search}`
        : "";
    for (const listener of this.activityListeners) listener(true);
    this.notifySampling();
  }

  recordDictationPhase(phase: string, now = Date.now()): void {
    const isRecording = phase === "starting" || phase === "recording";
    if (isRecording) {
      if (!this.active) {
        this.start("dictation", now);
      }
      if (!this.dictationActive) {
        this.dictationActive = true;
        const offsetMs = Math.max(0, now - this.startedAt);
        this.dictationIntervals.push({ startMs: offsetMs, endMs: null });
        this.pushEvent("dictation started", now);
      }
      return;
    }

    if (this.dictationActive) {
      this.dictationActive = false;
      const offsetMs = Math.max(0, now - this.startedAt);
      const last = this.dictationIntervals.at(-1);
      if (last && last.endMs === null) last.endMs = offsetMs;
      if (this.active) {
        this.pushEvent(
          phase === "transcribing" ? "dictation stopped (transcribing)" : "dictation ended",
          now,
        );
      }
    }
  }

  recordPointerTarget(element: Element | null, now = Date.now()): void {
    if (!this.active) return;
    this.recordDescribedHover(describeUiElement(element), now);
  }

  private recordDescribedHover(described: DescribedUiTarget | null, now: number): void {
    if (this.activeHover && described && this.activeHover.target.key === described.key) {
      this.activeHover = { ...this.activeHover, target: described };
      return;
    }
    this.flushActiveHover(now);
    if (!described) return;

    const offsetMs = Math.max(0, now - this.startedAt);
    const existingIndex = this.hoverTrail.length - 1;
    const previous = existingIndex >= 0 ? this.hoverTrail[existingIndex] : undefined;
    if (previous && previous.key === described.key) {
      previous.lastEnteredAt = now;
      this.activeHover = { target: described, enteredAt: now, trailIndex: existingIndex };
      return;
    }

    const entry: HoverTrailEntry = {
      key: described.key,
      region: described.region,
      summary: described.summary,
      firstOffsetMs: offsetMs,
      dwellMs: 0,
      lastEnteredAt: now,
    };
    this.hoverTrail.push(entry);
    if (this.hoverTrail.length > MAX_HOVER_TRAIL_ITEMS * 2) {
      this.hoverTrail = this.hoverTrail.slice(-MAX_HOVER_TRAIL_ITEMS);
    }
    this.activeHover = {
      target: described,
      enteredAt: now,
      trailIndex: this.hoverTrail.length - 1,
    };
  }

  /** Pointer sample forwarded from a sandboxed `html_render` iframe, mapped to host coordinates. */
  recordHtmlRenderPointer(
    hostX: number,
    hostY: number,
    pressed: boolean,
    spot: HtmlRenderPointerSpot,
    doc: Document | null,
    now = Date.now(),
  ): void {
    if (!this.active) return;
    const described = describeHtmlRenderTarget(spot);
    if (now - this.lastPointerSampleAt >= POINTER_SAMPLE_MS) {
      this.lastPointerSampleAt = now;
      if (doc && now - this.layoutReadAt >= LAYOUT_REFRESH_MS) {
        this.layoutReadAt = now;
        this.layout = mergeLayoutRegions(this.layout, readLayoutRegions(doc));
      }
      this.pointerSamples.push({
        x: hostX,
        y: hostY,
        t: Math.max(0, now - this.startedAt),
        pressed,
        region: regionAt(this.layout, hostX, hostY),
        target: described.summary,
        preview: spot,
      });
      if (this.pointerSamples.length > MAX_POINTER_SAMPLES) {
        this.pointerSamples = this.pointerSamples.slice(-MAX_POINTER_SAMPLES / 2);
      }
    }
    if (now - this.lastHtmlRenderHoverAt >= POINTER_THROTTLE_MS) {
      this.lastHtmlRenderHoverAt = now;
      const detail = formatHtmlRenderSpot(spot);
      this.recordDescribedHover(
        {
          region: "html-render",
          key: described.key,
          summary: detail ? `${described.summary} (${detail})` : described.summary,
        },
        now,
      );
    }
  }

  /** Click forwarded from a sandboxed `html_render` iframe. */
  recordHtmlRenderClick(spot: HtmlRenderPointerSpot, now = Date.now()): void {
    if (!this.active) return;
    const described = describeHtmlRenderTarget(spot);
    const detail = formatHtmlRenderSpot(spot);
    this.pushEvent(
      detail ? `click ${described.summary} (${detail})` : `click ${described.summary}`,
      now,
    );
  }

  /** Raw pointer position for gesture recognition, in CSS pixels from the window's top-left. */
  recordPointerSample(
    x: number,
    y: number,
    pressed: boolean,
    element: Element | null,
    doc: Document | null,
    now = Date.now(),
  ): void {
    if (!this.active) return;
    if (now - this.lastPointerSampleAt < POINTER_SAMPLE_MS) return;
    this.lastPointerSampleAt = now;
    if (doc && now - this.layoutReadAt >= LAYOUT_REFRESH_MS) {
      this.layoutReadAt = now;
      this.layout = mergeLayoutRegions(this.layout, readLayoutRegions(doc));
    }
    let target: string | null = null;
    if (element) {
      const cached = this.pointedCache.get(element);
      if (cached !== undefined) target = cached;
      else {
        target = describePointedElement(element);
        this.pointedCache.set(element, target);
      }
    }
    this.pointerSamples.push({
      x,
      y,
      t: Math.max(0, now - this.startedAt),
      pressed,
      region: regionAt(this.layout, x, y),
      target,
    });
    if (this.pointerSamples.length > MAX_POINTER_SAMPLES) {
      this.pointerSamples = this.pointerSamples.slice(-MAX_POINTER_SAMPLES / 2);
    }
  }

  recordClick(element: Element | null, now = Date.now()): void {
    if (!this.active) return;
    const described = describeUiElement(element);
    if (!described) return;
    this.pushEvent(`click ${described.summary}`, now);
  }

  recordSelection(text: string, now = Date.now()): void {
    if (!this.active) return;
    const normalized = truncateText(text, 100);
    if (!normalized || normalized === this.lastSelection) return;
    this.lastSelection = normalized;
    this.pushEvent(`selected "${normalized}"`, now);
  }

  recordNavigation(path: string, title?: string, now = Date.now()): void {
    if (!this.active) return;
    if (!path || path === this.lastRoute) return;
    this.lastRoute = path;
    const suffix = title ? ` ("${truncateText(title, 60)}")` : "";
    this.pushEvent(`navigated to ${path}${suffix}`, now);
  }

  recordOverlay(
    kind: string,
    action: "opened" | "closed",
    summary: string,
    now = Date.now(),
  ): void {
    if (!this.active) return;
    const clean = truncateText(summary, 110);
    if (!clean) return;
    const sig = `${kind}:${action}:${clean}`;
    if (sig === this.lastOverlaySignature) return;
    this.lastOverlaySignature = sig;
    this.pushEvent(`${kind} ${action}: "${clean}"`, now);
  }

  reset(): void {
    const wasActive = this.active;
    this.active = false;
    this.samplingPaused = false;
    this.startedAt = 0;
    this.trigger = null;
    this.dictationActive = false;
    this.dictationIntervals = [];
    this.hoverTrail = [];
    this.activeHover = null;
    this.events = [];
    this.lastRoute = "";
    this.lastSelection = "";
    this.lastOverlaySignature = "";
    this.clearPointer();
    if (wasActive) {
      for (const listener of this.activityListeners) listener(false);
      this.notifySampling();
    }
  }

  private clearPointer(): void {
    this.pointerSamples = [];
    this.lastPointerSampleAt = 0;
    this.lastHtmlRenderHoverAt = 0;
    this.layout = new Map();
    this.layoutReadAt = 0;
    this.pointedCache = new WeakMap();
  }

  peekFormattedContext(now = Date.now(), doc?: Document): string | null {
    if (!this.active) return null;

    // Snapshot current hover dwell without mutating the running session prematurely.
    const durationMs = Math.max(0, now - this.startedAt);
    const trail = this.hoverTrail
      .map((entry, idx) => {
        const extra =
          this.activeHover && this.activeHover.trailIndex === idx
            ? Math.max(0, now - this.activeHover.enteredAt)
            : 0;
        return { ...entry, dwellMs: entry.dwellMs + extra };
      })
      .filter((entry, idx, arr) => {
        const isCurrent = this.activeHover !== null && idx === arr.length - 1;
        return isCurrent || entry.dwellMs >= MIN_HOVER_TRAIL_DWELL_MS;
      });

    // Deduplicate adjacent entries that became adjacent after dropping micro-hovers.
    const collapsedTrail: HoverTrailEntry[] = [];
    for (const entry of trail) {
      const prev = collapsedTrail.at(-1);
      if (prev && prev.key === entry.key) {
        prev.dwellMs += entry.dwellMs;
      } else {
        collapsedTrail.push({ ...entry });
      }
    }

    const trimmedTrail = collapsedTrail.slice(-MAX_HOVER_TRAIL_ITEMS);
    const trimmedEvents = this.events.slice(-MAX_EVENT_ITEMS);

    const lines: string[] = [];
    const triggerLabel = this.trigger ?? "typing";
    const dictationNote =
      this.dictationIntervals.length > 0
        ? `; dictation ${this.dictationIntervals
            .map(
              (interval) =>
                `${formatSeconds(interval.startMs)}-${formatSeconds(interval.endMs ?? durationMs)}`,
            )
            .join(", ")}`
        : "";
    lines.push(`Window: ${formatSeconds(durationMs)} (started by ${triggerLabel}${dictationNote})`);

    const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
    if (targetDoc) {
      const view = readCurrentViewSnapshot(targetDoc);
      if (view) lines.push(`View: ${view}`);
    }

    if (this.activeHover) {
      lines.push(`Hovering now: ${this.activeHover.target.summary}`);
    }

    if (this.pointerSamples.length > 0) {
      const view = targetDoc?.defaultView;
      const viewport = { width: view?.innerWidth ?? 0, height: view?.innerHeight ?? 0 };
      const layout = targetDoc
        ? mergeLayoutRegions(this.layout, readLayoutRegions(targetDoc))
        : this.layout;
      const probe = targetDoc
        ? (x: number, y: number) => describePointedElement(targetDoc.elementFromPoint(x, y))
        : undefined;
      const gestures = recognizePointerGestures(
        this.pointerSamples,
        durationMs,
        layout,
        viewport,
        probe,
      );
      lines.push(formatLayout(layout, viewport));
      if (gestures.length > 0) {
        lines.push("Pointer gestures (x,y px and % of window):");
        for (const gesture of gestures) lines.push(`- ${gesture.text}`);
      }
    }

    if (trimmedTrail.length > 0) {
      lines.push("Hover trail:");
      for (const entry of trimmedTrail) {
        lines.push(
          `- +${formatSeconds(entry.firstOffsetMs)} (${formatSeconds(entry.dwellMs)}) ${entry.summary}`,
        );
      }
    }

    if (trimmedEvents.length > 0) {
      lines.push("UI events:");
      for (const event of trimmedEvents) {
        lines.push(`- +${formatSeconds(event.offsetMs)} ${event.text}`);
      }
    }

    let body = lines.join("\n");
    if (body.length > MAX_FORMATTED_CHARS) {
      body = `${body.slice(0, MAX_FORMATTED_CHARS - 20).trimEnd()}\n…(truncated)`;
    }
    return `${OPEN_TAG}${body}${CLOSE_TAG}`;
  }

  private flushActiveHover(now: number): void {
    if (!this.activeHover) return;
    const entry = this.hoverTrail[this.activeHover.trailIndex];
    if (entry) {
      entry.dwellMs += Math.max(0, now - this.activeHover.enteredAt);
    }
    this.activeHover = null;
  }

  private pushEvent(text: string, now: number): void {
    const offsetMs = Math.max(0, now - this.startedAt);
    this.events.push({ offsetMs, text });
    if (this.events.length > MAX_EVENT_ITEMS * 2) {
      this.events = this.events.slice(-MAX_EVENT_ITEMS);
    }
  }
}

export const uiContextTracker = new UiContextSessionTracker();

/** Maps a pointer message from an `HtmlRenderDocument` iframe into host coordinates and records it. */
export function recordHtmlRenderPointerEvent(
  frame: HTMLIFrameElement,
  title: string,
  payload: HtmlRenderPointerPayload,
  tracker: UiContextSessionTracker = uiContextTracker,
  now = Date.now(),
): void {
  if (!tracker.isActive()) return;
  const spot: HtmlRenderPointerSpot = {
    title,
    x: payload.x,
    y: payload.y,
    width: payload.width,
    height: payload.height,
    element: payload.element,
  };
  if (payload.kind === "click") {
    tracker.recordHtmlRenderClick(spot, now);
    return;
  }
  const box = frame.getBoundingClientRect();
  const zoom = frame.offsetWidth > 0 ? box.width / frame.offsetWidth : 1;
  const hostX = box.left + payload.x * zoom;
  const hostY = box.top + payload.y * zoom;
  tracker.recordHtmlRenderPointer(hostX, hostY, payload.pressed, spot, frame.ownerDocument, now);
}

export function stripUiContextFromPrompt(text: string): {
  readonly text: string;
  readonly uiContext: string | null;
} {
  const trimmedEnd = text.trimEnd();
  if (!trimmedEnd.endsWith(CLOSE_TAG)) {
    return { text, uiContext: null };
  }
  const closeIndex = trimmedEnd.length - CLOSE_TAG.length;
  const openIndex = trimmedEnd.lastIndexOf(OPEN_TAG, closeIndex);
  if (openIndex < 0) {
    return { text, uiContext: null };
  }
  if (openIndex > 0 && trimmedEnd[openIndex - 1] !== "\n") {
    return { text, uiContext: null };
  }
  const uiContext = trimmedEnd.slice(openIndex + OPEN_TAG.length, closeIndex).trim();
  const visible = trimmedEnd.slice(0, openIndex).trimEnd();
  return { text: visible, uiContext: uiContext.length > 0 ? uiContext : null };
}

export const UI_CONTEXT_FILE_NAME = "t3-ui-context.txt";

export function isUiContextFile(file: { readonly name: string; readonly source?: unknown }) {
  return (
    file.name === UI_CONTEXT_FILE_NAME &&
    (file.source as { _tag?: string } | undefined)?._tag === "pasted-text"
  );
}

/** The local service in t3-patches/services/ui-context saves this to ~/.t3/ui-context. */
export const UI_CONTEXT_WRITER_URL = "http://127.0.0.1:47613/ui-context";
const UI_CONTEXT_WRITER_WAIT_MS = 2_000;

/** Slash commands and prompts with nothing recorded write nothing. */
export function uiContextRecordForPrompt(input: {
  readonly threadId: string;
  readonly prompt: string;
  readonly context: string | null;
  readonly sentAt: string;
}) {
  if (!input.context) return null;
  const trimmed = input.prompt.trimStart();
  if (!trimmed || trimmed.startsWith("/")) return null;
  return {
    threadId: input.threadId,
    sentAt: input.sentAt,
    prompt: trimmed.slice(0, 200),
    context: input.context,
  };
}

export const uiContextWriter = {
  send: (body: string) =>
    fetch(UI_CONTEXT_WRITER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
      signal: AbortSignal.timeout(UI_CONTEXT_WRITER_WAIT_MS),
    }),
};

/** Fire and forget: without the service the context is dropped and the send goes on. */
export function publishUiContext(input: {
  readonly threadId: string;
  readonly prompt: string;
  readonly context: string | null;
}): void {
  const record = uiContextRecordForPrompt({ ...input, sentAt: new Date().toISOString() });
  if (!record) return;
  void uiContextWriter.send(JSON.stringify(record)).catch(() => undefined);
}

function isComposerTypingKeydown(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (
    event.key === "Shift" ||
    event.key === "Control" ||
    event.key === "Alt" ||
    event.key === "Meta" ||
    event.key === "Escape" ||
    event.key === "Tab" ||
    event.key === "CapsLock" ||
    event.key.startsWith("Arrow") ||
    event.key.startsWith("F")
  ) {
    return false;
  }
  const target = isElementOfAnyWindow(event.target) ? event.target : null;
  if (!target) return false;
  return Boolean(
    target.closest(
      '[data-workspace-area="composer"] [contenteditable="true"], [data-composer-prompt-surface="true"] [contenteditable="true"]',
    ),
  );
}

/**
 * Installs window/document listeners that feed `uiContextTracker`.
 * Pointer/click/overlay tracking only records while a composing or dictation session is active.
 */
export function attachGlobalUiContextListeners(
  tracker: UiContextSessionTracker = uiContextTracker,
  doc: Document = document,
): () => void {
  let lastPointerSample = 0;

  const onKeyDown = (event: KeyboardEvent) => {
    if (!tracker.isActive() && isComposerTypingKeydown(event)) {
      tracker.start("typing");
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!tracker.isActive()) return;
    const now = Date.now();
    const target = isElementOfAnyWindow(event.target) ? event.target : null;
    tracker.recordPointerSample(
      event.clientX,
      event.clientY,
      event.buttons !== 0,
      target,
      doc,
      now,
    );
    if (now - lastPointerSample < POINTER_THROTTLE_MS) return;
    lastPointerSample = now;
    tracker.recordPointerTarget(target, now);
  };

  const onClick = (event: MouseEvent) => {
    if (!tracker.isActive()) return;
    const target = isElementOfAnyWindow(event.target) ? event.target : null;
    tracker.recordClick(target);
  };

  const onSelectionChange = () => {
    if (!tracker.isActive()) return;
    const selection = doc.getSelection();
    if (!selection || selection.isCollapsed) return;
    const anchor =
      selection.anchorNode?.nodeType === Node.ELEMENT_NODE
        ? (selection.anchorNode as Element)
        : (selection.anchorNode?.parentElement ?? null);
    // Skip selections inside the composer editor itself.
    if (anchor?.closest('[data-workspace-area="composer"]')) return;
    tracker.recordSelection(selection.toString());
  };

  const mutationObserver =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver(
          guarded("overlay", (mutations: MutationRecord[]) => {
            if (!tracker.isActive()) return;
            for (const mutation of mutations) {
              for (const added of mutation.addedNodes) {
                if (added.nodeType !== Node.ELEMENT_NODE) continue;
                const overlay = describeOverlayNode(added as Element);
                if (overlay) tracker.recordOverlay(overlay.kind, "opened", overlay.summary);
              }
            }
          }),
        )
      : null;

  const controller = new AbortController();
  let session: AbortController | undefined;
  const stopSession = () => {
    session?.abort();
    session = undefined;
    mutationObserver?.disconnect();
  };
  const view = doc.defaultView;
  const sync = () => {
    if (!tracker.isSampling() || !view || !isWindowInView(view)) {
      stopSession();
      return;
    }
    if (session) return;
    session = new AbortController();
    const signal = session.signal;
    lastPointerSample = 0;
    if (doc.body) mutationObserver?.observe(doc.body, { childList: true, subtree: true });
    doc.addEventListener("pointermove", guarded("hover", onPointerMove), {
      capture: true,
      passive: true,
      signal,
    });
    doc.addEventListener("click", guarded("click", onClick), { capture: true, signal });
    doc.addEventListener("selectionchange", guarded("selection", onSelectionChange), { signal });
  };
  const unsubscribe = tracker.subscribeSampling(sync);
  const releaseVisibility = view && subscribeWindowInView(sync, view);
  doc.addEventListener("keydown", guarded("typing", onKeyDown), {
    capture: true,
    signal: controller.signal,
  });
  return () => {
    controller.abort();
    unsubscribe();
    releaseVisibility?.();
    stopSession();
  };
}
