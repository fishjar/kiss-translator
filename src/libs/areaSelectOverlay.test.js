import { AREA_SELECT_OVERLAY_ID, AreaSelectOverlay } from "./areaSelectOverlay";

const makeRect = (left, top, width, height) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
  width,
  height,
});

describe("AreaSelectOverlay", () => {
  let translator;
  let onOpen;
  let onClose;
  let overlay;
  let p1;
  let p2;
  let originalElementsFromPoint;

  const dispatchMouse = (target, type, x, y, extra = {}) =>
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: x,
        clientY: y,
        button: 0,
        ...extra,
      })
    );

  const getHost = () => document.getElementById(AREA_SELECT_OVERLAY_ID);
  const getRoot = () => getHost()?.shadowRoot?.querySelector(".kt-area-root");
  const getHint = () => getHost()?.shadowRoot?.querySelector(".kt-area-hint");
  const getSelection = () =>
    getHost()?.shadowRoot?.querySelector(".kt-area-selection");
  const getToolbar = () =>
    getHost()?.shadowRoot?.querySelector(".kt-area-toolbar");
  const getBtn = (action) =>
    getToolbar()?.querySelector(`[data-action="${action}"]`);

  beforeEach(() => {
    jest.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    Object.defineProperty(window, "innerWidth", {
      value: 1000,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 800,
      configurable: true,
    });

    document.body.innerHTML = `
      <main id="main">
        <p id="p1">First paragraph</p>
        <p id="p2">Second paragraph</p>
      </main>
    `;
    p1 = document.getElementById("p1");
    p2 = document.getElementById("p2");
    p1.getBoundingClientRect = () => makeRect(40, 100, 300, 40);
    p2.getBoundingClientRect = () => makeRect(40, 200, 300, 40);

    originalElementsFromPoint = document.elementsFromPoint;
    document.elementsFromPoint = jest.fn((x, y) => {
      if (y >= 100 && y <= 140 && x >= 40 && x <= 340) return [p1];
      if (y >= 200 && y <= 240 && x >= 40 && x <= 340) return [p2];
      return [];
    });

    const translatedSet = new Set();
    translator = {
      rule: { transOnly: "false" },
      setting: { uiLang: "zh" },
      hasApiConfigured: jest.fn(() => true),
      collectRegionTargets: jest.fn(() => [p1, p2]),
      collectTargetsInRect: jest.fn((rect) =>
        [p1, p2].filter((el) => {
          const b = el.getBoundingClientRect();
          return (
            Math.min(b.right, rect.right) - Math.max(b.left, rect.left) >= 2 &&
            Math.min(b.bottom, rect.bottom) - Math.max(b.top, rect.top) >= 2
          );
        })
      ),
      getRegionSelectionStats: jest.fn((nodes) => {
        const translated = nodes.filter((n) => translatedSet.has(n)).length;
        return {
          total: nodes.length,
          translated,
          untranslated: nodes.length - translated,
        };
      }),
      translateRegionNodes: jest.fn(async (nodes) => {
        nodes.forEach((n) => translatedSet.add(n));
        return { total: nodes.length, translated: nodes.length };
      }),
      restoreRegionNodes: jest.fn((nodes) => {
        nodes.forEach((n) => translatedSet.delete(n));
        return { total: nodes.length, restored: nodes.length };
      }),
    };

    onOpen = jest.fn();
    onClose = jest.fn();
    overlay = new AreaSelectOverlay({ translator, onOpen, onClose });
  });

  afterEach(() => {
    overlay?.destroy();
    document.elementsFromPoint = originalElementsFromPoint;
    document.body.innerHTML = "";
    jest.restoreAllMocks();
  });

  test("drag selection matches target nodes, translates on confirm, and closes", async () => {
    expect(overlay.start()).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(getHint().textContent).toContain("拖拽框选");

    const root = getRoot();
    dispatchMouse(root, "pointerdown", 20, 80);
    dispatchMouse(document, "pointermove", 360, 160);
    dispatchMouse(document, "pointerup", 360, 160);

    expect(getSelection().hidden).toBe(false);
    expect(getToolbar().hidden).toBe(false);
    expect(getHint().textContent).toContain("已命中 1 个段落");
    expect(getBtn("translate").disabled).toBe(false);
    expect(getBtn("restore").hidden).toBe(true);

    getBtn("translate").click();
    await Promise.resolve();

    expect(translator.translateRegionNodes).toHaveBeenCalledWith([p1], {
      retranslate: false,
    });
    expect(overlay.isOpen).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("single-click locks the hovered block and double-click confirms immediately", async () => {
    overlay.start();
    const root = getRoot();

    dispatchMouse(root, "pointermove", 80, 220);
    dispatchMouse(root, "pointerdown", 80, 220);
    dispatchMouse(document, "pointerup", 80, 220);

    expect(getSelection().hidden).toBe(false);
    expect(getSelection().style.top).toBe("200px");
    expect(getHint().textContent).toContain("已命中 1 个段落");

    dispatchMouse(root, "dblclick", 80, 220);
    await Promise.resolve();

    expect(translator.translateRegionNodes).toHaveBeenCalledWith([p2], {
      retranslate: false,
    });
    expect(overlay.isOpen).toBe(false);
  });

  test("supports handle resizing, box moving, and restoring already-translated nodes", async () => {
    await translator.translateRegionNodes([p1]);
    overlay.start();
    const root = getRoot();

    dispatchMouse(root, "pointerdown", 20, 80);
    dispatchMouse(document, "pointermove", 360, 160);
    dispatchMouse(document, "pointerup", 360, 160);

    expect(getBtn("restore").hidden).toBe(false);
    expect(getBtn("translate").textContent).toContain("重新翻译");

    // Expand bottom-right handle down to cover p2 as well.
    const seHandle = getSelection().querySelector(".kt-area-handle--se");
    dispatchMouse(seHandle, "pointerdown", 360, 160);
    dispatchMouse(document, "pointermove", 360, 260);
    dispatchMouse(document, "pointerup", 360, 260);

    expect(getHint().textContent).toContain("已命中 2 个段落");
    expect(getBtn("translate").textContent).toContain("双语翻译");

    // Drag inside selection to move it upward off p2.
    dispatchMouse(root, "pointerdown", 100, 150);
    dispatchMouse(document, "pointermove", 100, 70);
    dispatchMouse(document, "pointerup", 100, 70);
    expect(getSelection().style.top).toBe("0px");

    getBtn("restore").click();
    expect(translator.restoreRegionNodes).toHaveBeenCalledWith([p1]);
    expect(overlay.isOpen).toBe(false);
  });

  test("supports right-click reselect, Esc cancel, Enter confirm, and start toggle", async () => {
    overlay.start();
    const root = getRoot();

    dispatchMouse(root, "pointerdown", 20, 80);
    dispatchMouse(document, "pointermove", 360, 160);
    dispatchMouse(document, "pointerup", 360, 160);
    expect(getToolbar().hidden).toBe(false);

    // Right click in locked mode clears selection back to hover mode.
    root.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    expect(overlay.isOpen).toBe(true);
    expect(getToolbar().hidden).toBe(true);

    // Right click in hover mode closes overlay.
    root.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    );
    expect(overlay.isOpen).toBe(false);

    // Start again and press Enter after locking selection.
    overlay.start();
    dispatchMouse(getRoot(), "pointerdown", 20, 80);
    dispatchMouse(document, "pointermove", 360, 160);
    dispatchMouse(document, "pointerup", 360, 160);
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      })
    );
    await Promise.resolve();
    expect(translator.translateRegionNodes).toHaveBeenCalledWith([p1], {
      retranslate: false,
    });

    // Escape closes an open overlay, and calling start() while open toggles closed.
    overlay.start();
    expect(overlay.isOpen).toBe(true);
    expect(overlay.start()).toBe(false);
    expect(overlay.isOpen).toBe(false);

    overlay.start();
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      })
    );
    expect(overlay.isOpen).toBe(false);
  });

  test("disables translation when no translation API is configured", () => {
    translator.hasApiConfigured.mockReturnValue(false);
    overlay.start();
    const root = getRoot();

    dispatchMouse(root, "pointerdown", 20, 80);
    dispatchMouse(document, "pointermove", 360, 160);
    dispatchMouse(document, "pointerup", 360, 160);

    expect(getHint().textContent).toContain("请先启用至少一个翻译服务");
    expect(getBtn("translate").disabled).toBe(true);
  });

  test("coalesces drag pointermove updates into rAF using cached rects and invalidates on scroll", () => {
    const queue = [];
    let nextId = 1;
    window.requestAnimationFrame.mockImplementation((cb) => {
      const id = nextId++;
      queue.push({ id, cb });
      return id;
    });
    window.cancelAnimationFrame.mockImplementation((id) => {
      const idx = queue.findIndex((item) => item.id === id);
      if (idx >= 0) queue.splice(idx, 1);
    });
    const flushFrames = () => {
      const batch = queue.splice(0);
      for (const item of batch) item.cb(0);
    };

    translator.collectRegionTargetEntries = jest.fn(() => [
      {
        node: p1,
        rects: [makeRect(40, 100, 300, 40)],
        box: makeRect(40, 100, 300, 40),
      },
      {
        node: p2,
        rects: [makeRect(40, 200, 300, 40)],
        box: makeRect(40, 200, 300, 40),
      },
    ]);

    overlay.start();
    flushFrames();
    expect(translator.collectRegionTargetEntries).toHaveBeenCalledTimes(1);
    expect(translator.collectTargetsInRect).not.toHaveBeenCalled();

    const root = getRoot();
    dispatchMouse(root, "pointerdown", 20, 80);
    // Multiple rapid pointermoves coalesce to a single queued frame with zero DOM scans.
    dispatchMouse(document, "pointermove", 200, 120);
    dispatchMouse(document, "pointermove", 360, 160);
    dispatchMouse(document, "pointermove", 360, 250);
    expect(queue).toHaveLength(1);
    expect(translator.collectTargetsInRect).not.toHaveBeenCalled();
    expect(translator.collectRegionTargetEntries).toHaveBeenCalledTimes(1);

    flushFrames();
    expect(getHint().textContent).toContain("已命中 2 个段落");
    expect(translator.collectTargetsInRect).not.toHaveBeenCalled();

    // pointerup performs one final confirmation scan.
    dispatchMouse(document, "pointerup", 360, 250);
    flushFrames();
    expect(translator.collectTargetsInRect).toHaveBeenCalledTimes(1);

    // Scroll invalidates cached entries and triggers a throttled refresh.
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("scroll"));
    expect(queue).toHaveLength(1);
    flushFrames();
    expect(translator.collectTargetsInRect).toHaveBeenCalledTimes(2);
  });
});
