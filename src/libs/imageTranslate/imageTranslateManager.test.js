/**
 * @file imageTranslateManager.test.js
 * @description ImageTranslateManager 单元测试。
 */

import { act } from "react";
import { APP_CONSTS } from "../../config/app";
import { automaticLayoutRegions } from "./layoutSelection";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.crypto = require("crypto").webcrypto;

// 布局图形一律限定在布局 SVG 容器内查询：文档级查询会把将来混入文档的
// 按钮 SVG 图标（polygon 形态）计入而误点元素。
const layoutPolygons = () =>
  document.querySelectorAll(".kt-image-layout-overlay polygon");

jest.mock("./screenshotSupport", () => ({
  checkScreenshotSupport: jest.fn(async () => true),
}));

const mockAddListener = jest.fn();
const mockRemoveListener = jest.fn();
const mockReadImage = jest.fn();
const mockCropImage = jest.fn();
const mockSendBgMsg = jest.fn();
let mockRealScreenshot = false;

jest.mock("./imageReader", () => ({
  readImageAsBlob: (...args) => mockReadImage(...args),
  cropAndCompressImage: (...args) => mockCropImage(...args),
  blobToDataUrl: async () => "data:image/png;base64,test",
}));

jest.mock("../msg", () => ({
  sendBgMsg: (...args) => mockSendBgMsg(...args),
}));

jest.mock("../browser", () => ({
  browser: {
    runtime: {
      onMessage: {
        addListener: (...args) => mockAddListener(...args),
        removeListener: (...args) => mockRemoveListener(...args),
      },
    },
  },
}));

jest.mock("../../views/ImageTranslate", () => {
  const React = require("react");
  return jest.fn((props) =>
    React.createElement("div", {
      "data-testid": "image-translate-box",
      "data-show": String(props.showBox),
    })
  );
});

const mockStart = jest.fn(({ onComplete }) => {
  onComplete?.({ blob: new Blob(["dummy"]), action: "all" });
});
const mockDestroy = jest.fn();
const mockSetScreenshotLayout = jest.fn();
const mockSetScreenshotTask = jest.fn();
const mockSetPreview = jest.fn();

jest.mock("./screenshotOverlay", () => {
  return {
    ScreenshotOverlay: function () {
      if (mockRealScreenshot) {
        return new (jest.requireActual(
          "./screenshotOverlay"
        ).ScreenshotOverlay)(...arguments);
      }
      this.start = mockStart;
      this.destroy = mockDestroy;
      this.setLayoutState = mockSetScreenshotLayout;
      this.setTaskState = mockSetScreenshotTask;
      this.ownsPreview = () => false;
      this.setPreview = mockSetPreview;
    },
  };
});

const { ImageTranslateManager } = require("./imageTranslateManager");

describe("ImageTranslateManager", () => {
  test("unsupported screenshots preserve the open image box", async () => {
    const manager = new ImageTranslateManager({ setting: {} });
    act(() => manager.openBox({ blob: new Blob(["image"]) }));
    const box = document.getElementById(APP_CONSTS.imageBoxID);
    require("./screenshotSupport").checkScreenshotSupport.mockResolvedValueOnce(
      false
    );
    await act(async () => manager.startScreenshot());
    expect(mockStart).not.toHaveBeenCalled();
    expect(document.getElementById(APP_CONSTS.imageBoxID)).toBe(box);
    act(() => manager.destroy());
  });
  beforeEach(() => {
    require("./screenshotSupport").checkScreenshotSupport.mockResolvedValue(
      true
    );
    document.body.innerHTML = "";
    mockAddListener.mockClear();
    mockRemoveListener.mockClear();
    mockReadImage.mockReset().mockResolvedValue({ blob: new Blob(["image"]) });
    mockSendBgMsg.mockReset();
    mockRealScreenshot = false;
    mockSetPreview.mockReturnValue(true);
    mockStart.mockReset();
    mockStart.mockImplementation(({ onComplete }) => {
      onComplete?.({ blob: new Blob(["dummy"]), action: "all" });
    });
  });

  test("only the first current screenshot preview collapses the auto-opened text panel", async () => {
    const manager = new ImageTranslateManager({ setting: {}, isIframe: false });
    await act(async () => manager.startScreenshot());
    const props = () =>
      require("../../views/ImageTranslate").mock.calls.slice(-1)[0][0];
    const callbacks = mockStart.mock.calls.slice(-1)[0][0];
    const { onScreenshotPreview, requestVersion } = props();
    const preview = document.createElement("canvas");
    act(() => onScreenshotPreview(null, requestVersion));
    expect(props().boxVisible).toBe(true);
    mockSetPreview.mockReturnValueOnce(false);
    act(() =>
      onScreenshotPreview(document.createElement("canvas"), requestVersion)
    );
    expect(props().boxVisible).toBe(true);
    expect(callbacks.onRedrawPreview()).toBe(false);
    act(() => onScreenshotPreview(preview, requestVersion));
    expect(props().boxVisible).toBe(false);
    act(() => {
      callbacks.onToggleBox();
    });
    act(() => onScreenshotPreview(preview, requestVersion));
    expect(props().boxVisible).toBe(true);
    act(() => callbacks.onSelectionChange());
    mockSetPreview.mockClear();
    act(() => onScreenshotPreview(preview, requestVersion));
    expect(mockSetPreview).not.toHaveBeenCalled();
    act(() => manager.destroy());
    const late = document.createElement("canvas");
    act(() => onScreenshotPreview(late, requestVersion));
    expect([late.width, late.height]).toEqual([0, 0]);
  });

  test("synchronizes screenshot layout, selection, busy state and exit with the popup", async () => {
    let manager;
    const regions = [{ order: 0, enabled: false, bbox: [0, 0, 50, 50] }];
    await act(async () => {
      manager = new ImageTranslateManager({
        setting: {},
        rule: {},
        isIframe: false,
      });
      return manager.startScreenshot();
    });
    const callbacks = mockStart.mock.calls.slice(-1)[0][0];
    const boxProps = () =>
      require("../../views/ImageTranslate").mock.calls.slice(-1)[0][0];
    const firstProps = boxProps();
    const automatic = regions.map((region) => ({ ...region }));
    automaticLayoutRegions.set(automatic);
    act(() => firstProps.onLayoutDetected(automatic));
    act(() => callbacks.onLayoutChange(automatic, false));
    expect(boxProps().selectedRegions).toBeNull();
    act(() => firstProps.onLayoutDetected(regions, { replace: true }));
    expect(mockSetScreenshotLayout).toHaveBeenLastCalledWith(regions, true);
    act(() => boxProps().onSettingResetLayout());
    expect(mockSetScreenshotLayout).toHaveBeenLastCalledWith(null);
    act(() => callbacks.onLayoutChange(regions));
    expect(boxProps().selectedRegions).toEqual(regions);
    act(() => callbacks.onLayoutStart());
    expect(boxProps().selectedRegions).toBeNull();
    expect(boxProps().imageBlob).not.toBeNull();
    const taskCalls = mockSetScreenshotTask.mock.calls.length;
    act(() =>
      firstProps.onTaskStateChange({
        busy: true,
        requestVersion: firstProps.requestVersion,
      })
    );
    expect(mockSetScreenshotTask).toHaveBeenCalledTimes(taskCalls);
    act(() =>
      boxProps().onTaskStateChange({
        busy: true,
        requestVersion: boxProps().requestVersion,
      })
    );
    expect(mockSetScreenshotTask).toHaveBeenLastCalledWith(true);
    act(() => callbacks.onSelectionChange());
    expect(boxProps().imageBlob).toBeNull();
    expect(boxProps().sourceBusy).toBe(true);
    act(() =>
      callbacks.onComplete({
        action: "update",
        blob: new Blob(["new crop"]),
        selectedRegions: null,
      })
    );
    expect(boxProps().initialAutoTranslate).toBe(false);
    expect(boxProps().imageBlob).not.toBeNull();
    expect(boxProps().sourceBusy).toBe(false);
    act(() => callbacks.onCancel());
    expect(boxProps().showBox).toBe(false);
    act(() =>
      callbacks.onComplete({ action: "all", blob: new Blob(["stale"]) })
    );
    expect(boxProps().showBox).toBe(false);
    act(() => manager.destroy());
  });

  test("opening an image directly keeps disabled hover buttons hidden after layout detection", async () => {
    const image = document.createElement("img");
    Object.defineProperties(image, {
      complete: { value: true },
      naturalWidth: { value: 400 },
      naturalHeight: { value: 300 },
    });
    image.getBoundingClientRect = () => ({
      top: 100,
      left: 20,
      right: 420,
      bottom: 400,
      width: 400,
      height: 300,
    });
    document.body.appendChild(image);
    const manager = new ImageTranslateManager({
      setting: {},
      rule: { imageTransOpen: "false" },
      isIframe: false,
    });
    const hoverButtons = () =>
      document.querySelector(
        ".kt-image-hover-root .kt-image-dual-btn-container"
      );
    try {
      await act(async () => manager.openImage(image, "all"));
      const props = require("../../views/ImageTranslate").mock.lastCall[0];
      expect(props.showBox).toBe(true);
      expect(props.initialAutoTranslate).toBe(true);
      expect(hoverButtons()).toBeNull();

      act(() =>
        props.onLayoutDetected([
          { order: 0, bbox: [0, 0, 100, 50], enabled: true },
        ])
      );
      expect(hoverButtons()).toBeNull();
    } finally {
      act(() => manager.destroy());
    }
  });

  describe("layout state across translation", () => {
    const regions = [
      { order: 0, bbox: [0, 0, 200, 50], enabled: true },
      { order: 1, bbox: [0, 60, 200, 100], enabled: true },
    ];
    const setting = {
      uiLang: "zh",
      imageTranslateSetting: { layoutApiSlug: "layout" },
      transApis: [
        {
          apiSlug: "layout",
          provider: {
            apiVersion: 1,
            implementation: { kind: "native" },
            capabilities: { analyzeLayout: { coordinates: true } },
          },
        },
      ],
    };
    let manager;
    let image;
    let frameSpy;
    const hover = () =>
      image.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    const button = (name) =>
      document.querySelector(`.kt-image-dual-btn--${name}`);
    const boxProps = () =>
      require("../../views/ImageTranslate").mock.calls.slice(-1)[0][0];
    const waitForRead = () =>
      act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    // 右键入口仍自动翻译并打开面板，悬停的翻译按钮走独立的原位流程。
    const openPanel = (action) => {
      if (action === "context")
        manager.openImage(image, "all", { selectedRegions: regions });
      else button(action).click();
    };
    const open = async (action) => {
      act(() => openPanel(action));
      await waitForRead();
    };

    beforeEach(async () => {
      frameSpy = jest
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation((callback) => {
          callback();
          return 1;
        });
      image = document.createElement("img");
      image.src = "https://example.com/image.png";
      Object.defineProperties(image, {
        complete: { value: true },
        naturalWidth: { value: 400 },
        naturalHeight: { value: 300 },
      });
      image.getBoundingClientRect = () => ({
        top: 100,
        left: 20,
        right: 420,
        bottom: 400,
        width: 400,
        height: 300,
      });
      document.body.appendChild(image);
      mockSendBgMsg.mockResolvedValue({
        success: true,
        result: { layout: { regions } },
      });
      act(() => {
        manager = new ImageTranslateManager({
          setting,
          rule: {},
          isIframe: false,
        });
        hover();
      });
      await act(async () => button("layout").click());
      expect(layoutPolygons()).toHaveLength(4);
    });

    afterEach(() => {
      act(() => manager.destroy());
      frameSpy.mockRestore();
    });

    test.each(["context", "menu"])(
      "keeps outlines while %s waits for image data and hands off once",
      async (action) => {
        let resolveRead;
        mockReadImage.mockReturnValue(
          new Promise((resolve) => {
            resolveRead = resolve;
          })
        );
        act(() => {
          openPanel(action);
          openPanel(action);
        });
        // 游离 polygon 常驻注入：模拟将来按钮内 Lucide 图标混入文档的形态，
        // 布局图形查询必须限定在布局 SVG 容器内，不受文档级污染影响。
        document.body.appendChild(
          document.createElementNS("http://www.w3.org/2000/svg", "polygon")
        );
        expect(mockReadImage).toHaveBeenCalledTimes(1); // only analysis, before the first paint
        expect(layoutPolygons()).toHaveLength(4);
        expect(document.getElementById(APP_CONSTS.imageBoxID)).not.toBeNull();
        expect(boxProps().showBox).toBe(true);
        expect(boxProps().sourceBusy).toBe(true);
        expect(boxProps().initialAutoTranslate).toBe(false);
        await waitForRead();
        expect(mockReadImage).toHaveBeenCalledTimes(2);
        await act(async () => resolveRead({ blob: new Blob(["image"]) }));
        expect(
          document.querySelectorAll(".kt-image-layout-overlay")
        ).toHaveLength(1);
        expect(layoutPolygons()).toHaveLength(4);
        expect(boxProps().showBox).toBe(true);
        expect(boxProps().sourceBusy).toBe(false);
        expect(boxProps().initialAutoTranslate).toBe(action === "context");
      }
    );

    test("a responsive source change invalidates a pending panel read and its outlines", async () => {
      let finish;
      mockReadImage.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      await open("context");
      const stale = boxProps();
      expect(stale.sourceBusy).toBe(true);
      act(() => {
        Object.defineProperty(image, "currentSrc", {
          value: "https://example.com/other.png",
        });
        image.dispatchEvent(new Event("load"));
      });
      await act(async () => finish({ blob: new Blob(["stale"]) }));
      act(() => stale.onLayoutDetected(regions));
      expect(boxProps().showBox).toBe(false);
      act(() => hover());
      expect(layoutPolygons()).toHaveLength(0);
      await open("menu");
      expect(boxProps().selectedRegions).toBeNull();
    });

    test("moving to another slide cancels an in-flight layout and rejects late results", async () => {
      const slide = image.cloneNode();
      Object.defineProperties(slide, {
        complete: { value: true },
        naturalWidth: { value: 400 },
        naturalHeight: { value: 300 },
      });
      slide.getBoundingClientRect = image.getBoundingClientRect;
      document.body.appendChild(slide);
      act(() =>
        slide.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
      );
      let finish;
      mockSendBgMsg.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      await act(async () => button("layout").click());
      const { taskId } = mockSendBgMsg.mock.lastCall[1];
      await act(async () => {
        slide.src = "other.png";
      });
      expect(mockSendBgMsg).toHaveBeenLastCalledWith("image_translate_cancel", {
        taskId,
      });
      await act(async () =>
        finish({ success: true, result: { layout: { regions } } })
      );
      expect(layoutPolygons()).toHaveLength(0);
      await open("menu");
      expect(boxProps().selectedRegions).toBeNull();
    });

    test.each([
      [{ success: false, error: "layout failed" }, "layout failed"],
      [
        { success: true, result: { layout: { regions: [] } } },
        "未在图片中识别到文本",
      ],
    ])(
      "allows retry after a failed or empty layout analysis (%j)",
      async (response, message) => {
        const alert = jest.spyOn(window, "alert").mockImplementation(() => {});
        try {
          await open("menu");
          act(() => boxProps().onSettingResetLayout());
          mockSendBgMsg.mockResolvedValueOnce(response);
          await act(async () => button("layout").click());
          expect(alert).toHaveBeenCalledWith(message);
          expect(button("layout").getAttribute("aria-pressed")).toBe("false");
          await act(async () => button("layout").click());
          expect(layoutPolygons()).toHaveLength(4);
        } finally {
          alert.mockRestore();
        }
      }
    );

    test("uses the transmitted dimensions for large images across hover and panel layouts", async () => {
      const large = image.cloneNode();
      Object.defineProperties(large, {
        complete: { value: true },
        naturalWidth: { value: 4096 },
        naturalHeight: { value: 3072 },
      });
      large.getBoundingClientRect = image.getBoundingClientRect;
      document.body.appendChild(large);
      mockReadImage.mockResolvedValue({
        blob: new Blob(["scaled"]),
        width: 2048,
        height: 1536,
      });
      const viewBox = () =>
        document
          .querySelector(".kt-image-layout-overlay")
          .getAttribute("viewBox");
      const hoverLarge = () =>
        large.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      act(() => hoverLarge());
      await act(async () => button("layout").click());
      expect(viewBox()).toBe("0 0 2048 1536");
      await open("menu");
      expect(viewBox()).toBe("0 0 2048 1536");
      act(() => boxProps().onSettingResetLayout());
      act(() => boxProps().onLayoutDetected(regions));
      expect(viewBox()).toBe("0 0 2048 1536");
      act(() => manager.closeBox());
      act(() => hoverLarge());
      expect(viewBox()).toBe("0 0 2048 1536");
      act(() => hover());
      expect(viewBox()).toBe("0 0 400 300");
    });

    test("retains disabled regions after translation, re-hover, and visibility toggles", async () => {
      // 选中区域为两枚 polygon（衬底在下、内核在上），
      // 区域 2 的内核＝索引 3；点击/描边形态断言均锚内核（衬底无事件
      // 处理器，也不承载 dasharray 选中形态）。
      act(() =>
        layoutPolygons()[3].dispatchEvent(
          new MouseEvent("click", { bubbles: true })
        )
      );
      await open("menu");
      expect(boxProps().selectedRegions[1].enabled).toBe(false);
      act(() => boxProps().onLayoutDetected(regions));
      // 区域 2 禁用后无衬底：其内核落到索引 2（区域 1 选中态占 0/1）。
      expect(layoutPolygons()[2].getAttribute("stroke-dasharray")).toBe("4 3");
      act(() => {
        document.getElementById(APP_CONSTS.imageBoxID).click();
        hover();
      });
      expect(button("layout").getAttribute("aria-pressed")).toBe("true");
      act(() => button("layout").click());
      expect(
        document.querySelector(".kt-image-manager-layout-root").style.display
      ).toBe("none");
      act(() => button("layout").click());
      expect(
        document.querySelector(".kt-image-manager-layout-root").style.display
      ).toBe("block");
      expect(mockSendBgMsg).toHaveBeenCalledTimes(1);
      act(() => manager.closeBox());
      expect(layoutPolygons()).toHaveLength(0);
      act(() => hover());
      expect(layoutPolygons()[2].getAttribute("stroke-dasharray")).toBe("4 3");
    });

    test("reuses automatic regions on reopen until the recognition service changes", async () => {
      const recognitionService = { apiSlug: "doc", capability: "parseImage" };
      act(() =>
        manager.updateSetting({
          ...setting,
          imageTranslateSetting: {
            ...setting.imageTranslateSetting,
            recognitionService,
          },
        })
      );
      await open("menu");
      act(() => boxProps().onSettingResetLayout());
      const automatic = regions.map((region) => ({ ...region }));
      automaticLayoutRegions.set(automatic, recognitionService);
      act(() => boxProps().onLayoutDetected(automatic));
      act(() => manager.closeBox());
      act(() => hover());
      await open("menu");

      const reopened = boxProps().selectedRegions;
      expect(reopened).toBe(automatic);
      expect(automaticLayoutRegions.has(reopened)).toBe(true);

      act(() => manager.closeBox());
      act(() =>
        manager.updateSetting({
          ...setting,
          imageTranslateSetting: {
            ...setting.imageTranslateSetting,
            recognitionService: { apiSlug: "ocr", capability: "recognizeText" },
          },
        })
      );
      act(() => hover());
      expect(document.querySelectorAll("polygon")).toHaveLength(0);
      await open("menu");
      expect(boxProps().selectedRegions).toBeNull();
    });

    test("preserves layout on OCR changes and invalidates it on layout service changes", async () => {
      await open("menu");
      act(() =>
        manager.updateSetting({
          ...setting,
          imageTranslateSetting: {
            ...setting.imageTranslateSetting,
            recognitionService: { apiSlug: "other-ocr" },
          },
        })
      );
      expect(button("layout").getAttribute("aria-pressed")).toBe("true");
      expect(layoutPolygons()).toHaveLength(4);
      act(() =>
        manager.updateSetting({
          ...setting,
          imageTranslateSetting: { layoutApiSlug: "other-layout" },
        })
      );
      expect(button("layout").getAttribute("aria-pressed")).toBe("false");
      expect(layoutPolygons()).toHaveLength(0);
      expect(boxProps().selectedRegions).toBeNull();
      await act(async () => button("layout").click());
      // An unavailable explicit service must not invoke an arbitrary fallback.
      expect(mockSendBgMsg).toHaveBeenCalledTimes(1);
    });

    test.each(["context", "menu"])(
      "keeps the selection after a %s read failure and allows retry",
      async (action) => {
        mockReadImage.mockRejectedValueOnce(new Error("read failed"));
        await open(action);
        expect(boxProps().sourceError).toBe("read failed");
        expect(boxProps().sourceBusy).toBe(false);
        expect(layoutPolygons()).toHaveLength(4);
        act(() => boxProps().onRetrySource());
        await waitForRead();
        expect(boxProps().sourceError).toBe("");
        expect(boxProps().showBox).toBe(true);
        expect(boxProps().initialAutoTranslate).toBe(action === "context");
      }
    );

    test("does not open a stale request after the image changes", async () => {
      let resolveRead;
      mockReadImage.mockReturnValue(
        new Promise((resolve) => {
          resolveRead = resolve;
        })
      );
      act(() => button("menu").click());
      await waitForRead();
      act(() => manager.closeBox());
      await act(async () => resolveRead({ blob: new Blob(["image"]) }));
      expect(boxProps().showBox).toBe(false);
      expect(boxProps().imageBlob).toBeNull();
    });

    test("closing before the first paint skips image preparation", async () => {
      act(() => button("menu").click());
      act(() => boxProps().onCancelSource());
      await waitForRead();
      expect(mockReadImage).toHaveBeenCalledTimes(1);
      expect(boxProps().showBox).toBe(false);
    });

    test("menu hides and restores the same pending image without restarting preparation", async () => {
      let resolveRead;
      mockReadImage.mockReturnValue(
        new Promise((resolve) => {
          resolveRead = resolve;
        })
      );
      await open("context");
      const version = boxProps().requestVersion;
      act(() => button("menu").click());
      expect(boxProps().boxVisible).toBe(false);
      expect(boxProps().sourceBusy).toBe(true);
      await act(async () => resolveRead({ blob: new Blob(["image"]) }));
      expect(boxProps().boxVisible).toBe(false);
      expect(boxProps().initialAutoTranslate).toBe(true);
      act(() => button("menu").click());
      expect(boxProps().boxVisible).toBe(true);
      expect(boxProps().requestVersion).toBe(version);
      expect(mockReadImage).toHaveBeenCalledTimes(2); // analysis plus a single preparation
    });

    test.each(["menu", "context", "layout", "hidden"])(
      "clears %s UI before screenshot capture and retains only cached layout",
      async (state) => {
        if (state !== "layout") await open(state === "hidden" ? "menu" : state);
        if (state === "hidden") act(() => button("menu").click());
        mockStart.mockImplementation(() => {
          const host = document.getElementById(APP_CONSTS.imageBoxID);
          expect(
            host?.shadowRoot.querySelector('[data-show="true"]') || null
          ).toBeNull();
          expect(
            document.querySelector(".kt-image-source-highlight")
          ).toBeNull();
          expect(layoutPolygons()).toHaveLength(0);
          expect(button("menu")).toBeNull();
        });
        let pending;
        act(() => {
          pending = manager.startScreenshot();
        });
        expect(mockStart).not.toHaveBeenCalled(); // capture must wait for support and a paint
        await act(async () => {
          await Promise.resolve();
        });
        act(() => hover());
        expect(button("menu")).toBeNull();
        await act(async () => pending);
        expect(mockStart).toHaveBeenCalledTimes(1);
        act(() => manager.closeBox());
        expect(button("menu")).toBeNull();
        act(() => hover());
        expect(layoutPolygons()).toHaveLength(4);
        expect(mockSendBgMsg).toHaveBeenCalledTimes(1); // cached layout, no reanalysis
      }
    );

    test("switches to another image's layout and rejects the previous popup callbacks", async () => {
      await open("menu");
      const stale = boxProps();
      const other = image.cloneNode();
      Object.defineProperties(other, {
        complete: { value: true },
        naturalWidth: { value: 400 },
        naturalHeight: { value: 300 },
      });
      other.getBoundingClientRect = image.getBoundingClientRect;
      document.body.appendChild(other);
      act(() =>
        other.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
      );
      await act(async () => button("layout").click());
      expect(boxProps().showBox).toBe(false);
      expect(document.querySelector(".kt-image-source-highlight")).toBeNull();
      act(() => {
        stale.onLayoutDetected(regions, { replace: true });
        stale.setShowBox(false);
      });
      expect(layoutPolygons()).toHaveLength(4);
      await open("menu");
      expect(boxProps().showBox).toBe(true);
      expect(
        document.querySelectorAll(".kt-image-source-highlight")
      ).toHaveLength(1);
      expect(layoutPolygons()).toHaveLength(4);
    });

    test("ignores an image read that finishes after screenshot startup", async () => {
      let resolveRead;
      mockReadImage.mockReturnValue(
        new Promise((resolve) => {
          resolveRead = resolve;
        })
      );
      await open("menu");
      mockStart.mockImplementation(() => {});
      await act(async () => manager.startScreenshot());
      await act(async () => resolveRead({ blob: new Blob(["late image"]) }));
      expect(boxProps().showBox).toBe(false);
      expect(boxProps().imageBlob).toBeNull();
      expect(button("menu")).toBeNull();
    });

    test("cancels pending hover analysis when screenshot starts and ignores its late result", async () => {
      act(() =>
        manager.updateSetting({
          ...setting,
          transApis: [
            ...setting.transApis,
            {
              ...setting.transApis.find((api) => api.apiSlug === "layout"),
              apiSlug: "replacement",
            },
          ],
          imageTranslateSetting: { layoutApiSlug: "replacement" },
        })
      );
      let finishAnalysis;
      mockSendBgMsg.mockImplementation((message) =>
        message === "image_translate_execute"
          ? new Promise((resolve) => {
              finishAnalysis = resolve;
            })
          : Promise.resolve({})
      );
      act(() => button("layout").click());
      await waitForRead();
      const taskId = mockSendBgMsg.mock.calls.slice(-1)[0][1].taskId;
      mockStart.mockImplementation(() => {});
      await act(async () => manager.startScreenshot());
      expect(mockSendBgMsg).toHaveBeenLastCalledWith("image_translate_cancel", {
        taskId,
      });
      await act(async () =>
        finishAnalysis({ result: { layout: { regions } } })
      );
      expect(button("menu")).toBeNull();
      expect(layoutPolygons()).toHaveLength(0);
    });
  });

  test("only the latest screenshot startup survives the paint wait, and image startup invalidates its callbacks", async () => {
    const manager = new ImageTranslateManager({
      setting: {},
      rule: {},
      isIframe: false,
    });
    mockStart.mockImplementation(() => {});
    await act(async () => {
      await Promise.all([manager.startScreenshot(), manager.startScreenshot()]);
    });
    expect(mockStart).toHaveBeenCalledTimes(1);
    const stale = mockStart.mock.calls[0][0];
    act(() => manager.openBox({ blob: new Blob(["new image"]) }));
    const view = require("../../views/ImageTranslate");
    const props = () => view.mock.calls.slice(-1)[0][0];
    const version = props().requestVersion;
    act(() => {
      stale.onComplete({ blob: new Blob(["late crop"]), action: "all" });
      stale.onLayoutChange([{ enabled: true }]);
      stale.onCancel();
    });
    expect(props().requestVersion).toBe(version);
    expect(props().showBox).toBe(true);
    let pending;
    act(() => {
      pending = manager.startScreenshot();
      manager.destroy();
    });
    await act(async () => pending);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(document.getElementById(APP_CONSTS.imageBoxID)).toBeNull();
  });

  test.each(["cancel", "image", "destroy"])(
    "pauses the FAB before capture, retains suspension across restarts, and restores on %s",
    async (exit) => {
      const onScreenshotSessionChange = jest.fn();
      const manager = new ImageTranslateManager({
        setting: {},
        rule: {},
        isIframe: false,
        onScreenshotSessionChange,
      });
      mockStart.mockImplementation(() => {
        expect(onScreenshotSessionChange).toHaveBeenLastCalledWith(true);
      });
      await act(async () => manager.startScreenshot());
      const stale = mockStart.mock.calls[0][0];
      await act(async () => manager.startScreenshot());
      expect(onScreenshotSessionChange.mock.calls).toEqual([[true]]);
      act(() => stale.onCancel());
      expect(onScreenshotSessionChange.mock.calls).toEqual([[true]]);
      act(() => {
        if (exit === "cancel") mockStart.mock.calls[1][0].onCancel();
        if (exit === "image") manager.openBox({ blob: new Blob(["image"]) });
        if (exit === "destroy") manager.destroy();
      });
      expect(onScreenshotSessionChange.mock.calls).toEqual([[true], [false]]);
      if (exit !== "destroy") act(() => manager.destroy());
    }
  );

  test("restores the FAB after actual screenshot capture failure", async () => {
    mockRealScreenshot = true;
    const onScreenshotSessionChange = jest.fn();
    const manager = new ImageTranslateManager({
      setting: {},
      rule: {},
      isIframe: false,
      onScreenshotSessionChange,
    });
    let failCapture;
    mockSendBgMsg.mockReturnValue(
      new Promise((resolve) => {
        failCapture = resolve;
      })
    );
    await act(async () => manager.startScreenshot());
    expect(onScreenshotSessionChange.mock.calls).toEqual([[true]]);
    await act(async () => failCapture({}));
    expect(onScreenshotSessionChange.mock.calls).toEqual([[true], [false]]);
    act(() => manager.destroy());
  });

  test("the actual capture boundary observes cleared UI and late capture cannot recreate an exited session", async () => {
    mockRealScreenshot = true;
    const manager = new ImageTranslateManager({
      setting: {},
      rule: {},
      isIframe: false,
    });
    act(() => manager.openBox({ blob: new Blob(["image"]) }));
    let finishCapture;
    mockSendBgMsg.mockImplementation(() => {
      const host = document.getElementById(APP_CONSTS.imageBoxID);
      expect(host.shadowRoot.querySelector('[data-show="true"]')).toBeNull();
      expect(
        document.querySelector(
          ".kt-image-source-highlight, .kt-image-manager-layout-root, .kt-screenshot-overlay-root"
        )
      ).toBeNull();
      expect(
        document.querySelector(".kt-image-hover-root").childElementCount
      ).toBe(0);
      return new Promise((resolve) => {
        finishCapture = resolve;
      });
    });
    await act(async () => manager.startScreenshot());
    expect(mockSendBgMsg).toHaveBeenCalledTimes(1);
    act(() => manager.closeBox());
    await act(async () =>
      finishCapture({ dataUrl: "data:image/png;base64,late" })
    );
    expect(document.querySelector(".kt-screenshot-overlay-root")).toBeNull();
    act(() => manager.destroy());
  });

  describe("actual screenshot selection", () => {
    let manager;
    let originalImage;
    let alertSpy;
    const root = () => document.querySelector(".kt-screenshot-overlay-root");
    const props = () =>
      require("../../views/ImageTranslate").mock.calls.slice(-1)[0][0];
    const pointer = (target, type, x, y) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        button: 0,
        clientX: x,
        clientY: y,
      });
      Object.defineProperties(event, {
        pointerId: { value: 1 },
        isPrimary: { value: true },
        pointerType: { value: "touch" },
      });
      target.dispatchEvent(event);
    };
    beforeEach(async () => {
      mockRealScreenshot = true;
      originalImage = global.Image;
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
      alertSpy = jest.spyOn(window, "alert").mockImplementation(() => {});
      mockSendBgMsg.mockResolvedValue({
        dataUrl: "data:image/png;base64,capture",
      });
      mockCropImage.mockReset().mockImplementation(async (_image, options) => ({
        blob: new Blob(["crop"]),
        width: options.width,
        height: options.height,
      }));
      manager = new ImageTranslateManager({
        setting: {},
        rule: { imageTransOpen: "false" },
        isIframe: false,
      });
      await act(async () => manager.startScreenshot());
      act(() => {
        pointer(root().firstElementChild, "pointerdown", 100, 100);
        pointer(document, "pointermove", 400, 300);
        pointer(document, "pointerup", 400, 300);
      });
    });
    afterEach(() => {
      act(() => manager.destroy());
      global.Image = originalImage;
      alertSpy.mockRestore();
    });

    test("keeps the screenshot toolbar available with image hover buttons disabled", async () => {
      const toolbar = root().querySelector(".kt-image-dual-btn-container");
      await act(async () =>
        toolbar.querySelector(".kt-image-dual-btn--translate").click()
      );
      expect(props().showBox).toBe(true);
      expect(props().initialAutoTranslate).toBe(true);
      expect(
        root().querySelector(".kt-image-dual-btn-container")
      ).not.toBeNull();
    });

    const openPreview = async (partial = false) => {
      await act(async () =>
        root().querySelector(".kt-image-dual-btn--menu").click()
      );
      const { onScreenshotPreview, requestVersion, imageBlob } = props();
      const canvas = document.createElement("canvas");
      act(() => onScreenshotPreview(canvas, requestVersion, partial));
      expect(canvas.isConnected).toBe(true);
      return { imageBlob, canvas, onScreenshotPreview, requestVersion };
    };
    const drag = (target, startX = 150, endX = 170, endY = 180) => {
      act(() => {
        pointer(target, "pointerdown", startX, 150);
        pointer(document, "pointermove", endX, endY);
      });
    };
    const cancel = () =>
      act(async () => pointer(document, "pointercancel", 170, 180));
    const nextSelection = async () => {
      await act(async () => {
        pointer(root().firstElementChild, "pointerdown", 20, 20);
        pointer(document, "pointermove", 80, 80);
        pointer(document, "pointerup", 80, 80);
      });
      expect(
        root().firstElementChild.style.getPropertyValue("--kt-selection-x")
      ).toBe("20px");
    };
    const expectNewSource = async () => {
      await nextSelection();
      expect(props().imageBlob).toBeInstanceOf(Blob);
      expect(props().sourceBusy).toBe(false);
    };
    const togglePreview = () =>
      act(async () =>
        root().querySelector(".kt-image-dual-btn--translate").click()
      );

    test("a stale callback cannot release the current screenshot preview", async () => {
      const { canvas, onScreenshotPreview, requestVersion } =
        await openPreview();
      const size = [canvas.width, canvas.height];
      act(() => onScreenshotPreview(canvas, requestVersion - 1));
      expect(canvas.isConnected).toBe(true);
      expect([canvas.width, canvas.height]).toEqual(size);
    });

    test("restoring a complete preview frees the canvas and redisplays without recropping", async () => {
      const { canvas, imageBlob, requestVersion } = await openPreview();
      await togglePreview();
      expect(canvas.width).toBe(0);
      await togglePreview();
      expect(mockCropImage).toHaveBeenCalledTimes(1);
      expect(props().imageBlob).toBe(imageBlob);
      expect(props()).toMatchObject({
        requestVersion,
        screenshotPreviewVersion: 1,
      });

      // A failed redraw reports no canvas. The next attempt must run normally.
      act(() => props().onScreenshotPreview(null, requestVersion));
      await togglePreview();
      expect(mockCropImage).toHaveBeenCalledTimes(2);
      expect(props().requestVersion).not.toBe(requestVersion);
    });

    test.each(["partial result", "new settings", "new selection"])(
      "does not reuse a screenshot preview after %s",
      async (change) => {
        await openPreview(change === "partial result");
        await togglePreview();
        if (change === "new settings") {
          act(() =>
            manager.updateSetting({ imageTranslateSetting: { toLang: "ja" } })
          );
        }
        if (change === "new selection") await nextSelection();
        const version = props().requestVersion;
        await togglePreview();
        expect(props().requestVersion).not.toBe(version);
        expect(props().initialAutoTranslate).toBe(true);
      }
    );

    test.each(["move", "resize"])(
      "%s cancellation replaces the source and rejects late previews for the old selection",
      async (gesture) => {
        const previous = await openPreview();
        drag(
          gesture === "resize"
            ? root().querySelectorAll(".kt-screenshot-handle")[4]
            : root().firstElementChild
        );
        expect(props().imageBlob).toBeNull();
        expect(props().sourceBusy).toBe(true);
        expect(previous.canvas.width).toBe(0);
        await cancel();
        expect(props().sourceBusy).toBe(false);
        expect(props().initialAutoTranslate).toBe(false);
        expect(props().imageBlob).toBeInstanceOf(Blob);
        expect(props().imageBlob).not.toBe(previous.imageBlob);
        const late = document.createElement("canvas");
        act(() => previous.onScreenshotPreview(late, previous.requestVersion));
        expect([late.width, late.height]).toEqual([0, 0]);
        expect(root().querySelector(".kt-screenshot-preview")).toBeNull();
        await expectNewSource();
      }
    );

    test("cancelling without movement keeps the original crop and preview", async () => {
      const previous = await openPreview();
      act(() => pointer(root().firstElementChild, "pointerdown", 150, 150));
      await cancel();
      expect(props().sourceBusy).toBe(false);
      expect(props().initialAutoTranslate).toBe(false);
      expect(props().imageBlob).toBe(previous.imageBlob);
      expect(previous.canvas.isConnected).toBe(true);
      await expectNewSource();
    });

    test("cancelling an unopened selection skips the crop and still permits another gesture", async () => {
      drag(root().firstElementChild);
      await cancel();
      expect(document.getElementById(APP_CONSTS.imageBoxID)).toBeNull();
      expect(mockCropImage).not.toHaveBeenCalled();
      await nextSelection();
    });

    test("cancelling a tiny new selection closes the screenshot session", async () => {
      await openPreview();
      drag(root().firstElementChild, 500, 505, 155);
      expect(props().imageBlob).toBeNull();
      expect(props().sourceBusy).toBe(true);
      await cancel();
      expect(root()).toBeNull();
      expect(props().showBox).toBe(false);
      expect(props().sourceBusy).toBe(false);
    });

    test("a failed recrop on cancellation releases the toolbar for a new selection", async () => {
      await openPreview();
      mockCropImage.mockRejectedValueOnce(new Error("crop failed"));
      drag(root().firstElementChild);
      expect(props().imageBlob).toBeNull();
      expect(props().sourceBusy).toBe(true);
      await cancel();
      expect(props().sourceBusy).toBe(false);
      expect(props().initialAutoTranslate).toBe(false);
      expect(alertSpy).toHaveBeenCalledWith("crop failed");
      await expectNewSource();
    });
  });

  test("initializes without mounting container until openBox is called", () => {
    let manager;
    act(() => {
      manager = new ImageTranslateManager({
        setting: { uiLang: "zh" },
        rule: {},
        isIframe: false,
      });
    });

    expect(document.getElementById(APP_CONSTS.imageBoxID)).toBeNull();

    act(() => {
      manager.openBox({ blob: new Blob(["test"]), autoTranslate: true });
    });

    const host = document.getElementById(APP_CONSTS.imageBoxID);
    expect(host).not.toBeNull();
    expect(host.shadowRoot).not.toBeNull();

    act(() => {
      manager.closeBox();
    });

    // 弹框关闭后宿主仍在，等待下次打开或 destroy
    expect(document.getElementById(APP_CONSTS.imageBoxID)).not.toBeNull();

    act(() => {
      manager.destroy();
    });

    expect(document.getElementById(APP_CONSTS.imageBoxID)).toBeNull();
  });

  test("startScreenshot starts screenshot overlay and opens box upon completion", async () => {
    let manager;
    act(() => {
      manager = new ImageTranslateManager({
        setting: { uiLang: "zh" },
        rule: {},
        isIframe: false,
      });
    });

    await act(async () => {
      return manager.startScreenshot();
    });

    // 截图完成回调会触发 openBox
    expect(document.getElementById(APP_CONSTS.imageBoxID)).not.toBeNull();

    act(() => {
      manager.destroy();
    });
  });

  test("does not initialize overlays or listen to messages in iframes", async () => {
    let manager;
    act(() => {
      manager = new ImageTranslateManager({
        setting: { uiLang: "zh" },
        rule: {},
        isIframe: true,
      });
    });

    expect(mockAddListener).not.toHaveBeenCalled();

    await act(async () => {
      return manager.startScreenshot();
    });

    expect(document.getElementById(APP_CONSTS.imageBoxID)).toBeNull();

    act(() => {
      manager.destroy();
    });
  });
});
