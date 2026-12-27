import { afterEach, expect, it, vi } from "vitest";
import { ChromiumOffscreenHost } from "../../runtime/runtimeHostAdapter";
import type { RpcChannelEnvelope } from "../../runtime/rpc";
import { LlmClient } from "../llmClient";

afterEach(() => {
  vi.useRealTimers();
});

const LOAD_SPEC = {
  runtime: "wllama" as const,
  dir: "llm/qwen2.5-3b",
  file: "qwen2.5-3b-instruct-q4_k_m.gguf",
  device: "wasm" as const,
  nCtx: 2048,
};

it("keeps a silent wllama GGUF load alive past the default 120s RPC timeout", async () => {
  vi.useFakeTimers();

  // Firefox 扩展页走 ChromiumOffscreenHost：默认 120s 看门狗只在
  // progress/stream 时续期。wllama loadModel 在最后一次进度之后可能
  // 长时间无消息，2GB 模型在较慢后端上会超过 120s。
  const channel = {
    onmessage: null as
      | ((event: { data: RpcChannelEnvelope }) => void)
      | null,
    close() {},
    postMessage(message: RpcChannelEnvelope) {
      if (message.kind === "ping") {
        queueMicrotask(() =>
          channel.onmessage?.({ data: { kind: "pong", id: message.id } })
        );
        return;
      }
      if (message.kind === "request" && message.request.method === "load") {
        queueMicrotask(() =>
          channel.onmessage?.({
            data: {
              kind: "progress",
              progress: {
                id: message.request.id,
                type: "loading",
                status: "加载模型 (2007 MB) → WASM…",
              },
            },
          })
        );
        setTimeout(() => {
          channel.onmessage?.({
            data: {
              kind: "response",
              response: {
                id: message.request.id,
                ok: true,
                result: {
                  backend: "cpu",
                  modelId: LOAD_SPEC.dir,
                  sessionVersion: 1,
                },
              },
            },
          });
        }, 180_000);
      }
    },
  };

  const host = new ChromiumOffscreenHost({
    channelFactory: () => channel,
    ensureOffscreenFn: async () => {},
  });
  const client = new LlmClient(host);
  const pending = client.load(LOAD_SPEC);
  const outcome = pending.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error })
  );

  await Promise.resolve();
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(180_000);

  const result = await outcome;
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value).toMatchObject({
      backend: "cpu",
      modelId: LOAD_SPEC.dir,
    });
  }
  expect(client.loaded).toBe(true);
});
