// 纯方括号字幕通常是音乐、笑声等声音说明；可选的 `>>` 是 YouTube 的说话人切换前缀。
const NON_SPEECH_SEGMENT_RE = /^(?:>>\s*)?(?:\[[^\]\r\n]+\]\s*)+$/u;
// YouTube 自动字幕常用 `[ __ ]`、`[__]` 或 `[***]` 遮蔽脏话，它们是实际语音词而非声音说明。
// 要求星号至少连续两个，避免把 `[*]` 脚注误判为脏话占位符。
export const CENSORED_PLACEHOLDER_RE = /\[[^\S\r\n]*(?:_+|\*{2,})[^\S\r\n]*\]/u;
const CENSORED_BRACKET_CONTENT_RE = /^(?:_+|\*{2,})$/u;
// 将完整占位符（含紧贴的标点或引号，如 `[ __ ],`、`"[ __ ]!"`）保留为单个词 token，
// 防止按空白切词时把 `[ __ ]` 拆成 `[`、`__`、`]`。
const SUBTITLE_WORD_TOKEN_RE =
  /(?:\[[^\S\r\n]*(?:_+|\*{2,})[^\S\r\n]*\]|\S)+/gu;

/**
 * 判断方括号内部内容是否属于被遮蔽的脏话占位符（如 `__`、`_`、`***`）。
 * 拒绝包含换行符的内容，避免误匹配跨行残缺括号。
 *
 * @param {string} [content=""] 方括号内部文本。
 * @returns {boolean} 是否为脏话占位符内容。
 */
export function isCensoredBracketContent(content = "") {
  const raw = String(content);
  return !/[\r\n]/.test(raw) && CENSORED_BRACKET_CONTENT_RE.test(raw.trim());
}

/**
 * 按空白拆分字幕文本，同时将脏话占位符（及其紧贴的标点/引号）视作单个不可拆分词 token。
 *
 * @param {string} [text=""] 待拆分的字幕文本。
 * @returns {Array<string>} 词 token 列表。
 */
export function splitSubtitleWords(text = "") {
  return String(text).match(SUBTITLE_WORD_TOKEN_RE) || [];
}

/**
 * 判断单个字幕片段是否完全由非语音说明组成。
 * 只匹配整个片段，避免误删 `Use [React] in this project` 一类正常对白，
 * 同时保留纯脏话占位符片段（含 `>> [ __ ]`、`[Music] [ __ ]` 等混合形式）。
 *
 * @param {string} [text=""] 待判断的字幕片段。
 * @returns {boolean} 是否为纯非语音片段。
 */
export function isNonSpeechSegment(text = "") {
  const trimmed = String(text).trim();
  return (
    NON_SPEECH_SEGMENT_RE.test(trimmed) &&
    !CENSORED_PLACEHOLDER_RE.test(trimmed)
  );
}
