/* eslint-disable testing-library/no-unnecessary-act -- Native React DOM events require act. */
import { automaticLayoutRegions } from "./layoutSelection";
import { act } from "react";
import { createRoot } from "react-dom/client";
import DraggableResizable from "../../views/Selection/DraggableResizable";
import { ScreenshotOverlay } from "./screenshotOverlay";
import {
  APP_CONSTS,
  MSG_CAPTURE_VISIBLE_TAB,
  MSG_IMAGE_TRANSLATE_CANCEL,
} from "../../config";
import { sendBgMsg } from "../msg";
import { cropAndCompressImage } from "./imageReader";
import { downloadImageBlob } from "./downloadImage";
import { KISS_UI_SELECTOR } from "../kissUi";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.crypto = require("crypto").webcrypto;
jest.mock("../msg", () => ({ sendBgMsg: jest.fn() }));
jest.mock("./downloadImage", () => ({ downloadImageBlob: jest.fn() }));
jest.mock("./imageReader", () => ({
  cropAndCompressImage: jest.fn(),
  blobToDataUrl: async () => "data:image/png;base64,cropped",
}));

describe("ScreenshotOverlay", () => {
  let overlay;
  let callbacks;
  const originalImage = global.Image;
  const regions = [
    { order: 0, enabled: true, bbox: [0, 0, 100, 50] },
    { order: 1, enabled: true, bbox: [0, 60, 100, 100] },
  ];
  const root = () => document.querySelector(".kt-screenshot-overlay-root");
  const button = (name) => root().querySelector(`.kt-image-dual-btn--${name}`);
  const geometry = () => {
    const style = root().firstElementChild.style;
    return {
      left: style.getPropertyValue("--kt-selection-x"),
      top: style.getPropertyValue("--kt-selection-y"),
      width: style.getPropertyValue("--kt-selection-width"),
      height: style.getPropertyValue("--kt-selection-height"),
    };
  };
  const mouse = (target, type, x, y) =>
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 })
    );
  test("covers selection translation panels even when mounted after the screenshot overlay", () => {
    const host = document.createElement("div");
    document.documentElement.appendChild(host);
    const panelRoot = createRoot(host);
    try {
      act(() =>
        panelRoot.render(
          <DraggableResizable
            position={{ x: 100, y: 100 }}
            size={{ w: 320, h: 300 }}
            minSize={{ w: 100, h: 100 }}
            maxSize={{ w: 800, h: 800 }}
            setPosition={jest.fn()}
            setSize={jest.fn()}
            autoHeight={false}
            header={<span>Translation</span>}
          >
            <div>Selected text translation</div>
          </DraggableResizable>
        )
      );
      const panel = host.querySelector(".KT-draggable");
      expect(panel.textContent).toContain("Selected text translation");
      expect(Number(getComputedStyle(root()).zIndex)).toBeGreaterThan(
        Number(getComputedStyle(panel).zIndex)
      );
    } finally {
      act(() => panelRoot.unmount());
      host.remove();
    }
  });
  const drag = (x, y, endX, endY, target = root().firstElementChild) => {
    act(() => {
      mouse(target, "pointerdown", x, y);
      mouse(document, "pointermove", endX, endY);
      mouse(document, "pointerup", endX, endY);
    });
  };

  const pointer = (target, type, x, y, id = 1, primary = true) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      clientX: x,
      clientY: y,
      button: 0,
    });
    Object.defineProperties(event, {
      pointerId: { value: id },
      pointerType: { value: "touch" },
      isPrimary: { value: primary },
    });
    target.dispatchEvent(event);
  };
  test("touch selects, ignores other fingers, moves and resizes", () => {
    act(() => {
      pointer(root().firstElementChild, "pointerdown", 20, 30);
      pointer(root().firstElementChild, "pointerdown", 500, 500, 2, false);
      pointer(document, "pointermove", 600, 600, 2, false);
      pointer(document, "pointermove", 220, 230);
      pointer(document, "pointerup", 220, 230);
    });
    expect(geometry()).toEqual({
      left: "20px",
      top: "30px",
      width: "200px",
      height: "200px",
    });
    act(() => {
      pointer(root().firstElementChild, "pointerdown", 40, 50);
      pointer(document, "pointermove", 60, 70);
      pointer(document, "pointerup", 60, 70);
    });
    expect(geometry().left).toBe("40px");
    act(() => {
      pointer(
        root().querySelectorAll(".kt-screenshot-handle")[4],
        "pointerdown",
        240,
        250
      );
      pointer(document, "pointermove", 270, 280);
      pointer(document, "pointerup", 270, 280);
    });
    expect(geometry().width).toBe("230px");
  });
  test("pointer cancellation keeps geometry without translating and releases gesture", async () => {
    await act(async () => button("menu").click());
    const count = callbacks.onComplete.mock.calls.length;
    act(() => {
      pointer(root().firstElementChild, "pointerdown", 150, 150);
      pointer(document, "pointermove", 170, 180);
      pointer(document, "pointercancel", 170, 180);
    });
    expect(geometry().left).toBe("120px");
    await act(async () => {});
    expect(callbacks.onComplete).toHaveBeenCalledTimes(count + 1);
    expect(callbacks.onComplete).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "update" })
    );
    drag(10, 10, 70, 80);
    expect(geometry().left).toBe("10px");
  });
  test("capture rejection is visible and cancels the session", async () => {
    const alert = jest.spyOn(window, "alert").mockImplementation(() => {});
    sendBgMsg.mockRejectedValueOnce(new Error("permission denied"));
    await act(async () => overlay.start(callbacks));
    expect(alert).toHaveBeenCalledWith("截图失败，请检查页面访问权限后重试");
    expect(callbacks.onCancel).toHaveBeenCalled();
    expect(root()).toBeNull();
    alert.mockRestore();
  });

  test("coarse pointer gets touch hints and 44px handles", async () => {
    const previous = window.matchMedia;
    window.matchMedia = jest.fn(() => ({ matches: true }));
    try {
      act(() => overlay.destroy());
      overlay = new ScreenshotOverlay({});
      await act(async () => overlay.start(callbacks));
      expect(root().textContent).toContain("拖动框选文字区域，点击 × 取消");
      expect(root().querySelector("button").style.minWidth).toBe("44px");
      drag(100, 120, 400, 280);
      const handle = root().querySelector(".kt-screenshot-handle");
      expect(handle.style.width).toBe("44px");
      // 44px 触控命中区不再绘制外层底色/边框；可见手柄恒由内部 span 呈现，
      // 选区边缘不被白色方块包裹。
      expect(handle.style.backgroundColor).toBe("");
      expect(handle.style.border).toBe("");
      const dot = handle.firstElementChild;
      expect(dot.style.backgroundColor).not.toBe("");
      expect(dot.style.border).not.toBe("");
    } finally {
      window.matchMedia = previous;
    }
  });
  test("closing during a touch removes active document listeners", () => {
    act(() => {
      pointer(root().firstElementChild, "pointerdown", 20, 30);
      overlay.destroy();
      pointer(document, "pointermove", 220, 230);
      pointer(document, "pointerup", 220, 230);
    });
    expect(root()).toBeNull();
    expect(callbacks.onComplete).not.toHaveBeenCalled();
  });

  beforeEach(async () => {
    document.body.innerHTML = "";
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    global.Image = function () {
      const image = document.createElement("img");
      Object.defineProperty(image, "naturalWidth", {
        value: window.innerWidth,
      });
      Object.defineProperty(image, "src", {
        get: () => "data:image/png;base64,capture",
        set: () => Promise.resolve().then(() => image.onload?.()),
      });
      return image;
    };
    cropAndCompressImage.mockImplementation(async (_image, options) => ({
      blob: new Blob(["crop"], { type: "image/png" }),
      width: options.width * options.dpr,
      height: options.height * options.dpr,
    }));
    sendBgMsg.mockImplementation(async (message) =>
      message === MSG_CAPTURE_VISIBLE_TAB
        ? { dataUrl: "data:image/png;base64,capture" }
        : { success: true, result: { layout: { regions } } }
    );
    callbacks = {
      onComplete: jest.fn(),
      onCancel: jest.fn(),
      onLayoutChange: jest.fn(),
      onSelectionChange: jest.fn(),
      onLocalBusyChange: jest.fn(),
      onToggleBox: jest.fn(),
    };
    overlay = new ScreenshotOverlay({
      setting: {
        imageTranslateSetting: { layoutApiSlug: "layout" },
        transApis: [
          {
            apiSlug: "layout",
            provider: {
              apiVersion: 1,
              implementation: { kind: "native" },
              capabilities: { analyzeLayout: {} },
            },
          },
        ],
      },
    });
    await act(async () => overlay.start(callbacks));
    drag(100, 120, 400, 280);
    callbacks.onSelectionChange.mockClear();
  });

  afterEach(() => {
    act(() => overlay.destroy());
    global.Image = originalImage;
    document.documentElement.removeAttribute("style");
    document.body.removeAttribute("style");
  });

  test("decodes the capture without a page image URL and releases its pixels on close", async () => {
    const original = global.createImageBitmap;
    const bitmap = {
      width: window.innerWidth * 2,
      height: window.innerHeight * 2,
      close: jest.fn(),
    };
    const drawImage = jest.fn();
    const getContext = jest
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage });
    global.createImageBitmap = jest.fn().mockResolvedValue(bitmap);
    try {
      sendBgMsg.mockResolvedValueOnce({
        dataUrl: "data:image/png;base64,AAAA",
      });
      await act(async () => overlay.start(callbacks));
      expect(global.createImageBitmap).toHaveBeenCalledWith(expect.any(Blob));
      expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
      expect(bitmap.close).toHaveBeenCalledTimes(1);
      const background = root().querySelector(".kt-screenshot-background");
      expect(background.style.backgroundImage).toBe("");
      const canvas = getContext.mock.instances[0];
      expect(canvas.isConnected).toBe(true);
      expect(canvas.width).toBe(bitmap.width);
      act(() => overlay.destroy());
      expect(canvas.width).toBe(0);
      expect(canvas.isConnected).toBe(false);
    } finally {
      getContext.mockRestore();
      if (original) global.createImageBitmap = original;
      else delete global.createImageBitmap;
    }
  });

  test("releases a late preview when the selection no longer exists", async () => {
    await act(async () => overlay.start(callbacks));
    const late = document.createElement("canvas");
    expect(overlay.setPreview(late)).toBe(false);
    expect([late.width, late.height]).toEqual([0, 0]);
    expect(root().querySelector(".kt-screenshot-preview")).toBeNull();
  });

  test("restores the original crop without translating again and releases replaced previews", () => {
    const paint = () => {
      const canvas = document.createElement("canvas");
      act(() => overlay.setPreview(canvas));
      return canvas;
    };
    const selected = () => root().querySelector(".kt-screenshot-preview");
    const preview = paint();
    expect(selected()).not.toBeNull();
    expect(preview.isConnected).toBe(true);
    const size = [preview.width, preview.height];
    act(() => overlay.setPreview(preview));
    expect([preview.width, preview.height]).toEqual(size);
    expect(button("translate").title).toBe("恢复原图");
    act(() => button("translate").click());
    expect(selected()).toBeNull();
    expect(preview.width).toBe(0);
    expect(callbacks.onComplete).not.toHaveBeenCalled();
    const second = paint();
    drag(120, 135, 200, 250);
    expect(selected()).toBeNull();
    expect(second.width).toBe(0);
    const last = paint();
    act(() => overlay.destroy());
    expect(last.width).toBe(0);
  });

  test("uses one screenshot layer so page image styles cannot shift the selected pixels", () => {
    const background = root().querySelector(".kt-screenshot-background");
    expect(root().querySelector("img")).toBeNull();
    expect(background.style.all).toBe("initial");
    expect(background.style.width).toBe("100vw");
    expect(background.style.height).toBe("100vh");
    expect(background.style.backgroundSize).toBe("100% 100%");
    expect(
      root().querySelector(".kt-screenshot-selection").children
    ).toHaveLength(0);
    expect(
      root().querySelector(".kt-screenshot-mask").style.clipPath
    ).toContain("polygon(evenodd");
  });

  test("coalesces pointer movement into one frame and commits the latest selection on release", () => {
    let paint;
    const request = jest
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        paint = callback;
        return 123;
      });
    const cancel = jest
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {});
    try {
      act(() => mouse(root().firstElementChild, "pointerdown", 150, 150));
      act(() => {
        mouse(document, "pointermove", 160, 160);
        mouse(document, "pointermove", 180, 190);
        mouse(document, "pointermove", 200, 210);
      });
      expect(request).toHaveBeenCalledTimes(1);
      act(() => paint());
      expect(geometry()).toMatchObject({ left: "150px", top: "180px" });
      act(() => mouse(document, "pointermove", 220, 230));
      expect(request).toHaveBeenCalledTimes(2);
      act(() => {
        mouse(document, "pointermove", 150, 150);
        mouse(document, "pointerup", 150, 150);
      });
      expect(cancel).toHaveBeenCalledWith(123);
      expect(geometry()).toMatchObject({ left: "100px", top: "120px" });
      expect(callbacks.onSelectionChange).toHaveBeenCalledTimes(1);
    } finally {
      request.mockRestore();
      cancel.mockRestore();
    }
  });

  test("cancels a pending selection paint when the overlay closes", () => {
    const request = jest
      .spyOn(window, "requestAnimationFrame")
      .mockReturnValue(456);
    const cancel = jest
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {});
    try {
      act(() => {
        mouse(root().firstElementChild, "pointerdown", 500, 400);
        mouse(document, "pointermove", 700, 600);
      });
      expect(request).toHaveBeenCalledTimes(1);
      act(() => overlay.destroy());
      expect(cancel).toHaveBeenCalledWith(456);
      expect(root()).toBeNull();
    } finally {
      request.mockRestore();
      cancel.mockRestore();
    }
  });

  test("downloads the current resized selection at capture resolution without translating", async () => {
    global.Image = function () {
      const image = document.createElement("img");
      Object.defineProperty(image, "naturalWidth", {
        value: window.innerWidth * 2,
      });
      Object.defineProperty(image, "src", {
        set: () => Promise.resolve().then(() => image.onload?.()),
      });
      return image;
    };
    await act(async () => overlay.start(callbacks));
    drag(40, 60, 450, 300);
    drag(80, 100, 100, 130, root().querySelector(".kt-screenshot-selection"));
    drag(
      470,
      330,
      510,
      360,
      root().querySelectorAll(".kt-screenshot-handle")[4]
    );
    const selection = { ...geometry() };
    await act(async () => button("download").click());
    expect(cropAndCompressImage).toHaveBeenLastCalledWith(
      expect.any(HTMLImageElement),
      {
        x: 60,
        y: 90,
        width: 450,
        height: 270,
        dpr: 2,
        maxEdge: Infinity,
      }
    );
    expect(downloadImageBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      "screenshot"
    );
    expect(callbacks.onComplete).not.toHaveBeenCalled();
    expect(callbacks.onCancel).not.toHaveBeenCalled();
    expect(geometry()).toEqual(selection);
    expect(
      sendBgMsg.mock.calls.every(
        ([message]) => message === MSG_CAPTURE_VISIBLE_TAB
      )
    ).toBe(true);
  });

  test("locks selection during download, prevents duplicates and discards cancelled crops", async () => {
    let finish;
    cropAndCompressImage.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const selection = geometry();
    act(() => button("download").click());
    const cropCount = cropAndCompressImage.mock.calls.length;
    act(() => button("download").click());
    drag(10, 10, 80, 80);
    expect(cropAndCompressImage).toHaveBeenCalledTimes(cropCount);
    expect(geometry()).toEqual(selection);
    act(() => button("cancel").click());
    await act(async () => finish({ blob: new Blob(["old image"]) }));
    expect(downloadImageBlob).not.toHaveBeenCalled();
  });

  test("reports a download failure with a Snackbar and keeps the selection", async () => {
    cropAndCompressImage.mockRejectedValueOnce(new Error("export failed"));
    await act(async () => button("download").click());
    expect(document.querySelector(".MuiSnackbar-root").textContent).toContain(
      "图片下载失败"
    );
    expect(root()).not.toBeNull();
    expect(button("download").disabled).toBe(false);
    const selection = geometry();
    const closeNotice = document.querySelector(".MuiSnackbar-root button");
    act(() => {
      mouse(closeNotice, "pointerdown", 500, 30);
      mouse(document, "pointerup", 500, 30);
      closeNotice.click();
    });
    expect(geometry()).toEqual(selection);
    expect(callbacks.onCancel).not.toHaveBeenCalled();
  });

  test("retains all five buttons and excluded regions after opening the dialog", async () => {
    expect(root().matches(KISS_UI_SELECTOR)).toBe(true);
    await act(async () => button("layout").click());
    // 选中态边界标记：深色操作栏上选中实心块与非选中态的边界对比须达
    // 3:1，以高对比描边承载（非文本对比口径）。
    expect(button("layout").style.boxShadow).toContain("rgba(255, 255, 255");
    // 游离 polygon 常驻注入：模拟将来弹层按钮内 Lucide 图标混入的形态，
    // 布局图形查询必须限定在布局 SVG 容器内；按钮图标仍属根节点包含范围。
    root().appendChild(
      document.createElementNS("http://www.w3.org/2000/svg", "polygon")
    );
    // 选中区域为两枚 polygon（衬底在下、内核在上，按区域序排列）：
    // 两区初始均启用，点击时刻 DOM 为 [r0衬底, r0内核, r1衬底, r1内核]，
    // 点击 r1 的内核（索引 3）与衬底同冒泡到区域 g 的 onToggleRegion；
    // toggle 后 r1 衬底卸载剩 3 枚（[r0衬底, r0内核, r1内核]），禁用区
    // 内核＝索引 2，dasharray 形态断言锚它。
    act(() =>
      root()
        .querySelectorAll(".kt-image-layout-overlay polygon")[3]
        .dispatchEvent(new MouseEvent("click", { bubbles: true }))
    );
    await act(async () => button("translate").click());
    expect(root().querySelectorAll("button.kt-image-dual-btn")).toHaveLength(5);
    expect(root().style.pointerEvents).not.toBe("none");
    expect(callbacks.onComplete.mock.calls[0][0].selectedRegions).toEqual([
      expect.objectContaining({ enabled: true }),
      expect.objectContaining({ enabled: false }),
    ]);
    expect(
      root()
        .querySelectorAll(".kt-image-layout-overlay polygon")[2]
        .getAttribute("stroke-dasharray")
    ).toBe("4 3");
    const count = sendBgMsg.mock.calls.length;
    act(() => button("layout").click());
    expect(root().querySelector(".kt-image-layout-overlay polygon")).toBeNull();
    act(() => button("layout").click());
    expect(
      root().querySelectorAll(".kt-image-layout-overlay polygon")
    ).toHaveLength(3);
    expect(sendBgMsg).toHaveBeenCalledTimes(count);
  });

  test("preserves the automatic layout on visibility changes until a region is selected", () => {
    const automatic = regions.map((region) => ({ ...region }));
    automaticLayoutRegions.set(automatic);
    act(() => overlay.setLayoutState(automatic));
    act(() => button("layout").click());
    act(() => button("layout").click());
    expect(callbacks.onLayoutChange).toHaveBeenLastCalledWith(automatic, true);
    expect(automaticLayoutRegions.has(automatic)).toBe(true);

    act(() =>
      root()
        .querySelector("polygon")
        .dispatchEvent(new MouseEvent("click", { bubbles: true }))
    );
    expect(callbacks.onLayoutChange).toHaveBeenLastCalledWith(automatic);
    expect(automaticLayoutRegions.has(automatic)).toBe(false);
  });

  test("cancels screenshot layout analysis by its task ID without randomUUID", async () => {
    const original = globalThis.crypto;
    globalThis.crypto = {
      getRandomValues: original.getRandomValues.bind(original),
    };
    try {
      let finish;
      sendBgMsg.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      await act(async () => button("layout").click());
      const { taskId } = sendBgMsg.mock.calls.slice(-1)[0][1];
      expect(taskId).toEqual(expect.stringMatching(/.+/));
      act(() => button("layout").click());
      expect(sendBgMsg).toHaveBeenLastCalledWith(MSG_IMAGE_TRANSLATE_CANCEL, {
        taskId,
      });
      await act(async () =>
        finish({ success: true, result: { layout: { regions } } })
      );
      expect(callbacks.onLayoutChange).not.toHaveBeenCalled();
      expect(button("download").disabled).toBe(false);
    } finally {
      globalThis.crypto = original;
    }
  });

  test("locks new selection, movement and resize during analysis and external tasks only", async () => {
    let finish;
    sendBgMsg.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    await act(async () => button("layout").click());
    const previous = geometry();
    expect(root().querySelectorAll(".kt-screenshot-handle")).toHaveLength(0);
    drag(150, 150, 180, 180);
    drag(500, 500, 700, 700);
    expect(geometry()).toEqual(previous);
    await act(async () =>
      finish({ success: true, result: { layout: { regions } } })
    );
    expect(root().querySelectorAll(".kt-screenshot-handle")).toHaveLength(8);
    act(() => overlay.setTaskState(true));
    drag(150, 150, 180, 180);
    expect(geometry()).toEqual(previous);
    act(() => overlay.setTaskState(false));
    drag(150, 150, 180, 180);
    expect(geometry().left).toBe("130px");
    drag(
      430,
      310,
      450,
      330,
      root().querySelectorAll(".kt-screenshot-handle")[4]
    );
    expect(geometry().width).toBe("320px");
  });

  test("locks while cropping, invalidates on adjustment, and updates the open source without translation", async () => {
    let finish;
    cropAndCompressImage.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    act(() => button("menu").click());
    const previous = geometry();
    drag(150, 150, 200, 200);
    expect(geometry()).toEqual(previous);
    await act(async () =>
      finish({ blob: new Blob(["crop"]), width: 300, height: 160 })
    );
    act(() => overlay.setLayoutState(regions));
    drag(150, 150, 180, 180);
    expect(callbacks.onSelectionChange).toHaveBeenCalledTimes(1);
    expect(root().querySelector(".kt-image-layout-overlay polygon")).toBeNull();
    await act(async () => {});
    expect(callbacks.onComplete).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "update",
        selectedRegions: null,
        selection: { x: 130, y: 150, w: 300, h: 160 },
      })
    );
    const calls = callbacks.onComplete.mock.calls.length;
    act(() => {
      mouse(root().firstElementChild, "pointerdown", 150, 170);
      mouse(document, "pointerup", 150, 170);
    });
    expect(callbacks.onComplete).toHaveBeenCalledTimes(calls);
  });

  test("replaces and resets layout supplied by the popup", () => {
    act(() => overlay.setLayoutState(regions));
    act(() => overlay.setLayoutState([{ bbox: [20, 20, 80, 80] }]));
    // 弹层下发的单区域按选中态渲染：衬底＋内核两枚。
    expect(
      root().querySelectorAll(".kt-image-layout-overlay polygon")
    ).toHaveLength(2);
    expect(
      root()
        .querySelectorAll(".kt-image-layout-overlay polygon")[1]
        .getAttribute("points")
    ).toBe("20,20 80,20 80,80 20,80");
    act(() => overlay.setLayoutState(null));
    expect(root().querySelector(".kt-image-layout-overlay polygon")).toBeNull();
    expect(button("layout").getAttribute("aria-pressed")).toBe("false");
  });

  test("menu toggles an existing dialog even during a task without cropping again", async () => {
    await act(async () => button("menu").click());
    const crops = cropAndCompressImage.mock.calls.length;
    callbacks.onToggleBox.mockReturnValue(true);
    act(() => overlay.setTaskState(true));
    act(() => button("menu").click());
    expect(callbacks.onToggleBox).toHaveBeenCalledTimes(2);
    expect(cropAndCompressImage).toHaveBeenCalledTimes(crops);
    expect(callbacks.onComplete).toHaveBeenCalledTimes(1);
  });

  test.each(["button", "service reset"])(
    "%s cancels analysis, restores adjustment, and ignores the late result",
    async (entry) => {
      let finish;
      sendBgMsg.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      await act(async () => button("layout").click());
      act(() => {
        if (entry === "button") button("layout").click();
        else overlay.setLayoutState(null);
      });
      expect(root().querySelectorAll(".kt-screenshot-handle")).toHaveLength(8);
      expect(callbacks.onLocalBusyChange).toHaveBeenLastCalledWith(false);
      await act(async () =>
        finish({ success: true, result: { layout: { regions } } })
      );
      expect(
        root().querySelector(".kt-image-layout-overlay polygon")
      ).toBeNull();
    }
  );

  test("a closed crop cannot reopen or modify a new screenshot session", async () => {
    let finish;
    cropAndCompressImage.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    act(() => button("translate").click());
    act(() => button("cancel").click());
    expect(root()).toBeNull();
    expect(callbacks.onCancel).toHaveBeenCalledTimes(1);
    await act(async () => overlay.start(callbacks));
    await act(async () =>
      finish({ blob: new Blob(["old"]), width: 300, height: 160 })
    );
    expect(callbacks.onComplete).not.toHaveBeenCalled();
    expect(root()).not.toBeNull();
    expect(root().querySelector(".kt-screenshot-selection")).toBeNull();
  });

  test("locks background scroll but allows popup scroll, and restores prior styles", async () => {
    act(() => overlay.destroy());
    document.documentElement.style.setProperty(
      "overflow-y",
      "scroll",
      "important"
    );
    document.body.style.setProperty("overflow-x", "clip");
    document.documentElement.style.setProperty(
      "scrollbar-gutter",
      "stable both-edges",
      "important"
    );
    document.body.style.setProperty("scrollbar-gutter", "stable");
    // Older jsdom versions discard unsupported scrollbar-gutter values.
    const savedGutter =
      document.documentElement.style.getPropertyValue("scrollbar-gutter");
    const savedPriority =
      document.documentElement.style.getPropertyPriority("scrollbar-gutter");
    const savedBodyGutter =
      document.body.style.getPropertyValue("scrollbar-gutter");
    const gutterStyle = jest.spyOn(
      document.documentElement.style,
      "setProperty"
    );
    await act(async () => overlay.start(callbacks));
    expect(document.documentElement.style.overflowY).toBe("hidden");
    expect(gutterStyle).toHaveBeenCalledWith(
      "scrollbar-gutter",
      "auto",
      "important"
    );
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    const key = new KeyboardEvent("keydown", {
      key: "PageDown",
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    const popup = document.createElement("div");
    popup.id = APP_CONSTS.imageBoxID;
    document.body.appendChild(popup);
    const inner = popup
      .attachShadow({ mode: "open" })
      .appendChild(document.createElement("div"));
    const popupWheel = new WheelEvent("wheel", {
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    inner.dispatchEvent(popupWheel);
    expect(popupWheel.defaultPrevented).toBe(false);
    act(() =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    );
    expect(document.documentElement.style.overflowY).toBe("scroll");
    expect(
      document.documentElement.style.getPropertyPriority("overflow-y")
    ).toBe("important");
    expect(document.body.style.overflowX).toBe("clip");
    expect(
      document.documentElement.style.getPropertyValue("scrollbar-gutter")
    ).toBe(savedGutter);
    expect(
      document.documentElement.style.getPropertyPriority("scrollbar-gutter")
    ).toBe(savedPriority);
    expect(document.body.style.getPropertyValue("scrollbar-gutter")).toBe(
      savedBodyGutter
    );
    gutterStyle.mockRestore();
    const after = new WheelEvent("wheel", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  test("failed analysis and crop unlock the same selection for retry", async () => {
    const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const previous = geometry();
      sendBgMsg.mockResolvedValueOnce({
        success: false,
        error: "analysis failed",
      });
      await act(async () => button("layout").click());
      expect(alertMock).toHaveBeenLastCalledWith("analysis failed");
      expect(root().querySelectorAll(".kt-screenshot-handle")).toHaveLength(8);
      sendBgMsg.mockResolvedValueOnce({
        success: true,
        result: { layout: { regions: [] } },
      });
      await act(async () => button("layout").click());
      expect(alertMock).toHaveBeenLastCalledWith("未在图片中识别到文本");
      expect(callbacks.onLayoutChange).not.toHaveBeenCalled();
      expect(button("layout").getAttribute("aria-pressed")).toBe("false");
      cropAndCompressImage.mockRejectedValueOnce(new Error("crop failed"));
      await act(async () => button("translate").click());
      expect(alertMock).toHaveBeenLastCalledWith("crop failed");
      expect(geometry()).toEqual(previous);
      expect(root().querySelectorAll(".kt-screenshot-handle")).toHaveLength(8);
      expect(callbacks.onCancel).not.toHaveBeenCalled();
      await act(async () => button("menu").click());
      expect(callbacks.onComplete).toHaveBeenCalledTimes(1);
    } finally {
      alertMock.mockRestore();
      warn.mockRestore();
      error.mockRestore();
    }
  });

  test.each(["contextmenu", "resize"])(
    "%s exits during a gesture and restores scrolling without retaining mouse handlers",
    async (event) => {
      act(() => mouse(root().firstElementChild, "pointerdown", 150, 150));
      act(() => {
        if (event === "resize") window.dispatchEvent(new Event("resize"));
        else
          root().firstElementChild.dispatchEvent(
            new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
          );
      });
      expect(root()).toBeNull();
      expect(document.documentElement.style.overflowY).toBe("");
      act(() => mouse(document, "pointermove", 200, 200));
      await act(async () => overlay.start(callbacks));
      drag(100, 120, 400, 280);
      expect(geometry()).toEqual({
        left: "100px",
        top: "120px",
        width: "300px",
        height: "160px",
      });
    }
  );
});
