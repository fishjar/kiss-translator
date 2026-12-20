/**
 * @file syncStatusFormat.js
 * @description 同步状态面板的本地化时间与时长格式化工具。
 * 统一将项目内部下划线语言码（如 zh_TW）归一化为 BCP 47 标签（zh-TW），
 * 并对异常环境或测试 mock 缺失 language 的情况做安全回退。
 */

/**
 * 将项目 UI 语言标识转为合法的 BCP 47 locale 标签。
 * @param {string|undefined} uiLang
 * @returns {string|undefined}
 */
export const toBcp47Locale = (uiLang) => {
  if (!uiLang || typeof uiLang !== "string") return undefined;
  const trimmed = uiLang.trim();
  return trimmed ? trimmed.replace(/_/g, "-") : undefined;
};

/**
 * 格式化绝对时间戳（本地时区、精确到秒）。
 * 0、负数或无效值统一返回 emptyLabel，避免出现 1970 年误导文案。
 *
 * @param {number} timestamp
 * @param {string|undefined} uiLang
 * @param {string} emptyLabel
 * @returns {string}
 */
export const formatSyncTimestamp = (timestamp, uiLang, emptyLabel) => {
  if (
    typeof timestamp !== "number" ||
    !Number.isFinite(timestamp) ||
    timestamp <= 0
  ) {
    return emptyLabel;
  }

  const locale = toBcp47Locale(uiLang);
  const date = new Date(timestamp);
  const options = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  };

  try {
    return new Intl.DateTimeFormat(locale, options).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(date);
  }
};

const formatUnitValue = (value, unit, locale) => {
  try {
    return new Intl.NumberFormat(locale, {
      style: "unit",
      unit,
      unitDisplay: "short",
    }).format(value);
  } catch {
    return `${value} ${unit}`;
  }
};

const joinUnitParts = (parts, locale) => {
  if (parts.length <= 1) return parts[0] || "";
  try {
    return new Intl.ListFormat(locale, {
      style: "narrow",
      type: "unit",
    }).format(parts);
  } catch {
    return parts.join(" ");
  }
};

/**
 * 将毫秒差值格式化为至多两个主单位的易读时长（适配 9 种语言复数与语序）。
 * @param {number} absDiffMs
 * @param {string|undefined} uiLang
 * @param {Function} i18n
 * @returns {string}
 */
export const formatSyncDuration = (absDiffMs, uiLang, i18n) => {
  if (
    typeof absDiffMs !== "number" ||
    !Number.isFinite(absDiffMs) ||
    absDiffMs < 1000
  ) {
    return i18n("sync_status_diff_moments");
  }

  const locale = toBcp47Locale(uiLang);
  const totalSeconds = Math.floor(absDiffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) {
    parts.push(formatUnitValue(days, "day", locale));
    if (hours > 0) parts.push(formatUnitValue(hours, "hour", locale));
  } else if (hours > 0) {
    parts.push(formatUnitValue(hours, "hour", locale));
    if (minutes > 0) parts.push(formatUnitValue(minutes, "minute", locale));
  } else if (minutes > 0) {
    parts.push(formatUnitValue(minutes, "minute", locale));
    if (seconds > 0 && minutes < 10) {
      parts.push(formatUnitValue(seconds, "second", locale));
    }
  } else {
    parts.push(formatUnitValue(seconds, "second", locale));
  }

  return joinUnitParts(parts, locale);
};
