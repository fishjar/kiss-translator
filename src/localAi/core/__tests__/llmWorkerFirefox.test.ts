import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  logger: null as null | { error: (...args: unknown[]) => void },
  loadModel: vi.fn(),
  exit: vi.fn(async () => {}),
}));

vi.mock("@wllama/wllama/esm/index.js", () => ({
  WllamaAbortError: class extends Error {},
  Wllama: class {
    constructor(_paths: unknown, config: { logger: typeof engine.logger }) {
      engine.logger = config.logger;
    }
    setCompat() {}
    isModelLoaded() {
      return false;
    }
    loadModel = engine.loadModel;
    exit = engine.exit;
  },
}));
vi.mock("@wllama/wllama/esm/wasm/wllama.wasm?url", () => ({
  default: "wllama.wasm",
}));

const LOAD = {
  type: "load",
  runtime: "wllama",
  dir: "llm/test",
  file: "test.gguf",
  device: "wasm",
  nCtx: 512,
};

let posted: { type: string; message?: string; backend?: string }[];
let send: (data: unknown) => void;

beforeEach(async () => {
  vi.resetModules();
  engine.loadModel.mockReset();
  engine.exit.mockClear();
  posted = [];
  const scope = {
    onmessage: null as null | ((e: { data: unknown }) => void),
    postMessage: (msg: (typeof posted)[number]) => posted.push(msg),
  };
  const dir = {
    getDirectoryHandle: async () => dir,
    getFileHandle: async () => ({ getFile: async () => new Blob(["GGUF"]) }),
  };
  vi.stubGlobal("self", scope);
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => dir } });
  await import("../../workers/llm-worker");
  send = (data) => scope.onmessage?.({ data });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("lets the Firefox extension start wllama's blob worker", () => {
  const manifest = JSON.parse(
    readFileSync(resolve("public/manifest.firefox.json"), "utf8")
  );
  const workerSrc = (manifest.content_security_policy as string)
    .split(";")
    .map((directive) => directive.trim().split(/\s+/))
    .find(([name]) => name === "worker-src");
  expect(workerSrc).toEqual(["worker-src", "'self'", "blob:"]);
});

it("reports an inner worker failure instead of waiting for the RPC timeout", async () => {
  // wllama 只把内部 Worker 的 error 事件交给 logger，loadModel 永不结束
  engine.loadModel.mockImplementation(() => {
    engine.logger?.error(new Event("error"));
    return new Promise(() => {});
  });
  send(LOAD);
  await vi.waitFor(() =>
    expect(posted.at(-1)).toMatchObject({
      type: "error",
      message: expect.stringContaining("wllama"),
    })
  );
  expect(engine.exit).toHaveBeenCalled();

  engine.loadModel.mockResolvedValue(undefined);
  send(LOAD);
  await vi.waitFor(() =>
    expect(posted.at(-1)).toEqual({ type: "ready", backend: "cpu" })
  );
});

it("does not treat ordinary llama.cpp error logs as a failed load", async () => {
  engine.loadModel.mockImplementation(async () => {
    engine.logger?.error("ggml_webgpu: Failed to get an adapter");
  });
  send(LOAD);
  await vi.waitFor(() =>
    expect(posted.at(-1)).toEqual({ type: "ready", backend: "cpu" })
  );
});
