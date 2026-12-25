/* global chrome */
import { providerHostBusy } from "../providers/hostLease";
import { ensureOffscreenDocument } from "../providers/offscreenDocument";
import { packBinaryValue, unpackBinaryValue } from "../localAi/runtime/rpc";
const CHANNEL = "kiss-ai-runtime-rpc";
const REQUEST_TIMEOUT_CANCEL_REASON =
  "REQUEST_TIMEOUT: 本地 AI 运行时超时已取消";
const DEFAULT_CANCEL_REASON = "REQUEST_CANCELLED: 用户已取消";
const activeRelayRequests = new Map();
let creating;
let closing;

export async function localAiSettings({ action, value }) {
  const key = "kiss-ai-settings";
  if (action === "get") return chrome.storage.local.get(key);
  if (action === "set") {
    await chrome.storage.local.set({ [key]: value });
    return {};
  }
  throw new Error("Unsupported local AI settings action");
}

export async function localAiHost({ action }) {
  if (action === "ensure") {
    await ensureHost();
    return {};
  }
  if (action === "close") {
    if (closing) return closing;
    closing = Promise.resolve()
      .then(async () => {
        if (creating) await creating;
        if (providerHostBusy())
          throw Object.assign(
            new Error("Provider tasks are using the shared host."),
            { code: "HOST_BUSY" }
          );
        const offscreen =
          typeof chrome !== "undefined" ? chrome.offscreen : undefined;
        const exists = offscreen
          ? chrome.runtime.getContexts
            ? (
                await chrome.runtime.getContexts({
                  contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
                  documentUrls: [chrome.runtime.getURL("offscreen.html")],
                })
              ).length > 0
            : Boolean(await offscreen.hasDocument?.())
          : false;
        if (providerHostBusy())
          throw Object.assign(
            new Error("Provider tasks are using the shared host."),
            { code: "HOST_BUSY" }
          );
        if (exists && offscreen) await offscreen.closeDocument();
        return {};
      })
      .finally(() => {
        closing = null;
      });
    return closing;
  }
  throw new Error("Unsupported local AI host action");
}

async function ensureHost() {
  if (closing)
    await closing.catch((error) => {
      // A newly acquired Provider lease can veto a close already in progress.
      // The document still exists; only that veto is safe to continue through.
      if (error?.code !== "HOST_BUSY") throw error;
    });
  if (typeof chrome === "undefined" || !chrome.offscreen?.createDocument)
    return;
  if (creating) return creating;
  creating = ensureOffscreenDocument(
    "offscreen.html",
    "Run locally installed AI models"
  ).finally(() => {
    creating = null;
  });
  return creating;
}

function localAiRuntimeError(code, message) {
  return Object.assign(new Error(message), { code });
}

function getLocalAiErrorCode(error) {
  if (typeof error?.code === "string" && error.code) return error.code;
  if (error?.name === "AbortError") return "REQUEST_CANCELLED";
  return "INFERENCE_FAILED";
}

function broadcastRuntimeCancel(id, reason) {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ kind: "cancel", id, reason });
  channel.close();
}

function getAbortCancelReason(signal) {
  const reason = signal?.reason;
  return typeof reason === "string" && reason ? reason : DEFAULT_CANCEL_REASON;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new DOMException("已取消", "AbortError");
}

function waitForAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException("已取消", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("已取消", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

function exchange(envelope, accept, timeout = 300000, onTimeout, hooks = {}) {
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel(CHANNEL);
    let posted = false;
    const cleanup = () => {
      clearTimeout(timer);
      hooks.signal?.removeEventListener("abort", abort);
      channel.close();
    };
    const abort = () => {
      // 已发出的请求通知运行时取消；仍在握手/加载阶段时仅中断本地流程。
      if (posted) hooks.onAbort?.();
      cleanup();
      reject(new DOMException("已取消", "AbortError"));
    };
    const timer = setTimeout(() => {
      try {
        onTimeout?.();
      } finally {
        cleanup();
        reject(
          localAiRuntimeError("REQUEST_TIMEOUT", "Local AI runtime timed out")
        );
      }
    }, timeout);
    channel.onmessage = ({ data }) => {
      hooks.onEvent?.(data);
      if (!accept(data)) return;
      cleanup();
      resolve(data);
    };
    hooks.signal?.addEventListener("abort", abort, { once: true });
    if (hooks.signal?.aborted) {
      abort();
      return;
    }
    channel.postMessage(envelope);
    posted = true;
  });
}

export async function localAiRequest(request, hooks = {}) {
  throwIfAborted(hooks.signal);
  await waitForAbort(ensureHost(), hooks.signal);
  throwIfAborted(hooks.signal);
  let ready = false;
  for (let attempt = 0; attempt < 8 && !ready; attempt++) {
    throwIfAborted(hooks.signal);
    const id = `${request.id}-ping-${attempt}`;
    try {
      await exchange(
        { kind: "ping", id },
        (data) => data?.kind === "pong" && data.id === id,
        500,
        undefined,
        { signal: hooks.signal }
      );
      ready = true;
    } catch {
      if (hooks.signal?.aborted) throwIfAborted(hooks.signal);
      // The Firefox background module and Chrome Offscreen document may still be loading.
    }
  }
  throwIfAborted(hooks.signal);
  if (!ready)
    throw localAiRuntimeError(
      "INFERENCE_FAILED",
      "Local AI runtime is unavailable"
    );
  const envelope = await exchange(
    { kind: "request", request },
    (data) => data?.kind === "response" && data.response?.id === request.id,
    hooks.timeoutMs ?? 300000,
    () => {
      // 超时时发送取消通知，避免运行时继续占用推理算力
      broadcastRuntimeCancel(request.id, REQUEST_TIMEOUT_CANCEL_REASON);
    },
    {
      signal: hooks.signal,
      onAbort: () => {
        broadcastRuntimeCancel(request.id, getAbortCancelReason(hooks.signal));
      },
      onEvent: (data) => {
        if (data?.kind === "stream" && data.stream?.id === request.id)
          hooks.onStream?.(data.stream);
      },
    }
  );
  if (!envelope.response.ok) {
    const errorInfo = envelope.response.error;
    throw localAiRuntimeError(
      getLocalAiErrorCode(errorInfo),
      errorInfo?.message || "Local AI inference failed"
    );
  }
  return envelope.response.result;
}

/**
 * content script → background 的消息边界入口。
 * 扩展消息通道使用 JSON 序列化，会破坏二进制载荷，因此在此编解码并返回结构化响应信封。
 */
export async function localAiRequestFromMessage(request) {
  const requestId =
    request && typeof request === "object" && typeof request.id === "string"
      ? request.id
      : undefined;
  const controller = new AbortController();
  const activeEntry = requestId ? { controller } : undefined;
  if (requestId) activeRelayRequests.set(requestId, activeEntry);
  try {
    const decoded = await unpackBinaryValue(request);
    const timeoutMs =
      typeof decoded?.deadlineMs === "number" && decoded.deadlineMs > 0
        ? decoded.deadlineMs
        : undefined;
    const result = await localAiRequest(decoded, {
      signal: controller.signal,
      ...(timeoutMs ? { timeoutMs } : {}),
    });
    return { ok: true, result: await packBinaryValue(result) };
  } catch (error) {
    return {
      ok: false,
      code: getLocalAiErrorCode(error),
      message: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (
      requestId &&
      activeRelayRequests.get(requestId)?.controller === controller
    ) {
      activeRelayRequests.delete(requestId);
    }
  }
}

export function cancelLocalAiRequest(id, reason = DEFAULT_CANCEL_REASON) {
  const activeEntry = activeRelayRequests.get(id);
  if (activeEntry) {
    activeEntry.controller.abort(reason);
    return;
  }
  broadcastRuntimeCancel(id, reason);
}
