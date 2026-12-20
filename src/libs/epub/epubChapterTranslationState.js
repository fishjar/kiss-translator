export function finishEpubChapterTranslation(
  states,
  path,
  { result, targetLang, stored }
) {
  const chapter = states[path];
  if (chapter?.status !== "busy") return states;

  // A preview may contain both HTML and export XHTML. Only the source
  // survives an interrupted trial, even if other chapters are complete.
  if (!result) {
    return {
      ...states,
      [path]: { status: "idle", sourceHtml: chapter.sourceHtml || "" },
    };
  }

  const translation = stored
    ? { stored: true }
    : {
        sourceHtml: result.sourceHtml,
        targetHtml: result.targetHtml,
        bilingualHtml: result.bilingualHtml,
        targetXhtml: result.targetXhtml || result.targetHtml,
        bilingualXhtml: result.bilingualXhtml || result.bilingualHtml,
      };
  return {
    ...states,
    [path]: { status: "done", targetLang, ...translation },
  };
}
