export function getEpubExportChapterSnapshot(
  epubBookOrSpine,
  chapterStates,
  mode,
  currentToLang,
  navItemHref,
  ncxItemHref
) {
  const book = Array.isArray(epubBookOrSpine)
    ? { spineItems: epubBookOrSpine }
    : epubBookOrSpine;
  const navHref = navItemHref || book?.navItemHref;
  const ncxHref = ncxItemHref || book?.ncxItemHref;

  // A translated NAV or NCX can invalidate the export even outside the spine.
  const paths = new Set(book?.spineItems.map(({ fullPath }) => fullPath));
  if (navHref) paths.add(navHref);
  if (ncxHref) paths.add(ncxHref);

  const snapshot = {};
  for (const path of paths) {
    const state = chapterStates?.[path];
    const isLangMatch =
      !state?.targetLang ||
      !currentToLang ||
      state.targetLang === currentToLang;
    const status = isLangMatch ? state?.status || "idle" : "idle";
    const content =
      status !== "done"
        ? ""
        : mode === "target"
          ? state.targetXhtml || state.targetHtml || ""
          : state.bilingualXhtml || state.bilingualHtml || "";
    snapshot[path] = { status, content };
  }
  return snapshot;
}
