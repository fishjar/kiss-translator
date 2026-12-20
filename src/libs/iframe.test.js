import { sendIframeMsg } from "./iframe";
import { MSG_TRANS_TOGGLE } from "../config";

describe("sendIframeMsg", () => {
  const originalFramesDescriptor = Object.getOwnPropertyDescriptor(
    window,
    "frames"
  );

  afterEach(() => {
    if (originalFramesDescriptor) {
      Object.defineProperty(window, "frames", originalFramesDescriptor);
    }
    document.body.innerHTML = "";
  });

  test("posts messages to every entry in window.frames, including frames outside light DOM queries", () => {
    const lightFrame = { postMessage: jest.fn() };
    const shadowFrame = { postMessage: jest.fn() };
    Object.defineProperty(window, "frames", {
      configurable: true,
      value: [lightFrame, shadowFrame],
    });

    // 模拟 Shadow DOM 内嵌 iframe（如 readest.com 的 foliate-js）无法被 querySelectorAll 命中。
    expect(document.querySelectorAll("iframe")).toHaveLength(0);

    sendIframeMsg(MSG_TRANS_TOGGLE, { enabled: true });

    expect(lightFrame.postMessage).toHaveBeenCalledWith(
      { action: MSG_TRANS_TOGGLE, args: { enabled: true } },
      "*"
    );
    expect(shadowFrame.postMessage).toHaveBeenCalledWith(
      { action: MSG_TRANS_TOGGLE, args: { enabled: true } },
      "*"
    );
  });

  test("continues broadcasting when a frame is unavailable or throws", () => {
    const throwingFrame = {
      postMessage: jest.fn(() => {
        throw new Error("detached frame");
      }),
    };
    const healthyFrame = { postMessage: jest.fn() };
    Object.defineProperty(window, "frames", {
      configurable: true,
      value: [null, throwingFrame, healthyFrame],
    });

    expect(() => sendIframeMsg(MSG_TRANS_TOGGLE)).not.toThrow();
    expect(throwingFrame.postMessage).toHaveBeenCalledTimes(1);
    expect(healthyFrame.postMessage).toHaveBeenCalledWith(
      { action: MSG_TRANS_TOGGLE, args: undefined },
      "*"
    );
  });

  test("handles pages with no child frames", () => {
    Object.defineProperty(window, "frames", {
      configurable: true,
      value: [],
    });

    expect(() => sendIframeMsg(MSG_TRANS_TOGGLE)).not.toThrow();
  });
});
