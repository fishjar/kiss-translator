import { afterEach, describe, expect, it, vi } from "vitest";
import { packBinaryValue, unpackBinaryValue } from "../../runtime/rpc";

vi.mock("../../../libs/browser", () => ({ browser: undefined }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("binary RPC message codec", () => {
  it("round-trips binary values after JSON serialization", async () => {
    const request = {
      id: "req-binary",
      payload: {
        audio: new Float32Array([0.5, -0.25]),
        slicedView: new Uint8Array([1, 2, 3]).subarray(1),
        rawBuffer: new Uint8Array([9, 8]).buffer,
        blob: new Blob(["hello"], { type: "text/plain" }),
        nested: [{ label: "plain" }],
      },
    };

    const packed = JSON.parse(JSON.stringify(await packBinaryValue(request)));
    expect(packed.payload.audio).toMatchObject({
      __kissBin: "view",
      ctor: "Float32Array",
    });

    const restored = (await unpackBinaryValue(packed)) as typeof request;
    expect(restored.payload.audio).toBeInstanceOf(Float32Array);
    expect(Array.from(restored.payload.audio)).toEqual([0.5, -0.25]);
    expect(restored.payload.slicedView).toBeInstanceOf(Uint8Array);
    expect(Array.from(restored.payload.slicedView)).toEqual([2, 3]);
    expect(restored.payload.rawBuffer).toBeInstanceOf(ArrayBuffer);
    expect(Array.from(new Uint8Array(restored.payload.rawBuffer))).toEqual([
      9, 8,
    ]);
    expect(restored.payload.blob).toBeInstanceOf(Blob);
    expect(await restored.payload.blob.text()).toBe("hello");
    expect(restored.payload.nested).toEqual([{ label: "plain" }]);
  });

  it("ignores prototype keys and misaligned typed-array payloads", async () => {
    for (const ctor of ["constructor", "toString", "__proto__"]) {
      const restored = await unpackBinaryValue({
        __kissBin: "view",
        ctor,
        data: btoa("ab"),
      });
      expect(restored).toBeInstanceOf(Uint8Array);
      expect(Array.from(restored as Uint8Array)).toEqual([97, 98]);
    }

    const misaligned = await unpackBinaryValue({
      __kissBin: "view",
      ctor: "Float32Array",
      data: btoa("abc"),
    });
    expect(misaligned).toBeInstanceOf(Uint8Array);
    expect(Array.from(misaligned as Uint8Array)).toEqual([97, 98, 99]);
  });
});

describe("content script background relay", () => {
  it("relays RPC through the background and restores binary payloads", async () => {
    const sent: { action: string; args?: unknown }[] = [];
    const runtime = {
      id: "test-extension",
      getURL: (path: string) => `chrome-extension://test/${path}`,
      sendMessage: vi.fn(
        async (message: { action: string; args?: unknown }) => {
          sent.push(message);
          if (message.action === "local_ai_host") return {};
          if (message.action === "local_ai_cancel") return {};
          if (message.action === "local_ai_rpc") {
            const decoded = (await unpackBinaryValue(message.args)) as {
              payload: { audio: Float32Array };
            };
            expect(decoded.payload.audio).toBeInstanceOf(Float32Array);
            expect(Array.from(decoded.payload.audio)).toEqual([0.25, -0.5]);
            const packed = await packBinaryValue({
              audio: new Float32Array([0.75, -0.25]),
              sampleRate: 24000,
            });
            return JSON.parse(JSON.stringify({ ok: true, result: packed }));
          }
          throw new Error(`unexpected action: ${message.action}`);
        }
      ),
    };
    vi.stubGlobal("chrome", { runtime });

    // 需要先注入 chrome 环境再触发模块加载时的 runtimeHost 选择,静态导入无法覆盖该分支。
    const { runtimeHost } = await import("../../runtime/runtimeHostAdapter");
    const payload = { audio: new Float32Array([0.25, -0.5]) };
    const result = await runtimeHost.request<
      typeof payload,
      { audio: Float32Array; sampleRate: number }
    >({
      id: "tts-relay",
      service: "tts",
      method: "synthesize",
      payload,
    });

    expect(result.audio).toBeInstanceOf(Float32Array);
    expect(Array.from(result.audio)).toEqual([0.75, -0.25]);
    expect(result.sampleRate).toBe(24000);
    expect(sent.map((message) => message.action)).toEqual([
      "local_ai_host",
      "local_ai_rpc",
    ]);

    runtimeHost.cancel("tts-relay", "用户取消");
    expect(sent[sent.length - 1]).toEqual({
      action: "local_ai_cancel",
      args: { id: "tts-relay", reason: "用户取消" },
    });
  });

  it("preserves structured error codes from the background envelope", async () => {
    const runtime = {
      id: "test-extension",
      getURL: (path: string) => `chrome-extension://test/${path}`,
      sendMessage: vi.fn(async (message: { action: string }) => {
        if (message.action === "local_ai_host") return {};
        if (message.action === "local_ai_cancel") return {};
        if (message.action === "local_ai_rpc") {
          return {
            ok: false,
            code: "MODEL_UNLOADED",
            message: "模型尚未加载",
          };
        }
        throw new Error(`unexpected action: ${message.action}`);
      }),
    };
    vi.stubGlobal("chrome", { runtime });

    const { runtimeHost } = await import("../../runtime/runtimeHostAdapter");
    await expect(
      runtimeHost.request({
        id: "tts-error",
        service: "tts",
        method: "synthesize",
        payload: {},
      })
    ).rejects.toThrow("MODEL_UNLOADED: 模型尚未加载");
  });

  it("skips sending local_ai_rpc when canceled during binary packing", async () => {
    let markStarted!: () => void;
    let releasePack!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releasePack = resolve;
    });
    class SlowBlob extends Blob {
      async arrayBuffer() {
        markStarted();
        await gate;
        return super.arrayBuffer();
      }
    }

    const sent: { action: string; args?: unknown }[] = [];
    const runtime = {
      id: "test-extension",
      getURL: (path: string) => `chrome-extension://test/${path}`,
      sendMessage: vi.fn(async (message: { action: string; args?: unknown }) => {
        sent.push(message);
        if (message.action === "local_ai_host") return {};
        if (message.action === "local_ai_cancel") return {};
        throw new Error("local_ai_rpc should not be sent");
      }),
    };
    vi.stubGlobal("chrome", { runtime });

    const { runtimeHost } = await import("../../runtime/runtimeHostAdapter");
    const pending = runtimeHost
      .request({
        id: "tts-cancel-race",
        service: "tts",
        method: "synthesize",
        payload: { blob: new SlowBlob(["data"]) },
      })
      .catch((error) => error);

    await started;
    runtimeHost.cancel("tts-cancel-race", "REQUEST_CANCELLED: 测试取消");
    releasePack();
    const rejected = await pending;
    expect(rejected).toBeInstanceOf(Error);
    expect((rejected as Error).message).toContain("REQUEST_CANCELLED");
    await Promise.resolve();
    await Promise.resolve();
    expect(sent.some((message) => message.action === "local_ai_rpc")).toBe(
      false
    );
    expect(sent.some((message) => message.action === "local_ai_cancel")).toBe(
      true
    );
  });
});
