import { translatePlugin } from "./translationAdapter";
import { invokePlugin } from "./bridge";
jest.mock("./bridge", () => ({ invokePlugin: jest.fn() }));
const provider = { implementation: { kind: "declarative" } };

test("plugin adapter maps stable IDs back to BatchQueue indexes regardless of order", async () => {
  const cancel = jest.fn();
  invokePlugin.mockReturnValue({
    cancel,
    events: [
      { type: "item.delta", id: "1", text: "乙" },
      { type: "item.delta", id: "0", text: "甲" },
      { type: "item.delta", id: "1", text: "方" },
      { type: "item.complete", id: "1", text: "乙方" },
      { type: "item.delta", id: "1", text: "late" },
    ],
    result: Promise.resolve({
      items: [
        { id: "1", text: "乙方" },
        { id: "0", text: "甲方" },
      ],
      sourceLanguage: "en",
    }),
  });
  const results = [];
  for await (const result of translatePlugin(["A", "B"], {
    apiSetting: { apiSlug: "original", provider },
    toLang: "zh",
  }))
    results.push(result);
  expect(results).toEqual([
    { id: 1, partialText: "乙", isComplete: false },
    { id: 0, partialText: "甲", isComplete: false },
    { id: 1, partialText: "乙方", isComplete: false },
    { id: 1, partialText: "乙方", isSegmentComplete: true, isComplete: false },
    { id: 1, result: ["乙方", "en"] },
    { id: 0, result: ["甲方", "en"] },
  ]);
  expect(invokePlugin.mock.calls[0][0]).toBe("original");
  expect(cancel).toHaveBeenCalledTimes(1);
});

test("plugin adapter prefers per-item sourceLanguage and falls back to batch sourceLanguage", async () => {
  invokePlugin.mockReturnValue({
    cancel: jest.fn(),
    events: [],
    result: Promise.resolve({
      items: [
        { id: "0", text: "17.7K次查看", sourceLanguage: "en" },
        { id: "1", text: "中文推文", sourceLanguage: "zh-CN" },
        { id: "2", text: "未知语种", sourceLanguage: "" },
        { id: "3", text: "回退项" },
      ],
      sourceLanguage: "en",
    }),
  });
  const results = [];
  for await (const result of translatePlugin(
    ["17.7KViews", "中文推文", "...", "fallback"],
    {
      apiSetting: { apiSlug: "mixed", provider },
      toLang: "zh-CN",
    }
  ))
    results.push(result);
  expect(results).toEqual([
    { id: 0, result: ["17.7K次查看", "en"] },
    { id: 1, result: ["中文推文", "zh-CN"] },
    { id: 2, result: ["未知语种", ""] },
    { id: 3, result: ["回退项", "en"] },
  ]);
});

test("a row completion before a failed/truncated final response never reaches the cache as result", async () => {
  let failBatch;
  invokePlugin.mockReturnValue({
    cancel: jest.fn(),
    events: [{ type: "item.complete", id: "0", text: "你好" }],
    result: new Promise((_, reject) => {
      failBatch = reject;
    }),
  });
  const stream = translatePlugin(["hello", "world"], {
    apiSetting: {
      apiSlug: "id",
      provider,
      useBatchFetch: true,
      useStream: true,
    },
    toLang: "zh-CN",
  });
  await expect(stream.next()).resolves.toEqual({
    done: false,
    value: {
      id: 0,
      partialText: "你好",
      isSegmentComplete: true,
      isComplete: false,
    },
  });
  failBatch(new Error("truncated"));
  await expect(stream.next()).rejects.toThrow("truncated");
});

test("partial results do not hide a failed final invocation", async () => {
  const error = new Error("failed");
  invokePlugin.mockReturnValue({
    cancel: jest.fn(),
    events: { async *[Symbol.asyncIterator]() {} },
    result: Promise.reject(error),
  });
  const consume = async () => {
    for await (const _ of translatePlugin(["A"], {
      apiSetting: { apiSlug: "id", provider },
      toLang: "zh",
    })) {
      void _;
    }
  };
  await expect(consume()).rejects.toBe(error);
});

test("plugin deltas accumulate for renderers and scene glossary overrides interface terms", async () => {
  invokePlugin.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({ items: [{ id: "0", text: "你好" }] }),
    events: {
      async *[Symbol.asyncIterator]() {
        yield { type: "item.delta", id: "0", text: "你" };
        yield { type: "item.delta", id: "0", text: "好" };
      },
    },
  });
  const output = [];
  for await (const item of translatePlugin(["hello"], {
    apiSetting: { apiSlug: "a", aiTerms: "term,API", provider },
    toLang: "zh",
    glossary: { term: "scene" },
    docInfo: { title: "page", context: "paragraph" },
  }))
    output.push(item);
  expect(output.slice(0, 2).map((item) => item.partialText)).toEqual([
    "你",
    "你好",
  ]);
  const input = invokePlugin.mock.calls.at(-1)[2];
  expect(input.glossary).toEqual({ term: "scene" });
  expect(input.document.title).toBe("page");
  expect(input.context).toBe("paragraph");
});

test("plugin adapter falls back to page docInfo when docInfo is omitted", async () => {
  const originalTitle = document.title;
  document.title = "Substack Article";
  const metaDesc = document.createElement("meta");
  metaDesc.setAttribute("name", "description");
  metaDesc.setAttribute("content", "Article description");
  const metaOg = document.createElement("meta");
  metaOg.setAttribute("property", "og:description");
  metaOg.setAttribute("content", "OG summary");
  document.head.append(metaDesc, metaOg);

  try {
    invokePlugin.mockReturnValue({
      cancel: jest.fn(),
      events: [],
      result: Promise.resolve({ items: [{ id: "0", text: "你好" }] }),
    });
    for await (const _ of translatePlugin(["hello"], {
      apiSetting: { apiSlug: "a", provider },
      toLang: "zh",
    })) {
      void _;
    }
    const input = invokePlugin.mock.calls.at(-1)[2];
    expect(input.document).toEqual({
      title: "Substack Article",
      description: "Article description",
      summary: "OG summary",
      url: "",
    });
    expect(input.context).toBe("OG summary");

    invokePlugin.mockReturnValue({
      cancel: jest.fn(),
      events: [],
      result: Promise.resolve({ items: [{ id: "0", text: "你好" }] }),
    });
    for await (const _ of translatePlugin(["hello"], {
      apiSetting: { apiSlug: "a", provider },
      toLang: "zh",
      docInfo: {},
    })) {
      void _;
    }
    const explicitEmptyInput = invokePlugin.mock.calls.at(-1)[2];
    expect(explicitEmptyInput.document).toEqual({
      title: "",
      description: "",
      summary: "",
      url: "",
    });
  } finally {
    document.title = originalTitle;
    metaDesc.remove();
    metaOg.remove();
  }
});

describe("plugin translation batch validation", () => {
  const first = { id: "0", text: "甲" };
  const second = { id: "1", text: "乙" };
  const complete = { type: "item.complete", ...first };
  const valid = [first, second];
  const invalid = "Invalid translation result.";

  test.each([
    [
      "unknown event ID",
      [{ type: "item.delta", id: "2", text: "丙" }],
      valid,
      "Unknown translation item ID.",
    ],
    [
      "duplicate completion",
      [complete],
      valid,
      "Duplicate translation completion.",
    ],
    ["unknown ID", [], [first, { ...second, id: "2" }], invalid],
    ["numeric ID", [], [first, { ...second, id: 1 }], invalid],
    ["zero-padded ID", [], [first, { ...second, id: "01" }], invalid],
    ["duplicate ID", [], [first, first], invalid],
    ["missing ID", [], [first], "Missing translation result."],
    ["non-string text", [], [first, { ...second, text: null }], invalid],
    [
      "non-string item sourceLanguage",
      [],
      [first, { ...second, sourceLanguage: 42 }],
      invalid,
    ],
    [
      "rewritten completion",
      [],
      [second, { ...first, text: "改" }],
      "Final translation rewrote a completed item.",
    ],
  ])(
    "rejects %s before yielding any final result",
    async (_, events, items, error) => {
      const cancel = jest.fn();
      invokePlugin.mockReturnValueOnce({
        cancel,
        events: [complete, ...events],
        result: Promise.resolve({ items }),
      });
      const stream = translatePlugin(["A", "B"], {
        apiSetting: { apiSlug: "batch", provider },
        toLang: "zh",
      });
      await expect(stream.next()).resolves.toEqual({
        done: false,
        value: {
          id: 0,
          partialText: "甲",
          isSegmentComplete: true,
          isComplete: false,
        },
      });
      await expect(stream.next()).rejects.toThrow(error);
      expect(cancel).toHaveBeenCalledTimes(1);
    }
  );
});
