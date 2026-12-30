import { isValidPhrase, normalizePhrase } from "../libs/utils.js";

const MAX_VOCAB_EXAMPLES = 5;

export function normalizeExample(example) {
  if (!example || typeof example !== "object") return null;
  const eng = typeof example.eng === "string" ? example.eng.trim() : "";
  if (!eng) return null;
  const chs = typeof example.chs === "string" ? example.chs.trim() : "";
  return { eng, chs };
}

export function mergeVocabularyExamples(...lists) {
  const merged = [];
  const indexByKey = new Map();

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const item = normalizeExample(raw);
      if (!item) continue;
      const key = item.eng.replace(/\s+/g, " ").toLowerCase();
      if (indexByKey.has(key)) {
        const idx = indexByKey.get(key);
        if (!merged[idx].chs && item.chs) {
          merged[idx] = { ...merged[idx], chs: item.chs };
        }
        continue;
      }
      if (merged.length >= MAX_VOCAB_EXAMPLES) continue;
      indexByKey.set(key, merged.length);
      merged.push(item);
    }
  }

  return merged;
}

export function sanitizeSubtitleTranslation(translation) {
  const text = String(translation || "").trim();
  if (!text || text === "..." || text === "[Translation failed]") {
    return "";
  }
  return text;
}

export function buildSubtitleExample(subtitleContext) {
  const eng = String(subtitleContext?.text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!eng) return null;
  const chs = sanitizeSubtitleTranslation(subtitleContext?.translation);
  return { eng, chs };
}

export function buildSubtitleSource(subtitleContext) {
  if (!subtitleContext || typeof subtitleContext !== "object") return undefined;
  const sentence = String(subtitleContext.text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1000);
  const url = String(subtitleContext.url || "").trim();
  if (!sentence && !url) return undefined;
  return {
    ...(sentence ? { sentence } : {}),
    ...(url ? { url } : {}),
  };
}

export function extractSubtitlePhrase(rawText) {
  const cleaned = normalizePhrase(rawText).replace(
    /^[^a-zA-Z]+|[^a-zA-Z]+$/g,
    ""
  );
  return isValidPhrase(cleaned) ? cleaned : "";
}
