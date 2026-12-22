import { scrub } from "../libs/diagnostics/privacy";

export const HTTP_ERROR_SUMMARY_LIMIT = 256;
export const HTTP_ERROR_BODY_READ_LIMIT = 8192;

/**
 * 从上游 4xx 响应体中提取简短、脱敏后的错误摘要，供上层识别参数不支持或体积超限。
 */
export function extractHttpErrorSummary(body, secrets = []) {
  if (body == null) return "";
  let parsed = body;
  if (typeof body === "string") {
    const trimmed = body.trim();
    if (!trimmed) return "";
    // 跳过 HTML 网关错误页，避免把标签源码拼入错误消息。
    if (/^<!doctype\s+html\b|^<html\b/i.test(trimmed)) return "";
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = trimmed;
    }
  }
  const parts = [];
  if (typeof parsed === "string") {
    parts.push(parsed);
  } else if (parsed && typeof parsed === "object") {
    const err = parsed.error;
    if (typeof err === "string") {
      parts.push(err);
    } else if (err && typeof err === "object") {
      if (typeof err.message === "string") parts.push(err.message);
      if (
        typeof err.param === "string" &&
        !parts.join(" ").includes(err.param)
      ) {
        parts.push(`param=${err.param}`);
      }
      if (typeof err.code === "string" && !parts.join(" ").includes(err.code)) {
        parts.push(err.code);
      }
    }
    if (typeof parsed.message === "string" && !parts.length) {
      parts.push(parsed.message);
    }
    if (typeof parsed.detail === "string") {
      parts.push(parsed.detail);
    } else if (Array.isArray(parsed.detail)) {
      const detailText = parsed.detail
        .slice(0, 3)
        .map((item) => {
          if (typeof item === "string") return item;
          if (!item || typeof item !== "object") return "";
          const loc = Array.isArray(item.loc) ? item.loc.join(".") : "";
          const msg = typeof item.msg === "string" ? item.msg : "";
          return [loc, msg].filter(Boolean).join(": ");
        })
        .filter(Boolean)
        .join("; ");
      if (detailText) parts.push(detailText);
    }
  }
  const normalized = scrub(
    parts.join(" ").replace(/\s+/g, " ").trim(),
    secrets
  );
  if (!normalized) return "";
  return normalized.length > HTTP_ERROR_SUMMARY_LIMIT
    ? `${normalized.slice(0, HTTP_ERROR_SUMMARY_LIMIT - 3)}...`
    : normalized;
}
