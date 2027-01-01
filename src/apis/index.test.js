import {
  resolveSummaryPrompt,
  buildCombinedContextSummaryPrompt,
  stripThinkBlocks,
  extractClosedContextBlock,
  parseCombinedContextSummaryResponse,
} from "../config";
jest.mock("query-string", () => ({
  stringify: (obj) => new URLSearchParams(obj).toString(),
}));

jest.mock("../libs/fetch", () => ({
  fetchData: jest.fn(),
  fnPolyfill: jest.fn(),
}));

jest.mock("../libs/browser", () => ({
  isBuiltinAIAvailable: true,
}));

jest.mock("../libs/cache", () => ({
  getHttpCachePolyfill: jest.fn(),
  putHttpCachePolyfill: jest.fn(),
}));

jest.mock("../libs/docInfo", () => ({
  getDocInfo: () => ({ title: "Doc", description: "Desc", summary: "Summary" }),
}));

jest.mock("../libs/batchQueue", () => ({
  getBatchQueue: jest.fn(),
}));

jest.mock("../libs/pool", () => ({
  getFetchPool: jest.fn(() => ({
    push: (fn, args) => fn(args),
  })),
}));

jest.mock("../libs/storage", () => ({
  getSetting: jest.fn(),
}));

jest.mock("../libs/request", () => ({
  normalizeHttpTimeout: (timeout) => {
    const normalizedTimeout = timeout || 30;
    return normalizedTimeout > 600
      ? normalizedTimeout
      : normalizedTimeout * 1000;
  },
}));

const mockSha256 = jest.fn();
const mockGetCacheDigest = jest.fn();

jest.mock("../libs/utils", () => ({
  parseAITerms: (...args) =>
    jest.requireActual("../libs/utils").parseAITerms(...args),
  sha256: (...args) => mockSha256(...args),
  withTimeout: jest.fn((promise) => promise),
}));

jest.mock("../libs/cacheDigest", () => ({
  getCacheDigest: (...args) => mockGetCacheDigest(...args),
}));

jest.mock("./trans", () => ({
  handleTranslate: jest.fn(),
  handleDict: jest.fn(),
  handleSubtitle: jest.fn(),
  // 字幕缓存测试只关心最终提示词和稳定事件输入，不在这里重复测试提示词模板替换。
  buildSubtitleSystemPrompt: ({ subtitlePrompt, docInfo }) =>
    `${subtitlePrompt || ""}\n${docInfo?.title || ""}\n${docInfo?.summary || ""}`,
  formatIndexSubtitleEvents: (events) =>
    events.map((event, id) => {
      const item = { id, text: event.text };
      // 缓存测试使用 boundary-v3 输入，正间隔挂在停顿前的事件上。
      if (id < events.length - 1) {
        const pauseMs = Math.round(events[id + 1].start - event.end);
        if (pauseMs > 0) item.pauseMs = pauseMs;
      }
      return item;
    }),
  handleSummarize: jest.fn(),
}));

import {
  apiDict,
  apiSubtitle,
  apiTranslate,
  apiSummarizeVideo,
  getVideoSummarySignature,
  apiSummarizeContext,
  apiSummarizeContextAndVideo,
} from "./index";
import {
  handleDict,
  handleSubtitle,
  handleTranslate,
  handleSummarize,
} from "./trans";
import { fetchData, fnPolyfill } from "../libs/fetch";
import { getSetting } from "../libs/storage";
import { withTimeout } from "../libs/utils";
import { getBatchQueue } from "../libs/batchQueue";
import { withBuiltinProvider } from "../builtin-plugins";
import { getFetchPool } from "../libs/pool";
import { getHttpCachePolyfill, putHttpCachePolyfill } from "../libs/cache";
import {
  DEFAULT_API_LIST,
  OPT_TRANS_BUILTINAI,
  OPT_TRANS_BAIDU,
  OPT_TRANS_DEEPL,
  OPT_TRANS_DEEPLX,
  OPT_TRANS_OPENAI,
  OPT_TRANS_QWENMT,
  defaultContextSummaryPrompt,
  DEFAULT_SUMMARY_PROMPT,
  resolveEmptyApiPrompts,
} from "../config";

const getOpenAiApiSetting = (systemPrompt) => ({
  ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_OPENAI),
  apiSlug: "openai_test",
  key: "test-key",
  model: "test-model",
  useBatchFetch: true,
  useStream: false,
  systemPrompt,
});

const getBuiltinAiApiSetting = (httpTimeout) => ({
  ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_BUILTINAI),
  apiSlug: `builtinai_${httpTimeout}`,
  fetchInterval: 100,
  fetchLimit: 1,
  httpTimeout,
});

test("text refresh replaces the default cache entry while off skips both reads and writes", async () => {
  jest.clearAllMocks();
  getFetchPool.mockReturnValue({ push: (fn, args) => fn(args) });
  withTimeout.mockImplementation((promise) => promise);
  mockGetCacheDigest.mockResolvedValue("a".repeat(64));
  const args = {
    text: "cache text",
    fromLang: "en",
    toLang: "zh-CN",
    apiSetting: getBuiltinAiApiSetting(30),
  };
  getHttpCachePolyfill.mockResolvedValue({ trText: "old" });
  expect((await apiTranslate(args)).trText).toBe("old");
  const key = getHttpCachePolyfill.mock.calls.at(-1)[0];
  fnPolyfill.mockResolvedValue(["new", "en", ""]);
  getHttpCachePolyfill.mockClear();
  expect((await apiTranslate({ ...args, cacheMode: "refresh" })).trText).toBe(
    "new"
  );
  expect(getHttpCachePolyfill).not.toHaveBeenCalled();
  expect(putHttpCachePolyfill).toHaveBeenCalledWith(
    key,
    null,
    expect.objectContaining({ trText: "new" })
  );
  putHttpCachePolyfill.mockClear();
  await apiTranslate({ ...args, cacheMode: "off" });
  expect(getHttpCachePolyfill).not.toHaveBeenCalled();
  expect(putHttpCachePolyfill).not.toHaveBeenCalled();
  getHttpCachePolyfill.mockReset();
});

describe("refresh translation prompt and cache isolation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getHttpCachePolyfill.mockResolvedValue(null);
    mockGetCacheDigest.mockImplementation(async (text, salt) =>
      require("crypto")
        .createHash("sha256")
        .update(`${salt}:${text}`)
        .digest("hex")
    );
    handleTranslate.mockImplementation(async function* () {
      yield { id: 0, result: "single result" };
    });
    getBatchQueue.mockImplementation(() => ({
      addTask: jest.fn().mockResolvedValue(["batch result", ""]),
    }));
  });

  test.each([false, true])(
    "refresh uses the single template and cache (plugin=%s)",
    async (plugin) => {
      const apiSetting = {
        ...getOpenAiApiSetting("Batch rules"),
        batchUserPrompt: "Batch {{segments}}",
        batchProtocol: "json",
        outputProtocol: "json",
        nobatchPrompt: "Single rules",
        nobatchUserPrompt: "Single {{text}}",
        ...(plugin && {
          apiType: "Plugin",
          provider: {
            apiVersion: 1,
            implementation: { kind: "declarative" },
            capabilities: {
              translate: { outputModes: ["text"], batch: { supported: true } },
            },
          },
        }),
      };
      const stored = JSON.stringify(apiSetting);
      const args = {
        text: "source",
        fromLang: "en",
        toLang: "zh-CN",
        apiSetting,
      };
      await apiTranslate(args);
      const batchKey = putHttpCachePolyfill.mock.calls.at(-1)[0];
      await apiTranslate({ ...args, cacheMode: "refresh" });
      const refreshKey = putHttpCachePolyfill.mock.calls.at(-1)[0];
      expect(refreshKey).not.toBe(batchKey);
      expect(handleTranslate.mock.calls.at(-1)[1].apiSetting).toMatchObject({
        useBatchFetch: false,
        nobatchPrompt: "Single rules",
        nobatchUserPrompt: "Single {{text}}",
        ...(plugin && { outputProtocol: "text" }),
      });
      await apiTranslate({
        ...args,
        apiSetting: { ...apiSetting, useBatchFetch: false },
      });
      expect(putHttpCachePolyfill.mock.calls.at(-1)[0]).toBe(refreshKey);

      const blank = {
        ...apiSetting,
        nobatchPrompt: null,
        nobatchUserPrompt: " \t",
      };
      await apiTranslate({ ...args, apiSetting: blank, cacheMode: "refresh" });
      const blankKey = putHttpCachePolyfill.mock.calls.at(-1)[0];
      const resolved = resolveEmptyApiPrompts(
        { ...blank, useBatchFetch: false },
        "translate"
      );
      expect(handleTranslate.mock.calls.at(-1)[1].apiSetting).toMatchObject({
        nobatchPrompt: resolved.nobatchPrompt,
        nobatchUserPrompt: resolved.nobatchUserPrompt,
      });
      expect(resolved.nobatchUserPrompt).toContain("{{text}}");
      await apiTranslate({ ...args, apiSetting: resolved });
      expect(putHttpCachePolyfill.mock.calls.at(-1)[0]).toBe(blankKey);
      expect(JSON.stringify(apiSetting)).toBe(stored);
    }
  );
});

describe("selection context cache and batch isolation", () => {
  let addTask;

  beforeEach(() => {
    jest.clearAllMocks();
    getHttpCachePolyfill.mockResolvedValue(null);
    mockGetCacheDigest.mockImplementation(async (text, salt) =>
      require("crypto")
        .createHash("sha256")
        .update(`${salt}:${text}`)
        .digest("hex")
    );
    handleTranslate.mockImplementation(async function* () {
      yield { id: 0, result: "single result" };
    });
    addTask = jest.fn().mockResolvedValue(["batch result", ""]);
    getBatchQueue.mockImplementation(() => ({ addTask }));
  });

  test.each([
    ["native", false],
    ["native", true],
    ["external", false],
    ["external", true],
  ])(
    "isolates no-context and distinct-context requests (%s provider, batch=%s)",
    async (providerKind, useBatchFetch) => {
      const baseSetting = {
        ...getOpenAiApiSetting(""),
        useBatchFetch,
        useStream: false,
        nobatchUserPrompt: "Translate {{text}}\n{{context}}",
        batchUserPrompt: "Translate {{segments}}\n{{context}}",
        batchProtocol: "line",
      };
      const apiSetting =
        providerKind === "native"
          ? withBuiltinProvider(baseSetting)
          : {
              ...baseSetting,
              apiType: "Plugin",
              provider: {
                apiVersion: 1,
                implementation: { kind: "declarative" },
                capabilities: {
                  translate: {
                    outputModes: ["text"],
                    batch: { supported: true },
                  },
                },
              },
            };
      const args = {
        text: "scale",
        fromLang: "en",
        toLang: "zh-CN",
        apiSetting,
      };
      const contextA = "The company plans to scale its operations.";
      const contextB = "The scale of the map is one to one hundred.";

      await apiTranslate(args);
      await apiTranslate({ ...args, docInfo: { context: contextA } });
      await apiTranslate({ ...args, docInfo: { context: contextA } });
      await apiTranslate({ ...args, docInfo: { context: contextB } });

      const cacheKeys = getHttpCachePolyfill.mock.calls.map(([key]) => key);
      expect(new Set(cacheKeys).size).toBe(3);
      expect(cacheKeys[1]).toBe(cacheKeys[2]);
      expect(cacheKeys[0]).not.toBe(cacheKeys[1]);
      expect(cacheKeys[1]).not.toBe(cacheKeys[3]);

      if (useBatchFetch) {
        const queueKeys = getBatchQueue.mock.calls.map(([key]) => key);
        expect(new Set(queueKeys).size).toBe(3);
        expect(queueKeys[1]).toBe(queueKeys[2]);
        expect(
          addTask.mock.calls.map(([, task]) => task.docInfo?.context)
        ).toEqual([undefined, contextA, contextA, contextB]);
      } else {
        expect(getBatchQueue).not.toHaveBeenCalled();
        expect(
          handleTranslate.mock.calls.map(([, task]) => task.docInfo?.context)
        ).toEqual([undefined, contextA, contextA, contextB]);
      }
    }
  );
});

describe("apiSubtitle cache identity", () => {
  const events = [{ start: 100, end: 900, text: "hello" }];

  beforeEach(() => {
    getHttpCachePolyfill.mockResolvedValue(null);
    handleSubtitle.mockResolvedValue([
      { start: 100, end: 900, text: "hello", translation: "你好" },
    ]);
    mockGetCacheDigest.mockImplementation(async (text, salt) =>
      `${salt}:${text}`.padEnd(64, "a")
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test("includes chunk hash and rendered prompt signature without contextSig", async () => {
    await apiSubtitle({
      videoId: "video-1",
      chunkSign: "100 --> 900",
      fromLang: "en",
      toLang: "zh-CN",
      events,
      apiSetting: {
        ...getOpenAiApiSetting("translate"),
        subtitlePrompt: "subtitle {{title}} {{summary}}",
      },
      docInfo: { title: "Title A", summary: "Summary A" },
    });

    const cacheInput = getHttpCachePolyfill.mock.calls[0][0];
    expect(cacheInput).toContain("chunkHash=");
    expect(cacheInput).toContain("promptSig=");
    expect(cacheInput).toContain("segVer=4");
    expect(cacheInput).not.toContain("contextSig=");
    expect(mockGetCacheDigest).toHaveBeenCalledWith(
      JSON.stringify([[0, "hello", 100, 900, 0]]),
      "subtitle-chunk-v4"
    );
    expect(mockGetCacheDigest).toHaveBeenCalledWith(
      expect.stringContaining("Summary A"),
      "prompt-cache-default-pair-v5"
    );
  });

  test("changes cache identity when the internal timeline or rendered context changes", async () => {
    // 分别让时间轴和动态摘要产生不同摘要值，直接验证两部分缓存身份都会变化。
    mockGetCacheDigest.mockImplementation(async (text, salt) => {
      if (salt === "subtitle-chunk-v4") {
        return (text.includes("901") ? "b" : "a").repeat(64);
      }
      return (text.includes("Summary B") ? "d" : "c").repeat(64);
    });
    const apiSetting = {
      ...getOpenAiApiSetting("translate"),
      subtitlePrompt: "subtitle {{summary}}",
    };

    await apiSubtitle({
      videoId: "video-1",
      chunkSign: "100 --> 900",
      fromLang: "en",
      toLang: "zh-CN",
      events,
      apiSetting,
      docInfo: { summary: "Summary A" },
    });
    await apiSubtitle({
      videoId: "video-1",
      chunkSign: "100 --> 901",
      fromLang: "en",
      toLang: "zh-CN",
      events: [{ ...events[0], end: 901 }],
      apiSetting,
      docInfo: { summary: "Summary B" },
    });

    const [firstCacheInput, secondCacheInput] =
      getHttpCachePolyfill.mock.calls.map(([cacheInput]) => cacheInput);
    expect(firstCacheInput).not.toBe(secondCacheInput);
    expect(firstCacheInput).toContain(`chunkHash=${"a".repeat(16)}`);
    expect(secondCacheInput).toContain(`chunkHash=${"b".repeat(16)}`);
    expect(firstCacheInput).toContain(`promptSig=${"c".repeat(16)}`);
    expect(secondCacheInput).toContain(`promptSig=${"d".repeat(16)}`);
  });

  test("includes boundary-v3 pauseMs in the v4 chunk hash", async () => {
    const pauseEvents = [
      { start: 0, end: 400, text: "hello" },
      { start: 1250, end: 1800, text: "world" },
    ];

    await apiSubtitle({
      videoId: "video-pause",
      chunkSign: "0 --> 1800",
      fromLang: "en",
      toLang: "zh-CN",
      events: pauseEvents,
      apiSetting: {
        ...getOpenAiApiSetting("translate"),
        subtitlePrompt: "boundary-v3 prompt",
      },
    });

    expect(mockGetCacheDigest).toHaveBeenCalledWith(
      JSON.stringify([
        [0, "hello", 0, 400, 850],
        [1, "world", 1250, 1800, 0],
      ]),
      "subtitle-chunk-v4"
    );
    expect(getHttpCachePolyfill.mock.calls[0][0]).toContain("segVer=4");
  });
});

describe("apiTranslate BuiltinAI timeout", () => {
  beforeEach(() => {
    mockGetCacheDigest.mockResolvedValue("a".repeat(64));
    getFetchPool.mockReturnValue({
      push: (fn, args) => fn(args),
    });
    withTimeout.mockImplementation((promise) => promise);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test.each(["text", "html"])(
    "forwards original text and %s format to BuiltinAI",
    async (textFormat) => {
      fnPolyfill.mockResolvedValueOnce(["Translated", "en", ""]);
      await apiTranslate({
        text: "First\n\nSecond",
        fromLang: "en",
        toLang: "zh-CN",
        apiSetting: getBuiltinAiApiSetting(30),
        textFormat,
        useCache: false,
      });
      expect(fnPolyfill).toHaveBeenCalledTimes(1);
      expect(fnPolyfill).toHaveBeenCalledWith(
        expect.objectContaining({ text: "First\n\nSecond", textFormat })
      );
    }
  );

  test("versions only multiline translation cache keys", async () => {
    getHttpCachePolyfill.mockResolvedValue(null);
    fnPolyfill.mockResolvedValue(["Translated", "en", ""]);
    getHttpCachePolyfill.mockClear();
    const args = {
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: getBuiltinAiApiSetting(30),
    };
    await apiTranslate({ ...args, text: "First\n\nSecond" });
    await apiTranslate({ ...args, text: "Single line" });
    const [multiline, single] = getHttpCachePolyfill.mock.calls.map(
      ([key]) => new URL(key)
    );
    expect(multiline.searchParams.get("newlinePolicy")).toBe("raw-lf-v1");
    expect(single.searchParams.has("newlinePolicy")).toBe(false);
  });

  test("converts second-based timeout before calling withTimeout", async () => {
    fnPolyfill.mockResolvedValueOnce(["translated text", "en", ""]);

    await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: getBuiltinAiApiSetting(30),
      useCache: false,
    });

    expect(withTimeout.mock.calls[0][1]).toBe(30000);
  });

  test("keeps legacy millisecond timeout before calling withTimeout", async () => {
    fnPolyfill.mockResolvedValueOnce(["translated text", "en", ""]);

    await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: getBuiltinAiApiSetting(30000),
      useCache: false,
    });

    expect(withTimeout.mock.calls[0][1]).toBe(30000);
  });

  test("includes BuiltinAI error reason in thrown message", async () => {
    fnPolyfill.mockResolvedValueOnce([
      "",
      "auto",
      "Automatic detection of source language failed: low confidence",
    ]);

    await expect(
      apiTranslate({
        text: "hello",
        fromLang: "auto",
        toLang: "zh-CN",
        apiSetting: getBuiltinAiApiSetting(30),
        useCache: false,
      })
    ).rejects.toThrow(
      "apiBuiltinAITranslate got error: Automatic detection of source language failed: low confidence"
    );
  });

  test("falls back to the configured detection service when the built-in detector is unavailable", async () => {
    getSetting.mockResolvedValue({ langDetector: OPT_TRANS_BAIDU });
    fetchData.mockResolvedValueOnce({ error: 0, lan: "en" });
    fnPolyfill
      .mockResolvedValueOnce([
        "",
        "auto",
        "Automatic detection of source language failed: LanguageDetector unavailable",
      ])
      .mockResolvedValueOnce(["translated text", "en", ""]);

    const translation = await apiTranslate({
      text: "hello",
      fromLang: "auto",
      toLang: "zh-CN",
      apiSetting: getBuiltinAiApiSetting(30),
      useCache: false,
    });

    expect(fetchData).toHaveBeenCalledWith(
      "https://fanyi.baidu.com/langdetect",
      expect.anything(),
      { useCache: true }
    );
    expect(fnPolyfill.mock.calls[1][0].from).toBe("en");
    expect(translation.trText).toBe("translated text");
    expect(translation.srLang).toBe("en");
    expect(fnPolyfill).toHaveBeenCalledTimes(2);
  });

  test("keeps the original error when no fallback detector resolves a language", async () => {
    getSetting.mockResolvedValue({ langDetector: OPT_TRANS_BAIDU });
    fnPolyfill.mockResolvedValueOnce([
      "",
      "auto",
      "Automatic detection of source language failed: LanguageDetector unavailable",
    ]);
    fetchData.mockResolvedValueOnce({ error: 1 });

    await expect(
      apiTranslate({
        text: "hello",
        fromLang: "auto",
        toLang: "zh-CN",
        apiSetting: getBuiltinAiApiSetting(30),
        useCache: false,
      })
    ).rejects.toThrow(
      "apiBuiltinAITranslate got error: Automatic detection of source language failed: LanguageDetector unavailable"
    );
    expect(fnPolyfill).toHaveBeenCalledTimes(1);
  });

  test("surfaces the concrete-language retry error", async () => {
    getSetting.mockResolvedValue({ langDetector: OPT_TRANS_BAIDU });
    fetchData.mockResolvedValueOnce({ error: 0, lan: "en" });
    fnPolyfill
      .mockResolvedValueOnce([
        "",
        "auto",
        "Automatic detection of source language failed: LanguageDetector unavailable",
      ])
      .mockResolvedValueOnce(["", "en", "Language pair unavailable"]);

    await expect(
      apiTranslate({
        text: "hello",
        fromLang: "auto",
        toLang: "zh-CN",
        apiSetting: getBuiltinAiApiSetting(30),
        useCache: false,
      })
    ).rejects.toThrow(
      "apiBuiltinAITranslate got error: Language pair unavailable"
    );
    expect(fnPolyfill).toHaveBeenCalledTimes(2);
  });

  test("reports a null concrete-language retry result", async () => {
    getSetting.mockResolvedValue({ langDetector: OPT_TRANS_BAIDU });
    fetchData.mockResolvedValueOnce({ error: 0, lan: "en" });
    fnPolyfill
      .mockResolvedValueOnce([
        "",
        "auto",
        "Automatic detection of source language failed: LanguageDetector unavailable",
      ])
      .mockResolvedValueOnce(null);

    await expect(
      apiTranslate({
        text: "hello",
        fromLang: "auto",
        toLang: "zh-CN",
        apiSetting: getBuiltinAiApiSetting(30),
        useCache: false,
      })
    ).rejects.toThrow("apiBuiltinAITranslate retry got null result");
  });
});

describe("apiDict", () => {
  beforeEach(() => {
    mockGetCacheDigest.mockImplementation(async (text) =>
      text.includes("dictionary prompt B") ||
      text.includes("dictionary user prompt B")
        ? "b".repeat(64)
        : "a".repeat(64)
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test("delegates to dictionary handler with prompt and context", async () => {
    handleDict.mockResolvedValueOnce("## dictionary");

    const apiSetting = {
      ...getOpenAiApiSetting("batch prompt"),
      dictPrompt: "dictionary prompt {{context}} {{text}}",
    };
    const result = await apiDict({
      text: "library",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting,
      context: "The library is open.",
    });

    expect(result).toBe("## dictionary");
    expect(handleDict).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "library",
        fromLang: "en",
        toLang: "zh-CN",
        apiSetting,
        context: "The library is open.",
      })
    );
    expect(mockGetCacheDigest).toHaveBeenCalledWith(
      expect.stringContaining("The library is open."),
      "prompt-cache-default-pair-v5"
    );
    expect(getBatchQueue).not.toHaveBeenCalled();
  });

  test("returns cached dictionary markdown without calling handler", async () => {
    getHttpCachePolyfill.mockResolvedValueOnce({ markdown: "cached markdown" });

    const result = await apiDict({
      text: "library",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt"),
        dictPrompt: "dictionary prompt A",
      },
      context: "The library is open.",
    });

    expect(result).toBe("cached markdown");
    expect(handleDict).not.toHaveBeenCalled();
    expect(putHttpCachePolyfill).not.toHaveBeenCalled();
  });

  test("writes dictionary markdown cache using dictionary prompt signature", async () => {
    getHttpCachePolyfill.mockResolvedValue(null);
    handleDict.mockResolvedValueOnce("fresh markdown");

    await apiDict({
      text: "library",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt"),
        dictPrompt: "dictionary prompt B",
        dictUserPrompt: "dictionary user prompt A",
      },
      context: "The library is open.",
    });

    expect(putHttpCachePolyfill).toHaveBeenCalledWith(
      expect.stringContaining("promptSig=bbbbbbbbbbbbbbbb"),
      null,
      { markdown: "fresh markdown" }
    );
  });

  test("dictionary prompt signature includes dictionary user prompt", async () => {
    getHttpCachePolyfill.mockResolvedValue(null);
    handleDict.mockResolvedValueOnce("fresh markdown");

    await apiDict({
      text: "library",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt"),
        dictPrompt: "dictionary prompt A",
        dictUserPrompt: "dictionary user prompt B",
      },
      context: "The library is open.",
    });

    expect(putHttpCachePolyfill).toHaveBeenCalledWith(
      expect.stringContaining("promptSig=bbbbbbbbbbbbbbbb"),
      null,
      { markdown: "fresh markdown" }
    );
  });
});

describe("apiTranslate prompt queue isolation", () => {
  beforeEach(() => {
    mockGetCacheDigest.mockImplementation(async (text) =>
      text.includes("batch prompt B") ? "b".repeat(64) : "a".repeat(64)
    );
    getBatchQueue.mockImplementation(() => ({
      addTask: jest.fn().mockResolvedValue(["translated text", ""]),
    }));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test("uses prompt signature in batch queue key", async () => {
    await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: getOpenAiApiSetting("batch prompt A"),
      useCache: false,
    });
    await apiTranslate({
      text: "world",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: getOpenAiApiSetting("batch prompt B"),
      useCache: false,
    });

    const queueKeys = getBatchQueue.mock.calls.map(([key]) => key);

    expect(queueKeys).toHaveLength(2);
    expect(queueKeys[0]).toContain("_aaaaaaaaaaaaaaaa");
    expect(queueKeys[1]).toContain("_bbbbbbbbbbbbbbbb");
    expect(queueKeys[0]).not.toBe(queueKeys[1]);
  });

  test.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    "only signs used optional parameters (referenced=%s, native provider=%s)",
    async (referenced, provider) => {
      mockGetCacheDigest.mockClear();
      const apiSetting = {
        ...getOpenAiApiSetting(
          referenced ? "Style {{tone}}; terms {{glossary}}" : "Translate"
        ),
        batchUserPrompt: "{{segments}}",
      };
      for (const value of ["first", "second"]) {
        const setting = {
          ...apiSetting,
          tone: value,
          aiTerms: `API,${value}`,
          terminologySignature: value,
        };
        await apiTranslate({
          text: "hello",
          fromLang: "en",
          toLang: "zh-CN",
          glossary: { term: value },
          apiSetting: provider ? withBuiltinProvider(setting) : setting,
          useCache: false,
        });
      }
      const signatures = mockGetCacheDigest.mock.calls
        .filter(([, salt]) => salt === "prompt-cache-default-pair-v5")
        .map(([text]) => text);
      expect(signatures).toHaveLength(2);
      if (referenced) expect(signatures[0]).not.toBe(signatures[1]);
      else expect(signatures[0]).toBe(signatures[1]);
      if (provider) {
        const providerSignatures = mockGetCacheDigest.mock.calls
          .filter(([, salt]) => salt === "provider-cache-v2")
          .map(([text]) => text);
        expect(providerSignatures).toHaveLength(2);
        if (referenced)
          expect(providerSignatures[0]).not.toBe(providerSignatures[1]);
        else expect(providerSignatures[0]).toBe(providerSignatures[1]);
      }
      const queueKeys = getBatchQueue.mock.calls.slice(-2).map(([key]) => key);
      if (!referenced) expect(queueKeys[0]).toBe(queueKeys[1]);
    }
  );

  test("includes translation style and glossary in the shared prompt signature", async () => {
    const glossary = { React: "React", component: "组件" };

    await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      glossary,
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A {{tone}} {{glossary}}"),
        tone: "technical",
        aiTerms: "API,接口",
      },
      useCache: false,
    });

    expect(mockGetCacheDigest).toHaveBeenCalledWith(
      [
        "batch",
        "batch prompt A {{tone}} {{glossary}}",
        "technical",
        "API,接口",
        JSON.stringify(Object.entries(glossary).sort()),
      ].join("\n"),
      "prompt-cache-default-pair-v5"
    );
  });

  test("isolates plain-text and HTML batch queues", async () => {
    const apiSetting = getOpenAiApiSetting("batch prompt A");
    await apiTranslate({
      text: "plain text",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting,
      textFormat: "text",
      useCache: false,
    });
    await apiTranslate({
      text: "<p>HTML</p>",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting,
      textFormat: "html",
      useCache: false,
    });

    const queueKeys = getBatchQueue.mock.calls.map(([key]) => key);
    expect(queueKeys[0]).toContain("_text_");
    expect(queueKeys[1]).toContain("_html_");
    expect(queueKeys[0]).not.toBe(queueKeys[1]);
  });

  test("does not include subtitle prompt in batch queue key", async () => {
    await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A"),
        subtitlePrompt: "subtitle prompt A",
      },
      useCache: false,
    });
    await apiTranslate({
      text: "world",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A"),
        subtitlePrompt: "subtitle prompt B",
      },
      useCache: false,
    });

    const queueKeys = getBatchQueue.mock.calls.map(([key]) => key);
    const signedTexts = mockGetCacheDigest.mock.calls.map(([text]) => text);

    expect(queueKeys).toHaveLength(2);
    expect(queueKeys[0]).toBe(queueKeys[1]);
    expect(signedTexts[0]).not.toContain("subtitle prompt A");
    expect(signedTexts[1]).not.toContain("subtitle prompt B");
  });

  test("does not include prompt slug in batch queue key", async () => {
    await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A"),
        batchPromptSlug: "prompt_a",
      },
      useCache: false,
    });
    await apiTranslate({
      text: "world",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A"),
        batchPromptSlug: "prompt_b",
      },
      useCache: false,
    });

    const queueKeys = getBatchQueue.mock.calls.map(([key]) => key);
    const signedTexts = mockGetCacheDigest.mock.calls.map(([text]) => text);

    expect(queueKeys).toHaveLength(2);
    expect(queueKeys[0]).toBe(queueKeys[1]);
    expect(signedTexts[0]).not.toContain("prompt_a");
    expect(signedTexts[1]).not.toContain("prompt_b");
  });

  test("passes configured batch concurrency and isolates its queue", async () => {
    await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A"),
        batchConcurrency: 3,
        useContext: false,
      },
      useCache: false,
    });

    expect(getBatchQueue).toHaveBeenCalledWith(
      expect.stringMatching(/_3$/),
      handleTranslate,
      expect.objectContaining({ batchConcurrency: 3 })
    );
  });

  test("keeps bounded page chunks out of the normal service queue", async () => {
    const args = {
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A"),
        batchLength: 10000,
      },
      useCache: false,
    };
    await apiTranslate(args);
    await apiTranslate({ ...args, maxBatchLength: 500 });

    const [[regularKey, , regular], [boundedKey, , bounded]] =
      getBatchQueue.mock.calls;
    expect(boundedKey).not.toBe(regularKey);
    expect(regular.batchLength).toBe(10000);
    expect(bounded.batchLength).toBe(500);
  });

  test("forces batch concurrency to one for context sessions", async () => {
    await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A"),
        batchConcurrency: 4,
        useContext: true,
      },
      useCache: false,
    });

    expect(getBatchQueue).toHaveBeenCalledWith(
      expect.stringMatching(/_1$/),
      handleTranslate,
      expect.objectContaining({ batchConcurrency: 1 })
    );
  });
});

describe("apiTranslate QwenMT cache identity", () => {
  beforeEach(() => {
    getHttpCachePolyfill.mockResolvedValue(null);
    mockGetCacheDigest.mockImplementation(async (text, salt) =>
      `${salt}:${text}`.padEnd(64, "a")
    );
    handleTranslate.mockImplementation(async function* () {
      yield { id: 0, result: ["translated"] };
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test("signs style, interface terms, and rule glossary", async () => {
    const apiSetting = {
      ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_QWENMT),
      apiSlug: "qwen_mt_test",
      key: "test-key",
      tone: "technical",
      aiTerms: "component,组件",
    };
    const glossary = { React: "React", component: "规则组件" };

    await apiTranslate({
      text: "hello",
      fromLang: "auto",
      toLang: "en",
      glossary,
      apiSetting,
      useCache: false,
    });

    expect(mockGetCacheDigest).toHaveBeenCalledWith(
      [
        "qwen-mt",
        "technical",
        "component,组件",
        JSON.stringify(Object.entries(glossary).sort()),
      ].join("\n"),
      "prompt-cache-default-pair-v5"
    );
    expect(getBatchQueue).not.toHaveBeenCalled();
    expect(handleTranslate).toHaveBeenCalledWith(
      ["hello"],
      expect.objectContaining({ glossary, apiSetting })
    );
  });
});

describe("apiTranslate DeepL language mappings", () => {
  beforeEach(() => {
    mockGetCacheDigest.mockResolvedValue("a".repeat(64));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test("uses a Traditional Chinese target variant and generic Chinese source for DeepL", async () => {
    const addTask = jest.fn().mockResolvedValue(["繁體譯文", "ZH"]);
    getBatchQueue.mockReturnValue({ addTask });

    const result = await apiTranslate({
      text: "hello",
      fromLang: "zh-TW",
      toLang: "zh-TW",
      apiSetting: {
        ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_DEEPL),
        apiSlug: "deepl_test",
      },
      useCache: false,
    });

    expect(addTask).toHaveBeenCalledWith(
      "hello",
      expect.objectContaining({ from: "ZH", to: "ZH-HANT" })
    );
    expect(result.srCode).toBe("zh-CN");
  });

  test("uses the variant translation setting for normalized API source languages", async () => {
    const addTask = jest.fn().mockResolvedValue(["繁體譯文", "ZH"]);
    getBatchQueue.mockReturnValue({ addTask });
    const apiSetting = {
      ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_DEEPL),
      apiSlug: "deepl_variant_test",
    };

    const enabled = await apiTranslate({
      text: "简体原文",
      fromLang: "auto",
      toLang: "zh-TW",
      apiSetting,
      useCache: false,
    });
    const disabled = await apiTranslate({
      text: "简体原文",
      fromLang: "auto",
      toLang: "zh-TW",
      apiSetting,
      translateVariants: false,
      useCache: false,
    });

    expect(enabled.isSame).toBe(false);
    expect(disabled.isSame).toBe(true);
  });

  test("does not infer a specific Chinese variant from generic ZH", async () => {
    const addTask = jest.fn().mockResolvedValue(["简体译文", "ZH"]);
    getBatchQueue.mockReturnValue({ addTask });

    const result = await apiTranslate({
      text: "繁體原文",
      fromLang: "auto",
      toLang: "zh-CN",
      apiSetting: {
        ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_DEEPL),
        apiSlug: "deepl_generic_zh_test",
      },
      useCache: false,
    });

    expect(result.srCode).toBe("zh-CN");
    expect(result.isSame).toBe(false);
  });

  test("recomputes a cached generic Chinese language match", async () => {
    getHttpCachePolyfill.mockResolvedValueOnce({
      trText: "简体译文",
      srLang: "ZH",
      srCode: "zh-CN",
      isSame: true,
    });

    const result = await apiTranslate({
      text: "繁體原文",
      fromLang: "auto",
      toLang: "zh-CN",
      apiSetting: {
        ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_DEEPL),
        apiSlug: "deepl_cached_generic_zh_test",
      },
    });

    expect(result.isSame).toBe(false);
    expect(getBatchQueue).not.toHaveBeenCalled();
  });

  test("uses a Traditional Chinese target variant and generic Chinese source for DeepLX", async () => {
    async function* translate() {
      yield { id: 0, result: ["繁體譯文", "ZH"] };
    }
    handleTranslate.mockImplementationOnce(translate);

    const result = await apiTranslate({
      text: "hello",
      fromLang: "zh-TW",
      toLang: "zh-TW",
      apiSetting: {
        ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_DEEPLX),
        apiSlug: "deeplx_test",
      },
      useCache: false,
    });

    expect(handleTranslate).toHaveBeenCalledWith(
      ["hello"],
      expect.objectContaining({ from: "ZH", to: "ZH-HANT" })
    );
    expect(result.srCode).toBe("zh-CN");
  });
});

describe("apiTranslate non-batch stream", () => {
  beforeEach(() => {
    mockGetCacheDigest.mockResolvedValue("a".repeat(64));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test("consumes non-batch stream results without the batch queue", async () => {
    const onStreamChunk = jest.fn();
    async function* streamResult() {
      yield { id: 0, partialText: "阶段译文", isComplete: false };
      yield { id: 0, result: ["最终译文", ""] };
    }
    handleTranslate.mockImplementationOnce(streamResult);

    const result = await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A"),
        useBatchFetch: false,
        useStream: true,
        streamRenderMode: "realtime",
      },
      onStreamChunk,
      useCache: false,
    });

    expect(result.trText).toBe("最终译文");
    expect(getBatchQueue).not.toHaveBeenCalled();
    expect(handleTranslate).toHaveBeenCalledWith(
      ["hello"],
      expect.objectContaining({
        onStreamChunk,
        apiSetting: expect.objectContaining({
          useBatchFetch: false,
          useStream: true,
        }),
      })
    );
    expect(onStreamChunk).toHaveBeenCalledWith({
      id: 0,
      text: "阶段译文",
      isComplete: false,
    });
    expect(onStreamChunk).toHaveBeenCalledWith({
      id: 0,
      text: ["最终译文", ""],
      isComplete: true,
    });
  });
});

describe("apiTranslate capture 透传", () => {
  // 诊断通路：Playground 的术语测试依赖 apiTranslate 把 capture 原样交给翻译执行体，
  // 删掉 index.js 非批量分支或批量分支的 capture 透传行，对应用例必须变红。
  beforeEach(() => {
    mockGetCacheDigest.mockResolvedValue("a".repeat(64));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test("非批量路径把 capture 原样交给 handleTranslate 并触发两端回调", async () => {
    const capture = { onRequest: jest.fn(), onResponse: jest.fn() };
    const rawResponse = { choices: [{ message: { content: "最终译文" } }] };
    handleTranslate.mockImplementationOnce(async function* (texts, options) {
      // 以真实 handleTranslate 的调用位置为准：先请求、后响应。
      options.capture?.onRequest?.(
        "https://api.test/v1/chat/completions",
        { method: "POST", body: "{}" },
        { role: "user", content: texts[0] }
      );
      options.capture?.onResponse?.(rawResponse);
      yield { id: 0, result: ["最终译文", ""] };
    });

    const result = await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: {
        ...getOpenAiApiSetting("batch prompt A"),
        useBatchFetch: false,
      },
      useCache: false,
      capture,
    });

    expect(result.trText).toBe("最终译文");
    expect(getBatchQueue).not.toHaveBeenCalled();
    expect(handleTranslate).toHaveBeenCalledWith(
      ["hello"],
      expect.objectContaining({ capture })
    );
    expect(handleTranslate.mock.calls[0][1].capture).toBe(capture);
    expect(capture.onRequest).toHaveBeenCalledTimes(1);
    expect(capture.onRequest).toHaveBeenCalledWith(
      "https://api.test/v1/chat/completions",
      { method: "POST", body: "{}" },
      { role: "user", content: "hello" }
    );
    expect(capture.onResponse).toHaveBeenCalledTimes(1);
    expect(capture.onResponse.mock.calls[0][0]).toBe(rawResponse);
  });

  test("批量路径把 capture 原样交给批量队列任务并触发两端回调", async () => {
    // 限制说明：libs/batchQueue 在本套件被整体 mock（真实实现是按 key 复用的单例 +
    // 时间窗口合并，直连会引入跨用例耦合与时序抖动），因此这里以白盒方式断言
    // capture 抵达 addTask 的任务参数，再由任务体转交给 handleTranslate 的回调位置。
    const capture = { onRequest: jest.fn(), onResponse: jest.fn() };
    const rawResponse = { choices: [{ message: { content: "batched text" } }] };
    const addTask = jest.fn(async (text, options) => {
      options.capture?.onRequest?.(
        "https://api.test/v1/chat/completions",
        { method: "POST", body: "{}" },
        { role: "user", content: text }
      );
      options.capture?.onResponse?.(rawResponse);
      return ["batched text", ""];
    });
    getBatchQueue.mockImplementation(() => ({ addTask }));

    const result = await apiTranslate({
      text: "hello",
      fromLang: "en",
      toLang: "zh-CN",
      apiSetting: getOpenAiApiSetting("batch prompt A"),
      useCache: false,
      capture,
    });

    expect(result.trText).toBe("batched text");
    expect(getBatchQueue).toHaveBeenCalledTimes(1);
    expect(getBatchQueue.mock.calls[0][1]).toBe(handleTranslate);
    expect(addTask).toHaveBeenCalledWith(
      "hello",
      expect.objectContaining({ capture })
    );
    expect(addTask.mock.calls[0][1].capture).toBe(capture);
    expect(capture.onRequest).toHaveBeenCalledTimes(1);
    expect(capture.onResponse).toHaveBeenCalledTimes(1);
    expect(capture.onResponse.mock.calls[0][0]).toBe(rawResponse);
  });
});

describe("apiSummarizeVideo and getVideoSummarySignature cache identity", () => {
  beforeEach(() => {
    mockGetCacheDigest.mockReset();
    mockGetCacheDigest.mockImplementation(async (text, salt = "") => {
      let hash = 0;
      const combined = `${text}#${salt}`;
      for (let i = 0; i < combined.length; i++) {
        hash = (hash * 31 + combined.charCodeAt(i)) >>> 0;
      }
      return hash.toString(16).padStart(16, "0").repeat(4);
    });
    handleSummarize.mockReset();
    getHttpCachePolyfill.mockReset();
    putHttpCachePolyfill.mockReset();
  });

  test.each([false, true])(
    "empty prompt representations share an identity and old rendering versions do not (provider=%s)",
    async (provider) => {
      const args = {
        videoId: "empty",
        transcript: "Transcript",
        apiSetting: {
          apiSlug: "summary",
          ...(provider && {
            provider: {
              implementation: { kind: "native" },
              capabilities: { summarize: { handler: "summarize" } },
            },
          }),
        },
      };
      const signatures = await Promise.all(
        [
          undefined,
          null,
          {},
          { systemPrompt: "", userPrompt: "" },
          { systemPrompt: " ", userPrompt: "\t" },
          resolveSummaryPrompt(args.apiSetting),
        ].map((prompt) => getVideoSummarySignature({ ...args, prompt }))
      );
      expect(new Set(signatures).size).toBe(1);
      expect(mockGetCacheDigest.mock.calls[0][0]).toContain(
        "prompt-cache-default-pair-v5"
      );
      expect(
        await getVideoSummarySignature({
          ...args,
          prompt: { userPrompt: "{{transcript}}" },
        })
      ).not.toBe(signatures[0]);
    }
  );
  test("automatic context summary explicitly selects its paired default templates", async () => {
    handleSummarize.mockResolvedValueOnce("Summary");
    getHttpCachePolyfill.mockResolvedValueOnce(undefined);
    await apiSummarizeContext({
      videoId: "auto",
      title: "Title",
      description: "Description",
      transcript: "Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
    });
    expect(handleSummarize).toHaveBeenLastCalledWith(
      expect.objectContaining({
        prompt: defaultContextSummaryPrompt,
      })
    );
  });
  test("video summary blank templates select the video default before hashing and execution", async () => {
    handleSummarize.mockResolvedValueOnce("Summary");
    getHttpCachePolyfill.mockResolvedValueOnce(undefined);
    await apiSummarizeVideo({
      videoId: "video-default",
      transcript: "Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      prompt: { systemPrompt: " ", userPrompt: null },
    });
    expect(handleSummarize.mock.calls.at(-1)[0].prompt).toMatchObject({
      systemPrompt: DEFAULT_SUMMARY_PROMPT.systemPrompt,
      userPrompt: DEFAULT_SUMMARY_PROMPT.userPrompt,
    });
  });
  test("combined context and video summary parses XML blocks, caches both, and gracefully falls back when tags are missing", async () => {
    getHttpCachePolyfill.mockResolvedValue(undefined);
    handleSummarize.mockResolvedValueOnce(
      "<context>\nConcise briefing for translator.\n</context>\n<summary>\n## 概述\n- **要点**：详细总结\n</summary>"
    );

    const combined = await apiSummarizeContextAndVideo({
      videoId: "vid-combined",
      title: "Sample Title",
      description: "Sample Description",
      transcript: "Full video transcript text",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
    });

    expect(combined).toEqual({
      context: "Concise briefing for translator.",
      summary: "## 概述\n- **要点**：详细总结",
    });
    const combinedPrompt = handleSummarize.mock.calls.at(-1)[0].prompt;
    expect(combinedPrompt.systemPrompt).toContain("<context>");
    expect(combinedPrompt.systemPrompt).toContain("<summary>");
    expect(combinedPrompt.systemPrompt).toContain(
      defaultContextSummaryPrompt.systemPrompt
    );
    expect(combinedPrompt.systemPrompt).toContain(
      DEFAULT_SUMMARY_PROMPT.systemPrompt
    );

    // 流式输出在闭合 </context> 时立即触发 onContextReady，无需等待 </summary> 完成。
    const onContextReady = jest.fn();
    handleSummarize.mockImplementationOnce(async ({ onStreamChunk }) => {
      onStreamChunk?.(
        "<context>\nStreamed briefing.\n</context>\n<summary>\n## 概述"
      );
      expect(onContextReady).toHaveBeenCalledTimes(1);
      expect(onContextReady).toHaveBeenCalledWith("Streamed briefing.");
      return "<context>\nStreamed briefing.\n</context>\n<summary>\n## 概述\n- 要点\n</summary>";
    });
    const streamed = await apiSummarizeContextAndVideo({
      videoId: "vid-streamed",
      title: "Sample Title",
      description: "Sample Description",
      transcript: "Full video transcript text",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
      onContextReady,
    });
    expect(streamed).toEqual({
      context: "Streamed briefing.",
      summary: "## 概述\n- 要点",
    });

    // Malformed output without XML tags still preserves context and leaves video summary empty.
    handleSummarize.mockResolvedValueOnce("Plain briefing without tags");
    const fallback = await apiSummarizeContextAndVideo({
      videoId: "vid-malformed",
      title: "Sample Title",
      description: "Sample Description",
      transcript: "Full video transcript text",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
    });
    expect(fallback).toEqual({
      context: "Plain briefing without tags",
      summary: "",
    });
  });

  test("combined summary strips <think> blocks, emits cached context immediately when summary cache misses, and skips fallback after </context> closes", async () => {
    // 1. <think> 内的伪 <context> 不应提前触发 onContextReady，闭合 </think> 后才提取真实 <context>。
    getHttpCachePolyfill.mockResolvedValue(undefined);
    const onThinkContextReady = jest.fn();
    handleSummarize.mockImplementationOnce(async ({ onStreamChunk }) => {
      onStreamChunk?.("<think>draft <context>wrong</context>");
      expect(onThinkContextReady).not.toHaveBeenCalled();
      onStreamChunk?.(
        "<think>draft <context>wrong</context></think>\n<context>Real context</context>\n<summary>Real"
      );
      expect(onThinkContextReady).toHaveBeenCalledTimes(1);
      expect(onThinkContextReady).toHaveBeenCalledWith("Real context");
      return "<think>draft <context>wrong</context></think>\n<context>Real context</context>\n<summary>Real summary</summary>";
    });
    const thinkRes = await apiSummarizeContextAndVideo({
      videoId: "vid-think",
      title: "Title",
      description: "Desc",
      transcript: "Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
      onContextReady: onThinkContextReady,
    });
    expect(thinkRes).toEqual({
      context: "Real context",
      summary: "Real summary",
    });

    // 2. cachedContext 命中但 cachedVideoSummary 未命中时，应立即触发 onContextReady 放行翻译并走独立视频总结请求（可正常回退非流式）。
    getHttpCachePolyfill
      .mockResolvedValueOnce("Cached context")
      .mockResolvedValueOnce(undefined);
    const onCachedContextReady = jest.fn();
    handleSummarize.mockImplementationOnce(async (opts) => {
      expect(onCachedContextReady).toHaveBeenCalledTimes(1);
      expect(onCachedContextReady).toHaveBeenCalledWith("Cached context");
      expect(opts.prompt.systemPrompt).not.toContain("<context>");
      expect(opts.shouldFallbackOnStreamError).toBeUndefined();
      return "Fresh summary";
    });
    const partialCacheRes = await apiSummarizeContextAndVideo({
      videoId: "vid-partial-cache",
      title: "Title",
      description: "Desc",
      transcript: "Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
      onContextReady: onCachedContextReady,
    });
    expect(partialCacheRes).toEqual({
      context: "Cached context",
      summary: "Fresh summary",
    });

    // 3. </context> 已闭合后在 <summary> 阶段断流：允许回退判定返回 false，不写残缺总结缓存，返回完整 context。
    getHttpCachePolyfill.mockResolvedValue(undefined);
    putHttpCachePolyfill.mockClear();
    const onPartialFailContextReady = jest.fn();
    handleSummarize.mockImplementationOnce(
      async ({ onStreamChunk, shouldFallbackOnStreamError }) => {
        expect(shouldFallbackOnStreamError()).toBe(true);
        onStreamChunk?.(
          "<context>Completed context</context>\n<summary>Halfway..."
        );
        expect(onPartialFailContextReady).toHaveBeenCalledWith(
          "Completed context"
        );
        expect(shouldFallbackOnStreamError()).toBe(false);
        throw new Error("stream disconnected mid-summary");
      }
    );
    const partialFailRes = await apiSummarizeContextAndVideo({
      videoId: "vid-mid-summary-drop",
      title: "Title",
      description: "Desc",
      transcript: "Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
      onContextReady: onPartialFailContextReady,
    });
    expect(partialFailRes).toEqual({
      context: "Completed context",
      summary: "",
    });
    expect(putHttpCachePolyfill).toHaveBeenCalledTimes(1);
    expect(putHttpCachePolyfill.mock.calls[0][2]).toBe("Completed context");
  });

  test("custom summary template appending instructions does not duplicate {{transcript}}, and sidebar reuses in-flight combined summary", async () => {
    getHttpCachePolyfill.mockResolvedValue(undefined);
    handleSummarize.mockClear();

    // 1. 自定义模板在默认模板末尾追加指令时，最终 userPrompt 只应包含一份 {{transcript}}。
    const customPrompt = {
      ...DEFAULT_SUMMARY_PROMPT,
      userPrompt: `${DEFAULT_SUMMARY_PROMPT.userPrompt}\n\n请额外列出行动项。`,
    };
    handleSummarize.mockResolvedValueOnce(
      "<context>Ctx</context><summary>Action items</summary>"
    );
    await apiSummarizeContextAndVideo({
      videoId: "vid-custom-tpl",
      title: "Title",
      description: "Desc",
      transcript: "UNIQUE_TRANSCRIPT_BODY",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: customPrompt,
      to: "zh-CN",
    });
    const sentUserPrompt =
      handleSummarize.mock.calls.at(-1)[0].prompt.userPrompt;
    expect(sentUserPrompt.match(/\{\{transcript\}\}/g)).toHaveLength(1);
    expect(sentUserPrompt).toContain("请额外列出行动项。");

    // 2. 合并总结尚在后台流式生成时，侧栏自动加载（force: false）应复用在途 Promise，不发起第二次请求；
    //    而手动重新生成（force: true）应保持独立请求。
    handleSummarize.mockClear();
    let resolveCombinedStream;
    handleSummarize.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCombinedStream = resolve;
        })
    );

    const sharedParams = {
      videoId: "vid-inflight",
      title: "Inflight Title",
      description: "Inflight Desc",
      transcript: "Inflight Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      to: "zh-CN",
    };

    const combinedTask = apiSummarizeContextAndVideo({
      ...sharedParams,
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
    });
    // 等待签名计算并注册到在途表。
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const sidebarAutoTask = apiSummarizeVideo({
      ...sharedParams,
      prompt: DEFAULT_SUMMARY_PROMPT,
      force: false,
    });

    // force: true 仍应独立发起请求。
    handleSummarize.mockResolvedValueOnce("Forced fresh summary");
    const forcedResult = await apiSummarizeVideo({
      ...sharedParams,
      prompt: DEFAULT_SUMMARY_PROMPT,
      force: true,
    });
    expect(forcedResult).toBe("Forced fresh summary");
    // 合计只有 1 次后台合并请求 + 1 次 force: true 独立请求。
    expect(handleSummarize).toHaveBeenCalledTimes(2);

    resolveCombinedStream(
      "<context>Inflight ctx</context><summary>Inflight markdown summary</summary>"
    );
    const [combinedRes, sidebarRes] = await Promise.all([
      combinedTask,
      sidebarAutoTask,
    ]);
    expect(combinedRes.summary).toBe("Inflight markdown summary");
    expect(sidebarRes).toBe("Inflight markdown summary");
    expect(handleSummarize).toHaveBeenCalledTimes(2);
    // force: true 先完成写入后，较早发起的合并请求晚到不得覆盖视频总结缓存。
    const videoSummaryWrites = putHttpCachePolyfill.mock.calls.filter(
      ([input]) =>
        String(input).includes("videoId=vid-inflight") &&
        String(input).includes("type=video_summary")
    );
    expect(videoSummaryWrites).toHaveLength(1);
    expect(videoSummaryWrites[0][2]).toBe("Forced fresh summary");
  });

  test("video summary write generation guard retains forced summary across sequential regenerations", async () => {
    const cacheStore = new Map();
    getHttpCachePolyfill.mockImplementation(async (input) =>
      cacheStore.get(input)
    );
    putHttpCachePolyfill.mockImplementation(async (input, _init, value) => {
      cacheStore.set(input, value);
    });
    handleSummarize.mockReset();

    const waitForCalls = async (count) => {
      for (let i = 0; i < 20; i++) {
        if (handleSummarize.mock.calls.length >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      throw new Error(`Expected ${count} handleSummarize calls`);
    };

    let resolveCombined;
    const combinedDeferred = new Promise((resolve) => {
      resolveCombined = resolve;
    });
    handleSummarize.mockImplementationOnce(() => combinedDeferred);

    const sharedParams = {
      videoId: "vid-gen-guard",
      title: "Guard Title",
      description: "Guard Desc",
      transcript: "Guard Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      to: "zh-CN",
    };

    const combinedTask = apiSummarizeContextAndVideo({
      ...sharedParams,
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
    });
    await waitForCalls(1);

    // 第 1 次 force: true 完成并清理代际键，随后第 2 次 force: true 再次开始并完成。
    handleSummarize.mockResolvedValueOnce("Forced summary v1");
    await apiSummarizeVideo({
      ...sharedParams,
      prompt: DEFAULT_SUMMARY_PROMPT,
      force: true,
    });

    let resolveSecondForce;
    const secondForceDeferred = new Promise((resolve) => {
      resolveSecondForce = resolve;
    });
    handleSummarize.mockImplementationOnce(() => secondForceDeferred);
    const secondForceTask = apiSummarizeVideo({
      ...sharedParams,
      prompt: DEFAULT_SUMMARY_PROMPT,
      force: true,
    });
    await waitForCalls(3);

    // 旧的后台合并请求在第 2 次 force 请求进行期间晚到，不应覆盖缓存。
    resolveCombined(
      "<context>Late ctx</context><summary>Stale combined summary</summary>"
    );
    await combinedTask;

    resolveSecondForce("Forced summary v2");
    await secondForceTask;

    // 验证后续自动读取（force: false）命中最新强制刷新结果。
    const cachedAfter = await apiSummarizeVideo({
      ...sharedParams,
      prompt: DEFAULT_SUMMARY_PROMPT,
      force: false,
    });
    expect(cachedAfter).toBe("Forced summary v2");

    // 模拟 context 缓存命中而 video_summary 缓存缺失的并发路径：
    // force: true 先完成写入后，旧请求晚到不得覆盖缓存。
    for (const key of Array.from(cacheStore.keys())) {
      if (String(key).includes("type=video_summary")) {
        cacheStore.delete(key);
      }
    }
    let resolveLateCachedCtxTask;
    const lateCachedCtxDeferred = new Promise((resolve) => {
      resolveLateCachedCtxTask = resolve;
    });
    handleSummarize.mockImplementationOnce(() => lateCachedCtxDeferred);
    const lateCachedCtxTask = apiSummarizeContextAndVideo({
      ...sharedParams,
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
    });
    await waitForCalls(4);
    handleSummarize.mockResolvedValueOnce("Forced summary v3");
    await apiSummarizeVideo({
      ...sharedParams,
      prompt: DEFAULT_SUMMARY_PROMPT,
      force: true,
    });
    resolveLateCachedCtxTask("Stale summary after cached context");
    await lateCachedCtxTask;

    const finalCached = await apiSummarizeVideo({
      ...sharedParams,
      prompt: DEFAULT_SUMMARY_PROMPT,
      force: false,
    });
    expect(finalCached).toBe("Forced summary v3");
  });

  test("parseCombinedContextSummaryResponse rejects unclosed, out-of-order, and truncated tags without caching", async () => {
    expect(
      parseCombinedContextSummaryResponse(
        "<context>incomplete <summary>partial</summary>"
      )
    ).toEqual({ context: "", summary: "" });
    expect(
      parseCombinedContextSummaryResponse(
        "<summary>early</summary><context>valid ctx</context>"
      )
    ).toEqual({ context: "valid ctx", summary: "" });
    expect(
      parseCombinedContextSummaryResponse(
        "<summary>early</summary><context>incomplete"
      )
    ).toEqual({ context: "", summary: "" });
    expect(
      parseCombinedContextSummaryResponse(
        "<context>valid ctx</context><summary>truncated without close"
      )
    ).toEqual({ context: "valid ctx", summary: "" });
    expect(
      parseCombinedContextSummaryResponse("<summary>orphan summary</summary>")
    ).toEqual({ context: "", summary: "" });
    expect(parseCombinedContextSummaryResponse("plain context only")).toEqual({
      context: "plain context only",
      summary: "",
    });

    // 验证 apiSummarizeContextAndVideo 不会把未闭合 <context> 后的 <summary> 或带标签残片写入缓存。
    getHttpCachePolyfill.mockResolvedValue(undefined);
    putHttpCachePolyfill.mockClear();
    handleSummarize.mockResolvedValueOnce(
      "<context>incomplete <summary>partial</summary>"
    );
    const malformedRes = await apiSummarizeContextAndVideo({
      videoId: "vid-malformed-tags",
      title: "Title",
      description: "Desc",
      transcript: "Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
    });
    expect(malformedRes).toEqual({ context: "", summary: "" });
    expect(putHttpCachePolyfill).not.toHaveBeenCalled();

    // 验证标签乱序或 <summary> 截断时不会写入 summary 缓存，但有效闭合的 context 仍可缓存。
    putHttpCachePolyfill.mockClear();
    handleSummarize.mockResolvedValueOnce(
      "<summary>out of order</summary><context>good ctx</context>"
    );
    const outOfOrderRes = await apiSummarizeContextAndVideo({
      videoId: "vid-out-of-order",
      title: "Title",
      description: "Desc",
      transcript: "Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
    });
    expect(outOfOrderRes).toEqual({ context: "good ctx", summary: "" });
    expect(
      putHttpCachePolyfill.mock.calls.filter(([input]) =>
        String(input).includes("type=video_summary")
      )
    ).toHaveLength(0);
    expect(putHttpCachePolyfill).toHaveBeenCalledTimes(1);
    expect(putHttpCachePolyfill.mock.calls[0][2]).toBe("good ctx");

    putHttpCachePolyfill.mockClear();
    handleSummarize.mockResolvedValueOnce(
      "<context>good ctx 2</context><summary>truncated"
    );
    const truncatedRes = await apiSummarizeContextAndVideo({
      videoId: "vid-truncated-summary",
      title: "Title",
      description: "Desc",
      transcript: "Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
    });
    expect(truncatedRes).toEqual({ context: "good ctx 2", summary: "" });
    expect(
      putHttpCachePolyfill.mock.calls.filter(([input]) =>
        String(input).includes("type=video_summary")
      )
    ).toHaveLength(0);
    expect(putHttpCachePolyfill).toHaveBeenCalledTimes(1);
    expect(putHttpCachePolyfill.mock.calls[0][2]).toBe("good ctx 2");
  });

  test("stripThinkBlocks and parseCombinedContextSummaryResponse preserve literal <think> in body and nested <details><summary>", () => {
    // 1. 仅剥离输出头部的 <think> 推理块，正文内出现的字面量 <think> 不截断后续内容。
    expect(
      stripThinkBlocks("<think>reasoning...</think>\n<context>ok</context>")
    ).toBe("<context>ok</context>");
    expect(stripThinkBlocks("  <think>still thinking")).toBe("");
    const withLiteralThink =
      "<think>hidden draft</think>\n<context>Discusses DeepSeek-R1 <think> token behavior.</context>\n<summary>## 概述\n- 模型使用 `<think>` 标记思考过程。</summary>";
    expect(extractClosedContextBlock(withLiteralThink)).toBe(
      "Discusses DeepSeek-R1 <think> token behavior."
    );
    expect(parseCombinedContextSummaryResponse(withLiteralThink)).toEqual({
      context: "Discusses DeepSeek-R1 <think> token behavior.",
      summary: "## 概述\n- 模型使用 `<think>` 标记思考过程。",
    });

    // 2. <context> 提及 <summary> 标签且 <summary> 内嵌 <details><summary>...</summary></details> 时不被提前截断。
    const withNestedSummary =
      "<context>Explains HTML <summary>tag</summary> semantics.</context>\n<summary>## 核心要点\n<details><summary>展开详情</summary>\n详细内容\n</details>\n- 结语</summary>";
    expect(parseCombinedContextSummaryResponse(withNestedSummary)).toEqual({
      context: "Explains HTML <summary>tag</summary> semantics.",
      summary:
        "## 核心要点\n<details><summary>展开详情</summary>\n详细内容\n</details>\n- 结语",
    });
  });

  test("buildCombinedContextSummaryPrompt avoids duplicating {{transcript}} in systemPrompt and preserves title/description metadata", () => {
    // 1. 自定义 systemPrompt 已含 {{transcript}} 且 userPrompt 留空时，不重复拼接完整字幕前缀。
    const sysWithAll = buildCombinedContextSummaryPrompt({
      systemPrompt:
        "Summarize in {{to}}.\nTitle: {{title}}\nDescription: {{description}}\n{{transcript}}",
      userPrompt: "",
    });
    expect(sysWithAll.userPrompt).toBe("");
    expect(
      `${sysWithAll.systemPrompt}\n${sysWithAll.userPrompt}`.match(
        /\{\{transcript\}\}/g
      )
    ).toHaveLength(1);

    // 1b. systemPrompt 含 {{transcript}} 但省略标题/简介时，userPrompt 仅补轻量元数据头且不重复 {{transcript}}。
    const sysOnlyTranscript = buildCombinedContextSummaryPrompt({
      systemPrompt: "Summarize:\n{{transcript}}",
      userPrompt: "",
    });
    expect(sysOnlyTranscript.userPrompt).toBe(
      "Title: {{title}}\nDescription: {{description}}"
    );
    expect(sysOnlyTranscript.userPrompt).not.toContain("{{transcript}}");

    // 2. 自定义 userPrompt 含 {{transcript}} 但省略 {{title}}/{{description}} 时，前置轻量元数据头且不重复 {{transcript}}。
    const userOnlyTranscript = buildCombinedContextSummaryPrompt({
      systemPrompt: "Summarize in {{to}}",
      userPrompt: "请基于以下原稿总结：\n{{transcript}}",
    });
    expect(userOnlyTranscript.userPrompt).toBe(
      "Title: {{title}}\nDescription: {{description}}\n\n请基于以下原稿总结：\n{{transcript}}"
    );
    expect(
      userOnlyTranscript.userPrompt.match(/\{\{transcript\}\}/g)
    ).toHaveLength(1);
  });

  test("apiSummarizeContextAndVideo short-circuits when video summary cache hits and awaits cache write before resolving inflight summary", async () => {
    // 1. cachedVideoSummary 命中而 cachedContext 未命中时，仅执行轻量上下文请求且不覆盖视频总结缓存。
    getHttpCachePolyfill
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce("Cached video summary");
    putHttpCachePolyfill.mockClear();
    handleSummarize.mockClear();
    handleSummarize.mockResolvedValueOnce("Lightweight fresh context");
    const onContextReady = jest.fn();

    const reverseHit = await apiSummarizeContextAndVideo({
      videoId: "vid-reverse-cache",
      title: "Title",
      description: "Desc",
      transcript: "Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      to: "zh-CN",
      onContextReady,
    });
    expect(reverseHit).toEqual({
      context: "Lightweight fresh context",
      summary: "Cached video summary",
    });
    expect(onContextReady).toHaveBeenCalledWith("Lightweight fresh context");
    expect(handleSummarize).toHaveBeenCalledTimes(1);
    expect(handleSummarize.mock.calls[0][0].prompt.systemPrompt).not.toContain(
      "<summary>"
    );
    expect(putHttpCachePolyfill).toHaveBeenCalledTimes(1);
    expect(putHttpCachePolyfill.mock.calls[0][2]).toBe(
      "Lightweight fresh context"
    );

    // 2. 等待 putHttpCachePolyfill 落盘完成后才结算在途 Promise，且缓存写入异常不会导致总结失败。
    getHttpCachePolyfill.mockReset();
    getHttpCachePolyfill.mockResolvedValue(undefined);
    putHttpCachePolyfill.mockReset();
    handleSummarize.mockClear();

    let resolveCacheWrite;
    let cacheWriteFinished = false;
    putHttpCachePolyfill.mockImplementation((input) => {
      if (String(input).includes("type=video_summary")) {
        return new Promise((resolve) => {
          resolveCacheWrite = () => {
            cacheWriteFinished = true;
            resolve();
          };
        });
      }
      return Promise.resolve();
    });

    let resolveStream;
    handleSummarize.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStream = resolve;
        })
    );

    const raceParams = {
      videoId: "vid-cache-race",
      title: "Race Title",
      description: "Race Desc",
      transcript: "Race Transcript",
      apiSetting: { apiType: "OpenAI", apiSlug: "summary" },
      to: "zh-CN",
    };
    const combinedTask = apiSummarizeContextAndVideo({
      ...raceParams,
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    let sidebarSettled = false;
    const sidebarTask = apiSummarizeVideo({
      ...raceParams,
      prompt: DEFAULT_SUMMARY_PROMPT,
      force: false,
    }).then((val) => {
      sidebarSettled = true;
      return val;
    });

    resolveStream("<context>Ctx</context><summary>Race summary</summary>");
    await new Promise((resolve) => setTimeout(resolve, 0));

    // 缓存尚未落盘前，在途 Promise 尚未释放，侧栏仍在等待。
    expect(cacheWriteFinished).toBe(false);
    expect(sidebarSettled).toBe(false);

    resolveCacheWrite();
    const [combinedRes, sidebarRes] = await Promise.all([
      combinedTask,
      sidebarTask,
    ]);
    expect(cacheWriteFinished).toBe(true);
    expect(combinedRes.summary).toBe("Race summary");
    expect(sidebarRes).toBe("Race summary");

    // 缓存写入抛错时安全吞掉并仍返回正常总结。
    putHttpCachePolyfill.mockRejectedValueOnce(new Error("cache quota error"));
    putHttpCachePolyfill.mockRejectedValueOnce(new Error("cache quota error"));
    handleSummarize.mockResolvedValueOnce(
      "<context>Ctx2</context><summary>Resilient summary</summary>"
    );
    const resilient = await apiSummarizeContextAndVideo({
      ...raceParams,
      videoId: "vid-cache-fail",
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
    });
    expect(resilient).toEqual({
      context: "Ctx2",
      summary: "Resilient summary",
    });
    putHttpCachePolyfill.mockReset();
  });
  test("getVideoSummarySignature differentiates transcript, title, prompt, and language changes", async () => {
    const baseParams = {
      videoId: "vid_123",
      title: "Video Title",
      description: "Video Description",
      transcript: "This is the transcript content",
      apiSetting: { apiSlug: "openai_chat" },
      prompt: {
        slug: "summary_default",
        systemPrompt: "System instruction {{to}}",
        userPrompt: "Summarize: {{transcript}}",
      },
      to: "zh-CN",
    };

    const baseSig = await getVideoSummarySignature(baseParams);
    const sameSig = await getVideoSummarySignature({ ...baseParams });
    expect(sameSig).toBe(baseSig);

    // 修改字幕内容（如流式字幕补全）
    const changedTranscriptSig = await getVideoSummarySignature({
      ...baseParams,
      transcript: "This is the transcript content with more appended lines",
    });
    expect(changedTranscriptSig).not.toBe(baseSig);

    // 修改标题
    const changedTitleSig = await getVideoSummarySignature({
      ...baseParams,
      title: "Updated Title",
    });
    expect(changedTitleSig).not.toBe(baseSig);

    // 修改简介
    const changedDescSig = await getVideoSummarySignature({
      ...baseParams,
      description: "Updated Description",
    });
    expect(changedDescSig).not.toBe(baseSig);

    // 修改同一 slug 下的 userPrompt 自定义模板
    const changedUserPromptSig = await getVideoSummarySignature({
      ...baseParams,
      prompt: {
        ...baseParams.prompt,
        userPrompt: "Generate bullet points: {{transcript}}",
      },
    });
    expect(changedUserPromptSig).not.toBe(baseSig);

    // 修改同一 slug 下的 systemPrompt
    const changedSysPromptSig = await getVideoSummarySignature({
      ...baseParams,
      prompt: {
        ...baseParams.prompt,
        systemPrompt: "You are an expert summarizer in {{to}}",
      },
    });
    expect(changedSysPromptSig).not.toBe(baseSig);

    // 切换目标语言
    const changedLangSig = await getVideoSummarySignature({
      ...baseParams,
      to: "ja",
    });
    expect(changedLangSig).not.toBe(baseSig);
  });

  test("先生成、再修改输入 回归测试：修改字幕、提示词或语言后能够穿透旧缓存", async () => {
    const cacheMap = new Map();
    getHttpCachePolyfill.mockImplementation(async (key) => cacheMap.get(key));
    putHttpCachePolyfill.mockImplementation(async (key, _meta, val) =>
      cacheMap.set(key, val)
    );

    handleSummarize.mockImplementation(
      async ({ transcript, to }) => `Summary for [${transcript}] in ${to}`
    );

    const baseParams = {
      videoId: "vid_test",
      title: "Test Title",
      description: "Test Desc",
      transcript: "Initial subtitles",
      apiSetting: { apiSlug: "openai", apiType: "OpenAI" },
      prompt: {
        slug: "default_slug",
        systemPrompt: "System",
        userPrompt: "User: {{transcript}}",
      },
      to: "zh-CN",
    };

    // 1. 首次生成
    const res1 = await apiSummarizeVideo(baseParams);
    expect(res1).toBe("Summary for [Initial subtitles] in zh-CN");
    expect(handleSummarize).toHaveBeenCalledTimes(1);

    // 2. 相同输入再次打开总结，命中持久缓存
    const res2 = await apiSummarizeVideo(baseParams);
    expect(res2).toBe("Summary for [Initial subtitles] in zh-CN");
    expect(handleSummarize).toHaveBeenCalledTimes(1);

    // 3. 字幕补全更新后再次请求，缓存失效并重新生成
    const res3 = await apiSummarizeVideo({
      ...baseParams,
      transcript: "Initial subtitles + completed subtitles",
    });
    expect(res3).toBe(
      "Summary for [Initial subtitles + completed subtitles] in zh-CN"
    );
    expect(handleSummarize).toHaveBeenCalledTimes(2);

    // 4. 修改同一 slug 的提示词模板后再次请求，缓存失效并重新生成
    const res4 = await apiSummarizeVideo({
      ...baseParams,
      prompt: {
        ...baseParams.prompt,
        userPrompt: "Custom prompt: {{transcript}}",
      },
    });
    expect(handleSummarize).toHaveBeenCalledTimes(3);

    // 5. 切换目标语言后再次请求，缓存失效并重新生成
    const res5 = await apiSummarizeVideo({
      ...baseParams,
      to: "en",
    });
    expect(res5).toBe("Summary for [Initial subtitles] in en");
    expect(handleSummarize).toHaveBeenCalledTimes(4);

    // 6. force: true 强制重新生成，即使用户输入未变也绕过缓存
    const res6 = await apiSummarizeVideo({
      ...baseParams,
      force: true,
    });
    expect(res6).toBe("Summary for [Initial subtitles] in zh-CN");
    expect(handleSummarize).toHaveBeenCalledTimes(5);
  });
});

describe("terminology at translation boundaries", () => {
  const table = {
    id: "topic",
    name: "Topic",
    description: "",
    terms: "act,行动",
    aiTerms: "component,部件",
    normalMatchMode: "auto",
  };
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetCacheDigest.mockResolvedValue("a".repeat(64));
    getHttpCachePolyfill.mockResolvedValue(null);
  });
  test.each(["original", "lowercase", "whitespace"])(
    "protects normal words and restores %s provider tokens in final stream output",
    async (variation) => {
      const chunks = jest.fn();
      handleTranslate.mockImplementation(async function* (texts, options) {
        expect(texts[0]).toContain("__KISS_TERM_0__");
        expect(texts[0]).toContain("react");
        expect(options.glossary).toEqual({ component: "场景", API: "接口" });
        expect(options.apiSetting.aiTerms).toBe("");
        const result =
          variation === "lowercase"
            ? texts[0].replace(/KISS_TERM/g, "kiss_term")
            : variation === "whitespace"
              ? texts[0].replace(/(__KISS_TERM_)(\d+)__/g, "$1 $2 __")
              : texts[0];
        yield { id: 0, result };
      });
      const response = await apiTranslate({
        text: "act react",
        toLang: "zh-CN",
        fromLang: "en",
        useCache: false,
        scene: { termsList: ["topic"], aiTerms: "component,场景" },
        terminologyTables: [table],
        apiSetting: {
          ...getOpenAiApiSetting(""),
          useBatchFetch: false,
          aiTerms: "component,接口\nAPI,接口",
        },
        onStreamChunk: chunks,
      });
      expect(response.trText).toBe("行动 react");
      expect(chunks).toHaveBeenLastCalledWith({
        id: 0,
        text: "行动 react",
        isComplete: true,
      });
    }
  );
  test.each([
    ["service-a", "接口A"],
    ["service-b", "接口B"],
  ])(
    "composes the temporary scene with %s independently",
    async (apiSlug, target) => {
      handleTranslate.mockImplementation(async function* (texts, options) {
        expect(options.glossary).toEqual({
          component: "本次组件",
          API: target,
          TableOnly: "表术语",
        });
        yield { id: 0, result: texts[0] };
      });
      const response = await apiTranslate({
        text: "act react API",
        fromLang: "en",
        toLang: "zh-CN",
        useCache: false,
        scene: { termsList: ["topic"], aiTerms: "component,本次组件" },
        terminologyTables: [
          table,
          {
            ...table,
            id: "api-table",
            terms: "",
            aiTerms: "API,较低优先级\nTableOnly,表术语",
          },
        ],
        apiSetting: {
          ...getOpenAiApiSetting(""),
          apiSlug,
          useBatchFetch: false,
          termsList: ["api-table"],
          terms: "act,较低优先级",
          aiTerms: `component,接口组件\nAPI,${target}`,
        },
      });
      expect(response.trText).toBe("行动 react API");
    }
  );
  test("normal terms do not alter segmentation source or timestamps", async () => {
    const events = [{ start: 1, end: 2, text: "act" }];
    handleSubtitle.mockResolvedValue([
      { start: 1, end: 2, text: "act", translation: "wrong" },
    ]);
    const result = await apiSubtitle({
      videoId: "v",
      chunkSign: "c",
      events,
      toLang: "zh-CN",
      scene: { termsList: ["topic"] },
      terminologyTables: [table],
      apiSetting: getOpenAiApiSetting(""),
    });
    expect(handleSubtitle.mock.calls.at(-1)[0].events).toEqual(events);
    expect(result).toEqual([
      {
        start: 1,
        end: 2,
        text: "act",
        translation: "",
        _isDraftTranslation: true,
      },
    ]);
    expect(events).toEqual([{ start: 1, end: 2, text: "act" }]);
  });

  test("rejects legacy script plugins with LEGACY_SCRIPT_UNSUPPORTED before capability or network calls", async () => {
    jest.clearAllMocks();
    const legacyScriptApi = {
      apiSlug: "legacy-script",
      apiName: "Legacy Script",
      apiType: "custom-plugin",
      provider: {
        apiVersion: 1,
        implementation: { kind: "script" },
        capabilities: { translate: { outputModes: ["final"] } },
      },
    };
    await expect(
      apiTranslate({
        text: "Hello world",
        fromLang: "en",
        toLang: "zh-CN",
        apiSetting: legacyScriptApi,
      })
    ).rejects.toMatchObject({
      code: "LEGACY_SCRIPT_UNSUPPORTED",
      message: expect.stringContaining(
        "Legacy script plugins are no longer supported"
      ),
    });
    expect(getHttpCachePolyfill).not.toHaveBeenCalled();
    expect(handleTranslate).not.toHaveBeenCalled();
    expect(fetchData).not.toHaveBeenCalled();
  });
});
