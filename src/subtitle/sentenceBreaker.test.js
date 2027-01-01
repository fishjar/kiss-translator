import { Word, intelligentSentenceBreak } from "./sentenceBreaker.js";

describe("Word.endsWithSentencePunc", () => {
  test.each(['obviously!"', "done.'", "really?”", "over.’", "(sure.)", "ok!]"])(
    "treats %s as a sentence end",
    (text) => {
      expect(new Word(text, 0, 100).endsWithSentencePunc).toBe(true);
    }
  );

  test.each(["done.", " why? ", "stop!"])(
    "still treats %s as a sentence end",
    (text) => {
      expect(new Word(text, 0, 100).endsWithSentencePunc).toBe(true);
    }
  );

  test.each(['"quoted"', "f(x)", "[note]", '"Well,', "plain"])(
    "does not treat %s as a sentence end",
    (text) => {
      expect(new Word(text, 0, 100).endsWithSentencePunc).toBe(false);
    }
  );
});

// 取自 #1425 的回归样例：句末标点后紧跟闭合引号时，两句不应被合并成一条字幕。
test("breaks after sentence punctuation followed by a closing quote", () => {
  const words = [
    "will",
    "also",
    "shrug",
    "and",
    "say",
    '"Well,',
    'obviously!"',
    "But",
    "I",
    "don't",
    "want",
    "you",
    "to",
    "do",
    "that",
    "today.",
  ];
  const events = [
    {
      tStartMs: 0,
      dDurationMs: words.length * 320,
      segs: words.map((utf8, idx) =>
        idx === 0 ? { utf8 } : { utf8: ` ${utf8}`, tOffsetMs: idx * 320 }
      ),
    },
  ];

  const sentences = intelligentSentenceBreak({ events });

  expect(sentences.map((s) => s.text)).toEqual([
    'will also shrug and say "Well, obviously!"',
    "But I don't want you to do that today.",
  ]);
});

test("keeps censored profanity placeholders intact when expanding coarse ASR text", () => {
  const events = [
    {
      tStartMs: 0,
      dDurationMs: 2400,
      segs: [
        {
          utf8: "What the [\u00A0__\u00A0], man that is [***] wild.",
          acAsrConf: 0,
        },
      ],
    },
  ];

  const sentences = intelligentSentenceBreak({ events }, { isAsr: true });

  expect(sentences.map((s) => s.text)).toEqual([
    "What the [\u00A0__\u00A0], man that is [***] wild.",
  ]);
});

test("keeps a standalone coarse censored profanity placeholder as one token", () => {
  const events = [
    {
      tStartMs: 0,
      dDurationMs: 600,
      segs: [{ utf8: "[ __ ]", acAsrConf: 0 }],
    },
  ];

  const sentences = intelligentSentenceBreak({ events }, { isAsr: true });

  expect(sentences.map((s) => s.text)).toEqual(["[ __ ]"]);
});
