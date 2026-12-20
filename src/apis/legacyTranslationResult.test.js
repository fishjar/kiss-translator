import { OPT_TRANS_BAIDU } from "../config/api";
import { normalizeLegacyTranslationResult } from "./legacyTranslationResult";

test("plain text and a one-element array preserve whitespace and omit language metadata", () => {
  const text = " translated\n";
  const expected = { trText: text, srLang: "", srCode: "" };
  expect(normalizeLegacyTranslationResult(text, {})).toEqual(expected);
  expect(normalizeLegacyTranslationResult([text], {})).toEqual(expected);
});

test("vendor aliases take precedence over external language normalization", () => {
  const result = normalizeLegacyTranslationResult(["translated", "cht"], {
    apiType: OPT_TRANS_BAIDU,
    provider: { implementation: { kind: "declarative" } },
  });
  expect(result).toEqual({
    trText: "translated",
    srLang: "cht",
    srCode: "zh-TW",
  });
});

test.each([
  ["legacy", undefined, ""],
  ["native", { implementation: { kind: "native" } }, ""],
  ["declarative", { implementation: { kind: "declarative" } }, "en"],
  ["unspecified implementation", {}, "en"],
])("handles unmapped language tags for %s services", (_, provider, srCode) => {
  const result = normalizeLegacyTranslationResult(["translated", "en-US"], {
    apiType: OPT_TRANS_BAIDU,
    provider,
  });
  expect(result).toEqual({ trText: "translated", srLang: "en-US", srCode });
});
