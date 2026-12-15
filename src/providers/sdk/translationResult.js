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

export function parseJsonResult(text, expected) {
  const raw = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const parsed = JSON.parse(raw);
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
