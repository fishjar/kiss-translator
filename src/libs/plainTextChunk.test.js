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

  test.each([
    ["Hello! bye", 10, "Hello! bye"],
    ["One. abcdefgh", 10, "One. "],
    ["abc d. more", 6, "abc d."],
    ["abc d.efgh", 6, "abc "],
    ["第一句。第二句！第三句。", 10, "第一句。第二句！"],
  ])("reads the first chunk of %j with limit %i", (source, limit, value) => {
    expect(readNextPlainTextChunk(source, 0, limit)).toEqual({
      type: "text",
      value,
      nextOffset: value.length,
    });
  });
});
