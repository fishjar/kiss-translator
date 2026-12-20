import { TextDecoder, TextEncoder } from "util";
import { runDashscopeMultimodalAsr, runDashscopeMtUni } from "./dashscopeAsr";

beforeAll(() => {
  global.TextDecoder = TextDecoder;
  global.TextEncoder = TextEncoder;
});

function makeAudioCtx(blobType = "audio/wav", responseBody = {}) {
  const requests = [];
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const blob = {
    size: bytes.byteLength,
    type: blobType,
    arrayBuffer: async () => bytes.buffer,
  };
  return {
    requests,
    ctx: {
      assets: { get: () => blob },
      helpers: {
        openai: {
          audio: {
            parseTranscription: ({ body }) => body,
          },
        },
      },
      http: {
        request: async (req) => {
          requests.push(req);
          return { status: 200, body: responseBody };
        },
      },
    },
  };
}

test("runDashscopeMultimodalAsr rejects invalid baseUrl with query params", async () => {
  const { ctx } = makeAudioCtx();
  await expect(
    runDashscopeMultimodalAsr(
      {
        baseUrl: "https://dashscope.aliyuncs.com/api/v1?foo=1",
        model: "qwen3-asr",
      },
      { audio: { assetId: "a1", mimeType: "audio/wav" } },
      ctx
    )
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
});

test("runDashscopeMultimodalAsr rejects audio blob MIME mismatch", async () => {
  const { ctx } = makeAudioCtx("image/png");
  await expect(
    runDashscopeMultimodalAsr(
      { baseUrl: "https://dashscope.aliyuncs.com/api/v1", model: "qwen3-asr" },
      { audio: { assetId: "a1", mimeType: "audio/wav" } },
      ctx
    )
  ).rejects.toMatchObject({ code: "INVALID_ASSET" });
});

test("runDashscopeMultimodalAsr trims baseUrl and parses response text", async () => {
  const jsonBody = JSON.stringify({
    output: {
      text: "你好世界",
      sentence: {
        sentence_end: true,
        begin_time: 0,
        end_time: 1000,
        text: "你好世界",
        words: [],
      },
    },
  });
  const { ctx, requests } = makeAudioCtx("audio/wav", jsonBody);
  const result = await runDashscopeMultimodalAsr(
    {
      baseUrl: "  https://dashscope.aliyuncs.com/api/v1/  ",
      model: "qwen3-asr",
    },
    { audio: { assetId: "a1", mimeType: "audio/wav" }, language: "zh-CN" },
    ctx
  );
  expect(requests[0].url).toBe(
    "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"
  );
  expect(result.text).toBe("你好世界");
});

test("runDashscopeMtUni translates batch texts and validates baseUrl", async () => {
  const { ctx, requests } = makeAudioCtx(
    "audio/wav",
    JSON.stringify({
      output: {
        Success: true,
        Data: { TranslatedTexts: ["你好", "世界"] },
      },
    })
  );
  const result = await runDashscopeMtUni(
    { baseUrl: "https://dashscope.aliyuncs.com/api/v1", model: "qwen-mt-uni" },
    {
      items: [{ text: "Hello" }, { text: "World" }],
      sourceLanguage: "en",
      targetLanguage: "zh-CN",
      translationMode: "batch",
    },
    ctx
  );
  expect(requests[0].url).toBe(
    "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"
  );
  expect(result).toEqual({ items: [{ text: "你好" }, { text: "世界" }] });
});

test("runDashscopeMultimodalAsr allows 9 MiB audio and rejects >16 MiB audio", async () => {
  const jsonBody = JSON.stringify({
    output: {
      text: "ok",
      sentence: {
        sentence_end: true,
        begin_time: 0,
        end_time: 1000,
        text: "ok",
        words: [],
      },
    },
  });
  const nineMiB = new Uint8Array(9 * 1024 * 1024);
  const ctxOk = {
    assets: {
      get: () => ({
        size: nineMiB.byteLength,
        type: "audio/mp4",
        arrayBuffer: async () => nineMiB.buffer,
      }),
    },
    helpers: {
      openai: {
        audio: { parseTranscription: ({ body }) => body },
      },
    },
    http: {
      request: async () => ({ status: 200, body: jsonBody }),
    },
  };
  await expect(
    runDashscopeMultimodalAsr(
      { baseUrl: "https://dashscope.aliyuncs.com/api/v1", model: "qwen3-asr" },
      { audio: { assetId: "a1", mimeType: "audio/mp4" } },
      ctxOk
    )
  ).resolves.toMatchObject({ text: "ok" });

  const ctxOversized = {
    ...ctxOk,
    assets: {
      get: () => ({
        size: 16 * 1024 * 1024 + 1,
        type: "audio/mp4",
        arrayBuffer: async () => new ArrayBuffer(0),
      }),
    },
  };
  await expect(
    runDashscopeMultimodalAsr(
      { baseUrl: "https://dashscope.aliyuncs.com/api/v1", model: "qwen3-asr" },
      { audio: { assetId: "a2", mimeType: "audio/mp4" } },
      ctxOversized
    )
  ).rejects.toMatchObject({
    code: "RESOURCE_BUDGET_EXCEEDED",
    message: "Asset exceeds 16 MiB.",
  });
});
