import {
  buildSegmentationMetrics,
  getSegmentationMetricErrors,
} from "./subtitleSegmentationMetrics";

describe("subtitleSegmentationMetrics", () => {
  test("treats spacing changes in Chinese as complete text coverage", () => {
    const metrics = buildSegmentationMetrics({
      flatEvents: [
        { text: "你", start: 0, end: 500 },
        { text: "好", start: 500, end: 1000 },
      ],
      cues: [{ text: "你好", start: 0, end: 1000 }],
      fromLang: "zh-CN",
    });

    expect(metrics.textCoveragePercent).toBe(100);
    expect(metrics.missingTextCount).toBe(0);
    expect(metrics.duplicatedTextCount).toBe(0);
  });

  test("reports structural timeline and text coverage errors", () => {
    const metrics = buildSegmentationMetrics({
      flatEvents: [
        { text: "hello", start: 0, end: 500 },
        { text: "world", start: 500, end: 1000 },
      ],
      // 同时构造重叠、重复和遗漏，确保 CLI 与 Playground 使用同一错误分类。
      cues: [
        { text: "hello", start: 0, end: 700 },
        { text: "hello", start: 600, end: 1000 },
      ],
      fromLang: "en",
    });

    expect(getSegmentationMetricErrors(metrics)).toEqual(
      expect.arrayContaining(["overlap", "missing-text", "duplicated-text"])
    );
  });

  test("reports filtered non-speech count and detects leaked non-speech cues", () => {
    const metrics = buildSegmentationMetrics({
      flatEvents: [],
      cues: [{ text: "[Music]", start: 0, end: 1000 }],
      filteredNonSpeechCount: 2,
    });

    expect(metrics.filteredNonSpeechCount).toBe(2);
    expect(metrics.warnings.nonSpeechCueCount).toBe(1);
    expect(getSegmentationMetricErrors(metrics)).toContain("non-speech-leaked");
  });

  test("counts censored profanity placeholders as one word and not non-speech", () => {
    const metrics = buildSegmentationMetrics({
      flatEvents: [
        { text: "what", start: 0, end: 300 },
        { text: "[ __ ]", start: 300, end: 600 },
        { text: "happened", start: 600, end: 1000 },
      ],
      cues: [
        { text: "what [ __ ] happened", start: 0, end: 1000 },
        { text: ">> [ __ ]", start: 1000, end: 1500 },
      ],
      fromLang: "en",
    });

    expect(metrics.words.max).toBe(3);
    expect(metrics.words.average).toBe(2.5);
    expect(metrics.warnings.nonSpeechCueCount).toBe(0);
    expect(getSegmentationMetricErrors(metrics)).not.toContain(
      "non-speech-leaked"
    );
  });
});
