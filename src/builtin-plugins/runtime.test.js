import { createNativeRegistry } from "./runtime";
import {
  handleNativeTranslate as handleTranslate,
  handleNativeSummarize,
} from "../apis/trans";
import { OPT_TRANS_OPENAI } from "../config/api";
import { apiTranslate } from "../apis";
import { createRealtimeStreamParser } from "../libs/stream";
jest.mock("@streamparser/json", () =>
  jest.requireActual("../../node_modules/@streamparser/json/dist/cjs/index.js")
);
const { TextDecoder, TextEncoder } = require("util");
global.TextEncoder = global.TextEncoder || TextEncoder;
global.TextDecoder = global.TextDecoder || TextDecoder;
jest.mock("query-string", () => ({
  stringify: (value) => new URLSearchParams(value).toString(),
}));
jest.mock("../libs/fetch", () => ({ fetchData: jest.fn() }));
jest.mock("../apis", () => ({ apiTranslate: jest.fn() }));
jest.mock("../apis/trans", () => ({
  handleNativeTranslate: jest.fn(),
  handleNativeDict: jest.fn(async () => "definition"),
  handleNativeSummarize: jest.fn(async () => "summary"),
  handleNativeSubtitle: jest.fn(async () => []),
}));
beforeEach(() =>
  handleTranslate.mockImplementation(async function* () {
    yield { id: 1, result: ["乙", "en"] };
    yield { id: 0, result: ["甲", "en"] };
  })
);

test("native LINE streaming keeps split break tags out of emitted deltas", async () => {
  handleTranslate.mockImplementationOnce(async function* () {
    const parser = createRealtimeStreamParser();
    for (const chunk of ["0 | First", "<br", ">", "<br /", ">Second"]) {
      yield* parser.write(chunk);
    }
    yield { id: 0, result: ["First\n\nSecond", "en"] };
  });
  const registry = createNativeRegistry(() => ({
    apiType: OPT_TRANS_OPENAI,
    apiSlug: "line-stream",
    useStream: true,
    useBatchFetch: true,
    batchProtocol: "line",
    streamRenderMode: "realtime",
  }));
  const call = registry.invoke("line-stream", "translate", {
    items: [{ id: "first", text: "First\n\nSecond" }],
    targetLanguage: "zh-CN",
  });
  const events = [];
  for await (const event of call.events) events.push(event);
  await expect(call.result).resolves.toMatchObject({
    items: [{ id: "first", text: "First\n\nSecond" }],
  });
  const deltas = events.filter((event) => event.type === "item.delta");
  expect(deltas.every((event) => event.id === "first")).toBe(true);
  expect(deltas.map((event) => event.text).join("")).toBe("First\n\nSecond");
  expect(events.filter((event) => event.type === "item.complete")).toEqual([
    expect.objectContaining({ id: "first", text: "First\n\nSecond" }),
  ]);
});

test.each([undefined, {}, { systemPrompt: "Custom", userPrompt: "" }])(
  "native summary dispatch preserves absence versus custom prompt (%#)",
  async (prompt) => {
    handleNativeSummarize.mockResolvedValueOnce("Summary");
    const api = {
      apiType: OPT_TRANS_OPENAI,
      apiSlug: "summary",
      useStream: false,
    };
    const registry = createNativeRegistry(() => api, {
      nativeOptions: { prompt },
    });
    await registry.invoke("summary", "summarize", {
      text: "Transcript",
      document: { title: "Title", description: "Description" },
      instructions: prompt?.systemPrompt,
      userPrompt: prompt?.userPrompt,
    }).result;
    expect(handleNativeSummarize).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Title",
        description: "Description",
        transcript: "Transcript",
        prompt,
      })
    );
  }
);

test("old network VLM selections and snapshots cannot invoke a removed native handler", async () => {
  const registry = createNativeRegistry(() => ({
    apiType: OPT_TRANS_OPENAI,
    apiSlug: "old-vision",
    enabledCapabilities: ["parseImage"],
    provider: {
      apiVersion: 1,
      implementation: { kind: "native", entry: OPT_TRANS_OPENAI },
      capabilities: {
        parseImage: { handler: "parseImage", outputModes: ["complete"] },
      },
    },
  }));
  await expect(
    registry.invoke("old-vision", "parseImage", { image: "unused" }).result
  ).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
});

test("production native registry routes old settings without persisting or changing IDs", async () => {
  const old = {
    apiType: OPT_TRANS_OPENAI,
    apiSlug: "existing",
    useStream: false,
  };
  const registry = createNativeRegistry(() => old);
  await expect(
    registry.invoke("existing", "translate", {
      items: [
        { id: "first", text: "A" },
        { id: "second", text: "B" },
      ],
      targetLanguage: "zh-CN",
    }).result
  ).resolves.toEqual({
    items: [
      { id: "first", text: "甲", sourceLanguage: "en" },
      { id: "second", text: "乙", sourceLanguage: "en" },
    ],
    sourceLanguage: "en",
  });
  expect(old.provider).toBeUndefined();
  expect(handleTranslate.mock.calls[0][1].apiSetting.apiSlug).toBe("existing");
});
test("external snapshots cannot select a compiled native entry", async () => {
  const registry = createNativeRegistry(() => ({
    apiType: OPT_TRANS_OPENAI,
    provider: {
      apiVersion: 1,
      source: { external: true },
      implementation: { kind: "native", entry: OPT_TRANS_OPENAI },
    },
  }));
  await expect(
    registry.invoke("forged", "summarize", { text: "x" }).result
  ).rejects.toMatchObject({ code: "NATIVE_ACCESS_DENIED" });
});

test.each(["text", "html"])(
  "browser native translation preserves item ID and %s format",
  async (textFormat) => {
    apiTranslate.mockResolvedValue({
      trText: "浏览器译文",
      srLang: "en",
      srCode: "en",
      isSame: false,
    });
    const registry = createNativeRegistry(() => ({
      apiType: "BuiltinAI",
      apiSlug: "browser",
      isDisabled: false,
    }));
    await expect(
      registry.invoke("browser", "translate", {
        items: [{ id: "stable-id", text: "hello" }],
        targetLanguage: "zh-CN",
        textFormat,
      }).result
    ).resolves.toEqual({
      items: [{ id: "stable-id", text: "浏览器译文", sourceLanguage: "en" }],
      sourceLanguage: "en",
    });
    expect(apiTranslate).toHaveBeenLastCalledWith(
      expect.objectContaining({ textFormat })
    );
  }
);

test("native translate preserves per-item sourceLanguage in out-of-order mixed and partial batches", async () => {
  handleTranslate.mockImplementationOnce(async function* () {
    yield { id: 1, result: ["中文推文", "zh-CN"] };
    yield { id: 0, result: ["17.7K次查看", "en"] };
    yield { id: 2, result: ["无语种", ""] };
  });
  const registry = createNativeRegistry(() => ({
    apiType: OPT_TRANS_OPENAI,
    apiSlug: "mixed-batch",
    useStream: false,
    useBatchFetch: true,
  }));
  await expect(
    registry.invoke("mixed-batch", "translate", {
      items: [
        { id: "0", text: "17.7KViews" },
        { id: "1", text: "中文推文" },
        { id: "2", text: "..." },
      ],
      targetLanguage: "zh-CN",
    }).result
  ).resolves.toEqual({
    items: [
      { id: "0", text: "17.7K次查看", sourceLanguage: "en" },
      { id: "1", text: "中文推文", sourceLanguage: "zh-CN" },
      { id: "2", text: "无语种" },
    ],
  });
});

test("native translate does not short-circuit page docInfo with an all-empty document", async () => {
  const api = {
    apiType: OPT_TRANS_OPENAI,
    apiSlug: "docinfo-empty",
    useStream: false,
  };
  const items = [
    { id: "0", text: "Hello" },
    { id: "1", text: "World" },
  ];
  const registry = createNativeRegistry(() => api);
  await registry.invoke("docinfo-empty", "translate", {
    items,
    targetLanguage: "zh-CN",
    context: "",
    document: { title: "", description: "", summary: "", url: "" },
  }).result;
  expect(handleTranslate.mock.calls.at(-1)[1].docInfo).toBeUndefined();

  const explicitEmptyRegistry = createNativeRegistry(() => api, {
    nativeOptions: { docInfo: {} },
  });
  await explicitEmptyRegistry.invoke("docinfo-empty", "translate", {
    items,
    targetLanguage: "zh-CN",
    context: "",
    document: { title: "", description: "", summary: "", url: "" },
  }).result;
  expect(handleTranslate.mock.calls.at(-1)[1].docInfo).toEqual({});
});
