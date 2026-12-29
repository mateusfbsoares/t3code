import { describe, expect, it } from "vite-plus/test";
import {
  describeHtmlRenderTarget,
  formatHtmlRenderSpot,
  HTML_RENDER_POINTER_METHOD,
  injectHtmlRenderPointerBridge,
  readHtmlRenderPointerEvent,
  type HtmlRenderPointerSpot,
} from "./uiContextHtmlRender";
import {
  recognizePointerGestures,
  regionAt,
  type LayoutRect,
  type PointerSample,
} from "./uiContextGestures";
import { UiContextSessionTracker } from "./uiContextTracker";

const viewport = { width: 1600, height: 900 };
const layout = new Map<string, LayoutRect>([
  ["timeline", { x0: 300, y0: 48, x1: 1200, y1: 800, present: true }],
]);

describe("uiContextHtmlRender", () => {
  it("parses valid pointer bridge messages and rejects malformed ones", () => {
    expect(readHtmlRenderPointerEvent(null)).toBeUndefined();
    expect(readHtmlRenderPointerEvent({ jsonrpc: "2.0", method: "other", params: {} })).toBeUndefined();
    expect(
      readHtmlRenderPointerEvent({
        jsonrpc: "2.0",
        method: HTML_RENDER_POINTER_METHOD,
        params: { kind: "move", x: NaN, y: 10, width: 400, height: 300, pressed: false, element: null },
      }),
    ).toBeUndefined();

    const parsed = readHtmlRenderPointerEvent({
      jsonrpc: "2.0",
      method: HTML_RENDER_POINTER_METHOD,
      params: {
        kind: "move",
        x: 200,
        y: 150,
        width: 400,
        height: 300,
        pressed: false,
        element: {
          label: 'img "Front mockup"',
          context: "Option A",
          x: 100,
          y: 75,
          width: 200,
          height: 200,
          naturalWidth: 1000,
          naturalHeight: 1000,
          naturalX: 500,
          naturalY: 375,
        },
      },
    });
    expect(parsed).toEqual({
      kind: "move",
      x: 200,
      y: 150,
      width: 400,
      height: 300,
      pressed: false,
      element: {
        label: 'img "Front mockup"',
        context: "Option A",
        x: 100,
        y: 75,
        width: 200,
        height: 200,
        naturalWidth: 1000,
        naturalHeight: 1000,
        naturalX: 500,
        naturalY: 375,
      },
    });
  });

  it("injects the pointer bridge script into html_render documents", () => {
    const html = "<!doctype html><html><body><p>Hi</p></body></html>";
    const injected = injectHtmlRenderPointerBridge(html);
    expect(injected.startsWith(html)).toBe(true);
    expect(injected).toContain(HTML_RENDER_POINTER_METHOD);
    expect(injected).toContain("__t3UiContextPointerBridge");
  });

  it("formats preview dwell and circled gestures with frame and image/SVG coordinates", () => {
    const imgSpot = (dx: number, dy: number): HtmlRenderPointerSpot => ({
      title: "T-shirt Mockups",
      x: 200 + dx,
      y: 150 + dy,
      width: 400,
      height: 300,
      element: {
        label: 'img "Fofinho front"',
        context: "Option B",
        x: 100 + dx,
        y: 75 + dy,
        width: 200,
        height: 200,
        naturalWidth: 1000,
        naturalHeight: 1000,
        naturalX: 500 + dx * 5,
        naturalY: 375 + dy * 5,
      },
    });
    const target = describeHtmlRenderTarget(imgSpot(0, 0));
    expect(target.summary).toBe('[html-render "T-shirt Mockups"] img "Fofinho front" (in "Option B")');
    expect(formatHtmlRenderSpot(imgSpot(0, 0))).toBe(
      "frame 200,150 (50%,50%); el 50%,38%; img 500,375 of 1000x1000px",
    );

    const dwellSamples: PointerSample[] = Array.from({ length: 30 }, (_, i) => ({
      x: 600 + (i % 2),
      y: 350 + (i % 2),
      t: i * 35,
      pressed: false,
      region: regionAt(layout, 600, 350),
      target: target.summary,
      preview: imgSpot(i % 2, i % 2),
    }));
    const [dwell] = recognizePointerGestures(dwellSamples, 1500, layout, viewport);
    expect(dwell?.kind).toBe("dwelled");
    expect(dwell?.text).toContain('[html-render "T-shirt Mockups"] img "Fofinho front" (in "Option B")');
    expect(dwell?.text).toContain("frame 201,151 (50%,50%); el 51%,38%; img 505,380 of 1000x1000px");

    const circleSamples: PointerSample[] = Array.from({ length: 49 }, (_, i) => {
      const a = (i / 24) * 2 * Math.PI;
      const dx = Math.round(40 * Math.cos(a));
      const dy = Math.round(40 * Math.sin(a));
      return {
        x: 600 + dx,
        y: 350 + dy,
        t: i * 30,
        pressed: false,
        region: regionAt(layout, 600 + dx, 350 + dy),
        target: target.summary,
        preview: imgSpot(dx, dy),
      };
    });
    const [circled] = recognizePointerGestures(
      circleSamples,
      circleSamples.at(-1)!.t + 50,
      layout,
      viewport,
    );
    expect(circled?.kind).toBe("circled");
    expect(circled?.text).toContain("preview box: frame 160-240,110-190 (40-60%,37-63%)");
    expect(circled?.text).toMatch(/el 30-70%,18-5[78]%/);
    expect(circled?.text).toContain("img 300-700,175-575 of 1000x1000px");
  });

  it("records html_render pointer moves and clicks on UiContextSessionTracker", () => {
    const tracker = new UiContextSessionTracker();
    tracker.start("typing", 1_000);
    const spot: HtmlRenderPointerSpot = {
      title: "Mockups",
      x: 120,
      y: 80,
      width: 400,
      height: 300,
      element: {
        label: 'svg#shirt > g#collar',
        x: 60,
        y: 40,
        width: 200,
        height: 200,
        svgX: 60,
        svgY: 40,
        svgWidth: 200,
        svgHeight: 200,
      },
    };
    tracker.recordHtmlRenderPointer(520, 280, false, spot, null, 1_100);
    tracker.recordHtmlRenderPointer(520, 280, false, spot, null, 2_000);
    tracker.recordHtmlRenderClick(spot, 2_100);

    const formatted = tracker.peekFormattedContext(2_200);
    expect(formatted).toContain(
      'Hovering now: [html-render "Mockups"] svg#shirt > g#collar (frame 120,80 (30%,27%); el 30%,20%; svg 60,40 of 200x200)',
    );
    expect(formatted).toContain(
      'click [html-render "Mockups"] svg#shirt > g#collar (frame 120,80 (30%,27%); el 30%,20%; svg 60,40 of 200x200)',
    );
  });
});
