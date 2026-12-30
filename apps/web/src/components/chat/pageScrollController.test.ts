import { describe, expect, test } from "vite-plus/test";

import { createPageScrollController, getTimelinePageScrollKey } from "./pageScrollController";

describe("page scroll helpers", () => {
  const composerPageScrollEvent = (
    overrides: Partial<Parameters<typeof getTimelinePageScrollKey>[0]> = {},
  ) => ({
    altKey: false,
    clientHeight: 200,
    composerEmpty: false,
    ctrlKey: false,
    defaultPrevented: false,
    isComposing: false,
    key: "PageDown",
    keyCode: 34,
    metaKey: false,
    scrollHeight: 200,
    scrollTop: 0,
    shiftKey: false,
    ...overrides,
  });

  test.each(["Home", "End"])("leaves %s in the composer unless the draft is empty", (key) => {
    expect(getTimelinePageScrollKey(composerPageScrollEvent({ key }))).toBeNull();
    const empty = { key, composerEmpty: true };
    expect(getTimelinePageScrollKey(composerPageScrollEvent(empty))).toBe(key);
    expect(
      getTimelinePageScrollKey(
        composerPageScrollEvent({ ...empty, scrollHeight: 600, scrollTop: 200 }),
      ),
    ).toBeNull();
    expect(
      getTimelinePageScrollKey(composerPageScrollEvent({ ...empty, shiftKey: true })),
    ).toBeNull();
  });

  test("leaves page keys to an overflowing composer until it reaches the boundary", () => {
    expect(
      getTimelinePageScrollKey(composerPageScrollEvent({ scrollHeight: 600, scrollTop: 0 })),
    ).toBeNull();
    expect(
      getTimelinePageScrollKey(
        composerPageScrollEvent({
          key: "PageUp",
          keyCode: 33,
          scrollHeight: 600,
          scrollTop: 400,
        }),
      ),
    ).toBeNull();

    expect(
      getTimelinePageScrollKey(
        composerPageScrollEvent({
          key: "PageUp",
          keyCode: 33,
          scrollHeight: 600,
          scrollTop: 0,
        }),
      ),
    ).toBe("PageUp");
    expect(
      getTimelinePageScrollKey(composerPageScrollEvent({ scrollHeight: 600, scrollTop: 400 })),
    ).toBe("PageDown");
  });
});

describe("step scroll", () => {
  test("moves a share of a page per press", () => {
    const container = {
      clientHeight: 536,
      scrollHeight: 5000,
      scrollTop: 1000,
      getBoundingClientRect: () => ({ height: 536 }),
    };
    const controller = createPageScrollController({
      getContainer: () => container,
      getScrollPaddingBottomPx: () => 0,
      distanceFactor: 0.25,
      env: {
        now: () => 0,
        requestAnimationFrame: () => 0,
        cancelAnimationFrame: () => {},
        setTimeout: () => 0,
        clearTimeout: () => {},
        prefersReducedMotion: () => true,
      },
    });
    // A page is the height minus the 36px alignment offset: 500px, so a quarter is 125px.
    controller.handleKeyDown("PageDown");
    expect(container.scrollTop).toBe(1125);
    controller.releaseActiveKey();
    controller.handleKeyDown("PageUp");
    expect(container.scrollTop).toBe(1000);
  });
});
