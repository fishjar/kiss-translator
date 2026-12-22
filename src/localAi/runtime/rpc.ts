import type { ModelRecord, Settings } from "../core/types";

export const KISS_AI_RPC_CHANNEL = "kiss-ai-runtime-rpc";

export type AiRpcService =
  | "doc"
  | "decision"
  | "asr"
  | "ocr"
  | "translation"
  | "vlm"
  | "llm"
  | "tts"
  | "embedding"
  | "model"
  | "runtime";

export type AiErrorCode =
  | "INPUT_LIMIT_EXCEEDED"
  | "INPUT_INVALID"
  | "MODEL_NOT_INSTALLED"
  | "MODEL_DOWNLOAD_FAILED"
  | "MODEL_HASH_MISMATCH"
  | "MODEL_LOAD_FAILED"
  | "MODEL_SWITCHED"
  | "MODEL_UNLOADED"
  | "HOST_CLOSED"
  | "WEBGPU_UNAVAILABLE"
  | "WEBGPU_DEVICE_LOST"
  | "RESOURCE_BUDGET_EXCEEDED"
  | "OUT_OF_MEMORY"
  | "INFERENCE_FAILED"
  | "INVALID_DECISION_SCHEMA"
  | "TOKEN_LIMIT_EXCEEDED"
  | "REQUEST_CANCELLED"
  | "REQUEST_TIMEOUT"
  | "UNKNOWN_ERROR";

export interface ServiceSessionState {
  service: AiRpcService;
  modelId: string | null;
  sessionVersion: number;
  state: "unloaded" | "loading" | "ready" | "idle" | "unloading";
  reason?: string;
  busy?: boolean;
  backend?: string;
  loadSpec?: Record<string, unknown>;
  settings?: Settings;
}

export interface AiRpcRequest<T = unknown> {
  id: string;
  service: AiRpcService;
  method: string;
  payload: T;
  priority?: number;
  deadlineMs?: number;
  diagnostic?: { taskId?: string; attempt?: number };
  options?: {
    signalId?: string;
    modelId?: string;
    backend?: string;
    sessionVersion?: number;
    cacheMode?: "default" | "refresh" | "off";
  };
}

export interface AiRpcResponse<T = unknown> {
  id: string;
  ok: boolean;
  result?: T;
  error?: {
    code: AiErrorCode | string;
    message: string;
    retryable?: boolean;
  };
  usage?: {
    cacheHit?: boolean;
    queueMs?: number;
    loadMs?: number;
    inferenceMs?: number;
    totalMs?: number;
  };
}

export interface AiRpcProgress {
  id: string;
  type: "queued" | "downloading" | "verifying" | "loading" | "running";
  progress?: number;
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
  message?: string;
}

export interface AiRpcStreamEvent {
  id: string;
  type: "token";
  text: string;
}

export interface ModelImportTaskResult {
  taskId: string;
  modelId: string;
  ok: boolean;
  imported?: number;
  record?: ModelRecord;
  error?: string;
}

export type RpcChannelEnvelope =
  | { kind: "ping"; id: string }
  | { kind: "pong"; id: string }
  | { kind: "request"; request: AiRpcRequest }
  | { kind: "cancel"; id: string; reason?: string }
  | { kind: "response"; response: AiRpcResponse }
  | { kind: "progress"; progress: AiRpcProgress }
  | { kind: "stream"; stream: AiRpcStreamEvent }
  | { kind: "service-state"; state: ServiceSessionState }
  | { kind: "host-closed"; reason?: string }
  | { kind: "model-broadcast"; id: string; record: ModelRecord }
  | { kind: "model-import-result"; result: ModelImportTaskResult };

/** 后台 RPC 中继返回的结构化响应信封。 */
export type LocalAiMessageResponse =
  | { ok: true; result: unknown }
  | { ok: false; code: string; message: string };

let seq = 0;
export function nextRpcId(prefix = "rpc"): string {
  seq = (seq + 1) % 1_000_000_000;
  return `${prefix}-${Date.now()}-${seq}`;
}

// chrome.runtime.sendMessage 使用 JSON 序列化，会破坏 ArrayBuffer / TypedArray / Blob；
// 在 content script 与 Service Worker 之间传递 RPC 请求/结果前，先打包为带标记的普通对象。
const BINARY_TAG = "__kissBin";
type BinaryTagKind = "ab" | "view" | "blob";

interface PackedBinaryValue {
  __kissBin: BinaryTagKind;
  data: string;
  ctor?: string;
  type?: string;
}

type TypedArrayConstructor = {
  new (buffer: ArrayBufferLike): ArrayBufferView;
  BYTES_PER_ELEMENT: number;
};

// 显式白名单，避免解码时用任意字符串访问 globalThis[ctor]。
const TYPED_ARRAY_CTORS: Record<string, TypedArrayConstructor> = {
  Float32Array,
  Float64Array,
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  BigInt64Array,
  BigUint64Array,
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK_SIZE = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK_SIZE));
  }
  return btoa(binary);
}

function base64ToBytes(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodePackedBinary(record: Record<string, unknown>): unknown {
  const bytes = base64ToBytes(record.data as string);
  switch (record[BINARY_TAG]) {
    case "ab":
      return bytes.buffer;
    case "blob":
      return new Blob([bytes], {
        type: typeof record.type === "string" ? record.type : "",
      });
    case "view": {
      const ctorName = typeof record.ctor === "string" ? record.ctor : "";
      if (ctorName === "DataView") return new DataView(bytes.buffer);
      const Ctor = Object.hasOwn(TYPED_ARRAY_CTORS, ctorName)
        ? TYPED_ARRAY_CTORS[ctorName]
        : undefined;
      if (!Ctor || bytes.byteLength % Ctor.BYTES_PER_ELEMENT !== 0) {
        return bytes;
      }
      return new Ctor(bytes.buffer);
    }
    default:
      return record;
  }
}

export async function packBinaryValue(value: unknown): Promise<unknown> {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof ArrayBuffer) {
    return {
      __kissBin: "ab",
      data: bytesToBase64(new Uint8Array(value)),
    } satisfies PackedBinaryValue;
  }
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(
      value.buffer,
      value.byteOffset,
      value.byteLength
    );
    return {
      __kissBin: "view",
      ctor: value.constructor.name,
      data: bytesToBase64(bytes),
    } satisfies PackedBinaryValue;
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return {
      __kissBin: "blob",
      type: value.type,
      data: bytesToBase64(new Uint8Array(await value.arrayBuffer())),
    } satisfies PackedBinaryValue;
  }
  if (Array.isArray(value)) {
    const packed = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      packed[i] = await packBinaryValue(value[i]);
    }
    return packed;
  }
  if (Object.prototype.toString.call(value) !== "[object Object]") return value;
  const packed: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    packed[key] = await packBinaryValue(item);
  }
  return packed;
}

export async function unpackBinaryValue(value: unknown): Promise<unknown> {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      value[i] = await unpackBinaryValue(value[i]);
    }
    return value;
  }
  if (Object.prototype.toString.call(value) !== "[object Object]") return value;
  const record = value as Record<string, unknown>;
  if (
    typeof record[BINARY_TAG] === "string" &&
    typeof record.data === "string"
  ) {
    return decodePackedBinary(record);
  }
  for (const key of Object.keys(record)) {
    record[key] = await unpackBinaryValue(record[key]);
  }
  return record;
}
