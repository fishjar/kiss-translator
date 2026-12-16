import { readNextPlainTextChunk } from "./plainTextChunk";

function expectChunks(source, limit, expected) {
  let offset = 0;
  for (const chunk of expected) {
    expect(readNextPlainTextChunk(source, offset, limit)).toEqual(chunk);
    offset = chunk.nextOffset;
  }
  expect(readNextPlainTextChunk(source, offset, limit)).toBeNull();
}

describe("readNextPlainTextChunk", () => {
  test("counts CRLF as one newline and preserves extra blank lines", () => {
    expectChunks("A\r\nB\n\n\r\n\rC", 10, [
      { type: "text", value: "A", nextOffset: 1 },
      { type: "break", count: 0, nextOffset: 3 },
      { type: "text", value: "B", nextOffset: 4 },
      { type: "break", count: 3, nextOffset: 9 },
      { type: "text", value: "C", nextOffset: 10 },
    ]);
  });

  test("preserves newlines before, at and after the limit", () => {
    expectChunks("abc\nabcd\r\n\r\nabcde\n", 4, [
      { type: "text", value: "abc", nextOffset: 3 },
      { type: "break", count: 0, nextOffset: 4 },
      { type: "text", value: "abcd", nextOffset: 8 },
      { type: "break", count: 1, nextOffset: 12 },
      { type: "text", value: "abcd", nextOffset: 16 },
      { type: "text", value: "e", nextOffset: 17 },
      { type: "break", count: 0, nextOffset: 18 },
    ]);
  });

  test("stops scanning after one lookahead character", () => {
    const text = "x\nabcdefghij";
    const offset = 2;
    const limit = 4;
    const source = {
      ...text,
      length: text.length,
      slice: text.slice.bind(text),
      get [offset + limit + 1]() {
        throw new Error("Scanned beyond the chunk lookahead");
      },
    };

    expect(readNextPlainTextChunk(source, offset, limit)).toEqual({
      type: "text",
      value: "abcd",
      nextOffset: 6,
    });
  });

  test("splits a long unbroken line at the hard limit", () => {
    const first = "a".repeat(3000);
    const second = "b".repeat(3000);
    expectChunks(first + second + "end", 3000, [
      { type: "text", value: first, nextOffset: 3000 },
      { type: "text", value: second, nextOffset: 6000 },
      { type: "text", value: "end", nextOffset: 6003 },
    ]);
  });

  test("prefers sentence endings and keeps whitespace in the next chunk", () => {
    expectChunks("Hello! a longer line", 10, [
      { type: "text", value: "Hello!", nextOffset: 6 },
      { type: "text", value: " a longer ", nextOffset: 16 },
      { type: "text", value: "line", nextOffset: 20 },
    ]);
  });

  test("distinguishes a sentence end from a period inside a word at the limit", () => {
    expectChunks("abc d. more", 6, [
      { type: "text", value: "abc d.", nextOffset: 6 },
      { type: "text", value: " more", nextOffset: 11 },
    ]);
    expectChunks("abc d.efgh", 6, [
      { type: "text", value: "abc ", nextOffset: 4 },
      { type: "text", value: "d.efgh", nextOffset: 10 },
    ]);
  });

  test.each([
    ["Hello! bye", 10, "Hello! bye"],
    ["One. abcdefgh", 10, "One. "],
    ["第一句。第二句！第三句。", 10, "第一句。第二句！"],
  ])("reads the first chunk of %j with limit %i", (source, limit, value) => {
    expect(readNextPlainTextChunk(source, 0, limit)).toEqual({
      type: "text",
      value,
      nextOffset: value.length,
    });
  });
});
