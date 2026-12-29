import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { hintLabels, startLinkHints } from "./linkHints";

function setup(html: string): Disposable {
  document.body.innerHTML = html;
  const stop = startLinkHints(window);
  return {
    [Symbol.dispose]: () => {
      stop();
      document.body.innerHTML = "";
    },
  };
}

const marks = () =>
  [...document.querySelectorAll<HTMLElement>("[data-link-hints] > span")].filter(
    (mark) => mark.style.display !== "none",
  );

describe("link hints", () => {
  it("builds short marks where none starts another", () => {
    for (const count of [1, 5, 14, 15, 60, 400]) {
      const labels = hintLabels(count);
      expect(new Set(labels).size).toBe(count);
      expect(labels.some((a) => labels.some((b) => a !== b && b.startsWith(a)))).toBe(false);
    }
    expect(hintLabels(3).every((label) => label.length === 1)).toBe(true);
  });

  it("marks what is clickable and clicks the typed one", async () => {
    using _page = setup(`
      <button id="one">One</button>
      <div id="two" style="cursor:pointer"><span>Two</span></div>
      <button disabled>Disabled</button>
      <button style="visibility:hidden">Hidden</button>
      <input id="field" />`);
    const clicked: string[] = [];
    document.body.addEventListener("click", (event) =>
      clicked.push((event.target as Element).closest("[id]")!.id),
    );
    const typed = vi.fn();
    window.addEventListener("keydown", typed, true);

    await userEvent.keyboard("{Alt>}f{/Alt}");
    expect(marks()).toHaveLength(3);
    typed.mockClear();
    await userEvent.keyboard(marks()[1]!.textContent!.toLowerCase());
    expect(clicked).toEqual(["two"]);
    expect(marks()).toHaveLength(0);
    expect(typed).not.toHaveBeenCalled();

    await userEvent.keyboard("{Alt>}f{/Alt}");
    await userEvent.keyboard(marks()[2]!.textContent!.toLowerCase());
    expect(document.activeElement?.id).toBe("field");
    window.removeEventListener("keydown", typed, true);
  });

  it("narrows two letter marks and cancels with Escape or Alt+F", async () => {
    using _page = setup(Array.from({ length: 30 }, (_, i) => `<button>${i}</button>`).join(""));
    const clicked = vi.fn();
    document.body.addEventListener("click", clicked);

    await userEvent.keyboard("{Alt>}f{/Alt}");
    const long = marks().find((mark) => mark.textContent!.length === 2)!;
    const first = long.textContent![0]!.toLowerCase();
    await userEvent.keyboard(first);
    expect(marks().length).toBeLessThan(30);
    await userEvent.keyboard("{Backspace}");
    expect(marks()).toHaveLength(30);
    await userEvent.keyboard("{Escape}");
    expect(marks()).toHaveLength(0);
    await userEvent.keyboard("{Alt>}f{/Alt}{Alt>}f{/Alt}");
    expect(marks()).toHaveLength(0);
    expect(clicked).not.toHaveBeenCalled();
  });
});
