import {
  extractSubtitlePhrase,
  isValidSubtitlePhrase,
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
