import { normalizePhrase } from "../libs/utils.js";

// 非 CJK 字幕词元字符类（与 wordHover.js 的分词规则共享单一真源），保留组合音标 \p{M}
export const SUBTITLE_WORD_CHAR =
  "(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}])\\p{L}\\p{M}*";

// 仅剥离首尾标点与符号，避免误剥 NFD 组合重音符或阿拉伯语发音符号（\p{M}）
const SUBTITLE_PHRASE_EDGE_PUNCT_RE = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;
const SUBTITLE_PHRASE_TOKEN_RE = new RegExp(
  `^(?:${SUBTITLE_WORD_CHAR})+(?:['’-](?:${SUBTITLE_WORD_CHAR})+)*$`,
  "u"
);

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

export function isValidSubtitlePhrase(str) {
  if (typeof str !== "string") return false;
  const normalized = normalizePhrase(str);
  if (!normalized || normalized.length > 100) return false;
  const tokens = normalized.split(" ");
  if (tokens.length < 2 || tokens.length > 8) return false;
  return tokens.every((token) => SUBTITLE_PHRASE_TOKEN_RE.test(token));
}

// 校验非 CJK 多语种单词或短语（1~8 个词元、长度不超过 100），供生词本 CSV/TXT 导入与字幕收藏复用同一规则
export function isValidSubtitleWordOrPhrase(str) {
  if (typeof str !== "string") return false;
  const normalized = normalizePhrase(str);
  if (!normalized || normalized.length > 100) return false;
  const tokens = normalized.split(" ");
  if (tokens.length < 1 || tokens.length > 8) return false;
  return tokens.every((token) => SUBTITLE_PHRASE_TOKEN_RE.test(token));
}

export function extractSubtitlePhrase(rawText) {
  const cleaned = normalizePhrase(rawText)
    .replace(SUBTITLE_PHRASE_EDGE_PUNCT_RE, "")
    .trim();
  return isValidSubtitlePhrase(cleaned) ? cleaned : "";
}
