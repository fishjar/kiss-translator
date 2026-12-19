import { finishEpubChapterTranslation } from "./epubChapterTranslationState";

const path = "OEBPS/ch1.xhtml";
const other = "OEBPS/ch2.xhtml";
const states = {
  [path]: {
    status: "busy",
    sourceHtml: "source",
    targetHtml: "partial",
    bilingualHtml: "partial",
    targetXhtml: "partial",
    bilingualXhtml: "partial",
  },
  [other]: { status: "done", targetLang: "ja", stored: true },
};

test("an interrupted trial keeps only the source and leaves completed chapters intact", () => {
  const next = finishEpubChapterTranslation(states, path, {});
  expect(next[path]).toEqual({ status: "idle", sourceHtml: "source" });
  expect(next[other]).toBe(states[other]);
  expect(states[path].status).toBe("busy");
});

test("cleanup never resets completed chapters or recreates removed ones", () => {
  expect(finishEpubChapterTranslation(states, other, {})).toBe(states);
  expect(finishEpubChapterTranslation(states, "missing", {})).toBe(states);
});

test("a completed trial replaces the preview and falls back to HTML for missing XHTML", () => {
  const result = {
    sourceHtml: "source",
    targetHtml: "translated",
    bilingualHtml: "bilingual",
    targetXhtml: "export",
  };
  const next = finishEpubChapterTranslation(states, path, {
    result,
    targetLang: "zh-CN",
  });
  expect(next[path]).toEqual({
    status: "done",
    targetLang: "zh-CN",
    ...result,
    bilingualXhtml: "bilingual",
  });
  expect(next[other]).toBe(states[other]);
});

test("an archived chapter keeps the storage marker without retaining preview data", () => {
  const next = finishEpubChapterTranslation(states, path, {
    result: { targetHtml: "saved" },
    stored: true,
    targetLang: "zh-CN",
  });
  expect(next[path]).toEqual({
    status: "done",
    targetLang: "zh-CN",
    stored: true,
  });
});
