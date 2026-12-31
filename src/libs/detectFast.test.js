import {
  detectLangFast,
  isPureNumberText,
  normalizeZhLang,
  quickDetectLang,
} from "./detectFast";

describe("isPureNumberText", () => {
  test("accepts plain numbers of any length", () => {
    expect(isPureNumberText("12345")).toBe(true);
    expect(isPureNumberText("42")).toBe(true);
  });

  test("accepts numbers with separators and whitespace", () => {
    expect(isPureNumberText("3.14")).toBe(true);
    expect(isPureNumberText("1,000,000")).toBe(true);
    expect(isPureNumberText("2024-07-31")).toBe(true);
    expect(isPureNumberText("50%")).toBe(true);
    expect(isPureNumberText(" 123 ")).toBe(true);
  });

  test("rejects mixed content", () => {
    expect(isPureNumberText("abc123")).toBe(false);
    expect(isPureNumberText("2024年")).toBe(false);
    expect(isPureNumberText("")).toBe(false);
    expect(isPureNumberText("   ")).toBe(false);
  });
});

describe("normalizeZhLang", () => {
  test("merges simplified and traditional Chinese", () => {
    expect(normalizeZhLang("zh-CN")).toBe("zh");
    expect(normalizeZhLang("zh-TW")).toBe("zh");
    expect(normalizeZhLang("zh")).toBe("zh");
  });

  test("keeps other languages unchanged", () => {
    expect(normalizeZhLang("en")).toBe("en");
    expect(normalizeZhLang("ja")).toBe("ja");
  });

  test("handles empty input", () => {
    expect(normalizeZhLang("")).toBe("");
    expect(normalizeZhLang(null)).toBe("");
    expect(normalizeZhLang(undefined)).toBe("");
  });
});

describe("detectLangFast", () => {
  test("detects simplified Chinese by charset", async () => {
    expect(
      await detectLangFast("这是一个用于测试划词翻译功能的中文句子。")
    ).toBe("zh-CN");
  });

  test("detects traditional Chinese by charset", async () => {
    expect(
      await detectLangFast("這是一個用於測試劃詞翻譯功能的繁體中文句子。")
    ).toBe("zh-TW");
  });

  test("detects Japanese by kana presence", async () => {
    expect(
      await detectLangFast("これは翻訳機能をテストするための日本語の文章です。")
    ).toBe("ja");
  });

  test("detects Korean by hangul", async () => {
    expect(
      await detectLangFast(
        "이것은 번역 기능을 테스트하기 위한 한국어 문장입니다."
      )
    ).toBe("ko");
  });

  test("detects Russian by cyrillic", async () => {
    expect(
      await detectLangFast("Это русское предложение для тестирования перевода.")
    ).toBe("ru");
  });

  test("returns empty string for empty or short input", async () => {
    expect(await detectLangFast("")).toBe("");
    expect(await detectLangFast("   ")).toBe("");
    expect(await detectLangFast(null)).toBe("");
  });
});

describe("quickDetectLang with mixed scripts", () => {
  test.each([
    ["The word 'привет' means hello and it is informal.", "en"],
    ["The verb 하다 is one of the most common in Korean.", "en"],
    ["The particle の is used to show possession in Japanese.", "en"],
    ["The word 'ありがとう' means thank you and it is polite.", "en"],
    ["The poets Li Bai (李白) and Du Fu (杜甫) lived in the Tang era.", "en"],
    ["The value of π is close to 3.14 and it is irrational.", "en"],
    ["Das Wort привет ist nicht deutsch.", "de"],
    ["这个韩语单词 사랑 的意思是爱。", "zh-CN"],
    ["По-японски слово さくら означает цветущую вишню.", "ru"],
  ])("ignores a short quote in another script: %s", (text, lang) => {
    expect(quickDetectLang(text)).toBe(lang);
  });

  test.each([
    ["在 React Native 项目中使用 TypeScript", "zh-CN"],
    ["请访问 https://www.example.com/docs/guide 查看", "zh-CN"],
    ["iPhoneのケース", "ja"],
    ["東京都知事選挙の候補者", "ja"],
    ["이 API는 JSON을 반환합니다", "ko"],
    ["React 컴포넌트", "ko"],
    ["Установите Node и npm", "ru"],
    ["Το API είναι διαθέσιμο", "el"],
    ["Как установить Visual Studio Code", "ru"],
    ["Visual Studio Code 설치 방법", "ko"],
    ["const total = items.length; // 总数", "zh-CN"],
    ["Hello мир", "ru"],
    ["映画「The Lord of the Rings」を観ました", "ja"],
    ["这句话 I am looking forward to hearing from you 应该怎么翻译", "zh-CN"],
  ])("keeps the main language around Latin terms: %s", (text, lang) => {
    expect(quickDetectLang(text)).toBe(lang);
  });

  test("leaves text without letters undetected", () => {
    expect(quickDetectLang("")).toBe("");
    expect(quickDetectLang("123 — !?")).toBe("");
  });
});
