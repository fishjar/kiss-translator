/**
 * @file rules.js
 * @description 翻译规则引擎。提供选择器的继承与差分算法（如支持加减号追加/剔除选择器）、三级优先级规则合并（个人规则 > 订阅规则 > 全局规则）以及规则数据的健全性清洗校验与保存。
 */

import { matchValue, type, isMatch } from "./utils";
import {
  GLOBAL_KEY,
  OPT_LANGS_FROM,
  OPT_LANGS_TO,
  DEFAULT_RULE,
  GLOBLA_RULE,
  STOKEY_RULES,
  OPT_SPLIT_PARAGRAPH_ALL,
  OPT_HIGHLIGHT_WORDS_ALL,
} from "../config";
import { loadOrFetchSubRules } from "./subRules";
import { getRulesWithDefault, saveEdit, getDisabledSubRules } from "./storage";
import { trySyncRules } from "./sync";
import { logger } from "./log";
import { splitSelectorList } from "./selectorList";

/**
 * 差分合并 CSS 选择器。
 * 支持用户使用 “+” 号前缀在默认/基准选择器上追加自定义选择器，
 * 以及使用 “-” 号前缀从基准选择器中剔除某些被误伤的默认选择器。
 * 若无前缀（非补丁模式），则认为完全覆盖基准选择器。
 * @param {string} defaultStr 默认/基准 CSS 选择器字符串（逗号分割）
 * @param {string} userStr 覆盖的 CSS 选择器字符串（逗号分割）
 * @returns {string} 合并后的最终 CSS 选择器字符串
 */
export function mergeSelectors(defaultStr, userStr) {
  if (!userStr || !userStr.trim()) {
    return defaultStr;
  }

  // Keep invalid legacy input intact for the existing runtime error handling.
  // Never silently change attribute values or nested selector arguments.
  let defaultList, userList;
  try {
    defaultList = splitSelectorList(defaultStr);
    userList = splitSelectorList(userStr);
  } catch (err) {
    logger.child("rules").warn("invalid selector list", err);
    return userStr;
  }

  // 判断是否属于追加/删除的补丁（Patch）模式（即列表中包含任意一个带 "+" 或 "-" 的项）
  const isPatchMode = userList.some(
    (s) => s.startsWith("+") || s.startsWith("-")
  );

  // 纯覆盖模式：直接去重并返回用户的选择器
  if (!isPatchMode) {
    return [...new Set(userList)].join(", ");
  }

  // 补丁差分模式
  let finalSet = new Set(defaultList);
  let currentMode = "add"; // 默认修饰动作为“添加”
  userList.forEach((item) => {
    let selector = item;

    if (item.startsWith("+")) {
      currentMode = "add";
      selector = item.slice(1).trim();
    } else if (item.startsWith("-")) {
      currentMode = "remove";
      selector = item.slice(1).trim();
    }

    if (!selector) return;

    if (currentMode === "remove") {
      finalSet.delete(selector); // 剔除选择器
    } else {
      finalSet.add(selector); // 追加选择器
    }
  });

  return [...finalSet].join(", ");
}

/**
 * 在给定的规则列表中，依据当前的 URL 匹配适合的规则
 * @param {Array<Object>} rules 待遍历的规则数组
 * @param {string} href 当前页面的完整 URL (如 location.href)
 * @returns {Object|undefined} 匹配到的首条规则，未匹配返回 undefined
 */
export const matchesRulePattern = (href, pattern) => {
  if (pattern.startsWith("hostname:")) {
    try {
      const url = new URL(href);
      return (
        ["http:", "https:"].includes(url.protocol) &&
        url.hostname === pattern.slice("hostname:".length).toLowerCase()
      );
    } catch {
      return false;
    }
  }
  return pattern.split(/\n|,/).some((p) => isMatch(href, p.trim()));
};

export const hostnamePattern = (href) => {
  const url = new URL(href);
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname) {
    throw new Error("unsupported-page");
  }
  return `hostname:${url.hostname}`;
};

export const findMatchingRule = (rules, href) => {
  return rules.find(
    (r) =>
      r.pattern !== GLOBAL_KEY &&
      r.enabled !== false &&
      matchesRulePattern(href, r.pattern)
  );
};

/**
 * 合并两条规则，高优先级（overrideRule）覆盖基准低优先级规则（baseRule）
 * 对于选择器字段（selector, keepSelector 等），会调用 mergeSelectors 进行智能继承/差分合并；
 * 对于枚举或普通字段，高优先级若为 `*` (GLOBAL_KEY) 或为空则继承低优先级，否则予以覆盖。
 * @param {Object} baseRule 基准低优先级规则
 * @param {Object} overrideRule 覆盖高优先级规则
 * @returns {Object} 合并后的最终规则
 */
export const mergeRules = (baseRule, overrideRule) => {
  if (!overrideRule) return { ...baseRule };
  if (!baseRule) return { ...overrideRule };

  const merged = { ...baseRule };
  // 1. 合并 CSS 选择器类型的属性，支持追加/剔除
  [
    "selector",
    "keepSelector",
    "blockSelector",
    "rootsSelector",
    "ignoreSelector",
    "imageSelector",
    "imageIgnoreSelector",
  ].forEach((key) => {
    merged[key] = mergeSelectors(baseRule[key] || "", overrideRule[key] || "");
  });

  // 2. 合并非空字符串类型的属性 (如自定义 JS/CSS/术语表样式)
  [
    "terms",
    "aiTerms",
    "termsStyle",
    "highlightStyle",
    "textExtStyle",
    "selectStyle",
    "parentStyle",
    "grandStyle",
    "injectJs",
    "injectCss",
    "transStartHook",
    "transEndHook",
    // "transRemoveHook",
  ].forEach((key) => {
    if (overrideRule[key]?.trim()) {
      merged[key] = overrideRule[key];
    }
  });

  // 3. 合并枚举类型的属性，若高优先级属性为星号 '*' 则继续继承，否则直接覆盖
  [
    "apiSlug",
    "fromLang",
    "toLang",
    "transOpen",
    "transOnly",
    "transOnlyRevert",
    "transOrder",
    "wrapOriginal",
    "autoScan",
    "hasRichText",
    "hasShadowroot",
    "scanAll",
    "isPlainText",
    "transTag",
    "transTitle",
    "splitParagraph",
    "highlightWords",
    "textStyle",
    "originalTextStyle",
    "imageTransOpen",
  ].forEach((key) => {
    if (overrideRule[key] && overrideRule[key] !== GLOBAL_KEY) {
      merged[key] = overrideRule[key];
    }
  });

  // 4. 合并数字数值类型属性
  [
    "splitLength",
    "transOnlyRevertDelay",
    "imageMinWidth",
    "imageMinHeight",
  ].forEach((key) => {
    if (overrideRule[key] && overrideRule[key] !== GLOBAL_KEY) {
      merged[key] = overrideRule[key];
    }
  });

  // 5. 覆盖 pattern (URL 匹配模板)
  if (overrideRule.pattern) {
    merged.pattern = overrideRule.pattern;
  }

  if (overrideRule.termsList || baseRule.termsList) {
    merged.termsList = [
      ...new Set([
        ...(overrideRule.termsList || []),
        ...(baseRule.termsList || []),
      ]),
    ];
  }
  return merged;
};

/** Resolve rule precedence without storage access or network requests. */
export const deriveRuleContext = (
  href,
  { personalRules, subRules = [], disabledPatterns = [] },
  sitePattern
) => {
  // Derive inheritance from one caller-owned storage snapshot.
  const globalRule = {
    ...GLOBLA_RULE,
    ...(personalRules.find((r) => r.pattern === GLOBAL_KEY) || {}),
  };
  // Find the active personal rule, excluding the global rule.
  // The visual editor can keep editing a renamed rule even when its new
  // pattern no longer matches the page used to select elements.
  const activePersonalRule = findMatchingRule(personalRules, href);
  const requestedPersonalRule = sitePattern
    ? personalRules.find((rule) => rule.pattern === sitePattern)
    : null;
  // Reload must recover from deletion, renaming or a change in precedence.
  // Keep an explicitly edited off-page rule, but never pin a shadowed rule.
  const matchedPersonalRule =
    requestedPersonalRule &&
    requestedPersonalRule.enabled !== false &&
    (!matchesRulePattern(href, requestedPersonalRule.pattern) ||
      requestedPersonalRule === activePersonalRule)
      ? requestedPersonalRule
      : activePersonalRule;

  const candidate = findMatchingRule(subRules, href);
  const matchedSubRule =
    candidate && !disabledPatterns.includes(candidate.pattern)
      ? candidate
      : null;

  // Apply global, subscribed and personal rules in increasing priority.
  const inherited = mergeRules(globalRule, matchedSubRule);
  const finalRule = mergeRules(inherited, matchedPersonalRule);
  finalRule.terminologySources = [
    matchedPersonalRule,
    matchedSubRule,
    globalRule,
  ]
    .filter(Boolean)
    .map(({ terms, aiTerms, termsList }) => ({ terms, aiTerms, termsList }));

  return {
    effective: finalRule,
    inherited,
    // Restore the page rule after previewing an off-page rule.
    pageEffective:
      matchedPersonalRule !== activePersonalRule
        ? mergeRules(inherited, activePersonalRule)
        : null,
    personal: matchedPersonalRule || null,
    subscription: matchedSubRule,
    global: globalRule,
    site: matchedPersonalRule || null,
  };
};

export const resolveRuleContext = async (
  href,
  { injectRules, subrulesList = [] } = {},
  sitePattern
) => {
  const personalRules = await getRulesWithDefault();
  let subRules = [];
  let disabledPatterns = [];
  if (injectRules) {
    try {
      const selectedSub = subrulesList.find((item) => item.selected);
      if (selectedSub?.url) {
        subRules = (await loadOrFetchSubRules(selectedSub.url)) || [];
        try {
          disabledPatterns = (await getDisabledSubRules(selectedSub.url)) || [];
        } catch (err) {
          logger.child("rules").info("getDisabledSubRules", err);
        }
      }
    } catch (err) {
      logger.child("rules").warn("load injectRules", err);
    }
  }

  return deriveRuleContext(
    href,
    { personalRules, subRules, disabledPatterns },
    sitePattern
  );
};

export const matchRule = async (href, setting) =>
  (await resolveRuleContext(href, setting)).effective;

/**
 * 检查、清洗并过滤规则列表数据。
 * 支持输入 JSON 字符串或数组，对所有字段进行格式规范化与去重。
 * @param {Array<Object>|string} rules 待校验的规则数组或 JSON 字符串
 * @returns {Array<Object>} 校验规范化后的规则数组
 * @throws {Error} 如果解析失败或数据格式不为数组，则抛出 "data error" 异常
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
      })
    );

  return rules;
};

/** Apply a popup edit without mutating either the request or stored rules. */
const applySavedRule = (rules, curRule) => {
  const index = rules.findIndex(
    (item) =>
      item.pattern !== GLOBAL_KEY &&
      (item.pattern === curRule.pattern ||
        (item.pattern.startsWith("hostname:")
          ? matchesRulePattern(`https://${curRule.pattern}`, item.pattern)
          : isMatch(curRule.pattern, item.pattern)))
  );

  const remaining = rules.filter((_, ruleIndex) => ruleIndex !== index);
  const rule = rules[index];
  const mergedRule = rule
    ? {
        ...rule,
        ...curRule,
        pattern: rule.pattern,
        selector: rule.selector,
        keepSelector: rule.keepSelector,
        blockSelector: rule.blockSelector,
        rootsSelector: rule.rootsSelector,
        ignoreSelector: rule.ignoreSelector,
      }
    : curRule;

  const newRule = {};
  // Compress values against the current global rule.
  const globalRule = {
    ...GLOBLA_RULE,
    ...(rules.find((r) => r.pattern === GLOBAL_KEY) || {}),
  };

  // Keep inherited values represented by their default placeholders.
  Object.keys(GLOBLA_RULE).forEach((key) => {
    // Keep an existing rule's own values for fields the edit does not include.
    if (rule && !(key in curRule) && key in rule) {
      newRule[key] = rule[key];
      return;
    }
    if (key === "isPlainText") {
      const value =
        mergedRule[key] === true || mergedRule[key] === "true"
          ? "true"
          : mergedRule[key] === false || mergedRule[key] === "false"
            ? "false"
            : DEFAULT_RULE[key];
      newRule[key] = value === globalRule[key] ? DEFAULT_RULE[key] : value;
      return;
    }
    // Arrays such as `termsList` are copies, so compare them by value.
    const sameAsGlobal = Array.isArray(mergedRule[key])
      ? Array.isArray(globalRule[key]) &&
        mergedRule[key].length === globalRule[key].length &&
        mergedRule[key].every((item, i) => item === globalRule[key][i])
      : mergedRule[key] === globalRule[key];
    newRule[key] =
      !mergedRule[key] || sameAsGlobal ? DEFAULT_RULE[key] : mergedRule[key];
  });

  return [newRule, ...remaining];
};

/** Persist the edit and its metadata before starting synchronization. */
export const saveRule = async (curRule) => {
  await saveEdit(STOKEY_RULES, (rules) => applySavedRule(rules, curRule));
  trySyncRules();
};
