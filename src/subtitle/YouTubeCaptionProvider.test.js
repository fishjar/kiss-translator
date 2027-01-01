import { YouTubeSubtitleList } from "./YouTubeSubtitleList";
import { act } from "react";
import { subscribeStorageInvalidation } from "../libs/storageEvents";
jest.mock("../libs/storageEvents", () => ({
  subscribeStorageInvalidation: jest.fn(),
}));
import {
  apiSubtitle,
  apiSummarizeContext,
  apiSummarizeContextAndVideo,
} from "../apis/index.js";
import { YouTubeCaptionProvider } from "./YouTubeCaptionProvider.js";
import { eventsToSubtitles } from "./youtubeAiSegmentation.js";
import { prepareTimedTextEvents } from "./youtubeSubtitleProcessing.js";
import { clearMsgHistory } from "../apis/history.js";
import {
  captionCacheRequest,
  captionSegmentationSignature,
  captionTranslationSignature,
} from "./captionCache";
import { captionTrackId } from "./youtubeCaptionSource";
import {
  readTableDirectory,
  loadTerminologySnapshot,
} from "../libs/terminologyStorage";
jest.mock("../libs/terminologyStorage", () => ({
  readTableDirectory: jest.fn(async () => [
    { id: "tbl_1", name: "计算机网络" },
    { id: "tbl_2", name: "医学术语" },
  ]),
  TERMINOLOGY_INDEX: "kiss_terminology_index_v1",
  loadTerminologySnapshot: jest.fn(async () => [
    { id: "tbl_1", name: "计算机网络", terms: "network,网络", aiTerms: "" },
  ]),
}));
jest.mock("./captionCache", () => ({
  captionCueKey: ({ start, end, text }) => JSON.stringify([start, end, text]),
  captionTranslationSignature: jest.fn(),
  captionCacheRequest: jest.fn(),
  captionSegmentationSignature: jest.fn(),
}));

const mockAcquire = jest.fn();
const mockSnapshotRequest = jest.fn();
const mockUiOptions = [];
const mockUiInstances = [];
const mockProviders = [];
const mockCancel = jest.fn();
let mockCapture;
let mockIsAd = false;
let mockSnapshotReady = true;
const mockAsrControllers = [];
let mockDelayAsr = false;
let mockAsrSupported = true;
let mockAsrService = { apiSlug: "asr" };
let mockRealUi = false;
jest.mock("./asr/controller", () => ({
  get youtubeAsrSupported() {
    return mockAsrSupported;
  },
  YoutubeAsrController: class {
    constructor(options) {
      this.options = options;
      this.active = false;
      mockAsrControllers.push(this);
    }
    service = () => mockAsrService;
    start = jest.fn(() => {
      this.active = true;
      if (mockDelayAsr) {
        this.options.onState({ phase: "waiting" });
        this.options.onSubtitles([], {});
        return;
      }
      this.options.onState({
        phase: "cached",
        sourceLanguage: "en",
        recognition: { percent: 100 },
      });
      this.options.onSubtitles(
        [{ start: 0, end: 1000, text: "audio", translation: "语音" }],
        { recognition: { percent: 100 } }
      );
    });
    stop = jest.fn(async () => {
      this.active = false;
      this.options.onState({ phase: "off", active: false });
    });
    dispose = jest.fn(async () => {
      this.active = false;
    });
    tick = jest.fn();
    beginSeek = jest.fn();
    seek = jest.fn();
    restart = jest.fn();
  },
}));
let mockTrack = { languageCode: "en", vssId: "a.en", kind: "asr" };
const mockResult = (videoId) => ({
  videoId,
  track: mockTrack,
  events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "hello" }] }],
  source: "capture",
});
jest.mock("./youtubeAcquisition", () => ({
  YouTubeCaptionBridgeClient: class {
    constructor(onCapture) {
      mockCapture = onCapture;
    }
    request = mockSnapshotRequest;
    clear = jest.fn();
    dispose = jest.fn();
  },
  YouTubeCaptionAcquirer: class {
    constructor(bridge, onState) {
      this.onState = onState;
    }
    cancel() {
      mockCancel();
      this.inFlight = null;
    }
    acquire(videoId) {
      this.onState({ phase: "loading" });
      const promise = mockAcquire(videoId);
      this.inFlight = { videoId, promise };
      return promise.finally(() => {
        this.inFlight = null;
      });
    }
  },
}));
const mockIsSameLang = jest.fn(() => false);
const mockManagerSettings = [];
const mockManagers = [];

jest.mock("../config", () => ({
  MSG_XHR_DATA_YOUTUBE: "xhr-youtube",
  API_SPE_TYPES: { ai: new Set(["openai"]) },
  OPT_ENHANCE_ON: "on",
  OPT_ENHANCE_OFF: "off",
  OPT_ENHANCE_MOBILE_OFF: "mobile_off",
  newI18n: () => (key) => key,
}));

jest.mock("../apis/index.js", () => ({
  apiSubtitle: jest.fn(),
  apiSummarizeContext: jest.fn(),
  apiSummarizeContextAndVideo: jest.fn(),
}));

jest.mock("../apis/history.js", () => ({ clearMsgHistory: jest.fn() }));
let mockDocInfo = {};
jest.mock("../libs/docInfo.js", () => ({
  getDocInfo: () => ({ ...mockDocInfo }),
}));

jest.mock("./youtubePlayerUi.js", () => ({
  CONTROLS_SELECTOR: ".controls",
  VIDEO_SELECTOR: "video",
  YT_AD_SELECTOR: ".ad",
  YT_SUBTITLE_BUTTON_SELECTOR: ".ytp-subtitles-button",
  findYoutubeCcButton: (...args) =>
    jest.requireActual("./youtubePlayerUi.js").findYoutubeCcButton(...args),
  waitForElement: jest.fn(),
  YouTubePlayerUi: class {
    constructor(options) {
      mockUiOptions.push(options);
      if (mockRealUi) {
        const ui = new (jest.requireActual(
          "./youtubePlayerUi.js"
        ).YouTubePlayerUi)(options);
        ui.injectToggleButton = jest.fn();
        ui.updateMenuProps = jest.fn();
        mockUiInstances.push(ui);
        return ui;
      }
      mockUiInstances.push(this);
    }
    injectToggleButton = jest.fn();
    removeToggleButton = jest.fn();
    updateMenuProps = jest.fn();
    showNotification = jest.fn();
    resetTaskFeedback = jest.fn();
    updateAsrFeedback = jest.fn();
    updateCaptionFeedback = jest.fn();
    notifyOnce = jest.fn();
    hideNotification = jest.fn();
    hideYtCaption = jest.fn();
    showYtCaption = jest.fn();
  },
}));

jest.mock("./youtubeCaptionTracks.js", () => ({
  isSameLang: (...args) => mockIsSameLang(...args),
}));

jest.mock("./youtubeSubtitleProcessing.js", () => ({
  builtinSegment: jest.fn(),
  formatSubtitles: jest.fn(),
  getFromLang: (code) => code || "en",
  isAsrCaptionTrack: jest.requireActual("./youtubeSubtitleProcessing.js")
    .isAsrCaptionTrack,
  splitEventsIntoChunks: jest.requireActual("./youtubeSubtitleProcessing.js")
    .splitEventsIntoChunks,
  prepareTimedTextEvents: jest.fn(),
}));

jest.mock("./youtubeAiSegmentation.js", () => ({
  eventsToSubtitles: jest.fn(),
}));

jest.mock("./BilingualSubtitleManager.js", () => ({
  buildHoverTranslationConfig: (config) => ({ ...config }),
  BilingualSubtitleManager: class {
    constructor({ formattedSubtitles, setting }) {
      this.formattedSubtitles = formattedSubtitles;
      this.setting = setting;
      mockManagerSettings.push(setting);
      mockManagers.push(this);
    }
    start = jest.fn();
    destroy = jest.fn();
    appendSubtitles = jest.fn();
    repairChunkTranslations = jest.fn();
    setIsAdPlaying = jest.fn();
  },
}));

jest.mock("./YouTubeSubtitleList.js", () => ({
  YouTubeSubtitleList: jest.fn().mockImplementation((video, i18n, options) => ({
    container: {},
    asrActions: options.asrActions,
    initialize: jest.fn(),
    updateAsrState: jest.fn(),
    updateCaptionState: jest.fn(),
    updateAsrTasks: jest.fn(),
    selectAsrTab: jest.fn(),
    setBilingualSubtitles: jest.fn(),
    updateSingleSubtitle: jest.fn(),
    turnOnAutoSub: jest.fn(),
    destroy: jest.fn(),
  })),
}));

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

const trackSnapshot = (videoId, track = mockTrack) => ({
  videoId,
  selectedTrack: track,
  captionTracks: track ? [track] : [],
  isAd: mockIsAd,
  ready: mockSnapshotReady,
});

function deferTrackSnapshot() {
  let finish;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  mockSnapshotRequest.mockReturnValueOnce(pending);
  return (videoId, track) => finish(trackSnapshot(videoId, track));
}

describe("YouTubeCaptionProvider acquisition lifecycle", () => {
  let provider;
  const apiA = { apiSlug: "api-a", apiName: "A", apiType: "builtin" };
  const apiB = { apiSlug: "api-b", apiName: "B", apiType: "openai" };
  const create = (patch = {}) => {
    provider = new YouTubeCaptionProvider({
      autoTranslate: true,
      apiSlug: apiA.apiSlug,
      apiSetting: apiA,
      transApis: [apiA, apiB],
      segSlug: "-",
      aiContextSlug: "-",
      toLang: "zh-CN",
      showList: "off",
      ...patch,
    });
    mockProviders.push(provider);
    provider.initialize();
    return provider;
  };
  const props = () => mockUiOptions[mockUiOptions.length - 1].getMenuProps();
  test("refreshes directory after cross-window invalidation without restarting captions", async () => {
    const unsubscribe = jest.fn();
    subscribeStorageInvalidation.mockReturnValue(unsubscribe);
    create({ termsList: ["tbl_1"] });
    await flushPromises();
    await flushPromises();
    expect(subscribeStorageInvalidation).toHaveBeenCalledWith(
      "kiss_terminology_index_v1",
      expect.any(Function)
    );
    const refresh = subscribeStorageInvalidation.mock.calls.at(-1)[1];
    const processCount = eventsToSubtitles.mock.calls.length;
    for (const directory of [
      [
        { id: "tbl_1", name: "重命名" },
        { id: "new", name: "新表" },
      ],
      [{ id: "new", name: "新表" }],
    ]) {
      readTableDirectory.mockResolvedValue(directory);
      refresh();
      await flushPromises();
      expect(props().terminologyDirectory).toEqual(directory);
      expect(props().formData.termsList).toEqual(["tbl_1"]);
      expect(eventsToSubtitles).toHaveBeenCalledTimes(processCount);
    }
    let finishRead;
    readTableDirectory.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = resolve;
        })
    );
    refresh();
    provider.destroy();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    const directory = props().terminologyDirectory;
    finishRead([{ id: "late", name: "Late" }]);
    await flushPromises();
    expect(props().terminologyDirectory).toBe(directory);
  });
  beforeEach(() => {
    jest.clearAllMocks();
    subscribeStorageInvalidation.mockImplementation(() => () => {});
    readTableDirectory.mockResolvedValue([
      { id: "tbl_1", name: "计算机网络" },
      { id: "tbl_2", name: "医学术语" },
    ]);
    loadTerminologySnapshot.mockResolvedValue([
      { id: "tbl_1", name: "计算机网络", terms: "network,网络", aiTerms: "" },
    ]);
    captionCacheRequest.mockImplementation(async (action) =>
      action === "lookup" ? { entry: null, generation: 0 } : true
    );
    captionSegmentationSignature.mockResolvedValue("signature");
    captionTranslationSignature.mockImplementation(async (setting) =>
      setting?.termsList?.length
        ? `translation-signature:${setting.termsList.join(",")}`
        : "translation-signature"
    );
    YouTubeSubtitleList.mockImplementation((video, i18n, options) => ({
      container: {},
      asrActions: options.asrActions,
      initialize: jest.fn(),
      updateAsrState: jest.fn(),
      updateCaptionState: jest.fn(),
      updateAsrTasks: jest.fn(),
      selectAsrTab: jest.fn(),
      setBilingualSubtitles: jest.fn(),
      updateSingleSubtitle: jest.fn(),
      turnOnAutoSub: jest.fn(),
      destroy: jest.fn(),
    }));
    mockManagerSettings.length = 0;
    mockManagers.length = 0;
    mockUiOptions.length = 0;
    mockUiInstances.length = 0;
    mockIsAd = false;
    mockSnapshotReady = true;
    mockAsrControllers.length = 0;
    mockDelayAsr = false;
    mockAsrSupported = true;
    mockAsrService = { apiSlug: "asr" };
    mockRealUi = false;
    mockDocInfo = {};
    mockTrack = { languageCode: "en", vssId: "a.en", kind: "asr" };
    window.history.replaceState({}, "", "/watch?v=video-1");
    document.body.innerHTML =
      '<div id="movie_player"><video></video><div class="ytp-right-controls"><button class="ytp-subtitles-button" aria-pressed="true"></button></div></div>';
    mockAcquire.mockImplementation(async (videoId) => mockResult(videoId));
    mockSnapshotRequest.mockImplementation(async (_, videoId) =>
      trackSnapshot(videoId)
    );
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: "hello" }],
      flatEvents: [{ start: 0, end: 1000, text: "hello" }],
    });
    eventsToSubtitles.mockResolvedValue([
      [{ start: 0, end: 1000, text: "hello", translation: "你好" }],
      100,
      null,
    ]);
  });
  afterEach(() => {
    mockProviders.splice(0).forEach((p) => p.destroy());
    document.body.innerHTML = "";
  });

  test("cached raw captions and matching bilingual results restore without acquisition or another segmentation call", async () => {
    const entry = {
      ...mockResult("video-1"),
      trackKey: captionTrackId(mockTrack),
      bilingual: {
        segmentationSignature: "signature",
        translationSignature: "translation-signature",
        complete: true,
        cues: [
          { start: 0, end: 1000, text: "cached", translation: "缓存译文" },
        ],
      },
    };
    captionCacheRequest.mockImplementation(async (action) =>
      action === "lookup" ? { entry, generation: 0 } : true
    );
    create({ asrApiSlug: "asr", showList: "on" });
    await flushPromises();
    await flushPromises();
    expect(mockAsrControllers[0].start).not.toHaveBeenCalled();
    expect(
      YouTubeSubtitleList.mock.results[0].value.selectAsrTab
    ).not.toHaveBeenCalled();
    expect(mockAcquire).not.toHaveBeenCalled();
    expect(eventsToSubtitles).not.toHaveBeenCalled();
    expect(mockManagers[0].appendSubtitles).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ text: "cached", translation: "缓存译文" }),
      ])
    );
  });

  test("Shorts bypasses native subtitle lookup and persistence", async () => {
    window.history.replaceState({}, "", "/shorts/kSQknoHMFtk");
    document.getElementById("movie_player").setAttribute("id", "shorts-player");
    document.getElementById("shorts-player").className = "html5-video-player";
    document.getElementById("shorts-player").getVideoData = () => ({
      video_id: "kSQknoHMFtk",
    });
    captionCacheRequest.mockImplementation(() => {
      throw Error("persistent cache touched");
    });
    create();
    await flushPromises();
    await flushPromises();
    expect(mockAcquire).toHaveBeenCalledWith("kSQknoHMFtk");
    expect(captionCacheRequest).not.toHaveBeenCalled();
    provider.destroy();
    expect(captionCacheRequest).not.toHaveBeenCalled();
  });

  test("same video switches storage policy between watch and Shorts without navigation-start", async () => {
    const id = "kSQknoHMFtk";
    window.history.replaceState({}, "", `/watch?v=${id}`);
    const player = document.getElementById("movie_player");
    player.className = "html5-video-player";
    player.getVideoData = () => ({ video_id: id });
    create({ asrApiSlug: "asr" });
    await flushPromises();
    expect(captionCacheRequest).toHaveBeenCalled();
    captionCacheRequest.mockClear();
    window.history.replaceState({}, "", `/shorts/${id}`);
    window.dispatchEvent(new Event("popstate"));
    await flushPromises();
    await flushPromises();
    expect(captionCacheRequest).not.toHaveBeenCalled();
    props().asrActions.start();
    expect(mockAsrControllers.at(-1).options.getVideo().cacheMode).toBe(
      "session"
    );
    window.history.replaceState({}, "", `/watch?v=${id}`);
    window.dispatchEvent(new Event("popstate"));
    await flushPromises();
    expect(captionCacheRequest).toHaveBeenCalledWith("lookup", { videoId: id });
  });

  test("disabled storage and cache read failures still acquire captions normally", async () => {
    create({ captionCacheLimit: 0 });
    await flushPromises();
    expect(captionCacheRequest).not.toHaveBeenCalled();
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    provider.destroy();
    captionCacheRequest.mockRejectedValue(new Error("cache unavailable"));
    create();
    await flushPromises();
    expect(mockAcquire).toHaveBeenCalledTimes(2);
  });

  test("ad end does not hide native captions before bilingual subtitles start", async () => {
    document.body.innerHTML =
      '<div id="movie_player"><video></video><div class="ad"><div class="ytp-ad-player-overlay-layout"></div></div><div class="ytp-right-controls"><button class="ytp-subtitles-button" aria-pressed="true"></button></div></div>';
    mockAcquire.mockImplementationOnce(() => new Promise(() => {}));
    create();
    await flushPromises();
    const playerUi = mockUiInstances.at(-1);
    expect(mockManagers).toHaveLength(0);

    document.querySelector(".ytp-ad-player-overlay-layout").remove();
    await flushPromises();
    expect(playerUi.hideYtCaption).not.toHaveBeenCalled();
  });

  test("ad end still hides native captions while bilingual subtitles are active", async () => {
    document.body.innerHTML =
      '<div id="movie_player"><video></video><div class="ad"><div class="ytp-ad-player-overlay-layout"></div></div><div class="ytp-right-controls"><button class="ytp-subtitles-button" aria-pressed="true"></button></div></div>';
    create();
    await flushPromises();
    await flushPromises();
    const playerUi = mockUiInstances.at(-1);
    expect(mockManagers).toHaveLength(1);

    playerUi.hideYtCaption.mockClear();
    document.querySelector(".ytp-ad-player-overlay-layout").remove();
    await flushPromises();
    expect(playerUi.hideYtCaption).toHaveBeenCalledTimes(1);
  });

  test("a slow cache lookup cannot restore the previous video after navigation", async () => {
    let resolveOld;
    captionCacheRequest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        })
    );
    create();
    window.dispatchEvent(new Event("yt-navigate-start"));
    window.history.replaceState({}, "", "/watch?v=video-2");
    window.dispatchEvent(new Event("yt-navigate-finish"));
    resolveOld({
      entry: { ...mockResult("video-1"), trackKey: captionTrackId(mockTrack) },
      generation: 0,
    });
    await flushPromises();
    await flushPromises();
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);
    expect(eventsToSubtitles.mock.calls[0][0].videoId).toBe("video-2");
  });

  test("a late track snapshot cannot block or clear the next video's pending check", async () => {
    const finishFirst = deferTrackSnapshot();
    const finishSecond = deferTrackSnapshot();
    create();
    await flushPromises();
    window.dispatchEvent(new Event("yt-navigate-start"));
    window.history.replaceState({}, "", "/watch?v=video-2");
    window.dispatchEvent(new Event("yt-navigate-finish"));
    await flushPromises();
    expect(mockSnapshotRequest).toHaveBeenLastCalledWith(
      "snapshot",
      "video-2",
      { lightweight: true }
    );
    const manager = mockManagers.at(-1);
    const otherTrack = { languageCode: "ja", vssId: ".ja" };
    finishFirst("video-1", otherTrack);
    await flushPromises();
    window.dispatchEvent(new Event("popstate"));
    await flushPromises();
    expect(mockSnapshotRequest).toHaveBeenCalledTimes(2);
    expect(mockAcquire).toHaveBeenCalledTimes(2);
    expect(manager.destroy).not.toHaveBeenCalled();

    mockTrack = otherTrack;
    finishSecond("video-2", otherTrack);
    await flushPromises();
    expect(mockAcquire).toHaveBeenCalledTimes(3);
    expect(mockAcquire).toHaveBeenLastCalledWith("video-2");
    expect(props().acquisition.track).toEqual(otherTrack);
  });

  test("a URL change invalidates the old snapshot before the next player check", async () => {
    const finishOld = deferTrackSnapshot();
    create();
    await flushPromises();
    window.history.replaceState({}, "", "/watch?v=video-2");
    finishOld("video-1", { languageCode: "ja", vssId: ".ja" });
    await flushPromises();
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    expect(mockManagers[0].destroy).not.toHaveBeenCalled();
  });

  test("a snapshot from a previous acquisition is stale even on the same video", async () => {
    const finishOld = deferTrackSnapshot();
    create();
    await flushPromises();
    await props().retryAcquisition();
    finishOld("video-1", { languageCode: "ja", vssId: ".ja" });
    await flushPromises();
    expect(mockAcquire).toHaveBeenCalledTimes(2);
    expect(mockManagers[0].destroy).not.toHaveBeenCalled();
  });

  test("a snapshot for another video cannot validate a cached track with the same ID", async () => {
    captionCacheRequest.mockResolvedValueOnce({
      entry: { ...mockResult("video-1"), trackKey: captionTrackId(mockTrack) },
      generation: 0,
    });
    mockSnapshotRequest.mockResolvedValue(trackSnapshot("other-video"));
    create();
    await flushPromises();
    expect(mockAcquire).toHaveBeenCalledWith("video-1");
    expect(props().acquisition.source).toBe("capture");
  });

  test("changed segmentation settings reuse raw captions but run segmentation again", async () => {
    const entry = {
      ...mockResult("video-1"),
      trackKey: captionTrackId(mockTrack),
      bilingual: {
        segmentationSignature: "old",
        cues: [{ start: 0, end: 1000, text: "old" }],
      },
    };
    captionCacheRequest.mockImplementation(async (action) =>
      action === "lookup" ? { entry, generation: 0 } : true
    );
    create();
    await flushPromises();
    await flushPromises();
    expect(mockAcquire).not.toHaveBeenCalled();
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 1050));
    expect(captionCacheRequest).toHaveBeenCalledWith(
      "put",
      expect.objectContaining({
        generation: 0,
        entry: expect.objectContaining({
          bilingual: expect.objectContaining({
            segmentationSignature: "signature",
          }),
        }),
      })
    );
  });

  test("translation changes preserve the complete source structure but clear old translations", async () => {
    const entry = {
      ...mockResult("video-1"),
      trackKey: captionTrackId(mockTrack),
      bilingual: {
        segmentationSignature: "signature",
        translationSignature: "old-language",
        complete: true,
        cues: [
          {
            start: 0,
            end: 1000,
            text: "cached",
            translation: "old translation",
          },
        ],
      },
    };
    captionCacheRequest.mockImplementation(async (action) =>
      action === "lookup" ? { entry, generation: 0 } : true
    );
    create();
    await flushPromises();
    await flushPromises();
    expect(eventsToSubtitles).not.toHaveBeenCalled();
    expect(mockManagers[0].formattedSubtitles).toEqual([
      expect.objectContaining({ text: "cached", translation: "" }),
    ]);
    expect(apiSummarizeContext).not.toHaveBeenCalled();
  });

  test("partial results restore immediately, rebuild chunks and persist only final source and translation results", async () => {
    const hello = {
      start: 0,
      end: 1000,
      text: "hello",
      translation: "cached translation",
    };
    const future = {
      start: 5000,
      end: 6000,
      text: "future",
      translation: "future translation",
    };
    const entry = {
      ...mockResult("video-1"),
      trackKey: captionTrackId(mockTrack),
      bilingual: {
        segmentationSignature: "signature",
        translationSignature: "translation-signature",
        complete: false,
        cues: [
          hello,
          { start: 1000, end: 2000, text: "outdated", translation: "old" },
          future,
        ],
      },
    };
    captionCacheRequest.mockImplementation(async (action) =>
      action === "lookup" ? { entry, generation: 0 } : true
    );
    let completeChunk, restoredBeforeRebuild;
    eventsToSubtitles.mockImplementation(
      async ({ onAppendSubtitles, onChunkComplete }) => {
        restoredBeforeRebuild = [...mockManagers[0].formattedSubtitles];
        onAppendSubtitles({
          subtitles: [
            {
              start: 0,
              end: 3000,
              text: "stream draft",
              translation: "unfinished",
            },
          ],
          progressed: 100,
        });
        completeChunk = onChunkComplete;
        onChunkComplete({
          subtitles: [{ ...hello, translation: "" }],
          progressed: 33,
          start: 0,
          end: 3000,
        });
        return [
          [{ ...hello, translation: "" }],
          33,
          { scheduleUntil: jest.fn() },
        ];
      }
    );
    create();
    await flushPromises();
    await flushPromises();
    expect(restoredBeforeRebuild).toEqual(
      expect.arrayContaining([
        expect.objectContaining(hello),
        expect.objectContaining(future),
      ])
    );
    expect(mockManagers[0].formattedSubtitles).toMatchObject([hello, future]);
    mockManagerSettings[0].onTranslationComplete({
      ...hello,
      translation: "final translation",
    });
    await new Promise((resolve) => setTimeout(resolve, 1050));
    const writes = captionCacheRequest.mock.calls.filter(
      ([action]) => action === "put"
    );
    const saved = writes.at(-1)[1].entry;
    expect(saved.summary).toBeUndefined();
    expect(saved.bilingual).toMatchObject({
      complete: false,
      cues: [{ ...hello, translation: "final translation" }, future],
    });
    completeChunk({
      subtitles: [future],
      progressed: 100,
      start: 5000,
      end: 6000,
    });
    provider.destroy();
    expect(
      captionCacheRequest.mock.calls
        .filter(([action]) => action === "put")
        .at(-1)[1].entry.bilingual.complete
    ).toBe(true);
  });

  test("an AI streaming translation is not persisted when the final chunk has no translation", async () => {
    eventsToSubtitles.mockImplementation(
      async ({ onAppendSubtitles, onChunkComplete }) => {
        const cue = { start: 0, end: 1000, text: "hello", translation: "" };
        onAppendSubtitles({
          subtitles: [{ ...cue, translation: "unfinished AI translation" }],
          progressed: 100,
        });
        onChunkComplete({
          subtitles: [cue],
          progressed: 100,
          start: 0,
          end: 1000,
        });
        return [[cue], 100, null];
      }
    );
    create();
    await flushPromises();
    await flushPromises();
    provider.destroy();
    const saved = captionCacheRequest.mock.calls
      .filter(([action]) => action === "put")
      .at(-1)[1].entry;
    expect(saved.bilingual.cues).toEqual([
      { start: 0, end: 1000, text: "hello", translation: "" },
    ]);
  });

  const startCaptionStream = async (initialCues) => {
    eventsToSubtitles.mockResolvedValueOnce([
      initialCues,
      10,
      { scheduleUntil: jest.fn() },
    ]);
    create({ showList: "on" });
    await flushPromises();
    return {
      onAppendSubtitles: eventsToSubtitles.mock.calls[0][0].onAppendSubtitles,
      manager: mockManagers[0],
    };
  };

  test("ordered stream cues skip reindexing and sorting the shared timeline", async () => {
    const first = { start: 0, end: 1000, text: "first" };
    const { onAppendSubtitles, manager } = await startCaptionStream([first]);
    const timeline = manager.formattedSubtitles;
    const list = YouTubeSubtitleList.mock.results[0].value;
    const map = jest.spyOn(timeline, "map");
    const sort = jest.spyOn(timeline, "sort");
    const second = { start: 1000, end: 2000, text: "second" };
    const third = { start: 2000, end: 3000, text: "third" };
    onAppendSubtitles({ subtitles: [second], progressed: 20 });
    onAppendSubtitles({ subtitles: [third], progressed: 30 });

    expect(map).not.toHaveBeenCalled();
    expect(sort).not.toHaveBeenCalled();
    map.mockRestore();
    sort.mockRestore();
    expect(timeline).toEqual([first, second, third]);
    expect(manager.appendSubtitles).toHaveBeenLastCalledWith([third]);
    expect(manager.repairChunkTranslations.mock.calls.at(-1)[0][0]).toBe(third);
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith(timeline, 30);
    expect(props().progressed).toBe(30);
  });

  test("stream corrections keep time order and report only the changed cues", async () => {
    const last = { start: 2000, end: 3000, text: "draft" };
    const { onAppendSubtitles, manager } = await startCaptionStream([last]);
    const corrected = { ...last, text: "corrected" };
    const first = { start: 0, end: 1000, text: "first" };
    const middle = { start: 1000, end: 2000, text: "middle" };
    const next = { start: 3000, end: 4000, text: "next" };
    onAppendSubtitles({ subtitles: [corrected], progressed: 20 });
    expect(manager.formattedSubtitles[0]).toBe(corrected);
    onAppendSubtitles({ subtitles: [first], progressed: 30 });
    expect(manager.formattedSubtitles).toEqual([first, corrected]);
    first.isTranslating = true;
    onAppendSubtitles({
      subtitles: [next, middle, { ...first, translation: "一" }],
      progressed: 60,
    });
    expect(manager.formattedSubtitles).toEqual([
      first,
      middle,
      corrected,
      next,
    ]);
    expect(manager.appendSubtitles).toHaveBeenLastCalledWith([
      next,
      middle,
      first,
    ]);
    expect(manager.formattedSubtitles[0]).toBe(first);
    expect(first.translation).toBe("一");
    onAppendSubtitles({ subtitles: [], progressed: 70 });
    expect(manager.appendSubtitles).toHaveBeenLastCalledWith([]);
    expect(props().progressed).toBe(70);
  });

  test("a non-finite start inside the timeline cannot hide an existing cue", async () => {
    const later = { start: 2000, end: 3000, text: "draft" };
    const invalid = { start: NaN, end: 2000, text: "invalid" };
    const earlier = { start: 0, end: 1000, text: "first" };
    const { onAppendSubtitles, manager } = await startCaptionStream([
      later,
      invalid,
      earlier,
    ]);
    const corrected = { ...later, text: "corrected" };
    onAppendSubtitles({ subtitles: [corrected], progressed: 20 });
    expect(manager.formattedSubtitles).toHaveLength(3);
    expect(manager.formattedSubtitles).toContain(corrected);
  });

  test("stream updates and final chunks retain identical objects while translating", async () => {
    let original, afterStream, afterFinal;
    eventsToSubtitles.mockImplementation(
      async ({ onAppendSubtitles, onChunkComplete }) => {
        const cue = { start: 0, end: 1000, text: "hello", translation: "" };
        onAppendSubtitles({ subtitles: [cue], progressed: 0 });
        original = mockManagers[0].formattedSubtitles[0];
        original.isTranslating = true;
        onAppendSubtitles({ subtitles: [{ ...cue }], progressed: 0 });
        afterStream = mockManagers[0].formattedSubtitles[0];
        onChunkComplete({
          subtitles: [{ ...cue }],
          progressed: 100,
          start: 0,
          end: 1000,
        });
        afterFinal = mockManagers[0].formattedSubtitles[0];
        return [[{ ...cue }], 100, null];
      }
    );
    create();
    await flushPromises();
    await flushPromises();
    expect(original).toBeDefined();
    expect(afterStream).toBe(original);
    expect(afterFinal).toBe(original);
    expect(mockManagers[0].formattedSubtitles[0]).toBe(original);
  });

  test("translation callbacks from a destroyed manager cannot change cached results", async () => {
    create();
    await flushPromises();
    await flushPromises();
    const complete = mockManagerSettings[0].onTranslationComplete;
    provider.destroy();
    const writes = captionCacheRequest.mock.calls.length;
    complete({ start: 0, end: 1000, text: "hello", translation: "stale" });
    expect(captionCacheRequest.mock.calls).toHaveLength(writes);
  });

  test("a cached different track is ignored", async () => {
    captionCacheRequest.mockImplementation(async (action) =>
      action === "lookup"
        ? {
            entry: { ...mockResult("video-1"), trackKey: "different" },
            generation: 0,
          }
        : true
    );
    create();
    await flushPromises();
    await flushPromises();
    expect(mockAcquire).toHaveBeenCalledTimes(1);
  });

  test("manual ASR waiting keeps the event loop responsive with real UI and DOM observers", async () => {
    const NativeObserver = global.MutationObserver;
    let callbacks = 0,
      stoppedByGuard = false;
    const observers = [];
    global.MutationObserver = class extends NativeObserver {
      constructor(callback) {
        super((records, observer) => {
          if (++callbacks > 80) {
            stoppedByGuard = true;
            observer.disconnect();
            return;
          }
          callback(records, observer);
        });
        observers.push(this);
      }
    };
    mockRealUi = true;
    mockDelayAsr = true;
    mockTrack = { languageCode: "en", vssId: ".en" };
    try {
      create({ asrApiSlug: "asr" });
      await flushPromises();
      const managersBefore = mockManagers.length;
      props().asrActions.start();
      document
        .querySelector("#movie_player")
        .appendChild(document.createElement("span"));
      let timerRan = false;
      await new Promise((resolve) =>
        setTimeout(() => {
          timerRan = true;
          resolve();
        }, 0)
      );
      expect(timerRan).toBe(true);
      expect(stoppedByGuard).toBe(false);
      expect(
        document.querySelector(".kiss-notification")?.textContent
      ).not.toBe("waitting_for_subtitle");
      expect(mockManagers).toHaveLength(managersBefore);
      const controller = mockAsrControllers[0];
      controller.options.onSubtitles(
        [{ start: 0, end: 1000, text: "audio", translation: "语音" }],
        { recognition: { percent: 1 } }
      );
      await flushPromises();
      expect(mockManagers).toHaveLength(managersBefore + 1);
      props().asrActions.stop();
      await flushPromises();
      const count = mockManagers.length;
      controller.options.onSubtitles(
        [{ start: 0, end: 1000, text: "late" }],
        {}
      );
      expect(mockManagers).toHaveLength(count);
    } finally {
      provider?.destroy();
      observers.forEach((observer) => observer.disconnect());
      global.MutationObserver = NativeObserver;
    }
  });
  test("ASR opens the sidebar when showList is enabled and first cues arrive", async () => {
    mockDelayAsr = true;
    mockAcquire.mockReturnValue(new Promise(() => {}));
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    props().asrActions.start();
    const asr = mockAsrControllers[0];
    expect(asr.start).toHaveBeenCalledTimes(1);
    expect(YouTubeSubtitleList).not.toHaveBeenCalled();
    asr.options.onSubtitles(
      [{ start: 0, end: 1000, text: "audio", translation: "语音" }],
      { recognition: { percent: 10 } }
    );
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
    expect(props().subtitleListVisible).toBe(true);
    YouTubeSubtitleList.mock.calls[0][2].onClose();
    expect(props().subtitleListVisible).toBe(false);
    asr.options.onSubtitles(
      [{ start: 0, end: 1000, text: "audio", translation: "语音" }],
      { recognition: { percent: 20 } }
    );
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
  });
  test("ASR start does not open the sidebar, and the list switch can reopen it during recognition", async () => {
    mockDelayAsr = true;
    create({ asrApiSlug: "asr", showList: "off" });
    await act(async () => flushPromises());
    props().asrActions.start();
    const asr = mockAsrControllers[0];
    expect(asr.start).toHaveBeenCalledTimes(1);
    expect(YouTubeSubtitleList).not.toHaveBeenCalled();
    asr.options.onSubtitles([{ start: 0, end: 1000, text: "audio" }], {
      recognition: { percent: 10 },
    });
    expect(YouTubeSubtitleList).not.toHaveBeenCalled();
    expect(props().subtitleListVisible).toBe(false);
    props().onSubtitleListToggle(true);
    const first = YouTubeSubtitleList.mock.results[0].value;
    expect(props().subtitleListVisible).toBe(true);
    expect(first.initialize).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ text: "audio" })]),
      [],
      10
    );
    expect(first.updateAsrTasks).toHaveBeenCalled();
    expect(first.selectAsrTab).not.toHaveBeenCalled();
    YouTubeSubtitleList.mock.calls[0][2].onClose();
    expect(props().subtitleListVisible).toBe(false);
    asr.options.onSubtitles([{ start: 0, end: 1000, text: "audio" }], {
      recognition: { percent: 20 },
    });
    props().asrActions.stop();
    await act(async () => flushPromises());
    props().asrActions.start();
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
    props().onSubtitleListToggle(true);
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(2);
    props().onSubtitleListToggle(false);
    expect(
      YouTubeSubtitleList.mock.results[1].value.destroy
    ).toHaveBeenCalled();
    expect(asr.active).toBe(true);
  });

  test("reopening the native list reconnects incremental translation updates across navigation", async () => {
    create({ showList: "off" });
    await act(async () => flushPromises());
    props().onSubtitleListToggle(true);
    const list = YouTubeSubtitleList.mock.results[0].value;
    const update = { index: 0, translation: "updated" };
    mockManagers.at(-1).onSubtitleUpdate(update);
    expect(list.updateSingleSubtitle).toHaveBeenCalledWith(update);
    window.dispatchEvent(new Event("yt-navigate-start"));
    window.history.replaceState({}, "", "/watch?v=video-2");
    window.dispatchEvent(new Event("yt-navigate-finish"));
    await act(async () => flushPromises());
    expect(props().subtitleListVisible).toBe(true);
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(2);
  });

  test.each([
    ["watch", true],
    ["shorts", true],
    ["shorts", false],
  ])(
    "manual list visibility persists between %s videos with ASR support=%s until reload",
    async (mode, supported) => {
      mockAsrSupported = supported;
      const path = (id) =>
        mode === "shorts" ? `/shorts/${id}` : `/watch?v=${id}`;
      window.history.replaceState({}, "", path("video-1"));
      const player = document.getElementById("movie_player");
      if (mode === "shorts") {
        player.id = "shorts-player";
        player.className = "html5-video-player";
      }
      mockTrack = null;
      mockAcquire.mockRejectedValue(
        Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
      );
      create({ showList: "mobile_off", asrApiSlug: "-" });
      await flushPromises();
      expect(props().subtitleListVisible).toBe(false);
      props().onSubtitleListToggle(true);
      for (const id of ["video-2", "video-3"]) {
        window.dispatchEvent(new Event("yt-navigate-start"));
        window.history.replaceState({}, "", path(id));
        window.dispatchEvent(new Event("yt-navigate-finish"));
        await flushPromises();
        expect(props().subtitleListVisible).toBe(true);
      }
      YouTubeSubtitleList.mock.calls.at(-1)[2].onClose();
      mockTrack = { languageCode: "en", vssId: ".en" };
      mockAcquire.mockImplementation(async (id) => mockResult(id));
      window.dispatchEvent(new Event("yt-navigate-start"));
      window.history.replaceState({}, "", path("video-4"));
      window.dispatchEvent(new Event("yt-navigate-finish"));
      await flushPromises();
      expect(props().subtitleListVisible).toBe(false);
      // A new provider simulates a reload and restores the global desktop default.
      provider.destroy();
      create({ showList: "mobile_off", asrApiSlug: "-" });
      await flushPromises();
      expect(props().subtitleListVisible).toBe(true);
    }
  );

  test("ASR clears native captions immediately and streams originals, translations and empty progress", async () => {
    mockTrack = { languageCode: "en", vssId: ".en" };
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    const list = YouTubeSubtitleList.mock.results.at(-1).value;
    const nativeManager = mockManagers.at(-1);
    expect(nativeManager.formattedSubtitles[0].text).toBe("hello");
    mockDelayAsr = true;
    props().asrActions.start();
    expect(nativeManager.destroy).toHaveBeenCalled();
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith([], 0);
    expect(props().progressed).toBe(0);
    const controller = mockAsrControllers[0];
    controller.options.onSubtitles([], { recognition: { percent: 5 } });
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith([], 5);
    expect(props().progressed).toBe(5);
    const original = [
      { start: 0, end: 1000, text: "Fresh speech", translation: "" },
    ];
    controller.options.onSubtitles(original, { recognition: { percent: 10 } });
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith(original, 10);
    expect(mockManagers.at(-1).formattedSubtitles).toEqual(original);
    const translated = [{ ...original[0], translation: "新译文" }];
    controller.options.onSubtitles(translated, {
      recognition: { percent: 10 },
    });
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith(translated, 10);
    expect(mockManagers.at(-1).formattedSubtitles).toEqual(translated);
    props().asrActions.stop();
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ text: "hello", translation: "你好" }),
      ]),
      100
    );
  });

  test("partial native captions rebuild scheduling after ASR and reject old callbacks", async () => {
    mockTrack = { languageCode: "en", vssId: ".en" };
    const firstScheduler = { scheduleUntil: jest.fn() };
    const nextScheduler = { scheduleUntil: jest.fn() };
    const cue = { start: 0, end: 1000, text: "hello", translation: "你好" };
    eventsToSubtitles.mockResolvedValueOnce([[cue], 25, firstScheduler]);
    eventsToSubtitles.mockResolvedValueOnce([[cue], 25, nextScheduler]);
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    const originalCall = eventsToSubtitles.mock.calls[0][0];
    props().asrActions.start();
    expect(originalCall.signal.aborted).toBe(true);
    originalCall.onAppendSubtitles({
      subtitles: [{ ...cue, text: "stale" }],
      progressed: 100,
    });
    expect(mockManagers.at(-1).formattedSubtitles[0].text).toBe("audio");
    document.querySelector("video").currentTime = 120;
    props().asrActions.stop();
    expect(mockManagers.at(-1).formattedSubtitles[0].text).toBe("hello");
    await act(async () => flushPromises());
    expect(eventsToSubtitles).toHaveBeenCalledTimes(2);
    const resumed = eventsToSubtitles.mock.calls[1][0];
    expect(resumed.signal).not.toBe(originalCall.signal);
    expect(resumed.signal.aborted).toBe(false);
    expect(nextScheduler.scheduleUntil).toHaveBeenCalledWith(120000, 90);
    mockManagers
      .at(-1)
      .setting.onSubtitleTimeWindow({ currentTimeMs: 240000, preTrans: 30 });
    expect(nextScheduler.scheduleUntil).toHaveBeenLastCalledWith(240000, 30);
  });

  test("stopping ASR immediately restores native bilingual captions without reacquisition", async () => {
    mockTrack = { languageCode: "en", vssId: ".en" };
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    const list = YouTubeSubtitleList.mock.results.at(-1).value;
    const native = mockManagers
      .at(-1)
      .formattedSubtitles.map((cue) => ({ ...cue }));
    expect(native[0].text).toBe("hello");
    const calls = mockAcquire.mock.calls.length;
    props().asrActions.start();
    expect(mockManagers.at(-1).formattedSubtitles[0].text).toBe("audio");
    props().asrActions.stop();
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith(native, 100);
    expect(mockManagers.at(-1).formattedSubtitles).toEqual(native);
    expect(mockManagers.at(-1).setting.managedTranslations).toBe(false);
    expect(mockAcquire).toHaveBeenCalledTimes(calls);
    props().asrActions.start();
    props().asrActions.stop();
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith(native, 100);
    expect(mockAcquire).toHaveBeenCalledTimes(calls);
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);
  });

  test("native snapshot is invalidated when translation service changes during ASR", async () => {
    mockTrack = { languageCode: "en", vssId: ".en" };
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    props().asrActions.start();
    provider.updateSetting({ name: "apiSlug", value: apiB.apiSlug });
    const calls = mockAcquire.mock.calls.length;
    props().asrActions.stop();
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(calls + 1);
  });

  test("video changes cannot restore the previous video's native caption snapshot", async () => {
    mockTrack = { languageCode: "en", vssId: ".en" };
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    props().asrActions.start();
    mockAcquire.mockReturnValue(new Promise(() => {}));
    window.dispatchEvent(new Event("yt-navigate-start"));
    window.history.replaceState({}, "", "/watch?v=video-2");
    window.dispatchEvent(new Event("yt-navigate-finish"));
    await act(async () => flushPromises());
    props().onSubtitleListToggle(true);
    props().asrActions.start();
    props().asrActions.stop();
    const list = YouTubeSubtitleList.mock.results.at(-1).value;
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith([], 0);
  });

  test("stopping ASR without a native snapshot can retry failed caption acquisition", async () => {
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    mockAcquire.mockRejectedValueOnce(
      Object.assign(new Error("timeout"), { code: "TIMEOUT" })
    );
    props().asrActions.stop();
    await act(async () => flushPromises());
    const list = YouTubeSubtitleList.mock.results.at(-1).value;
    expect(list.updateCaptionState).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: "error" })
    );
    await YouTubeSubtitleList.mock.calls.at(-1)[2].retryCaptions();
    await act(async () => flushPromises());
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ text: "hello", translation: "你好" }),
      ]),
      100
    );
    expect(props().acquisition.phase).toBe("ready");
  });

  test("fresh ASR originals and translations replace the bilingual list incrementally", async () => {
    mockDelayAsr = true;
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    props().asrActions.start();
    mockAcquire.mockClear();
    const controller = mockAsrControllers[0];
    const list = YouTubeSubtitleList.mock.results.at(-1).value;
    const original = [
      { start: 0, end: 1000, text: "Fresh speech", translation: "" },
    ];
    controller.options.onSubtitles(original, { recognition: { percent: 50 } });
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith(original, 50);
    const manager = mockManagers.at(-1);
    const translated = [
      { ...original[0], translation: "新识别译文" },
      { start: 1000, end: 2000, text: "Next speech", translation: "下一句" },
    ];
    controller.options.onSubtitles(translated, {
      recognition: { percent: 100 },
    });
    expect(list.setBilingualSubtitles).toHaveBeenLastCalledWith(
      translated,
      100
    );
    expect(manager.formattedSubtitles).toEqual(translated);
    expect(manager.appendSubtitles).toHaveBeenLastCalledWith(translated);
    expect(manager.setting.managedTranslations).toBe(true);
    expect(mockAcquire).not.toHaveBeenCalled();
  });

  test("automatic captions keep translating while ASR waits for manual start", async () => {
    document
      .querySelector(".ytp-subtitles-button")
      .setAttribute("aria-pressed", "false");
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    expect(mockAsrControllers[0].start).not.toHaveBeenCalled();
    expect(mockManagers.at(-1).formattedSubtitles[0].text).toBe("hello");
    expect(
      YouTubeSubtitleList.mock.results[0].value.selectAsrTab
    ).not.toHaveBeenCalled();
    props().asrActions.start();
    expect(mockAsrControllers[0].start).toHaveBeenCalledTimes(1);
    expect(mockManagerSettings.at(-1).managedTranslations).toBe(true);
    expect(props().asr.active).toBe(true);
    document.querySelector(".ytp-subtitles-button").click();
    await act(async () => flushPromises());
    expect(mockAsrControllers[0].active).toBe(true);
  });

  test.each(["/watch?v=video-1", "/shorts/video-1"])(
    "default settings never open an empty list at %s, including translation reopening and polling",
    async (path) => {
      window.history.replaceState({}, "", path);
      const player = document.getElementById("movie_player");
      player.className = "html5-video-player";
      if (path.startsWith("/shorts/")) player.id = "shorts-player";
      player.getVideoData = () => ({ video_id: "video-1" });
      mockTrack = null;
      mockAcquire.mockRejectedValue(
        Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
      );
      create({ showList: "mobile_off", asrApiSlug: "-" });
      await flushPromises();
      expect(mockAcquire).toHaveBeenCalled();
      expect(YouTubeSubtitleList).not.toHaveBeenCalled();
      provider.updateSetting({ name: "autoTranslate", value: false });
      provider.updateSetting({ name: "autoTranslate", value: true });
      await flushPromises();
      player.append(document.createElement("span"));
      await flushPromises();
      expect(YouTubeSubtitleList).not.toHaveBeenCalled();
      expect(props().subtitleListVisible).toBe(false);
    }
  );

  test("configured ASR does not open a list during caption loading, and opens when manually started cues arrive", async () => {
    mockAcquire.mockReturnValue(new Promise(() => {}));
    create({ showList: "on", asrApiSlug: "asr" });
    await flushPromises();
    expect(YouTubeSubtitleList).not.toHaveBeenCalled();
    props().asrActions.start();
    expect(mockManagers.at(-1).formattedSubtitles[0].text).toBe("audio");
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
    expect(props().subtitleListVisible).toBe(true);
  });

  test("manual empty list reopens immediately after translation resumes without ASR support", async () => {
    mockAsrSupported = false;
    mockAcquire.mockRejectedValue(
      Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
    );
    create({ showList: "off" });
    await flushPromises();
    props().onSubtitleListToggle(true);
    expect(props().subtitleListVisible).toBe(true);
    expect(YouTubeSubtitleList.mock.calls[0][2].asrActions).toBeNull();
    provider.updateSetting({ name: "autoTranslate", value: false });
    expect(props().subtitleListVisible).toBe(false);
    provider.updateSetting({ name: "autoTranslate", value: true });
    expect(props().subtitleListVisible).toBe(true);
    props().onSubtitleListToggle(false);
    expect(props().subtitleListVisible).toBe(false);
  });

  test("sidebar offers ASR while inactive without creating an unconfigured controller", async () => {
    mockTrack = { languageCode: "en", vssId: ".en" };
    create({ showList: "on" });
    await flushPromises();
    expect(mockAsrControllers).toHaveLength(0);
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
    const list = YouTubeSubtitleList.mock.results[0].value;
    expect(list.asrActions.start).toEqual(expect.any(Function));
    expect(list.updateAsrState).toHaveBeenCalledWith(
      expect.objectContaining({ active: false, available: false })
    );
    expect(list.selectAsrTab).not.toHaveBeenCalled();
    provider.updateSetting({ name: "autoTranslate", value: false });
    expect(list.destroy).toHaveBeenCalledTimes(1);
  });

  test("sidebar survives ASR start and stop and remains closed after an explicit user close", async () => {
    mockTrack = { languageCode: "en", vssId: ".en" };
    mockDelayAsr = true;
    create({ showList: "on", asrApiSlug: "asr" });
    await flushPromises();
    const list = YouTubeSubtitleList.mock.results[0].value;
    expect(list.updateAsrState).toHaveBeenCalledWith(
      expect.objectContaining({ active: false, available: true })
    );
    list.asrActions.start();
    expect(list.selectAsrTab).not.toHaveBeenCalled();
    expect(list.updateAsrState).toHaveBeenLastCalledWith(
      expect.objectContaining({ active: true })
    );
    list.asrActions.stop();
    expect(list.updateAsrState).toHaveBeenLastCalledWith(
      expect.objectContaining({ active: false })
    );
    expect(list.destroy).not.toHaveBeenCalled();
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
    expect(list.setBilingualSubtitles).toHaveBeenCalledWith([], 0);
    YouTubeSubtitleList.mock.calls[0][2].onClose();
    document
      .querySelector("#movie_player")
      .append(document.createElement("span"));
    await flushPromises();
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
  });
  test("the ASR menu entry is exposed even when no ASR service is configured", async () => {
    create();
    await act(async () => flushPromises());
    expect(props().asr).toMatchObject({ available: false, active: false });
    expect(props().asrActions).toBeNull();
    expect(mockAsrControllers).toHaveLength(0);
  });

  test.each([undefined, "-", "asr"])(
    "no captions waits for manual start with service %s and respects tab choice and close",
    async (asrApiSlug) => {
      const available = !!asrApiSlug && asrApiSlug !== "-";
      mockTrack = null;
      mockAcquire.mockRejectedValue(
        Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
      );
      create({ asrApiSlug, showList: "on" });
      await flushPromises();
      if (!available) {
        expect(YouTubeSubtitleList).not.toHaveBeenCalled();
        expect(mockAsrControllers).toHaveLength(0);
        return;
      }
      const list = YouTubeSubtitleList.mock.results[0].value;
      expect(list.selectAsrTab).toHaveBeenCalledTimes(1);
      expect(list.updateAsrState).toHaveBeenCalledWith(
        expect.objectContaining({ active: false, available })
      );
      if (available) expect(mockAsrControllers[0].start).not.toHaveBeenCalled();
      else expect(mockAsrControllers).toHaveLength(0);
      const options = YouTubeSubtitleList.mock.calls[0][2];
      options.retryCaptions();
      await flushPromises();
      expect(list.selectAsrTab).toHaveBeenCalledTimes(available ? 1 : 0);
      options.onClose();
      options.retryCaptions();
      await flushPromises();
      expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
    }
  );

  test.each([undefined, "-", "asr"])(
    "no captions never opens a disabled list with ASR service %s, including navigation",
    async (asrApiSlug) => {
      mockTrack = null;
      mockAcquire.mockRejectedValue(
        Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
      );
      create({ asrApiSlug, showList: "off" });
      await flushPromises();
      window.dispatchEvent(new Event("yt-navigate-start"));
      window.history.replaceState({}, "", "/shorts/video-2");
      window.dispatchEvent(new Event("yt-navigate-finish"));
      await flushPromises();
      expect(YouTubeSubtitleList).not.toHaveBeenCalled();
    }
  );

  test.each(["on", "mobile_off"])(
    "Shorts with configured ASR and showList=%s does not auto-open on NO_SUBTITLES across polling, DOM mutations, and swipes",
    async (showList) => {
      jest.useFakeTimers();
      try {
        const flushAsync = async () => {
          for (let i = 0; i < 8; i++) await Promise.resolve();
        };
        let currentId = "short-1";
        window.history.replaceState({}, "", `/shorts/${currentId}`);
        const player = document.getElementById("movie_player");
        player.id = "shorts-player";
        player.className = "html5-video-player";
        player.getVideoData = () => ({ video_id: currentId });
        mockTrack = null;
        mockAcquire.mockRejectedValue(
          Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
        );
        create({ asrApiSlug: "asr", showList });
        await flushAsync();
        expect(mockAcquire).toHaveBeenLastCalledWith("short-1");
        expect(props().acquisition).toMatchObject({
          phase: "empty",
          code: "NO_SUBTITLES",
        });
        expect(YouTubeSubtitleList).not.toHaveBeenCalled();
        expect(props().subtitleListVisible).toBe(false);

        // 1 秒轮询会再次调用 #checkPlayer -> #ensureSubtitleList，不能借 canRecommendAsr 自动弹窗。
        jest.advanceTimersByTime(1000);
        await flushAsync();
        expect(YouTubeSubtitleList).not.toHaveBeenCalled();

        // DOM 变更触发 MutationObserver -> #checkPlayer -> #ensureSubtitleList，仍不得自动弹窗。
        document.body.appendChild(document.createElement("div"));
        await flushAsync();
        expect(YouTubeSubtitleList).not.toHaveBeenCalled();

        // 上下滑切到下一个无字幕 Short 后依然保持不自动弹出。
        currentId = "short-2";
        window.dispatchEvent(new Event("yt-navigate-start"));
        window.history.replaceState({}, "", `/shorts/${currentId}`);
        window.dispatchEvent(new Event("yt-navigate-finish"));
        await flushAsync();
        jest.advanceTimersByTime(1000);
        await flushAsync();
        expect(mockAcquire).toHaveBeenLastCalledWith("short-2");
        expect(props().acquisition).toMatchObject({
          phase: "empty",
          code: "NO_SUBTITLES",
        });
        expect(YouTubeSubtitleList).not.toHaveBeenCalled();
        expect(props().subtitleListVisible).toBe(false);
        expect(mockAsrControllers[0].start).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    }
  );

  test("manual list toggle and manual ASR start still work on captionless Shorts", async () => {
    let currentId = "short-1";
    window.history.replaceState({}, "", `/shorts/${currentId}`);
    const player = document.getElementById("movie_player");
    player.id = "shorts-player";
    player.className = "html5-video-player";
    player.getVideoData = () => ({ video_id: currentId });
    mockTrack = null;
    mockAcquire.mockRejectedValue(
      Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
    );
    create({ asrApiSlug: "asr", showList: "on" });
    await flushPromises();
    expect(YouTubeSubtitleList).not.toHaveBeenCalled();
    expect(props().subtitleListVisible).toBe(false);

    props().onSubtitleListToggle(true);
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
    expect(props().subtitleListVisible).toBe(true);
    const firstList = YouTubeSubtitleList.mock.results[0].value;
    expect(firstList.selectAsrTab).not.toHaveBeenCalled();
    expect(firstList.updateAsrState).toHaveBeenCalledWith(
      expect.objectContaining({ available: true, active: false })
    );

    // 手动打开后在 Shorts 间切换仍应保持展开状态。
    currentId = "short-2";
    window.dispatchEvent(new Event("yt-navigate-start"));
    window.history.replaceState({}, "", `/shorts/${currentId}`);
    window.dispatchEvent(new Event("yt-navigate-finish"));
    await flushPromises();
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(2);
    expect(props().subtitleListVisible).toBe(true);
    const secondList = YouTubeSubtitleList.mock.results[1].value;
    expect(secondList.selectAsrTab).not.toHaveBeenCalled();

    // 手动点击开启音频识别后应正常工作并把识别结果同步到列表。
    props().asrActions.start();
    expect(mockAsrControllers[0].start).toHaveBeenCalledTimes(1);
    expect(props().asr.active).toBe(true);
    expect(secondList.setBilingualSubtitles).toHaveBeenCalledWith(
      [expect.objectContaining({ text: "audio", translation: "语音" })],
      100
    );
  });

  test("regular watch still auto-suggests the ASR tab once on NO_SUBTITLES after a captionless Short", async () => {
    const player = document.getElementById("movie_player");
    player.id = "shorts-player";
    player.className = "html5-video-player";
    player.getVideoData = () => ({ video_id: "short-1" });
    window.history.replaceState({}, "", "/shorts/short-1");
    mockTrack = null;
    mockAcquire.mockRejectedValue(
      Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
    );
    create({ asrApiSlug: "asr", showList: "on" });
    await flushPromises();
    expect(YouTubeSubtitleList).not.toHaveBeenCalled();

    // 切回普通 /watch 无字幕视频时仍应自动打开面板并推荐一次 ASR 标签页。
    player.id = "movie_player";
    player.getVideoData = () => ({ video_id: "video-2" });
    window.dispatchEvent(new Event("yt-navigate-start"));
    window.history.replaceState({}, "", "/watch?v=video-2");
    window.dispatchEvent(new Event("yt-navigate-finish"));
    await flushPromises();
    expect(YouTubeSubtitleList).toHaveBeenCalledTimes(1);
    const list = YouTubeSubtitleList.mock.results[0].value;
    expect(list.selectAsrTab).toHaveBeenCalledTimes(1);
    YouTubeSubtitleList.mock.calls[0][2].retryCaptions();
    await flushPromises();
    expect(list.selectAsrTab).toHaveBeenCalledTimes(1);
  });

  test("an unavailable configured service does not suggest ASR", async () => {
    mockAcquire.mockReturnValue(new Promise(() => {}));
    create({ asrApiSlug: "asr", showList: "on" });
    await flushPromises();
    mockAsrControllers[0].service = () => undefined;
    mockAcquire.mockRejectedValue(
      Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
    );
    props().retryAcquisition();
    await flushPromises();
    expect(YouTubeSubtitleList).not.toHaveBeenCalled();
  });

  test("human captions retain priority and unknown metadata is not treated as no captions", async () => {
    mockTrack = { languageCode: "en", vssId: ".en" };
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    expect(mockAsrControllers[0].start).not.toHaveBeenCalled();
    expect(
      YouTubeSubtitleList.mock.results[0].value.selectAsrTab
    ).not.toHaveBeenCalled();
    provider.destroy();
    mockAcquire.mockClear();
    mockTrack.kind = "asr";
    mockSnapshotReady = false;
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    expect(mockAsrControllers[1].start).not.toHaveBeenCalled();
    expect(
      YouTubeSubtitleList.mock.results.at(-1).value.selectAsrTab
    ).not.toHaveBeenCalled();
  });

  test("video changes reset ASR to manual start and keep the subtitle tab when captions exist", async () => {
    create({ asrApiSlug: "asr", showList: "on" });
    await act(async () => flushPromises());
    props().asrActions.start();
    props().asrActions.stop();
    await act(async () => flushPromises());
    expect(mockAsrControllers[0].active).toBe(false);
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("yt-navigate-start"));
    window.history.replaceState({}, "", "/watch?v=video-2");
    window.dispatchEvent(new Event("yt-navigate-finish"));
    await act(async () => flushPromises());
    expect(mockAsrControllers[0].start).toHaveBeenCalledTimes(1);
    expect(mockAsrControllers[0].active).toBe(false);
    expect(
      YouTubeSubtitleList.mock.results.at(-1).value.selectAsrTab
    ).not.toHaveBeenCalled();
  });

  test("caption loading errors do not suggest ASR", async () => {
    mockAcquire.mockRejectedValue(
      Object.assign(new Error("network"), { code: "NETWORK" })
    );
    create({ asrApiSlug: "asr", showList: "on" });
    await flushPromises();
    expect(props().acquisition.code).toBe("NETWORK");
    expect(YouTubeSubtitleList).not.toHaveBeenCalled();
    expect(mockAsrControllers[0].start).not.toHaveBeenCalled();
  });

  test("translation reopening remembers ASR intent until ASR is explicitly disabled", async () => {
    mockTrack = { languageCode: "en", vssId: ".en" };
    create({ asrApiSlug: "asr" });
    await act(async () => flushPromises());
    props().asrActions.start();
    const asr = mockAsrControllers[0];
    expect(asr.start).toHaveBeenCalledTimes(1);
    provider.updateSetting({ name: "autoTranslate", value: false });
    provider.updateSetting({ name: "autoTranslate", value: true });
    await act(async () => flushPromises());
    expect(asr.start).toHaveBeenCalledTimes(2);
    props().asrActions.stop();
    await act(async () => flushPromises());
    provider.updateSetting({ name: "autoTranslate", value: false });
    provider.updateSetting({ name: "autoTranslate", value: true });
    await act(async () => flushPromises());
    expect(asr.start).toHaveBeenCalledTimes(2);
    expect(asr.active).toBe(false);
  });

  test("native translation reopening fetches the current track and respects known cooldown", async () => {
    create();
    await act(async () => flushPromises());
    provider.updateSetting({ name: "autoTranslate", value: false });
    mockTrack = { languageCode: "ja", vssId: ".ja" };
    provider.updateSetting({ name: "autoTranslate", value: true });
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(2);
    expect(props().acquisition.track.languageCode).toBe("ja");
    mockAcquire.mockRejectedValueOnce(
      Object.assign(new Error(), {
        code: "RATE_LIMITED",
        cooldownUntil: Date.now() + 60000,
      })
    );
    await props().retryAcquisition();
    provider.updateSetting({ name: "autoTranslate", value: false });
    provider.updateSetting({ name: "autoTranslate", value: true });
    const cc = document.querySelector(".ytp-subtitles-button");
    cc.dispatchEvent(new Event("pointerdown"));
    cc.setAttribute("aria-pressed", "false");
    await act(async () => flushPromises());
    cc.setAttribute("aria-pressed", "true");
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(3);
    expect(props().acquisition.phase).toBe("cooldown");
  });

  test("does not fetch when disabled and uses the selected page service when enabled", async () => {
    const onSubtitlePositionChange = jest.fn();
    create({ autoTranslate: false, onSubtitlePositionChange });
    await act(async () => flushPromises());
    expect(mockAcquire).not.toHaveBeenCalled();
    provider.updateSetting({ name: "apiSlug", value: "api-b" });
    provider.updateSetting({ name: "autoTranslate", value: true });
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    expect(eventsToSubtitles.mock.calls[0][0].setting).toMatchObject({
      apiSlug: "api-b",
      forceSubtitleRetranslate: true,
    });
    expect(props().acquisition.phase).toBe("ready");
    expect(mockManagerSettings).toHaveLength(1);
    mockManagerSettings[0].onSubtitlePositionChange(0.3);
    expect(onSubtitlePositionChange).toHaveBeenCalledWith(0.3);
    const signal = eventsToSubtitles.mock.calls[0][0].signal;
    provider.updateSetting({ name: "apiSlug", value: "api-a" });
    await act(async () => flushPromises());
    expect(signal.aborted).toBe(true);
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);
    expect(mockManagerSettings.at(-1).apiSlug).toBe("api-a");
  });

  test("manual CC off cancels the session and is not reopened by DOM updates", async () => {
    create();
    await act(async () => flushPromises());
    const cc = document.querySelector(".ytp-subtitles-button");
    const click = jest.spyOn(cc, "click");
    cc.dispatchEvent(new Event("pointerdown"));
    cc.setAttribute("aria-pressed", "false");
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("cc_off");
    document.body.appendChild(document.createElement("span"));
    await act(async () => flushPromises());
    mockCapture({
      videoId: "video-1",
      url: "https://www.youtube.com/api/timedtext?v=video-1&lang=en&kind=asr",
      response: JSON.stringify({ events: mockResult("video-1").events }),
    });
    expect(click).not.toHaveBeenCalled();
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    expect(mockManagers[0].destroy).toHaveBeenCalled();
    cc.setAttribute("aria-pressed", "true");
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(2);
  });

  describe("programmatic CC off", () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    const start = async (setting, phase = "ready") => {
      await act(async () => {
        create(setting);
      });
      expect(props().acquisition.phase).toBe(phase);
      return document.querySelector(".ytp-subtitles-button");
    };
    const setCc = async (cc, pressed) => {
      await act(async () => {
        cc.setAttribute("aria-pressed", pressed);
      });
    };

    test("stops once after sustained off and resumes when CC returns", async () => {
      const cc = await start();
      await setCc(cc, "false");
      jest.advanceTimersByTime(800);
      expect(mockManagers[0].destroy).not.toHaveBeenCalled();
      await setCc(cc, "false");
      jest.advanceTimersByTime(200);
      expect(props().acquisition.phase).toBe("cc_off");
      expect(mockManagers[0].destroy).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(2000);
      expect(mockAcquire).toHaveBeenCalledTimes(1);

      await setCc(cc, "true");
      expect(mockAcquire).toHaveBeenCalledTimes(2);
      expect(props().acquisition.phase).toBe("ready");
    });

    test("ignores a brief off during track initialization", async () => {
      const cc = await start();
      await setCc(cc, "false");
      jest.advanceTimersByTime(500);
      await setCc(cc, "true");
      jest.advanceTimersByTime(1000);
      expect(props().acquisition.phase).toBe("ready");
      expect(mockManagers[0].destroy).not.toHaveBeenCalled();
      expect(mockAcquire).toHaveBeenCalledTimes(1);
    });

    test("keeps an in-flight acquisition when CC quickly returns", async () => {
      let finish;
      mockAcquire.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      const cc = await start({}, "loading");
      await setCc(cc, "false");
      await setCc(cc, "true");
      expect(props().acquisition.phase).toBe("loading");
      await act(async () => {
        finish(mockResult("video-1"));
      });
      expect(props().acquisition.phase).toBe("ready");
      expect(mockAcquire).toHaveBeenCalledTimes(1);
    });

    test.each([
      ["NO_SUBTITLES", "empty"],
      ["TRACK_UNAVAILABLE", "error"],
    ])(
      "retries %s when CC returns before confirmation",
      async (code, phase) => {
        mockAcquire.mockRejectedValueOnce(Object.assign(new Error(), { code }));
        const cc = await start({}, phase);
        await setCc(cc, "false");
        jest.advanceTimersByTime(500);
        cc.dispatchEvent(new Event("pointerdown"));
        await setCc(cc, "true");
        jest.advanceTimersByTime(1000);
        expect(props().acquisition.phase).toBe("ready");
        expect(mockAcquire).toHaveBeenCalledTimes(2);
      }
    );

    test("preserves cooldown when CC returns through an unknown state", async () => {
      mockAcquire.mockRejectedValueOnce(
        Object.assign(new Error(), {
          code: "RATE_LIMITED",
          cooldownUntil: Date.now() + 60000,
        })
      );
      const cc = await start({}, "error");
      await setCc(cc, "false");
      await act(async () => {
        cc.removeAttribute("aria-pressed");
      });
      await setCc(cc, "true");
      expect(props().acquisition.phase).toBe("cooldown");
      expect(mockAcquire).toHaveBeenCalledTimes(1);
    });

    test("repeated off does not undo an explicit translation restart", async () => {
      const cc = await start();
      await setCc(cc, "false");
      jest.advanceTimersByTime(500);
      await act(async () => {
        provider.updateSetting({ name: "autoTranslate", value: false });
        provider.updateSetting({ name: "autoTranslate", value: true });
      });
      await setCc(cc, "false");
      jest.advanceTimersByTime(2000);
      expect(props().acquisition.phase).toBe("ready");
      expect(mockAcquire).toHaveBeenCalledTimes(2);
    });

    test("requires a fresh confirmation after a missing aria-pressed", async () => {
      const cc = await start();
      await setCc(cc, "false");
      jest.advanceTimersByTime(500);
      await act(async () => {
        cc.removeAttribute("aria-pressed");
      });
      await setCc(cc, "false");
      jest.advanceTimersByTime(500);
      expect(props().acquisition.phase).toBe("ready");
      jest.advanceTimersByTime(500);
      expect(props().acquisition.phase).toBe("cc_off");
    });

    test("discards pending stops on button replacement and teardown", async () => {
      const cc = await start();
      const replacement = cc.cloneNode();
      await setCc(cc, "false");
      cc.replaceWith(replacement);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(props().acquisition.phase).toBe("ready");
      await setCc(replacement, "false");
      provider.destroy();
      mockCancel.mockClear();
      jest.advanceTimersByTime(1000);
      expect(mockCancel).not.toHaveBeenCalled();
    });

    test("rechecks a player reattached after confirmation expired", async () => {
      const cc = await start();
      const player = document.getElementById("movie_player");
      await setCc(cc, "false");
      player.remove();
      jest.advanceTimersByTime(1000);
      expect(props().acquisition.phase).toBe("ready");
      document.body.appendChild(player);
      jest.advanceTimersByTime(1000);
      expect(props().acquisition.phase).toBe("cc_off");
    });

    test("does not carry a pending stop to a new video using the same button", async () => {
      const cc = await start();
      await setCc(cc, "false");
      jest.advanceTimersByTime(500);
      window.dispatchEvent(new Event("yt-navigate-start"));
      window.history.replaceState({}, "", "/watch?v=video-2");
      cc.setAttribute("aria-pressed", "true");
      await act(async () => {
        window.dispatchEvent(new Event("yt-navigate-finish"));
      });
      await setCc(cc, "false");
      jest.advanceTimersByTime(500);
      expect(props().acquisition.phase).toBe("ready");
      jest.advanceTimersByTime(500);
      expect(props().acquisition.phase).toBe("cc_off");
    });

    test("keeps translating while a usable ASR service awaits manual start", async () => {
      const cc = await start({ asrApiSlug: "asr" });
      await setCc(cc, "false");
      jest.advanceTimersByTime(2000);
      expect(props().acquisition.phase).toBe("ready");
      expect(mockManagers[0].destroy).not.toHaveBeenCalled();
    });

    test("rechecks ASR availability before stopping", async () => {
      mockAsrService = null;
      const cc = await start({ asrApiSlug: "asr" });
      await setCc(cc, "false");
      mockAsrService = { apiSlug: "asr" };
      jest.advanceTimersByTime(1000);
      expect(props().acquisition.phase).toBe("ready");
    });
  });

  test("does not translate while YouTube CC is off at startup and starts once CC is turned on", async () => {
    document.body.innerHTML =
      '<div id="movie_player"><video></video><div class="ytp-right-controls"><button class="ytp-subtitles-button" aria-pressed="false"></button></div></div>';
    create();
    await act(async () => flushPromises());
    expect(mockAcquire).not.toHaveBeenCalled();
    expect(props().acquisition.phase).toBe("idle");
    const cc = document.querySelector(".ytp-subtitles-button");
    cc.setAttribute("aria-pressed", "true");
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    expect(props().acquisition.phase).toBe("ready");
  });

  test("mobile: finds the CC button in the sibling control bar and respects its off state", async () => {
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      writable: true,
      value: new URL("https://m.youtube.com/watch?v=video-1"),
    });
    try {
      document.body.innerHTML = `
        <div id="player-container-id" class="player-container">
          <div id="player"><div class="html5-video-player"><video></video></div></div>
          <div id="player-control-container">
            <button class="ytmClosedCaptioningButtonButton" aria-pressed="false" aria-label="Subtitles/CC turned off"></button>
          </div>
        </div>`;
      create();
      await act(async () => flushPromises());
      expect(mockAcquire).not.toHaveBeenCalled();
      expect(props().acquisition.phase).toBe("idle");
      const cc = document.querySelector(".ytmClosedCaptioningButtonButton");
      cc.setAttribute("aria-pressed", "true");
      await act(async () => flushPromises());
      expect(mockAcquire).toHaveBeenCalledTimes(1);
      expect(props().acquisition.phase).toBe("ready");
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });

  test("mobile: sustained CC off in sibling control bar stops translation after confirmation", async () => {
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      writable: true,
      value: new URL("https://m.youtube.com/watch?v=video-1"),
    });
    jest.useFakeTimers();
    try {
      document.body.innerHTML = `
        <div id="player-container-id" class="player-container">
          <div id="player"><div class="html5-video-player"><video></video></div></div>
          <div id="player-control-container">
            <button class="ytmClosedCaptioningButtonButton" aria-pressed="true" aria-label="Subtitles/CC turned on"></button>
          </div>
        </div>`;
      await act(async () => {
        create();
      });
      expect(props().acquisition.phase).toBe("ready");
      const cc = document.querySelector(".ytmClosedCaptioningButtonButton");
      await act(async () => {
        cc.setAttribute("aria-pressed", "false");
      });
      jest.advanceTimersByTime(999);
      expect(props().acquisition.phase).toBe("ready");
      jest.advanceTimersByTime(1);
      // CC 在兄弟控制栏内，延迟确认也必须跨节点找到同一按钮。
      expect(props().acquisition.phase).toBe("cc_off");
      expect(mockManagers[0].destroy).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
      Object.defineProperty(window, "location", {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });

  test("stops an acquisition which started before the CC button appeared", async () => {
    document.body.innerHTML =
      '<div id="movie_player"><video></video><div class="ytp-right-controls"></div></div>';
    let finishAcquire;
    mockAcquire.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishAcquire = resolve;
        })
    );
    create();
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(1);

    document.querySelector(".ytp-right-controls").innerHTML =
      '<button class="ytp-subtitles-button" aria-pressed="false"></button>';
    await act(async () => flushPromises());
    expect(mockCancel).toHaveBeenCalled();
    expect(props().acquisition.phase).toBe("cc_off");

    finishAcquire(mockResult("video-1"));
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    expect(props().acquisition.phase).toBe("cc_off");
  });

  test("stops the renderer when the CC control is rebuilt while off", async () => {
    create();
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("ready");

    const oldCc = document.querySelector(".ytp-subtitles-button");
    const freshCc = document.createElement("button");
    freshCc.className = "ytp-subtitles-button";
    freshCc.setAttribute("aria-pressed", "false");
    oldCc.replaceWith(freshCc);
    await act(async () => flushPromises());

    expect(mockManagers[0].destroy).toHaveBeenCalled();
    expect(props().acquisition.phase).toBe("cc_off");
  });

  test("does not translate when a configured ASR service is unavailable", async () => {
    mockAsrService = null;
    document.body.innerHTML =
      '<div id="movie_player"><video></video><div class="ytp-right-controls"><button class="ytp-subtitles-button" aria-pressed="false"></button></div></div>';
    create({ asrApiSlug: "asr" });
    await act(async () => flushPromises());
    expect(mockAsrControllers).toHaveLength(1);
    expect(mockAcquire).not.toHaveBeenCalled();
    expect(props().acquisition.phase).toBe("idle");
  });

  test("YouTube changing CC during track initialization is not treated as a user stop", async () => {
    create();
    await act(async () => flushPromises());
    document
      .querySelector(".ytp-subtitles-button")
      .setAttribute("aria-pressed", "false");
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("ready");
    expect(mockAcquire).toHaveBeenCalledTimes(1);
  });

  test("keeps translating when a known CC button briefly loses aria-pressed before reporting false", async () => {
    create();
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("ready");

    const cc = document.querySelector(".ytp-subtitles-button");
    cc.removeAttribute("aria-pressed");
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("ready");

    cc.setAttribute("aria-pressed", "false");
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("ready");
    expect(mockManagers[0].destroy).not.toHaveBeenCalled();
  });

  test("stops the renderer when a CC button bound without aria-pressed later reports false", async () => {
    document.body.innerHTML =
      '<div id="movie_player"><video></video><div class="ytp-right-controls"><button class="ytp-subtitles-button"></button></div></div>';
    create();
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("ready");

    const cc = document.querySelector(".ytp-subtitles-button");
    cc.setAttribute("aria-pressed", "false");
    await act(async () => flushPromises());
    expect(mockManagers[0].destroy).toHaveBeenCalled();
    expect(props().acquisition.phase).toBe("cc_off");

    cc.setAttribute("aria-pressed", "true");
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(2);
    expect(props().acquisition.phase).toBe("ready");
  });

  test("keeps running when an initially unattributed CC button later reports false with active ASR service", async () => {
    mockAsrService = { apiSlug: "asr", apiType: "openai" };
    document.body.innerHTML =
      '<div id="movie_player"><video></video><div class="ytp-right-controls"><button class="ytp-subtitles-button"></button></div></div>';
    create({ asrApiSlug: "asr" });
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("ready");

    document
      .querySelector(".ytp-subtitles-button")
      .setAttribute("aria-pressed", "false");
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("ready");
  });

  test("stops an acquisition during early cache lookup when CC reports false", async () => {
    let finishCacheLookup;
    captionCacheRequest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCacheLookup = resolve;
        })
    );
    document.body.innerHTML =
      '<div id="movie_player"><video></video><div class="ytp-right-controls"><button class="ytp-subtitles-button"></button></div></div>';
    create({ showList: false });
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("loading");
    expect(mockAcquire).not.toHaveBeenCalled();

    document
      .querySelector(".ytp-subtitles-button")
      .setAttribute("aria-pressed", "false");
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("cc_off");

    finishCacheLookup(null);
    await act(async () => flushPromises());
    expect(mockAcquire).not.toHaveBeenCalled();
    expect(props().acquisition.phase).toBe("cc_off");
  });

  test("fetch retry failure preserves same-track subtitles and translation retry does not fetch", async () => {
    create();
    await act(async () => flushPromises());
    mockAcquire.mockRejectedValueOnce(
      Object.assign(new Error(), { code: "NETWORK" })
    );
    await props().retryAcquisition();
    expect(props().acquisition.code).toBe("NETWORK");
    expect(props().canDownload).toBe(true);
    expect(mockManagers[0].destroy).not.toHaveBeenCalled();
    const count = mockAcquire.mock.calls.length;
    props().retryTranslation();
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(count);
  });

  test("old-video results cannot reach the renderer after navigation", async () => {
    let resolveOld;
    mockAcquire.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        })
    );
    create();
    await act(async () => flushPromises());
    window.dispatchEvent(new Event("yt-navigate-start"));
    window.history.replaceState({}, "", "/watch?v=video-2");
    window.dispatchEvent(new Event("yt-navigate-finish"));
    resolveOld(mockResult("video-1"));
    await act(async () => flushPromises());
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);
    expect(eventsToSubtitles.mock.calls[0][0].videoId).toBe("video-2");
  });

  test("a usable captured source body recovers a timed out attempt without toggling CC", async () => {
    mockAcquire.mockRejectedValueOnce(
      Object.assign(new Error(), { code: "TIMEOUT" })
    );
    create();
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("error");
    const cc = document.querySelector(".ytp-subtitles-button");
    const click = jest.spyOn(cc, "click");
    const capture = {
      videoId: "video-1",
      url: "https://www.youtube.com/api/timedtext?v=video-1&lang=en&kind=asr",
      response: JSON.stringify({ events: mockResult("video-1").events }),
    };
    mockCapture({ ...capture, response: undefined });
    mockCapture({ ...capture, response: "" });
    mockCapture({ ...capture, url: capture.url + "&tlang=zh" });
    mockCapture({ ...capture, videoId: "old-video" });
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    mockCapture(capture);
    mockCapture(capture);
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(2);
    expect(props().acquisition.phase).toBe("ready");
    expect(click).not.toHaveBeenCalled();
    mockCapture(capture);
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(2);
  });

  test("an attempt that expired during an ad resumes once when content starts", async () => {
    mockIsAd = true;
    mockAcquire.mockRejectedValueOnce(
      Object.assign(new Error(), { code: "TIMEOUT" })
    );
    create();
    await act(async () => flushPromises());
    expect(props().acquisition.phase).toBe("error");
    mockIsAd = false;
    document.body.appendChild(document.createElement("span"));
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(2);
    expect(props().acquisition.phase).toBe("ready");
    document.body.appendChild(document.createElement("span"));
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(2);
  });

  test("content gets a fresh acquisition budget when an ad ends before the old round expires", async () => {
    mockIsAd = true;
    let resolveAd;
    mockAcquire.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAd = resolve;
        })
    );
    create();
    await act(async () => flushPromises());
    mockIsAd = false;
    document.body.appendChild(document.createElement("span"));
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(2);
    expect(props().acquisition.phase).toBe("ready");
    resolveAd(mockResult("video-1"));
    await act(async () => flushPromises());
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);
  });

  test("closing translation restores native rendering and stops new acquisition", async () => {
    create();
    await act(async () => flushPromises());
    provider.updateSetting({ name: "autoTranslate", value: false });
    expect(props().acquisition.phase).toBe("off");
    expect(eventsToSubtitles.mock.calls[0][0].signal.aborted).toBe(true);
    document.body.appendChild(document.createElement("span"));
    await act(async () => flushPromises());
    expect(mockAcquire).toHaveBeenCalledTimes(1);
  });

  test.each(["apiSlug", "segSlug"])(
    "reloads table bodies when %s selects a different service",
    async (name) => {
      const table = { id: "medical", terms: "cell,细胞", aiTerms: "" };
      loadTerminologySnapshot.mockImplementation(async (sources) =>
        sources.some((source) => source.termsList?.includes(table.id))
          ? [table]
          : []
      );
      create({
        transApis: [apiA, { ...apiB, termsList: [table.id] }],
        terminologyTables: [],
      });
      await flushPromises();
      await flushPromises();
      provider.updateSetting({ name, value: apiB.apiSlug });
      await flushPromises();
      await flushPromises();
      expect(mockUiOptions.at(-1).getSetting().terminologyTables).toEqual([
        table,
      ]);
      expect(mockManagerSettings.at(-1).terminologyTables).toEqual([table]);
    }
  );

  test("restores default table bodies after navigating away from temporary tables", async () => {
    loadTerminologySnapshot.mockImplementation(async (sources) =>
      [...new Set(sources.flatMap((source) => source.termsList || []))].map(
        (id) => ({ id, terms: `${id},translated`, aiTerms: "" })
      )
    );
    create({ termsList: ["default"] });
    await flushPromises();
    await flushPromises();
    provider.updateSetting({ name: "termsList", value: ["temporary"] });
    await new Promise((resolve) => setTimeout(resolve, 650));
    await flushPromises();
    expect(
      mockUiOptions
        .at(-1)
        .getSetting()
        .terminologyTables.map((table) => table.id)
    ).toEqual(["temporary"]);
    window.history.replaceState({}, "", "/watch?v=video-2");
    window.dispatchEvent(new Event("yt-navigate-finish"));
    await flushPromises();
    await flushPromises();
    expect(props().formData.termsList).toEqual(["default"]);
    expect(
      mockManagerSettings.at(-1).terminologyTables.map((table) => table.id)
    ).toEqual(["default"]);
  });

  test("an old service snapshot cannot overwrite a newer selection", async () => {
    let resolveOld;
    loadTerminologySnapshot.mockImplementation((sources) =>
      sources.some((source) => source.termsList?.includes("old"))
        ? new Promise((resolve) => {
            resolveOld = resolve;
          })
        : Promise.resolve([])
    );
    create({
      transApis: [apiA, { ...apiB, termsList: ["old"] }],
      terminologyTables: [],
    });
    await flushPromises();
    await flushPromises();
    provider.updateSetting({ name: "apiSlug", value: apiB.apiSlug });
    await flushPromises();
    provider.updateSetting({ name: "apiSlug", value: apiA.apiSlug });
    await flushPromises();
    expect(resolveOld).toEqual(expect.any(Function));
    resolveOld([{ id: "old", terms: "old,旧", aiTerms: "" }]);
    await flushPromises();
    expect(mockUiOptions.at(-1).getSetting().terminologyTables).toEqual([]);
    expect(mockManagerSettings.at(-1).apiSlug).toBe(apiA.apiSlug);
  });

  test("navigation discards an in-flight temporary table snapshot", async () => {
    let resolveTemporary;
    loadTerminologySnapshot.mockImplementation((sources) =>
      sources.some((source) => source.termsList?.includes("temporary"))
        ? new Promise((resolve) => {
            resolveTemporary = resolve;
          })
        : Promise.resolve([
            { id: "default", terms: "default,默认", aiTerms: "" },
          ])
    );
    create({ termsList: ["default"] });
    await flushPromises();
    await flushPromises();
    provider.updateSetting({ name: "termsList", value: ["temporary"] });
    await new Promise((resolve) => setTimeout(resolve, 650));
    expect(resolveTemporary).toEqual(expect.any(Function));
    window.history.replaceState({}, "", "/watch?v=video-2");
    window.dispatchEvent(new Event("yt-navigate-finish"));
    await flushPromises();
    await flushPromises();
    resolveTemporary([{ id: "temporary", terms: "temp,临时", aiTerms: "" }]);
    await flushPromises();
    expect(props().formData.termsList).toEqual(["default"]);
    expect(
      mockUiOptions
        .at(-1)
        .getSetting()
        .terminologyTables.map((table) => table.id)
    ).toEqual(["default"]);
    expect(eventsToSubtitles.mock.calls.at(-1)[0].videoId).toBe("video-2");
  });

  test("ASR service switches wait for the latest terminology snapshot", async () => {
    let resolveOld;
    loadTerminologySnapshot.mockImplementation((sources) =>
      sources.some((source) => source.termsList?.includes("old"))
        ? new Promise((resolve) => {
            resolveOld = resolve;
          })
        : Promise.resolve([])
    );
    create({
      asrApiSlug: "asr",
      transApis: [apiA, { ...apiB, termsList: ["old"] }],
    });
    await flushPromises();
    await flushPromises();
    props().asrActions.start();
    const asr = mockAsrControllers.at(-1);
    expect(asr.start).toHaveBeenCalledTimes(1);
    provider.updateSetting({ name: "apiSlug", value: apiB.apiSlug });
    await flushPromises();
    expect(asr.active).toBe(false);
    expect(asr.start).toHaveBeenCalledTimes(1);
    provider.updateSetting({ name: "apiSlug", value: apiA.apiSlug });
    await flushPromises();
    expect(asr.start).toHaveBeenCalledTimes(2);
    resolveOld([{ id: "old", terms: "old,旧", aiTerms: "" }]);
    await flushPromises();
    expect(asr.start).toHaveBeenCalledTimes(2);
    expect(asr.options.getSetting().terminologyTables).toEqual([]);
    expect(asr.options.getSetting().apiSlug).toBe(apiA.apiSlug);
  });

  test("ASR start intent survives a service switch while its first table load is pending", async () => {
    let rejectOld;
    loadTerminologySnapshot.mockImplementation((sources) =>
      sources.some((source) => source.termsList?.includes("old"))
        ? new Promise((_resolve, reject) => {
            rejectOld = reject;
          })
        : Promise.resolve([])
    );
    const initialApi = { ...apiA, termsList: ["old"] };
    create({
      asrApiSlug: "asr",
      apiSetting: initialApi,
      transApis: [initialApi, apiB],
    });
    await flushPromises();
    await flushPromises();
    props().asrActions.start();
    const asr = mockAsrControllers.at(-1);
    expect(asr.start).not.toHaveBeenCalled();
    provider.updateSetting({ name: "apiSlug", value: apiB.apiSlug });
    await flushPromises();
    expect(asr.start).toHaveBeenCalledTimes(1);
    rejectOld(new Error("old storage request failed"));
    await flushPromises();
    expect(asr.start).toHaveBeenCalledTimes(1);
    expect(asr.options.getSetting().terminologyTables).toEqual([]);
    expect(props().translationError).toBe(false);
  });

  test("a failed table load can be retried by the next translation task", async () => {
    loadTerminologySnapshot.mockRejectedValueOnce(
      new Error("storage unavailable")
    );
    create({ termsList: ["tbl_1"] });
    await flushPromises();
    await flushPromises();
    expect(eventsToSubtitles).not.toHaveBeenCalled();
    provider.updateSetting({ name: "apiSlug", value: apiB.apiSlug });
    await flushPromises();
    await flushPromises();
    expect(mockManagerSettings.at(-1).terminologyTables).toEqual([
      { id: "tbl_1", name: "计算机网络", terms: "network,网络", aiTerms: "" },
    ]);
  });

  test("debounces temporary termsList changes and triggers retranslation after 600ms", async () => {
    const entry = {
      ...mockResult("video-1"),
      trackKey: captionTrackId(mockTrack),
    };
    captionCacheRequest.mockImplementation(async (action) =>
      action === "lookup" ? { entry, generation: 0 } : true
    );
    create({ termsList: ["default_tbl"] });
    await flushPromises();
    await flushPromises();
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);

    expect(props().terminologyDirectory).toEqual([
      { id: "tbl_1", name: "计算机网络" },
      { id: "tbl_2", name: "医学术语" },
    ]);
    expect(props().formData.termsList).toEqual(["default_tbl"]);

    // 第一次临时修改
    provider.updateSetting({ name: "termsList", value: ["tbl_1"] });
    // UI 即时响应
    expect(props().formData.termsList).toEqual(["tbl_1"]);
    // 尚未经过防抖，不触发新一轮重译
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);

    // 100ms 后连续第二次修改
    await new Promise((r) => setTimeout(r, 100));
    provider.updateSetting({ name: "termsList", value: ["tbl_1", "tbl_2"] });
    expect(props().formData.termsList).toEqual(["tbl_1", "tbl_2"]);
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);

    // 等待 750ms 完成防抖
    await new Promise((r) => setTimeout(r, 750));
    await flushPromises();

    // 防抖后只执行一次重译
    expect(eventsToSubtitles).toHaveBeenCalledTimes(2);
  });

  test("passes track ASR status to prepareTimedTextEvents", async () => {
    mockTrack = { languageCode: "en", vssId: "a.en", kind: "asr" };
    create();
    await flushPromises();
    await flushPromises();

    expect(prepareTimedTextEvents).toHaveBeenCalledWith(
      expect.any(Array),
      "en",
      { isAsr: true }
    );

    mockProviders.splice(0).forEach((p) => p.destroy());
    prepareTimedTextEvents.mockClear();

    mockTrack = { languageCode: "en", vssId: ".en", kind: "" };
    create();
    await flushPromises();
    await flushPromises();

    expect(prepareTimedTextEvents).toHaveBeenCalledWith(
      expect.any(Array),
      "en",
      { isAsr: false }
    );
  });

  test("re-enabling CC after toggling it off mid-translation restarts segmentation instead of sticking on processingId", async () => {
    let resolveFirst;
    eventsToSubtitles
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValueOnce([
        [{ start: 0, end: 1000, text: "hello", translation: "你好" }],
        100,
        null,
      ]);

    create();
    await flushPromises();
    await flushPromises();
    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);

    const ccBtn = document.querySelector(".ytp-subtitles-button");
    ccBtn.dispatchEvent(new Event("pointerdown"));
    ccBtn.setAttribute("aria-pressed", "false");
    await flushPromises();

    // Even if the cancelled first run settles later, it must not block the new run.
    resolveFirst?.([[], 0, null]);
    await flushPromises();

    ccBtn.dispatchEvent(new Event("pointerdown"));
    ccBtn.setAttribute("aria-pressed", "true");
    await flushPromises();
    await flushPromises();

    expect(eventsToSubtitles).toHaveBeenCalledTimes(2);
    expect(mockManagers.length).toBeGreaterThan(0);
  });

  test("still runs AI context enrichment with full transcript when getDocInfo already has a DOM summary", async () => {
    mockDocInfo = {
      title: "Sample Video Title",
      description: "Video description",
      summary: "Raw YouTube DOM description text",
    };
    const longTranscript = Array.from(
      { length: 1200 },
      (_, i) => `segment${i}`
    ).join(" ");
    expect(longTranscript.length).toBeGreaterThan(8000);
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: longTranscript }],
      flatEvents: [{ start: 0, end: 600000, text: longTranscript }],
    });
    apiSummarizeContext.mockResolvedValueOnce("AI extracted video context");

    create({
      aiContextSlug: "ai",
      transApis: [{ apiSlug: "ai", apiType: "OpenAI", apiName: "AI" }],
    });
    await flushPromises();
    await flushPromises();

    expect(apiSummarizeContext).toHaveBeenCalledTimes(1);
    expect(apiSummarizeContext).toHaveBeenCalledWith(
      expect.objectContaining({
        videoId: "video-1",
        title: "Sample Video Title",
        transcript: longTranscript,
      })
    );
    expect(eventsToSubtitles.mock.calls[0][0].docInfo.summary).toBe(
      "AI extracted video context"
    );
  });

  test("samples head, middle, and tail when transcript exceeds 60000 characters", async () => {
    const headMarker = "HEAD_TOPIC_NEBULACORE";
    const middleMarker = "MIDDLE_TOPIC_QUASAR";
    const tailMarker = "TAIL_TOPIC_HORIZON";
    const fillerA = "a".repeat(35000);
    const fillerB = "b".repeat(35000);
    const oversizedTranscript = `${headMarker} ${fillerA} ${middleMarker} ${fillerB} ${tailMarker}`;
    expect(oversizedTranscript.length).toBeGreaterThan(60000);

    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: oversizedTranscript }],
      flatEvents: [{ start: 0, end: 18000000, text: oversizedTranscript }],
    });
    apiSummarizeContext.mockResolvedValueOnce("Sampled context");

    create({
      aiContextSlug: "ai",
      transApis: [{ apiSlug: "ai", apiType: "OpenAI", apiName: "AI" }],
    });
    await flushPromises();
    await flushPromises();

    expect(apiSummarizeContext).toHaveBeenCalledTimes(1);
    const sentTranscript = apiSummarizeContext.mock.calls[0][0].transcript;
    expect(sentTranscript.length).toBeLessThanOrEqual(60000);
    expect(sentTranscript).toContain(headMarker);
    expect(sentTranscript).toContain(middleMarker);
    expect(sentTranscript).toContain(tailMarker);
    expect(sentTranscript).toContain("\n...\n");
  });

  test("combines AI context with video summary in one streaming request and unblocks eventsToSubtitles on onContextReady before combinedPromise settles", async () => {
    document.title = "Fallback Document Title";
    const longTranscript = Array.from(
      { length: 1200 },
      (_, i) => `segment${i}`
    ).join(" ");
    expect(longTranscript.length).toBeGreaterThan(8000);
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: longTranscript }],
      flatEvents: [{ start: 0, end: 600000, text: longTranscript }],
    });

    let triggerContextReady;
    let resolveCombined;
    apiSummarizeContextAndVideo.mockImplementationOnce(({ onContextReady }) => {
      triggerContextReady = onContextReady;
      return new Promise((resolve) => {
        resolveCombined = resolve;
      });
    });

    create({
      aiContextSlug: "ai",
      summaryApiSlug: "ai",
      combineContextAndVideoSummary: true,
      toLang: "zh-CN",
      transApis: [{ apiSlug: "ai", apiType: "OpenAI", apiName: "AI" }],
    });
    await flushPromises();
    await flushPromises();

    expect(apiSummarizeContext).not.toHaveBeenCalled();
    expect(apiSummarizeContextAndVideo).toHaveBeenCalledTimes(1);
    expect(apiSummarizeContextAndVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        videoId: "video-1",
        title: "Fallback Document Title",
        description: "",
        transcript: longTranscript,
        summaryTranscript: longTranscript,
        to: "zh-CN",
      })
    );
    expect(eventsToSubtitles).not.toHaveBeenCalled();

    // 流式提前闭合 </context> 后，即使整个 combinedPromise 尚未 resolve，字幕翻译也应立即放行。
    triggerContextReady("Streamed context briefing");
    await flushPromises();
    await flushPromises();

    expect(eventsToSubtitles).toHaveBeenCalledTimes(1);
    expect(eventsToSubtitles.mock.calls[0][0].docInfo.summary).toBe(
      "Streamed context briefing"
    );

    resolveCombined({
      context: "Streamed context briefing",
      summary: "Combined markdown video summary",
    });
    await flushPromises();
  });

  test("does not combine context and video summary when aiContextSlug differs from summaryApiSlug", async () => {
    const longTranscript = Array.from(
      { length: 100 },
      (_, i) => `segment${i}`
    ).join(" ");
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: longTranscript }],
      flatEvents: [{ start: 0, end: 60000, text: longTranscript }],
    });
    apiSummarizeContext.mockResolvedValueOnce("Context from model A");

    create({
      aiContextSlug: "ai-a",
      summaryApiSlug: "ai-b",
      combineContextAndVideoSummary: true,
      toLang: "zh-CN",
      transApis: [
        { apiSlug: "ai-a", apiType: "openai", apiName: "AI A" },
        { apiSlug: "ai-b", apiType: "openai", apiName: "AI B" },
      ],
    });
    await flushPromises();
    await flushPromises();

    expect(apiSummarizeContextAndVideo).not.toHaveBeenCalled();
    expect(apiSummarizeContext).toHaveBeenCalledTimes(1);
  });

  test("skips combining and falls back to standalone apiSummarizeContext when transcript exceeds sampling limit", async () => {
    const oversizedTranscript = "word ".repeat(14000);
    expect(oversizedTranscript.length).toBeGreaterThan(60000);
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: oversizedTranscript }],
      flatEvents: [{ start: 0, end: 3600000, text: oversizedTranscript }],
    });
    apiSummarizeContext.mockResolvedValueOnce("Sampled context only");

    create({
      aiContextSlug: "ai",
      summaryApiSlug: "ai",
      combineContextAndVideoSummary: true,
      toLang: "zh-CN",
      transApis: [{ apiSlug: "ai", apiType: "OpenAI", apiName: "AI" }],
    });
    await flushPromises();
    await flushPromises();

    expect(apiSummarizeContextAndVideo).not.toHaveBeenCalled();
    expect(apiSummarizeContext).toHaveBeenCalledTimes(1);
  });

  test("does not abort in-flight combined summary stream when apiSlug or termsList changes after onContextReady, but aborts on aiContextSlug change or destroy", async () => {
    const longTranscript = Array.from(
      { length: 200 },
      (_, i) => `segment${i}`
    ).join(" ");
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: longTranscript }],
      flatEvents: [{ start: 0, end: 60000, text: longTranscript }],
    });

    let triggerContextReady;
    let capturedSignal;
    let resolveCombined;
    apiSummarizeContextAndVideo.mockImplementationOnce(
      ({ onContextReady, signal }) => {
        triggerContextReady = onContextReady;
        capturedSignal = signal;
        return new Promise((resolve) => {
          resolveCombined = resolve;
        });
      }
    );

    const provider = create({
      apiSlug: "trans-a",
      aiContextSlug: "ai",
      summaryApiSlug: "ai",
      combineContextAndVideoSummary: true,
      toLang: "zh-CN",
      transApis: [
        { apiSlug: "trans-a", apiType: "OpenAI", apiName: "Trans A" },
        { apiSlug: "trans-b", apiType: "OpenAI", apiName: "Trans B" },
        { apiSlug: "ai", apiType: "OpenAI", apiName: "AI" },
      ],
    });
    await flushPromises();
    await flushPromises();

    expect(apiSummarizeContextAndVideo).toHaveBeenCalledTimes(1);
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal.aborted).toBe(false);

    // 放行上下文后，后台 <summary> 仍在流式生成中。
    triggerContextReady("Streamed context");
    await flushPromises();
    await flushPromises();

    // 切换字幕翻译接口 apiSlug 与修改 termsList 不应中断后台合并总结流。
    provider.updateSetting({ name: "apiSlug", value: "trans-b" });
    await flushPromises();
    await flushPromises();
    expect(capturedSignal.aborted).toBe(false);

    provider.updateSetting({ name: "termsList", value: ["tbl_1"] });
    await flushPromises();
    expect(capturedSignal.aborted).toBe(false);

    // 销毁 provider 时应正确中止后台合并总结流。
    provider.destroy();
    expect(capturedSignal.aborted).toBe(true);

    resolveCombined({ context: "Streamed context", summary: "" });
    await flushPromises();
  });

  test.each([
    {
      label: "LocalAI",
      api: {
        apiSlug: "ai",
        apiType: "LocalAI",
        apiName: "LocalAI",
        modelRef: "qwen2.5-0.5b",
      },
    },
    {
      label: "Custom",
      api: { apiSlug: "ai", apiType: "Custom", apiName: "Custom" },
    },
    {
      label: "useStream=false",
      api: {
        apiSlug: "ai",
        apiType: "OpenAI",
        apiName: "OpenAI No Stream",
        useStream: false,
      },
    },
  ])(
    "skips combining and falls back to standalone apiSummarizeContext for non-streaming service ($label)",
    async ({ api }) => {
      const longTranscript = Array.from(
        { length: 100 },
        (_, i) => `segment${i}`
      ).join(" ");
      prepareTimedTextEvents.mockReturnValue({
        events: [{ text: longTranscript }],
        flatEvents: [{ start: 0, end: 60000, text: longTranscript }],
      });
      apiSummarizeContext.mockResolvedValueOnce("Standalone context");

      create({
        aiContextSlug: "ai",
        summaryApiSlug: "ai",
        combineContextAndVideoSummary: true,
        toLang: "zh-CN",
        transApis: [api],
      });
      await flushPromises();
      await flushPromises();

      expect(apiSummarizeContextAndVideo).not.toHaveBeenCalled();
      expect(apiSummarizeContext).toHaveBeenCalledTimes(1);
    }
  );

  test("does not mark AI caption cache complete when any chunk fell back to rule-based segmentation", async () => {
    let persistedEntry = null;
    captionSegmentationSignature.mockResolvedValue("seg-sig-ai");
    captionTranslationSignature.mockResolvedValue("trans-sig-1");
    captionCacheRequest.mockImplementation(async (action, payload) => {
      if (action === "lookup") {
        return persistedEntry
          ? { entry: persistedEntry, generation: 0 }
          : { entry: null, generation: 0 };
      }
      if (action === "put") {
        persistedEntry = payload.entry;
      }
      return true;
    });
    eventsToSubtitles.mockImplementationOnce(async ({ onChunkComplete }) => {
      const fallbackCues = [
        { start: 0, end: 1000, text: "hello", translation: "" },
      ];
      onChunkComplete?.({
        subtitles: fallbackCues,
        progressed: 100,
        start: 0,
        end: 1000,
        isFallback: true,
      });
      return [fallbackCues, 100, null];
    });

    create({
      segSlug: apiA.apiSlug,
      apiSetting: apiA,
      transApis: [apiA],
    });
    await flushPromises();
    await flushPromises();
    await new Promise((r) => setTimeout(r, 1100));
    await flushPromises();

    expect(persistedEntry?.bilingual?.complete).toBe(false);

    // 重新打开视频后，由于缓存未标记 complete，应重新执行 eventsToSubtitles 而非永久复用规则断句缓存。
    mockProviders.splice(0).forEach((p) => p.destroy());
    eventsToSubtitles.mockImplementationOnce(async ({ onChunkComplete }) => {
      const aiCues = [
        { start: 0, end: 1000, text: "hello", translation: "你好" },
      ];
      onChunkComplete?.({
        subtitles: aiCues,
        progressed: 100,
        start: 0,
        end: 1000,
        isFallback: false,
      });
      return [aiCues, 100, null];
    });

    create({
      segSlug: apiA.apiSlug,
      apiSetting: apiA,
      transApis: [apiA],
    });
    await flushPromises();
    await flushPromises();
    await new Promise((r) => setTimeout(r, 1100));
    await flushPromises();

    expect(eventsToSubtitles).toHaveBeenCalledTimes(2);
    expect(persistedEntry?.bilingual?.complete).toBe(true);
  });

  test("keeps cached bilingual.complete false on silent partial tail fallback via real eventsToSubtitles", async () => {
    const actualSegmentation = jest.requireActual("./youtubeAiSegmentation");
    let persistedEntry = null;
    captionSegmentationSignature.mockResolvedValue("seg-sig-ai");
    captionTranslationSignature.mockResolvedValue("trans-sig-1");
    captionCacheRequest.mockImplementation(async (action, payload) => {
      if (action === "lookup") {
        return persistedEntry
          ? { entry: persistedEntry, generation: 0 }
          : { entry: null, generation: 0 };
      }
      if (action === "put") {
        persistedEntry = payload.entry;
      }
      return true;
    });
    prepareTimedTextEvents.mockReturnValue({
      events: [
        { tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "hello" }] },
        { tStartMs: 1000, dDurationMs: 1000, segs: [{ utf8: "world" }] },
      ],
      flatEvents: [
        { start: 0, end: 1000, text: "hello" },
        { start: 1000, end: 2000, text: "world" },
      ],
    });
    apiSubtitle
      .mockResolvedValueOnce([
        {
          start: 0,
          end: 1000,
          text: "hello",
          translation: "你好",
          _si: 0,
          _ei: 0,
        },
      ])
      .mockRejectedValueOnce(new Error("Request timed out"));
    eventsToSubtitles.mockImplementationOnce((params) =>
      actualSegmentation.eventsToSubtitles({
        ...params,
        formatSubtitles: (evs) => evs.map((e) => ({ ...e, translation: "" })),
      })
    );

    create({
      segSlug: apiA.apiSlug,
      apiSetting: apiA,
      transApis: [apiA],
    });
    await flushPromises();
    await flushPromises();
    await new Promise((r) => setTimeout(r, 1100));
    await flushPromises();

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    expect(persistedEntry?.bilingual?.complete).toBe(false);
    const fallbackNotifications =
      mockUiInstances
        .at(-1)
        ?.showNotification.mock.calls.filter(([msg]) =>
          /ai_segmentation_.*_fallback/.test(String(msg))
        ) || [];
    expect(fallbackNotifications).toHaveLength(0);
  });

  test("auto-swaps to toLang2 when caption language matches toLang", async () => {
    const prev = mockIsSameLang.getMockImplementation();
    mockIsSameLang.mockImplementation((a, b) => {
      const norm = (v) =>
        String(v || "")
          .toLowerCase()
          .split("-")[0];
      return norm(a) === norm(b);
    });
    try {
      create({
        toLang: "en",
        toLang2: "es",
        showList: "on",
      });
      await flushPromises();
      await flushPromises();

      expect(mockUiInstances[0].showNotification).not.toHaveBeenCalledWith(
        "subtitle_same_lang"
      );
      expect(captionSegmentationSignature).toHaveBeenCalledWith(
        expect.objectContaining({ toLang: "es" })
      );
      expect(captionTranslationSignature).toHaveBeenCalledWith(
        expect.objectContaining({ toLang: "es" })
      );
      expect(eventsToSubtitles).toHaveBeenCalledWith(
        expect.objectContaining({
          setting: expect.objectContaining({ toLang: "es" }),
        })
      );
      expect(mockManagers[0].setting.toLang).toBe("es");

      const listOptions = YouTubeSubtitleList.mock.calls.at(-1)[2];
      expect(listOptions.getSummaryConfig().to).toBe("es");
      expect(listOptions.getTranslationConfig().toLang).toBe("es");
      expect(mockManagers[0].setting.getTranslationConfig().toLang).toBe("es");

      const putCall = captionCacheRequest.mock.calls.find(
        ([action, payload]) => action === "put" && payload?.entry?.bilingual
      );
      if (putCall) {
        expect(putCall[1].entry.bilingual.toLang).toBe("es");
      }
    } finally {
      mockIsSameLang.mockImplementation(prev || (() => false));
    }
  });

  test.each([
    ["toLang2 is empty", { toLang: "en", toLang2: "" }],
    [
      "toLang2 also matches caption language",
      { toLang: "en", toLang2: "en-US" },
    ],
  ])("skips same-lang subtitles when %s", async (_case, overrides) => {
    const prev = mockIsSameLang.getMockImplementation();
    mockIsSameLang.mockImplementation((a, b) => {
      const norm = (v) =>
        String(v || "")
          .toLowerCase()
          .split("-")[0];
      return norm(a) === norm(b);
    });
    try {
      create(overrides);
      await flushPromises();
      await flushPromises();

      expect(eventsToSubtitles).not.toHaveBeenCalled();
      expect(mockUiInstances[0].showNotification).toHaveBeenCalledWith(
        "subtitle_same_lang"
      );
    } finally {
      mockIsSameLang.mockImplementation(prev || (() => false));
    }
  });

  test("keeps toLang when caption language is auto even if toLang2 is set", async () => {
    const prev = mockIsSameLang.getMockImplementation();
    mockIsSameLang.mockImplementation((a, b) => {
      const norm = (v) =>
        String(v || "")
          .toLowerCase()
          .split("-")[0];
      return norm(a) === norm(b);
    });
    try {
      mockAcquire.mockImplementationOnce(async () => ({
        ...mockResult("video-1"),
        track: { ...mockTrack, languageCode: "auto" },
      }));
      create({
        toLang: "en",
        toLang2: "es",
      });
      await flushPromises();
      await flushPromises();

      expect(eventsToSubtitles).toHaveBeenCalledWith(
        expect.objectContaining({
          setting: expect.objectContaining({ toLang: "en" }),
        })
      );
    } finally {
      mockIsSameLang.mockImplementation(prev || (() => false));
    }
  });

  test("starting ASR keeps in-flight smart context running and reuses it without duplicate requests", async () => {
    const longTranscript = Array.from(
      { length: 40 },
      (_, i) => `Synthetic line ${i} discussing NebulaCore architecture.`
    ).join(" ");
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: longTranscript }],
      flatEvents: [{ start: 0, end: 5000, text: longTranscript }],
    });

    let resolveSummary;
    apiSummarizeContext.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSummary = resolve;
        })
    );

    mockDelayAsr = true;
    create({
      asrApiSlug: "asr",
      aiContextSlug: "ai-ctx",
      transApis: [
        { apiSlug: "ai-ctx", apiType: "openai", model: "gpt-4o-mini" },
      ],
    });
    await flushPromises();
    await flushPromises();
    expect(apiSummarizeContext).toHaveBeenCalledTimes(1);

    props().asrActions.start();
    await flushPromises();

    expect(apiSummarizeContext).toHaveBeenCalledTimes(1);

    const asr = mockAsrControllers[0];
    const ctxPromise = asr.options.getAsrContext(new AbortController().signal);
    resolveSummary("NebulaCore glossary and topic summary");
    const ctx = await ctxPromise;
    expect(ctx.summary).toBe("NebulaCore glossary and topic summary");
    expect(ctx.basePrompt).toContain("NebulaCore glossary and topic summary");
    expect(apiSummarizeContext).toHaveBeenCalledTimes(1);
  });

  test("passes AbortSignal to apiSummarizeContext and aborts it on destroy", async () => {
    const longTranscript = Array.from(
      { length: 40 },
      (_, i) => `Synthetic line ${i} discussing NebulaCore architecture.`
    ).join(" ");
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: longTranscript }],
      flatEvents: [{ start: 0, end: 5000, text: longTranscript }],
    });

    let capturedSignal;
    apiSummarizeContext.mockImplementationOnce(
      ({ signal }) =>
        new Promise(() => {
          capturedSignal = signal;
        })
    );

    const provider = create({
      aiContextSlug: "ai-ctx",
      transApis: [
        { apiSlug: "ai-ctx", apiType: "openai", model: "gpt-4o-mini" },
      ],
    });
    await flushPromises();
    await flushPromises();

    expect(apiSummarizeContext).toHaveBeenCalledTimes(1);
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal.aborted).toBe(false);

    provider.destroy();
    expect(capturedSignal.aborted).toBe(true);
  });

  test("ASR context extracts deduplicated terms from persisted terminologyTables structure", async () => {
    loadTerminologySnapshot.mockResolvedValueOnce([
      {
        id: "tbl_1",
        name: "Tech",
        terms: "Alpha,阿尔法\nBeta,贝塔",
        aiTerms: "Gamma,伽马\nAlpha,重复",
        normalMatchMode: "auto",
      },
    ]);
    mockDelayAsr = true;
    create({
      asrApiSlug: "asr",
      termsList: ["tbl_1"],
    });
    await flushPromises();
    props().asrActions.start();
    await flushPromises();

    const asr = mockAsrControllers[0];
    const ctx = await asr.options.getAsrContext(new AbortController().signal);
    expect(ctx.basePrompt).toContain("Terms: Alpha, Beta, Gamma");
    expect(ctx.basePrompt.match(/Alpha/g)).toHaveLength(1);
  });

  test("ASR context ignores DOM fallback summary when native captions are unavailable", async () => {
    mockTrack = null;
    mockAcquire.mockRejectedValue(
      Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
    );
    mockDocInfo = {
      title: "No Captions Video",
      description: "DOM video description",
      summary: "DOM video description",
    };
    mockDelayAsr = true;
    create({
      asrApiSlug: "asr",
      aiContextSlug: "ai-ctx",
      transApis: [
        { apiSlug: "ai-ctx", apiType: "openai", model: "gpt-4o-mini" },
      ],
    });
    await flushPromises();
    props().asrActions.start();
    await flushPromises();

    const asr = mockAsrControllers[0];
    const ctx = await asr.options.getAsrContext(new AbortController().signal);
    expect(ctx.summary).toBe("");
    expect(ctx.basePrompt).toContain("Title: No Captions Video");
    expect(ctx.basePrompt).toContain("Description: DOM video description");
    expect(ctx.basePrompt).not.toContain("Summary:");
  });

  test("switching aiContextSlug during active ASR resets cached context and re-summarizes with the new model", async () => {
    const longTranscript = Array.from(
      { length: 40 },
      (_, i) => `Transcript line ${i} about distributed consensus.`
    ).join(" ");
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: longTranscript }],
      flatEvents: [{ start: 0, end: 5000, text: longTranscript }],
    });
    apiSummarizeContext
      .mockResolvedValueOnce("Summary from model A")
      .mockResolvedValueOnce("Summary from model B");

    mockDelayAsr = true;
    const provider = create({
      asrApiSlug: "asr",
      aiContextSlug: "ai-ctx-a",
      transApis: [
        { apiSlug: "ai-ctx-a", apiType: "openai", model: "model-a" },
        { apiSlug: "ai-ctx-b", apiType: "openai", model: "model-b" },
      ],
    });
    await flushPromises();
    await flushPromises();
    props().asrActions.start();
    await flushPromises();

    const asr = mockAsrControllers[0];
    const ctxA = await asr.options.getAsrContext(new AbortController().signal);
    expect(ctxA.summary).toBe("Summary from model A");
    expect(apiSummarizeContext).toHaveBeenCalledTimes(1);

    provider.updateSetting({ name: "aiContextSlug", value: "ai-ctx-b" });
    expect(asr.restart).toHaveBeenCalledTimes(1);

    const ctxB = await asr.options.getAsrContext(new AbortController().signal);
    expect(ctxB.summary).toBe("Summary from model B");
    expect(ctxB.basePrompt).toContain("Summary from model B");
    expect(ctxB.basePrompt).not.toContain("Summary from model A");
    expect(apiSummarizeContext).toHaveBeenCalledTimes(2);
    expect(apiSummarizeContext.mock.calls[1][0].apiSetting.apiSlug).toBe(
      "ai-ctx-b"
    );
  });

  test("disabling aiContextSlug during active ASR clears old summary instead of injecting stale context", async () => {
    const longTranscript = Array.from(
      { length: 40 },
      (_, i) => `Transcript line ${i} about compilers.`
    ).join(" ");
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: longTranscript }],
      flatEvents: [{ start: 0, end: 5000, text: longTranscript }],
    });
    apiSummarizeContext.mockResolvedValueOnce("Summary from model A");

    mockDelayAsr = true;
    const provider = create({
      asrApiSlug: "asr",
      aiContextSlug: "ai-ctx-a",
      transApis: [{ apiSlug: "ai-ctx-a", apiType: "openai", model: "model-a" }],
    });
    await flushPromises();
    await flushPromises();
    props().asrActions.start();
    await flushPromises();

    const asr = mockAsrControllers[0];
    const ctxA = await asr.options.getAsrContext(new AbortController().signal);
    expect(ctxA.summary).toBe("Summary from model A");

    provider.updateSetting({ name: "aiContextSlug", value: "-" });
    expect(asr.restart).toHaveBeenCalledTimes(1);

    const ctxOff = await asr.options.getAsrContext(
      new AbortController().signal
    );
    expect(ctxOff.summary).toBe("");
    expect(ctxOff.basePrompt).not.toContain("Summary from model A");
    expect(ctxOff.basePrompt).not.toContain("Context:\n");
  });

  test("active ASR ignores acquirer onState updates and preserves flatEvents snapshot before first translated cue", async () => {
    // 1) 无原生字幕视频下，ASR 启动后 #getAsrContext() 调用 acquirer.acquire() 不应把原生抓取状态改回 loading
    mockTrack = null;
    mockAcquire.mockRejectedValue(
      Object.assign(new Error("empty"), { code: "NO_SUBTITLES" })
    );
    mockDelayAsr = true;
    const provider1 = create({
      asrApiSlug: "asr",
      aiContextSlug: "ai-ctx",
      transApis: [{ apiSlug: "ai-ctx", apiType: "openai", model: "m" }],
    });
    await flushPromises();
    const ui1 = mockUiInstances[mockUiInstances.length - 1];
    ui1.updateCaptionFeedback.mockClear();
    mockAcquire.mockClear();

    props().asrActions.start();
    await flushPromises();

    expect(ui1.updateCaptionFeedback).not.toHaveBeenCalled();
    expect(mockAcquire).toHaveBeenCalledTimes(1);
    provider1.destroy();

    // 2) 原生字幕已拿到 flatEvents 但尚未产出 subtitles 时切入 ASR，应保留 flatEvents 快照避免重复调用 acquire
    const longTranscript = Array.from(
      { length: 40 },
      (_, i) => `Pending translation line ${i}.`
    ).join(" ");
    mockTrack = { languageCode: "en", vssId: "a.en", kind: "asr" };
    mockAcquire.mockResolvedValue(mockResult("video-1"));
    prepareTimedTextEvents.mockReturnValue({
      events: [{ text: longTranscript }],
      flatEvents: [{ start: 0, end: 5000, text: longTranscript }],
    });
    apiSubtitle.mockImplementation(() => new Promise(() => {}));
    apiSummarizeContext.mockResolvedValueOnce("Snapshot context summary");

    create({
      asrApiSlug: "asr",
      aiContextSlug: "ai-ctx",
      transApis: [{ apiSlug: "ai-ctx", apiType: "openai", model: "m" }],
    });
    await flushPromises();
    await flushPromises();
    mockAcquire.mockClear();

    props().asrActions.start();
    await flushPromises();

    const asr = mockAsrControllers[mockAsrControllers.length - 1];
    const ctx = await asr.options.getAsrContext(new AbortController().signal);
    expect(ctx.summary).toBe("Snapshot context summary");
    expect(mockAcquire).not.toHaveBeenCalled();
  });
});
