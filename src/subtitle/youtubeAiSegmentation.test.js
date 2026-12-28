import {
  aiSegment,
  createAiChunkScheduler,
  eventsToSubtitles,
  processRemainingChunksAsync,
  selectPreviousSubtitlesContext,
} from "./youtubeAiSegmentation";
import { mapBoundaryItemToCue } from "./subtitleBoundaryProtocol";
import {
  formatSubtitles,
  prepareTimedTextEvents,
} from "./youtubeSubtitleProcessing";

jest.mock("../libs/log.js", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      LogLevel: {
        INFO: { value: "info" },
      },
      logger: {
        debug: jest.fn(),
        info: jest.fn(),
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

const flatEvents = [
  { start: 0, end: 1000, text: "hello" },
  { start: 1000, end: 2000, text: "world" },
];

const subtitle = {
  start: 0,
  end: 2000,
  text: "hello world",
  translation: "你好世界",
  _si: 0,
  _ei: 1,
};

describe("coarse timedtext normalization", () => {
  test("expands a coarse phrase for AI boundaries and reconstructs adjacent cue times", async () => {
    const rawEvents = [
      {
        tStartMs: 1200,
        dDurationMs: 3400,
        segs: [{ utf8: "The quick brown fox.", acAsrConf: 0 }],
      },
    ];
    const prepared = prepareTimedTextEvents(rawEvents);
    const apiSubtitle = jest.fn(({ events }) => {
      let nextIndex = 0;
      return Promise.resolve(
        [
          { e: 1, t: "敏捷的狐狸" },
          { e: 3, t: "棕色狐狸。" },
        ].map((item) => {
          const cue = mapBoundaryItemToCue(item, events, nextIndex, "en");
          nextIndex = item.e + 1;
          return cue;
        })
      );
    });

    const result = await aiSegment({
      videoId: "video-coarse-captions",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: prepared.flatEvents,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles: jest.fn(() => []),
      clearSegmentTranslation: false,
      setting: {},
    });

    expect(prepared.events).toEqual(rawEvents);
    expect(apiSubtitle.mock.calls[0][0].events).toEqual([
      { text: "The", start: 1200, end: 1800 },
      { text: "quick", start: 1800, end: 2800 },
      { text: "brown", start: 2800, end: 3800 },
      { text: "fox.", start: 3800, end: 4600 },
    ]);
    expect(result).toEqual([
      {
        start: 1200,
        end: 2800,
        text: "The quick",
        translation: "敏捷的狐狸",
        _si: 0,
        _ei: 1,
      },
      {
        start: 2800,
        end: 4600,
        text: "brown fox.",
        translation: "棕色狐狸。",
        _si: 2,
        _ei: 3,
      },
    ]);
  });

  test("leaves manually authored sentence-level captions unchanged", () => {
    const rawEvents = [
      {
        tStartMs: 1200,
        dDurationMs: 3400,
        segs: [{ utf8: "The quick brown fox." }],
      },
    ];

    expect(prepareTimedTextEvents(rawEvents).flatEvents).toEqual([
      { text: "The quick brown fox.", start: 1200, end: 4600 },
    ]);
  });

  test("expands coarse ASR track captions without acAsrConf for AI segmentation", async () => {
    const rawEvents = [
      {
        tStartMs: 0,
        dDurationMs: 1500,
        segs: [{ utf8: "Hello everyone. Today we are going to" }],
      },
      {
        tStartMs: 1500,
        dDurationMs: 2300,
        segs: [{ utf8: "walk through the new layout engine, which" }],
      },
      {
        tStartMs: 3800,
        dDurationMs: 1700,
        segs: [{ utf8: "looks simple at first, but gets" }],
      },
      {
        tStartMs: 5500,
        dDurationMs: 2100,
        segs: [{ utf8: "tricky. Next, let us check the" }],
      },
    ];

    const prepared = prepareTimedTextEvents(rawEvents, "en", { isAsr: true });
    const trickyIndex = prepared.flatEvents.findIndex(
      (item) => item.text === "tricky."
    );
    expect(trickyIndex).toBeGreaterThan(0);

    const apiSubtitle = jest.fn(({ events }) => {
      let nextIndex = 0;
      return Promise.resolve(
        [
          { e: 1, t: "大家好。" },
          {
            e: trickyIndex,
            t: "今天我们来看一下新的布局引擎，它乍看简单但其实很棘手。",
          },
          { e: events.length - 1, t: "接下来让我们检查" },
        ].map((item) => {
          const cue = mapBoundaryItemToCue(item, events, nextIndex, "en");
          nextIndex = item.e + 1;
          return cue;
        })
      );
    });

    const result = await aiSegment({
      videoId: "video-coarse-asr-no-conf",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: prepared.flatEvents,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles: jest.fn(() => []),
      clearSegmentTranslation: false,
      setting: {},
    });

    expect(result.map((cue) => cue.text)).toEqual([
      "Hello everyone.",
      "Today we are going to walk through the new layout engine, which looks simple at first, but gets tricky.",
      "Next, let us check the",
    ]);
    expect(result[1].end).toBe(result[2].start);
    expect(result[1].end).toBeGreaterThan(5500);
    expect(result[1].end).toBeLessThan(7600);
  });

  test("leaves manual captions with mid-segment punctuation untouched when isAsr and acAsrConf are absent", () => {
    const { flatEvents } = prepareTimedTextEvents(
      [
        {
          tStartMs: 5500,
          dDurationMs: 2100,
          segs: [{ utf8: "tricky. Next, let us check the" }],
        },
        {
          tStartMs: 7600,
          dDurationMs: 1500,
          segs: [{ utf8: "Dr. Smith arrived." }],
        },
      ],
      "en"
    );

    expect(flatEvents).toEqual([
      { text: "tricky. Next, let us check the", start: 5500, end: 7600 },
      { text: "Dr. Smith arrived.", start: 7600, end: 9100 },
    ]);
  });

  test("caps coarse ASR words at the next event without overlaps or lost text", () => {
    const rawEvents = [
      {
        tStartMs: 0,
        dDurationMs: 6000,
        segs: [{ utf8: "one two six", acAsrConf: 0 }],
      },
      {
        tStartMs: 3000,
        dDurationMs: 1000,
        segs: [{ utf8: "next", acAsrConf: 0 }],
      },
    ];

    const { flatEvents } = prepareTimedTextEvents(rawEvents);

    expect(flatEvents).toEqual([
      { text: "one", start: 0, end: 1000 },
      { text: "two", start: 1000, end: 2000 },
      { text: "six", start: 2000, end: 3000 },
      { text: "next", start: 3000, end: 4000 },
    ]);
    expect(flatEvents.map((event) => event.text).join(" ")).toBe(
      "one two six next"
    );
    expect(
      flatEvents.every(
        (event, index) =>
          index === flatEvents.length - 1 ||
          event.end <= flatEvents[index + 1].start
      )
    ).toBe(true);
  });

  test("coarse ASR -> duplicate -> next effective event", () => {
    const event = (utf8, tStartMs, dDurationMs) => ({
      tStartMs,
      dDurationMs,
      segs: [{ utf8, acAsrConf: 0 }],
    });
    const coarseEvent = event("one two six", 0, 6000);
    const { flatEvents } = prepareTimedTextEvents([
      coarseEvent,
      coarseEvent,
      event("next", 3000, 1000),
    ]);
    expect(flatEvents[2].text).toBe("six");
    expect(flatEvents[1].end).toBeLessThanOrEqual(flatEvents[3].start);
  });

  test.each([
    ["non-speech", { tStartMs: 3000, segs: [{ utf8: "[Music]" }] }],
    ["line break", { tStartMs: 3000, aAppend: 1, segs: [{ utf8: "\n" }] }],
  ])("caps coarse ASR words at a retained %s boundary", (_name, boundary) => {
    const { flatEvents } = prepareTimedTextEvents([
      {
        tStartMs: 0,
        dDurationMs: 6000,
        segs: [{ utf8: "one two six", acAsrConf: 0 }],
      },
      boundary,
      {
        tStartMs: 5000,
        dDurationMs: 1000,
        segs: [{ utf8: "next", acAsrConf: 0 }],
      },
    ]);

    expect(flatEvents).toEqual([
      { text: "one", start: 0, end: 1000 },
      { text: "two", start: 1000, end: 2000 },
      { text: "six", start: 2000, end: 3000 },
      { text: "next", start: 5000, end: 6000 },
    ]);
  });

  test("looks past a same-timestamp newline for the next usable boundary", () => {
    const { flatEvents } = prepareTimedTextEvents([
      {
        tStartMs: 1000,
        dDurationMs: 6000,
        segs: [{ utf8: "one two six", acAsrConf: 0 }],
      },
      {
        tStartMs: 1000,
        aAppend: 1,
        segs: [{ utf8: "\n" }],
      },
      {
        tStartMs: 4000,
        dDurationMs: 1000,
        segs: [{ utf8: "next", acAsrConf: 0 }],
      },
    ]);

    expect(flatEvents).toEqual([
      { text: "one", start: 1000, end: 2000 },
      { text: "two", start: 2000, end: 3000 },
      { text: "six", start: 3000, end: 4000 },
      { text: "next", start: 4000, end: 5000 },
    ]);
  });

  test("preserves Korean ASR spaces in AI and rule-based reconstruction", () => {
    const prepared = prepareTimedTextEvents(
      [
        {
          tStartMs: 1000,
          dDurationMs: 3000,
          segs: [{ utf8: "오늘 날씨 정말 좋다", acAsrConf: 0 }],
        },
      ],
      "ko"
    );

    expect(prepared.flatEvents).toEqual([
      { text: "오늘 날씨 정말 좋다", start: 1000, end: 4000 },
    ]);
    expect(
      mapBoundaryItemToCue(
        { e: 0, t: "좋은 날씨" },
        prepared.flatEvents,
        0,
        "ko"
      ).text
    ).toBe("오늘 날씨 정말 좋다");
    expect(formatSubtitles(prepared.flatEvents, "ko")[0].text).toBe(
      "오늘 날씨 정말 좋다"
    );
  });

  test("leaves word-level offsets unchanged", () => {
    const rawEvents = [
      {
        tStartMs: 2000,
        dDurationMs: 1500,
        segs: [
          { utf8: "hello", tOffsetMs: 0 },
          { utf8: "world.", tOffsetMs: 600 },
        ],
      },
    ];

    expect(prepareTimedTextEvents(rawEvents)).toMatchObject({
      events: rawEvents,
      flatEvents: [
        { text: "hello", start: 2000, end: 2600 },
        { text: "world.", start: 2600, end: 3500 },
      ],
    });
  });

  test.each([
    ["empty", { tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "" }] }, []],
    [
      "line break",
      {
        tStartMs: 0,
        dDurationMs: 0,
        aAppend: 1,
        segs: [{ utf8: "\n" }],
      },
      [],
    ],
    [
      "non-space text",
      {
        tStartMs: 0,
        dDurationMs: 1000,
        segs: [{ utf8: "今天我们测试" }],
      },
      [{ text: "今天我们测试", start: 0, end: 1000 }],
    ],
  ])("does not synthetically split %s segments", (_name, event, expected) => {
    expect(prepareTimedTextEvents([event]).flatEvents).toEqual(expected);
  });
});

describe("aiSegment recovery", () => {
  test("sends only speech events after timedtext preparation", async () => {
    const prepared = prepareTimedTextEvents([
      {
        tStartMs: 0,
        dDurationMs: 1500,
        segs: [
          { utf8: "Hello" },
          { utf8: " [Music]", tOffsetMs: 500 },
          { utf8: " world.", tOffsetMs: 900 },
        ],
      },
    ]);
    const apiSubtitle = jest.fn(({ events }) =>
      Promise.resolve([
        {
          start: events[0].start,
          end: events[events.length - 1].end,
          text: events.map((event) => event.text).join(" "),
          translation: "你好，世界。",
          _si: 0,
          _ei: events.length - 1,
        },
      ])
    );

    const result = await aiSegment({
      videoId: "video-non-speech",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: prepared.flatEvents,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles: jest.fn(() => []),
      clearSegmentTranslation: false,
      setting: {},
    });

    expect(
      apiSubtitle.mock.calls[0][0].events.map((event) => event.text)
    ).toEqual(["Hello", "world."]);
    expect(result[0].text).toBe("Hello world.");
  });

  test("retries transient AI segmentation timeout before falling back to rule segmentation", async () => {
    const events = [
      { start: 0, end: 1000, text: "hello" },
      { start: 1000, end: 2000, text: "world" },
    ];
    const apiSubtitle = jest
      .fn()
      .mockRejectedValueOnce(new Error("Request timed out"))
      .mockResolvedValueOnce([subtitle]);
    const formatSubtitles = jest.fn(() => []);
    const onFallback = jest.fn();

    const result = await aiSegment({
      videoId: "video-retry-timeout",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      setting: {},
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    expect(formatSubtitles).not.toHaveBeenCalled();
    expect(onFallback).not.toHaveBeenCalled();
    expect(result).toEqual([subtitle]);
  });

  test("notifies timeout fallback when all AI segmentation retries time out", async () => {
    const events = [
      { start: 0, end: 1000, text: "hello" },
      { start: 1000, end: 2000, text: "world" },
    ];
    const apiSubtitle = jest.fn(() =>
      Promise.reject(new Error("Request timed out"))
    );
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
    const onFallback = jest.fn();

    const result = await aiSegment({
      videoId: "video-timeout-fallback",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      setting: {},
      maxRetries: 2,
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(3);
    expect(formatSubtitles).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "timeout" })
    );
    expect(result).toEqual([
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
  });

  test("retries internal httpTimeout AbortError when caller signal is not aborted", async () => {
    const events = [
      { start: 0, end: 1000, text: "hello" },
      { start: 1000, end: 2000, text: "world" },
    ];
    const controller = new AbortController();
    const abortErr = new DOMException(
      "The operation was aborted.",
      "AbortError"
    );
    const apiSubtitle = jest.fn(() => Promise.reject(abortErr));
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
    const onFallback = jest.fn();

    await aiSegment({
      videoId: "video-internal-timeout-abort",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      signal: controller.signal,
      setting: {},
      maxRetries: 2,
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(3);
    expect(onFallback).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "timeout" })
    );
  });

  test.each([
    ["HTTP 401", Object.assign(new Error("Unauthorized"), { status: 401 })],
    ["HTTP 403", new Error("Request failed with HTTP 403 Forbidden")],
    [
      "JSON HTTP 403",
      new Error(
        JSON.stringify({
          url: "https://api.example.com/v1/chat/completions",
          status: 403,
          statusText: "Forbidden",
        })
      ),
    ],
    [
      "HTTP 404",
      Object.assign(new Error("Model not found"), { statusCode: 404 }),
    ],
    ["insufficient quota", new Error("Insufficient balance on account")],
  ])("does not retry deterministic client error (%s)", async (_, err) => {
    const events = [{ start: 0, end: 2000, text: "hello world" }];
    const apiSubtitle = jest.fn().mockRejectedValue(err);
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
    const onFallback = jest.fn();

    await aiSegment({
      videoId: "video-client-error",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      setting: {},
      maxRetries: 2,
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "failed" })
    );
  });

  test("uses DEFAULT_AI_SEGMENT_RETRIES (1 retry, 2 total attempts) when maxRetries is omitted", async () => {
    const events = [{ start: 0, end: 2000, text: "hello world" }];
    const apiSubtitle = jest
      .fn()
      .mockRejectedValue(new Error("Request timed out"));
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
    const onFallback = jest.fn();

    const result = await aiSegment({
      videoId: "video-default-retries",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      setting: {},
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    expect(formatSubtitles).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "timeout" })
    );
    expect(result).toEqual([
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
  });

  test.each([
    [
      "SECRET_UNAVAILABLE",
      Object.assign(new Error("Missing key"), { code: "SECRET_UNAVAILABLE" }),
    ],
    [
      "NETWORK_DENIED",
      Object.assign(new Error("Origin denied"), { code: "NETWORK_DENIED" }),
    ],
    [
      "INVALID_CONFIG",
      Object.assign(new Error("Bad config"), { code: "INVALID_CONFIG" }),
    ],
    [
      "INVALID_REQUEST",
      Object.assign(new Error("Bad request"), { code: "INVALID_REQUEST" }),
    ],
    [
      "INVALID_INPUT",
      Object.assign(new Error("Bad input"), { code: "INVALID_INPUT" }),
    ],
    [
      "TASK_UNSUPPORTED",
      Object.assign(new Error("Unsupported task"), {
        code: "TASK_UNSUPPORTED",
      }),
    ],
    [
      "STREAM_UNSUPPORTED",
      Object.assign(new Error("Unsupported stream"), {
        code: "STREAM_UNSUPPORTED",
      }),
    ],
    [
      "RESOURCE_BUDGET_EXCEEDED",
      Object.assign(new Error("Budget exceeded"), {
        code: "RESOURCE_BUDGET_EXCEEDED",
      }),
    ],
    ["HTTP 422 status", Object.assign(new Error("Invalid"), { status: 422 })],
    ["HTTP 422 message", new Error("Request failed with HTTP 422")],
  ])("does not retry repository non-retryable error (%s)", async (_, err) => {
    const events = [{ start: 0, end: 2000, text: "hello world" }];
    const apiSubtitle = jest.fn().mockRejectedValue(err);
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
    const onFallback = jest.fn();

    await aiSegment({
      videoId: "video-provider-non-retryable",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      setting: {},
      maxRetries: 2,
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "failed" })
    );
  });

  test.each([
    [
      "REQUEST_CANCELLED",
      Object.assign(new Error("Cancelled"), { code: "REQUEST_CANCELLED" }),
    ],
    [
      "task pool cleared",
      new DOMException("The task pool was cleared.", "AbortError"),
    ],
  ])(
    "treats %s as cancellation without retrying or notifying fallback",
    async (_, err) => {
      const events = [{ start: 0, end: 2000, text: "hello world" }];
      const controller = new AbortController();
      const apiSubtitle = jest.fn().mockRejectedValue(err);
      const formatSubtitles = jest.fn(() => [
        { start: 0, end: 2000, text: "hello world", translation: "" },
      ]);
      const onFallback = jest.fn();
      const onRuleFallback = jest.fn();

      await aiSegment({
        videoId: "video-cancelled-error",
        fromLang: "en",
        toLang: "zh-CN",
        chunkEvents: events,
        segApiSetting: { apiSlug: "openai" },
        apiSubtitle,
        docInfo: {},
        formatSubtitles,
        clearSegmentTranslation: false,
        onFallback,
        onRuleFallback,
        signal: controller.signal,
        setting: {},
        maxRetries: 2,
        retryDelayMs: 0,
      });

      expect(apiSubtitle).toHaveBeenCalledTimes(1);
      expect(onFallback).not.toHaveBeenCalled();
      expect(onRuleFallback).toHaveBeenCalledTimes(1);
    }
  );

  test("triggers timeout fallback when 0 AI cues are accepted (e.g. 1-based indices) and tail retry times out", async () => {
    const events = [
      { start: 0, end: 1000, text: "hello" },
      { start: 1000, end: 2000, text: "world" },
    ];
    const apiSubtitle = jest
      .fn()
      // 首次返回 1-based 索引，导致 takeContinuousCuePrefix 采纳 0 条
      .mockResolvedValueOnce([
        {
          start: 0,
          end: 2000,
          text: "hello world",
          translation: "你好世界",
          _si: 1,
          _ei: 2,
        },
      ])
      // 尾部补全请求超时
      .mockRejectedValueOnce(new Error("Request timed out"));
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
    const onFallback = jest.fn();
    const onRuleFallback = jest.fn();

    const result = await aiSegment({
      videoId: "video-zero-ai-tail-timeout",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      onRuleFallback,
      setting: {},
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    expect(onFallback).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "timeout" })
    );
    expect(onRuleFallback).toHaveBeenCalledTimes(1);
    expect(result).toEqual([
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
  });

  test("triggers failed fallback when 0 AI cues are accepted on both initial and tail retry", async () => {
    const events = [
      { start: 0, end: 1000, text: "hello" },
      { start: 1000, end: 2000, text: "world" },
    ];
    const invalidOneBased = [
      {
        start: 0,
        end: 2000,
        text: "hello world",
        translation: "你好世界",
        _si: 1,
        _ei: 2,
      },
    ];
    const apiSubtitle = jest
      .fn()
      .mockResolvedValueOnce(invalidOneBased)
      .mockResolvedValueOnce(invalidOneBased);
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
    const onFallback = jest.fn();
    const onRuleFallback = jest.fn();

    await aiSegment({
      videoId: "video-zero-ai-tail-invalid",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      onRuleFallback,
      setting: {},
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    expect(onFallback).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "failed" })
    );
    expect(onRuleFallback).toHaveBeenCalledTimes(1);
  });

  test("marks partial tail rule fallback silently without calling onFallback", async () => {
    const events = [
      { start: 0, end: 1000, text: "hello" },
      { start: 1000, end: 2000, text: "world" },
    ];
    const apiSubtitle = jest
      .fn()
      // 首次仅覆盖第 0 条事件，返回可用前缀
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
      // 尾部补全失败，由规则断句补齐剩余事件
      .mockRejectedValueOnce(new Error("Request timed out"));
    const formatSubtitles = jest.fn((evs) =>
      evs.map((e) => ({ ...e, translation: "" }))
    );
    const onFallback = jest.fn();
    const onRuleFallback = jest.fn();

    const result = await aiSegment({
      videoId: "video-partial-tail-fallback",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      onRuleFallback,
      setting: {},
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    expect(formatSubtitles).toHaveBeenCalledWith([events[1]], "en");
    expect(result).toEqual([
      {
        start: 0,
        end: 1000,
        text: "hello",
        translation: "你好",
        _si: 0,
        _ei: 0,
      },
      { start: 1000, end: 2000, text: "world", translation: "" },
    ]);
    expect(onFallback).not.toHaveBeenCalled();
    expect(onRuleFallback).toHaveBeenCalledTimes(1);
  });

  test("propagates isFallback: true silently for partial tail fallback in eventsToSubtitles", async () => {
    const events = [
      { start: 0, end: 1000, text: "hello" },
      { start: 1000, end: 2000, text: "world" },
    ];
    const showNotification = jest.fn();
    const onChunkComplete = jest.fn();
    const apiSubtitle = jest
      .fn()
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

    const [subtitles, progressed] = await eventsToSubtitles({
      videoId: "video-partial-tail-events",
      events: [],
      flatEvents: events,
      fromLang: "en",
      setting: {
        segSlug: "openai",
        apiSlug: "openai",
        toLang: "zh-CN",
        chunkLength: 100,
        transApis: [{ apiSlug: "openai", apiType: "openai" }],
      },
      processingVersion: 1,
      isStaleProcessing: () => false,
      showNotification,
      i18n: (key) => key,
      apiSubtitle,
      docInfo: {},
      builtinSegment: jest.fn(() => []),
      formatSubtitles: (evs) => evs.map((e) => ({ ...e, translation: "" })),
      onAppendSubtitles: jest.fn(),
      onChunkComplete,
      getCurrentVideoId: () => "video-partial-tail-events",
    });

    expect(progressed).toBe(100);
    expect(subtitles).toHaveLength(2);
    expect(onChunkComplete).toHaveBeenCalledWith(
      expect.objectContaining({ isFallback: true })
    );
    const fallbackCalls = showNotification.mock.calls.filter(
      ([msg]) =>
        msg === "ai_segmentation_failed_fallback" ||
        msg === "ai_segmentation_timeout_fallback"
    );
    expect(fallbackCalls).toHaveLength(0);
  });

  test("stops retrying immediately when signal aborts during retry backoff", async () => {
    const events = [{ start: 0, end: 2000, text: "hello world" }];
    const controller = new AbortController();
    const apiSubtitle = jest.fn(async () => {
      setTimeout(() => controller.abort(), 10);
      throw new Error("Request timed out");
    });
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
    const onFallback = jest.fn();

    await aiSegment({
      videoId: "video-abort-backoff",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      signal: controller.signal,
      setting: {},
      maxRetries: 1,
      retryDelayMs: 200,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(1);
    expect(onFallback).not.toHaveBeenCalled();
  });

  test("notifies fallback when finalizeAiCues rejects invalid AI coverage", async () => {
    const events = [
      { start: 0, end: 1000, text: "hello" },
      { start: 1000, end: 2000, text: "world" },
    ];
    const apiSubtitle = jest.fn().mockResolvedValue([
      {
        start: 0,
        end: 2000,
        text: "completely mismatched text",
        translation: "不匹配",
      },
    ]);
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
    const onFallback = jest.fn();

    const result = await aiSegment({
      videoId: "video-invalid-coverage",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      setting: {},
      retryDelayMs: 0,
    });

    expect(formatSubtitles).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith({ reason: "failed" });
    expect(result).toEqual([
      { start: 0, end: 2000, text: "hello world", translation: "" },
    ]);
  });

  test.each([
    ["drops placeholder", "hello world"],
    ["inserts extra placeholder", "hello [ __ ] [ __ ] world"],
    ["moves placeholder", "hello world [ __ ]"],
    ["replaces placeholder with plain underscore", "hello_world"],
  ])(
    "rejects AI output that %s and triggers fallback",
    async (_label, badText) => {
      const events = [
        { start: 0, end: 700, text: "hello" },
        { start: 700, end: 1400, text: "[ __ ]" },
        { start: 1400, end: 2000, text: "world" },
      ];
      const apiSubtitle = jest.fn().mockResolvedValue([
        {
          start: 0,
          end: 2000,
          text: badText,
          translation: "异常输出",
        },
      ]);
      const formatSubtitles = jest.fn(() => [
        { start: 0, end: 2000, text: "hello [ __ ] world", translation: "" },
      ]);
      const onFallback = jest.fn();

      const result = await aiSegment({
        videoId: "video-censored-validation-fail",
        fromLang: "en",
        toLang: "zh-CN",
        chunkEvents: events,
        segApiSetting: { apiSlug: "openai" },
        apiSubtitle,
        docInfo: {},
        formatSubtitles,
        clearSegmentTranslation: false,
        onFallback,
        setting: {},
        retryDelayMs: 0,
      });

      expect(formatSubtitles).toHaveBeenCalledTimes(1);
      expect(onFallback).toHaveBeenCalledWith({ reason: "failed" });
      expect(result).toEqual([
        { start: 0, end: 2000, text: "hello [ __ ] world", translation: "" },
      ]);
    }
  );

  test("rejects AI output that splits a censored placeholder across two cues and triggers fallback", async () => {
    const events = [
      { start: 0, end: 700, text: "hello" },
      { start: 700, end: 1400, text: "[ __ ]" },
      { start: 1400, end: 2000, text: "world" },
    ];
    const apiSubtitle = jest.fn().mockResolvedValue([
      {
        start: 0,
        end: 1000,
        text: "hello [",
        translation: "你好 [",
      },
      {
        start: 1000,
        end: 2000,
        text: "__ ] world",
        translation: "__ ] 世界",
      },
    ]);
    const formatSubtitles = jest.fn(() => [
      { start: 0, end: 2000, text: "hello [ __ ] world", translation: "" },
    ]);
    const onFallback = jest.fn();

    const result = await aiSegment({
      videoId: "video-censored-split-across-cues",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      setting: {},
      retryDelayMs: 0,
    });

    expect(formatSubtitles).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith({ reason: "failed" });
    expect(result).toEqual([
      { start: 0, end: 2000, text: "hello [ __ ] world", translation: "" },
    ]);
  });

  test("accepts AI output that preserves censored placeholder despite punctuation changes", async () => {
    const events = [
      { start: 0, end: 700, text: "hello" },
      { start: 700, end: 1400, text: "[ __ ]" },
      { start: 1400, end: 2000, text: "world" },
    ];
    const validCue = {
      start: 0,
      end: 2000,
      text: "Hello, [ __ ] world!",
      translation: "你好，[ __ ] 世界！",
    };
    const apiSubtitle = jest.fn().mockResolvedValue([validCue]);
    const formatSubtitles = jest.fn(() => []);
    const onFallback = jest.fn();

    const result = await aiSegment({
      videoId: "video-censored-validation-pass",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      setting: {},
      retryDelayMs: 0,
    });

    expect(formatSubtitles).not.toHaveBeenCalled();
    expect(onFallback).not.toHaveBeenCalled();
    expect(result).toEqual([validCue]);
  });

  test("accepts identical Greek multi-cue text without final-sigma false fallback", async () => {
    const events = [
      { start: 0, end: 1000, text: "ΦΩΣ" },
      { start: 1000, end: 2000, text: "ΚΑΙ" },
    ];
    const greekCues = [
      { start: 0, end: 1000, text: "ΦΩΣ", translation: "光" },
      { start: 1000, end: 2000, text: "ΚΑΙ", translation: "与" },
    ];
    const apiSubtitle = jest.fn().mockResolvedValue(greekCues);
    const formatSubtitles = jest.fn(() => []);
    const onFallback = jest.fn();

    const result = await aiSegment({
      videoId: "video-greek-final-sigma",
      fromLang: "el",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onFallback,
      setting: {},
      retryDelayMs: 0,
    });

    expect(formatSubtitles).not.toHaveBeenCalled();
    expect(onFallback).not.toHaveBeenCalled();
    expect(result).toEqual(greekCues);
  });

  test("suppresses duplicate onSubtitleChunk emissions on retry after partial stream failure", async () => {
    const events = [
      { start: 0, end: 1000, text: "hello" },
      { start: 1000, end: 2000, text: "world" },
    ];
    const streamed = [
      {
        start: 0,
        end: 1000,
        text: "hello",
        translation: "你好",
        _si: 0,
        _ei: 0,
      },
    ];
    const complete = [
      {
        start: 0,
        end: 2000,
        text: "hello world",
        translation: "你好世界",
        _si: 0,
        _ei: 1,
      },
    ];
    const apiSubtitle = jest
      .fn()
      .mockImplementationOnce(async ({ onSubtitleChunk }) => {
        onSubtitleChunk({ subtitles: streamed });
        throw new Error("Request timed out");
      })
      .mockImplementationOnce(async ({ onSubtitleChunk }) => {
        onSubtitleChunk({ subtitles: complete });
        return complete;
      });
    const onSubtitleChunk = jest.fn();

    const result = await aiSegment({
      videoId: "video-stream-retry",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles: jest.fn(() => []),
      clearSegmentTranslation: false,
      onSubtitleChunk,
      setting: {},
      maxRetries: 1,
      retryDelayMs: 0,
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    expect(onSubtitleChunk).toHaveBeenCalledTimes(1);
    expect(result).toEqual(complete);
  });

  test("deduplicates fallback notifications across multiple failing chunks in one processing lifecycle", async () => {
    const chunks = [
      [{ start: 0, end: 1000, text: "chunk one" }],
      [{ start: 2000, end: 3000, text: "chunk two" }],
    ];
    const showNotification = jest.fn();
    const apiSubtitle = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("Unauthorized"), { status: 401 })
      );

    await processRemainingChunksAsync({
      chunks,
      startIndex: 0,
      videoId: "video-dedup-notice",
      fromLang: "en",
      toLang: "zh-CN",
      segApiSetting: { apiSlug: "openai" },
      setting: {},
      processingVersion: 1,
      isStaleProcessing: () => false,
      apiSubtitle,
      docInfo: {},
      formatSubtitles: (evs) => evs.map((e) => ({ ...e, translation: "" })),
      clearSegmentTranslation: false,
      showNotification,
      i18n: (key) => key,
      onAppendSubtitles: jest.fn(),
      getCurrentVideoId: () => "video-dedup-notice",
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    expect(showNotification).toHaveBeenCalledTimes(1);
  });

  test("retries an uncovered tail once and falls back only for the remaining events", async () => {
    const events = Array.from({ length: 4 }, (_, index) => ({
      start: index * 1000,
      end: (index + 1) * 1000,
      text: `word-${index}`,
    }));
    const apiSubtitle = jest
      .fn()
      // 首次响应只覆盖 0，遗漏尾部超过整个 chunk 的一半。
      .mockResolvedValueOnce([
        { ...events[0], translation: "译文-0", _si: 0, _ei: 0 },
      ])
      // 尾部重试只再覆盖局部事件 0，剩余局部事件必须精确降级。
      .mockResolvedValueOnce([
        { ...events[1], translation: "译文-1", _si: 0, _ei: 0 },
      ]);
    const formatSubtitles = jest.fn((tailEvents) => [
      {
        start: tailEvents[0].start,
        end: tailEvents[tailEvents.length - 1].end,
        text: tailEvents.map((event) => event.text).join(" "),
        translation: "",
      },
    ]);

    const result = await aiSegment({
      videoId: "video-recovery",
      fromLang: "en",
      toLang: "zh-CN",
      chunkEvents: events,
      segApiSetting: { apiSlug: "openai" },
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      setting: {},
    });

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    expect(apiSubtitle.mock.calls[1][0].events).toEqual(events.slice(1));
    expect(formatSubtitles).toHaveBeenCalledWith(events.slice(2), "en");
    expect(result.map(({ start, end }) => [start, end])).toEqual([
      [0, 1000],
      [1000, 2000],
      [2000, 4000],
    ]);
    expect(result[1]).toMatchObject({ _si: 1, _ei: 1 });
  });
});

describe("eventsToSubtitles", () => {
  test("appends streamed first-chunk subtitles before full chunk resolves", async () => {
    const deferred = createDeferred();
    const apiSubtitle = jest.fn(({ onSubtitleChunk }) => {
      // 模拟字幕断句接口先按句输出，再等待完整 chunk 结束。
      onSubtitleChunk({ subtitles: [subtitle], isFinal: false });
      return deferred.promise;
    });
    const onAppendSubtitles = jest.fn();
    const onChunkComplete = jest.fn();

    const resultPromise = eventsToSubtitles({
      videoId: "video-1",
      events: flatEvents,
      flatEvents,
      fromLang: "en",
      setting: {
        segSlug: "openai",
        apiSlug: "openai",
        transApis: [{ apiSlug: "openai" }],
        chunkLength: 1000,
        toLang: "zh-CN",
      },
      processingVersion: 1,
      isStaleProcessing: () => false,
      showNotification: jest.fn(),
      i18n: (key) => key,
      apiSubtitle,
      docInfo: {},
      builtinSegment: jest.fn(),
      formatSubtitles: jest.fn(() => []),
      onAppendSubtitles,
      onChunkComplete,
      getCurrentVideoId: () => "video-1",
    });

    await Promise.resolve();

    expect(onAppendSubtitles).toHaveBeenCalledWith({
      subtitles: [subtitle],
      progressed: 100,
      chunkNum: 1,
    });

    expect(onChunkComplete).not.toHaveBeenCalled();
    deferred.resolve([subtitle]);
    await expect(resultPromise).resolves.toEqual([[subtitle], 100]);
    expect(onChunkComplete).toHaveBeenCalledTimes(1);
    expect(onChunkComplete).toHaveBeenCalledWith({
      subtitles: [subtitle],
      progressed: 100,
      start: flatEvents[0].start,
      end: flatEvents.at(-1).end,
      isFallback: false,
    });
  });

  test("keeps AI translations by default when segmentation and translation APIs differ", async () => {
    const apiSubtitle = jest.fn(() => Promise.resolve([subtitle]));

    const [subtitles] = await eventsToSubtitles({
      videoId: "video-1",
      events: flatEvents,
      flatEvents,
      fromLang: "en",
      setting: {
        segSlug: "openai",
        apiSlug: "google",
        transApis: [{ apiSlug: "openai" }],
        chunkLength: 1000,
        toLang: "zh-CN",
      },
      processingVersion: 1,
      isStaleProcessing: () => false,
      showNotification: jest.fn(),
      i18n: (key) => key,
      apiSubtitle,
      docInfo: {},
      builtinSegment: jest.fn(),
      formatSubtitles: jest.fn(() => []),
      onAppendSubtitles: jest.fn(),
      getCurrentVideoId: () => "video-1",
    });

    expect(subtitles).toEqual([subtitle]);
    expect(subtitles[0]).not.toHaveProperty("_isDraftTranslation");
  });

  test("marks AI translations as draft when force re-translate is enabled", async () => {
    const apiSubtitle = jest.fn(() => Promise.resolve([subtitle]));

    const [subtitles] = await eventsToSubtitles({
      videoId: "video-1",
      events: flatEvents,
      flatEvents,
      fromLang: "en",
      setting: {
        segSlug: "openai",
        apiSlug: "google",
        forceSubtitleRetranslate: true,
        transApis: [{ apiSlug: "openai" }],
        chunkLength: 1000,
        toLang: "zh-CN",
      },
      processingVersion: 1,
      isStaleProcessing: () => false,
      showNotification: jest.fn(),
      i18n: (key) => key,
      apiSubtitle,
      docInfo: {},
      builtinSegment: jest.fn(),
      formatSubtitles: jest.fn(() => []),
      onAppendSubtitles: jest.fn(),
      getCurrentVideoId: () => "video-1",
    });

    expect(subtitles).toEqual([{ ...subtitle, _isDraftTranslation: true }]);
  });

  test("leaves missing AI translations empty so the manager can fill them later", async () => {
    const subtitleWithoutTranslation = {
      start: 0,
      end: 2000,
      text: "hello world",
      _si: 0,
      _ei: 1,
    };
    const apiSubtitle = jest.fn(() =>
      Promise.resolve([subtitleWithoutTranslation])
    );

    const [subtitles] = await eventsToSubtitles({
      videoId: "video-1",
      events: flatEvents,
      flatEvents,
      fromLang: "en",
      setting: {
        segSlug: "openai",
        apiSlug: "google",
        transApis: [{ apiSlug: "openai" }],
        chunkLength: 1000,
        toLang: "zh-CN",
      },
      processingVersion: 1,
      isStaleProcessing: () => false,
      showNotification: jest.fn(),
      i18n: (key) => key,
      apiSubtitle,
      docInfo: {},
      builtinSegment: jest.fn(),
      formatSubtitles: jest.fn(() => []),
      onAppendSubtitles: jest.fn(),
      getCurrentVideoId: () => "video-1",
    });

    expect(subtitles).toEqual([subtitleWithoutTranslation]);
    expect(subtitles[0]).not.toHaveProperty("translation");
    expect(subtitles[0]).not.toHaveProperty("_isDraftTranslation");
  });

  test("does not process remaining AI chunks until playback schedules them", async () => {
    const multiChunkEvents = [
      { start: 0, end: 1000, text: "first chunk." },
      { start: 1000, end: 2000, text: "second chunk." },
      { start: 120000, end: 121000, text: "third chunk." },
    ];
    const apiSubtitle = jest.fn(({ events }) =>
      Promise.resolve([
        {
          start: events[0].start,
          end: events[events.length - 1].end,
          text: events.map((event) => event.text).join(" "),
          translation: "translated",
        },
      ])
    );

    const [subtitles, progressed, scheduler] = await eventsToSubtitles({
      videoId: "video-1",
      events: multiChunkEvents,
      flatEvents: multiChunkEvents,
      fromLang: "en",
      setting: {
        segSlug: "openai",
        apiSlug: "openai",
        transApis: [{ apiSlug: "openai" }],
        chunkLength: 10,
        toLang: "zh-CN",
      },
      processingVersion: 1,
      isStaleProcessing: () => false,
      showNotification: jest.fn(),
      i18n: (key) => key,
      apiSubtitle,
      docInfo: {},
      builtinSegment: jest.fn(),
      formatSubtitles: jest.fn(() => []),
      onAppendSubtitles: jest.fn(),
      getCurrentVideoId: () => "video-1",
    });

    expect(subtitles).toHaveLength(1);
    expect(progressed).toBeLessThan(100);
    expect(scheduler).toEqual(
      expect.objectContaining({
        scheduleUntil: expect.any(Function),
      })
    );
    expect(apiSubtitle).toHaveBeenCalledTimes(1);
  });
});

describe("createAiChunkScheduler", () => {
  const chunks = [
    [{ start: 0, end: 1000, text: "first chunk." }],
    [{ start: 10000, end: 11000, text: "second chunk." }],
    [{ start: 120000, end: 121000, text: "third chunk." }],
  ];

  const createScheduler = (overrides = {}) => {
    const apiSubtitle =
      overrides.apiSubtitle ||
      jest.fn(({ events }) =>
        Promise.resolve([
          {
            start: events[0].start,
            end: events[events.length - 1].end,
            text: events.map((event) => event.text).join(" "),
            translation: "translated",
          },
        ])
      );
    const onAppendSubtitles = jest.fn();
    const formatSubtitles =
      overrides.formatSubtitles ||
      jest.fn((events) => [
        {
          start: events[0].start,
          end: events[events.length - 1].end,
          text: events.map((event) => event.text).join(" "),
        },
      ]);
    const scheduler = createAiChunkScheduler({
      chunks,
      firstDoneIndex: 0,
      videoId: "video-1",
      fromLang: "en",
      toLang: "zh-CN",
      segApiSetting: { apiSlug: "openai" },
      setting: {
        apiSlug: "openai",
        toLang: "zh-CN",
      },
      processingVersion: 1,
      isStaleProcessing: () => false,
      apiSubtitle,
      docInfo: {},
      formatSubtitles,
      clearSegmentTranslation: false,
      onAppendSubtitles,
      getCurrentVideoId: () => "video-1",
    });

    return { scheduler, apiSubtitle, onAppendSubtitles, formatSubtitles };
  };

  test("processes only chunks inside the playback lookahead window", async () => {
    const { scheduler, apiSubtitle } = createScheduler();

    await scheduler.scheduleUntil(0, 5);
    expect(apiSubtitle).not.toHaveBeenCalled();

    await scheduler.scheduleUntil(0, 15);
    expect(apiSubtitle).toHaveBeenCalledTimes(1);
    expect(apiSubtitle.mock.calls[0][0].events).toEqual(chunks[1]);
  });

  test("prioritizes a seeked window without processing skipped chunks", async () => {
    const { scheduler, apiSubtitle } = createScheduler();

    await scheduler.scheduleUntil(120000, 5);

    expect(apiSubtitle).toHaveBeenCalledTimes(1);
    expect(apiSubtitle.mock.calls[0][0].events).toEqual(chunks[2]);
  });

  test("does not request the same chunk more than once", async () => {
    const { scheduler, apiSubtitle } = createScheduler();

    await scheduler.scheduleUntil(0, 15);
    await scheduler.scheduleUntil(0, 15);

    expect(apiSubtitle).toHaveBeenCalledTimes(1);
  });

  test("falls back to built-in segmentation when an AI chunk fails", async () => {
    const apiSubtitle = jest.fn(() => Promise.reject(new Error("failed")));
    const { scheduler, onAppendSubtitles, formatSubtitles } = createScheduler({
      apiSubtitle,
    });

    await scheduler.scheduleUntil(0, 15);

    expect(formatSubtitles).toHaveBeenCalledWith(chunks[1], "en");
    expect(onAppendSubtitles).toHaveBeenCalledWith({
      subtitles: [
        {
          start: 10000,
          end: 11000,
          text: "second chunk.",
        },
      ],
      progressed: 66,
      chunkNum: 2,
    });
  });

  test("deduplicates fallback notifications across eventsToSubtitles first chunk and chunkScheduler.scheduleUntil", async () => {
    const flatEvents = [
      { start: 0, end: 1000, text: "first chunk." },
      { start: 10000, end: 11000, text: "second chunk." },
    ];
    const showNotification = jest.fn();
    const onChunkComplete = jest.fn();
    const apiSubtitle = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("Unauthorized"), { status: 401 })
      );

    const [, , scheduler] = await eventsToSubtitles({
      videoId: "video-prod-dedup",
      events: [],
      flatEvents,
      fromLang: "en",
      setting: {
        segSlug: "openai",
        apiSlug: "openai",
        toLang: "zh-CN",
        chunkLength: 10,
        transApis: [{ apiSlug: "openai", apiType: "openai" }],
      },
      processingVersion: 1,
      isStaleProcessing: () => false,
      showNotification,
      i18n: (key) => key,
      apiSubtitle,
      docInfo: {},
      builtinSegment: jest.fn(() => []),
      formatSubtitles: (evs) => evs.map((e) => ({ ...e, translation: "" })),
      onAppendSubtitles: jest.fn(),
      onChunkComplete,
      getCurrentVideoId: () => "video-prod-dedup",
    });

    expect(scheduler).toBeTruthy();
    await scheduler.scheduleUntil(0, 30);

    expect(apiSubtitle).toHaveBeenCalledTimes(2);
    const fallbackCalls = showNotification.mock.calls.filter(
      ([msg]) => msg === "ai_segmentation_failed_fallback"
    );
    expect(fallbackCalls).toHaveLength(1);
    expect(onChunkComplete).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ isFallback: true })
    );
    expect(onChunkComplete).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ isFallback: true })
    );
  });

  test("suppresses first-chunk fallback notification when active videoId has changed", async () => {
    let currentVideoId = "video-old";
    const showNotification = jest.fn();
    const apiSubtitle = jest.fn(async () => {
      currentVideoId = "video-new";
      throw Object.assign(new Error("Unauthorized"), { status: 401 });
    });

    await eventsToSubtitles({
      videoId: "video-old",
      events: [],
      flatEvents: [{ start: 0, end: 1000, text: "hello world." }],
      fromLang: "en",
      setting: {
        segSlug: "openai",
        apiSlug: "openai",
        toLang: "zh-CN",
        chunkLength: 100,
        transApis: [{ apiSlug: "openai", apiType: "openai" }],
      },
      processingVersion: 1,
      isStaleProcessing: () => false,
      showNotification,
      i18n: (key) => key,
      apiSubtitle,
      docInfo: {},
      builtinSegment: jest.fn(() => []),
      formatSubtitles: (evs) => evs.map((e) => ({ ...e, translation: "" })),
      onAppendSubtitles: jest.fn(),
      onChunkComplete: jest.fn(),
      getCurrentVideoId: () => currentVideoId,
    });

    const fallbackCalls = showNotification.mock.calls.filter(
      ([msg]) =>
        msg === "ai_segmentation_failed_fallback" ||
        msg === "ai_segmentation_timeout_fallback"
    );
    expect(fallbackCalls).toHaveLength(0);
  });
});

describe("selectPreviousSubtitlesContext", () => {
  test("returns up to maxCount recent cues within 15s and omits draft translations", () => {
    const previousSubtitles = [
      { start: 0, end: 2000, text: "cue 1", translation: "句 1" },
      { start: 2000, end: 4000, text: "cue 2", translation: "句 2" },
      { start: 4000, end: 6000, text: "cue 3", translation: "句 3" },
      {
        start: 6000,
        end: 8000,
        text: "cue 4",
        translation: "草稿 4",
        _isDraftTranslation: true,
      },
      { start: 8000, end: 10000, text: "cue 5", translation: "句 5" },
    ];

    expect(selectPreviousSubtitlesContext(previousSubtitles, 15000)).toEqual([
      { text: "cue 2", translation: "句 2" },
      { text: "cue 3", translation: "句 3" },
      { text: "cue 4", translation: "" },
      { text: "cue 5", translation: "句 5" },
    ]);
  });

  test("returns empty array when chunk gap exceeds 15000ms or timestamps are out of order", () => {
    const previousSubtitles = [
      { start: 10000, end: 12000, text: "earlier cue", translation: "前一句" },
    ];

    expect(selectPreviousSubtitlesContext(previousSubtitles, 27001)).toEqual(
      []
    );
    expect(selectPreviousSubtitlesContext(previousSubtitles, 10000)).toEqual(
      []
    );
    expect(selectPreviousSubtitlesContext(previousSubtitles, 9000)).toEqual([]);
  });
});
