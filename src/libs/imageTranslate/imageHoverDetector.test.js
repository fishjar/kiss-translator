/* eslint-disable testing-library/no-unnecessary-act -- Tests drive native overlay events. */
import { act } from "react";
import { BUILTIN_RULES } from "../../config/rules";
import { ImageHoverDetector } from "./imageHoverDetector";
import { readImageAsBlob } from "./imageReader";
import { downloadImageBlob } from "./downloadImage";
import { sendBgMsg } from "../msg";
import { renderTranslatedCanvas } from "./synthesize";

jest.mock("./imageReader", () => ({
  readImageAsBlob: jest.fn(),
  blobToDataUrl: async () => "data:image/png;base64,test",
}));
jest.mock("./synthesize", () => ({ renderTranslatedCanvas: jest.fn() }));
jest.mock("./downloadImage", () => ({ downloadImageBlob: jest.fn() }));
jest.mock("../msg", () => ({ sendBgMsg: jest.fn() }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.crypto = require("crypto").webcrypto;

describe("page image hover", () => {
  let detector;
  let image;
  let onOpenBox;
  const download = () => document.querySelector(".kt-image-dual-btn--download");

  beforeEach(() => {
    image = document.createElement("img");
    image.src = "https://example.com/source.png";
    Object.defineProperty(image, "complete", { value: true });
    Object.defineProperty(image, "naturalWidth", { value: 4096 });
    Object.defineProperty(image, "naturalHeight", { value: 3072 });
    image.getBoundingClientRect = () => ({
      top: 100,
      bottom: 400,
      left: 100,
      right: 500,
      width: 400,
      height: 300,
    });
    document.body.appendChild(image);
    onOpenBox = jest.fn();
    detector = new ImageHoverDetector({ setting: {}, rule: {}, onOpenBox });
    readImageAsBlob.mockResolvedValue({
      blob: new Blob(["png"], { type: "image/png" }),
    });
  });

  afterEach(() => {
    act(() => detector.destroy());
    image.remove();
  });

  describe("inline translation", () => {
    const translate = () =>
      document.querySelector(".kt-image-dual-btn--translate");
    const click = () => act(async () => translate().click());
    const scene = { fromLang: "auto", toLang: "ja" };
    const poly = [
      [0, 0],
      [100, 0],
      [100, 30],
      [0, 30],
    ];
    const result = {
      items: [{ original: "Hello", translation: "こんにちは", poly }],
    };
    const layer = () => document.querySelector(".kt-inline-image");
    let canvas;
    const originalCreate = URL.createObjectURL;

    beforeEach(() => {
      URL.createObjectURL = jest.fn(() => {
        throw new Error("blob: not allowed");
      });
      canvas = document.createElement("canvas");
      image.getClientRects = () => [image.getBoundingClientRect()];
      readImageAsBlob.mockResolvedValue({
        blob: new Blob(["original"]),
        width: 4096,
      });
      sendBgMsg.mockResolvedValue({ success: true, result });
      renderTranslatedCanvas.mockResolvedValue(canvas);
      act(() => {
        detector.updateConfig({ imageTranslateSetting: scene }, {});
        detector.resume(image);
      });
    });

    afterEach(() => {
      act(() => detector.updateConfig({}, { imageTransOpen: "false" }));
      URL.createObjectURL = originalCreate;
    });

    test("paints in place with the configured language, preserves responsive sources and restores on repeat", async () => {
      image.srcset = "large.png 2x";
      image.style.setProperty("content", "normal", "important");
      await click();
      expect(onOpenBox).not.toHaveBeenCalled();
      expect(sendBgMsg).toHaveBeenCalledWith(
        "image_translate_execute",
        expect.objectContaining({ action: "inline", scene })
      );
      expect(renderTranslatedCanvas).toHaveBeenCalledWith(
        expect.any(Blob),
        [{ source: "Hello", target: "こんにちは", poly }],
        { preservePolygons: [], signal: expect.any(AbortSignal) }
      );
      expect(layer()).not.toBeNull();
      expect(layer().style.pointerEvents).toBe("none");
      expect(layer().shadowRoot).toBeNull();
      expect(canvas.isConnected).toBe(true);
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      expect(image.src).toBe("https://example.com/source.png");
      expect(image.srcset).toBe("large.png 2x");
      act(() => {
        detector.suspend();
        detector.resume(image);
      });
      expect(translate().title).toBe("恢复原图");
      await click();
      expect(image.style.content).toBe("normal");
      expect(image.style.getPropertyPriority("content")).toBe("important");
      expect(layer()).toBeNull();
      expect(canvas.width).toBe(0);
      expect(image.style.opacity).toBe("");
      expect(sendBgMsg).toHaveBeenCalledTimes(1);
    });

    test("does not count blank OCR rows as missing translations and keeps the original styles", async () => {
      image.style.setProperty("opacity", "0.8", "important");
      image.style.objectFit = "cover";
      image.style.borderRadius = "12px";
      sendBgMsg.mockResolvedValueOnce({
        success: true,
        result: {
          items: [...result.items, { original: "   ", translation: "" }],
        },
      });
      await click();
      expect(document.body.textContent).not.toContain("部分文字");
      expect(layer().style.opacity).toBe("0.8");
      expect(layer().style.objectFit).toBe("cover");
      expect(layer().style.borderRadius).toBe("12px");
      await click();
      expect(image.style.opacity).toBe("0.8");
      expect(image.style.getPropertyPriority("opacity")).toBe("important");
    });

    test("tracks CSS-only movement while visible and stops on restore", async () => {
      const css = document.createElement("style");
      css.textContent = `
        .slide img { transform: translateX(80px) scale(1.2) }
        .hidden-slide img { visibility: hidden }
      `;
      document.head.appendChild(css);
      const original = window.IntersectionObserver;
      let notify, paint;
      const disconnect = jest.fn();
      window.IntersectionObserver = class {
        constructor(callback) {
          notify = (isIntersecting) => callback([{ isIntersecting }]);
        }
        observe() {}
        disconnect = disconnect;
      };
      const request = jest
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation((callback) => {
          paint = callback;
          return 123;
        });
      const cancel = jest.spyOn(window, "cancelAnimationFrame");
      try {
        await click();
        // 仅修改祖先选择器，不触发 img 属性变化、尺寸变化或滚动。
        document.body.classList.add("slide");
        paint();
        expect(layer().style.transform).toBe("translateX(80px) scale(1.2)");
        const write = jest.spyOn(layer().style, "setProperty");
        paint();
        expect(write).not.toHaveBeenCalled();
        write.mockRestore();
        document.body.classList.add("hidden-slide");
        paint();
        expect(layer().style.visibility).toBe("hidden");
        notify(false);
        expect(cancel).toHaveBeenCalledWith(123);
        expect(layer().style.display).toBe("none");
        // 滚动或页面插入无关节点时，不再对已移出视口的译图强制测量布局。
        const measure = jest.spyOn(image, "getClientRects");
        await act(async () => {
          window.dispatchEvent(new Event("scroll"));
          document.body.appendChild(document.createElement("hr")).remove();
        });
        expect(measure).not.toHaveBeenCalled();
        measure.mockRestore();
        request.mockClear();
        document.body.classList.remove("hidden-slide");
        notify(true);
        expect(layer().style.display).toBe("block");
        expect(layer().style.visibility).not.toBe("hidden");
        expect(request).toHaveBeenCalledTimes(1);
        document.body.classList.remove("slide");
        paint();
        expect(layer().style.transform).toBe("");
        await click();
        expect(disconnect).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledTimes(2);
        request.mockClear();
        notify(true);
        expect(request).not.toHaveBeenCalled();
      } finally {
        request.mockRestore();
        cancel.mockRestore();
        if (original) window.IntersectionObserver = original;
        else delete window.IntersectionObserver;
        document.body.classList.remove("slide", "hidden-slide");
        css.remove();
      }
    });

    test("follows layout shifts that change no image attributes or dimensions", async () => {
      let x = 30,
        y = 10;
      Object.defineProperties(image, {
        offsetLeft: { get: () => x },
        offsetTop: { get: () => y },
      });
      await click();
      expect(layer().style.left).toBe("30px");
      expect(layer().style.top).toBe("10px");
      x = 100;
      y = 80;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(layer().style.left).toBe("100px");
      expect(layer().style.top).toBe("80px");
      expect(sendBgMsg).toHaveBeenCalledTimes(1);
    });

    test.each([
      ["row", "left", "offsetLeft", "scrollLeft", 140],
      ["row-reverse", "left", "offsetLeft", "scrollLeft", -140],
      ["column", "top", "offsetTop", "scrollTop", 120],
    ])(
      "tracks flex %s reordering and scroll snapping without a resize",
      async (direction, axis, offset, scroll, delta) => {
        const flex = document.createElement("div");
        const sibling = document.createElement("div");
        flex.style.cssText = `display:flex;flex-direction:${direction};overflow:auto`;
        document.body.appendChild(flex);
        flex.append(sibling, image);
        // jsdom 不排版。模拟前一项重排后浏览器给出的布局偏移，定位祖先始终不变。
        Object.defineProperties(image, {
          offsetParent: { value: document.body },
          [offset]: {
            get: () =>
              200 +
              (sibling.style.order === "-1" && !sibling.hidden ? delta : 0),
          },
        });
        const paint = () =>
          new Promise((resolve) => requestAnimationFrame(resolve));
        try {
          await click();
          Object.defineProperty(layer(), "offsetParent", {
            value: document.body,
          });
          await paint();
          expect(layer().style[axis]).toBe("200px");
          sibling.style.order = "-1";
          await paint();
          expect(layer().style[axis]).toBe(`${200 + delta}px`);
          // scroll-snap 会在重排后滚回原图。绝对定位的覆层不随静态容器滚动。
          flex[scroll] = delta;
          await paint();
          expect(layer().style[axis]).toBe("200px");
          sibling.hidden = true;
          await paint();
          expect(layer().style[axis]).toBe(`${200 - delta}px`);
          expect(sendBgMsg).toHaveBeenCalledTimes(1);
        } finally {
          await click();
          flex.remove();
        }
      }
    );

    test.each(["td", "th"])(
      "aligns a translated image in a static %s with a different offset parent",
      async (tag) => {
        const table = document.createElement("table");
        const cell = document.createElement(tag);
        document.body.appendChild(table);
        table.insertRow().appendChild(cell);
        cell.appendChild(image);
        // jsdom 没有排版引擎。模拟静态表格的两级偏移和边框，外层缩放 50%。
        const layout = (element, parent, x, y, border) => {
          Object.defineProperties(element, {
            offsetParent: { value: parent },
            offsetLeft: { value: x },
            offsetTop: { value: y },
            clientLeft: { value: border },
            clientTop: { value: border },
          });
        };
        layout(image, cell, 18, 12, 0);
        layout(cell, table, 89, 8, 4);
        layout(table, null, 183, 49, 7);
        image.style.transform = "translateX(80px)";
        image.getBoundingClientRect = () => ({
          left: (301 + 80) / 2,
          top: 80 / 2,
          width: 200,
          height: 150,
        });
        const rect = jest
          .spyOn(HTMLSpanElement.prototype, "getBoundingClientRect")
          .mockImplementation(function () {
            return {
              left: (parseFloat(this.style.left) + 80) / 2,
              top: parseFloat(this.style.top) / 2,
            };
          });
        try {
          await click();
          expect(layer().style.left).toBe("301px");
          expect(layer().style.top).toBe("80px");
          expect(layer().style.transform).toBe("translateX(80px)");
          await click();
          expect(image.style.opacity).toBe("");
        } finally {
          rect.mockRestore();
          table.remove();
        }
      }
    );

    test("observes a direct shadow child without passing null and preserves a single border", async () => {
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = host.attachShadow({ mode: "open" });
      root.appendChild(image);
      // jsdom 不会从 border-left 反推四边的计算值。
      image.style.borderWidth = "0px 0px 0px 12px";
      image.style.borderStyle = "none none none solid";
      image.style.borderColor = "transparent transparent transparent red";
      const original = window.ResizeObserver;
      const observe = jest.fn();
      window.ResizeObserver = class {
        observe = observe;
        disconnect() {}
      };
      try {
        await click();
        const preview = root.querySelector(".kt-inline-image");
        expect(observe).toHaveBeenCalledWith(image);
        expect(observe).not.toHaveBeenCalledWith(null);
        expect(preview.style.borderLeftWidth).toBe("12px");
        expect(preview.style.borderLeftStyle).toBe("solid");
        expect(preview.style.borderLeftColor).toBe("red");
        await click();
        expect(image.style.opacity).toBe("");
      } finally {
        if (original) window.ResizeObserver = original;
        else delete window.ResizeObserver;
        host.remove();
      }
    });

    test("clears the hidden state if a site removes the overlay", async () => {
      await click();
      await act(async () => layer().remove());
      expect(image.style.opacity).toBe("");
      expect(canvas.width).toBe(0);
    });

    test("passes only the user's selection and protects excluded polygons", async () => {
      const regions = [
        { order: 0, enabled: true },
        { order: 1, enabled: false, polygon: poly },
      ];
      act(() => detector.setLayoutState("active", regions));
      await click();
      expect(sendBgMsg.mock.calls[0][1].selectedRegions).toEqual(regions);
      expect(renderTranslatedCanvas.mock.calls[0][2].preservePolygons).toEqual([
        poly,
      ]);
      expect(document.querySelector(".kt-image-layout-overlay")).toBeNull();
    });

    test("a carousel reusing the same node cannot send the previous slide's selection", async () => {
      act(() =>
        detector.setLayoutState("active", [{ enabled: true, polygon: poly }])
      );
      await act(async () => {
        image.src = "replacement.png";
        window.dispatchEvent(new Event("scroll"));
      });
      expect(document.querySelector(".kt-image-layout-overlay")).toBeNull();
      await click();
      expect(sendBgMsg.mock.calls[0][1].selectedRegions).toBeUndefined();
    });

    test("a source change after mouseout keeps the scheduled toolbar dismissal", async () => {
      jest.useFakeTimers();
      try {
        await act(async () => {
          image.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
          image.src = "next.png";
        });
        act(() => jest.advanceTimersByTime(350));
        expect(translate()).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    test("never translates the whole image for an empty selection", async () => {
      act(() =>
        detector.setLayoutState("active", [{ enabled: false, polygon: poly }])
      );
      await click();
      expect(readImageAsBlob).not.toHaveBeenCalled();
      expect(sendBgMsg).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain("请至少选择一个区域");
    });

    test("preserves failed rows and restores transparent hover targets without undoing site edits", async () => {
      image.style.setProperty("--kt-image-hover", "1");
      image.style.opacity = "0";
      const failed = [
        [5, 30],
        [70, 30],
        [70, 50],
        [5, 50],
      ];
      sendBgMsg.mockResolvedValueOnce({
        success: true,
        result: {
          items: [
            ...result.items,
            { original: "Failed", error: "timeout", poly: failed },
          ],
        },
      });
      await click();
      expect(renderTranslatedCanvas.mock.calls[0][2].preservePolygons).toEqual([
        failed,
      ]);
      expect(layer().style.opacity).toBe("1");
      expect(document.querySelector(".MuiAlert-filledWarning")).not.toBeNull();
      expect(document.body.textContent).toContain("部分文字");
      image.style.content = "normal";
      image.style.opacity = "0.7";
      await click();
      expect(image.style.content).toBe("normal");
      expect(image.style.opacity).toBe("0.7");
    });

    test("ignores unfinished work after suspension and reports a render failure without hiding the original", async () => {
      let finish;
      readImageAsBlob.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      await click();
      act(() => detector.suspend());
      await act(async () => finish({ blob: new Blob(["stale"]) }));
      expect(sendBgMsg).not.toHaveBeenCalled();
      act(() => detector.resume(image));
      renderTranslatedCanvas.mockRejectedValueOnce(new Error("decode failed"));
      await click();
      expect(image.style.content).toBe("");
      expect(layer()).toBeNull();
      expect(document.body.textContent).toContain("decode failed");
    });

    test("cancels and discards late translations", async () => {
      let finish;
      sendBgMsg.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      await click();
      expect(translate().title).toBe("取消");
      const { taskId } = sendBgMsg.mock.calls[0][1];
      await click();
      expect(sendBgMsg).toHaveBeenLastCalledWith("image_translate_cancel", {
        taskId,
      });
      await act(async () => finish({ success: true, result }));
      expect(renderTranslatedCanvas).not.toHaveBeenCalled();
      expect(image.style.content).toBe("");
    });

    test.each(["src", "disconnect", "disable", "scene"])(
      "releases the translated image on %s change",
      async (change) => {
        await click();
        await act(async () => {
          if (change === "src") image.src = "replacement.png";
          if (change === "disconnect") image.remove();
          if (change === "disable")
            detector.updateConfig({}, { imageTransOpen: "false" });
          if (change === "scene")
            detector.updateConfig(
              { imageTranslateSetting: { toLang: "ko" } },
              {}
            );
        });
        expect(layer()).toBeNull();
        expect(image.style.content).toBe("");
      }
    );

    test.each(["cancel", "src"])(
      "stops pending composition on %s",
      async (action) => {
        let finish;
        renderTranslatedCanvas.mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve;
          })
        );
        await click();
        const { signal } = renderTranslatedCanvas.mock.calls[0][2];
        expect(signal.aborted).toBe(false);
        if (action === "cancel") await click();
        else
          await act(async () => {
            image.src = "replacement.png";
          });
        expect(signal.aborted).toBe(true);
        await act(async () => finish(canvas));
        expect(canvas.width).toBe(0);
        expect(image.style.content).toBe("");
        expect(layer()).toBeNull();
      }
    );

    test("leaves a text-only result untouched and allows retry without opening the panel", async () => {
      sendBgMsg.mockResolvedValueOnce({
        success: true,
        result: { items: [{ original: "Hello", regionPoly: poly }] },
      });
      await click();
      expect(document.body.textContent).toContain("OCR");
      expect(renderTranslatedCanvas).not.toHaveBeenCalled();
      expect(onOpenBox).not.toHaveBeenCalled();
      expect(image.style.content).toBe("");
      await click();
      expect(layer()).not.toBeNull();
      expect(layer().style.pointerEvents).toBe("none");
      expect(layer().shadowRoot).toBeNull();
      expect(canvas.isConnected).toBe(true);
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    });
  });

  test("downloads unscaled image pixels without opening translation", async () => {
    act(() => detector.resume(image));
    await act(async () => download().click());
    expect(readImageAsBlob).toHaveBeenCalledWith(image, { maxEdge: Infinity });
    expect(downloadImageBlob).toHaveBeenCalledWith(expect.any(Blob));
    expect(onOpenBox).not.toHaveBeenCalled();
  });

  test.each(["hide", "source change"])(
    "discards an old result after %s",
    async (change) => {
      act(() => detector.resume(image));
      let finish;
      readImageAsBlob.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      act(() => download().click());
      act(() => {
        if (change === "hide") detector.suspend();
        else image.src = "https://example.com/replacement.png";
      });
      await act(async () => finish({ blob: new Blob(["stale"]) }));
      expect(downloadImageBlob).not.toHaveBeenCalled();
    }
  );

  test.each([
    ["tweetPhoto", true],
    ["card.layoutLarge.media", true],
    ["unrelated", false],
  ])(
    "preserves transparent image rendering and hover eligibility in %s",
    (testId, eligible) => {
      const card = document.createElement("div");
      card.dataset.testid = testId;
      const style = document.createElement("style");
      const rule = BUILTIN_RULES.find(({ pattern }) =>
        pattern.includes("https://x.com/")
      );
      style.textContent = `img { opacity: 0; } ${rule.injectCss || ""}`;
      document.head.appendChild(style);
      document.body.appendChild(card);
      card.appendChild(image);
      try {
        act(() =>
          image.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
        );
        expect(getComputedStyle(image).opacity).toBe("0");
        expect(Boolean(download())).toBe(eligible);
      } finally {
        style.remove();
        card.replaceWith(image);
      }
    }
  );
});
