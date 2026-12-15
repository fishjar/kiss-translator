import {
  findSubtitleIndexByOffset,
  getSubtitleListRange,
} from "./subtitleListRange.js";

describe("findSubtitleIndexByOffset", () => {
  test("returns -1 for an empty list", () => {
    expect(findSubtitleIndexByOffset([0], 0)).toBe(-1);
  });

  test.each([
    [-1, 0],
    [0, 0],
    [39.5, 0],
    [40, 1],
    [109, 1],
    [110, 2],
    [130, 2],
    [200, 2],
  ])("maps offset %s to row %i", (offset, index) => {
    expect(findSubtitleIndexByOffset([0, 40, 110, 130], offset)).toBe(index);
  });
});

describe("getSubtitleListRange", () => {
  const viewport = {
    offsets: [0, 40, 110, 130, 210, 260, 320, 400],
    topPadding: 16,
    clientHeight: 40,
    overscan: 1,
  };

  test("renders no rows for an empty list even with overscan", () => {
    expect(
      getSubtitleListRange({ ...viewport, offsets: [0], scrollTop: 0 })
    ).toEqual({ start: 0, end: 0 });
  });

  test.each([
    ["top padding", 0, 0, 3],
    ["middle", 140, 1, 5],
    ["bottom padding", 392, 5, 7],
  ])("clips overscan at the list bounds (%s)", (_, scrollTop, start, end) => {
    expect(getSubtitleListRange({ ...viewport, scrollTop })).toEqual({
      start,
      end,
    });
  });

  test("includes a row starting exactly at the bottom edge without overscan", () => {
    expect(
      getSubtitleListRange({ ...viewport, scrollTop: 16, overscan: 0 })
    ).toEqual({ start: 0, end: 2 });
  });

  test("uses updated row heights at the same scroll position", () => {
    const view = { ...viewport, scrollTop: 116, clientHeight: 50, overscan: 0 };
    expect(
      getSubtitleListRange({ ...view, offsets: [0, 50, 100, 150, 200] })
    ).toEqual({ start: 2, end: 4 });
    expect(
      getSubtitleListRange({ ...view, offsets: [0, 80, 160, 210, 260] })
    ).toEqual({ start: 1, end: 2 });
  });
});
