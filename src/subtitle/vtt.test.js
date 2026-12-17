import {
  buildBilingualVtt,
  buildTranslationOnlyVtt,
  parseBilingualVtt,
} from "./vtt";

describe("vtt", () => {
  // ASR times are seconds * 1000 and often carry float error,
  // e.g. (480000 / 16000 + 2.3) * 1000 === 32299.999999999996
  const cues = [
    {
      start: 32299.999999999996,
      end: 64349.99999999999,
      text: "Hello",
      translation: "你好",
    },
  ];

  test("buildBilingualVtt rounds fractional milliseconds", () => {
    expect(buildBilingualVtt(cues)).toBe(
      "WEBVTT\n\n1\n00:00:32.300 --> 00:01:04.350\nHello\n你好"
    );
  });

  test("buildTranslationOnlyVtt rounds fractional milliseconds", () => {
    expect(buildTranslationOnlyVtt(cues)).toBe(
      "WEBVTT\n\n1\n00:00:32.300 --> 00:01:04.350\n你好"
    );
  });

  test("keeps integer milliseconds unchanged", () => {
    expect(
      buildBilingualVtt([
        { start: 3723456, end: 3725000, text: "a", translation: "b" },
      ])
    ).toBe("WEBVTT\n\n1\n01:02:03.456 --> 01:02:05.000\na\nb");
  });

  test("parseBilingualVtt parses Windows CRLF and whitespace-only blank lines", () => {
    const crlfVtt = [
      "\uFEFFWEBVTT",
      "",
      "1",
      "00:00:01.000 --> 00:00:02.500",
      "Hello &amp; welcome",
      "你好，欢迎",
      "   ",
      "2",
      "00:00:03.000 --> 00:00:04.250",
      "Second line",
      "第二行",
    ].join("\r\n");

    expect(parseBilingualVtt(crlfVtt)).toEqual([
      {
        start: 1000,
        end: 2500,
        text: "Hello & welcome",
        translation: "你好，欢迎",
      },
      {
        start: 3000,
        end: 4250,
        text: "Second line",
        translation: "第二行",
      },
    ]);
  });

  test("parseBilingualVtt parses standalone CR line endings", () => {
    const crVtt = "WEBVTT\r\r1\r00:00:01.000 --> 00:00:02.000\rHello\r你好";

    expect(parseBilingualVtt(crVtt)).toEqual([
      {
        start: 1000,
        end: 2000,
        text: "Hello",
        translation: "你好",
      },
    ]);
  });

  test.each(["1", "WebVTT intro"])(
    "keeps a headerless first cue with identifier %s that mentions WebVTT",
    (identifier) => {
      const cue = `${identifier}\n00:01.000 --> 00:02.000\nWhat is WebVTT?\nSubtitle format`;

      expect(parseBilingualVtt(cue)).toEqual([
        {
          start: 1000,
          end: 2000,
          text: "What is WebVTT?",
          translation: "Subtitle format",
        },
      ]);
    }
  );

  test("parseBilingualVtt ignores trailing WebVTT cue settings after end timestamp", () => {
    const vttWithSettings = [
      "WEBVTT",
      "",
      "1",
      "00:00:01.000 --> 00:00:02.5 align:start position:0%",
      "Short fraction",
      "短小数",
      "",
      "2",
      "00:00:03 --> 00:00:04 position:10.5% line:90%",
      "Dot in setting",
      "设置里带小数点",
    ].join("\n");

    expect(parseBilingualVtt(vttWithSettings)).toEqual([
      {
        start: 1000,
        end: 2500,
        text: "Short fraction",
        translation: "短小数",
      },
      {
        start: 3000,
        end: 4000,
        text: "Dot in setting",
        translation: "设置里带小数点",
      },
    ]);
  });
});
