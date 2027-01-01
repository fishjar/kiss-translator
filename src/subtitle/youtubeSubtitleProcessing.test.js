import fs from "fs";
import path from "path";
import {
  cleanTimedText,
  formatSubtitles,
  getFromLang,
  prepareTimedTextEvents,
  processSubtitles,
  runBuiltinSegmentation,
  splitEventsIntoChunks,
} from "./youtubeSubtitleProcessing.js";
import {
  isCensoredBracketContent,
  isNonSpeechSegment,
  splitSubtitleWords,
} from "./subtitleTextClassification.js";

test.each(["rule", "statistical"])(
  "%s enforces duration using the candidate end, even with uneven word times",
  (mode) => {
    const flatEvents = [
      { start: 0, end: 500, text: "First" },
      { start: 600, end: 900, text: "part" },
      { start: 1000, end: 6500, text: "continues" },
      { start: 6600, end: 12000, text: "longer" },
      { start: 12100, end: 13000, text: "still." },
    ];
    const events = flatEvents.map((e) => ({
      tStartMs: e.start,
      dDurationMs: e.end - e.start,
      segs: [{ utf8: e.text }],
    }));
    const result = runBuiltinSegmentation({
      events,
      flatEvents,
      fromLang: "en",
      mode,
    });
    expect(result.map((c) => c.text).join(" ")).toBe(
      flatEvents.map((e) => e.text).join(" ")
    );
    expect(
      result.every((c) => c.end - c.start <= (mode === "rule" ? 10000 : 7000))
    ).toBe(true);
  }
);

test.each(["rule", "statistical"])(
  "%s respects character limits without punctuation or missing text",
  (mode) => {
    const flatEvents = Array.from({ length: 35 }, (_, i) => ({
      start: i * 100,
      end: i * 100 + 80,
      text: "unpunctuated",
    }));
    const events = flatEvents.map((e) => ({
      tStartMs: e.start,
      dDurationMs: e.end - e.start,
      segs: [{ utf8: e.text }],
    }));
    const result = runBuiltinSegmentation({
      events,
      flatEvents,
      fromLang: "en",
      mode,
      longSentenceThreshold: 40,
    });
    expect(result.every((c) => c.text.length <= 40)).toBe(true);
    expect(result.map((c) => c.text).join(" ")).toBe(
      flatEvents.map((e) => e.text).join(" ")
    );
  }
);

test("Chinese rules check duration and length before appending a coarse segment", () => {
  expect(
    formatSubtitles(
      [
        { start: 0, end: 5000, text: "第一部分" },
        { start: 5500, end: 12000, text: "第二部分" },
      ],
      "zh-CN"
    )
  ).toHaveLength(2);
  expect(
    formatSubtitles(
      [
        { start: 0, end: 1000, text: "甲".repeat(20) },
        { start: 1100, end: 2000, text: "乙".repeat(20) },
      ],
      "zh-CN"
    ).every((c) => c.text.length <= 30)
  ).toBe(true);
});

jest.mock("../config", () => ({
  OPT_LANGS_LIST: ["zh-CN", "zh-TW", "en", "pt", "nb"],
  OPT_LANGS_SPEC_DEFAULT: new Map(),
  OPT_LANGS_TO_CODE: {
    microsoft: new Map(),
  },
  OPT_TRANS_MICROSOFT: "microsoft",
}));

jest.mock("../libs/log.js", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      logger: {
        debug: jest.fn(),
        info: jest.fn(),
      },
    }))()
  )
);

describe("youtubeSubtitleProcessing", () => {
  test.each([
    ["zh-Hant", "zh-TW"],
    ["zh-HK", "zh-TW"],
    ["zh-Hans", "zh-CN"],
    ["en-US", "en"],
  ])("normalizes subtitle source language %s to %s", (source, expected) => {
    expect(getFromLang(source)).toBe(expected);
  });

  test.each([
    ["[Music]", true],
    ["[music]", true],
    ["[Laughter]", true],
    ["[Applause]", true],
    ["[咳嗽]", true],
    ["[音楽]", true],
    ["[♪]", true],
    ["[BLANK_AUDIO]", true],
    ["[NO_SPEECH]", true],
    ["[*]", true],
    ["[Music] [Applause]", true],
    [">> [music]", true],
    ["[ __ ]", false],
    ["[\u00A0__\u00A0]", false],
    ["[__]", false],
    ["[ _ ]", false],
    ["[***]", false],
    ["[ ** ]", false],
    ["[****]", false],
    [">> [ __ ]", false],
    ["[ __ ] [ __ ]", false],
    ["[Music] [ __ ]", false],
    ["Use [React] in this project", false],
    ["normal dialogue", false],
  ])("classifies non-speech segment %s", (text, expected) => {
    expect(isNonSpeechSegment(text)).toBe(expected);
  });

  test.each([
    ["__", true],
    [" __ ", true],
    ["\u00A0__\u00A0", true],
    ["_", true],
    ["***", true],
    [" ** ", true],
    ["*", false],
    ["__\n", false],
    ["_\n_", false],
    ["Music", false],
    ["A", false],
    ["2", false],
  ])("classifies censored bracket content %j", (content, expected) => {
    expect(isCensoredBracketContent(content)).toBe(expected);
  });

  test.each([
    ["what the [ __ ], man", ["what", "the", "[ __ ],", "man"]],
    ['"[ __ ]!" he said', ['"[ __ ]!"', "he", "said"]],
    ["what [\u00A0__\u00A0] now", ["what", "[\u00A0__\u00A0]", "now"]],
    [">> [ __ ]", [">>", "[ __ ]"]],
    ["[ __ ]", ["[ __ ]"]],
    ["", []],
  ])("splits subtitle words atomically for %j", (text, expected) => {
    expect(splitSubtitleWords(text)).toEqual(expected);
  });

  test("cleans timedtext html, U+200B and duplicate whitespace", () => {
    expect(cleanTimedText(" <b>Hello</b>\u200B   world ")).toBe("Hello world");
  });

  test("keeps YouTube line-break control events during normalization", () => {
    const lineBreak = {
      aAppend: 1,
      tStartMs: 1000,
      dDurationMs: 0,
      segs: [{ utf8: "\n" }],
    };

    expect(prepareTimedTextEvents([lineBreak]).events).toEqual([lineBreak]);
  });

  test("deduplicates repeated visible timedtext events", () => {
    const event = {
      tStartMs: 1000,
      dDurationMs: 500,
      segs: [{ utf8: "hello" }],
    };

    expect(prepareTimedTextEvents([event, { ...event }]).events).toHaveLength(
      1
    );
  });

  test("generates flat events with start and end timestamps", () => {
    const events = [
      {
        tStartMs: 1000,
        dDurationMs: 1000,
        segs: [
          { utf8: "hello", tOffsetMs: 0 },
          { utf8: "world", tOffsetMs: 500 },
        ],
      },
    ];

    expect(prepareTimedTextEvents(events).flatEvents).toEqual([
      { text: "hello", start: 1000, end: 1500 },
      { text: "world", start: 1500, end: 2000 },
    ]);
  });

  test("keeps the text of every seg when a multi-seg event has no tOffsetMs", () => {
    const prepared = prepareTimedTextEvents([
      {
        tStartMs: 1000,
        dDurationMs: 2000,
        segs: [
          { utf8: "a layperson who doesn't\nwant to " },
          { utf8: "admit", pPenId: 1 },
          { utf8: " they don't comprehend this" },
        ],
      },
    ]);

    expect(prepared.flatEvents).toEqual([
      {
        text: "a layperson who doesn't want to admit they don't comprehend this",
        start: 1000,
        end: 3000,
      },
    ]);
  });

  test("keeps every ASR phrase seg that carries no tOffsetMs", () => {
    const words = prepareTimedTextEvents([
      {
        tStartMs: 0,
        dDurationMs: 4000,
        segs: [
          { utf8: "a lay person", acAsrConf: 0 },
          { utf8: "looked at this", acAsrConf: 0 },
          { utf8: "and sees a mess", acAsrConf: 0 },
        ],
      },
    ]).flatEvents.map((item) => item.text);

    expect(words.join(" ")).toBe("a lay person looked at this and sees a mess");
  });

  test.each([
    [
      "an untimed newline",
      "en",
      [{ utf8: "hello" }, { utf8: "\n" }, { utf8: "world" }],
      "hello world",
      0,
      0,
    ],
    [
      "untimed non-speech cues",
      "en",
      [{ utf8: "[Music]" }, { utf8: "hello" }, { utf8: "[Applause]" }],
      "hello",
      0,
      2,
    ],
    [
      "styled punctuation and quotes",
      "en",
      [{ utf8: 'say "' }, { utf8: "hello", pPenId: 1 }, { utf8: '"!' }],
      'say "hello"!',
      0,
      0,
    ],
    [
      "styling inside a word",
      "en",
      [{ utf8: "un" }, { utf8: "believ", pPenId: 1 }, { utf8: "able" }],
      "unbelievable",
      0,
      0,
    ],
    [
      "equal zero offsets",
      "en",
      [
        { utf8: "hello ", tOffsetMs: 0 },
        { utf8: "world", tOffsetMs: 0 },
      ],
      "hello world",
      0,
      0,
    ],
    [
      "equal positive offsets",
      "en",
      [
        { utf8: "hello ", tOffsetMs: 500 },
        { utf8: "world", tOffsetMs: 500 },
      ],
      "hello world",
      500,
      0,
    ],
    [
      "null offsets",
      "en",
      [
        { utf8: "hello ", tOffsetMs: null },
        { utf8: "world", tOffsetMs: null },
      ],
      "hello world",
      0,
      0,
    ],
    [
      "Chinese text",
      "zh-CN",
      [{ utf8: "你好" }, { utf8: "世界" }, { utf8: "！" }],
      "你好世界！",
      0,
      0,
    ],
  ])(
    "preserves text and timing with %s",
    (_, lang, segs, text, offset, count) => {
      const result = prepareTimedTextEvents(
        [{ tStartMs: 1000, dDurationMs: 2000, segs }],
        lang
      );
      expect(result.flatEvents).toEqual([
        { text, start: 1000 + offset, end: 3000 },
      ]);
      expect(result.filteredNonSpeechCount).toBe(count);
    }
  );

  test("preserves ASR confidence from a later segment across an untimed newline", () => {
    const result = prepareTimedTextEvents(
      [
        {
          tStartMs: 1000,
          dDurationMs: 2000,
          segs: [
            { utf8: "one" },
            { utf8: "\n" },
            { utf8: "two", acAsrConf: 0 },
          ],
        },
      ],
      "en"
    );
    expect(result.flatEvents).toEqual([
      { text: "one", start: 1000, end: 2000 },
      { text: "two", start: 2000, end: 3000 },
    ]);
  });

  test("filters a non-speech segment inside a mixed event and keeps its time gap", () => {
    const prepared = prepareTimedTextEvents([
      {
        tStartMs: 1000,
        dDurationMs: 1000,
        segs: [
          { utf8: "hello" },
          { utf8: " [Music]", tOffsetMs: 300 },
          { utf8: " world", tOffsetMs: 500 },
        ],
      },
    ]);

    expect(prepared.events[0].segs).toHaveLength(3);
    expect(prepared.flatEvents).toEqual([
      { text: "hello", start: 1000, end: 1300 },
      { text: "world", start: 1500, end: 2000 },
    ]);
    expect(prepared.filteredNonSpeechCount).toBe(1);
  });

  test("filters non-speech without dropping following speech when a newline timestamp moves backwards", () => {
    const rawEvents = [
      {
        tStartMs: 1000,
        dDurationMs: 1000,
        segs: [{ utf8: "[Music]", tOffsetMs: 500 }],
      },
      {
        tStartMs: 1490,
        dDurationMs: 100,
        aAppend: 1,
        segs: [{ utf8: "\n" }],
      },
      {
        tStartMs: 1600,
        dDurationMs: 400,
        segs: [{ utf8: "hello" }],
      },
    ];

    expect(prepareTimedTextEvents(rawEvents).flatEvents).toEqual([
      { text: "hello", start: 1600, end: 2000 },
    ]);
  });

  test.each(["rule", "statistical"])(
    "%s segmentation excludes non-speech cues",
    (mode) => {
      const prepared = prepareTimedTextEvents([
        {
          tStartMs: 0,
          dDurationMs: 500,
          segs: [{ utf8: "Hello" }],
        },
        {
          tStartMs: 500,
          dDurationMs: 400,
          segs: [{ utf8: "[Music]" }],
        },
        {
          tStartMs: 900,
          dDurationMs: 600,
          segs: [{ utf8: "world." }],
        },
      ]);
      const cues = runBuiltinSegmentation({
        ...prepared,
        fromLang: "en",
        mode,
      });

      expect(cues).not.toHaveLength(0);
      expect(cues.every((cue) => !isNonSpeechSegment(cue.text))).toBe(true);
      expect(cues.map((cue) => cue.text).join(" ")).toContain("Hello world.");
    }
  );

  test("restores complete rule-segmented sentences around music markers in the real sample", () => {
    const source = JSON.parse(
      fs.readFileSync(
        path.join(
          process.cwd(),
          "testdata/subtitle-samples/english-asr-zero-pause.json"
        ),
        "utf8"
      )
    );
    const prepared = prepareTimedTextEvents(source.events || source);
    const cues = runBuiltinSegmentation({
      ...prepared,
      fromLang: "en",
      mode: "rule",
      // 本断言只验证音乐标记不再制造边界，避免被独立的超长句二次切分规则干扰。
      longSentenceThreshold: 1000,
    });

    expect(prepared.filteredNonSpeechCount).toBe(13);
    expect(cues).toEqual(
      expect.arrayContaining([
        {
          start: 24840,
          end: 33800,
          text: "You have characters, locations, shots, dialogue, and somehow all of those pieces need to stay organized while you're building the story.",
          translation: "",
        },
        {
          start: 33800,
          end: 36360,
          text: "This is where Storyboard Studio comes in.",
          translation: "",
        },
      ])
    );
    expect(cues.every((cue) => !/\[music\]/i.test(cue.text))).toBe(true);
  });

  test("splits chunks on sentence boundary after target length", () => {
    const chunks = splitEventsIntoChunks(
      [
        { text: "hello", start: 0, end: 100 },
        { text: "world.", start: 100, end: 200 },
        { text: "again", start: 200, end: 300 },
      ],
      12
    );

    expect(chunks).toHaveLength(2);
    expect(chunks[0].map((item) => item.text)).toEqual(["hello", "world."]);
  });

  test("does not end a chunk at a bare closing parenthesis", () => {
    const chunks = splitEventsIntoChunks(
      [
        { text: "Suppose", start: 0, end: 100 },
        { text: "that", start: 100, end: 200 },
        { text: "f(x)", start: 200, end: 300 },
        { text: "=0.", start: 300, end: 400 },
        { text: "Next", start: 400, end: 500 },
      ],
      18
    );

    expect(chunks.map((chunk) => chunk.map((item) => item.text))).toEqual([
      ["Suppose", "that", "f(x)", "=0."],
      ["Next"],
    ]);
  });

  test("ends a chunk at sentence punctuation followed by a closing quote", () => {
    const chunks = splitEventsIntoChunks(
      [
        { text: "he", start: 0, end: 100 },
        { text: "said", start: 100, end: 200 },
        { text: '"obviously."', start: 200, end: 300 },
        { text: "But", start: 300, end: 400 },
        { text: "no", start: 400, end: 500 },
      ],
      22
    );

    expect(chunks.map((chunk) => chunk.map((item) => item.text))).toEqual([
      ["he", "said", '"obviously."'],
      ["But", "no"],
    ]);
  });

  test.each(["。)", "！）"])(
    "ends a chunk at CJK sentence punctuation followed by a closing parenthesis (%s)",
    (ending) => {
      const lastText = `下次再见吧朋友们${ending}`;
      const chunks = splitEventsIntoChunks(
        [
          { text: "我们今天就讲到这里", start: 0, end: 100 },
          { text: lastText, start: 100, end: 200 },
          { text: "好", start: 200, end: 300 },
        ],
        20
      );

      expect(chunks.map((chunk) => chunk.map((item) => item.text))).toEqual([
        ["我们今天就讲到这里", lastText],
        ["好"],
      ]);
    }
  );

  test("treats chunkLength as a hard limit except for one oversized event", () => {
    const chunks = splitEventsIntoChunks(
      [
        { text: "1234", start: 0, end: 100 },
        { text: "5678", start: 100, end: 200 },
        { text: "oversized", start: 200, end: 300 },
      ],
      5
    );

    expect(chunks.map((chunk) => chunk.map((event) => event.text))).toEqual([
      ["1234"],
      ["5678"],
      ["oversized"],
    ]);
  });

  test("splits the zero-pause ASR sample into five chunks at the new default", () => {
    const source = JSON.parse(
      fs.readFileSync(
        path.join(
          process.cwd(),
          "testdata/subtitle-samples/english-asr-zero-pause.json"
        ),
        "utf8"
      )
    );
    const prepared = prepareTimedTextEvents(source.events || source);

    const chunks = splitEventsIntoChunks(prepared.flatEvents, 1000);

    expect(chunks).toHaveLength(5);
    // 除单个超限事件外，分块器必须继续遵守 1000 字符硬上限。
    expect(
      chunks.every(
        (chunk) =>
          chunk.reduce(
            (length, event) => length + String(event.text || "").length,
            0
          ) <= 1000
      )
    ).toBe(true);
  });

  test("falls back to rule segmentation when statistical output is empty", () => {
    const flatEvents = [{ text: "hello.", start: 0, end: 1000 }];

    expect(
      runBuiltinSegmentation({
        events: [],
        flatEvents,
        fromLang: "en",
        mode: "statistical",
      })
    ).toEqual([{ text: "hello.", start: 0, end: 1000, translation: "" }]);
  });

  test.each([
    ["(where x ≠ 0),", "(where x ≠ 0),".split(" ")],
    ["(x ≠ 0 ⇒ ∃y∈ℝ, xy = 1)", ["(x ≠ 0 ⇒ ∃y∈ℝ, xy = 1)"]],
    ...["(-1)", "(-x)", "(x^2)"].map((term) => [term, [term]]),
    ...["/", "*", "-"].map((operator) => [
      `(x ${operator} 2)`,
      ["(x", operator, "2)"],
    ]),
  ])(
    "keeps the inline expression %s in the same rule subtitle",
    (text, parts) => {
      const words = ["For", "every", "x", ...parts, "y", "exists."];
      const prepared = prepareTimedTextEvents([
        {
          tStartMs: 0,
          dDurationMs: 2200,
          segs: words.map((utf8, index) => ({ utf8, tOffsetMs: index * 200 })),
        },
      ]);

      expect(
        runBuiltinSegmentation({ ...prepared, fromLang: "en", mode: "rule" })
      ).toEqual([
        {
          start: 0,
          end: 2200,
          text: `For every x ${text} y exists.`,
          translation: "",
        },
      ]);
    }
  );

  test.each([
    [
      ["The variable", "(x)", "is positive."],
      false,
      ["The variable (x) is positive."],
    ],
    ...[
      "(laughs)",
      "(porte fermée)",
      "(笑)",
      "(door-bell)",
      "(laughter/applause)",
      "(laughter + applause)",
      "(door (distant) slams)",
      "(unfinished",
      "[Applause] Thank you!",
      "♪ singing",
    ].map((label) => [["Hello", label], false, ["Hello", label]]),
    [["Hello", "(door slams)"], true, ["Hello", "(door slams)"]],
    ...["(laughs),", "[Applause],", "(sighs)，"].map((label) => [
      ["Hello", label, "thank you."],
      false,
      ["Hello", `${label} thank you.`],
    ]),
    [
      ["Hello", "(door slams)", ", who is there?"],
      true,
      ["Hello", "(door slams) , who is there?"],
    ],
    ...[false, true].map((isAsr) => [
      ["Take", "(f(x) = 0), then continue."],
      isAsr,
      ["Take (f(x) = 0), then continue."],
    ]),
    [
      ["Take", "(f", "(theta)", "= 0), then continue."],
      false,
      ["Take (f (theta) = 0), then continue."],
    ],
    [
      ["We are live", "[Announcer]: Final call."],
      false,
      ["We are live", "[Announcer]: Final call."],
    ],
    ...[
      "[A]: Final call.",
      "[Alex + Sam]: Final call.",
      "[α]：Final call.",
    ].map((text) => [["We are live", text], true, ["We are live", text]]),
    ...[false, true].flatMap((isAsr) => [
      ...[
        "[2] I will take it from here.",
        "[A] Thanks.",
        "[2] 42 people came.",
        "[2] …I see.",
        "[2] ...I see.",
        "[A] ¿Qué tal?",
        "[2] 今日は。",
        "[A] ǅuro!",
      ].map((speech) => [
        ["Thanks for joining", speech],
        isAsr,
        ["Thanks for joining", speech],
      ]),
      ...["[2] != 3.", "[2] % 3.", "[2] (x + 1)."].map((expression) => [
        ["Evaluate", expression],
        isAsr,
        [`Evaluate ${expression}`],
      ]),
      [
        ["We found that", "[A] and [B] differ."],
        isAsr,
        ["We found that [A] and [B] differ."],
      ],
      [
        ["Results from reference", "[2] show the effect."],
        isAsr,
        ["Results from reference [2] show the effect."],
      ],
      [["Simplify", "(2x + 1)", "first."], isAsr, ["Simplify (2x + 1) first."]],
    ]),
    [["Evaluate", "[x] first."], true, ["Evaluate [x] first."]],
    [["Add", "[2] + 3."], true, ["Add [2] + 3."]],
    [["Multiply", "[2]x."], false, ["Multiply [2]x."]],
    [["See", "[2] …"], false, ["See [2] …"]],
    [
      ["Hello", "[2A] Everyone ready?"],
      true,
      ["Hello", "[2A] Everyone ready?"],
    ],
    [["Hello", "[12] «Bonjour.»"], true, ["Hello", "[12] «Bonjour.»"]],
  ])(
    "preserves rule subtitle boundaries for %j (ASR %s)",
    (texts, isAsr, expected) => {
      const events = texts.map((utf8, index) => ({
        tStartMs: index * 500,
        dDurationMs: 500,
        segs: [{ utf8 }],
      }));
      const prepared = prepareTimedTextEvents(events, "en", { isAsr });
      const cues = runBuiltinSegmentation({
        ...prepared,
        fromLang: "en",
        mode: "rule",
      });

      expect(cues.map((cue) => cue.text)).toEqual(expected);
    }
  );

  test("reprocesses overlong space-separated subtitles with pause rules", () => {
    const flatEvents = Array.from({ length: 18 }, (_, index) => ({
      text: index === 0 ? "First," : `word${index}`,
      start: index * 100,
      end: index * 100 + 80,
    }));

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 20,
    });

    expect(subtitles.length).toBeGreaterThan(1);
    expect(subtitles[0].text).toContain("First,");
  });

  test("splits overlong unpunctuated speech at pause words instead of a hard character cut", () => {
    const words =
      "well yeah obviously but I don't want you to be one of those people the problem is that symbolic logic".split(
        " "
      );
    const flatEvents = words.map((text, index) => ({
      text,
      start: index * 300,
      end: (index + 1) * 300,
    }));

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 85,
    });

    expect(subtitles.map((s) => s.text)).toEqual([
      "well yeah obviously",
      "but I don't want you to be one of those people the problem is that",
      "symbolic logic",
    ]);
    expect(subtitles.every((s) => s.text.length <= 85)).toBe(true);
  });

  test("keeps zero-duration words when reprocessing an overlong sentence", () => {
    const words =
      "well yeah obviously but I don't want you to be one of those people the problem is that symbolic logic".split(
        " "
      );
    const flatEvents = words.map((text, index) => ({
      text,
      start: index * 300,
      end: (index + 1) * 300,
    }));
    // 语音识别的对齐词可能没有时长，句末词的开始时间会等于整句的结束时间。
    flatEvents.push({ text: "today", start: 6300, end: 6300 });

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 85,
    });

    expect(subtitles.map((s) => s.text).join(" ")).toBe(
      [...words, "today"].join(" ")
    );
  });

  test("does not emit an empty line for leading whitespace-only words before an overlong sentence", () => {
    const words =
      "well yeah obviously but I don't want you to be one of those people the problem is that symbolic logic".split(
        " "
      );
    const flatEvents = [" ", " ", ...words].map((text, index) => ({
      text,
      start: index * 300,
      end: (index + 1) * 300,
    }));

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 85,
    });

    expect(subtitles.map((s) => s.text)).toEqual([
      "well yeah obviously",
      "but I don't want you to be one of those people the problem is that",
      "symbolic logic",
    ]);
  });

  test("does not emit an empty line for a whitespace-only word before an overlong sentence", () => {
    const words =
      "well yeah obviously but I don't want you to be one of those people the problem is that symbolic logic".split(
        " "
      );
    // 语音识别的对齐词可能只含空白，它不应被算进下一句并在二次切分后变成空行。
    const flatEvents = [
      { text: "Hi", start: 0, end: 300 },
      { text: " ", start: 300, end: 400 },
      ...words.map((text, index) => ({
        text,
        start: 5000 + index * 300,
        end: 5300 + index * 300,
      })),
    ];

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 85,
    });

    expect(subtitles.map((s) => s.text)).toEqual([
      "Hi",
      "well yeah obviously",
      "but I don't want you to be one of those people the problem is that",
      "symbolic logic",
    ]);
  });

  test("does not emit an empty line for whitespace-only words inside an overlong sentence", () => {
    const words = [
      ...Array(15).fill("one"),
      " ",
      " ",
      ..."but the rest continues today".split(" "),
    ];
    const flatEvents = words.map((text, index) => ({
      text,
      start: index * 300,
      end: (index + 1) * 300,
    }));

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 85,
    });

    expect(subtitles.map((s) => s.text)).toEqual([
      Array(15).fill("one").join(" "),
      "but the rest continues today",
    ]);
  });

  test("does not split non-English overlong sentences at English pause words", () => {
    const words =
      "das ist so schön und ich möchte noch lange hier bleiben".split(" ");
    const flatEvents = words.map((text, index) => ({
      text,
      start: index * 300,
      end: (index + 1) * 300,
    }));

    const subtitles = formatSubtitles(flatEvents, "de", {
      longSentenceThreshold: 40,
    });

    expect(subtitles.map((s) => s.text)).toEqual([
      "das ist so schön und ich möchte noch",
      "lange hier bleiben",
    ]);
  });

  test("matches pause words in aligned ASR words with leading whitespace", () => {
    const words =
      "well yeah obviously but I don't want you to be one of those people the problem is that symbolic logic".split(
        " "
      );
    // 语音识别的对齐词常带前导空格，例如 " but"。
    const flatEvents = words.map((text, index) => ({
      text: ` ${text}`,
      start: index * 300,
      end: (index + 1) * 300,
    }));

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 100,
    });

    expect(subtitles[1].text.trimStart().startsWith("but ")).toBe(true);
    expect(subtitles[1].start).toBe(flatEvents[3].start);
    expect(subtitles[0].text.trim().split(/\s+/)).toEqual(words.slice(0, 3));
  });

  test("counts aligned ASR words with leading whitespace as one word each", () => {
    const flatEvents = Array.from({ length: 20 }, (_, index) => ({
      text: " one",
      start: index * 300,
      end: (index + 1) * 300,
    }));

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 85,
    });

    expect(subtitles.map((s) => s.text.trim().split(/\s+/).length)).toEqual([
      15, 5,
    ]);
  });

  test("keeps a trailing zero-duration pause word with the previous line", () => {
    const words =
      "well yeah obviously but I don't want you to be one of those people the problem is that symbolic logic".split(
        " "
      );
    const flatEvents = words.map((text, index) => ({
      text,
      start: index * 300,
      end: (index + 1) * 300,
    }));
    // 句末零时长的连词不能单独成行，否则会产生 start === end 的字幕。
    flatEvents.push({ text: "and", start: 6300, end: 6300 });

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 85,
    });

    expect(subtitles[subtitles.length - 1].text).toBe("symbolic logic and");
    expect(subtitles.every((s) => s.end > s.start)).toBe(true);
  });

  test("keeps a trailing zero-duration word when it exceeds the character limit", () => {
    const flatEvents = [
      { text: "We can", start: 0, end: 500 },
      { text: "keep working", start: 500, end: 1000 },
      { text: "but the office closes at six", start: 1000, end: 4800 },
      { text: " today", start: 4800, end: 4800 },
    ];

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 30,
    });

    expect(subtitles.every((s) => s.end > s.start)).toBe(true);
    expect(subtitles).toEqual([
      { text: "We can keep working", start: 0, end: 1000 },
      { text: "but the office closes at six  today", start: 1000, end: 4800 },
    ]);
  });

  test("keeps a zero-duration pause word inside the sentence with the previous line", () => {
    // 句中零时长的连词先触发连词断行，随后又被字符数检查单独切出，不能成为 start === end 的字幕。
    const flatEvents = [
      { text: "We can", start: 0, end: 500 },
      { text: "keep working", start: 500, end: 1000 },
      { text: "and", start: 1000, end: 1000 },
      { text: "then decide how to finish the rest", start: 1000, end: 2000 },
    ];

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 34,
    });

    expect(subtitles).toEqual([
      { text: "We can keep working and", start: 0, end: 1000 },
      { text: "then decide how to finish the rest", start: 1000, end: 2000 },
    ]);
  });

  test("keeps a leading zero-duration word with the next line", () => {
    const flatEvents = [
      { text: "So", start: 0, end: 0 },
      { text: "then decide how to finish the rest", start: 0, end: 1000 },
      { text: "and we go home", start: 1000, end: 1500 },
    ];

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 34,
    });

    expect(subtitles).toEqual([
      { text: "So then decide how to finish the rest", start: 0, end: 1000 },
      { text: "and we go home", start: 1000, end: 1500 },
    ]);
  });

  test("moves a zero-duration word to the next line when the previous line is full", () => {
    // 零时长的词放不进上一行（超出字符数）时，留给下一行，不撑破字符上限。
    const flatEvents = [
      { text: "We can keep working", start: 0, end: 500 },
      { text: "for fourteen h", start: 500, end: 1000 },
      { text: "and", start: 1000, end: 1000 },
      { text: "go", start: 1000, end: 2000 },
    ];

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 34,
    });

    expect(subtitles).toEqual([
      { text: "We can keep working for fourteen h", start: 0, end: 1000 },
      { text: "and go", start: 1000, end: 2000 },
    ]);
  });

  test("splits a run of zero-duration words between the previous and the next line", () => {
    const numbers =
      "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(
        " "
      );
    const flatEvents = [
      { text: "we start here", start: 0, end: 500 },
      ...numbers.map((text) => ({ text, start: 500, end: 500 })),
      { text: "and finish there", start: 500, end: 1500 },
    ];

    const subtitles = formatSubtitles(flatEvents, "en", {
      longSentenceThreshold: 34,
    });

    expect(subtitles.map((s) => s.text).join(" ")).toBe(
      flatEvents.map((e) => e.text).join(" ")
    );
    expect(subtitles[0]).toEqual({
      text: "we start here one two three four",
      start: 0,
      end: 500,
    });
    expect(subtitles.every((s) => s.end > s.start)).toBe(true);
  });

  test("does not stretch a line across a silence to keep a zero-duration word", () => {
    const sentences = processSubtitles({
      flatEvents: [
        { text: "We can", start: 0, end: 500 },
        { text: "and", start: 15000, end: 15000 },
        { text: "go", start: 15000, end: 16000 },
      ],
      usePause: true,
    });

    expect(sentences).toEqual([
      { text: "We can", start: 0, end: 500 },
      { text: "and go", start: 15000, end: 16000 },
    ]);
  });

  test.each([
    [
      "zh-CN",
      "chinese-asr.json",
      ["今天我们测试中文字幕断句。", "这里不应该插入多余空格。"],
    ],
    [
      "ja",
      "japanese-asr.json",
      ["今日は字幕の区切りを確認します。", "自然な表示になるでしょうか。"],
    ],
  ])(
    "splits %s rule subtitles at native sentence punctuation",
    (lang, file, texts) => {
      const source = JSON.parse(
        fs.readFileSync(
          path.join(process.cwd(), "testdata/subtitle-samples", file),
          "utf8"
        )
      );
      const prepared = prepareTimedTextEvents(source.events || source);

      expect(
        runBuiltinSegmentation({
          ...prepared,
          fromLang: lang,
          mode: "rule",
        }).map((cue) => cue.text)
      ).toEqual(texts);
    }
  );

  test("splits no-space-language subtitles at a long pause without punctuation", () => {
    // 对无标点的自动字幕，超过一秒的静音仍应形成明确边界。
    expect(
      formatSubtitles(
        [
          { text: "第一段字幕", start: 0, end: 1000 },
          { text: "第二段字幕", start: 2200, end: 3200 },
        ],
        "zh-CN"
      )
    ).toEqual([
      { text: "第一段字幕", start: 0, end: 1000 },
      { text: "第二段字幕", start: 2200, end: 3200 },
    ]);
  });

  test.each(["rule", "statistical"])(
    "%s splits coarse ASR captions without acAsrConf at mid-cue sentence boundaries",
    (mode) => {
      const rawEvents = [
        {
          tStartMs: 0,
          dDurationMs: 1500,
          segs: [{ utf8: "Hello everyone. Today we are going to" }],
        },
        {
          tStartMs: 1500,
          dDurationMs: 2300,
          segs: [{ utf8: "walk through the new layout engine, which" }],
        },
        {
          tStartMs: 3800,
          dDurationMs: 1700,
          segs: [{ utf8: "looks simple at first, but gets" }],
        },
        {
          tStartMs: 5500,
          dDurationMs: 2100,
          segs: [{ utf8: "tricky. Next, let us check the" }],
        },
        {
          tStartMs: 7600,
          dDurationMs: 1700,
          segs: [{ utf8: "rendering pipeline carefully. I am sure it" }],
        },
        {
          tStartMs: 9300,
          dDurationMs: 2400,
          segs: [{ utf8: "works like a standard queue." }],
        },
      ];
      const prepared = prepareTimedTextEvents(rawEvents, "en", { isAsr: true });
      const cues = runBuiltinSegmentation({
        ...prepared,
        fromLang: "en",
        mode,
        isAsr: true,
      });

      expect(cues.map((cue) => cue.text)).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/tricky\.$/),
          expect.stringMatching(/rendering pipeline carefully\.$/),
        ])
      );
      expect(cues.map((cue) => cue.text).join(" ")).toBe(
        rawEvents.map((event) => event.segs[0].utf8).join(" ")
      );
    }
  );

  test("preserves censored profanity placeholders across word-level, same-offset, and coarse ASR events", () => {
    const wordLevel = prepareTimedTextEvents([
      {
        tStartMs: 0,
        dDurationMs: 1500,
        segs: [
          { utf8: "what", tOffsetMs: 0 },
          { utf8: " [\u00A0__\u00A0]", tOffsetMs: 500 },
          { utf8: " happened", tOffsetMs: 1000 },
        ],
      },
    ]);
    expect(wordLevel.flatEvents).toEqual([
      { text: "what", start: 0, end: 500 },
      { text: "[ __ ]", start: 500, end: 1000 },
      { text: "happened", start: 1000, end: 1500 },
    ]);
    expect(wordLevel.filteredNonSpeechCount).toBe(0);

    const sameOffset = prepareTimedTextEvents(
      [
        {
          tStartMs: 0,
          dDurationMs: 1000,
          segs: [
            { utf8: "what the", tOffsetMs: 0 },
            { utf8: " [ __ ],", tOffsetMs: 0 },
            { utf8: " man", tOffsetMs: 0 },
          ],
        },
      ],
      "en",
      { isAsr: true }
    );
    expect(sameOffset.flatEvents.map((e) => e.text)).toEqual([
      "what",
      "the",
      "[ __ ],",
      "man",
    ]);
    expect(sameOffset.filteredNonSpeechCount).toBe(0);

    const coarse = prepareTimedTextEvents(
      [
        {
          tStartMs: 0,
          dDurationMs: 2000,
          segs: [{ utf8: 'what the "[ __ ]!" now', acAsrConf: 0 }],
        },
      ],
      "en",
      { isAsr: true }
    );
    expect(coarse.flatEvents.map((e) => e.text)).toEqual([
      "what",
      "the",
      '"[ __ ]!"',
      "now",
    ]);
    expect(coarse.filteredNonSpeechCount).toBe(0);

    const standalone = prepareTimedTextEvents(
      [
        {
          tStartMs: 0,
          dDurationMs: 800,
          segs: [{ utf8: "[ __ ]", acAsrConf: 0 }],
        },
      ],
      "en",
      { isAsr: true }
    );
    expect(standalone.flatEvents).toEqual([
      { text: "[ __ ]", start: 0, end: 800 },
    ]);
  });

  test.each(["rule", "statistical"])(
    "%s keeps censored profanity placeholders inline without mid-sentence breaks",
    (mode) => {
      const rawEvents = [
        {
          tStartMs: 0,
          dDurationMs: 2500,
          segs: [
            { utf8: "That", tOffsetMs: 0 },
            { utf8: " is", tOffsetMs: 400 },
            { utf8: " [ __ ]", tOffsetMs: 800 },
            { utf8: " crazy", tOffsetMs: 1200 },
            { utf8: " right.", tOffsetMs: 1600 },
          ],
        },
      ];
      const prepared = prepareTimedTextEvents(rawEvents, "en", { isAsr: true });
      const cues = runBuiltinSegmentation({
        ...prepared,
        fromLang: "en",
        mode,
        isAsr: true,
      });

      expect(cues.map((cue) => cue.text)).toEqual([
        "That is [ __ ] crazy right.",
      ]);
    }
  );

  test("keeps split bracket censored profanity placeholders inline in rule segmentation", () => {
    const flatEvents = [
      { text: "what", start: 0, end: 300 },
      { text: "the", start: 300, end: 600 },
      { text: "[", start: 600, end: 700 },
      { text: "__", start: 700, end: 800 },
      { text: "]", start: 800, end: 900 },
      { text: "now.", start: 900, end: 1200 },
    ];
    expect(formatSubtitles(flatEvents, "en").map((cue) => cue.text)).toEqual([
      "what the [ __ ] now.",
    ]);
  });

  test.each([
    [
      "inline colon",
      ["He", "said", "[ __ ]:", "here", "we", "go."],
      ["He said [ __ ]: here we go."],
    ],
    [
      "colon in next segment",
      ["He", "said", "[ __ ]", ": here", "we", "go."],
      ["He said [ __ ] : here we go."],
    ],
  ])(
    "keeps censored profanity placeholder followed by %s in one rule cue",
    (_label, words, expected) => {
      const flatEvents = words.map((text, index) => ({
        text,
        start: index * 300,
        end: (index + 1) * 300,
      }));
      expect(formatSubtitles(flatEvents, "en").map((cue) => cue.text)).toEqual(
        expected
      );
    }
  );

  test("counts censored profanity placeholders as a single word for maxWords", () => {
    const flatEvents = [
      { text: "what", start: 0, end: 200 },
      { text: "[ __ ],", start: 200, end: 400 },
      { text: "next", start: 400, end: 600 },
    ];
    const sentences = processSubtitles({
      flatEvents,
      usePause: true,
      usePauseWords: false,
      maxWords: 3,
    });

    expect(sentences.map((s) => s.text)).toEqual(["what [ __ ], next"]);
  });
});
