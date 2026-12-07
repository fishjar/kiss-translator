jest.mock("query-string", () => ({
  stringify: (obj) => new URLSearchParams(obj).toString(),
}));

jest.mock("@streamparser/json", () => ({
  JSONParser: jest.fn(),
}));

jest.mock("../libs/fetch", () => ({
  fetchData: jest.fn(),
  fetchStream: jest.fn(),
}));

jest.mock("../libs/docInfo", () => ({
  getDocInfo: () => ({}),
}));

import { handleTranslate } from "./trans";
import {
  API_SPE_TYPES,
  DEFAULT_API_LIST,
  normalizeApiThinkingSetting,
  OPT_TRANS_OPENDESIGNGO,
  THINKING_API_REGISTRY,
  resolveApiPromptSettings,
} from "../config";
import { fetchData } from "../libs/fetch";

const getApiSetting = (update = {}) =>
  resolveApiPromptSettings({
    ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_OPENDESIGNGO),
    isDisabled: false,
    useStream: false,
    useBatchFetch: true,
    key: "sk-opendesign-test-key",
    fetchInterval: 0,
    fetchLimit: 1,
    httpTimeout: 1000,
    ...update,
  });

const mockOnce = () => {
  fetchData.mockResolvedValueOnce({
    id: "chatcmpl-opendesigngo-test",
    object: "chat.completion",
    created: 1782580528,
    model: "deepseek-v4.1-flash",
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content:
            '<root>\n    <t id="0" sourceLanguage="en">敏捷的棕色狐狸跳过了懒惰的狗。</t>\n</root>',
        },
        logprobs: null,
        finish_reason: "stop",
      },
    ],
    usage: {
      prompt_tokens: 120,
      completion_tokens: 24,
      total_tokens: 144,
    },
  });
};

const translate = async (apiSetting) => {
  const result = [];
  for await (const item of handleTranslate(
    ["The quick brown fox jumps over the lazy dog."],
    {
      from: "en",
      to: "zh-CN",
      fromLang: "English",
      toLang: "Chinese",
      langMap: () => "",
      glossary: "",
      apiSetting,
      usePool: false,
    }
  )) {
    result.push(item);
  }
  return result;
};

describe("OpenDesignGo interface", () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  test("ships a default endpoint, model list URL and model", () => {
    const api = DEFAULT_API_LIST.find(
      (item) => item.apiType === OPT_TRANS_OPENDESIGNGO
    );

    expect(api).toMatchObject({
      apiSlug: OPT_TRANS_OPENDESIGNGO,
      apiName: OPT_TRANS_OPENDESIGNGO,
      url: "https://amr-link.open-design.ai/v1/chat/completions",
      modelListUrl: "https://amr-link.open-design.ai/v1/models",
      model: "deepseek-v4.1-flash",
      useBatchFetch: true,
      useStream: true,
      isDisabled: true,
    });
  });

  test("is registered as an AI engine with batch, context, stream and multi-key support", () => {
    expect(API_SPE_TYPES.builtin.has(OPT_TRANS_OPENDESIGNGO)).toBe(true);
    expect(API_SPE_TYPES.ai.has(OPT_TRANS_OPENDESIGNGO)).toBe(true);
    expect(API_SPE_TYPES.mulkeys.has(OPT_TRANS_OPENDESIGNGO)).toBe(true);
    expect(API_SPE_TYPES.batch.has(OPT_TRANS_OPENDESIGNGO)).toBe(true);
    expect(API_SPE_TYPES.context.has(OPT_TRANS_OPENDESIGNGO)).toBe(true);
    expect(API_SPE_TYPES.stream.has(OPT_TRANS_OPENDESIGNGO)).toBe(true);
    expect(API_SPE_TYPES.machine.has(OPT_TRANS_OPENDESIGNGO)).toBe(false);
  });

  test("sends an OpenAI-compatible request with bearer auth", async () => {
    mockOnce();

    const result = await translate(getApiSetting());
    const [url, init] = fetchData.mock.calls[0];
    const body = JSON.parse(init.body);

    expect(url).toBe("https://amr-link.open-design.ai/v1/chat/completions");
    expect(init.headers).toMatchObject({
      "Content-type": "application/json",
      Authorization: "Bearer sk-opendesign-test-key",
    });
    expect(body).toMatchObject({
      model: "deepseek-v4.1-flash",
      temperature: 0,
      stream: false,
    });
    expect(body.reasoning_effort).toBeUndefined();
    expect(result).toEqual([
      { id: 0, result: ["敏捷的棕色狐狸跳过了懒惰的狗。", "en"] },
    ]);
  });

  test("maps OpenAI reasoning models via reasoning_effort when enabled", async () => {
    mockOnce();

    expect(THINKING_API_REGISTRY[OPT_TRANS_OPENDESIGNGO].adapter).toBe(
      "openai"
    );

    const apiSetting = normalizeApiThinkingSetting(
      getApiSetting({
        model: "gpt-6-luna",
        thinkingMode: "enabled",
        thinkingEffort: "low",
      })
    );

    await translate(apiSetting);
    const [, init] = fetchData.mock.calls[0];
    const body = JSON.parse(init.body);

    expect(body.reasoning_effort).toBe("low");
    expect(body.temperature).toBeUndefined();
  });
});
