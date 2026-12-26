import {
  localAiRequest,
  localAiRequestFromMessage,
  cancelLocalAiRequest,
  localAiSettings,
  localAiHost,
} from "./localAiBackground";
import { packBinaryValue, unpackBinaryValue } from "../localAi/runtime/rpc";
import { acquireProviderHost } from "../providers/hostLease";

describe("local AI settings bridge", () => {
  let originalChrome;
  beforeEach(() => {
    originalChrome = global.chrome;
    global.chrome = { storage: { local: { get: jest.fn(), set: jest.fn() } } };
  });
  afterEach(() => {
    global.chrome = originalChrome;
  });
  test("reads and writes only the shared local AI settings key", async () => {
    global.chrome.storage.local.get.mockResolvedValue({
      "kiss-ai-settings": { residentMemoryBudgetMB: 4096 },
    });
    expect(await localAiSettings({ action: "get" })).toEqual({
      "kiss-ai-settings": { residentMemoryBudgetMB: 4096 },
    });
    const value = { residentMemoryBudgetMB: 2048 };
    await localAiSettings({ action: "set", value });
    expect(global.chrome.storage.local.get).toHaveBeenCalledWith(
      "kiss-ai-settings"
    );
    expect(global.chrome.storage.local.set).toHaveBeenCalledWith({
      "kiss-ai-settings": value,
    });
  });
  test("propagates persistence failure and rejects unsupported actions", async () => {
    global.chrome.storage.local.set.mockRejectedValue(Error("storage failed"));
    await expect(localAiSettings({ action: "set", value: {} })).rejects.toThrow(
      "storage failed"
    );
    await expect(localAiSettings({ action: "delete" })).rejects.toThrow(
      "Unsupported"
    );
  });
  test("creates and closes the shared host through the background protocol", async () => {
    global.chrome.runtime = {
      getURL: (path) => `chrome-extension://test/${path}`,
      ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
      getContexts: jest.fn().mockResolvedValue([]),
    };
    global.chrome.offscreen = {
      Reason: { WORKERS: "WORKERS" },
      createDocument: jest.fn(),
      closeDocument: jest.fn(),
    };
    await localAiHost({ action: "ensure" });
    expect(global.chrome.offscreen.createDocument).toHaveBeenCalledTimes(1);
    global.chrome.runtime.getContexts.mockResolvedValue([{}]);
    await localAiHost({ action: "close" });
    expect(global.chrome.offscreen.closeDocument).toHaveBeenCalledTimes(1);
    global.chrome.runtime.getContexts.mockResolvedValue([]);
    await localAiHost({ action: "close" });
    expect(global.chrome.offscreen.closeDocument).toHaveBeenCalledTimes(1);
    await expect(localAiHost({ action: "other" })).rejects.toThrow(
      "Unsupported"
    );
  });
  test("closes cleanly when offscreen API is unavailable (Firefox MV2)", async () => {
    global.chrome = { runtime: {} };
    await expect(localAiHost({ action: "ensure" })).resolves.toEqual({});
    await expect(localAiHost({ action: "close" })).resolves.toEqual({});
    global.chrome = {
      runtime: { getContexts: jest.fn().mockResolvedValue([{}]) },
    };
    await expect(localAiHost({ action: "close" })).resolves.toEqual({});
    expect(global.chrome.runtime.getContexts).not.toHaveBeenCalled();
  });
  test("a Provider arriving during a close vetoes teardown and still obtains the existing host", async () => {
    let answer;
    const contexts = new Promise((resolve) => {
      answer = resolve;
    });
    global.chrome.runtime = {
      getURL: (path) => `chrome-extension://test/${path}`,
      ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
      getContexts: jest
        .fn()
        .mockImplementationOnce(() => contexts)
        .mockResolvedValue([{}]),
    };
    global.chrome.offscreen = {
      createDocument: jest.fn(),
      closeDocument: jest.fn(),
      Reason: { WORKERS: "WORKERS" },
    };
    const closing = localAiHost({ action: "close" });
    await Promise.resolve();
    const release = acquireProviderHost();
    try {
      const ensuring = localAiHost({ action: "ensure" });
      answer([{}]);
      await expect(closing).rejects.toMatchObject({ code: "HOST_BUSY" });
      await expect(ensuring).resolves.toEqual({});
      expect(global.chrome.offscreen.closeDocument).not.toHaveBeenCalled();
      expect(global.chrome.offscreen.createDocument).not.toHaveBeenCalled();
    } finally {
      release();
    }
  });
});

describe("localAiBackground", () => {
  let mockChannels = [];
  let originalBroadcastChannel;

  beforeEach(() => {
    mockChannels = [];
    originalBroadcastChannel = global.BroadcastChannel;

    global.BroadcastChannel = class MockBroadcastChannel {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
        this.closed = false;
        mockChannels.push(this);
      }
      postMessage(data) {
        this.lastMessage = data;
        // 自动响应 ping
        if (data?.kind === "ping") {
          queueMicrotask(() => {
            if (!this.closed && this.onmessage) {
              this.onmessage({ data: { kind: "pong", id: data.id } });
            }
          });
        }
      }
      close() {
        this.closed = true;
      }
    };
  });

  afterEach(() => {
    global.BroadcastChannel = originalBroadcastChannel;
    jest.useRealTimers();
  });

  test("cancelLocalAiRequest 向 BroadcastChannel 发送带取消原因的消息", () => {
    cancelLocalAiRequest("req-123", "REQUEST_CANCELLED: 测试取消");
    const channel = mockChannels[mockChannels.length - 1];
    expect(channel.lastMessage).toEqual({
      kind: "cancel",
      id: "req-123",
      reason: "REQUEST_CANCELLED: 测试取消",
    });
    expect(channel.closed).toBe(true);
  });

  test("localAiRequestFromMessage 在扩展消息边界编解码二进制载荷", async () => {
    const original = global.BroadcastChannel;
    global.BroadcastChannel = class BoundaryMockChannel {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
      }
      postMessage(data) {
        if (data?.kind === "ping") {
          queueMicrotask(() =>
            this.onmessage?.({ data: { kind: "pong", id: data.id } })
          );
        } else if (data?.kind === "request") {
          expect(data.request.payload.audio).toBeInstanceOf(Float32Array);
          queueMicrotask(() =>
            this.onmessage?.({
              data: {
                kind: "response",
                response: {
                  id: data.request.id,
                  ok: true,
                  result: {
                    audio: new Float32Array([0.5, -0.25]),
                    sampleRate: 24000,
                  },
                },
              },
            })
          );
        }
      }
      close() {}
    };
    try {
      const packedRequest = await packBinaryValue({
        id: "boundary-tts",
        service: "tts",
        method: "synthesize",
        payload: { audio: new Float32Array([0.1, 0.2]) },
      });
      const wireRequest = JSON.parse(JSON.stringify(packedRequest));
      const response = await localAiRequestFromMessage(wireRequest);
      const wireResponse = JSON.parse(JSON.stringify(response));
      expect(wireResponse).toMatchObject({ ok: true });
      expect(wireResponse.result.audio).toMatchObject({
        __kissBin: "view",
        ctor: "Float32Array",
      });
      const result = await unpackBinaryValue(wireResponse.result);
      expect(result.audio).toBeInstanceOf(Float32Array);
      expect(Array.from(result.audio)).toEqual([0.5, -0.25]);
      expect(result.sampleRate).toBe(24000);
    } finally {
      global.BroadcastChannel = original;
    }
  });

  test("localAiRequestFromMessage 保留底层结构化错误码", async () => {
    const original = global.BroadcastChannel;
    global.BroadcastChannel = class ErrorMockChannel {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
      }
      postMessage(data) {
        if (data?.kind === "ping") {
          queueMicrotask(() =>
            this.onmessage?.({ data: { kind: "pong", id: data.id } })
          );
        } else if (data?.kind === "request") {
          queueMicrotask(() =>
            this.onmessage?.({
              data: {
                kind: "response",
                response: {
                  id: data.request.id,
                  ok: false,
                  error: { code: "MODEL_UNLOADED", message: "模型尚未加载" },
                },
              },
            })
          );
        }
      }
      close() {}
    };
    try {
      const response = await localAiRequestFromMessage({
        id: "boundary-error",
        service: "tts",
        method: "synthesize",
        payload: {},
      });
      expect(response).toEqual({
        ok: false,
        code: "MODEL_UNLOADED",
        message: "模型尚未加载",
      });
    } finally {
      global.BroadcastChannel = original;
    }
  });

  test("cancels a relayed request during host warm-up without posting inference", async () => {
    const original = global.BroadcastChannel;
    let markPingPosted;
    const pingPosted = new Promise((resolve) => {
      markPingPosted = resolve;
    });
    let releasePing;
    let inferenceRequested = false;
    global.BroadcastChannel = class SlowWarmupChannel {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
        this.closed = false;
      }
      postMessage(data) {
        this.lastMessage = data;
        if (data?.kind === "ping") {
          releasePing = () => {
            if (!this.closed && this.onmessage) {
              this.onmessage({ data: { kind: "pong", id: data.id } });
            }
          };
          markPingPosted();
        } else if (data?.kind === "request") {
          inferenceRequested = true;
        }
      }
      close() {
        this.closed = true;
      }
    };
    try {
      const pending = localAiRequestFromMessage({
        id: "warmup-cancel",
        service: "tts",
        method: "synthesize",
        payload: {},
      });
      await pingPosted;
      cancelLocalAiRequest("warmup-cancel", "REQUEST_CANCELLED: 用户已取消");
      releasePing();
      await expect(pending).resolves.toMatchObject({
        ok: false,
        code: "REQUEST_CANCELLED",
      });
      expect(inferenceRequested).toBe(false);
    } finally {
      global.BroadcastChannel = original;
    }
  });

  test("cancels a relayed request while host initialization is pending", async () => {
    const originalChrome = global.chrome;
    const originalBroadcastChannel = global.BroadcastChannel;
    let resolveCreate;
    const createDocument = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
    );
    const channels = [];
    global.chrome = {
      runtime: {
        getURL: (path) => `chrome-extension://test/${path}`,
        ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
        getContexts: jest.fn().mockResolvedValue([]),
      },
      offscreen: {
        Reason: { WORKERS: "WORKERS" },
        createDocument,
        closeDocument: jest.fn(),
      },
    };
    global.BroadcastChannel = class RecordingChannel {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
        this.closed = false;
        this.lastMessage = null;
        channels.push(this);
      }
      postMessage(data) {
        this.lastMessage = data;
      }
      close() {
        this.closed = true;
      }
    };
    try {
      const pending = localAiRequestFromMessage({
        id: "init-cancel",
        service: "tts",
        method: "synthesize",
        payload: {},
      });
      for (let i = 0; i < 20 && createDocument.mock.calls.length === 0; i++) {
        await Promise.resolve();
      }
      expect(createDocument).toHaveBeenCalledTimes(1);
      cancelLocalAiRequest("init-cancel", "REQUEST_CANCELLED: 测试取消");
      await expect(pending).resolves.toMatchObject({
        ok: false,
        code: "REQUEST_CANCELLED",
      });
      expect(
        channels.some(
          (channel) =>
            channel.lastMessage?.kind === "ping" ||
            channel.lastMessage?.kind === "request"
        )
      ).toBe(false);
      resolveCreate();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    } finally {
      resolveCreate?.();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      global.chrome = originalChrome;
      global.BroadcastChannel = originalBroadcastChannel;
    }
  });

  test("cancels a posted relayed request through the runtime cancel message", async () => {
    const original = global.BroadcastChannel;
    let markRequestPosted;
    const requestPosted = new Promise((resolve) => {
      markRequestPosted = resolve;
    });
    let requestChannel;
    const messages = [];
    global.BroadcastChannel = class PostedCancelChannel {
      constructor() {
        this.onmessage = null;
        this.closed = false;
      }
      postMessage(data) {
        messages.push(data);
        if (data?.kind === "ping") {
          queueMicrotask(() => {
            if (!this.closed && this.onmessage) {
              this.onmessage({ data: { kind: "pong", id: data.id } });
            }
          });
        } else if (data?.kind === "request") {
          requestChannel = this;
          markRequestPosted();
        }
      }
      close() {
        this.closed = true;
      }
    };
    try {
      const pending = localAiRequestFromMessage({
        id: "posted-cancel",
        service: "tts",
        method: "synthesize",
        payload: {},
      });
      await requestPosted;
      cancelLocalAiRequest("posted-cancel", "REQUEST_CANCELLED: 测试取消");
      await expect(pending).resolves.toMatchObject({
        ok: false,
        code: "REQUEST_CANCELLED",
      });
      expect(
        messages.some(
          (message) =>
            message.kind === "cancel" && message.id === "posted-cancel"
        )
      ).toBe(true);
      expect(requestChannel.closed).toBe(true);
    } finally {
      global.BroadcastChannel = original;
    }
  });

  test("localAiRequestFromMessage 将 deadlineMs 透传为后台超时", async () => {
    jest.useFakeTimers();
    const requestPromise = localAiRequestFromMessage({
      id: "req-deadline-test",
      deadlineMs: 5000,
    });

    for (let i = 0; i < 20; i++) {
      jest.advanceTimersByTime(10);
      await Promise.resolve();
    }
    jest.advanceTimersByTime(5000);
    await Promise.resolve();

    await expect(requestPromise).resolves.toEqual({
      ok: false,
      code: "REQUEST_TIMEOUT",
      message: "Local AI runtime timed out",
    });
    const cancelMsg = mockChannels.find(
      (channel) =>
        channel.lastMessage?.kind === "cancel" &&
        channel.lastMessage?.id === "req-deadline-test"
    );
    expect(cancelMsg).toBeDefined();
  });

  test("localAiRequest 超时后向运行时发送 cancel 消息", async () => {
    jest.useFakeTimers();

    const requestPromise = localAiRequest({ id: "req-timeout-test" });

    // 推进微任务以完成 ping 握手
    for (let i = 0; i < 5; i++) {
      jest.advanceTimersByTime(10);
      await Promise.resolve();
    }

    // 快进 300,000ms 触发 request 超时
    jest.advanceTimersByTime(300000);
    await Promise.resolve();

    await expect(requestPromise).rejects.toThrow("Local AI runtime timed out");

    // 验证有 channel 发送了 cancel 消息
    const cancelMsg = mockChannels.find(
      (c) =>
        c.lastMessage?.kind === "cancel" &&
        c.lastMessage?.id === "req-timeout-test"
    );
    expect(cancelMsg).toBeDefined();
    expect(cancelMsg.lastMessage.reason).toBe(
      "REQUEST_TIMEOUT: 本地 AI 运行时超时已取消"
    );
  });
  test("routes only matching token events and releases the channel after cancellation", async () => {
    const abort = new AbortController(),
      onStream = jest.fn();
    const pending = localAiRequest(
      { id: "stream-cancel" },
      { signal: abort.signal, onStream }
    );
    const rejected = expect(pending).rejects.toMatchObject({
      name: "AbortError",
    });
    for (let i = 0; i < 8; i++) await Promise.resolve();
    const channel = mockChannels.find((c) => c.lastMessage?.kind === "request");
    expect(channel).toBeDefined();
    channel.onmessage({
      data: {
        kind: "stream",
        stream: { id: "other", type: "token", text: "ignore" },
      },
    });
    channel.onmessage({
      data: {
        kind: "stream",
        stream: { id: "stream-cancel", type: "token", text: "hello" },
      },
    });
    expect(onStream).toHaveBeenCalledTimes(1);
    abort.abort();
    await rejected;
    expect(channel.closed).toBe(true);
    expect(
      mockChannels.some(
        (c) =>
          c.lastMessage?.kind === "cancel" &&
          c.lastMessage.id === "stream-cancel"
      )
    ).toBe(true);
  });
});
