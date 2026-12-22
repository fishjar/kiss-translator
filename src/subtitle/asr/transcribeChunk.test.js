import { transcribeAudioChunk as transcribe } from "./transcribeChunk";
import { invokeService } from "../../providers/serviceRuntime";
import { invokeBridgedService } from "../../providers/bridgeInvocation";
import {
  createAssetStore,
  createTransportBroker,
} from "../../providers/transport";

jest.mock("../../providers/serviceRuntime", () => ({
  invokeService: jest.fn(),
}));
jest.mock("../../providers/bridgeInvocation", () => ({
  invokeBridgedService: jest.fn(),
}));

const transcribeAudioChunk = (service, chunk, options = {}) =>
  transcribe(service, chunk, {
    prepareAudio: async () => ({
      blob: new Blob(["aac"], { type: "audio/mp4" }),
      startMs: chunk.startSample / 16,
      endMs: chunk.endSample / 16,
    }),
    ...options,
  });
const service = {
  apiSlug: "test-asr",
  apiType: "Plugin",
  provider: {
    capabilities: { transcribe: { handler: "transcribe", timestamps: true } },
  },
};
const chunk = {
  startSample: 160000,
  endSample: 192000,
  audio: new Float32Array(32000),
  silent: false,
};

test("uncertain language is deferred instead of becoming an empty recognized block", async () => {
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({ text: "", languagePending: true }),
  });
  expect(
    await transcribeAudioChunk(service, chunk, { language: "auto" })
  ).toMatchObject({ languagePending: true, segments: [] });
});

test("detected language and confidence survive the service boundary", async () => {
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({
      text: "你好",
      language: "zh",
      languageConfidence: 0.95,
    }),
  });
  expect(
    await transcribeAudioChunk(service, chunk, { language: "auto" })
  ).toMatchObject({ language: "zh", languageConfidence: 0.95 });
});

test("word timestamps and real pauses are mapped to global video time", async () => {
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({
      text: "one two",
      segments: [
        {
          start: 0.1,
          end: 2,
          text: "one two",
          words: [
            { start: 0.1, end: 0.5, text: "one" },
            { start: 1, end: 2, text: " two" },
          ],
        },
      ],
    }),
  });
  const result = await transcribeAudioChunk(service, chunk);
  expect(result.segments[0].words).toEqual([
    { start: 10.1, end: 10.5, text: "one" },
    { start: 11, end: 12, text: " two" },
  ]);
  expect(result.events).toHaveLength(2);
  expect(result.events[0].dDurationMs).toBeCloseTo(400);
});

test("genuine zero-duration words retain their text and original time points", async () => {
  const text = "A test. Next A.";
  const words = [
    { start: 0, end: 0.5, text: "A" },
    { start: 1, end: 1, text: " test." },
    { start: 1.5, end: 1.8, text: " Next" },
    { start: 2, end: 2, text: " A." },
  ];
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({
      text,
      segments: [{ start: 0, end: 2, text, words }],
    }),
  });
  const result = await transcribeAudioChunk(service, chunk);
  expect(result.segments[0].text).toBe(text);
  expect(result.segments[0].words).toEqual(
    words.map((word) => ({
      ...word,
      start: word.start + 10,
      end: word.end + 10,
    }))
  );
  expect(result.events.map((event) => event.segs[0].utf8).join("")).toBe(text);
});

test("compiled local ASR uses the privileged bridge rather than a page BroadcastChannel", async () => {
  invokeBridgedService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({ text: "local speech" }),
  });
  await expect(
    transcribeAudioChunk(
      {
        apiType: "LocalAI",
        apiSlug: "local",
        modelRef: "sensevoice-small",
        enabledCapabilities: ["transcribe"],
      },
      chunk
    )
  ).resolves.toMatchObject({ timingSource: "audio-chunk" });
  expect(invokeService).not.toHaveBeenCalled();
  expect(invokeBridgedService).toHaveBeenCalledWith(
    "local",
    "transcribe",
    expect.any(Object),
    expect.objectContaining({ signal: undefined })
  );
});

test("an independent M4A accepts optional timestamps and maps every sentence to global video time", async () => {
  const cancel = jest.fn();
  let assets;
  invokeService.mockImplementation((api, capability, input, options) => {
    assets = options.assets;
    expect(input.requireTimestamps).toBe(false);
    expect(assets.get(input.audio).type).toBe("audio/mp4");
    expect(input.audio.filename).toBe("input.m4a");
    return {
      cancel,
      result: Promise.resolve({
        text: "one two",
        segments: [
          { start: 0.1, end: 0.9, text: "one" },
          { start: 1, end: 2, text: "two" },
        ],
      }),
    };
  });
  const result = await transcribeAudioChunk(service, chunk);
  expect(result.segments).toEqual([
    { start: 10.1, end: 10.9, text: "one" },
    { start: 11, end: 12, text: "two" },
  ]);
  expect(result.events[0].segs).toEqual([{ utf8: "one" }]);
  expect(result.events[0].tStartMs).toBeCloseTo(10100);
  expect(assets.entries()).toEqual([]);
  expect(cancel).toHaveBeenCalledTimes(1);
});

test("timestamps exceeding chunk duration are clamped rather than discarded", async () => {
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({
      text: "outside",
      segments: [{ start: 0, end: 3, text: "outside" }],
    }),
  });
  const res = await transcribeAudioChunk(service, chunk);
  expect(res.timingSource).toBe("asr");
  expect(res.segments).toEqual([{ start: 10, end: 12, text: "outside" }]);
});

test("unordered timestamps gracefully downgrade to audio-chunk timing without failing", async () => {
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({
      text: "reverse",
      segments: [
        { start: 1, end: 2, text: "a" },
        { start: 0, end: 1, text: "b" },
      ],
    }),
  });
  const res = await transcribeAudioChunk(service, chunk);
  expect(res.timingSource).toBe("audio-chunk");
  expect(res.segments).toEqual([{ start: 10, end: 12, text: "reverse" }]);
});

test("zero-duration trailing punctuation preserves sentence and word timestamps", async () => {
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({
      text: "First. Next ...",
      segments: [
        {
          start: 0,
          end: 0.8,
          text: "First.",
          words: [{ start: 0, end: 0.8, text: "First." }],
        },
        {
          start: 1,
          end: 2,
          text: "Next",
          words: [{ start: 1, end: 2, text: "Next" }],
        },
        { start: 2, end: 2, text: "..." },
      ],
    }),
  });
  const res = await transcribeAudioChunk(service, chunk);
  expect(res.timingSource).toBe("asr");
  expect(res.segments).toEqual([
    {
      start: 10,
      end: 10.8,
      text: "First.",
      words: [{ start: 10, end: 10.8, text: "First." }],
    },
    {
      start: 11,
      end: 12,
      text: "Next...",
      words: [{ start: 11, end: 12, text: "Next..." }],
    },
  ]);
  expect(res.events).toHaveLength(2);
});

test("zero-duration speech is not silently removed as punctuation", async () => {
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.resolve({
      text: "First. Missing",
      segments: [
        { start: 0, end: 1, text: "First." },
        { start: 2, end: 2, text: "Missing" },
      ],
    }),
  });
  const res = await transcribeAudioChunk(service, chunk);
  expect(res.timingSource).toBe("audio-chunk");
  expect(res.segments[0].text).toBe("First. Missing");
});

test("silence is recorded without calling ASR, and oversized files must first be split", async () => {
  await expect(
    transcribeAudioChunk(service, { ...chunk, silent: true })
  ).resolves.toMatchObject({
    segments: [],
    startSample: 160000,
    endSample: 192000,
    silent: true,
  });
  await expect(
    transcribeAudioChunk({ ...service, asrMaxDurationSeconds: 1 }, chunk)
  ).rejects.toMatchObject({ code: "INPUT_LIMIT_EXCEEDED" });
  await expect(
    transcribeAudioChunk({ ...service, isDisabled: true }, chunk)
  ).rejects.toMatchObject({ code: "CAPABILITY_UNSUPPORTED" });
  expect(invokeService).not.toHaveBeenCalled();
});

test("late ASR results after session cancellation cannot produce new subtitles", async () => {
  let complete;
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: new Promise((resolve) => {
      complete = resolve;
    }),
  });
  const controller = new AbortController();
  const task = transcribeAudioChunk(service, chunk, {
    signal: controller.signal,
  });
  controller.abort();
  complete({ text: "old", segments: [{ start: 0, end: 1, text: "old" }] });
  await expect(task).rejects.toHaveProperty("name", "AbortError");
});

test("external ASR runs in the privileged host and holds the slot until its request settles after cancellation", async () => {
  let complete;
  const controller = new AbortController();
  invokeService.mockClear();
  invokeBridgedService.mockImplementation(
    (slug, capability, input, options) => {
      expect(slug).toBe("test-asr");
      expect(capability).toBe("transcribe");
      expect(options.signal).toBeUndefined();
      return {
        cancel: jest.fn(),
        result: new Promise((resolve) => {
          complete = resolve;
        }),
      };
    }
  );
  const external = {
    ...service,
    provider: { ...service.provider, implementation: { kind: "declarative" } },
  };
  const task = transcribeAudioChunk(external, chunk, {
    signal: controller.signal,
  });
  await Promise.resolve();
  controller.abort();
  let settled = false;
  task.catch(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  complete({ text: "late", segments: [{ start: 0, end: 1, text: "late" }] });
  await expect(task).rejects.toHaveProperty("name", "AbortError");
  expect(invokeService).not.toHaveBeenCalled();
});

test.each([true, false, undefined])(
  "actual response selects timing regardless of declaration %s",
  async (timestamps) => {
    const api = {
      ...service,
      provider: {
        capabilities: { transcribe: { handler: "transcribe", timestamps } },
      },
    };
    invokeService.mockReturnValue({
      cancel: jest.fn(),
      result: Promise.resolve({ text: "One sentence. Another!" }),
    });
    const textOnly = await transcribeAudioChunk(api, chunk);
    expect(textOnly.timingSource).toBe("audio-chunk");
    expect(textOnly.segments).toEqual([
      { start: 10, end: 12, text: "One sentence. Another!" },
    ]);
    invokeService.mockReturnValue({
      cancel: jest.fn(),
      result: Promise.resolve({
        text: "word",
        segments: [{ start: 0.5, end: 1, text: "word" }],
      }),
    });
    expect(await transcribeAudioChunk(api, chunk)).toMatchObject({
      timingSource: "asr",
      segments: [{ start: 10.5, end: 11, text: "word" }],
    });
  }
);

test.each([{ text: "   " }, { text: "", segments: [] }])(
  "empty transcription produces no cue: %j",
  async (result) => {
    invokeService.mockReturnValue({
      cancel: jest.fn(),
      result: Promise.resolve(result),
    });
    expect(await transcribeAudioChunk(service, chunk)).toMatchObject({
      timingSource: "audio-chunk",
      segments: [],
      events: [],
    });
  }
);

test("text-only services must split requests exceeding ten seconds", async () => {
  await expect(
    transcribeAudioChunk(
      { ...service, asrTimestampSupport: "unsupported" },
      {
        ...chunk,
        endSample: chunk.startSample + 160001,
        audio: new Float32Array(160001),
      }
    )
  ).rejects.toMatchObject({ code: "INPUT_LIMIT_EXCEEDED" });
  expect(invokeService).not.toHaveBeenCalled();
});

test("optional genuine progress events are forwarded without requiring a streaming ASR service", async () => {
  const onProgress = jest.fn();
  invokeService.mockReturnValue({
    result: Promise.resolve({ text: "hello" }),
    cancel: jest.fn(),
    finished: Promise.resolve(),
    events: (async function* () {
      yield { type: "progress", progress: 0.5 };
    })(),
  });
  await transcribeAudioChunk(service, chunk, { onProgress });
  expect(onProgress).toHaveBeenCalledWith({ type: "progress", progress: 0.5 });
});

test.each([undefined, 30, 600])(
  "local ASR forwards configured timeout %s instead of the bridge default",
  async (httpTimeout) => {
    invokeBridgedService.mockReturnValue({
      cancel: jest.fn(),
      result: Promise.resolve({ text: "speech" }),
    });
    await transcribeAudioChunk(
      {
        apiType: "LocalAI",
        apiSlug: "local",
        modelRef: "whisper-small-timestamped",
        enabledCapabilities: ["transcribe"],
        httpTimeout,
      },
      chunk
    );
    const options = invokeBridgedService.mock.calls.at(-1)[3];
    expect(options.timeoutMs).toBe((httpTimeout ?? 120) * 1000);
    expect(options.deadlineAt).toBeGreaterThan(Date.now());
  }
);

test("local ASR retains WAV and does not prepare compressed media", async () => {
  const prepareAudio = jest.fn();
  invokeBridgedService.mockImplementation(
    (slug, capability, input, options) => {
      expect(input.audio.mimeType).toBe("audio/wav");
      expect(input.audio.filename).toBe("input.wav");
      expect(options.assets.get(input.audio).size).toBe(
        44 + chunk.audio.length * 2
      );
      return { result: Promise.resolve({ text: "local" }), cancel: jest.fn() };
    }
  );
  await transcribeAudioChunk(
    {
      apiType: "LocalAI",
      apiSlug: "local",
      modelRef: "sensevoice-small",
      enabledCapabilities: ["transcribe"],
    },
    chunk,
    { prepareAudio }
  );
  expect(prepareAudio).not.toHaveBeenCalled();
});

test("M4A frame padding offsets and clamps segment and word timestamps to the logical block", async () => {
  invokeService.mockReturnValue({
    result: Promise.resolve({
      text: "one two",
      segments: [
        { start: 0, end: 0.01, text: "preroll" },
        {
          start: 0.01,
          end: 2.04,
          text: "one two",
          words: [
            { start: 0.01, end: 0.5, text: "one" },
            { start: 0.5, end: 2.04, text: " two" },
          ],
        },
        { start: 2.021, end: 2.04, text: "tail" },
      ],
    }),
    cancel: jest.fn(),
  });
  const result = await transcribeAudioChunk(service, chunk, {
    prepareAudio: async () => ({
      blob: new Blob(["aac"], { type: "audio/mp4" }),
      startMs: 9980,
      endMs: 12040,
    }),
  });
  expect(result.segments).toHaveLength(1);
  expect(result.segments[0]).toMatchObject({
    start: 10,
    end: 12,
    text: "one two",
  });
  expect(result.segments[0].words[0]).toMatchObject({ start: 10, end: 10.48 });
  expect(result.segments[0].words[1]).toMatchObject({ start: 10.48, end: 12 });
});

test("M4A preparation cancellation prevents invocation", async () => {
  let finish;
  const controller = new AbortController();
  const task = transcribeAudioChunk(service, chunk, {
    signal: controller.signal,
    prepareAudio: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  controller.abort();
  finish({
    blob: new Blob(["aac"], { type: "audio/mp4" }),
    startMs: 10000,
    endMs: 12000,
  });
  await expect(task).rejects.toHaveProperty("name", "AbortError");
  expect(invokeService).not.toHaveBeenCalled();
  expect(invokeBridgedService).not.toHaveBeenCalled();
});

test("remote ASR checks actual M4A limits and never retries as WAV on service failure", async () => {
  const prepareAudio = async () => ({
    blob: new Blob(["aac"], { type: "audio/mp4" }),
    startMs: 10000,
    endMs: 12000,
  });
  await expect(
    transcribeAudioChunk(service, chunk, { prepareAudio, maxBytes: 2 })
  ).rejects.toHaveProperty("code", "RESOURCE_BUDGET_EXCEEDED");
  await expect(
    transcribeAudioChunk(service, chunk, {
      prepareAudio,
      maxDurationSeconds: 1,
    })
  ).rejects.toHaveProperty("code", "INPUT_LIMIT_EXCEEDED");
  expect(invokeService).not.toHaveBeenCalled();
  const error = new Error("Unsupported M4A");
  invokeService.mockReturnValue({
    result: Promise.reject(error),
    cancel: jest.fn(),
  });
  await expect(
    transcribeAudioChunk(service, chunk, { prepareAudio })
  ).rejects.toBe(error);
  expect(invokeService).toHaveBeenCalledTimes(1);
});

test("passes context prompt to ASR and retries once without prompt when provider rejects it", async () => {
  const prepareAudio = async () => ({
    blob: new Blob(["aac"], { type: "audio/mp4" }),
    startMs: 10000,
    endMs: 12000,
  });
  invokeService.mockClear();
  invokeService
    .mockImplementationOnce((_svc, _cap, input) => {
      expect(input.context).toBe("Title: Demo\nTerms: Alpha");
      return {
        cancel: jest.fn(),
        result: Promise.reject(
          Object.assign(new Error("HTTP 400: unsupported prompt"), {
            code: "HTTP_ERROR",
          })
        ),
      };
    })
    .mockImplementationOnce((_svc, _cap, input) => {
      expect(input.context).toBeUndefined();
      return {
        cancel: jest.fn(),
        result: Promise.resolve({
          text: "Alpha works",
          segments: [{ start: 0, end: 2, text: "Alpha works" }],
        }),
      };
    });
  const res = await transcribeAudioChunk(service, chunk, {
    prepareAudio,
    context: "  Title: Demo\nTerms: Alpha  ",
  });
  expect(invokeService).toHaveBeenCalledTimes(2);
  expect(res.promptUnsupported).toBe(true);
  expect(res.segments[0].text).toBe("Alpha works");
});

test("does not retry without prompt on authentication errors", async () => {
  const prepareAudio = async () => ({
    blob: new Blob(["aac"], { type: "audio/mp4" }),
    startMs: 10000,
    endMs: 12000,
  });
  const authError = Object.assign(new Error("HTTP 401"), {
    code: "HTTP_ERROR",
  });
  invokeService.mockClear();
  invokeService.mockReturnValue({
    cancel: jest.fn(),
    result: Promise.reject(authError),
  });
  await expect(
    transcribeAudioChunk(service, chunk, {
      prepareAudio,
      context: "Title: Demo",
    })
  ).rejects.toBe(authError);
  expect(invokeService).toHaveBeenCalledTimes(1);
});

test("does not retry without prompt on HTTP 500 or unrelated 400 errors", async () => {
  const prepareAudio = async () => ({
    blob: new Blob(["aac"], { type: "audio/mp4" }),
    startMs: 10000,
    endMs: 12000,
  });
  for (const error of [
    Object.assign(new Error("HTTP 500 Internal Server Error"), {
      code: "HTTP_ERROR",
    }),
    Object.assign(new Error("HTTP 400: model not found"), {
      code: "HTTP_ERROR",
    }),
  ]) {
    invokeService.mockClear();
    invokeService.mockReturnValue({
      cancel: jest.fn(),
      result: Promise.reject(error),
    });
    await expect(
      transcribeAudioChunk(service, chunk, {
        prepareAudio,
        context: "Title: Demo",
      })
    ).rejects.toBe(error);
    expect(invokeService).toHaveBeenCalledTimes(1);
  }
});

test("integration through createTransportBroker retries prompt-unsupported HTTP 400 but not HTTP 500 or unrelated 400", async () => {
  const prepareAudio = async () => ({
    blob: new Blob(["aac"], { type: "audio/mp4" }),
    startMs: 10000,
    endMs: 12000,
  });
  const instance = {
    apiSlug: "broker-asr",
    pluginConfig: {
      apiKey: "secret-key",
      baseUrl: "https://example.invalid/v1",
    },
    provider: {
      settings: [{ key: "apiKey", type: "password" }],
      permissions: { endpointFields: ["baseUrl"] },
    },
  };
  const wireBroker = (fetchImpl) => {
    invokeService.mockClear();
    invokeService.mockImplementation((_svc, _cap, input) => ({
      cancel: jest.fn(),
      result: (async () => {
        const broker = createTransportBroker(instance, {
          fetchImpl,
          assets: createAssetStore(),
        });
        const res = await broker.http.request({
          url: "https://example.invalid/v1/audio/transcriptions",
          method: "POST",
          bodyType: "json",
          body: { ...(input.context && { prompt: input.context }) },
        });
        return JSON.parse(res.body);
      })(),
    }));
  };

  // 1) HTTP 400 明确提示 prompt 不支持 -> 剥离 prompt 重试并成功
  const promptUnsupportedFetch = jest
    .fn()
    .mockResolvedValueOnce({
      ok: false,
      status: 400,
      headers: new Map([["content-type", "application/json"]]),
      text: async () =>
        JSON.stringify({
          error: { message: "Unknown parameter: prompt", param: "prompt" },
        }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Map([["content-type", "application/json"]]),
      text: async () =>
        JSON.stringify({
          text: "Recovered without prompt",
          segments: [{ start: 0, end: 2, text: "Recovered without prompt" }],
        }),
    });
  wireBroker(promptUnsupportedFetch);
  const res = await transcribeAudioChunk(service, chunk, {
    prepareAudio,
    context: "Title: Demo",
  });
  expect(invokeService).toHaveBeenCalledTimes(2);
  expect(res.promptUnsupported).toBe(true);
  expect(res.segments[0].text).toBe("Recovered without prompt");

  // 2) HTTP 500 与无关 400 -> 不应触发剥离 prompt 重试
  for (const response of [
    {
      ok: false,
      status: 500,
      headers: new Map([["content-type", "application/json"]]),
      text: async () =>
        JSON.stringify({ error: { message: "prompt backend crash" } }),
    },
    {
      ok: false,
      status: 400,
      headers: new Map([["content-type", "application/json"]]),
      text: async () =>
        JSON.stringify({ error: { message: "Invalid audio format" } }),
    },
  ]) {
    const fetchImpl = jest.fn().mockResolvedValueOnce(response);
    wireBroker(fetchImpl);
    await expect(
      transcribeAudioChunk(service, chunk, {
        prepareAudio,
        context: "Title: Demo",
      })
    ).rejects.toMatchObject({ code: "HTTP_ERROR", status: response.status });
    expect(invokeService).toHaveBeenCalledTimes(1);
  }
});
