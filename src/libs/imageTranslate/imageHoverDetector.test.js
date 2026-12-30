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
        { preservePolygons: [] }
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

    test("rejects stale results if the source changes during composition", async () => {
      let finish;
      renderTranslatedCanvas.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      await click();
      await act(async () => {
        image.src = "replacement.png";
        finish(canvas);
      });
      expect(image.style.content).toBe("");
      expect(layer()).toBeNull();
    });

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
