/**
 * @file rules.js
 * @description 翻译规则引擎。提供选择器的继承与差分算法（如支持加减号追加/剔除选择器）、三级优先级规则合并（个人规则 > 订阅规则 > 全局规则）以及规则保存。
 */

import { isMatch } from "./utils";
import { GLOBAL_KEY, DEFAULT_RULE, GLOBLA_RULE, STOKEY_RULES } from "../config";
import { loadOrFetchSubRules } from "./subRules";
import { getRulesWithDefault, saveEdit, getDisabledSubRules } from "./storage";
import { trySyncRules } from "./sync";
import { logger } from "./log";
import { splitSelectorList } from "./selectorList";
import { normalizeSiteAutoTranslateOverrides } from "./ruleValidation";
import { exactSitePattern, getDomainOptions, getHttpSite } from "./url";

export { checkRules } from "./ruleValidation";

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
// A structured hostname rule may include an explicit effective port. Keep
// legacy portless hostname rules valid, and use this same matcher for startup
// exceptions rather than interpreting their domain strings as URL globs.
const parseHostScope = (pattern) => {
  if (!pattern.startsWith("hostname:")) return null;
  const match =
    /^((?:\*\.)*)(\[[\da-f:.]+\]|[^*:/?#@\s\\,]+)(?::(\d+|\*))?$/i.exec(
      pattern.slice("hostname:".length)
    );
  if (!match) return null;
  const [, prefix, host, port] = match;
  if (
    port &&
    port !== "*" &&
    (Number(port) > 65535 || String(Number(port)) !== port)
  )
    return null;
  return { host: host.toLowerCase(), depth: prefix.length / 2, port };
};

export const matchesRulePattern = (href, pattern) => {
  if (pattern.startsWith("hostname:")) {
    const scope = parseHostScope(pattern);
    const site = getHttpSite(href);
    if (!scope || !site) return false;
    if (scope.port && scope.port !== "*" && scope.port !== site.port)
      return false;
    if (!scope.depth) return scope.host === site.host;
    if (site.host === scope.host) return scope.depth === 1;
    return (
      site.host.endsWith(`.${scope.host}`) &&
      site.host.split(".").length - scope.host.split(".").length >= scope.depth
    );
  }
  return pattern.split(/\n|,/).some((p) => isMatch(href, p.trim()));
};

export const hostnamePattern = (href) => {
  const site = getHttpSite(href);
  if (!site) throw new Error("unsupported-page");
  return `hostname:${site.host}`;
};

const canonicalExactScope = (pattern) => {
  const scope = typeof pattern === "string" && parseHostScope(pattern);
  return scope && !scope.depth && scope.port && scope.port !== "*"
    ? `hostname:${scope.host}:${scope.port}`
    : "";
};

const exactPersonalRule = (rules, pattern) =>
  pattern &&
  rules.find(
    (rule) =>
      rule.enabled !== false && canonicalExactScope(rule.pattern) === pattern
  );

// Earlier revisions stored bare domain/wildcard/port scopes. Interpret these
// through the shared structured matcher without changing normal legacy rules.
const exceptionScope = (pattern) =>
  pattern.startsWith("hostname:") ? pattern : `hostname:${pattern}`;

const exceptionSpecificity = (pattern) => {
  const scope = parseHostScope(exceptionScope(pattern));
  if (!scope) return [0, 0, 0, 0];
  return [
    Number(!scope.depth),
    scope.host.split(".").length,
    scope.depth,
    Number(Boolean(scope.port && scope.port !== "*")),
  ];
};

const compareExceptions = (a, b) => {
  const left = exceptionSpecificity(a.pattern);
  const right = exceptionSpecificity(b.pattern);
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return right[i] - left[i];
  }
  // Equivalent legacy representations: prefer the canonical scoped form.
  return (
    Number(b.pattern.startsWith("hostname:")) -
      Number(a.pattern.startsWith("hostname:")) ||
    a.pattern.localeCompare(b.pattern)
  );
};

const matchingStartupException = (href, overrides) =>
  normalizeSiteAutoTranslateOverrides(overrides)
    .filter(({ pattern }) => {
      if (typeof href === "string" && href.startsWith("file:"))
        return getDomainOptions(href).includes(pattern);
      return matchesRulePattern(href, exceptionScope(pattern));
    })
    .sort(compareExceptions)[0];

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
  const storedGlobal = {
    ...GLOBLA_RULE,
    ...(personalRules.find((r) => r.pattern === GLOBAL_KEY) || {}),
  };
  const { siteAutoTranslateOverrides, ...globalRule } = storedGlobal;
  const exact = exactPersonalRule(personalRules, exactSitePattern(href));
  const startupOverride = matchingStartupException(
    href,
    siteAutoTranslateOverrides
  );
  // Only the startup field is overridden; regular rule ordering and all
  // inherited selector/service/style fields stay untouched.
  const applyStartupOverride = (rule) => {
    const transOpen = ["true", "false"].includes(exact?.transOpen)
      ? exact.transOpen
      : startupOverride?.transOpen;
    return transOpen ? { ...rule, transOpen } : rule;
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
  const rawSubRule =
    candidate && !disabledPatterns.includes(candidate.pattern)
      ? candidate
      : null;
  // 订阅规则在进入合并前剔除已停用的旧脚本字段（涵盖旧缓存），避免阻断个人规则翻译
  const matchedSubRule = rawSubRule
    ? (({ transStartHook, transEndHook, injectJs, ...rest }) => rest)(
        rawSubRule
      )
    : null;

  // Apply global, subscribed and personal rules in increasing priority.
  const inherited = mergeRules(globalRule, matchedSubRule);
  const finalRule = applyStartupOverride(
    mergeRules(inherited, matchedPersonalRule)
  );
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
        ? applyStartupOverride(mergeRules(inherited, activePersonalRule))
        : null,
    personal: matchedPersonalRule || null,
    subscription: matchedSubRule,
    global: storedGlobal,
    site: matchedPersonalRule || null,
  };
};

export const resolveRuleContext = async (
  href,
  { injectRules, subrulesList = [] } = {},
  sitePattern,
  personalRules = undefined
) => {
  personalRules ??= await getRulesWithDefault();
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

// A popup toggle always targets one exact host and effective port. Update
// an existing exact personal rule in place; otherwise change only the visible
// startup exception in the shared rules snapshot.
export const applySiteAutoTranslate = (
  rules,
  { pattern, siteAutoTranslate }
) => {
  pattern = canonicalExactScope(pattern);
  if (!pattern || typeof siteAutoTranslate !== "boolean")
    throw new Error("Invalid site");
  const exact = exactPersonalRule(rules, pattern);
  const storedGlobal = rules.find((rule) => rule.pattern === GLOBAL_KEY);
  const overrides = normalizeSiteAutoTranslateOverrides(
    storedGlobal?.siteAutoTranslateOverrides
  ).filter(
    (entry) => canonicalExactScope(exceptionScope(entry.pattern)) !== pattern
  );
  const globalRule = { ...(storedGlobal || GLOBLA_RULE) };
  if (!exact) overrides.push({ pattern, transOpen: String(siteAutoTranslate) });
  if (overrides.length) globalRule.siteAutoTranslateOverrides = overrides;
  else delete globalRule.siteAutoTranslateOverrides;
  const updated = rules.map((rule) => {
    if (rule === storedGlobal) return globalRule;
    if (rule === exact)
      return { ...rule, transOpen: String(siteAutoTranslate) };
    return rule;
  });
  return storedGlobal || exact ? updated : [...updated, globalRule];
};

/** Apply a popup edit without mutating either the request or stored rules. */
const applySavedRule = (rules, curRule) => {
  if (typeof curRule.siteAutoTranslate === "boolean")
    return applySiteAutoTranslate(rules, curRule);
  const index = rules.findIndex(
    (item) =>
      item.pattern !== GLOBAL_KEY &&
      (item.pattern === curRule.pattern ||
        (item.pattern.startsWith("hostname:")
          ? (canonicalExactScope(item.pattern) &&
              canonicalExactScope(item.pattern) ===
                canonicalExactScope(`hostname:${curRule.pattern}`)) ||
            (!parseHostScope(item.pattern)?.port &&
              matchesRulePattern(`https://${curRule.pattern}`, item.pattern))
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
    newRule[key] =
      !mergedRule[key] || mergedRule[key] === globalRule[key]
        ? DEFAULT_RULE[key]
        : mergedRule[key];
  });

  // 临时翻译当前页或保存样式不应覆盖已设置的站点启动方式。
  if (curRule.preserveSiteAuto)
    newRule.transOpen = rule?.transOpen ?? GLOBAL_KEY;
  return [newRule, ...remaining];
};

/** Persist the edit and its metadata before starting synchronization. */
export const saveRule = async (curRule) => {
  const result = await saveEdit(STOKEY_RULES, (rules) =>
    applySavedRule(rules, curRule)
  );
  trySyncRules();
  return result;
};
