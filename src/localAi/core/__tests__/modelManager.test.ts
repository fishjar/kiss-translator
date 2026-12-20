import { afterEach, beforeEach, expect, it, vi } from "vitest";

const runtimeHost = {
  onModelBroadcast: vi.fn(),
  onServiceState: vi.fn(),
  request: vi.fn(),
};
const loadAdapter = vi.fn(() => ({ runtimeHost }));

beforeEach(() => {
  // The UI chooses its shared manager once, when the module is evaluated.
  vi.resetModules();
  vi.doMock("../../runtime/runtimeHostAdapter", loadAdapter);
});

afterEach(() => {
  vi.doUnmock("../../runtime/runtimeHostAdapter");
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("creates the inference runtime without loading the UI host adapter", async () => {
  vi.stubGlobal("chrome", {
    runtime: { id: "extension", sendMessage: async () => ({}) },
  });
  const { RuntimeManager } = await import("../../runtime/runtimeManager");
  const { LocalModelManager } = await import("../localModelManager");
  const runtime = new RuntimeManager();
  expect(runtime.modelManager).toBeInstanceOf(LocalModelManager);
  expect(loadAdapter).not.toHaveBeenCalled();
});

it("shares one model init request between extension UI and file operations", async () => {
  vi.stubGlobal("chrome", { runtime: { id: "extension" } });
  const { sharedModelManager, RemoteModelManager } = await import(
    "../modelManager"
  );
  expect(sharedModelManager).toBeInstanceOf(RemoteModelManager);
  expect(runtimeHost.onServiceState).toHaveBeenCalledTimes(1);
  const { installedLlmModels } = await import("../../fileOperations");
  runtimeHost.request.mockResolvedValueOnce({
    records: [{ manifest: { id: "custom", task: "llm" }, state: "installed" }],
    mirror: "modelscope",
  });
  const [, installed] = await Promise.all([
    sharedModelManager.init(),
    installedLlmModels(),
  ]);
  expect(runtimeHost.onModelBroadcast).toHaveBeenCalledTimes(1);
  expect(runtimeHost.request).toHaveBeenCalledTimes(1);
  expect(runtimeHost.request).toHaveBeenCalledWith(
    expect.objectContaining({ service: "model", method: "init", payload: {} })
  );
  expect(installed).toEqual(["custom"]);
  expect(sharedModelManager.getMirror()).toBe("modelscope");
});

it("uses the local manager outside the extension without subscribing to the host", async () => {
  vi.stubGlobal("chrome", undefined);
  const { sharedModelManager, LocalModelManager } = await import(
    "../modelManager"
  );
  expect(sharedModelManager).toBeInstanceOf(LocalModelManager);
  expect(runtimeHost.onModelBroadcast).not.toHaveBeenCalled();
  expect(runtimeHost.onServiceState).not.toHaveBeenCalled();
});
