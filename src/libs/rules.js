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

const SITE_RULE_PATTERN =
  /^:\/\/(\[[\da-f:.]+\]|[^/:?#@\\\s]+)(?::(\d+|\*))?\/$/i;

const matchesSingleRulePattern = (href, pattern) => {
  const site = pattern.match(SITE_RULE_PATTERN);
  if (!site) return isMatch(href, pattern);

  try {
    const url = new URL(href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;

    const [, host, port] = site;
    // 只对主机名应用通配符，避免从路径、查询参数或用户信息中匹配站点。
    if (!isMatch(`://${url.hostname}/`, `://${host.toLowerCase()}/`)) {
      return false;
    }
    if (port === "*") return Boolean(url.port);
    const effectivePort =
      url.port || (url.protocol === "https:" ? "443" : "80");
    return !port || port === effectivePort;
  } catch {
    return false;
  }
};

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
  return pattern
    .split(/\n|,/)
    .some((p) => matchesSingleRulePattern(href, p.trim()));
};

export const hostnamePattern = (href) => {
  const url = new URL(href);
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname) {
    throw new Error("unsupported-page");
  }
  return `hostname:${url.hostname}`;
};

/**
 * 在给定的规则列表中，依据当前的 URL 匹配适合的规则
 * @param {Array<Object>} rules 待遍历的规则数组
 * @param {string} href 当前页面的完整 URL (如 location.href)
 * @returns {Object|undefined} 匹配到的首条规则，未匹配返回 undefined
 */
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

const LEGACY_HOST_RULE_PATTERN =
  /^(\[[\da-f:.]+\]|[^/:?#@\\\s]+)(?::(\d+|\*))?$/i;
const SCOPED_URL_RULE_PATTERN =
  /^(?:(?:https?:)?\/\/)?(\[[\da-f:.]+\]|[^/:?#@\\\s]+)(?::(\d+|\*))?\//i;

const doesPortCover = (existingPort, targetPort) => {
  if (!existingPort) return true;
  if (existingPort === "*") {
    return (
      targetPort === "*" ||
      Boolean(targetPort && targetPort !== "80" && targetPort !== "443")
    );
  }
  return targetPort === existingPort;
};

/**
 * 判断单条规则 pattern 是否覆盖整个新站点规则（协议、主机名、端口及所有路径）。
 * 含路径、协议、查询参数或用户信息限制的规则一律视为不覆盖，避免将窄规则高级配置扩散到更宽范围。
 */
const doesPatternCoverSiteRule = (existingPattern, targetSitePattern) => {
  const target = targetSitePattern.match(SITE_RULE_PATTERN);
  if (!target || !existingPattern || existingPattern === GLOBAL_KEY) {
    return false;
  }
  const targetHost = target[1].toLowerCase();
  const targetPort = target[2];

  if (existingPattern.startsWith("hostname:")) {
    const existingHost = existingPattern
      .slice("hostname:".length)
      .toLowerCase();
    return !targetHost.includes("*") && existingHost === targetHost;
  }

  return existingPattern.split(/\n|,/).some((rawPart) => {
    const part = rawPart.trim();
    if (!part) return false;

    const site = part.match(SITE_RULE_PATTERN);
    if (site) {
      const existingHost = site[1].toLowerCase();
      const existingPort = site[2];
      return (
        doesPortCover(existingPort, targetPort) &&
        isMatch(`://${targetHost}/`, `://${existingHost}/`)
      );
    }

    const legacyHost = part.match(LEGACY_HOST_RULE_PATTERN);
    if (!legacyHost) return false;
    // 旧裸域规则运行时按原始大小写匹配 URL，覆盖判定需沿用大小写敏感语义。
    const existingHost = legacyHost[1];
    const existingPort = legacyHost[2];
    // 旧格式按 URL 子串匹配，默认端口在 URL 中会被省略，只有显式非默认端口或无端口时才保证覆盖。
    if (existingPort) {
      if (existingPort === "80" || existingPort === "443") return false;
      if (!doesPortCover(existingPort, targetPort)) return false;
    }
    return isMatch(targetHost, existingHost);
  });
};

/**
 * 判断已有规则是否属于新站点规则范围内的更窄规则（如路径规则、子域 hostname/裸域/站点规则），
 * 用于在新建宽规则时保留这些窄规则的原有优先级。
 */
const isRuleNarrowerThanSiteRule = (sitePattern, existingPattern) => {
  const target = sitePattern.match(SITE_RULE_PATTERN);
  if (!target || !existingPattern || existingPattern === GLOBAL_KEY) {
    return false;
  }
  const targetHost = target[1].toLowerCase();
  const targetPort = target[2];

  if (existingPattern.startsWith("hostname:")) {
    const existingHost = existingPattern
      .slice("hostname:".length)
      .toLowerCase();
    return isMatch(`://${existingHost}/`, `://${targetHost}/`);
  }

  return existingPattern.split(/\n|,/).some((rawPart) => {
    const part = rawPart.trim();
    if (!part) return false;
    if (SITE_RULE_PATTERN.test(part)) {
      return doesPatternCoverSiteRule(sitePattern, part);
    }
    const scoped =
      part.match(SCOPED_URL_RULE_PATTERN) ||
      part.match(LEGACY_HOST_RULE_PATTERN);
    if (!scoped) return false;
    const existingHost = scoped[1];
    const existingPort = scoped[2];
    return (
      isMatch(`://${existingHost}/`, `://${targetHost}/`) &&
      (!existingPort || doesPortCover(targetPort, existingPort))
    );
  });
};

const getFallbackSiteHref = (pattern) => {
  const match = pattern.match(SITE_RULE_PATTERN);
  if (!match) return "";
  const [, host, port] = match;
  if (host.includes("*") || port === "*") return "";
  return `https://${host}${port ? `:${port}` : ""}/`;
};

/** Apply a popup edit without mutating either the request or stored rules. */
const applySavedRule = (rules, curRule) => {
  // 新格式以完整范围为键，保存时不会覆盖范围更宽的旧规则。
  const isSiteRule = SITE_RULE_PATTERN.test(curRule.pattern);
  const index = rules.findIndex(
    (item) =>
      item.pattern !== GLOBAL_KEY &&
      (item.pattern === curRule.pattern ||
        (!isSiteRule &&
          !SITE_RULE_PATTERN.test(item.pattern) &&
          (item.pattern.startsWith("hostname:")
            ? matchesRulePattern(`https://${curRule.pattern}`, item.pattern)
            : isMatch(curRule.pattern, item.pattern))))
  );

  const remaining = rules.filter((_, ruleIndex) => ruleIndex !== index);
  const rule = rules[index];
  const seedHref = curRule.href || getFallbackSiteHref(curRule.pattern);

  // 对新站点规则定位第一条覆盖整个新范围的启用规则（或全局规则）作为上界：
  // - 仅当存在覆盖整个新范围的旧个人规则时，才继承其高级配置与选择器补丁；
  // - 若上界之前存在更窄的规则（如路径规则或子域规则），新宽规则插在这些窄规则之后以保留原优先级。
  let insertIndex = 0;
  let inheritedPersonal = null;
  if (isSiteRule) {
    const boundIndex = remaining.findIndex(
      (item) =>
        item.pattern === GLOBAL_KEY ||
        (item.enabled !== false &&
          doesPatternCoverSiteRule(item.pattern, curRule.pattern))
    );
    const upperBound = boundIndex >= 0 ? boundIndex : remaining.length;
    if (rule) {
      // 精确命中已有规则时原位更新；仅当它位于覆盖它的更宽规则之后时才提升至上界前。
      insertIndex = Math.min(index, upperBound);
    } else {
      if (boundIndex >= 0 && remaining[boundIndex].pattern !== GLOBAL_KEY) {
        inheritedPersonal = remaining[boundIndex];
      }
      let lastNarrowIndex = -1;
      for (let i = 0; i < upperBound; i += 1) {
        const item = remaining[i];
        if (item.enabled === false) continue;
        if (
          (seedHref && matchesRulePattern(seedHref, item.pattern)) ||
          isRuleNarrowerThanSiteRule(curRule.pattern, item.pattern)
        ) {
          lastNarrowIndex = i;
        }
      }
      insertIndex = lastNarrowIndex + 1;
    }
  }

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
    : inheritedPersonal
      ? {
          ...inheritedPersonal,
          ...curRule,
          pattern: curRule.pattern,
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

  return [
    ...remaining.slice(0, insertIndex),
    newRule,
    ...remaining.slice(insertIndex),
  ];
};

/** Persist the edit and its metadata before starting synchronization. */
export const saveRule = async (curRule) => {
  await saveEdit(STOKEY_RULES, (rules) => applySavedRule(rules, curRule));
  trySyncRules();
};
