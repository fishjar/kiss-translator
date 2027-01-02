import { getWordsWithDefault, saveEdit } from "../libs/storage.js";
import { BilingualSubtitleManager } from "./BilingualSubtitleManager";
import { apiTranslate, apiMicrosoftDict } from "../apis/index.js";

jest.mock("../apis/index.js", () => ({
  apiTranslate: jest.fn(),
  apiMicrosoftDict: jest.fn(),
}));

jest.mock("../libs/storage.js", () => ({
  getWordsWithDefault: jest.fn().mockResolvedValue({}),
  saveEdit: jest.fn(async (_key, update) => ({
    value: update({}),
    changed: true,
  })),
}));

jest.mock("../libs/log.js", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      LogLevel: {
        INFO: { value: "info" },
      },
      logger: {
        info: jest.fn(),
        warn: jest.fn(),
      },
    }))()
  )
);

/**
 * 创建一个可由测试主动 resolve/reject 的 Promise。
 *
 * @returns {{promise: Promise<unknown>, resolve: Function, reject: Function}} 可控 Promise。
 */
function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

/**
 * 构造 YouTube 播放器附近的最小 DOM 结构。
 *
 * @returns {HTMLVideoElement} 测试用 video 节点。
 */
function createVideoElement({ playerHeight = 400 } = {}) {
  document.body.innerHTML = "";
  const outer = document.createElement("div");
  outer.className = "html5-video-player ytp-autohide";
  const inner = document.createElement("div");
  const video = document.createElement("video");
  const controlBar = document.createElement("div");
  controlBar.className = "ytp-left-controls";
  controlBar.style.height = "40px";

  Object.defineProperty(video, "currentTime", {
    value: 0,
    writable: true,
  });
  Object.defineProperty(outer, "clientHeight", {
    value: playerHeight,
    configurable: true,
  });

  inner.appendChild(video);
  outer.appendChild(inner);
  outer.appendChild(controlBar);
  document.body.appendChild(outer);
  return video;
}

const subtitle = {
  start: 0,
  end: 1000,
  text: "hello world",
  translation: "",
};

const setting = {
  fromLang: "en",
  toLang: "zh-CN",
  apiSetting: {
    apiSlug: "openai",
    apiType: "OpenAI",
    useStream: true,
  },
  docInfo: {},
  preTrans: 90,
  throttleTrans: 0,
  windowStyle: "",
  originStyle: "",
  translationStyle: "",
  isBilingual: true,
  blurTranslation: false,
  hoverLookupMode: "off",
  enhanceMode: "off",
};

function getCaptionLines() {
  return Array.from(document.querySelectorAll(".kiss-caption-window p")).map(
    (node) => node.textContent
  );
}

function getCaptionBottom() {
  return parseFloat(document.querySelector(".kiss-caption-paper").style.bottom);
}

function setControlBarVisible(videoEl, isVisible) {
  const player = videoEl.closest(".html5-video-player");
  player.classList.toggle("ytp-autohide", !isVisible);
}

async function waitForMutationObserver() {
  await Promise.resolve();
}

describe("BilingualSubtitleManager", () => {
  test("ASR-managed captions render originals and updates without invoking page translation", async () => {
    apiTranslate.mockClear();
    const videoEl = createVideoElement();
    const captions = [{ ...subtitle, translation: "" }];
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: captions,
      setting: { ...setting, managedTranslations: true },
    });
    manager.start();
    videoEl.dispatchEvent(new Event("timeupdate"));
    await Promise.resolve();
    expect(apiTranslate).not.toHaveBeenCalled();
    captions[0].translation = "识别后的译文";
    manager.appendSubtitles(captions);
    expect(getCaptionLines()).toContain("识别后的译文");
    manager.destroy();
  });
  beforeEach(() => {
    apiTranslate.mockReset();
  });

  test("renders original subtitle before translation by default", () => {
    const videoEl = createVideoElement();
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting,
    });

    manager.start();

    expect(getCaptionLines()).toEqual(["hello world", "你好世界"]);
    manager.destroy();
  });

  test("renders hover lookup word spans when enabled", () => {
    const videoEl = createVideoElement();
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting: { ...setting, hoverLookupMode: "on" },
    });

    manager.start();

    expect(
      Array.from(document.querySelectorAll(".kiss-subtitle-word")).map(
        (node) => node.textContent
      )
    ).toEqual(["hello", "world"]);
    const lines = Array.from(
      document.querySelectorAll(".kiss-caption-window p")
    );
    expect(lines[0].dataset.kissLine).toBe("origin");
    expect(lines[0].dir).toBe("auto");
    expect(lines[0].style.unicodeBidi).toBe("plaintext");
    expect(lines[1].dataset.kissLine).toBe("translation");
    expect(lines[1].dir).toBe("auto");
    expect(lines[1].style.unicodeBidi).toBe("plaintext");
    manager.destroy();
  });

  test("renders translation before original when display order is translation first", () => {
    const videoEl = createVideoElement();
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting: { ...setting, displayOrder: "translation-first" },
    });

    manager.start();

    expect(getCaptionLines()).toEqual(["你好世界", "hello world"]);
    manager.destroy();
  });

  test("renders only translation when bilingual display is disabled", () => {
    const videoEl = createVideoElement();
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting: {
        ...setting,
        isBilingual: false,
        displayOrder: "translation-first",
      },
    });

    manager.start();

    expect(getCaptionLines()).toEqual(["你好世界"]);
    manager.destroy();
  });

  test.each([
    [undefined, "\\(\\dot{x}_1\\) 是速度"],
    [false, "\\(\\dot{x}_1\\) 是速度"],
    [true, "ẋ₁ 是速度"],
  ])("renders LaTeX with parseLatex %p as %p", async (parseLatex, expected) => {
    const deferred = createDeferred();
    apiTranslate.mockReturnValue(deferred.promise);

    const videoEl = createVideoElement();
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle }],
      setting: parseLatex === undefined ? setting : { ...setting, parseLatex },
    });
    manager.onSubtitleUpdate = jest.fn();

    manager.start();
    await Promise.resolve();

    deferred.resolve({ trText: "\\(\\dot{x}_1\\) 是速度" });
    await deferred.promise;
    await Promise.resolve();

    expect(manager.onSubtitleUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ translation: expected })
    );

    manager.destroy();
  });

  test.each(["success", "failure", "cancel"])(
    "only a successful final response publishes a persistable translation: %s",
    async (outcome) => {
      const deferred = createDeferred();
      const onTranslationComplete = jest.fn();
      apiTranslate.mockImplementation(({ onStreamChunk }) => {
        onStreamChunk({ text: "unfinished" });
        return deferred.promise;
      });
      const manager = new BilingualSubtitleManager({
        videoEl: createVideoElement(),
        formattedSubtitles: [{ ...subtitle }],
        setting: { ...setting, onTranslationComplete },
      });
      manager.start();
      await Promise.resolve();
      expect(onTranslationComplete).not.toHaveBeenCalled();
      if (outcome === "cancel") manager.destroy();
      if (outcome === "failure") deferred.reject(new Error("failed"));
      else deferred.resolve({ trText: "final result" });
      await deferred.promise.catch(() => {});
      await Promise.resolve();
      if (outcome === "success")
        expect(onTranslationComplete).toHaveBeenCalledWith({
          ...subtitle,
          translation: "final result",
        });
      else expect(onTranslationComplete).not.toHaveBeenCalled();
      manager.destroy();
    }
  );

  test("replaced source cues discard late stream and final responses", async () => {
    const deferred = createDeferred();
    let stream;
    apiTranslate.mockImplementation(({ onStreamChunk }) => {
      stream = onStreamChunk;
      return deferred.promise;
    });
    const onTranslationComplete = jest.fn();
    const cues = [{ ...subtitle }];
    const manager = new BilingualSubtitleManager({
      videoEl: createVideoElement(),
      formattedSubtitles: cues,
      setting: { ...setting, onTranslationComplete },
    });
    manager.onSubtitleUpdate = jest.fn();
    manager.start();
    cues.splice(0, 1, {
      ...subtitle,
      text: "different source",
      translation: "new translation",
    });
    stream({ text: "stale stream" });
    deferred.resolve({ trText: "stale final" });
    await deferred.promise;
    await Promise.resolve();
    expect(manager.onSubtitleUpdate).not.toHaveBeenCalled();
    expect(onTranslationComplete).not.toHaveBeenCalled();
    expect(cues[0].translation).toBe("new translation");
    manager.destroy();
  });

  test("missing translations wait for the runtime context before making a request", async () => {
    const context = createDeferred();
    const beforeTranslate = jest.fn(() => context.promise);
    apiTranslate.mockResolvedValue({ trText: "final result" });
    const manager = new BilingualSubtitleManager({
      videoEl: createVideoElement(),
      formattedSubtitles: [{ ...subtitle }],
      setting: { ...setting, beforeTranslate },
    });
    manager.start();
    expect(beforeTranslate).toHaveBeenCalledTimes(1);
    expect(apiTranslate).not.toHaveBeenCalled();
    context.resolve();
    await context.promise;
    await Promise.resolve();
    expect(apiTranslate).toHaveBeenCalledTimes(1);
    manager.destroy();
  });

  test("updates current subtitle and list callback with streaming translation chunk", async () => {
    const deferred = createDeferred();
    apiTranslate.mockImplementation(({ onStreamChunk }) => {
      // 单句翻译流式 chunk 到达时，应立即刷新当前字幕和侧边栏更新事件。
      onStreamChunk({ text: "部分译文", isComplete: false });
      return deferred.promise;
    });

    const videoEl = createVideoElement();
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle }],
      setting,
    });
    manager.onSubtitleUpdate = jest.fn();

    manager.start();
    await Promise.resolve();

    expect(
      document.querySelector(".kiss-caption-window").textContent
    ).toContain("部分译文");
    expect(manager.onSubtitleUpdate).toHaveBeenCalledWith({
      start: 0,
      end: 1000,
      text: "hello world",
      translation: "部分译文",
    });

    deferred.resolve({ trText: "最终译文" });
    await deferred.promise;
    await Promise.resolve();

    expect(
      document.querySelector(".kiss-caption-window").textContent
    ).toContain("最终译文");

    manager.destroy();
  });

  test("selected subtitle failure never invokes the leftover fallback service", async () => {
    const primary = { apiSlug: "primary", apiType: "Microsoft" };
    apiTranslate.mockRejectedValue(new Error("selected failed"));
    const failedSubtitle = { ...subtitle, translation: "[Translation failed]" };
    const manager = new BilingualSubtitleManager({
      videoEl: createVideoElement(),
      formattedSubtitles: [failedSubtitle],
      setting: {
        ...setting,
        apiSlug: "primary",
        apiSlugs: ["backup"],
        apiSetting: primary,
        transApis: [primary, { ...primary, apiSlug: "backup" }],
      },
    });
    manager.repairChunkTranslations([failedSubtitle]);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(apiTranslate).toHaveBeenCalledTimes(1);
    expect(apiTranslate.mock.calls[0][0].apiSetting.apiSlug).toBe("primary");
    manager.destroy();
  });

  test("repairs failed chunk translations immediately", async () => {
    const deferred = createDeferred();
    apiTranslate.mockReturnValue(deferred.promise);

    const videoEl = createVideoElement();
    const failedSubtitle = {
      ...subtitle,
      translation: "[Translation failed]",
    };
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [failedSubtitle],
      setting,
    });

    manager.repairChunkTranslations([failedSubtitle]);

    expect(apiTranslate).toHaveBeenCalledTimes(1);
    expect(apiTranslate).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "hello world",
        scene: expect.objectContaining({ fromLang: "en", toLang: "zh-CN" }),
        fromLang: "en",
        toLang: "zh-CN",
        apiSetting: expect.objectContaining(setting.apiSetting),
      })
    );

    deferred.resolve({ trText: "修复译文" });
    await deferred.promise;
    manager.destroy();
  });

  test("does not repair untranslated chunk subtitles immediately", () => {
    const videoEl = createVideoElement();
    const untranslatedSubtitle = {
      ...subtitle,
      translation: "",
    };
    const missingTranslationSubtitle = {
      start: 1000,
      end: 2000,
      text: "missing translation",
    };
    const draftSubtitle = {
      ...subtitle,
      start: 2000,
      end: 3000,
      translation: "draft translation",
      _isDraftTranslation: true,
    };
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [
        untranslatedSubtitle,
        missingTranslationSubtitle,
        draftSubtitle,
      ],
      setting,
    });

    manager.repairChunkTranslations([
      untranslatedSubtitle,
      missingTranslationSubtitle,
      draftSubtitle,
    ]);

    expect(apiTranslate).not.toHaveBeenCalled();
    manager.destroy();
  });

  test("streams repaired chunk translations to caption and list callback", async () => {
    const deferred = createDeferred();
    apiTranslate.mockImplementation(({ onStreamChunk }) => {
      onStreamChunk({ text: "补翻中", isComplete: false });
      return deferred.promise;
    });

    const videoEl = createVideoElement();
    const failedSubtitle = {
      ...subtitle,
      translation: "[Translation failed]",
    };
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [failedSubtitle],
      setting,
    });
    manager.onSubtitleUpdate = jest.fn();

    manager.start();
    manager.repairChunkTranslations([failedSubtitle]);
    await Promise.resolve();

    expect(
      document.querySelector(".kiss-caption-window").textContent
    ).toContain("补翻中");
    expect(manager.onSubtitleUpdate).toHaveBeenCalledWith({
      start: 0,
      end: 1000,
      text: "hello world",
      translation: "补翻中",
    });

    deferred.resolve({ trText: "补翻完成" });
    await deferred.promise;
    await Promise.resolve();

    expect(
      document.querySelector(".kiss-caption-window").textContent
    ).toContain("补翻完成");

    manager.destroy();
  });

  test("skips chunk subtitles that are already translating", () => {
    const videoEl = createVideoElement();
    const translatingSubtitle = {
      ...subtitle,
      translation: "[Translation failed]",
      isTranslating: true,
    };
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [translatingSubtitle],
      setting,
    });

    manager.repairChunkTranslations([translatingSubtitle]);

    expect(apiTranslate).not.toHaveBeenCalled();
    manager.destroy();
  });

  test("reports playback lookahead window for lazy AI segmentation", () => {
    const videoEl = createVideoElement();
    const onSubtitleTimeWindow = jest.fn();
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "浣犲ソ涓栫晫" }],
      setting: {
        ...setting,
        preTrans: 45,
        onSubtitleTimeWindow,
      },
    });

    manager.start();
    expect(onSubtitleTimeWindow).toHaveBeenCalledWith({
      currentTimeMs: 0,
      preTrans: 45,
    });

    videoEl.currentTime = 12;
    manager.onTimeUpdate();

    expect(onSubtitleTimeWindow).toHaveBeenLastCalledWith({
      currentTimeMs: 12000,
      preTrans: 45,
    });
    manager.destroy();
  });

  test("floats low captions above visible player controls and sinks back when hidden", async () => {
    const videoEl = createVideoElement({ playerHeight: 400 });
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting,
    });

    manager.start();
    expect(getCaptionBottom()).toBe(20);

    setControlBarVisible(videoEl, true);
    await waitForMutationObserver();
    expect(getCaptionBottom()).toBe(60);

    setControlBarVisible(videoEl, false);
    await waitForMutationObserver();
    expect(getCaptionBottom()).toBe(20);

    manager.destroy();
  });

  test("keeps high captions fixed when player controls toggle", async () => {
    const videoEl = createVideoElement({ playerHeight: 1600 });
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting,
    });

    manager.start();
    expect(getCaptionBottom()).toBe(80);

    setControlBarVisible(videoEl, true);
    await waitForMutationObserver();
    expect(getCaptionBottom()).toBe(80);

    setControlBarVisible(videoEl, false);
    await waitForMutationObserver();
    expect(getCaptionBottom()).toBe(80);

    manager.destroy();
  });

  test("restores a remembered relative position", () => {
    const videoEl = createVideoElement({ playerHeight: 400 });
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting: {
        ...setting,
        rememberPosition: true,
        positionRatio: 0.3,
      },
    });

    manager.start();
    expect(getCaptionBottom()).toBe(120);

    manager.destroy();
  });

  test("falls back to the default position for an invalid saved ratio", () => {
    const videoEl = createVideoElement({ playerHeight: 400 });
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting: {
        ...setting,
        rememberPosition: true,
        positionRatio: 2,
      },
    });

    manager.start();
    expect(getCaptionBottom()).toBe(20);

    manager.destroy();
  });

  test("reapplies a remembered ratio when the player is resized", () => {
    const originalResizeObserver = global.ResizeObserver;
    let resizeCallback;
    const disconnect = jest.fn();
    global.ResizeObserver = class {
      constructor(callback) {
        resizeCallback = callback;
      }
      observe() {}
      disconnect() {
        disconnect();
      }
    };

    const videoEl = createVideoElement({ playerHeight: 400 });
    const player = videoEl.closest(".html5-video-player");
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting: {
        ...setting,
        rememberPosition: true,
        positionRatio: 0.25,
      },
    });

    try {
      manager.start();
      expect(getCaptionBottom()).toBe(100);

      Object.defineProperty(player, "clientHeight", {
        value: 800,
        configurable: true,
      });
      resizeCallback();
      expect(getCaptionBottom()).toBe(200);

      manager.destroy();
      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally {
      global.ResizeObserver = originalResizeObserver;
    }
  });

  test("does not treat a click without movement as a drag position update", () => {
    const videoEl = createVideoElement({ playerHeight: 400 });
    setControlBarVisible(videoEl, true);
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting,
    });

    manager.start();
    const handle = document.querySelector(".kiss-caption-window");

    expect(getCaptionBottom()).toBe(60);

    handle.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, clientY: 100 })
    );
    document.dispatchEvent(new MouseEvent("mouseup", { clientY: 100 }));

    expect(getCaptionBottom()).toBe(60);

    manager.destroy();
  });

  test("treats dragged position as the hidden-controls bottom and floats after drag ends", async () => {
    const onSubtitlePositionChange = jest.fn();
    const videoEl = createVideoElement({ playerHeight: 400 });
    setControlBarVisible(videoEl, true);
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting: { ...setting, onSubtitlePositionChange },
    });

    manager.start();
    const paper = document.querySelector(".kiss-caption-paper");
    const container = document.querySelector(".kiss-caption-container");
    const handle = document.querySelector(".kiss-caption-window");

    Object.defineProperty(container, "clientHeight", {
      value: 400,
      configurable: true,
    });
    Object.defineProperty(paper, "offsetHeight", {
      value: 40,
      configurable: true,
    });
    container.getBoundingClientRect = () => ({ bottom: 400 });
    paper.getBoundingClientRect = () => ({
      bottom: 400 - getCaptionBottom(),
    });

    expect(getCaptionBottom()).toBe(60);

    handle.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, clientY: 100 })
    );
    document.dispatchEvent(new MouseEvent("mousemove", { clientY: 130 }));

    expect(getCaptionBottom()).toBe(30);

    document.dispatchEvent(new MouseEvent("mouseup", { clientY: 130 }));

    expect(getCaptionBottom()).toBe(70);

    setControlBarVisible(videoEl, false);
    await waitForMutationObserver();
    expect(getCaptionBottom()).toBe(30);
    expect(onSubtitlePositionChange).not.toHaveBeenCalled();

    manager.destroy();
  });

  test("persists the dragged base ratio without the visible control offset", () => {
    const onSubtitlePositionChange = jest.fn();
    const videoEl = createVideoElement({ playerHeight: 400 });
    setControlBarVisible(videoEl, true);
    const manager = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: [{ ...subtitle, translation: "你好世界" }],
      setting: {
        ...setting,
        rememberPosition: true,
        positionRatio: 0.05,
        onSubtitlePositionChange,
      },
    });

    manager.start();
    const paper = document.querySelector(".kiss-caption-paper");
    const container = document.querySelector(".kiss-caption-container");
    const handle = document.querySelector(".kiss-caption-window");

    Object.defineProperty(container, "clientHeight", {
      value: 400,
      configurable: true,
    });
    Object.defineProperty(paper, "offsetHeight", {
      value: 40,
      configurable: true,
    });
    container.getBoundingClientRect = () => ({ bottom: 400 });
    paper.getBoundingClientRect = () => ({
      bottom: 400 - getCaptionBottom(),
    });

    handle.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, clientY: 100 })
    );
    document.dispatchEvent(new MouseEvent("mousemove", { clientY: 130 }));
    document.dispatchEvent(new MouseEvent("mouseup", { clientY: 130 }));

    expect(onSubtitlePositionChange).toHaveBeenCalledTimes(1);
    expect(onSubtitlePositionChange).toHaveBeenCalledWith(0.075);
    expect(getCaptionBottom()).toBe(70);

    manager.destroy();
  });
});

describe("lookup panel playback ownership", () => {
  let manager, video, caption, word, paused;
  const point = (node, type, relatedTarget = null) =>
    node.dispatchEvent(new MouseEvent(type, { relatedTarget }));
  const tick = async (ms) => {
    jest.advanceTimersByTime(ms);
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  const setup = (initiallyPaused = false, closeDelay = 2, overrides = {}) => {
    video = createVideoElement();
    paused = initiallyPaused;
    Object.defineProperty(video, "paused", {
      get: () => paused,
      configurable: true,
    });
    video.pause = jest.fn(() => {
      paused = true;
    });
    video.play = jest.fn(() => {
      paused = false;
      video.dispatchEvent(new Event("play"));
      return Promise.resolve();
    });
    manager = new BilingualSubtitleManager({
      videoEl: video,
      formattedSubtitles: [{ ...subtitle, translation: "你好" }],
      setting: {
        ...setting,
        hoverLookupMode: "on",
        hoverLookupCloseDelay: closeDelay,
        ...overrides,
      },
    });
    manager.start();
    caption = document.querySelector(".kiss-caption-window");
    word = caption.querySelector(".kiss-subtitle-word");
  };
  const open = async () => {
    point(caption, "pointerenter");
    point(word, "pointerenter");
    await tick(300);
  };
  const leaveCaption = () => {
    point(word, "pointerleave");
    point(caption, "pointerleave");
  };
  beforeEach(() => {
    jest.useFakeTimers();
    getWordsWithDefault.mockResolvedValue({});
    apiMicrosoftDict.mockResolvedValue({ trs: [{ def: "definition" }] });
    apiTranslate.mockResolvedValue([]);
  });
  afterEach(() => {
    manager?.destroy();
    manager = null;
    jest.useRealTimers();
    document.body.innerHTML = "";
  });

  test.each([true, false])(
    "keeps captions fixed during hover when controls initially visible: %p",
    async (initiallyVisible) => {
      setup(true);
      setControlBarVisible(video, initiallyVisible);
      await waitForMutationObserver();
      const initialBottom = getCaptionBottom();
      point(caption, "pointerenter");

      setControlBarVisible(video, !initiallyVisible);
      await waitForMutationObserver();
      expect(getCaptionBottom()).toBe(initialBottom);

      // Streaming translations also force a position sync when redrawn.
      manager.updateSetting({});
      expect(getCaptionBottom()).toBe(initialBottom);

      point(caption, "pointerleave");
      expect(getCaptionBottom()).toBe(initiallyVisible ? 20 : 60);
      expect(video.play).not.toHaveBeenCalled();
    }
  );

  test("still resizes remembered captions while hovering", async () => {
    const originalResizeObserver = global.ResizeObserver;
    let resize;
    global.ResizeObserver = class {
      constructor(callback) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    };
    try {
      setup(true, 2, { rememberPosition: true, positionRatio: 0.05 });
      setControlBarVisible(video, true);
      await waitForMutationObserver();
      point(caption, "pointerenter");
      setControlBarVisible(video, false);
      await waitForMutationObserver();
      Object.defineProperty(
        video.closest(".html5-video-player"),
        "clientHeight",
        {
          value: 800,
          configurable: true,
        }
      );
      resize();
      expect(getCaptionBottom()).toBe(80);
      point(caption, "pointerleave");
      expect(getCaptionBottom()).toBe(40);
    } finally {
      manager?.destroy();
      manager = null;
      global.ResizeObserver = originalResizeObserver;
    }
  });

  test("preserves dragging and never restores a stale offset after leaving hover", async () => {
    const onSubtitlePositionChange = jest.fn();
    setup(true, 2, {
      rememberPosition: true,
      positionRatio: 0.05,
      onSubtitlePositionChange,
    });
    setControlBarVisible(video, true);
    await waitForMutationObserver();
    const paper = document.querySelector(".kiss-caption-paper");
    const container = document.querySelector(".kiss-caption-container");
    Object.defineProperty(container, "clientHeight", { value: 400 });
    Object.defineProperty(paper, "offsetHeight", { value: 40 });
    container.getBoundingClientRect = () => ({ bottom: 400 });
    paper.getBoundingClientRect = () => ({ bottom: 400 - getCaptionBottom() });
    point(caption, "pointerenter");
    caption.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, clientY: 100 })
    );
    document.dispatchEvent(new MouseEvent("mousemove", { clientY: 130 }));
    expect(getCaptionBottom()).toBe(30);
    document.dispatchEvent(new MouseEvent("mouseup", { clientY: 130 }));
    expect(getCaptionBottom()).toBe(70);
    expect(onSubtitlePositionChange).toHaveBeenCalledTimes(1);
    expect(onSubtitlePositionChange).toHaveBeenCalledWith(0.075);
    setControlBarVisible(video, false);
    await waitForMutationObserver();
    expect(getCaptionBottom()).toBe(70);
    point(caption, "pointerleave");
    expect(getCaptionBottom()).toBe(30);
    await tick(50);
    expect(getCaptionBottom()).toBe(30);
  });

  test.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])(
    "preserves a drag when the pointer leaves before mouseup (remember: %p, controls visible: %p)",
    async (rememberPosition, controlsVisible) => {
      const onSubtitlePositionChange = jest.fn();
      setup(true, 2, {
        rememberPosition,
        positionRatio: 0.05,
        onSubtitlePositionChange,
      });
      setControlBarVisible(video, true);
      await waitForMutationObserver();
      const paper = document.querySelector(".kiss-caption-paper");
      const container = document.querySelector(".kiss-caption-container");
      Object.defineProperty(container, "clientHeight", { value: 400 });
      Object.defineProperty(paper, "offsetHeight", { value: 40 });
      container.getBoundingClientRect = () => ({ bottom: 400 });
      paper.getBoundingClientRect = () => ({
        bottom: 400 - getCaptionBottom(),
      });
      point(caption, "pointerenter");
      caption.dispatchEvent(
        new MouseEvent("mousedown", { button: 0, clientY: 100 })
      );
      document.dispatchEvent(new MouseEvent("mousemove", { clientY: 130 }));
      expect(getCaptionBottom()).toBe(30);

      point(caption, "pointerleave");
      expect(getCaptionBottom()).toBe(30);
      setControlBarVisible(video, controlsVisible);
      await waitForMutationObserver();
      expect(getCaptionBottom()).toBe(30);
      // A subtitle redraw must also leave the in-progress drag untouched.
      manager.updateSetting({});
      expect(getCaptionBottom()).toBe(30);
      expect(onSubtitlePositionChange).not.toHaveBeenCalled();

      document.dispatchEvent(new MouseEvent("mouseup", { clientY: 130 }));
      expect(onSubtitlePositionChange.mock.calls).toEqual(
        rememberPosition ? [[0.075]] : []
      );
      expect(getCaptionBottom()).toBe(controlsVisible ? 70 : 30);
      await tick(50);
      expect(getCaptionBottom()).toBe(controlsVisible ? 70 : 30);
      setControlBarVisible(video, false);
      await waitForMutationObserver();
      expect(getCaptionBottom()).toBe(30);
    }
  );

  const touch = (node, type, clientY = 100) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "touches", {
      value: type === "touchend" || type === "touchcancel" ? [] : [{ clientY }],
    });
    node.dispatchEvent(event);
  };
  const prepareTouchDrag = async (overrides = {}) => {
    const onSubtitlePositionChange = jest.fn();
    setup(true, 2, {
      rememberPosition: true,
      positionRatio: 0.05,
      onSubtitlePositionChange,
      ...overrides,
    });
    setControlBarVisible(video, true);
    await waitForMutationObserver();
    const paper = document.querySelector(".kiss-caption-paper");
    const container = document.querySelector(".kiss-caption-container");
    Object.defineProperty(container, "clientHeight", { value: 400 });
    Object.defineProperty(paper, "offsetHeight", { value: 40 });
    container.getBoundingClientRect = () => ({ bottom: 400 });
    paper.getBoundingClientRect = () => ({ bottom: 400 - getCaptionBottom() });
    return { paper, onSubtitlePositionChange };
  };

  test.each([
    [true, false],
    [true, true],
    [false, false],
    [false, true],
  ])(
    "touch cancellation restores positioning without saving (remember: %p, moved: %p)",
    async (rememberPosition, moved) => {
      const { onSubtitlePositionChange } = await prepareTouchDrag({
        rememberPosition,
      });
      touch(caption, "touchstart");
      if (moved) touch(document, "touchmove", 130);
      touch(document, "touchcancel");
      expect(caption.style.cursor).toBe("grab");
      expect(getCaptionBottom()).toBe(60);
      expect(onSubtitlePositionChange).not.toHaveBeenCalled();

      // Cancellation detaches movement and end handlers, including duplicate cancels.
      touch(document, "touchmove", 180);
      touch(document, "touchend");
      touch(document, "touchcancel");
      expect(getCaptionBottom()).toBe(60);
      expect(onSubtitlePositionChange).not.toHaveBeenCalled();
      setControlBarVisible(video, false);
      await waitForMutationObserver();
      expect(getCaptionBottom()).toBe(20);
      manager.updateSetting({});
      await tick(50);
      expect(getCaptionBottom()).toBe(20);

      // A subsequent gesture must save only its own position.
      setControlBarVisible(video, true);
      await waitForMutationObserver();
      touch(caption, "touchstart");
      touch(document, "touchmove", 130);
      touch(document, "touchend");
      expect(getCaptionBottom()).toBe(70);
      expect(onSubtitlePositionChange.mock.calls).toEqual(
        rememberPosition ? [[0.075]] : []
      );
    }
  );

  test.each([false, true])(
    "window blur cancels a mouse drag without saving (moved: %p)",
    async (moved) => {
      const { onSubtitlePositionChange } = await prepareTouchDrag();
      point(caption, "pointerenter");
      caption.dispatchEvent(
        new MouseEvent("mousedown", { button: 0, clientY: 100 })
      );
      if (moved)
        document.dispatchEvent(new MouseEvent("mousemove", { clientY: 130 }));
      window.dispatchEvent(new Event("blur"));
      expect(getCaptionBottom()).toBe(60);
      expect(caption.style.cursor).toBe("grab");
      document.dispatchEvent(new MouseEvent("mousemove", { clientY: 180 }));
      document.dispatchEvent(new MouseEvent("mouseup", { clientY: 180 }));
      expect(onSubtitlePositionChange).not.toHaveBeenCalled();
      setControlBarVisible(video, false);
      await waitForMutationObserver();
      expect(getCaptionBottom()).toBe(20);
      manager.updateSetting({});
      expect(getCaptionBottom()).toBe(20);
      caption.dispatchEvent(
        new MouseEvent("mousedown", { button: 0, clientY: 100 })
      );
      document.dispatchEvent(new MouseEvent("mousemove", { clientY: 90 }));
      document.dispatchEvent(new MouseEvent("mouseup", { clientY: 90 }));
      expect(getCaptionBottom()).toBe(30);
      expect(onSubtitlePositionChange).toHaveBeenCalledTimes(1);
      expect(onSubtitlePositionChange).toHaveBeenCalledWith(0.075);
    }
  );

  test.each([false, true])(
    "destroy cleans up a drag and its delayed sync (ended: %p)",
    async (ended) => {
      const { paper, onSubtitlePositionChange } = await prepareTouchDrag();
      const oldCaption = caption;
      touch(caption, "touchstart");
      touch(document, "touchmove", 130);
      if (ended) touch(document, "touchend");
      const removeDocument = jest.spyOn(document, "removeEventListener");
      const removeWindow = jest.spyOn(window, "removeEventListener");
      try {
        manager.destroy();
        manager = null;
        for (const type of [
          "mousemove",
          "touchmove",
          "mouseup",
          "touchend",
          "touchcancel",
        ]) {
          expect(removeDocument).toHaveBeenCalledWith(
            type,
            expect.any(Function),
            { capture: true }
          );
        }
        expect(removeWindow).toHaveBeenCalledWith("blur", expect.any(Function));
        const bottom = paper.style.bottom;
        touch(oldCaption, "touchstart");
        touch(document, "touchmove", 170);
        touch(document, "touchcancel");
        window.dispatchEvent(new Event("blur"));
        await tick(50);
        expect(paper.style.bottom).toBe(bottom);
        expect(onSubtitlePositionChange).toHaveBeenCalledTimes(ended ? 1 : 0);
        const next = await prepareTouchDrag();
        touch(caption, "touchstart");
        touch(document, "touchmove", 130);
        touch(document, "touchend");
        expect(getCaptionBottom()).toBe(70);
        expect(next.onSubtitlePositionChange).toHaveBeenCalledTimes(1);
        expect(next.onSubtitlePositionChange).toHaveBeenCalledWith(0.075);
      } finally {
        removeDocument.mockRestore();
        removeWindow.mockRestore();
      }
    }
  );

  test("touch cancellation catches up with controls and resizing during the drag", async () => {
    const originalResizeObserver = global.ResizeObserver;
    let resize;
    global.ResizeObserver = class {
      constructor(callback) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    };
    try {
      const { onSubtitlePositionChange } = await prepareTouchDrag();
      touch(caption, "touchstart");
      touch(document, "touchmove", 130);
      setControlBarVisible(video, false);
      await waitForMutationObserver();
      Object.defineProperty(
        video.closest(".html5-video-player"),
        "clientHeight",
        { value: 800, configurable: true }
      );
      resize();
      manager.updateSetting({});
      expect(getCaptionBottom()).toBe(30);
      touch(document, "touchcancel");
      expect(getCaptionBottom()).toBe(40);
      expect(onSubtitlePositionChange).not.toHaveBeenCalled();
      Object.defineProperty(
        video.closest(".html5-video-player"),
        "clientHeight",
        { value: 600, configurable: true }
      );
      resize();
      expect(getCaptionBottom()).toBe(30);
    } finally {
      global.ResizeObserver = originalResizeObserver;
    }
  });

  test("an earlier drag timeout cannot overwrite a later touch drag or save its cancellation", async () => {
    const { onSubtitlePositionChange } = await prepareTouchDrag();
    touch(caption, "touchstart");
    touch(document, "touchmove", 130);
    touch(document, "touchend");
    expect(getCaptionBottom()).toBe(70);
    touch(caption, "touchstart");
    touch(document, "touchmove", 150);
    expect(getCaptionBottom()).toBe(20);
    await tick(50);
    expect(getCaptionBottom()).toBe(20);
    touch(document, "touchcancel");
    expect(getCaptionBottom()).toBe(70);
    expect(onSubtitlePositionChange).toHaveBeenCalledTimes(1);
    expect(onSubtitlePositionChange).toHaveBeenCalledWith(0.075);
  });

  test("keeps the hover pause through the delay and panel interaction, then resumes", async () => {
    setup();
    await open();
    expect(video.pause).toHaveBeenCalledTimes(1);
    leaveCaption();
    await tick(1000);
    expect(video.play).not.toHaveBeenCalled();
    const panel = document.querySelector(".kiss-word-tooltip");
    point(panel, "pointerenter");
    await tick(5000);
    expect(video.play).not.toHaveBeenCalled();
    point(panel, "pointerleave");
    expect(video.play).toHaveBeenCalledTimes(1);
  });
  test("restores playback when the word delay expires", async () => {
    setup(false, 5);
    await open();
    leaveCaption();
    await tick(4999);
    expect(video.play).not.toHaveBeenCalled();
    await tick(1);
    expect(video.play).toHaveBeenCalledTimes(1);
  });
  test("does not auto-play a video that was already manually paused", async () => {
    setup(true);
    await open();
    leaveCaption();
    await tick(2000);
    expect(video.play).not.toHaveBeenCalled();
  });
  test("returning from the panel to the caption does not briefly resume playback", async () => {
    setup();
    await open();
    leaveCaption();
    const panel = document.querySelector(".kiss-word-tooltip");
    point(panel, "pointerenter");
    point(panel, "pointerleave", word);
    point(caption, "pointerenter");
    point(word, "pointerenter");
    await tick(300);
    expect(video.play).not.toHaveBeenCalled();
    leaveCaption();
    await tick(2000);
    expect(video.play).toHaveBeenCalledTimes(1);
  });
  test("destroy while hover-paused clears dismissal without playing the old video", async () => {
    setup();
    await open();
    leaveCaption();
    manager.destroy();
    manager = null;
    await tick(10000);
    expect(video.play).not.toHaveBeenCalled();
    expect(document.querySelector(".kiss-word-tooltip")).toBeNull();
  });
  test("a manual play then pause clears ownership, and destroy cannot resume an old video", async () => {
    setup();
    await open();
    leaveCaption();
    await video.play();
    paused = true;
    video.play.mockClear();
    await tick(2000);
    expect(video.play).not.toHaveBeenCalled();
    point(caption, "pointerenter");
    point(word, "pointerenter");
    await tick(300);
    manager.destroy();
    manager = null;
    await tick(10000);
    expect(video.play).not.toHaveBeenCalled();
  });

  test("hovering a floating subtitle word attaches the current subtitle sentence as example", async () => {
    const addWordHandler = jest.fn();
    document.addEventListener("kiss-add-word", addWordHandler);
    setup();
    await open();

    expect(addWordHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({
          word: "hello",
          examples: [{ eng: "hello world", chs: "你好" }],
          source: expect.objectContaining({
            sentence: "hello world",
          }),
        }),
      })
    );
    document.removeEventListener("kiss-add-word", addWordHandler);
  });

  test("horizontally dragging across floating subtitle words selects a phrase without moving captions", async () => {
    const addWordHandler = jest.fn();
    document.addEventListener("kiss-add-word", addWordHandler);
    apiMicrosoftDict.mockResolvedValue({
      trs: [{ pos: "int.", def: "你好世界" }],
    });
    setup(true);
    const words = Array.from(caption.querySelectorAll(".kiss-subtitle-word"));
    const initialBottom = getCaptionBottom();

    words[0].dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 10,
        clientY: 100,
      })
    );
    words[1].dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        clientX: 60,
        clientY: 100,
      })
    );
    expect(words[0].classList.contains("kiss-word-phrase-select")).toBe(true);
    expect(words[1].classList.contains("kiss-word-phrase-select")).toBe(true);

    document.dispatchEvent(
      new MouseEvent("mouseup", { clientX: 60, clientY: 100 })
    );
    await tick(0);

    expect(getCaptionBottom()).toBe(initialBottom);
    expect(apiMicrosoftDict).toHaveBeenCalledWith("hello world");
    expect(addWordHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({
          word: "hello world",
          definition: "int. 你好世界",
          examples: [{ eng: "hello world", chs: "你好" }],
        }),
      })
    );
    document.removeEventListener("kiss-add-word", addWordHandler);
  });

  test("mouse pointerdown followed by mousedown still selects a phrase horizontally without moving captions", async () => {
    const addWordHandler = jest.fn();
    document.addEventListener("kiss-add-word", addWordHandler);
    apiMicrosoftDict.mockResolvedValue({
      trs: [{ pos: "int.", def: "你好世界" }],
    });
    setup(true);
    const words = Array.from(caption.querySelectorAll(".kiss-subtitle-word"));
    const initialBottom = getCaptionBottom();

    const makePointer = (type, clientX, clientY) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "pointerId", { value: 1 });
      Object.defineProperty(event, "pointerType", { value: "mouse" });
      Object.defineProperty(event, "button", { value: 0 });
      Object.defineProperty(event, "clientX", { value: clientX });
      Object.defineProperty(event, "clientY", { value: clientY });
      return event;
    };

    words[0].dispatchEvent(makePointer("pointerdown", 10, 100));
    words[0].dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 10,
        clientY: 100,
      })
    );
    words[1].dispatchEvent(makePointer("pointermove", 60, 100));
    expect(words[0].classList.contains("kiss-word-phrase-select")).toBe(true);
    expect(words[1].classList.contains("kiss-word-phrase-select")).toBe(true);

    document.dispatchEvent(makePointer("pointerup", 60, 100));
    document.dispatchEvent(
      new MouseEvent("mouseup", { clientX: 60, clientY: 100 })
    );
    await tick(0);

    expect(getCaptionBottom()).toBe(initialBottom);
    expect(apiMicrosoftDict).toHaveBeenCalledTimes(1);
    expect(apiMicrosoftDict).toHaveBeenCalledWith("hello world");
    expect(addWordHandler).toHaveBeenCalledTimes(1);
    document.removeEventListener("kiss-add-word", addWordHandler);
  });

  test("touch pointer gesture on subtitle word keeps vertical drag and never triggers phrase selection", async () => {
    apiMicrosoftDict.mockClear();
    setup(true);
    const paper = document.querySelector(".kiss-caption-paper");
    const container = document.querySelector(".kiss-caption-container");
    Object.defineProperty(container, "clientHeight", { value: 400 });
    Object.defineProperty(paper, "offsetHeight", { value: 40 });
    container.getBoundingClientRect = () => ({ bottom: 400 });
    paper.getBoundingClientRect = () => ({ bottom: 400 - getCaptionBottom() });
    const words = Array.from(caption.querySelectorAll(".kiss-subtitle-word"));
    const initialBottom = getCaptionBottom();

    const makeTouchPointer = (type, clientX, clientY) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "pointerId", { value: 2 });
      Object.defineProperty(event, "pointerType", { value: "touch" });
      Object.defineProperty(event, "clientX", { value: clientX });
      Object.defineProperty(event, "clientY", { value: clientY });
      return event;
    };

    words[0].dispatchEvent(makeTouchPointer("pointerdown", 10, 200));
    words[1].dispatchEvent(makeTouchPointer("pointermove", 60, 150));
    document.dispatchEvent(makeTouchPointer("pointerup", 60, 150));
    await tick(0);

    expect(words[0].classList.contains("kiss-word-phrase-select")).toBe(false);
    expect(getCaptionBottom()).toBe(initialBottom + 50);
    expect(apiMicrosoftDict).not.toHaveBeenCalled();
  });

  test("forwards and merges caller AbortSignal in translatePhrase", async () => {
    setup();
    let capturedSignal;
    apiTranslate.mockImplementationOnce(({ signal }) => {
      capturedSignal = signal;
      return Promise.resolve({ trText: "放弃" });
    });

    const callerController = new AbortController();
    const translated = await manager.translatePhrase("give up", null, {
      signal: callerController.signal,
    });

    expect(translated).toBe("放弃");
    expect(capturedSignal).toBeInstanceOf(AbortSignal);
    expect(capturedSignal.aborted).toBe(false);

    callerController.abort();
    expect(capturedSignal.aborted).toBe(true);
  });

  const makeMousePointer = (type, clientX, clientY) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "pointerId", { value: 1 });
    Object.defineProperty(event, "pointerType", { value: "mouse" });
    Object.defineProperty(event, "button", { value: 0 });
    Object.defineProperty(event, "clientX", { value: clientX });
    Object.defineProperty(event, "clientY", { value: clientY });
    return event;
  };

  const setupWithCues = (cues, initiallyPaused = false, overrides = {}) => {
    video = createVideoElement();
    paused = initiallyPaused;
    Object.defineProperty(video, "paused", {
      get: () => paused,
      configurable: true,
    });
    video.pause = jest.fn(() => {
      paused = true;
    });
    video.play = jest.fn(() => {
      paused = false;
      video.dispatchEvent(new Event("play"));
      return Promise.resolve();
    });
    manager = new BilingualSubtitleManager({
      videoEl: video,
      formattedSubtitles: cues,
      setting: {
        ...setting,
        hoverLookupMode: "on",
        hoverLookupCloseDelay: 2,
        ...overrides,
      },
    });
    manager.start();
    caption = document.querySelector(".kiss-caption-window");
    word = caption.querySelector(".kiss-subtitle-word");
  };

  test("snapshots subtitle context on phrase drag start and keeps playback paused until gesture completes", async () => {
    const events = [];
    const onAddWord = (event) => events.push(event.detail);
    document.addEventListener("kiss-add-word", onAddWord);
    try {
      setupWithCues([
        { start: 0, end: 1000, text: "never give up", translation: "A译" },
        {
          start: 1001,
          end: 9000,
          text: "totally different line",
          translation: "B译",
        },
      ]);
      point(caption, "pointerenter");
      expect(paused).toBe(true);
      const words = caption.querySelectorAll(".kiss-subtitle-word");
      words[1].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
      words[2].dispatchEvent(makeMousePointer("pointermove", 60, 100));
      point(caption, "pointerleave");
      expect(video.play).not.toHaveBeenCalled();
      expect(paused).toBe(true);

      video.currentTime = 1.5;
      video.dispatchEvent(new Event("timeupdate"));
      document.dispatchEvent(makeMousePointer("pointerup", 400, 100));
      await tick(0);

      expect(events).toEqual([
        expect.objectContaining({
          word: "give up",
          timestamp: 0,
          examples: [{ eng: "never give up", chs: "A译" }],
          source: expect.objectContaining({ sentence: "never give up" }),
        }),
      ]);
      expect(caption.textContent).toContain("totally different line");
      expect(video.play).not.toHaveBeenCalled();

      const panel = document.querySelector(".kiss-word-tooltip");
      expect(panel).not.toBeNull();
      await tick(1999);
      expect(document.querySelector(".kiss-word-tooltip")).toBe(panel);
      expect(video.play).not.toHaveBeenCalled();
      await tick(1);
      expect(document.querySelector(".kiss-word-tooltip")).toBeNull();
      expect(video.play).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("kiss-add-word", onAddWord);
    }
  });

  test.each(["pointercancel", "blur"])(
    "clears highlights, flushes deferred render, and resumes playback on %s mid-phrase drag",
    async (cancelEvent) => {
      apiMicrosoftDict.mockClear();
      setupWithCues([
        { start: 0, end: 1000, text: "never give up", translation: "A译" },
        {
          start: 1001,
          end: 9000,
          text: "totally different line",
          translation: "B译",
        },
      ]);
      point(caption, "pointerenter");
      const words = caption.querySelectorAll(".kiss-subtitle-word");
      words[1].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
      words[2].dispatchEvent(makeMousePointer("pointermove", 60, 100));
      point(caption, "pointerleave");
      video.currentTime = 1.5;
      video.dispatchEvent(new Event("timeupdate"));
      expect(video.play).not.toHaveBeenCalled();
      expect(caption.textContent).toContain("never give up");

      if (cancelEvent === "blur") {
        window.dispatchEvent(new Event("blur"));
      } else {
        document.dispatchEvent(makeMousePointer("pointercancel", 60, 100));
      }
      await tick(0);

      expect(apiMicrosoftDict).not.toHaveBeenCalled();
      expect(caption.querySelectorAll(".kiss-word-phrase-select")).toHaveLength(
        0
      );
      expect(caption.textContent).toContain("totally different line");
      expect(video.play).toHaveBeenCalledTimes(1);
    }
  );

  test("does not persist partial streaming translation when auto-favoriting a hovered word", async () => {
    const { saveEdit } = require("../libs/storage.js");
    saveEdit.mockClear();
    const deferred = createDeferred();
    apiTranslate.mockImplementationOnce(({ onStreamChunk }) => {
      onStreamChunk({ text: "你", isComplete: false });
      return deferred.promise;
    });
    setupWithCues(
      [{ start: 0, end: 1000, text: "hello world", translation: "" }],
      true,
      {
        autoFavWord: true,
      }
    );
    await tick(0);
    await open();

    expect(saveEdit).toHaveBeenCalled();
    const updater = saveEdit.mock.calls[0][1];
    const nextWords = updater({});
    expect(nextWords.hello.examples).toEqual([{ eng: "hello world", chs: "" }]);
    deferred.resolve({ trText: "你好世界" });
    await deferred.promise;
  });

  test("treats a fast vertical drag across wrapped lines as caption dragging instead of phrase selection", async () => {
    apiMicrosoftDict.mockClear();
    setupWithCues(
      [
        {
          start: 0,
          end: 1000,
          text: "one two three four five six",
          translation: "",
        },
      ],
      true
    );
    const paper = document.querySelector(".kiss-caption-paper");
    const container = document.querySelector(".kiss-caption-container");
    Object.defineProperty(container, "clientHeight", {
      value: 400,
      configurable: true,
    });
    Object.defineProperty(paper, "offsetHeight", {
      value: 40,
      configurable: true,
    });
    container.getBoundingClientRect = () => ({ bottom: 400 });
    paper.getBoundingClientRect = () => ({ bottom: 400 - getCaptionBottom() });

    const words = caption.querySelectorAll(".kiss-subtitle-word");
    const initialBottom = getCaptionBottom();
    words[4].dispatchEvent(makeMousePointer("pointerdown", 100, 200));
    words[1].dispatchEvent(makeMousePointer("pointermove", 100, 165));
    document.dispatchEvent(makeMousePointer("pointermove", 100, 140));
    document.dispatchEvent(makeMousePointer("pointerup", 100, 140));
    await tick(0);

    expect(getCaptionBottom()).toBeGreaterThan(initialBottom);
    expect(apiMicrosoftDict).not.toHaveBeenCalled();
  });

  test("preserves active phrase selection across streaming translation updates and flushes after release", async () => {
    apiMicrosoftDict.mockClear();
    const cues = [
      { start: 0, end: 1000, text: "never give up hope", translation: "译" },
    ];
    setupWithCues(cues);
    point(caption, "pointerenter");
    let words = caption.querySelectorAll(".kiss-subtitle-word");
    words[0].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
    words[1].dispatchEvent(makeMousePointer("pointermove", 60, 100));

    cues[0].translation = "译文更长";
    manager.appendSubtitles([cues[0]]);
    expect(caption.querySelectorAll(".kiss-word-phrase-select")).toHaveLength(
      2
    );

    words = caption.querySelectorAll(".kiss-subtitle-word");
    words[3].dispatchEvent(makeMousePointer("pointermove", 200, 100));
    document.dispatchEvent(makeMousePointer("pointerup", 200, 100));
    await tick(0);

    expect(apiMicrosoftDict).toHaveBeenCalledWith("never give up hope");
    expect(caption.textContent).toContain("译文更长");
  });

  test("keeps the open tooltip mounted without re-querying during streaming translation updates", async () => {
    apiMicrosoftDict.mockClear();
    const cues = [
      { start: 0, end: 1000, text: "hello world", translation: "你" },
    ];
    setupWithCues(cues);
    point(caption, "pointerenter");
    point(caption.querySelector(".kiss-subtitle-word"), "pointerenter");
    await tick(300);
    const firstTooltip = document.querySelector(".kiss-word-tooltip");
    expect(apiMicrosoftDict).toHaveBeenCalledTimes(1);

    for (const nextTranslation of ["你好", "你好世界"]) {
      cues[0].translation = nextTranslation;
      manager.appendSubtitles([cues[0]]);
      point(caption.querySelector(".kiss-subtitle-word"), "pointerenter");
      await tick(300);
    }

    expect(apiMicrosoftDict).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".kiss-word-tooltip")).toBe(firstTooltip);
    expect(
      firstTooltip.querySelector(".kiss-word-example-translation").textContent
    ).toBe("你好世界");
  });

  test("allows drag-selecting a single hyphenated word and shows localized hint on invalid phrase selection", async () => {
    apiMicrosoftDict.mockClear();
    setupWithCues(
      [{ start: 0, end: 1000, text: "a well-known fact", translation: "" }],
      true,
      {
        i18n: (key, fallback) =>
          key === "subtitle_phrase_invalid_hint"
            ? "INVALID_SUBTITLE_PHRASE"
            : fallback,
      }
    );
    let words = caption.querySelectorAll(".kiss-subtitle-word");
    words[1].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
    words[2].dispatchEvent(makeMousePointer("pointermove", 60, 100));
    document.dispatchEvent(makeMousePointer("pointerup", 60, 100));
    await tick(0);
    expect(apiMicrosoftDict).toHaveBeenCalledWith("well-known");

    manager.destroy();
    apiMicrosoftDict.mockClear();
    setupWithCues(
      [{ start: 0, end: 1000, text: "Well, you know", translation: "" }],
      true,
      {
        i18n: (key, fallback) =>
          key === "subtitle_phrase_invalid_hint"
            ? "INVALID_SUBTITLE_PHRASE"
            : fallback,
      }
    );
    words = caption.querySelectorAll(".kiss-subtitle-word");
    words[0].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
    words[2].dispatchEvent(makeMousePointer("pointermove", 120, 100));
    document.dispatchEvent(makeMousePointer("pointerup", 120, 100));
    await tick(0);
    expect(apiMicrosoftDict).not.toHaveBeenCalled();
    const hint = document.querySelector(".kiss-word-selection-hint");
    expect(hint).not.toBeNull();
    expect(hint.textContent).toBe("INVALID_SUBTITLE_PHRASE");
    await tick(2000);
    expect(document.querySelector(".kiss-word-selection-hint")).toBeNull();
  });

  test("entering the tooltip after releasing a phrase drag outside cancels auto-close until leaving", async () => {
    setupWithCues([
      { start: 0, end: 1000, text: "never give up", translation: "A译" },
    ]);
    point(caption, "pointerenter");
    expect(paused).toBe(true);
    const words = caption.querySelectorAll(".kiss-subtitle-word");
    words[1].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
    words[2].dispatchEvent(makeMousePointer("pointermove", 60, 100));
    point(caption, "pointerleave");
    document.dispatchEvent(makeMousePointer("pointerup", 400, 100));
    await tick(0);

    const panel = document.querySelector(".kiss-word-tooltip");
    expect(panel).not.toBeNull();
    await tick(1000);
    expect(document.querySelector(".kiss-word-tooltip")).toBe(panel);
    expect(video.play).not.toHaveBeenCalled();

    point(panel, "pointerenter");
    await tick(10000);
    expect(document.querySelector(".kiss-word-tooltip")).toBe(panel);
    expect(video.play).not.toHaveBeenCalled();

    point(panel, "pointerleave");
    expect(document.querySelector(".kiss-word-tooltip")).toBeNull();
    expect(video.play).toHaveBeenCalledTimes(1);
  });

  test("releasing a phrase drag on blank caption space closes tooltip and resumes only after leaving", async () => {
    setupWithCues(
      [{ start: 0, end: 1000, text: "never give up", translation: "A译" }],
      false,
      { hoverLookupCloseDelay: 3 }
    );
    point(caption, "pointerenter");
    expect(paused).toBe(true);
    const words = caption.querySelectorAll(".kiss-subtitle-word");
    words[1].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
    words[2].dispatchEvent(makeMousePointer("pointermove", 60, 100));
    caption.dispatchEvent(makeMousePointer("pointerup", 80, 100));
    await tick(0);

    const panel = document.querySelector(".kiss-word-tooltip");
    expect(panel).not.toBeNull();
    await tick(5000);
    expect(document.querySelector(".kiss-word-tooltip")).toBe(panel);
    expect(video.play).not.toHaveBeenCalled();

    // 模拟从字幕空白区域移出（不经过单词节点的 pointerleave）
    point(caption, "pointerleave");
    await tick(2999);
    expect(document.querySelector(".kiss-word-tooltip")).toBe(panel);
    expect(video.play).not.toHaveBeenCalled();
    await tick(1);
    expect(document.querySelector(".kiss-word-tooltip")).toBeNull();
    expect(video.play).toHaveBeenCalledTimes(1);
  });

  test("does not resume manually paused video when phrase tooltip auto-closes", async () => {
    // (a) 在字幕框外松手
    setupWithCues(
      [{ start: 0, end: 1000, text: "never give up", translation: "A译" }],
      true
    );
    point(caption, "pointerenter");
    let words = caption.querySelectorAll(".kiss-subtitle-word");
    words[1].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
    words[2].dispatchEvent(makeMousePointer("pointermove", 60, 100));
    point(caption, "pointerleave");
    document.dispatchEvent(makeMousePointer("pointerup", 400, 100));
    await tick(0);
    expect(document.querySelector(".kiss-word-tooltip")).not.toBeNull();
    await tick(2000);
    expect(document.querySelector(".kiss-word-tooltip")).toBeNull();
    expect(video.play).not.toHaveBeenCalled();

    // (b) 在字幕空白处松手后移出
    manager.destroy();
    setupWithCues(
      [{ start: 0, end: 1000, text: "never give up", translation: "A译" }],
      true
    );
    point(caption, "pointerenter");
    words = caption.querySelectorAll(".kiss-subtitle-word");
    words[1].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
    words[2].dispatchEvent(makeMousePointer("pointermove", 60, 100));
    caption.dispatchEvent(makeMousePointer("pointerup", 80, 100));
    await tick(0);
    point(caption, "pointerleave");
    await tick(2000);
    expect(document.querySelector(".kiss-word-tooltip")).toBeNull();
    expect(video.play).not.toHaveBeenCalled();
  });

  test("binds hover and phrase lookups to the rendered cue when currentTime advances before timeupdate", async () => {
    const prevUrl = window.location.href;
    const events = [];
    const onAddWord = (event) => events.push(event.detail);
    document.addEventListener("kiss-add-word", onAddWord);
    window.history.replaceState({}, "", "/watch?v=testVideo123");
    try {
      setupWithCues([
        { start: 5000, end: 10000, text: "never give up", translation: "A译" },
        {
          start: 10001,
          end: 19000,
          text: "totally different line",
          translation: "B译",
        },
      ]);
      video.currentTime = 5.5;
      manager.onTimeUpdate();
      expect(caption.textContent).toContain("never give up");

      // 模拟播放时间已进入下一句但尚未收到 timeupdate 刷新画面
      video.currentTime = 12;
      point(caption, "pointerenter");
      let words = caption.querySelectorAll(".kiss-subtitle-word");
      point(words[1], "pointerenter");
      await tick(100);
      video.dispatchEvent(new Event("timeupdate"));
      await tick(200);

      expect(events[0]).toEqual(
        expect.objectContaining({
          word: "give",
          timestamp: 5000,
          examples: [{ eng: "never give up", chs: "A译" }],
          source: {
            sentence: "never give up",
            url: "https://www.youtube.com/watch?v=testVideo123&t=5s",
          },
        })
      );

      // 重置回 A 句并验证短语划选同样绑定当前已渲染的 A 句
      events.length = 0;
      document.querySelector(".kiss-word-tooltip-close")?.click();
      point(caption, "pointerleave");
      video.currentTime = 5.5;
      video.dispatchEvent(new Event("timeupdate"));
      expect(caption.textContent).toContain("never give up");

      video.currentTime = 12;
      point(caption, "pointerenter");
      words = caption.querySelectorAll(".kiss-subtitle-word");
      words[1].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
      words[2].dispatchEvent(makeMousePointer("pointermove", 60, 100));
      document.dispatchEvent(makeMousePointer("pointerup", 80, 100));
      await tick(0);

      expect(events[0]).toEqual(
        expect.objectContaining({
          word: "give up",
          timestamp: 5000,
          examples: [{ eng: "never give up", chs: "A译" }],
          source: {
            sentence: "never give up",
            url: "https://www.youtube.com/watch?v=testVideo123&t=5s",
          },
        })
      );
    } finally {
      window.history.replaceState({}, "", prevUrl);
      document.removeEventListener("kiss-add-word", onAddWord);
    }
  });

  describe("slow phrase lookup released outside the caption", () => {
    const phraseCues = () => [
      { start: 0, end: 1000, text: "never give up", translation: "A译" },
    ];
    const tooltip = () => document.querySelector(".kiss-word-tooltip");
    const releasePhraseOutside = (from = 1, to = 2) => {
      point(caption, "pointerenter");
      const words = caption.querySelectorAll(".kiss-subtitle-word");
      point(words[from], "pointerenter");
      words[from].dispatchEvent(makeMousePointer("pointerdown", 10, 100));
      point(words[from], "pointerleave");
      words[to].dispatchEvent(makeMousePointer("pointermove", 60, 100));
      point(words[to], "pointerleave");
      point(caption, "pointerleave");
      document.dispatchEvent(makeMousePointer("pointerup", 400, 100));
    };

    beforeEach(() => {
      apiMicrosoftDict.mockReset();
      // CRA 的 resetMocks 会清掉模块级实现，自动收藏前需重新提供
      saveEdit.mockReset();
      saveEdit.mockImplementation(async (_key, update) => ({
        value: update({}),
        changed: true,
      }));
    });

    // closeDelay 为 0 时，结果显示后仍保留 2 秒可读时间
    test.each([
      [2, 2000],
      [0, 2000],
      [5, 5000],
    ])(
      "keeps the tooltip until a slow result has been shown for the close delay (closeDelay=%p)",
      async (hoverLookupCloseDelay, visibleMs) => {
        const lookup = createDeferred();
        apiMicrosoftDict.mockReturnValueOnce(lookup.promise);
        setupWithCues(phraseCues(), false, {
          hoverLookupCloseDelay,
          autoFavWord: true,
        });
        releasePhraseOutside();
        await tick(8000);
        const panel = tooltip();
        expect(panel?.textContent).toContain("Looking up");
        expect(video.play).not.toHaveBeenCalled();

        lookup.resolve({ trs: [{ def: "放弃" }] });
        await tick(0);
        expect(panel.textContent).toContain("放弃");
        expect(saveEdit).toHaveBeenCalledTimes(1);

        await tick(visibleMs - 1);
        expect(tooltip()).toBe(panel);
        expect(video.play).not.toHaveBeenCalled();
        await tick(1);
        expect(tooltip()).toBeNull();
        expect(video.play).toHaveBeenCalledTimes(1);
      }
    );

    test("shows a slow lookup failure for the close delay", async () => {
      const lookup = createDeferred();
      apiMicrosoftDict.mockReturnValueOnce(lookup.promise);
      setupWithCues(phraseCues());
      releasePhraseOutside();
      await tick(8000);
      lookup.reject(new Error("network"));
      await tick(0);
      expect(tooltip()?.textContent).toContain("Failed to load definition");

      await tick(1999);
      expect(tooltip()).not.toBeNull();
      expect(video.play).not.toHaveBeenCalled();
      await tick(1);
      expect(tooltip()).toBeNull();
      expect(video.play).toHaveBeenCalledTimes(1);
    });

    test.each([
      [2, false],
      [0, false],
      [2, true],
    ])(
      "closes a lookup that never settles at the upper bound (closeDelay=%p, manually paused=%p)",
      async (hoverLookupCloseDelay, initiallyPaused) => {
        // 词典无结果后卡在翻译回退请求，顺带验证到上限时请求被中止
        apiMicrosoftDict.mockResolvedValueOnce(null);
        apiTranslate.mockClear();
        apiTranslate.mockReturnValueOnce(new Promise(() => {}));
        setupWithCues(phraseCues(), initiallyPaused, { hoverLookupCloseDelay });
        releasePhraseOutside();
        await tick(29999);
        expect(tooltip()?.textContent).toContain("Looking up");
        const { signal } = apiTranslate.mock.calls.at(-1)[0];
        expect(signal.aborted).toBe(false);
        expect(video.play).not.toHaveBeenCalled();

        await tick(1);
        expect(tooltip()).toBeNull();
        expect(signal.aborted).toBe(true);
        expect(video.play).toHaveBeenCalledTimes(initiallyPaused ? 0 : 1);
      }
    );

    test("a new lookup invalidates the previous wait and its late result", async () => {
      const first = createDeferred();
      const second = createDeferred();
      apiMicrosoftDict
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      setupWithCues(phraseCues());
      releasePhraseOutside(1, 2);
      await tick(20000);
      releasePhraseOutside(0, 1);
      await tick(0);
      const panel = tooltip();
      expect(panel.textContent).toContain("never give");

      // 旧结果既不能覆盖新气泡，也不能替它启动关闭计时；旧上限同样不再生效
      first.resolve({ trs: [{ def: "旧结果" }] });
      await tick(15000);
      expect(tooltip()).toBe(panel);
      expect(panel.textContent).toContain("Looking up");
      expect(video.play).not.toHaveBeenCalled();

      second.resolve({ trs: [{ def: "新结果" }] });
      await tick(0);
      await tick(1999);
      expect(tooltip()).toBe(panel);
      expect(panel.textContent).toContain("新结果");
      await tick(1);
      expect(tooltip()).toBeNull();
      expect(video.play).toHaveBeenCalledTimes(1);
    });

    test("entering the tooltip while waiting cancels both the wait and the later close", async () => {
      const lookup = createDeferred();
      apiMicrosoftDict.mockReturnValueOnce(lookup.promise);
      setupWithCues(phraseCues());
      releasePhraseOutside();
      await tick(8000);
      const panel = tooltip();
      expect(panel).not.toBeNull();
      point(panel, "pointerenter");
      await tick(40000);
      expect(tooltip()).toBe(panel);

      lookup.resolve({ trs: [{ def: "放弃" }] });
      await tick(0);
      await tick(10000);
      expect(tooltip()).toBe(panel);
      expect(panel.textContent).toContain("放弃");
      expect(video.play).not.toHaveBeenCalled();

      point(panel, "pointerleave");
      expect(tooltip()).toBeNull();
      expect(video.play).toHaveBeenCalledTimes(1);
    });

    test.each(["close button", "destroy"])(
      "%s while waiting leaves no timer that affects a later tooltip",
      async (action) => {
        const lookup = createDeferred();
        apiMicrosoftDict.mockReturnValueOnce(lookup.promise);
        setupWithCues(phraseCues());
        releasePhraseOutside();
        // 避开划选后 350ms 的 click 吞除窗口
        await tick(8000);
        if (action === "destroy") {
          manager.destroy();
          expect(video.play).not.toHaveBeenCalled();
          setupWithCues(phraseCues());
        } else {
          document.querySelector(".kiss-word-tooltip-close").click();
          expect(video.play).toHaveBeenCalledTimes(1);
        }
        expect(tooltip()).toBeNull();

        apiMicrosoftDict.mockResolvedValue({ trs: [{ def: "definition" }] });
        await open();
        const panel = tooltip();
        expect(panel).not.toBeNull();
        lookup.resolve({ trs: [{ def: "旧结果" }] });
        await tick(40000);
        expect(tooltip()).toBe(panel);
        expect(panel.textContent).not.toContain("旧结果");
      }
    );

    test("a slow word lookup still closes on the normal hover delay", async () => {
      apiMicrosoftDict.mockReturnValueOnce(new Promise(() => {}));
      setupWithCues(phraseCues());
      await open();
      leaveCaption();
      await tick(1999);
      expect(tooltip()).not.toBeNull();
      await tick(1);
      expect(tooltip()).toBeNull();
      expect(video.play).toHaveBeenCalledTimes(1);
    });
  });
});
