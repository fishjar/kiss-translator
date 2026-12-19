import {
  encodeSegments,
  parseSegments,
  createXmlSegmentParser,
  createNDJSONParser,
} from "./segments";
const items = [
  { id: "a", text: "<b>&中文</b>" },
  { id: "b", text: "second" },
];

test.each(["json", "xml", "line"])(
  "%s segments restore input order and reject missing responses",
  (format) => {
    const input = [
      { id: "b", text: "source B" },
      { id: "a", text: "source A" },
    ];
    const response = encodeSegments(items, format);
    expect(parseSegments(response, { items: input, format })).toEqual({
      items: [items[1], items[0]],
    });
    expect(() =>
      parseSegments(encodeSegments(items.slice(0, 1), format), {
        items,
        format,
      })
    ).toThrow(expect.objectContaining({ code: "INCOMPLETE_RESPONSE" }));
  }
);

test.each(["json", "xml", "line"])(
  "%s encoding distinguishes duplicate input IDs from blank segment text",
  (format) => {
    expect(() => encodeSegments([items[0], items[0]], format)).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT" })
    );
    expect(() => encodeSegments([{ id: "a", text: " " }], format)).toThrow(
      expect.objectContaining({ code: "INVALID_RESPONSE" })
    );
  }
);

test.each(["items", "translations"])(
  "JSON segments accept a fenced %s envelope",
  (key) => {
    const json = JSON.stringify({ [key]: [{ id: "a", text: "translated" }] });
    expect(
      parseSegments("```json\n" + json + "\n```", {
        items: items.slice(0, 1),
      })
    ).toEqual({ items: [{ id: "a", text: "translated" }] });
  }
);

test("XML incrementally emits only complete elements and refuses malformed final content", () => {
  const parser = createXmlSegmentParser({ items });
  expect(parser.push('<root><t id="b">sec')).toEqual([]);
  expect(
    parser.push('ond</t><t id="a">&lt;b&gt;&amp;中文&lt;/b&gt;</t></root>')
  ).toEqual([
    { type: "item.complete", id: "b", text: "second" },
    { type: "item.complete", id: "a", text: items[0].text },
  ]);
  expect(parser.finish()).toEqual({ items });
  expect(() =>
    parseSegments("<!DOCTYPE root><root></root>", { items, format: "xml" })
  ).toThrow();
  expect(() =>
    parseSegments('<root><t id="a">x</root>', { items, format: "xml" })
  ).toThrow();
});
test("XML unescapes uppercase named and hex entities without failing", () => {
  const response =
    '<root><t id="a">&LT;b&GT;&AMP;&#X4E2D;&#x6587;&LT;/b&GT;</t><t id="b">second</t></root>';
  expect(parseSegments(response, { items, format: "xml" })).toEqual({ items });

  const parser = createXmlSegmentParser({ items });
  expect(parser.push(response)).toEqual([
    { type: "item.complete", id: "a", text: items[0].text },
    { type: "item.complete", id: "b", text: items[1].text },
  ]);
  expect(parser.finish()).toEqual({ items });
});
test("NDJSON handles split CRLF, empty frames and a final unterminated record", () => {
  const parser = createNDJSONParser();
  expect(parser.push('{"x":')).toEqual([]);
  expect(parser.push('1}\r\n\n{"y":2}')).toEqual([{ x: 1 }]);
  expect(parser.finish()).toEqual([{ y: 2 }]);
});
