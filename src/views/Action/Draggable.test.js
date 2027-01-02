import { act } from "react";
import { createRoot } from "react-dom/client";
import Draggable, { getEdgePosition } from "./Draggable";
import { putFab } from "../../libs/storage";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../libs/mobile", () => ({ isMobile: false }));
jest.mock("../../libs/storage", () => ({ putFab: jest.fn() }));

describe("Draggable FAB edge locking", () => {
  let container;
  let root;
  let draggable;
  let originalClientWidth;
  let originalClientHeight;
  let getBoundingClientRect;
  let originalInnerWidth;
  let originalInnerHeight;
  let originalScrollingElement;

  beforeEach(() => {
    jest.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    originalInnerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
    originalInnerHeight = Object.getOwnPropertyDescriptor(
      window,
      "innerHeight"
    );
    originalScrollingElement = Object.getOwnPropertyDescriptor(
      document,
      "scrollingElement"
    );
    Object.defineProperty(document, "scrollingElement", {
      configurable: true,
      value: document.documentElement,
    });
    originalClientWidth = Object.getOwnPropertyDescriptor(
      document.documentElement,
      "clientWidth"
    );
    originalClientHeight = Object.getOwnPropertyDescriptor(
      document.documentElement,
      "clientHeight"
    );
    setViewport(600, 400);
    HTMLElement.prototype.setPointerCapture = jest.fn();
    getBoundingClientRect = jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function () {
        if (this === draggable) {
          const match = this.style.transform.match(
            /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/
          );
          const left = Number(match?.[1] || 0);
          const top = Number(match?.[2] || 0);
          return {
            x: left,
            y: top,
            left,
            top,
            right: left + 40,
            bottom: top + 40,
            width: 40,
            height: 40,
            toJSON: () => ({}),
          };
        }
        return {
          x: 0,
          y: 0,
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
          toJSON: () => ({}),
        };
      });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    getBoundingClientRect.mockRestore();
    jest.restoreAllMocks();
    putFab.mockReset();
    jest.useRealTimers();
    restoreProperty(
      document.documentElement,
      "clientWidth",
      originalClientWidth
    );
    restoreProperty(
      document.documentElement,
      "clientHeight",
      originalClientHeight
    );
    restoreProperty(window, "innerWidth", originalInnerWidth);
    restoreProperty(window, "innerHeight", originalInnerHeight);
    restoreProperty(document, "scrollingElement", originalScrollingElement);
  });

  function setViewport(width, height) {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: width,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height,
    });
    Object.defineProperty(document.documentElement, "clientWidth", {
      configurable: true,
      value: width,
    });
    Object.defineProperty(document.documentElement, "clientHeight", {
      configurable: true,
      value: height,
    });
  }

  function restoreProperty(target, property, descriptor) {
    if (descriptor) {
      Object.defineProperty(target, property, descriptor);
    } else {
      delete target[property];
    }
  }

  function renderFab(props = {}) {
    const fab = {
      windowSize: { w: 600, h: 400 },
      width: 40,
      height: 40,
      left: 580,
      top: 200,
      edge: "right",
      snapEdge: true,
      handler: <span>fab</span>,
      ...props,
    };
    act(() => root.render(<Draggable {...fab} />));
    draggable = container.firstElementChild;
    return fab;
  }

  function rerenderFab(fab, props) {
    const nextFab = { ...fab, ...props };
    act(() => root.render(<Draggable {...nextFab} />));
    return nextFab;
  }

  test("keeps the cross-axis fully visible at viewport corners", () => {
    const dimensions = {
      x: 580,
      y: 390,
      width: 56,
      height: 56,
      windowWidth: 600,
      windowHeight: 400,
    };

    expect(
      getEdgePosition({ ...dimensions, revealed: false, edge: "right" })
    ).toEqual({ x: 572, y: 344 });
    expect(
      getEdgePosition({ ...dimensions, revealed: true, edge: "right" })
    ).toEqual({ x: 544, y: 344 });
    expect(
      getEdgePosition({ ...dimensions, revealed: false, edge: "bottom" })
    ).toEqual({ x: 544, y: 372 });
    expect(
      getEdgePosition({ ...dimensions, revealed: true, edge: "bottom" })
    ).toEqual({ x: 544, y: 344 });
  });

  test("keeps the right edge during immediate and debounced viewport resize", () => {
    const fab = renderFab();
    expect(draggable.style.width).toBe("40px");
    expect(draggable.style.transform).toBe("translate(580px, 200px)");

    setViewport(1200, 800);
    act(() => window.dispatchEvent(new Event("resize")));
    expect(draggable.style.transform).toBe("translate(1180px, 400px)");

    rerenderFab(fab, { windowSize: { w: 1200, h: 800 } });
    expect(draggable.style.transform).toBe("translate(1180px, 400px)");
  });

  test("uses the quirks-mode viewport during immediate resize", () => {
    jest.spyOn(document, "compatMode", "get").mockReturnValue("BackCompat");
    Object.defineProperty(document, "scrollingElement", {
      configurable: true,
      value: document.body,
    });
    jest.spyOn(document.body, "clientWidth", "get").mockReturnValue(1200);
    jest.spyOn(document.body, "clientHeight", "get").mockReturnValue(800);
    setViewport(1200, 800);
    Object.defineProperty(document.documentElement, "clientHeight", {
      configurable: true,
      value: 9441,
    });
    const fab = renderFab();

    act(() => window.dispatchEvent(new Event("resize")));
    expect(draggable.style.transform).toBe("translate(1180px, 400px)");

    rerenderFab(fab, { windowSize: { w: 1200, h: 800 } });
    expect(draggable.style.transform).toBe("translate(1180px, 400px)");
  });

  test.each([
    ["left", -20, 100, { x: 0, y: 100 }, { x: 0, y: 200 }],
    ["right", 580, 100, { x: 560, y: 100 }, { x: 1160, y: 200 }],
    ["top", 250, -20, { x: 250, y: 0 }, { x: 500, y: 0 }],
    ["bottom", 250, 380, { x: 250, y: 360 }, { x: 500, y: 760 }],
  ])(
    "keeps the %s edge fully visible without saving it when half-hide is disabled",
    (edge, left, top, initial, resized) => {
      const fab = renderFab({ edge, left, top, halfHide: false });
      act(() => jest.runOnlyPendingTimers());

      expect(draggable.style.transform).toBe(
        `translate(${initial.x}px, ${initial.y}px)`
      );

      setViewport(1200, 800);
      act(() => window.dispatchEvent(new Event("resize")));
      expect(draggable.style.transform).toBe(
        `translate(${resized.x}px, ${resized.y}px)`
      );

      rerenderFab(fab, { windowSize: { w: 1200, h: 800 } });
      act(() => jest.runOnlyPendingTimers());
      expect(draggable.style.transform).toBe(
        `translate(${resized.x}px, ${resized.y}px)`
      );
      expect(putFab).not.toHaveBeenCalled();
    }
  );

  test("constrains a content panel to its requested width", () => {
    renderFab({
      width: 360,
      height: 442,
      left: 120,
      top: 40,
      edge: undefined,
      snapEdge: false,
      usePaper: true,
    });

    expect(draggable.style.width).toBe("360px");
    expect(draggable.querySelector(".MuiPaper-root")).not.toBeNull();
  });

  test("applies a non-snapping panel's initial position before paint", () => {
    renderFab({ snapEdge: false, left: 120, top: 90 });
    expect(draggable.style.transform).toBe("translate(120px, 90px)");
    expect(putFab).not.toHaveBeenCalled();
  });

  test("centers using the rendered panel height instead of its estimate", () => {
    getBoundingClientRect.mockReturnValue({ width: 360, height: 200 });
    renderFab({
      snapEdge: false,
      left: undefined,
      top: undefined,
      width: 360,
      height: 442,
    });
    expect(draggable.style.transform).toBe("translate(120px, 100px)");
  });

  test("centers a new panel and restores its reported position after remount", () => {
    const onPositionChange = jest.fn();
    renderFab({
      snapEdge: false,
      left: undefined,
      top: undefined,
      onPositionChange,
    });
    expect(draggable.style.transform).toBe("translate(280px, 180px)");
    expect(onPositionChange).toHaveBeenLastCalledWith({
      x: 280 / 600,
      y: 180 / 400,
    });

    const handle = draggable.firstElementChild.firstElementChild;
    act(() =>
      handle.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          clientX: 290,
          clientY: 190,
        })
      )
    );
    act(() =>
      handle.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 390,
          clientY: 240,
        })
      )
    );
    act(() =>
      handle.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }))
    );
    const saved = onPositionChange.mock.calls.at(-1)[0];
    expect(draggable.getBoundingClientRect().left).toBeCloseTo(380);
    expect(draggable.getBoundingClientRect().top).toBeCloseTo(230);

    act(() => root.render(null));
    renderFab({ snapEdge: false, left: saved.x * 600, top: saved.y * 400 });
    expect(draggable.getBoundingClientRect().left).toBeCloseTo(380);
    expect(draggable.getBoundingClientRect().top).toBeCloseTo(230);
    expect(putFab).not.toHaveBeenCalled();
  });

  test("clamps a remembered panel inside a smaller viewport", () => {
    const fab = renderFab({ snapEdge: false, left: 550, top: 350 });
    setViewport(300, 200);
    rerenderFab(fab, { windowSize: { w: 300, h: 200 } });
    expect(draggable.style.transform).toBe("translate(260px, 160px)");
  });

  test("does not begin a panel drag from an interactive header control", () => {
    const onStart = jest.fn();
    renderFab({
      width: 360,
      height: 442,
      left: 120,
      top: 40,
      edge: undefined,
      snapEdge: false,
      usePaper: true,
      idleOpacity: 0.3,
      onStart,
      handler: (
        <div>
          <button type="button">Close</button>
          <span data-testid="drag-surface">Header</span>
        </div>
      ),
    });

    const button = draggable.querySelector("button");
    expect(draggable.style.opacity).toBe("1");
    act(() =>
      button.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          clientX: 10,
          clientY: 10,
        })
      )
    );
    expect(onStart).not.toHaveBeenCalled();
    expect(button.setPointerCapture).not.toHaveBeenCalled();

    const surface = draggable.querySelector('[data-testid="drag-surface"]');
    act(() =>
      surface.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          clientX: 10,
          clientY: 10,
        })
      )
    );
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(draggable.style.opacity).toBe("0.8");

    act(() =>
      surface.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }))
    );
    expect(draggable.style.opacity).toBe("1");
  });

  test.each([
    ["left", -20, 200, "translate(-20px, 400px)"],
    ["top", 300, -20, "translate(600px, -20px)"],
    ["bottom", 300, 380, "translate(600px, 780px)"],
  ])("keeps the %s edge after resize", (edge, left, top, expected) => {
    const fab = renderFab({ edge, left, top });
    setViewport(1200, 800);
    rerenderFab(fab, { windowSize: { w: 1200, h: 800 } });
    expect(draggable.style.transform).toBe(expected);
  });

  test("preserves fractional proportional position across uneven viewport resizes", () => {
    let fab = renderFab({ edge: "top", left: 300, top: -20 });

    setViewport(1001, 400);
    fab = rerenderFab(fab, { windowSize: { w: 1001, h: 400 } });
    expect(draggable.style.transform).toBe("translate(500.5px, -20px)");

    setViewport(600, 400);
    rerenderFab(fab, { windowSize: { w: 600, h: 400 } });
    act(() => jest.runOnlyPendingTimers());

    expect(draggable.style.transform).toBe("translate(300px, -20px)");
    // Normalization never changed the position, so no storage rewrite happens.
    expect(putFab).not.toHaveBeenCalled();
  });

  test("hovering expands the FAB without changing its saved edge", () => {
    renderFab();
    act(() => {
      jest.advanceTimersByTime(32);
    });
    expect(draggable.style.opacity).toBe("1");
    expect(draggable.style.transition).toContain("opacity");
    expect(draggable.style.transition).toContain("transform");

    act(() =>
      draggable.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    );
    expect(draggable.style.transform).toBe("translate(560px, 200px)");
    expect(draggable.style.opacity).toBe("1");

    act(() =>
      draggable.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }))
    );
    act(() => jest.runOnlyPendingTimers());
    expect(draggable.style.transform).toBe("translate(580px, 200px)");
    expect(draggable.style.opacity).toBe("1");
    expect(putFab).not.toHaveBeenCalled();
  });

  test("keeps the transform transition disabled on mount until the first position is applied", () => {
    renderFab();
    expect(draggable.style.transform).toBe("translate(580px, 200px)");
    expect(draggable.style.transition).toContain("opacity");
    expect(draggable.style.transition).not.toContain("transform");

    act(() => {
      jest.advanceTimersByTime(32);
    });
    expect(draggable.style.transition).toContain("transform");
  });

  test("keyboard focus reveals the snapped FAB and blur hides it halfway", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    renderFab({ handler: <button type="button">fab</button> });
    const handler = draggable.querySelector("button");

    act(() => handler.focus());
    expect(draggable.style.transform).toBe("translate(560px, 200px)");

    act(() => outside.focus());
    expect(draggable.style.transform).toBe("translate(580px, 200px)");
    outside.remove();
  });

  test.each([true, false])(
    "restores opacity during interaction with halfHide=%s",
    (halfHide) => {
      const outside = document.createElement("button");
      document.body.appendChild(outside);
      const fab = renderFab({
        halfHide,
        idleOpacity: 0.3,
        handler: <button type="button">fab</button>,
      });
      const handler = draggable.querySelector("button");
      const idleTransform = halfHide
        ? "translate(580px, 200px)"
        : "translate(560px, 200px)";
      expect(draggable.style.opacity).toBe("0.3");
      expect(draggable.style.transform).toBe(idleTransform);

      act(() =>
        draggable.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
      );
      expect(draggable.style.opacity).toBe("1");
      act(() =>
        draggable.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }))
      );
      expect(draggable.style.opacity).toBe("0.3");
      expect(draggable.style.transform).toBe(idleTransform);

      act(() => handler.focus());
      expect(draggable.style.opacity).toBe("1");
      act(() => outside.focus());
      expect(draggable.style.opacity).toBe("0.3");
      expect(draggable.style.transform).toBe(idleTransform);

      rerenderFab(fab, { expanded: true });
      expect(draggable.style.opacity).toBe("1");
      expect(draggable.style.transform).toBe("translate(560px, 200px)");
      rerenderFab(fab, { expanded: false });
      expect(draggable.style.opacity).toBe("0.3");
      expect(draggable.style.transform).toBe(idleTransform);

      rerenderFab(fab, { idleOpacity: 0.6, halfHide: !halfHide });
      expect(draggable.style.opacity).toBe("0.6");
      expect(draggable.style.transform).toBe(
        halfHide ? "translate(560px, 200px)" : "translate(580px, 200px)"
      );
      outside.remove();
    }
  );

  test("clears menu hover when an overlay closes without a mouseleave event", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    const fab = renderFab({
      idleOpacity: 0.35,
      handler: <button type="button">fab</button>,
    });
    const handler = draggable.querySelector("button");
    rerenderFab(fab, {
      expanded: true,
      children: <button data-testid="menu-action">Action</button>,
    });
    const action = draggable.querySelector('[data-testid="menu-action"]');
    act(() => {
      action.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      action.focus();
    });
    expect(draggable.style.opacity).toBe("1");

    act(() => handler.focus());
    rerenderFab(fab, { expanded: false, children: null });
    expect(draggable.style.opacity).toBe("1");

    act(() => outside.focus());
    act(() => jest.advanceTimersByTime(50));
    expect(draggable.style.opacity).toBe("0.35");
    expect(draggable.style.transform).toBe("translate(580px, 200px)");
    outside.remove();
  });

  test("window blur cancels a drag without requiring a pointerup event", () => {
    const onMove = jest.fn();
    const onDeactivate = jest.fn();
    renderFab({ onMove, onDeactivate });
    const handler = draggable.firstElementChild.firstElementChild;
    act(() => {
      handler.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          clientX: 590,
          clientY: 210,
        })
      );
    });
    act(() => {
      handler.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 400,
          clientY: 210,
        })
      );
    });
    expect(onMove).toHaveBeenCalledTimes(1);

    act(() => window.dispatchEvent(new Event("blur")));

    expect(onDeactivate).toHaveBeenCalledTimes(1);
    expect(draggable.style.transform).toBe("translate(580px, 200px)");
    act(() => {
      window.dispatchEvent(new Event("focus"));
      handler.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 100,
          clientY: 300,
        })
      );
    });
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(draggable.style.transform).toBe("translate(580px, 200px)");
    act(() => jest.runOnlyPendingTimers());
    expect(putFab).toHaveBeenCalledTimes(1);
  });

  test("deactivation preserves focus outside the snapped control", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    const onDeactivate = jest.fn();
    try {
      renderFab({ onDeactivate });
      act(() => outside.focus());

      act(() => window.dispatchEvent(new Event("blur")));

      expect(onDeactivate).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  test("removes page deactivation listeners when the control unmounts", () => {
    const addWindowListener = jest.spyOn(window, "addEventListener");
    const removeWindowListener = jest.spyOn(window, "removeEventListener");
    const addDocumentListener = jest.spyOn(document, "addEventListener");
    const removeDocumentListener = jest.spyOn(document, "removeEventListener");
    const onDeactivate = jest.fn();
    renderFab({ onDeactivate });
    const blurListener = addWindowListener.mock.calls.find(
      ([type]) => type === "blur"
    );
    const visibilityListener = addDocumentListener.mock.calls.find(
      ([type]) => type === "visibilitychange"
    );
    expect(blurListener).toBeDefined();
    expect(visibilityListener).toBeDefined();

    act(() => root.render(null));

    expect(removeWindowListener).toHaveBeenCalledWith(...blurListener);
    expect(removeDocumentListener).toHaveBeenCalledWith(...visibilityListener);
    act(() => {
      window.dispatchEvent(new Event("blur"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(onDeactivate).not.toHaveBeenCalled();
  });

  test("ignores pointer movement when no drag is active", () => {
    const onMove = jest.fn();
    renderFab({ onMove });
    const handler = draggable.firstElementChild.firstElementChild;

    act(() => {
      handler.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 300,
          clientY: 100,
        })
      );
    });

    expect(onMove).not.toHaveBeenCalled();
  });

  test.each([
    [true, 290, -20],
    [false, 270, 0],
  ])(
    "snaps and restores idle opacity after dragging with halfHide=%s",
    (halfHide, x, y) => {
      renderFab({ halfHide, idleOpacity: 0.3 });
      act(() => {
        jest.advanceTimersByTime(32);
      });
      const handler = draggable.firstElementChild.firstElementChild;
      expect(draggable.style.opacity).toBe("0.3");

      act(() => {
        handler.dispatchEvent(
          new MouseEvent("pointerdown", {
            bubbles: true,
            clientX: 590,
            clientY: 210,
          })
        );
      });
      expect(draggable.style.transition).not.toContain("transform");
      expect(draggable.style.opacity).toBe("1");
      act(() => {
        handler.dispatchEvent(
          new MouseEvent("pointermove", {
            bubbles: true,
            clientX: 300,
            clientY: 0,
          })
        );
      });
      act(() => {
        handler.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      });
      expect(draggable.style.transition).toContain("transform");
      expect(draggable.style.opacity).toBe("0.3");
      act(() => {
        jest.runOnlyPendingTimers();
      });

      expect(draggable.style.transform).toBe(`translate(${x}px, ${y}px)`);
      expect(putFab).toHaveBeenLastCalledWith({
        x,
        y,
        edge: "top",
        viewportWidth: 600,
        viewportHeight: 400,
      });
    }
  );

  test("does not rewrite storage when the saved edge position is already normalized", () => {
    renderFab();
    act(() => {
      jest.runOnlyPendingTimers();
    });

    expect(putFab).not.toHaveBeenCalled();
    expect(draggable.style.transform).toBe("translate(580px, 200px)");
  });

  test("saves a completed drag along the same fully visible edge only once", () => {
    const fab = renderFab({ edge: "left", left: 0, top: 100, halfHide: false });
    act(() => jest.runOnlyPendingTimers());
    expect(putFab).not.toHaveBeenCalled();
    const handler = draggable.firstElementChild.firstElementChild;

    act(() => {
      handler.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          clientX: 20,
          clientY: 120,
        })
      );
    });
    act(() => {
      handler.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 20,
          clientY: 220,
        })
      );
    });
    act(() => {
      handler.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    });
    act(() => jest.runOnlyPendingTimers());

    expect(draggable.style.transform).toBe("translate(0px, 200px)");
    expect(putFab).toHaveBeenCalledTimes(1);
    expect(putFab).toHaveBeenLastCalledWith({
      x: 0,
      y: 200,
      edge: "left",
      viewportWidth: 600,
      viewportHeight: 400,
    });

    act(() => window.dispatchEvent(new Event("blur")));
    setViewport(1200, 800);
    rerenderFab(fab, { windowSize: { w: 1200, h: 800 } });
    act(() => jest.runOnlyPendingTimers());

    expect(draggable.style.transform).toBe("translate(0px, 400px)");
    expect(putFab).toHaveBeenCalledTimes(1);
  });

  test("does not save the position fitted to a smaller window", () => {
    const fab = renderFab({ top: 300, windowSize: { w: 300, h: 200 } });
    act(() => jest.runOnlyPendingTimers());
    expect(draggable.style.transform).toBe("translate(280px, 160px)");

    rerenderFab(fab, { windowSize: { w: 200, h: 100 } });
    act(() => jest.runOnlyPendingTimers());

    expect(putFab).not.toHaveBeenCalled();
  });

  test("restores the position when a small window grows", () => {
    const fab = renderFab({ windowSize: { w: 600, h: 400 } });
    rerenderFab(fab, { windowSize: { w: 60, h: 40 } });
    rerenderFab(fab, { windowSize: { w: 600, h: 400 } });
    act(() => jest.runOnlyPendingTimers());

    expect(draggable.style.transform).toBe("translate(580px, 200px)");
    expect(putFab).not.toHaveBeenCalled();
  });

  test("keeps the position while the viewport has no size", () => {
    const fab = renderFab();
    rerenderFab(fab, { windowSize: { w: 0, h: 0 } });
    rerenderFab(fab, { windowSize: { w: 600, h: 400 } });
    act(() => jest.runOnlyPendingTimers());

    expect(draggable.style.transform).toBe("translate(580px, 200px)");
    expect(putFab).not.toHaveBeenCalled();
  });

  test("infers an edge for legacy FAB positions without saving it", () => {
    renderFab({ edge: undefined });
    act(() => jest.runOnlyPendingTimers());

    expect(draggable.style.transform).toBe("translate(580px, 200px)");
    expect(putFab).not.toHaveBeenCalled();
  });

  // Cancellation must clear the drag because no later pointerup is guaranteed.
  test("a cancelled pointer ends the drag instead of leaving it stuck", () => {
    renderFab();
    const handler = draggable.firstElementChild.firstElementChild;

    act(() => {
      handler.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          clientX: 590,
          clientY: 210,
        })
      );
    });
    act(() => {
      handler.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 300,
          clientY: 0,
        })
      );
    });
    act(() => {
      handler.dispatchEvent(new MouseEvent("pointercancel", { bubbles: true }));
    });
    const afterCancel = draggable.style.transform;

    act(() => {
      handler.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 100,
          clientY: 300,
        })
      );
    });

    expect(draggable.style.transform).toBe(afterCancel);
  });

  test("keeps the container unconstrained when fitContent is set", () => {
    renderFab({ fitContent: true });
    expect(draggable.style.width).toBe("");
  });

  test("an expanded overlay reveals the snapped control for touch input", () => {
    const fab = renderFab();
    expect(draggable.style.opacity).toBe("1");
    expect(draggable.style.transform).toBe("translate(580px, 200px)");

    rerenderFab(fab, { expanded: true });
    expect(draggable.style.opacity).toBe("1");
    expect(draggable.style.transform).toBe("translate(560px, 200px)");
  });

  test("clamps a saved position from a wider viewport while keeping the cross-axis visible", () => {
    // The top edge remains half-hidden; the cross-axis fits the narrower viewport.
    setViewport(800, 600);
    renderFab({
      left: 1400,
      top: -20,
      edge: "top",
      windowSize: { w: 800, h: 600 },
    });
    act(() => jest.runOnlyPendingTimers());

    expect(draggable.style.transform).toBe("translate(760px, -20px)");
    expect(putFab).not.toHaveBeenCalled();
  });

  test.each([
    ["left", -20, "translate(-20px, 0px)"],
    ["right", 580, "translate(780px, 560px)"],
    ["top", -20, "translate(0px, -20px)"],
    ["bottom", 780, "translate(760px, 580px)"],
  ])(
    "keeps only the snapped %s edge half-hidden at viewport corners",
    (edge, ortho, expected) => {
      setViewport(800, 600);
      renderFab({
        left: edge === "top" || edge === "bottom" ? ortho : 1400,
        top: edge === "left" || edge === "right" ? ortho : 500,
        edge,
        windowSize: { w: 800, h: 600 },
      });
      act(() => jest.runOnlyPendingTimers());

      expect(draggable.style.transform).toBe(expected);
    }
  );

  test("zero viewport yields finite in-range corners without NaN or negative upper bound", () => {
    setViewport(0, 0);
    renderFab({
      left: 0,
      top: 0,
      edge: "top",
      windowSize: { w: 0, h: 0 },
    });
    act(() => jest.runOnlyPendingTimers());

    expect(draggable.style.transform).toBe("translate(0px, -20px)");
    expect(draggable.style.transform).not.toMatch(/NaN|Infinity/);
    expect(putFab).not.toHaveBeenCalled();
  });

  test("non-finite coordinates fall back safely instead of producing illegal transforms", () => {
    renderFab({
      left: Infinity,
      top: Number.NaN,
      edge: "left",
      windowSize: { w: 800, h: 600 },
    });
    act(() => jest.runOnlyPendingTimers());

    expect(draggable.style.transform).toBe("translate(-20px, 0px)");
    expect(draggable.style.transform).not.toMatch(/NaN|Infinity/);
    expect(putFab).not.toHaveBeenCalled();
  });

  test("default edge (undefined) follows top semantics when clamping the orthogonal axis", () => {
    // The default branch uses the top edge and clamps the horizontal position.
    const result = getEdgePosition({
      x: 1400,
      y: -20,
      width: 40,
      height: 40,
      windowWidth: 800,
      windowHeight: 600,
      revealed: false,
      edge: undefined,
    });
    expect(result).toEqual({ x: 760, y: -20 });
  });
});
