import {
  isValidPhrase,
  isValidWordOrPhrase,
  normalizePhrase,
  parseAITerms,
  stripMarkdownCodeBlock,
  truncateWords,
} from "./utils";
import { parseTerms } from "./terms";

// parseAITerms 纯函数单元测试
// 目标：锁定修复后的目标语义（首个逗号分隔、重复 key 先出现者优先），
// 并回归既有不变式（行分隔符、空 key 过滤、空值、trim、非字符串输入）。
describe("parseAITerms", () => {
  test("empty string and non-string input return {}", () => {
    expect(parseAITerms("")).toEqual({});
    expect(parseAITerms("   ")).toEqual({});
    expect(parseAITerms(null)).toEqual({});
    expect(parseAITerms(undefined)).toEqual({});
    expect(parseAITerms(123)).toEqual({});
    expect(parseAITerms({})).toEqual({});
  });

  test("splits entries by newline and semicolon", () => {
    expect(
      parseAITerms("API,接口\nGPTs,智能体集合;React,React Native")
    ).toEqual({
      API: "接口",
      GPTs: "智能体集合",
      React: "React Native",
    });
  });

  test("comma semantics: key is text before FIRST comma, everything after it (incl. commas) is the value", () => {
    // "a,b,c" -> key "a", value "b,c" (the first comma separates; contrast with parseTerms lastIndexOf)
    expect(parseAITerms("a,b,c")).toEqual({ a: "b,c" });
    expect(parseAITerms("a,b,c\nd,e,f")).toEqual({ a: "b,c", d: "e,f" });
    expect(parseAITerms("API,接口,应用程序接口")).toEqual({
      API: "接口,应用程序接口",
    });
  });

  test("value-with-comma differs from parseTerms: AI keeps text after first comma, local splits at lastIndexOf", () => {
    // AI terms: value keeps everything after the first comma
    expect(parseAITerms("a,b,c")).toEqual({ a: "b,c" });
    // Local terms: key CAN contain a comma (lastIndexOf splits at the last comma)
    const { terms } = parseTerms("a,b,c");
    expect(terms[0].key).toBe("a,b");
    expect(terms[0].value).toBe("c");
  });

  test("first-wins dedup: later duplicate entries with the same key are silently ignored", () => {
    expect(parseAITerms("a,1\na,2")).toEqual({ a: "1" });
    expect(parseAITerms("a,1;a,2")).toEqual({ a: "1" });
    expect(parseAITerms("a,1\na,2\na,3")).toEqual({ a: "1" });
    expect(parseAITerms("a,1\nb,2;a,3")).toEqual({ a: "1", b: "2" });
  });

  test("does no regex validation, no sorting, and produces no diagnostics (contrast with parseTerms)", () => {
    // Invalid regex key "bad[re" is accepted as-is by parseAITerms
    expect(parseAITerms("bad[re,value")).toEqual({ "bad[re": "value" });
    // parseTerms flags it as invalid
    const { invalid } = parseTerms("bad[re,value");
    expect(invalid).toHaveLength(1);

    // No sorting: parseAITerms preserves nothing (object), parseTerms length-sorts
    const parsed = parseAITerms("APIKey,x\nAPI,y");
    expect(parsed).toEqual({ APIKey: "x", API: "y" });
  });

  test("empty key lines are filtered out", () => {
    expect(parseAITerms("a,1\n,value\nb,2")).toEqual({ a: "1", b: "2" });
    expect(parseAITerms(",value")).toEqual({});
  });

  test("regression invariants: no-comma lines, empty values, segment trimming", () => {
    expect(parseAITerms("solo")).toEqual({ solo: "" });
    expect(parseAITerms("a,")).toEqual({ a: "" });
    expect(parseAITerms("  a  ,  b  ")).toEqual({ a: "b" });
    expect(parseAITerms("  API  ,  接口  ,  备注  ")).toEqual({
      API: "接口  ,  备注",
    });
    expect(parseAITerms("__proto__,x")).toEqual({ ["__proto__"]: "x" });
    expect(parseAITerms("a,1\n  \nb,2")).toEqual({ a: "1", b: "2" });
    expect(parseAITerms("a,1\r\nb,2")).toEqual({ a: "1", b: "2" });
  });
});

describe("stripMarkdownCodeBlock", () => {
  test.each([
    '[{"i":0,"t":"你好"}]',
    "[1,2,3]",
    '{"a": 1}',
    '<t id="0">你好</t>',
    "译文内容",
    "12345",
  ])("preserves adjacent body content: %s", (body) => {
    expect(stripMarkdownCodeBlock("```" + body + "```")).toBe(body);
    expect(stripMarkdownCodeBlock("```" + body + "\n```")).toBe(body);
    expect(stripMarkdownCodeBlock("```" + body + "```", true)).toBe(
      body + "```"
    );
  });

  test.each(["", "plain text", '{"a": 1}', "译文内容"])(
    "preserves unfenced input: %s",
    (text) => {
      expect(stripMarkdownCodeBlock(text)).toBe(text);
      expect(stripMarkdownCodeBlock(text, true)).toBe(text);
    }
  );

  test("strips a fenced block whose language id contains +, #, digits, or a hyphen", () => {
    expect(stripMarkdownCodeBlock("```c++\nint x = 1;\n```")).toBe(
      "int x = 1;"
    );
    expect(stripMarkdownCodeBlock("```C++\nint x = 1;\n```")).toBe(
      "int x = 1;"
    );
    expect(stripMarkdownCodeBlock("```c#\nvar x = 1;\n```")).toBe("var x = 1;");
    expect(stripMarkdownCodeBlock("```objective-c\nint x = 1;\n```")).toBe(
      "int x = 1;"
    );
    expect(stripMarkdownCodeBlock("```json5\n{x: 1}\n```")).toBe("{x: 1}");
  });

  test("still strips plain and letter-only fences, including start-only mode", () => {
    expect(stripMarkdownCodeBlock("```js\nconst x = 1;\n```")).toBe(
      "const x = 1;"
    );
    expect(stripMarkdownCodeBlock("```\nplain\n```")).toBe("plain");
    expect(stripMarkdownCodeBlock("```c++\nint x = 1;\n```", true)).toBe(
      "int x = 1;\n```"
    );
  });
});

describe("truncateWords", () => {
  test("ends at a word boundary for space-separated text", () => {
    expect(truncateWords("The quick brown fox jumps", 12)).toBe("The quick …");
    expect(truncateWords("short text", 12)).toBe("short text");
  });

  test.each([
    [
      "Chinese",
      "KISS 是一款双语对照翻译扩展，" + "支持多种翻译服务。".repeat(60),
    ],
    [
      "Japanese",
      "概要 このページでは" + "翻訳の仕組みを説明します。".repeat(40),
    ],
  ])("keeps %s text after an early space", (_language, text) => {
    expect(truncateWords(text)).toBe(text.slice(0, 300) + " …");
  });

  test("keeps all complete characters of text without spaces", () => {
    expect(truncateWords("一二三四五", 3)).toBe("一二三 …");
    expect(truncateWords("一二😀四五", 3)).toBe("一二 …");
  });
});

describe("phrase utilities", () => {
  test("normalizePhrase collapses whitespace and handles non-strings", () => {
    expect(normalizePhrase("  give   up  ")).toBe("give up");
    expect(normalizePhrase("look\t\nup\r\nhere")).toBe("look up here");
    expect(normalizePhrase("")).toBe("");
    expect(normalizePhrase(null)).toBe("");
    expect(normalizePhrase(undefined)).toBe("");
    expect(normalizePhrase(123)).toBe("123");
  });

  test("isValidPhrase validates word count boundaries, max length, hyphens, apostrophes, and non-strings", () => {
    // 词数边界：1 词拒绝，2~8 词通过，9 词拒绝
    expect(isValidPhrase("hello")).toBe(false);
    expect(isValidPhrase("give up")).toBe(true);
    expect(isValidPhrase("  give   up  ")).toBe(true);
    expect(isValidPhrase("one two three four five six seven eight")).toBe(true);
    expect(isValidPhrase("one two three four five six seven eight nine")).toBe(
      false
    );

    // 长度上限 100 字符边界
    expect(isValidPhrase(`${"a".repeat(50)} ${"b".repeat(49)}`)).toBe(true);
    expect(isValidPhrase(`${"a".repeat(50)} ${"b".repeat(50)}`)).toBe(false);

    // 连字符与直/弯撇号
    expect(isValidPhrase("check-in desk")).toBe(true);
    expect(isValidPhrase("don't give up")).toBe(true);
    expect(isValidPhrase("can’t help it")).toBe(true);
    expect(isValidPhrase("-leading hyphen")).toBe(false);
    expect(isValidPhrase("trailing- hyphen")).toBe(false);
    expect(isValidPhrase("'quoted phrase'")).toBe(false);

    // 非法字符与非字符串输入
    expect(isValidPhrase("give up!")).toBe(false);
    expect(isValidPhrase("stage 2")).toBe(false);
    expect(isValidPhrase("buenos días")).toBe(false);
    expect(isValidPhrase("")).toBe(false);
    expect(isValidPhrase("   ")).toBe(false);
    expect(isValidPhrase(null)).toBe(false);
    expect(isValidPhrase(undefined)).toBe(false);
    expect(isValidPhrase(42)).toBe(false);
    expect(isValidPhrase({})).toBe(false);
  });

  test("isValidWordOrPhrase accepts valid English words and phrases and rejects invalid inputs", () => {
    expect(isValidWordOrPhrase("apple")).toBe(true);
    expect(isValidWordOrPhrase("well-known")).toBe(true);
    expect(isValidWordOrPhrase("give up")).toBe(true);
    expect(isValidWordOrPhrase("don’t give up")).toBe(true);
    expect(isValidWordOrPhrase("")).toBe(false);
    expect(isValidWordOrPhrase("hello123")).toBe(false);
    expect(isValidWordOrPhrase("This is a sentence.")).toBe(false);
    expect(
      isValidWordOrPhrase("one two three four five six seven eight nine")
    ).toBe(false);
    expect(isValidWordOrPhrase("buenos días")).toBe(false);
  });
});
