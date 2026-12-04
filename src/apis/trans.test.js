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

jest.mock("../libs/msg", () => ({
  sendBgMsg: jest.fn(),
}));

jest.mock("../libs/browser", () => ({
  isBg: () => true,
}));

jest.mock("../libs/builtinAI", () => ({
  chromeTranslate: jest.fn(),
  chromeSummarize: jest.fn(),
}));

jest.mock("../libs/log", () => ({
  ...jest.requireActual("../libs/log"),
  logger: {
    child: () => ({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

import { fetchData, fetchStream } from "../libs/fetch";
import { handleNativeSummarize } from "./trans";

async function* chunksOf(items, { failAfter = Infinity, error } = {}) {
  let count = 0;
  for (const item of items) {
    yield item;
    count += 1;
    if (count >= failAfter) {
      throw error || new Error("stream error");
    }
  }
}

describe("handleNativeSummarize streaming and fallback", () => {
  const baseApiSetting = {
    apiType: "OpenAI",
    apiSlug: "openai-summary",
    url: "https://api.openai.com/v1/chat/completions",
    key: "sk-test",
    model: "gpt-4o-mini",
    useStream: true,
  };

  const basePrompt = {
    systemPrompt: "Summarize {{to}}",
    userPrompt: "Title: {{title}}\n{{transcript}}",
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("accumulates SSE stream deltas and invokes onStreamChunk incrementally", async () => {
    fetchStream.mockReturnValueOnce(
      chunksOf([
        JSON.stringify({
          choices: [{ delta: { content: "<context>Brief " } }],
        }),
        "not-valid-json",
        JSON.stringify({
          choices: [
            { delta: { content: "info</context>\n<summary>OK</summary>" } },
          ],
        }),
      ])
    );

    const onStreamChunk = jest.fn();
    const result = await handleNativeSummarize({
      title: "Demo",
      description: "Desc",
      transcript: "Hello world",
      apiSetting: baseApiSetting,
      prompt: basePrompt,
      to: "zh-CN",
      onStreamChunk,
    });

    expect(result).toBe("<context>Brief info</context>\n<summary>OK</summary>");
    expect(onStreamChunk).toHaveBeenCalledTimes(2);
    expect(onStreamChunk).toHaveBeenNthCalledWith(1, "<context>Brief ");
    expect(onStreamChunk).toHaveBeenNthCalledWith(
      2,
      "<context>Brief info</context>\n<summary>OK</summary>"
    );
    expect(fetchData).not.toHaveBeenCalled();
  });

  test("falls back to non-stream request when stream errors and shouldFallbackOnStreamError returns true", async () => {
    fetchStream.mockReturnValueOnce(
      chunksOf(
        [
          JSON.stringify({
            choices: [{ delta: { content: "<context>partial" } }],
          }),
        ],
        { failAfter: 1, error: new Error("SSE broken before context closed") }
      )
    );
    fetchData.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content:
              "<context>Fallback ctx</context><summary>Fallback sum</summary>",
          },
        },
      ],
    });

    const shouldFallbackOnStreamError = jest.fn(() => true);
    const result = await handleNativeSummarize({
      title: "Demo",
      description: "Desc",
      transcript: "Hello world",
      apiSetting: baseApiSetting,
      prompt: basePrompt,
      to: "zh-CN",
      onStreamChunk: jest.fn(),
      shouldFallbackOnStreamError,
    });

    expect(shouldFallbackOnStreamError).toHaveBeenCalledWith(
      "<context>partial",
      expect.any(Error)
    );
    expect(fetchData).toHaveBeenCalledTimes(1);
    expect(result).toBe(
      "<context>Fallback ctx</context><summary>Fallback sum</summary>"
    );
  });

  test("rethrows stream error without fallback when shouldFallbackOnStreamError returns false", async () => {
    const streamErr = new Error("SSE broken mid-summary");
    fetchStream.mockReturnValueOnce(
      chunksOf(
        [
          JSON.stringify({
            choices: [
              { delta: { content: "<context>Done</context><summary>Half" } },
            ],
          }),
        ],
        { failAfter: 1, error: streamErr }
      )
    );

    const shouldFallbackOnStreamError = jest.fn(() => false);
    await expect(
      handleNativeSummarize({
        title: "Demo",
        description: "Desc",
        transcript: "Hello world",
        apiSetting: baseApiSetting,
        prompt: basePrompt,
        to: "zh-CN",
        onStreamChunk: jest.fn(),
        shouldFallbackOnStreamError,
      })
    ).rejects.toThrow("SSE broken mid-summary");

    expect(shouldFallbackOnStreamError).toHaveBeenCalledWith(
      "<context>Done</context><summary>Half",
      streamErr
    );
    expect(fetchData).not.toHaveBeenCalled();
  });
});
