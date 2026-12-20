import { defaultServices } from "./defaultServices";
import { DEFAULT_API_LIST } from "./api";
import { supportedApiCapabilities } from "./serviceSelection";

test.each(["chrome", "edge", "firefox"])(
  "%s installs ready-to-configure local services without changing templates",
  (client) => {
    const services = defaultServices(client);
    expect(services).toHaveLength(40);
    expect(new Set(services.map((api) => api.apiSlug)).size).toBe(40);
    expect(services.filter((api) => !api.isDisabled)).toHaveLength(11);
    const local = services.filter((api) => api.apiType === "LocalAI");
    expect(local.map((api) => [api.modelRef, api.device])).toEqual([
      ["laya-multilingual-int8", "webgpu"],
      ["whisper-small-timestamped", "webgpu"],
      ["ppocr-v6-medium", "webgpu"],
      ["paddleocr-vl-1.6-onnx-q8", "webgpu"],
      ["hy-mt2-1.8b", "webgpu"],
      ["pp-doclayout-v3-onnx", "wasm"],
    ]);
    for (const api of local) {
      expect(api.enabledCapabilities).toEqual(supportedApiCapabilities(api));
      expect(api.enabledCapabilities.length).toBeGreaterThan(0);
    }
    expect(services.find((api) => api.apiType === "SystemTTS")).toMatchObject({
      isDisabled: false,
      enabledCapabilities: ["speak"],
    });
    expect(DEFAULT_API_LIST).toHaveLength(35);
    expect(
      DEFAULT_API_LIST.find((api) => api.apiType === "LocalAI").modelRef
    ).toBe("");
  }
);

test.each(["web", "userscript", "safari", "thunderbird"])(
  "%s retains the original defaults",
  (client) => {
    expect(defaultServices(client)).toBe(DEFAULT_API_LIST);
  }
);

describe.each([
  ["full", "false", [{ apiType: "LocalAI", modelRef: "", isDisabled: true }]],
  ["Lite", "true", []],
])("%s V3 to V4 service migration", (_build, lite, localPresets) => {
  const custom = {
    apiType: "Custom",
    apiSlug: "my-translator",
    url: "https://example.com/translate",
    isDisabled: false,
    sortOrder: -1,
  };
  const previousLite = process.env.REACT_APP_LITE;
  let promptConfig;

  beforeAll(() => {
    // DEFAULT_API_LIST is built at import time, so each build needs fresh modules.
    process.env.REACT_APP_LITE = lite;
    jest.isolateModules(() => {
      promptConfig = require("./prompt");
    });
  });

  afterAll(() => {
    if (previousLite === undefined) delete process.env.REACT_APP_LITE;
    else process.env.REACT_APP_LITE = previousLite;
  });

  function expectMigration(saved, added = []) {
    const { migrateSettingToV4, SETTINGS_VERSION_V3, SETTINGS_VERSION_V4 } =
      promptConfig;
    const migrated = migrateSettingToV4({
      version: SETTINGS_VERSION_V3,
      transApis: saved.map((api) => ({ ...api })),
    });
    const expected = {
      version: SETTINGS_VERSION_V4,
      transApis: [...saved, ...added],
    };
    expect(migrated).toMatchObject(expected);
    expect(migrateSettingToV4(migrated)).toMatchObject(expected);
  }

  test("keeps custom settings and adds only missing presets from this build", () => {
    expectMigration(
      [custom],
      [{ apiType: "SystemTTS", isDisabled: true }, ...localPresets]
    );
  });

  test("preserves saved LocalAI and SystemTTS instances without duplicates", () => {
    expectMigration([
      custom,
      {
        apiType: "LocalAI",
        apiSlug: "my-local",
        modelRef: "hy-mt2-1.8b",
        device: "wasm",
        isDisabled: false,
      },
      { apiType: "SystemTTS", apiSlug: "my-voice", isDisabled: false },
    ]);
  });
});
