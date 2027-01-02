import {
  buildSubtitleExample,
  extractSubtitlePhrase,
  isValidSubtitlePhrase,
  isValidSubtitleWordOrPhrase,
} from "./vocabularyUtils";

describe("subtitle phrase extraction", () => {
  test("extracts accented Latin, Cyrillic, and diacritic Arabic phrases", () => {
    expect(extractSubtitlePhrase("¡Buenos días!")).toBe("Buenos días");
    expect(extractSubtitlePhrase("buenos di\u0301as")).toBe(
      "buenos di\u0301as"
    );
    expect(extractSubtitlePhrase("un cafe\u0301")).toBe("un cafe\u0301");
    expect(extractSubtitlePhrase("«s'il vous plaît»")).toBe("s'il vous plaît");
    expect(extractSubtitlePhrase("über alles")).toBe("über alles");
    expect(extractSubtitlePhrase("доброе утро")).toBe("доброе утро");
    expect(extractSubtitlePhrase("مَرْحَبًا بِكُمْ!")).toBe("مَرْحَبًا بِكُمْ");
  });

  test("accepts intra-word ZWNJ, ZWJ, middle dot phrases and single hyphenated words", () => {
    expect(extractSubtitlePhrase("می\u200cخواهم بروم")).toBe(
      "می\u200cخواهم بروم"
    );
    expect(extractSubtitlePhrase("क्\u200dया है")).toBe("क्\u200dया है");
    expect(extractSubtitlePhrase("col·legi nou")).toBe("col·legi nou");
    expect(extractSubtitlePhrase("well-known")).toBe("well-known");
    expect(extractSubtitlePhrase("mother-in-law")).toBe("mother-in-law");
    expect(isValidSubtitlePhrase("می\u200cخواهم بروم")).toBe(true);
    expect(isValidSubtitlePhrase("क्\u200dया है")).toBe(true);
    expect(isValidSubtitlePhrase("col·legi nou")).toBe(true);
    expect(isValidSubtitlePhrase("well-known")).toBe(true);
    expect(isValidSubtitlePhrase("mother-in-law")).toBe(true);
    expect(isValidSubtitlePhrase("well-")).toBe(false);
    expect(isValidSubtitlePhrase("-known")).toBe(false);
    expect(isValidSubtitlePhrase("well--known")).toBe(false);
    expect(isValidSubtitlePhrase("\u200c")).toBe(false);
    expect(isValidSubtitlePhrase("·")).toBe(false);
  });

  test("rejects CJK, digits, mid-sentence punctuation, single words, and overlong phrases", () => {
    expect(extractSubtitlePhrase("你好 世界")).toBe("");
    expect(extractSubtitlePhrase("hello world 你好")).toBe("");
    expect(extractSubtitlePhrase("こんにちは 世界")).toBe("");
    expect(extractSubtitlePhrase("안녕 하세요")).toBe("");
    expect(extractSubtitlePhrase("chapter 12")).toBe("");
    expect(extractSubtitlePhrase("yes, no")).toBe("");
    expect(extractSubtitlePhrase("español")).toBe("");
    expect(
      extractSubtitlePhrase("one two three four five six seven eight nine")
    ).toBe("");
    expect(extractSubtitlePhrase(`${"a".repeat(50)} ${"b".repeat(50)}`)).toBe(
      ""
    );
    expect(isValidSubtitlePhrase(null)).toBe(false);
    expect(isValidSubtitlePhrase(123)).toBe(false);
  });
});

describe("isValidSubtitleWordOrPhrase", () => {
  test("accepts 1-to-8-word ASCII and multilingual non-CJK entries including NFC/NFD diacritics", () => {
    expect(isValidSubtitleWordOrPhrase("apple")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("well-known")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("don't")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("café")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("cafe\u0301")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("привет")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("مَرْحَبًا")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("give up")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("buenos días")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("buenos di\u0301as")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("s'il vous plaît")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("über alles")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("добрый день")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("مَرْحَبًا بِكُمْ")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("می\u200cخواهم بروم")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("क्\u200dया है")).toBe(true);
    expect(isValidSubtitleWordOrPhrase("col·legi nou")).toBe(true);
    expect(
      isValidSubtitleWordOrPhrase("one two three four five six seven eight")
    ).toBe(true);
  });

  test("rejects CJK, digits, punctuation noise, empty strings, over-8-word sentences, and overlong entries", () => {
    expect(isValidSubtitleWordOrPhrase("")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("   ")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("你好")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("你好 世界")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("生词本导出文件")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("こんにちは")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("안녕")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("invalid123")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("chapter 12")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("yes, no")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("hello!")).toBe(false);
    expect(isValidSubtitleWordOrPhrase("-")).toBe(false);
    expect(
      isValidSubtitleWordOrPhrase(
        "one two three four five six seven eight nine"
      )
    ).toBe(false);
    expect(isValidSubtitleWordOrPhrase("a".repeat(101))).toBe(false);
    expect(isValidSubtitleWordOrPhrase(null)).toBe(false);
    expect(isValidSubtitleWordOrPhrase(undefined)).toBe(false);
    expect(isValidSubtitleWordOrPhrase(123)).toBe(false);
  });
});

describe("buildSubtitleExample", () => {
  test("omits incomplete streaming or draft translations only when requested", () => {
    expect(
      buildSubtitleExample(
        { text: "hello world", translation: "你", isTranslating: true },
        { omitIncompleteTranslation: true }
      )
    ).toEqual({ eng: "hello world", chs: "" });
    expect(
      buildSubtitleExample(
        { text: "hello world", translation: "草稿", _isDraftTranslation: true },
        { omitIncompleteTranslation: true }
      )
    ).toEqual({ eng: "hello world", chs: "" });
    expect(
      buildSubtitleExample({
        text: "hello world",
        translation: "你",
        isTranslating: true,
      })
    ).toEqual({ eng: "hello world", chs: "你" });
    expect(
      buildSubtitleExample(
        { text: "hello world", translation: "你好世界", isTranslating: false },
        { omitIncompleteTranslation: true }
      )
    ).toEqual({ eng: "hello world", chs: "你好世界" });
  });
});
