export function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function resolvePlaceholderSettings(apiSetting) {
  return {
    placeholder: apiSetting?.placeholder || "{{ }}",
    placetag: apiSetting?.placetag,
    format: apiSetting?.placetagFormat || "compact",
  };
}

export function compilePlaceholderConfig({ placeholder, placetag, format }) {
  const [startDelimiter, endDelimiter] = placeholder.split(" ");
  // Older settings stored the selected tag in the first array slot.
  const tag = Array.isArray(placetag) ? placetag[0] : placetag;
  const tagName = typeof tag === "string" && tag ? tag : "i";

  let openRegex, closeRegex;
  if (format === "attribute") {
    openRegex = new RegExp(`<${tagName}\\s+i=(\\d+)>`, "gi");
    closeRegex = new RegExp(`<\\/${tagName}>`, "gi");
  } else {
    openRegex = new RegExp(`<${tagName}(\\d+)>`, "gi");
    closeRegex = new RegExp(`<\\/${tagName}(\\d+)>`, "gi");
  }

  // Only numeric placeholders use the configured delimiters. Tags match separately.
  const escapedStart = escapeRegex(startDelimiter);
  const escapedEnd = escapeRegex(endDelimiter);
  const placeholderRegex = new RegExp(`${escapedStart}\\d+${escapedEnd}`, "g");
  const tagRegex = new RegExp(`${openRegex.source}|${closeRegex.source}`, "gi");
  const tagGap = `(?:${tagRegex.source})*`;
  const splitPlaceholderRegex = new RegExp(
    [
      ...Array.from(startDelimiter, escapeRegex),
      `\\d(?:${tagGap}\\d)*`,
      ...Array.from(endDelimiter, escapeRegex),
    ].join(tagGap),
    "gi"
  );

  return {
    startDelimiter,
    endDelimiter,
    tagName,
    format,
    safeTag: "span",
    openRegex,
    closeRegex,
    placeholderRegex,
    tagRegex,
    splitPlaceholderRegex,
  };
}
