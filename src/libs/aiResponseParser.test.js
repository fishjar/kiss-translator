import {
  normalizeTranslationItem,
  parseCompleteTranslationSegments,
  parseJsonTranslationSegments,
  parseLineTranslationSegments,
  parseXmlTranslationSegments,
} from "./aiResponseParser";

describe("aiResponseParser", () => {
  test("normalizes translation item field aliases", () => {
    expect(
      normalizeTranslationItem({
        id: "2",
        translation: "译文",
        src: "en",
      })
    ).toEqual({
      id: 2,
      translation: ["译文", "en"],
    });
  });

  test("parses JSON array responses", () => {
    expect(
      parseJsonTranslationSegments(
        '[{"id":0,"text":"你好","sourceLanguage":"en"}]'
      )
    ).toEqual([{ id: 0, translation: ["你好", "en"] }]);
  });

  test("parses JSON translations wrapper responses", () => {
    expect(
      parseJsonTranslationSegments(
        '{"translations":[{"id":1,"translation":"世界","src":"en"}]}'
      )
    ).toEqual([{ id: 1, translation: ["世界", "en"] }]);
  });

  test("parses single JSON object responses", () => {
    expect(
      parseJsonTranslationSegments(
        '{"id":0,"text":"单条译文","sourceLanguage":"en"}'
      )
    ).toEqual([{ id: 0, translation: ["单条译文", "en"] }]);
  });

  test("parses XML segments by id and keeps inner HTML", () => {
    expect(
      parseXmlTranslationSegments(
        '<root><t id="1" sourceLanguage="en">世界</t><t id="0" sourceLanguage="en">你好 <b>React</b></t></root>'
      )
    ).toEqual([
      { id: 0, translation: ["你好 <b>React</b>", "en"] },
      { id: 1, translation: ["世界", "en"] },
    ]);
  });

  test("parses LINE protocol and restores br line breaks", () => {
    expect(
      parseLineTranslationSegments("0 | 第一行<br>第二行\n1 | 世界")
    ).toEqual([
      { id: 0, translation: ["第一行\n第二行", ""] },
      { id: 1, translation: ["世界", ""] },
    ]);
  });

  test("skips incomplete LINE tail when requested", () => {
    expect(
      parseLineTranslationSegments("0 | 完整\n1 | 未完成", {
        requireCompleteLine: true,
      })
    ).toEqual([{ id: 0, translation: ["完整", ""] }]);
  });

  test("parses complete responses in JSON, XML, then LINE order", () => {
    expect(parseCompleteTranslationSegments("0 | 行协议")).toEqual([
      { id: 0, translation: ["行协议", ""] },
    ]);
    expect(
      parseCompleteTranslationSegments(
        '<root><t id="0" sourceLanguage="en">XML译文</t></root>'
      )
    ).toEqual([{ id: 0, translation: ["XML译文", "en"] }]);
  });

  test("rejects blank string and boolean ids in normalizeTranslationItem", () => {
    expect(normalizeTranslationItem({ id: "", text: "译文" }, NaN)).toBeNull();
    expect(
      normalizeTranslationItem({ id: "   ", text: "译文" }, NaN)
    ).toBeNull();
    expect(
      normalizeTranslationItem({ id: false, text: "译文" }, NaN)
    ).toBeNull();
  });

  test("extracts JSON segments when surrounding text contains brackets or braces", () => {
    expect(
      parseJsonTranslationSegments(
        'Here is the translation [zh-CN]:\n[{"id":0,"text":"你好 [React]"}]\nNote: kept [React] as-is.'
      )
    ).toEqual([{ id: 0, translation: ["你好 [React]", ""] }]);

    expect(
      parseJsonTranslationSegments(
        'Unclosed [ note\n{"translations":[{"id":1,"text":"世界"}]}\nTrailing {note}'
      )
    ).toEqual([{ id: 1, translation: ["世界", ""] }]);
  });

  test("prefers full payload over a leading JSON example", () => {
    const content =
      'Example: [{"id":0,"text":"example"}]\n\nOutput:\n[{"id":0,"text":"你好"},{"id":1,"text":"世界"}]';
    expect(parseJsonTranslationSegments(content, { expectedCount: 2 })).toEqual(
      [
        { id: 0, translation: ["你好", ""] },
        { id: 1, translation: ["世界", ""] },
      ]
    );
    expect(parseJsonTranslationSegments(content)).toEqual([
      { id: 0, translation: ["你好", ""] },
      { id: 1, translation: ["世界", ""] },
    ]);

    const fenced =
      'Example: [{"id":0,"text":"example"}]\n```json\n[{"id":0,"text":"真实译文"}]\n```';
    expect(parseJsonTranslationSegments(fenced, { expectedCount: 1 })).toEqual([
      { id: 0, translation: ["真实译文", ""] },
    ]);

    const fencedExampleBeforeBatch = [
      "Example:",
      "```json",
      '[{"id":0,"text":"example"}]',
      "```",
      "Output:",
      '[{"id":0,"text":"first"},{"id":1,"text":"second"}]',
    ].join("\n");
    expect(
      parseJsonTranslationSegments(fencedExampleBeforeBatch, {
        expectedCount: 2,
      })
    ).toEqual([
      { id: 0, translation: ["first", ""] },
      { id: 1, translation: ["second", ""] },
    ]);
  });

  test("preserves valid XML containing a literal JSON example", () => {
    const xmlWithJson =
      '<root><t id="0">[zh] [{"id":0,"text":"example"}]</t><t id="1">第二段</t></root>';
    expect(parseCompleteTranslationSegments(xmlWithJson)).toEqual([
      { id: 0, translation: ['[zh] [{"id":0,"text":"example"}]', ""] },
      { id: 1, translation: ["第二段", ""] },
    ]);
    expect(
      parseCompleteTranslationSegments(`Here is the XML:\n${xmlWithJson}`, {
        protocol: "xml",
      })
    ).toEqual([
      { id: 0, translation: ['[zh] [{"id":0,"text":"example"}]', ""] },
      { id: 1, translation: ["第二段", ""] },
    ]);
    expect(
      parseCompleteTranslationSegments(`Here is the XML:\n${xmlWithJson}`)
    ).toEqual([
      { id: 0, translation: ['[zh] [{"id":0,"text":"example"}]', ""] },
      { id: 1, translation: ["第二段", ""] },
    ]);
  });

  test("preserves JSON payload containing XML tags after a preamble", () => {
    const jsonWithXml =
      'Here is the translation:\n[{"id":0,"text":"Keep <t>sample</t> here"},{"id":1,"text":"second"}]';
    expect(parseCompleteTranslationSegments(jsonWithXml)).toEqual([
      { id: 0, translation: ["Keep <t>sample</t> here", ""] },
      { id: 1, translation: ["second", ""] },
    ]);
  });

  test("handles long malformed delimiter sequences without quadratic blowup", () => {
    const malformed = "[".repeat(16000) + "{".repeat(16000);
    const start = Date.now();
    expect(parseJsonTranslationSegments(malformed)).toEqual([]);
    expect(Date.now() - start).toBeLessThan(200);
  });
});
