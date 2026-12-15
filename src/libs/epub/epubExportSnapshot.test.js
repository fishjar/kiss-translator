import { getEpubExportChapterSnapshot } from "./epubExportSnapshot";

const book = {
  spineItems: [{ fullPath: "chapter.xhtml" }],
  navItemHref: "nav.xhtml",
  ncxItemHref: "toc.ncx",
};

test.each([
  ["bilingual", "both", "both nav", "both toc"],
  ["target", "translation", "translated nav", "translated toc"],
])(
  "selects %s content for the spine, NAV and NCX",
  (mode, chapter, nav, toc) => {
    const states = {
      "chapter.xhtml": {
        status: "done",
        targetLang: "ja",
        bilingualXhtml: "both",
        targetXhtml: "translation",
        bilingualHtml: "legacy bilingual",
        targetHtml: "legacy translation",
      },
      "nav.xhtml": {
        status: "done",
        bilingualHtml: "both nav",
        targetHtml: "translated nav",
      },
      "toc.ncx": {
        status: "done",
        bilingualXhtml: "both toc",
        targetXhtml: "translated toc",
      },
      "unrelated.xhtml": { status: "done", targetXhtml: "unused" },
    };

    expect(getEpubExportChapterSnapshot(book, states, mode, "ja")).toEqual({
      "chapter.xhtml": { status: "done", content: chapter },
      "nav.xhtml": { status: "done", content: nav },
      "toc.ncx": { status: "done", content: toc },
    });
  }
);

test("excludes stale translations and drafts while preserving progress", () => {
  const states = {
    "chapter.xhtml": { status: "busy", targetXhtml: "partial" },
    "nav.xhtml": { status: "done", targetLang: "en", targetXhtml: "old" },
  };

  expect(getEpubExportChapterSnapshot(book, states, "target", "ja")).toEqual({
    "chapter.xhtml": { status: "busy", content: "" },
    "nav.xhtml": { status: "idle", content: "" },
    "toc.ncx": { status: "idle", content: "" },
  });
});

test("accepts a spine with explicit navigation paths and no language filter", () => {
  const snapshot = getEpubExportChapterSnapshot(
    book.spineItems,
    {
      "chapter.xhtml": { status: "done", targetLang: "ja", targetHtml: "text" },
      "nav.xhtml": { status: "done", bilingualHtml: "other mode" },
    },
    "target",
    "",
    book.navItemHref,
    book.ncxItemHref
  );
  expect(snapshot).toEqual({
    "chapter.xhtml": { status: "done", content: "text" },
    "nav.xhtml": { status: "done", content: "" },
    "toc.ncx": { status: "idle", content: "" },
  });
});
