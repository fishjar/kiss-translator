import { OPT_LANGS_FROM, OPT_LANGS_TO } from "../config/api";
import {
  GLOBAL_KEY,
  GLOBLA_RULE,
  OPT_SPLIT_PARAGRAPH_ALL,
  OPT_HIGHLIGHT_WORDS_ALL,
} from "../config/rules";
import { matchValue, type } from "./utils";

// 校验图片最小宽高：保留正有限数值（兼容表单数字字符串），无效或继承时回退默认值
const normalizeImageMinSize = (value, isGlobal, globalDefault) => {
  if (value === GLOBAL_KEY) {
    return isGlobal ? globalDefault : GLOBAL_KEY;
  }
  if (
    typeof value === "number" ||
    (typeof value === "string" && value.trim() !== "")
  ) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) {
      return num;
    }
  }
  return isGlobal ? globalDefault : GLOBAL_KEY;
};

// 站点启动例外随全局个人规则同步，但不属于普通规则匹配字段。
export const normalizeSiteAutoTranslateOverrides = (overrides) => {
  if (!Array.isArray(overrides)) return [];
  const seen = new Set();
  return overrides.flatMap((entry) => {
    const pattern =
      typeof entry?.pattern === "string" ? entry.pattern.trim() : "";
    if (
      !pattern ||
      pattern === GLOBAL_KEY ||
      seen.has(pattern) ||
      !["true", "false"].includes(entry?.transOpen)
    )
      return [];
    seen.add(pattern);
    return [{ pattern, transOpen: entry.transOpen }];
  });
};

/**
 * Normalize personal and subscribed rules. Only the subscription loader
 * filters out global patterns and legacy script fields.
 * @param {Array<Object>|string} rules Rule list or its JSON representation.
 * @returns {Array<Object>} The first valid rule for each trimmed pattern.
 * @throws {SyntaxError} For malformed JSON.
 * @throws {Error} For non-array data.
 */
export const checkRules = (rules) => {
  // 如果是 JSON 字符串，先尝试解析为 JavaScript 对象
  if (type(rules) === "string") {
    rules = JSON.parse(rules);
  }
  // 必须是数组格式
  if (type(rules) !== "array") {
    throw new Error("data error");
  }

  const fromLangs = OPT_LANGS_FROM.map((item) => item[0]);
  const toLangs = OPT_LANGS_TO.map((item) => item[0]);
  const patternSet = new Set();

  // 过滤并映射规则列表
  rules = rules
    .filter((rule) => type(rule) === "object") // 过滤出有效的规则对象
    .filter(({ pattern }) => {
      // 过滤掉没有 pattern 或 pattern 重复的规则
      if (type(pattern) !== "string" || patternSet.has(pattern.trim())) {
        return false;
      }
      patternSet.add(pattern.trim());
      return true;
    })
    .map(
      ({
        pattern,
        enabled,
        selector,
        keepSelector,
        blockSelector,
        rootsSelector,
        ignoreSelector,
        terms,
        aiTerms,
        termsList,
        termsStyle,
        highlightStyle,
        textExtStyle,
        selectStyle,
        parentStyle,
        grandStyle,
        injectJs,
        injectCss,
        apiSlug,
        fromLang,
        toLang,
        textStyle,
        wrapOriginal,
        originalTextStyle,
        transOpen,
        siteAutoTranslateOverrides,
        transOnly,
        transOnlyRevert,
        transOnlyRevertDelay,
        transOrder,
        autoScan,
        hasRichText,
        hasShadowroot,
        scanAll,
        isPlainText,
        transTag,
        transTitle,
        transStartHook,
        transEndHook,
        // transRemoveHook,
        splitParagraph,
        splitLength,
        highlightWords,
        imageTransOpen,
        imageSelector,
        imageIgnoreSelector,
        imageMinWidth,
        imageMinHeight,
      }) => ({
        // 确保字段类型及取值的合法性，不合法或空值时回退到默认占位符或空值
        pattern: pattern.trim(),
        enabled: type(enabled) === "boolean" ? enabled : true,
        selector: type(selector) === "string" ? selector : "",
        keepSelector: type(keepSelector) === "string" ? keepSelector : "",
        blockSelector: type(blockSelector) === "string" ? blockSelector : "",
        rootsSelector: type(rootsSelector) === "string" ? rootsSelector : "",
        ignoreSelector: type(ignoreSelector) === "string" ? ignoreSelector : "",
        terms: type(terms) === "string" ? terms : "",
        aiTerms: type(aiTerms) === "string" ? aiTerms : "",
        termsList: Array.isArray(termsList)
          ? [...new Set(termsList.filter((id) => typeof id === "string"))]
          : [],
        termsStyle: type(termsStyle) === "string" ? termsStyle : "",
        highlightStyle: type(highlightStyle) === "string" ? highlightStyle : "",
        textExtStyle: type(textExtStyle) === "string" ? textExtStyle : "",
        selectStyle: type(selectStyle) === "string" ? selectStyle : "",
        parentStyle: type(parentStyle) === "string" ? parentStyle : "",
        grandStyle: type(grandStyle) === "string" ? grandStyle : "",
        injectJs: type(injectJs) === "string" ? injectJs : "",
        injectCss: type(injectCss) === "string" ? injectCss : "",
        apiSlug:
          type(apiSlug) === "string" && apiSlug.trim() !== ""
            ? apiSlug.trim()
            : GLOBAL_KEY,
        fromLang: matchValue([GLOBAL_KEY, ...fromLangs], fromLang),
        toLang: matchValue([GLOBAL_KEY, ...toLangs], toLang),
        textStyle:
          type(textStyle) === "string" && textStyle.trim() !== ""
            ? textStyle.trim()
            : GLOBAL_KEY,
        wrapOriginal: matchValue(
          [GLOBAL_KEY, "true", "false"],
          [GLOBAL_KEY, "true", "false"].includes(wrapOriginal)
            ? wrapOriginal
            : pattern.trim() === GLOBAL_KEY
              ? GLOBLA_RULE.wrapOriginal
              : GLOBAL_KEY
        ),
        originalTextStyle:
          type(originalTextStyle) === "string" &&
          originalTextStyle.trim() !== ""
            ? originalTextStyle.trim()
            : pattern.trim() === GLOBAL_KEY
              ? GLOBLA_RULE.originalTextStyle
              : GLOBAL_KEY,
        transOpen: matchValue([GLOBAL_KEY, "true", "false"], transOpen),
        ...(pattern.trim() === GLOBAL_KEY &&
        Array.isArray(siteAutoTranslateOverrides)
          ? {
              siteAutoTranslateOverrides: normalizeSiteAutoTranslateOverrides(
                siteAutoTranslateOverrides
              ),
            }
          : {}),
        transOnly: matchValue([GLOBAL_KEY, "true", "false"], transOnly),
        transOnlyRevert: matchValue(
          [GLOBAL_KEY, "true", "false"],
          transOnlyRevert
        ),
        transOnlyRevertDelay:
          type(transOnlyRevertDelay) === "string" &&
          !isNaN(parseFloat(transOnlyRevertDelay))
            ? transOnlyRevertDelay
            : GLOBAL_KEY,
        transOrder: matchValue(
          [GLOBAL_KEY, "original-first", "translation-first"],
          transOrder
        ),
        autoScan: matchValue([GLOBAL_KEY, "true", "false"], autoScan),
        hasRichText: matchValue([GLOBAL_KEY, "true", "false"], hasRichText),
        hasShadowroot: matchValue([GLOBAL_KEY, "true", "false"], hasShadowroot),
        scanAll: matchValue([GLOBAL_KEY, "true", "false"], scanAll),
        isPlainText: matchValue([GLOBAL_KEY, "true", "false"], isPlainText),
        transTag: matchValue([GLOBAL_KEY, "span", "font"], transTag),
        transTitle: matchValue([GLOBAL_KEY, "true", "false"], transTitle),
        transStartHook: type(transStartHook) === "string" ? transStartHook : "",
        transEndHook: type(transEndHook) === "string" ? transEndHook : "",
        splitParagraph: matchValue(
          [GLOBAL_KEY, ...OPT_SPLIT_PARAGRAPH_ALL],
          splitParagraph
        ),
        splitLength: Number.isInteger(splitLength) ? splitLength : 0,
        highlightWords: matchValue(
          [GLOBAL_KEY, ...OPT_HIGHLIGHT_WORDS_ALL],
          highlightWords
        ),
        imageTransOpen:
          pattern.trim() === GLOBAL_KEY
            ? ["true", "false"].includes(imageTransOpen)
              ? imageTransOpen
              : GLOBLA_RULE.imageTransOpen
            : matchValue([GLOBAL_KEY, "true", "false"], imageTransOpen),
        imageSelector:
          type(imageSelector) === "string"
            ? imageSelector
            : pattern.trim() === GLOBAL_KEY
              ? GLOBLA_RULE.imageSelector
              : "",
        imageIgnoreSelector:
          type(imageIgnoreSelector) === "string"
            ? imageIgnoreSelector
            : pattern.trim() === GLOBAL_KEY
              ? GLOBLA_RULE.imageIgnoreSelector
              : "",
        imageMinWidth: normalizeImageMinSize(
          imageMinWidth,
          pattern.trim() === GLOBAL_KEY,
          GLOBLA_RULE.imageMinWidth
        ),
        imageMinHeight: normalizeImageMinSize(
          imageMinHeight,
          pattern.trim() === GLOBAL_KEY,
          GLOBLA_RULE.imageMinHeight
        ),
      })
    );

  return rules;
};
