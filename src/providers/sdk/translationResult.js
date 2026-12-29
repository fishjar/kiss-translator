import { providerError } from "../capabilities";

export function itemIds(items) {
  if (!Array.isArray(items) || !items.length)
    throw providerError("INVALID_INPUT", "Translation items cannot be empty.");
  const ids = new Set();
  for (const item of items) {
    if (
      typeof item.id !== "string" ||
      !item.id ||
      typeof item.text !== "string" ||
      ids.has(item.id)
    ) {
      throw providerError(
        "INVALID_INPUT",
        "Each translation item requires a unique string ID and text."
      );
    }
    ids.add(item.id);
  }
  return ids;
}

const ITEM_HEADER = /\{\s*"id"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"text"\s*:\s*"/g;

// 已合法转义的序列保持不变，只补上裸引号、裸反斜杠和控制字符的转义。
const decodeLooseString = (body) =>
  JSON.parse(
    `"${body.replace(
      /\\(?:["\\/bfnrt]|u[\da-fA-F]{4})|["\\]|\p{Cc}/gu,
      (match) => (match.length > 1 ? match : JSON.stringify(match).slice(1, -1))
    )}"`
  );

/**
 * 模型常在较长译文里漏掉引号转义，或缺少、重复外层括号，使整批 JSON 无法解析。
 * 这里只按约定的 {"id","text"} 对象边界恢复；边界不明确时返回 null，不猜测内容。
 */
function recoverTranslationItems(raw) {
  const headers = Array.from(raw.matchAll(ITEM_HEADER));
  if (!headers.length) return null;
  const items = [];
  for (const [index, header] of headers.entries()) {
    const next = headers[index + 1];
    const chunk = raw.slice(header.index + header[0].length, next?.index);
    // 非末项之后只能是分隔符，末项之后只能是多余的右括号；出现其他内容时，匹配到的可能是译文里的 "}]。
    const body = chunk.match(
      next ? /^([\s\S]*)"\s*\}[\s,[\]]*$/ : /^([\s\S]*)"\s*\}[\s\]}]*$/
    )?.[1];
    // text 之后还有其他字段时，无法区分字段边界与译文中的引号。
    if (body === undefined || /"\s*,\s*"[^"]*"\s*:/.test(body)) return null;
    // 末项译文里还有未闭合的 {，说明响应可能恰好在译文内的 "} 或 "}] 处被截断。
    if (!next && body.split("{").length > body.split("}").length) return null;
    items.push({
      id: decodeLooseString(header[1]),
      text: decodeLooseString(body),
    });
  }
  return items;
}

export function parseJsonResult(text, expected) {
  const raw = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    parsed = recoverTranslationItems(raw);
    if (!parsed) throw error;
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed.items || parsed.translations;
  return validateTranslationItems(list, expected);
}

export function validateTranslationItems(list, expected) {
  if (!Array.isArray(list))
    throw providerError("INVALID_RESPONSE", "Expected a translation array.");
  const found = new Map();
  for (const item of list) {
    if (
      !expected.has(item.id) ||
      found.has(item.id) ||
      typeof item.text !== "string" ||
      !item.text.trim()
    ) {
      throw providerError(
        "INVALID_RESPONSE",
        "Invalid, duplicate or unknown translation ID/text."
      );
    }
    found.set(item.id, item.text);
  }
  if (found.size !== expected.size)
    throw providerError("INCOMPLETE_RESPONSE", "Missing translation items.");
  // The ID set preserves request order even when the response is out of order.
  return { items: Array.from(expected, (id) => ({ id, text: found.get(id) })) };
}
