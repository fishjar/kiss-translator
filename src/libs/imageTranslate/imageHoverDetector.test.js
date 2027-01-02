/* eslint-disable testing-library/no-unnecessary-act -- Tests drive native overlay events. */
import { act } from "react";
import { BUILTIN_RULES } from "../../config/rules";
import { ImageHoverDetector } from "./imageHoverDetector";
import { readImageAsBlob } from "./imageReader";
import { downloadImageBlob } from "./downloadImage";

jest.mock("./imageReader", () => ({ readImageAsBlob: jest.fn() }));
jest.mock("./downloadImage", () => ({ downloadImageBlob: jest.fn() }));
jest.mock("../msg", () => ({ sendBgMsg: jest.fn() }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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

  test("mounts only for an eligible hover and observes removal only while active", async () => {
    act(() => detector.destroy());
    const root = () => document.querySelector(".kt-image-hover-root");
    const observe = jest.spyOn(MutationObserver.prototype, "observe");
    const disconnect = jest.spyOn(MutationObserver.prototype, "disconnect");
    try {
      detector = new ImageHoverDetector({ setting: {}, rule: {}, onOpenBox });
      image.className = "avatar";
      act(() => detector.resume(image));
      expect(root()).toBeNull();
      expect(observe).not.toHaveBeenCalled();

      image.className = "";
      act(() =>
        image.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
      );
      const host = root();
      expect(host).not.toBeNull();
      expect(download()).not.toBeNull();
      expect(observe).toHaveBeenCalledTimes(1);
      disconnect.mockClear();
      await act(async () => image.remove());
      expect(download()).toBeNull();
      expect(disconnect).toHaveBeenCalled();

      document.body.appendChild(image);
      act(() => detector.resume(image));
      expect(root()).toBe(host);
      expect(download()).not.toBeNull();
      expect(observe).toHaveBeenCalledTimes(2);
    } finally {
      observe.mockRestore();
      disconnect.mockRestore();
    }
  });

  test("a late resume cannot mount controls after teardown", () => {
    act(() => detector.destroy());
    act(() => detector.resume(image));
    expect(document.querySelector(".kt-image-hover-root")).toBeNull();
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
