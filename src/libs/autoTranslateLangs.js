/**
 * @file autoTranslateLangs.js
 * @description 按网页语言自动开启整页翻译的轻量判定模块。
 * 在未开启全局自动翻译且当前站点未显式关闭时，只读采样页面标题与少量可见正文，
 * 零 DOM 修改、零网络请求完成本地语言判定。
 */

import { detectPageLangFast, MAX_PAGE_DETECT_TEXT_LEN } from "./detectFast";
import { isSameTranslationLanguage, normalizeLanguageCode } from "./language";

const PAGE_SAMPLE_IGNORE_SELECTOR = [
  "script",
  "style",
  "template",
  "noscript",
  "svg",
  "canvas",
  "iframe",
  "input",
  "textarea",
  "select",
  "option",
  ".notranslate",
  "[translate='no']",
  "[hidden]",
  "[aria-hidden='true']",
].join(", ");

const normalizeLangList = (langs) =>
  Array.isArray(langs) ? langs.map(normalizeLanguageCode).filter(Boolean) : [];

function hasInlineDisplayNoneAncestor(el, stopNode) {
  for (
    let current = el;
    current && current !== stopNode;
    current = current.parentElement
  ) {
    if (current.style?.display === "none") return true;
  }
  return false;
}

/**
 * 判断当前页面规则与设置是否符合按语言自动翻译的前置条件（尚未采样 DOM）。
 * @param {Object} rule 合并后的页面规则（含 transOpenExplicit 标记）
 * @param {Object} setting 全局设置
 * @returns {boolean}
 */
export function canAutoTranslatePage(rule, setting) {
  if (!rule || rule.transOpen === "true" || rule.transOpenExplicit) {
    return false;
  }
  return normalizeLangList(setting?.autoTranslateLangs).length > 0;
}

/**
 * 只读采样文档标题与可见正文前段，用于快速判定页面主语言。
 * 不调用 getComputedStyle，不触发重排，不修改任何 DOM。
 * @param {Document} [doc=document] 目标文档
 * @param {number} [maxLength=MAX_PAGE_DETECT_TEXT_LEN] 最大采样字符数
 * @returns {string} 采样文本
 */
export function samplePageText(
  doc = document,
  maxLength = MAX_PAGE_DETECT_TEXT_LEN
) {
  if (!doc || maxLength <= 0) return "";

  const parts = [];
  let length = 0;
  const pushChunk = (raw) => {
    const text = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    if (!text) return false;
    const remaining = maxLength - length;
    if (remaining <= 0) return true;
    const chunk = text.length > remaining ? text.slice(0, remaining) : text;
    parts.push(chunk);
    length += chunk.length + 1;
    return length >= maxLength;
  };

  if (pushChunk(doc.title)) {
    return parts.join(" ");
  }

  if (!doc.body || typeof doc.createTreeWalker !== "function") {
    return parts.join(" ");
  }

  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue?.trim()) {
        return NodeFilter.FILTER_REJECT;
      }
      const parent = node.parentElement;
      if (
        hasInlineDisplayNoneAncestor(parent, doc.body) ||
        parent?.closest?.(PAGE_SAMPLE_IGNORE_SELECTOR)
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let node;
  while ((node = walker.nextNode())) {
    if (pushChunk(node.nodeValue)) break;
  }

  return parts.join(" ");
}

/**
 * 判断当前页面是否应按 autoTranslateLangs 配置自动开启整页翻译。
 * 优先级：黑名单（上游已拦截） > 站点显式规则（transOpenExplicit） >
 * 全局已开启（transOpen="true"） / skipLangs / 与目标语言相同 > autoTranslateLangs。
 * @param {Object} params
 * @param {Object} params.rule 合并后的页面规则（含 transOpenExplicit 标记）
 * @param {Object} params.setting 全局设置
 * @param {Document} [params.doc=document] 目标文档
 * @returns {Promise<boolean>} 是否自动开启翻译
 */
export async function shouldAutoTranslatePage({
  rule,
  setting,
  doc = document,
} = {}) {
  if (!canAutoTranslatePage(rule, setting)) {
    return false;
  }

  const autoLangs = normalizeLangList(setting?.autoTranslateLangs);
  const sample = samplePageText(doc);
  if (!sample) {
    return false;
  }

  const detectedLang = await detectPageLangFast(sample, {
    docLang: doc?.documentElement?.lang || "",
  });
  if (!detectedLang) {
    return false;
  }

  const skipLangs = normalizeLangList(setting?.skipLangs);
  if (skipLangs.includes(detectedLang)) {
    return false;
  }

  if (
    rule.toLang &&
    isSameTranslationLanguage(
      detectedLang,
      rule.toLang,
      setting?.translateVariants ?? true
    )
  ) {
    return false;
  }

  return autoLangs.includes(detectedLang);
}
