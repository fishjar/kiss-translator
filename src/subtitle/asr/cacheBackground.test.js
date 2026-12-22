import { isYoutubeOrigin } from "./cacheBackground";

describe("ASR cache YouTube origin allowlist", () => {
  test.each([
    ["https://www.youtube.com/watch?v=abcdefghijk", true],
    ["https://m.youtube.com/watch?v=abcdefghijk", true],
    ["https://music.youtube.com/watch?v=abcdefghijk", false],
    ["https://www.youtube.com.evil.example/watch?v=abcdefghijk", false],
    ["http://m.youtube.com/watch?v=abcdefghijk", false],
    ["not a url", false],
  ])("allows only desktop and mobile YouTube pages: %s", (url, expected) => {
    expect(isYoutubeOrigin(url)).toBe(expected);
  });
});
