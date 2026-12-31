import { useEffect } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { APP_CONSTS } from "../config";
import useSelectionController from "./useSelectionController";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../libs/mobile", () => ({
  isMobile: false,
}));

jest.mock("../libs/detectFast", () => {
  const actual = jest.requireActual("../libs/detectFast");
  return {
    ...actual,
    detectLangFast: jest.fn(),
  };
});

import { detectLangFast } from "../libs/detectFast";

function makeSelection(text, container, rectOverride, occurrence = 0) {
  const rect = rectOverride || {
    left: 10,
    right: 30,
    bottom: 40,
  };
  const textNode = container?.firstChild;
  const fullText = container?.textContent || "";
  let startOffset = -1;
  let searchFrom = 0;
  for (let index = 0; index <= occurrence; index += 1) {
    startOffset = fullText.indexOf(text, searchFrom);
    if (startOffset < 0) break;
    searchFrom = startOffset + text.length;
  }
  const range = {
    commonAncestorContainer: textNode || container,
    ...(textNode && startOffset >= 0
      ? {
          startContainer: textNode,
          startOffset,
          endContainer: textNode,
          endOffset: startOffset + text.length,
        }
      : {}),
    getBoundingClientRect: () => rect,
    getClientRects: () => [rect],
  };

  return {
    isCollapsed: !text,
    rangeCount: text ? 1 : 0,
    toString: () => text,
    getRangeAt: () => range,
  };
}

function createParagraph(text, parent = document.body) {
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  parent.appendChild(paragraph);
  return paragraph;
}

function createPanelTarget() {
  const host = document.createElement("div");
  host.id = APP_CONSTS.boxID;
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });
  const wrapper = document.createElement("div");
  wrapper.className = `${APP_CONSTS.boxID}_wrapper`;
  shadow.appendChild(wrapper);

  return { host, shadow, wrapper };
}

function createFabTarget(menu = false) {
  const host = document.createElement("div");
  host.id = APP_CONSTS.fabID;
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });
  const button = document.createElement("button");
  if (menu) button.setAttribute("role", "menuitem");
  const icon = document.createElement("span");
  button.appendChild(icon);
  shadow.appendChild(button);
  button.addEventListener("pointerdown", (event) => event.stopPropagation());
  return icon;
}

function TestController({
  onState,
  triggerMode = "click",
  btnPositionMode = "fixed",
  btnOffsetX = 0,
  btnOffsetY = 0,
  btnSize,
  tranboxInteractMode = "-",
  followSelection = false,
  boxOffsetY = 0,
  boxSize = { w: 320, h: 240 },
  setBoxPosition = jest.fn(),
  toLang = "zh-CN",
  skipLangs,
  hideClickAway,
}) {
  const tranboxSetting = {
    triggerMode,
    hideTranBtn: false,
    btnPositionMode,
    btnOffsetX,
    btnOffsetY,
    btnSize,
    tranboxInteractMode,
    toLang,
    ...(skipLangs === undefined ? {} : { skipLangs }),
  };
  const state = useSelectionController({
    tranboxSetting,
    followSelection,
    boxOffsetX: 0,
    boxOffsetY,
    boxSize,
    setBoxPosition,
    hideClickAway,
  });

  useEffect(() => {
    onState(state);
  });

  return null;
}

function renderController(props = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const setBoxPosition = props.setBoxPosition || jest.fn();
  let currentState;

  act(() => {
    root.render(
      <TestController
        onState={(state) => (currentState = state)}
        setBoxPosition={setBoxPosition}
        {...props}
      />
    );
  });

  return {
    root,
    setBoxPosition,
    get state() {
      return currentState;
    },
  };
}

async function dispatchWindowMouseup(
  delay = 200,
  { clientX = 0, clientY = 0 } = {}
) {
  await act(async () => {
    window.dispatchEvent(
      new MouseEvent("mouseup", {
        bubbles: true,
        button: 0,
        clientX,
        clientY,
      })
    );
    jest.advanceTimersByTime(delay);
    await Promise.resolve();
  });
}

async function dispatchWindowDblclick() {
  await act(async () => {
    window.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, button: 0 })
    );
    jest.runOnlyPendingTimers();
    await Promise.resolve();
  });
}

async function dispatchPanelMouseup(target, composedPath) {
  await act(async () => {
    const event = new MouseEvent("mouseup", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: 120,
      clientY: 160,
    });
    Object.defineProperty(event, "composedPath", {
      value: () => composedPath,
    });

    target.dispatchEvent(event);
    jest.runOnlyPendingTimers();
    await Promise.resolve();
  });
}

describe("useSelectionController", () => {
  let currentSelection;
  let windowGetSelectionSpy;
  let documentGetSelectionSpy;
  const originalInnerWidth = window.innerWidth;
  const originalInnerHeight = window.innerHeight;
  const originalScrollX = window.scrollX;
  const originalScrollY = window.scrollY;

  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = "";
    currentSelection = null;
    detectLangFast.mockReset();
    detectLangFast.mockResolvedValue("");
    windowGetSelectionSpy = jest
      .spyOn(window, "getSelection")
      .mockImplementation(() => currentSelection);
    documentGetSelectionSpy = jest
      .spyOn(document, "getSelection")
      .mockImplementation(() => currentSelection);
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: originalInnerHeight,
    });
    Object.defineProperty(window, "scrollX", {
      configurable: true,
      value: originalScrollX,
    });
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: originalScrollY,
    });
    windowGetSelectionSpy.mockRestore();
    documentGetSelectionSpy.mockRestore();
    jest.useRealTimers();
  });

  test("keeps page selections pending until the trigger button in click mode", async () => {
    const controller = renderController();
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.selectedText).toBe("library");
    expect(controller.state.text).toBe("");
    expect(controller.state.textContext).toBe("");
    expect(controller.state.showBtn).toBe(true);
    expect(controller.state.showBox).toBe(false);

    act(() => {
      controller.state.handleOpenTranbox();
    });

    expect(controller.state.text).toBe("library");
    expect(controller.state.textContext).toBe("The library is open.");
    expect(controller.state.showBox).toBe(true);

    act(() => {
      controller.root.unmount();
    });
  });

  test("captures the sentence and URL for the selected repeated word", async () => {
    const controller = renderController();
    const pageParagraph = createParagraph(
      "The library is open. The library closes at dusk."
    );

    currentSelection = makeSelection("library", pageParagraph, undefined, 1);
    await dispatchWindowMouseup();

    act(() => {
      controller.state.handleOpenTranbox();
    });

    expect(controller.state.selectionSource).toEqual({
      text: "library",
      sentence: "The library closes at dusk.",
      url: window.location.href,
      contextTagName: "p",
      contextTruncated: false,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("records when the original paragraph exceeds the context limit", async () => {
    const controller = renderController();
    const paragraph = createParagraph(
      `The company plans to scale its operations across Asia. ${"x".repeat(1000)}`
    );

    currentSelection = makeSelection("scale", paragraph);
    await dispatchWindowMouseup();
    act(() => controller.state.handleOpenTranbox());

    expect(controller.state.textContext).toHaveLength(1000);
    expect(controller.state.textContext).toContain("scale");
    expect(controller.state.selectionSource).toEqual(
      expect.objectContaining({
        contextTagName: "p",
        contextTruncated: true,
      })
    );

    act(() => controller.root.unmount());
  });

  test("records a broad context container without changing dictionary context", async () => {
    const controller = renderController();
    const main = document.createElement("main");
    main.appendChild(
      document.createTextNode("The company plans to scale its operations.")
    );
    const sibling = document.createElement("p");
    sibling.textContent = "Sensitive sibling paragraph.";
    main.appendChild(sibling);
    document.body.appendChild(main);

    currentSelection = makeSelection("scale", main);
    await dispatchWindowMouseup();
    act(() => controller.state.handleOpenTranbox());

    expect(controller.state.textContext).toContain(
      "Sensitive sibling paragraph."
    );
    expect(controller.state.selectionSource).toEqual(
      expect.objectContaining({
        contextTagName: "main",
        contextTruncated: false,
      })
    );

    act(() => controller.root.unmount());
  });

  test.each([
    ["fixed", false],
    ["mouse", false],
    ["fixed", true],
    ["mouse", true],
  ])(
    "hides the selection button when pressing the FAB (%s position, menu: %s) without moving or clearing the selection",
    async (btnPositionMode, menu) => {
      const view = renderController({ btnPositionMode });
      const paragraph = createParagraph("The library is open.");
      currentSelection = makeSelection("library", paragraph);
      await dispatchWindowMouseup();
      expect(view.state.showBtn).toBe(true);
      const position = view.state.position;
      const target = createFabTarget(menu);
      act(() =>
        target.dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, composed: true })
        )
      );
      expect(view.state.showBtn).toBe(false);
      await act(async () => {
        target.dispatchEvent(
          new MouseEvent("mouseup", {
            bubbles: true,
            composed: true,
            clientX: 300,
            clientY: 400,
          })
        );
        jest.advanceTimersByTime(300);
      });
      expect(view.state.showBtn).toBe(false);
      expect(view.state.position).toEqual(position);
      expect(view.state.showBox).toBe(false);
      expect(window.getSelection().toString()).toBe("library");
      currentSelection = makeSelection("open", paragraph);
      await dispatchWindowMouseup();
      expect(view.state.showBtn).toBe(true);
      expect(view.state.selectedText).toBe("open");
      act(() => view.root.unmount());
    }
  );

  test("FAB interaction invalidates a selection awaiting language detection", async () => {
    let finishDetection;
    detectLangFast.mockReturnValue(
      new Promise((resolve) => {
        finishDetection = resolve;
      })
    );
    const view = renderController();
    const paragraph = createParagraph("The library is open.");
    currentSelection = makeSelection("library", paragraph);
    await dispatchWindowMouseup();
    expect(detectLangFast).toHaveBeenCalledTimes(1);
    const target = createFabTarget();
    act(() =>
      target.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, composed: true })
      )
    );
    await act(async () => finishDetection("en"));
    expect(view.state.showBtn).toBe(false);
    expect(view.state.showBox).toBe(false);
    act(() => view.root.unmount());
  });

  test("FAB mouseup alone cancels a delayed selection rather than opening an automatic translation", async () => {
    const view = renderController({ triggerMode: "select" });
    const paragraph = createParagraph("The library is open.");
    currentSelection = makeSelection("library", paragraph);
    await dispatchWindowMouseup(0);
    const target = createFabTarget(true);
    await act(async () => {
      target.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, composed: true })
      );
      jest.advanceTimersByTime(300);
    });
    expect(view.state.showBox).toBe(false);
    expect(view.state.showBtn).toBe(false);
    act(() => view.root.unmount());
  });

  test("keeps existing context when a later page mouseup has an empty selection", async () => {
    const controller = renderController();
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowMouseup();

    act(() => {
      controller.state.handleOpenTranbox();
    });

    expect(controller.state.textContext).toBe("The library is open.");
    expect(controller.state.showBox).toBe(true);

    currentSelection = makeSelection("", null);
    await dispatchWindowMouseup();

    expect(controller.state.text).toBe("library");
    expect(controller.state.textContext).toBe("The library is open.");

    act(() => {
      controller.root.unmount();
    });
  });

  test("ignores panel control clicks when preserving the current selection context", async () => {
    const controller = renderController();
    const pageParagraph = createParagraph("The library is open.");
    const { host, shadow, wrapper } = createPanelTarget();
    const tab = document.createElement("button");

    tab.setAttribute("role", "tab");
    wrapper.appendChild(tab);
    Object.defineProperty(shadow, "getSelection", {
      configurable: true,
      value: () => currentSelection,
    });

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowMouseup();

    act(() => {
      controller.state.handleOpenTranbox();
    });

    currentSelection = makeSelection(
      "Other",
      createParagraph("Other panel text.", wrapper)
    );
    await dispatchPanelMouseup(tab, [
      tab,
      wrapper,
      shadow,
      host,
      document.body,
      document,
      window,
    ]);

    expect(controller.state.text).toBe("library");
    expect(controller.state.selectedText).toBe("library");
    expect(controller.state.textContext).toBe("The library is open.");

    act(() => {
      controller.root.unmount();
    });
  });

  test("keeps panel text selections pending until the trigger button in click mode", async () => {
    const controller = renderController();
    const pageParagraph = createParagraph("The library is open.");
    const { host, shadow, wrapper } = createPanelTarget();
    const panelParagraph = createParagraph(
      "Panel selected word context.",
      wrapper
    );

    Object.defineProperty(shadow, "getSelection", {
      configurable: true,
      value: () => currentSelection,
    });

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowMouseup();

    act(() => {
      controller.state.handleOpenTranbox();
    });

    currentSelection = makeSelection("selected", panelParagraph);
    await dispatchPanelMouseup(panelParagraph, [
      panelParagraph,
      wrapper,
      shadow,
      host,
      document.body,
      document,
      window,
    ]);

    expect(controller.state.text).toBe("library");
    expect(controller.state.selectedText).toBe("selected");
    expect(controller.state.textContext).toBe("The library is open.");
    expect(controller.state.showBtn).toBe(true);

    act(() => {
      controller.state.handleOpenTranbox();
    });

    expect(controller.state.text).toBe("selected");
    expect(controller.state.textContext).toBe("Panel selected word context.");

    act(() => {
      controller.root.unmount();
    });
  });

  test("opens panel selections directly in panel interact click mode", async () => {
    const controller = renderController({ tranboxInteractMode: "click" });
    const pageParagraph = createParagraph("The library is open.");
    const { host, shadow, wrapper } = createPanelTarget();
    const panelParagraph = createParagraph(
      "Panel selected word context.",
      wrapper
    );

    Object.defineProperty(shadow, "getSelection", {
      configurable: true,
      value: () => currentSelection,
    });

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowMouseup();

    act(() => {
      controller.state.handleOpenTranbox();
    });

    currentSelection = makeSelection("selected", panelParagraph);
    await dispatchPanelMouseup(panelParagraph, [
      panelParagraph,
      wrapper,
      shadow,
      host,
      document.body,
      document,
      window,
    ]);

    expect(controller.state.text).toBe("selected");
    expect(controller.state.textContext).toBe("Panel selected word context.");
    expect(controller.state.showBtn).toBe(false);

    act(() => {
      controller.root.unmount();
    });
  });

  test("uses the pointer position when a panel selection has an empty rect", async () => {
    const controller = renderController();
    const { host, shadow, wrapper } = createPanelTarget();
    const panelParagraph = createParagraph(
      "Panel selected word context.",
      wrapper
    );

    Object.defineProperty(shadow, "getSelection", {
      configurable: true,
      value: () => currentSelection,
    });

    currentSelection = makeSelection("selected", panelParagraph, {
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      width: 0,
      height: 0,
    });
    await dispatchPanelMouseup(panelParagraph, [
      panelParagraph,
      wrapper,
      shadow,
      host,
      document.body,
      document,
      window,
    ]);

    expect(controller.state.showBtn).toBe(true);
    expect(controller.state.position.x).toBeGreaterThan(0);
    expect(controller.state.position.y).toBeGreaterThan(0);

    act(() => {
      controller.root.unmount();
    });
  });

  test("keeps the fixed trigger button inside the viewport", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 320,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 240,
    });
    Object.defineProperty(window, "scrollX", {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 900,
    });
    const btnOffsetX = "12";
    const btnOffsetY = "8";
    const controller = renderController({ btnOffsetX, btnOffsetY });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 300,
      right: 318,
      top: 220,
      bottom: 238,
      width: 18,
      height: 18,
    });
    await dispatchWindowMouseup();

    expect(controller.state.position).toEqual({ x: 288, y: 208 });

    act(() => {
      controller.root.unmount();
    });
  });

  test.each([16, 32, 64])(
    "clamps both positioning modes using a %spx button",
    async (btnSize) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 320,
      });
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: 240,
      });
      for (const btnPositionMode of ["fixed", "mouse"]) {
        const controller = renderController({ btnSize, btnPositionMode });
        const paragraph = createParagraph("The library is open.");
        currentSelection = makeSelection("library", paragraph, {
          left: 300,
          right: 318,
          top: 220,
          bottom: 238,
          width: 18,
          height: 18,
        });
        await dispatchWindowMouseup(200, { clientX: 318, clientY: 238 });
        expect(controller.state.position).toEqual(
          btnPositionMode === "fixed"
            ? { x: 320 - btnSize, y: 240 - btnSize }
            : { x: 318 - 12 - btnSize, y: 238 - 12 - btnSize }
        );
        act(() => controller.root.unmount());
      }
    }
  );

  test("clamps negative fixed offsets at the viewport origin", async () => {
    const controller = renderController({
      btnOffsetX: "-200",
      btnOffsetY: "-200",
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 2,
      right: 10,
      top: 2,
      bottom: 12,
      width: 8,
      height: 10,
    });
    await dispatchWindowMouseup();

    expect(controller.state.position).toEqual({ x: 0, y: 0 });

    act(() => {
      controller.root.unmount();
    });
  });

  test("clamps pointer mode using viewport coordinates", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 320,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 240,
    });
    const controller = renderController({
      btnPositionMode: "mouse",
      btnOffsetX: "200",
      btnOffsetY: "200",
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowMouseup(200, { clientX: 318, clientY: 238 });

    expect(controller.state.position).toEqual({ x: 288, y: 208 });

    act(() => {
      controller.root.unmount();
    });
  });

  test("reclamps a visible trigger button after viewport resize", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 320,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 240,
    });
    const controller = renderController();
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 260,
      right: 280,
      top: 180,
      bottom: 200,
      width: 20,
      height: 20,
    });
    await dispatchWindowMouseup();
    expect(controller.state.position).toEqual({ x: 280, y: 200 });

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 200,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 150,
    });
    act(() => window.dispatchEvent(new Event("resize")));

    expect(controller.state.position).toEqual({ x: 168, y: 118 });

    act(() => {
      controller.root.unmount();
    });
  });

  test("hides a visible trigger button when the page scrolls", async () => {
    const controller = renderController();
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowMouseup();
    expect(controller.state.showBtn).toBe(true);

    act(() => window.dispatchEvent(new Event("scroll")));

    expect(controller.state.showBtn).toBe(false);

    act(() => {
      controller.root.unmount();
    });
  });

  test("updates text immediately for page and panel selections in select mode", async () => {
    const controller = renderController({ triggerMode: "select" });
    const pageParagraph = createParagraph("The library is open.");
    const { host, shadow, wrapper } = createPanelTarget();
    const panelParagraph = createParagraph(
      "Panel selected word context.",
      wrapper
    );

    Object.defineProperty(shadow, "getSelection", {
      configurable: true,
      value: () => currentSelection,
    });

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.text).toBe("library");
    expect(controller.state.textContext).toBe("The library is open.");
    expect(controller.state.showBox).toBe(true);

    currentSelection = makeSelection("selected", panelParagraph);
    await dispatchPanelMouseup(panelParagraph, [
      panelParagraph,
      wrapper,
      shadow,
      host,
      document.body,
      document,
      window,
    ]);

    expect(controller.state.text).toBe("selected");
    expect(controller.state.textContext).toBe("Panel selected word context.");

    act(() => {
      controller.root.unmount();
    });
  });

  test("opens the box immediately on double-click in dblclick mode", async () => {
    const controller = renderController({ triggerMode: "dblclick" });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowDblclick();

    expect(controller.state.text).toBe("library");
    expect(controller.state.textContext).toBe("The library is open.");
    expect(controller.state.showBox).toBe(true);
    expect(controller.state.showBtn).toBe(false);

    act(() => {
      controller.root.unmount();
    });
  });

  test("ignores plain mouseup selections in dblclick mode", async () => {
    const controller = renderController({ triggerMode: "dblclick" });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.text).toBe("");
    expect(controller.state.showBox).toBe(false);
    expect(controller.state.showBtn).toBe(false);

    act(() => {
      controller.root.unmount();
    });
  });

  test("positions the followed box above a selection near the viewport bottom", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 500,
    });
    const controller = renderController({
      followSelection: true,
      boxOffsetY: 10,
      boxSize: { w: 320, h: 200 },
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 10,
      right: 30,
      top: 420,
      bottom: 440,
      width: 20,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 20,
      // 选区顶部 420 - 面板外部高度 (200 + TRANBOX_CHROME_HEIGHT 68) - 偏移 10。
      // tranboxPosition.js 中的高度常量变化时，同步更新此预期值。
      y: 142,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("clamps the followed box inside the viewport when neither side fits", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 500,
    });
    const controller = renderController({
      followSelection: true,
      boxOffsetY: 10,
      boxSize: { w: 320, h: 480 },
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 10,
      right: 30,
      top: 100,
      bottom: 120,
      width: 20,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 20,
      y: 0,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("falls back to the viewport top when the followed box is taller than the viewport", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 500,
    });
    const controller = renderController({
      followSelection: true,
      boxOffsetY: 10,
      boxSize: { w: 320, h: 600 },
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 10,
      right: 30,
      top: 420,
      bottom: 440,
      width: 20,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 20,
      y: 0,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("keeps a pinned panel in place while refreshing it for a new selection", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 800,
    });
    const controller = renderController({
      triggerMode: "select",
      followSelection: true,
      hideClickAway: false,
      boxOffsetY: 0,
      boxSize: { w: 320, h: 200 },
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 100,
      right: 200,
      top: 50,
      bottom: 70,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(true);
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 150,
      y: 70,
    });

    currentSelection = makeSelection("open", pageParagraph, {
      left: 100,
      right: 200,
      top: 400,
      bottom: 420,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(true);
    expect(controller.state.text).toBe("open");
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 150,
      y: 70,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("follows a new selection while the opened panel is not pinned", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 800,
    });
    const controller = renderController({
      triggerMode: "select",
      followSelection: true,
      hideClickAway: true,
      boxOffsetY: 0,
      boxSize: { w: 320, h: 200 },
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 100,
      right: 200,
      top: 50,
      bottom: 70,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(true);
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);

    currentSelection = makeSelection("open", pageParagraph, {
      left: 100,
      right: 200,
      top: 400,
      bottom: 420,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.text).toBe("open");
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(2);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 150,
      y: 420,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("follows a new selection when the click-away setting was never declared", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 800,
    });
    const controller = renderController({
      triggerMode: "select",
      followSelection: true,
      boxOffsetY: 0,
      boxSize: { w: 320, h: 200 },
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 100,
      right: 200,
      top: 50,
      bottom: 70,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(true);
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);

    currentSelection = makeSelection("open", pageParagraph, {
      left: 100,
      right: 200,
      top: 400,
      bottom: 420,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    // Only a declared falsy value pins the panel; an undeclared one must keep
    // the panel following so the pre-follow behaviour stays intact.
    expect(controller.state.text).toBe("open");
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(2);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 150,
      y: 420,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("follows again after a pinned panel is dismissed by a suppressed selection", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 800,
    });
    const controller = renderController({
      triggerMode: "select",
      followSelection: true,
      hideClickAway: false,
      boxOffsetY: 0,
      boxSize: { w: 320, h: 200 },
    });
    const pageParagraph = createParagraph("The library is open. 12345");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 100,
      right: 200,
      top: 50,
      bottom: 70,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(true);
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);

    currentSelection = makeSelection("12345", pageParagraph, {
      left: 100,
      right: 200,
      top: 400,
      bottom: 420,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(false);
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);

    currentSelection = makeSelection("open", pageParagraph, {
      left: 100,
      right: 200,
      top: 400,
      bottom: 420,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(true);
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(2);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 150,
      y: 420,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("does not relocate the panel opened during the selection settle delay", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 800,
    });
    const controller = renderController({
      triggerMode: "select",
      followSelection: true,
      hideClickAway: false,
      boxOffsetY: 0,
      boxSize: { w: 320, h: 200 },
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 100,
      right: 200,
      top: 50,
      bottom: 70,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup(0);

    expect(controller.state.showBox).toBe(false);
    expect(controller.setBoxPosition).not.toHaveBeenCalled();

    act(() => {
      controller.state.handleOpenTranbox("library");
    });

    expect(controller.state.showBox).toBe(true);
    expect(controller.setBoxPosition).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(200);
      await Promise.resolve();
    });

    expect(controller.state.showBox).toBe(true);
    expect(controller.state.text).toBe("library");
    expect(controller.setBoxPosition).not.toHaveBeenCalled();

    act(() => {
      controller.root.unmount();
    });
  });

  test("an explicit reveal still relocates a pinned panel", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 800,
    });
    const controller = renderController({
      triggerMode: "select",
      followSelection: true,
      hideClickAway: false,
      boxOffsetY: 0,
      boxSize: { w: 320, h: 200 },
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 100,
      right: 200,
      top: 50,
      bottom: 70,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(true);
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 150,
      y: 70,
    });

    currentSelection = makeSelection("open", pageParagraph, {
      left: 100,
      right: 200,
      top: 400,
      bottom: 420,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    // The pinned panel stays put while it is visible, so this selection alone
    // cannot account for the relocation asserted after the explicit reveal.
    expect(controller.state.text).toBe("open");
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);

    act(() => {
      controller.state.handleToggleTranbox();
    });

    expect(controller.state.showBox).toBe(true);
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(2);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 150,
      y: 420,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("keeps a panel pinned by a degraded falsy setting in place", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 800,
    });
    const controller = renderController({
      triggerMode: "select",
      followSelection: true,
      hideClickAway: 0,
      boxOffsetY: 0,
      boxSize: { w: 320, h: 200 },
    });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("library", pageParagraph, {
      left: 100,
      right: 200,
      top: 50,
      bottom: 70,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(true);
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 150,
      y: 70,
    });

    currentSelection = makeSelection("open", pageParagraph, {
      left: 100,
      right: 200,
      top: 400,
      bottom: 420,
      width: 100,
      height: 20,
    });
    await dispatchWindowMouseup();

    expect(controller.state.showBox).toBe(true);
    expect(controller.state.text).toBe("open");
    expect(controller.setBoxPosition).toHaveBeenCalledTimes(1);
    expect(controller.setBoxPosition).toHaveBeenLastCalledWith({
      x: 150,
      y: 70,
    });

    act(() => {
      controller.root.unmount();
    });
  });

  test("hides the button when the selected language is in skipLangs", async () => {
    const controller = renderController({ skipLangs: ["zh"] });
    const pageParagraph = createParagraph("The library is open.");

    detectLangFast.mockResolvedValue("zh-CN");
    currentSelection = makeSelection("这是一段中文文本", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.selectedText).toBe("这是一段中文文本");
    expect(controller.state.showBtn).toBe(false);
    expect(controller.state.showBox).toBe(false);

    act(() => {
      controller.root.unmount();
    });
  });

  test("treats traditional Chinese as zh via normalization in skipLangs", async () => {
    const controller = renderController({ skipLangs: ["zh"] });
    const pageParagraph = createParagraph("The library is open.");

    detectLangFast.mockResolvedValue("zh-TW");
    currentSelection = makeSelection("這是一段繁體中文", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.showBtn).toBe(false);

    act(() => {
      controller.root.unmount();
    });
  });

  test("shows the button when the selected language differs from the target", async () => {
    const controller = renderController();
    const pageParagraph = createParagraph("The library is open.");

    detectLangFast.mockResolvedValue("en");
    currentSelection = makeSelection("some english text here", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.showBtn).toBe(true);

    act(() => {
      controller.root.unmount();
    });
  });

  test("suppresses the button when skipLangs includes the detected language", async () => {
    const controller = renderController({ skipLangs: ["en"] });
    const pageParagraph = createParagraph("The library is open.");

    detectLangFast.mockResolvedValue("en");
    currentSelection = makeSelection("some english text here", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.showBtn).toBe(false);

    act(() => {
      controller.root.unmount();
    });
  });

  test("shows the button when only a quoted word is in a skipped language", async () => {
    const controller = renderController({ skipLangs: ["ko"] });
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection(
      "The verb 하다 is one of the most common in Korean.",
      pageParagraph
    );
    await dispatchWindowMouseup();

    expect(controller.state.showBtn).toBe(true);

    act(() => {
      controller.root.unmount();
    });
  });

  test("shows the button when skipLangs is empty and detected lang differs from toLang", async () => {
    const controller = renderController({ skipLangs: [], toLang: "ja" });
    const pageParagraph = createParagraph("The library is open.");

    detectLangFast.mockResolvedValue("zh-CN");
    currentSelection = makeSelection("这是一段中文文本", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.showBtn).toBe(true);

    act(() => {
      controller.root.unmount();
    });
  });

  test("shows the button for Chinese when legacy settings omit skipLangs", async () => {
    const controller = renderController({ toLang: "ja" });
    const pageParagraph = createParagraph("The library is open.");

    detectLangFast.mockResolvedValue("zh-CN");
    currentSelection = makeSelection("这是一段中文文本", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.showBtn).toBe(true);

    act(() => {
      controller.root.unmount();
    });
  });

  test("hides the button for pure-number selections of any length", async () => {
    const controller = renderController();
    const pageParagraph = createParagraph("The library is open.");

    currentSelection = makeSelection("1234567890", pageParagraph);
    await dispatchWindowMouseup();

    expect(controller.state.showBtn).toBe(false);
    expect(detectLangFast).not.toHaveBeenCalled();

    act(() => {
      controller.root.unmount();
    });
  });

  test("shows the button when language detection times out or fails", async () => {
    const controller = renderController();
    const pageParagraph = createParagraph("The library is open.");

    detectLangFast.mockResolvedValue("");
    currentSelection = makeSelection(
      "some undetectable text here",
      pageParagraph
    );
    await dispatchWindowMouseup();

    expect(controller.state.showBtn).toBe(true);

    act(() => {
      controller.root.unmount();
    });
  });

  describe("panel focus owns click-away dismissal", () => {
    test("does not independently dismiss the box on legacy click-away events", () => {
      const controller = renderController({ hideClickAway: true });
      act(() => {
        controller.state.handleOpenTranbox("hello");
      });
      expect(controller.state.showBox).toBe(true);

      act(() => {
        window.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(controller.state.showBox).toBe(true);

      act(() => {
        controller.root.unmount();
      });
    });

    test("clicking inside tranbox elements does not close the box when hideClickAway is true", () => {
      const controller = renderController({ hideClickAway: true });
      const { host, wrapper } = createPanelTarget();
      const option = document.createElement("li");
      option.setAttribute("role", "option");
      option.textContent = "Google2";
      wrapper.appendChild(option);

      act(() => {
        controller.state.handleOpenTranbox("hello");
      });
      expect(controller.state.showBox).toBe(true);

      act(() => {
        option.dispatchEvent(
          new MouseEvent("click", { bubbles: true, composed: true })
        );
      });
      expect(controller.state.showBox).toBe(true);

      act(() => {
        controller.root.unmount();
        host.remove();
      });
    });

    test("clicking outside does not close the box when hideClickAway is false", () => {
      const controller = renderController({ hideClickAway: false });
      act(() => {
        controller.state.handleOpenTranbox("hello");
      });
      expect(controller.state.showBox).toBe(true);

      act(() => {
        window.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(controller.state.showBox).toBe(true);

      act(() => {
        controller.root.unmount();
      });
    });
  });
});
