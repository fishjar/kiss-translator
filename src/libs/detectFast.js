/**
 * @file detectFast.js
 * @description 轻量本地语言检测模块，服务于划词翻译拦截与按语言自动整页翻译。
 * 仅依赖基础配置与浏览器原生 i18n API，不引入远程翻译 API 栈，全程零网络请求。
 */

import { browser } from "./browser";
import { logger } from "./log";
import { normalizeLanguageCode } from "./language";

const DETECT_CACHE_LIMIT = 100; // 检测结果缓存条数上限，防止长会话内存膨胀
const DETECT_TIMEOUT = 100; // 本地语言检测超时阈值 (ms)
const MAX_DETECT_TEXT_LEN = 300; // 划词快判参与检测的文本长度上限
export const MAX_PAGE_DETECT_TEXT_LEN = 500; // 整页语言快判样本长度上限
const detectCache = new Map();

// 字符集快判所需的正则
const RE_CJK = /[\u4e00-\u9fff]/g;
const RE_HIRAGANA = /[\u3040-\u309f]/g;
const RE_KATAKANA = /[\u30a0-\u30ff]/g;
const RE_HANGUL = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/g;
const RE_CYRILLIC = /[\u0400-\u04ff]/g;
const RE_GREEK = /[\u0370-\u03ff]/g;
const RE_LATIN = /[a-zA-Z]/g;

// 整页主语言判定阈值：整页样本含导航栏语言切换词（如英文页上的“中文”链接）、品牌英文名或
// 中文标题中偶发“の”，需要同时满足最小字符数与主导占比，避免单字误判。
const PAGE_DETECT_THRESHOLDS = {
  MIN_TOTAL_LETTERS: 4, // 有效字母/表意字符过少时不作字符集臆断
  MIN_KANA: 3, // 日文页面至少出现若干假名，过滤中文标题中的单个“の”
  MIN_JA_RATIO: 0.3, // 假名+汉字合计需占页面主体文字一定比例
  MIN_KANA_SHARE: 0.08, // 假名在假名+汉字中的最低占比，区分日文与夹杂个别假名的中文页
  MIN_HANGUL: 4,
  MIN_KO_RATIO: 0.25,
  MIN_EL: 6,
  MIN_EL_RATIO: 0.35,
  MIN_CJK: 4,
  MIN_ZH_RATIO: 0.2, // 兼容中英混排电商/技术页（如含 Apple/MacBook 品牌词的中文详情页）
  MIN_CYRILLIC: 6,
  MIN_CYRILLIC_RATIO: 0.35,
  MIN_LATIN_RATIO: 0.5,
};

// 区分简体/繁体中文的常用独有字形
const SIMP_CHARS = new Set(
  "国华门车东发风见机体为还这各个样时经长运边开来后别问应当设过对给现进们动两从远义学话谁网达问题单数业农产说认门".split(
    ""
  )
);
const TRAD_CHARS = new Set(
  "國華門車東發風見機體為還這各個樣時經長運邊開來後別問應當設過對給現進們動兩從遠義學話誰網達問題單數業農產說認門".split(
    ""
  )
);

function countScripts(text) {
  const count = (re) => (text.match(re) || []).length;
  const cjk = count(RE_CJK);
  const hiragana = count(RE_HIRAGANA);
  const katakana = count(RE_KATAKANA);
  const hangul = count(RE_HANGUL);
  const cyrillic = count(RE_CYRILLIC);
  const greek = count(RE_GREEK);
  const latin = count(RE_LATIN);
  return {
    cjk,
    hiragana,
    katakana,
    kana: hiragana + katakana,
    hangul,
    cyrillic,
    greek,
    latin,
    total: cjk + hiragana + katakana + hangul + cyrillic + greek + latin,
  };
}

/**
 * 基于字符集对文本进行快速的同步语言判断。
 * 零异步开销，适用于划词热路径的初步筛选。
 * @param {string} text 待检测文本
 * @returns {string} 语言代码 (zh-CN / zh-TW / ja / ko / ru / el / en / de / fr / es，无法确定时返回 "")
 */
export function quickDetectLang(text) {
  const { cjk, kana, hangul, cyrillic, greek, latin } = countScripts(text);

  // 日语文本必然夹杂假名
  if (kana > 0) return "ja";
  if (hangul > 0) return "ko";
  if (cyrillic > 0) return "ru";
  if (greek > 0) return "el";
  if (cjk > 0) return detectZhVariant(text);

  // 拉丁字符集区分英/德/法/西：依据变音字母与高频词计分
  return detectLatinVariant(text, latin) || "";
}

function detectZhVariant(text, docLang = "") {
  let trad = 0;
  let simp = 0;
  for (const ch of text) {
    if (TRAD_CHARS.has(ch)) trad++;
    else if (SIMP_CHARS.has(ch)) simp++;
  }
  if (trad !== simp) {
    return trad > simp ? "zh-TW" : "zh-CN";
  }
  const normalizedDocLang = normalizeLanguageCode(docLang);
  return normalizedDocLang === "zh-TW" ? "zh-TW" : "zh-CN";
}

function detectLatinVariant(text, latinCount) {
  if (!latinCount) return "";
  const lower = text.toLowerCase();
  const countWord = (re) => (lower.match(re) || []).length;
  const score = { en: 0, de: 0, fr: 0, es: 0 };

  score.en += countWord(/\b(the|and|is|of|to|in|that|it|you|for|with|on)\b/g);
  score.de +=
    countWord(/\b(der|die|das|und|ist|nicht|ein|eine|mit|auf|ich)\b/g) +
    countWord(/[äöüß]/g);
  score.fr +=
    countWord(/\b(le|la|les|de|des|et|un|une|est|que|pour)\b/g) +
    countWord(/[çœàâêîôûëïü]/g);
  score.es +=
    countWord(/\b(el|la|los|las|de|que|y|no|en|un|por|es)\b/g) +
    countWord(/[ñ¿¡]/g);

  let best = "";
  let bestScore = 0;
  for (const [lang, s] of Object.entries(score)) {
    if (s > bestScore) {
      best = lang;
      bestScore = s;
    }
  }
  // 仅当有多个独立信号时采纳，避免单点误判
  return bestScore >= 2 ? best : "";
}

async function detectViaBrowserI18n(sample, logLabel) {
  const detectFn = browser?.i18n?.detectLanguage;
  if (typeof detectFn !== "function") return "";

  let timer;
  try {
    const res = await Promise.race([
      Promise.resolve(detectFn(sample)),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("detect timeout")),
          DETECT_TIMEOUT
        );
      }),
    ]);
    const detected = res?.languages?.[0]?.language;
    const normalizedLang = normalizeLanguageCode(detected);
    if (
      normalizedLang &&
      (res?.isReliable || /^zh(?:[-_]|$)/i.test(detected))
    ) {
      return normalizedLang;
    }
  } catch (err) {
    logger.child("detect-fast").warn(logLabel, err);
  } finally {
    clearTimeout(timer);
  }
  return "";
}

/**
 * 将中文简体/繁体归一为统一前缀 "zh"，用于判定时忽略简繁差异。
 * @param {string} lang 语言代码
 * @returns {string} 归一化后的语言代码
 */
export const normalizeZhLang = (lang) => {
  if (typeof lang !== "string" || !lang) return "";
  return /^zh(-|$)/i.test(lang) ? "zh" : lang;
};

/**
 * 判断文本是否为纯数字内容 (允许空白与常见分隔符)。
 * @param {string} text 待检测文本
 * @returns {boolean} 是否纯数字
 */
export const isPureNumberText = (text) => {
  if (typeof text !== "string" || !text.trim()) return false;
  return /^[\d\s.,，、\-/:：%]+$/.test(text.trim()) && /\d/.test(text);
};

function setCache(key, value) {
  if (detectCache.size >= DETECT_CACHE_LIMIT) {
    const oldestKey = detectCache.keys().next().value;
    detectCache.delete(oldestKey);
  }
  detectCache.set(key, value);
}

/**
 * 供划词翻译拦截使用的轻量本地语言检测：
 * 先做字符集同步快判，失败后再尝试浏览器 i18n API (带超时与缓存)。
 * 任何异常/超时均返回空字符串，由调用方走默认行为，保证不误杀。
 * @param {string} text 待检测文本
 * @returns {Promise<string>} 语言代码，失败时返回 ""
 */
export const detectLangFast = async (text) => {
  if (typeof text !== "string" || !text.trim()) return "";

  const key =
    text.length <= MAX_DETECT_TEXT_LEN
      ? text
      : text.slice(0, MAX_DETECT_TEXT_LEN);
  if (detectCache.has(key)) return detectCache.get(key);

  const sample = text.slice(0, MAX_DETECT_TEXT_LEN);
  let lang = quickDetectLang(sample);

  if (!lang) {
    lang = await detectViaBrowserI18n(sample, "detect lang fast");
  }

  setCache(key, lang || "");
  return lang || "";
};

/**
 * 面向整页样本（标题 + 可见正文前段）的轻量本地语言检测：
 * 1. 先对文字体系唯一的语种（日/韩/希/中）做主导占比快判，零异步开销且抗导航栏噪点；
 * 2. 对多语种共用的拉丁/西里尔等文字，优先调用浏览器本地 i18n.detectLanguage（CLD3），
 *    避免将葡/意/越/乌/保等语种误归类为 en/es/fr/de/ru；
 * 3. 在油猴或无 i18n 环境下，回退到本地拉丁/西里尔启发式与 html[lang]。
 * 全程零网络请求。
 * @param {string} text 采样后的页面文本
 * @param {Object} [options]
 * @param {string} [options.docLang=""] document.documentElement.lang 提示
 * @returns {Promise<string>} 规范化后的语言代码，无法确定时返回 ""
 */
export const detectPageLangFast = async (text, { docLang = "" } = {}) => {
  if (typeof text !== "string" || !text.trim()) return "";

  const sample = text.trim().slice(0, MAX_PAGE_DETECT_TEXT_LEN);
  const { cjk, kana, hangul, cyrillic, greek, latin, total } =
    countScripts(sample);
  const T = PAGE_DETECT_THRESHOLDS;

  // 1. 唯一文字体系快判（zh / ja / ko / el）
  if (total >= T.MIN_TOTAL_LETTERS) {
    if (
      kana >= T.MIN_KANA &&
      (kana + cjk) / total >= T.MIN_JA_RATIO &&
      kana / (kana + cjk) >= T.MIN_KANA_SHARE
    ) {
      return "ja";
    }
    if (hangul >= T.MIN_HANGUL && hangul / total >= T.MIN_KO_RATIO) {
      return "ko";
    }
    if (greek >= T.MIN_EL && greek / total >= T.MIN_EL_RATIO) {
      return "el";
    }
    if (cjk >= T.MIN_CJK && cjk / total >= T.MIN_ZH_RATIO) {
      return detectZhVariant(sample, docLang);
    }
  }

  // 2. 拉丁/西里尔/阿拉伯等共用文字优先使用浏览器本地 CLD3（覆盖全语种且零网络）
  const i18nLang = await detectViaBrowserI18n(sample, "detect page lang fast");
  if (i18nLang) {
    return i18nLang;
  }

  // 3. 浏览器本地检测不可用（如油猴环境）或低置信度时，回退到本地启发式与 html[lang]
  const normalizedDocLang = normalizeLanguageCode(docLang);
  if (total >= T.MIN_TOTAL_LETTERS) {
    if (
      cyrillic >= T.MIN_CYRILLIC &&
      cyrillic / total >= T.MIN_CYRILLIC_RATIO
    ) {
      return ["uk", "bg", "sr", "be", "mk", "ru"].includes(normalizedDocLang)
        ? normalizedDocLang
        : "ru";
    }
    if (latin / total >= T.MIN_LATIN_RATIO) {
      const latinLang = detectLatinVariant(sample, latin);
      if (latinLang) return latinLang;
    }
  }

  return normalizedDocLang;
};
