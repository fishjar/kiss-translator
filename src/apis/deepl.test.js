import { genDeeplFree } from "./deepl";
import { parseDeeplFreeResponse } from "../builtin-plugins/deepl-free";

describe("genDeeplFree", () => {
  test("uses the anonymous oneshot API and its exact language codes", () => {
    const request = genDeeplFree({
      texts: ["hello"],
      from: "EN",
      to: "ZH",
      toLang: "zh-CN",
    });
    expect(request).toMatchObject({
      url: "https://oneshot-free.www.deepl.com/v1/translate",
      body: {
        text: ["hello"],
        source_lang: "en",
        target_lang: "zh-Hans",
      },
      headers: {
        Accept: "application/json",
        Authorization: "None",
        "Content-Type": "application/json",
      },
    });
  });

  test("maps regional targets and omits automatic source language", () => {
    const request = genDeeplFree({
      texts: ["hello"],
      from: "auto",
      to: "ZH",
      toLang: "zh-TW",
    });
    expect(request.body).toEqual({
      text: ["hello"],
      target_lang: "zh-Hant",
    });
    expect(
      genDeeplFree({
        texts: ["hello"],
        from: "auto",
        to: "EN",
        toLang: "en",
      }).body.target_lang
    ).toBe("en-US");
  });

  test("rejects text beyond DeepL's anonymous UTF-16 limit", () => {
    const options = {
      texts: ["😀".repeat(750)],
      from: "auto",
      to: "JA",
      toLang: "ja",
    };
    expect(() => genDeeplFree(options)).not.toThrow();
    expect(() =>
      genDeeplFree({ ...options, texts: [`${options.texts[0]}a`] })
    ).toThrow("1500");
  });
});

describe("parseDeeplFreeResponse", () => {
  test("reads oneshot translations", () => {
    expect(
      parseDeeplFreeResponse(
        {
          translations: [{ text: "你好", detected_source_language: "en" }],
        },
        { texts: ["hello"], toLang: "zh-CN" }
      )
    ).toEqual([["你好", "en"]]);
  });

  test("rejects old-version notices and unsupported-language echoes", () => {
    const notices = [
      "You're using an older version of DeepL. Please update to the latest version.",
      "您正在使用旧版本的 DeepL。 如需继续使用该应用程序，请更新至最新版本。",
    ];
    for (const notice of notices) {
      expect(() =>
        parseDeeplFreeResponse(
          { translations: [{ text: notice }] },
          { texts: ["hello"], toLang: "zh-CN" }
        )
      ).toThrow("过期");
    }
    expect(() =>
      parseDeeplFreeResponse(
        {
          translations: [
            { text: "Good morning", detected_source_language: "en" },
          ],
        },
        { texts: ["Good morning"], toLang: "th" }
      )
    ).toThrow("未返回译文");
  });

  test("allows an unchanged translation when the detected source matches target", () => {
    expect(
      parseDeeplFreeResponse(
        {
          translations: [{ text: "Hello", detected_source_language: "en" }],
        },
        { texts: ["Hello"], toLang: "en-US" }
      )
    ).toEqual([["Hello", "en"]]);
  });
});
