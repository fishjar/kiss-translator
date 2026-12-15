import { apiTranslate } from "./index";
import { withBuiltinProvider } from "../builtin-plugins";
import { DEFAULT_API_LIST, OPT_TRANS_OPENAI } from "../config";

jest.mock("query-string", () => ({
  stringify: (params) => new URLSearchParams(params).toString(),
}));
jest.mock("../libs/fetch", () => ({}));
jest.mock("../libs/storage", () => ({}));
jest.mock("../libs/browser", () => ({}));
jest.mock("./trans", () => ({}));
jest.mock("../libs/cache", () => ({
  // Echo the lookup key as a cache hit so both signature layers run without a request.
  getHttpCachePolyfill: async (key) => ({ trText: key }),
}));

const baseApi = {
  ...DEFAULT_API_LIST.find((api) => api.apiType === OPT_TRANS_OPENAI),
  isDisabled: false,
  useBatchFetch: false,
  tone: "formal",
  aiTerms: "API,接口",
  terminologySignature: "v1",
  nobatchPrompt: "Translate",
  nobatchUserPrompt: "{{text}}",
};

async function translationKeys(apiSetting) {
  const readKey = async (overrides, glossary = { component: "组件" }) => {
    const result = await apiTranslate({
      text: "API component",
      fromLang: "en",
      toLang: "zh-CN",
      glossary,
      apiSetting: { ...apiSetting, ...overrides },
    });
    return result.trText;
  };
  // Change one input at a time so a signed parameter cannot mask a missing one.
  return {
    original: await readKey(),
    tone: await readKey({ tone: "casual" }),
    aiTerms: await readKey({ aiTerms: "API,应用接口" }),
    terminologySignature: await readKey({ terminologySignature: "v2" }),
    glossary: await readKey({}, { component: "部件" }),
  };
}

test.each([false, true])(
  "only the active translation template selects cache parameters (native provider=%s)",
  async (native) => {
    const setting = {
      ...baseApi,
      systemPrompt: "Style {{tone}}",
      batchUserPrompt: "{{segments}}",
      nobatchUserPrompt: "{{glossary}}\n{{text}}",
    };
    const api = native ? withBuiltinProvider(setting) : setting;
    const single = await translationKeys(api);
    expect(single.tone).toBe(single.original);
    expect(single.aiTerms).not.toBe(single.original);
    expect(single.terminologySignature).not.toBe(single.original);
    expect(single.glossary).not.toBe(single.original);

    const batch = await translationKeys({ ...api, useBatchFetch: true });
    expect(batch.tone).not.toBe(batch.original);
    expect(batch.aiTerms).toBe(batch.original);
    expect(batch.terminologySignature).toBe(batch.original);
    expect(batch.glossary).toBe(batch.original);
  }
);

test("native providers ignore tone and terminology when the single template omits both", async () => {
  const keys = await translationKeys(withBuiltinProvider(baseApi));
  expect(keys.tone).toBe(keys.original);
  expect(keys.aiTerms).toBe(keys.original);
  expect(keys.terminologySignature).toBe(keys.original);
  expect(keys.glossary).toBe(keys.original);
});

test("external providers keep tone and terminology in the key without matching placeholders", async () => {
  const keys = await translationKeys({
    ...baseApi,
    apiType: "Plugin",
    provider: {
      apiVersion: 1,
      implementation: { kind: "declarative" },
      capabilities: { translate: { outputModes: ["text"] } },
    },
  });
  expect(keys.tone).not.toBe(keys.original);
  expect(keys.aiTerms).not.toBe(keys.original);
  expect(keys.terminologySignature).not.toBe(keys.original);
  expect(keys.glossary).not.toBe(keys.original);
});
