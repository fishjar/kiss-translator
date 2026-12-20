import { act } from "react";
import { createRoot } from "react-dom/client";
import { fetchModelCatalog } from "../../libs/modelList";
import useModelCatalog from "./useModelCatalog";

jest.mock("../../libs/modelList", () => ({ fetchModelCatalog: jest.fn() }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const source = {
  apiSlug: "service",
  apiType: "OpenRouter",
  modelListUrl: "https://example.com/models",
  key: "test-key",
  httpTimeout: 30,
};
const catalog = {
  models: ["current"],
  thinkingCapabilities: { current: { supportedEfforts: ["low"] } },
};

describe("useModelCatalog", () => {
  let root;
  let result;

  function Probe({ config }) {
    result = useModelCatalog(config);
    return null;
  }

  function render(overrides = {}) {
    act(() => root.render(<Probe config={{ ...source, ...overrides }} />));
  }

  function startRequest() {
    let resolve;
    let reject;
    fetchModelCatalog.mockReturnValueOnce(
      new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      })
    );
    act(() => {
      void result.load();
    });
    return { resolve, reject };
  }

  beforeEach(() => {
    root = createRoot(document.createElement("div"));
    render();
  });

  afterEach(() => {
    act(() => root.unmount());
    fetchModelCatalog.mockReset();
  });

  test.each(["modelListUrl", "key"])("skips a blank %s", async (field) => {
    render({ [field]: "  " });
    await act(() => result.load());
    expect(fetchModelCatalog).not.toHaveBeenCalled();
    expect(result.status).toBe("idle");
  });

  test("deduplicates simultaneous loads and reuses an empty response", async () => {
    fetchModelCatalog.mockResolvedValueOnce({
      models: [],
      thinkingCapabilities: {},
    });
    await act(async () => {
      await Promise.all([result.load(), result.load()]);
    });
    expect(fetchModelCatalog).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("empty");
    render({ httpTimeout: 60 });
    await act(() => result.load());
    expect(fetchModelCatalog).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["apiSlug", "another-service"],
    ["apiType", "Claude"],
    ["modelListUrl", "https://example.org/models"],
    ["key", "another-key"],
  ])(
    "invalidates options and metadata when %s changes",
    async (field, value) => {
      fetchModelCatalog.mockResolvedValueOnce(catalog);
      await act(() => result.load());
      expect(result.getThinkingMetadata("current")).toEqual(
        catalog.thinkingCapabilities.current
      );

      render({ [field]: value });
      expect(result).toMatchObject({
        status: "idle",
        models: [],
        thinkingCapabilities: {},
        error: "",
      });
      expect(result.getThinkingMetadata("current")).toBeUndefined();
      expect(fetchModelCatalog).toHaveBeenCalledTimes(1);
    }
  );

  test.each(["success", "failure"])(
    "ignores a late %s after switching credentials and back",
    async (outcome) => {
      const stale = startRequest();
      render({ key: "another-key" });
      render();
      fetchModelCatalog.mockResolvedValueOnce(catalog);
      await act(() => result.load());

      await act(async () => {
        if (outcome === "success") {
          stale.resolve({ models: ["old"], thinkingCapabilities: {} });
        } else {
          stale.reject(new Error("old failure"));
        }
      });
      expect(result).toMatchObject({
        ...catalog,
        status: "success",
        error: "",
      });
      expect(result.getThinkingMetadata("current")).toEqual(
        catalog.thinkingCapabilities.current
      );
      await act(() => result.load());
      expect(fetchModelCatalog).toHaveBeenCalledTimes(2);
    }
  );

  test("a stale failure cannot unlock a pending request for new credentials", async () => {
    const stale = startRequest();
    render({ key: "another-key" });
    const current = startRequest();
    expect(fetchModelCatalog).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: "another-key" })
    );
    await act(async () => stale.reject(new Error("old failure")));
    expect(result.status).toBe("loading");
    await act(() => result.load());
    expect(fetchModelCatalog).toHaveBeenCalledTimes(2);
    await act(async () => current.resolve(catalog));
    expect(result).toMatchObject({ ...catalog, status: "success" });
  });
});
