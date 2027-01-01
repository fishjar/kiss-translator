import {
  compileTerminology,
  EMPTY_TERMINOLOGY_TABLES,
  terminologySourceList,
  protectTerminologyText,
} from "../libs/terminology";
import {
  loadTerminologySnapshot,
  resolveTerminology,
} from "../libs/terminologyStorage";
import {
  apiGoogleLangdetect,
  apiBaiduLangdetect,
  apiTencentLangdetect,
  apiBaiduSuggest,
  apiYoudaoSuggest,
} from "../builtin-plugins/discovery";
import queryString from "query-string";
import { fetchData } from "../libs/fetch";
import {
  URL_CACHE_TRAN,
  URL_CACHE_BINGDICT,
  URL_CACHE_DICT,
  KV_SALT_SYNC,
  OPT_LANGS_TO_SPEC,
  OPT_LANGS_FROM_SPEC,
  OPT_LANGS_SPEC_DEFAULT,
  API_SPE_TYPES,
  DEFAULT_API_SETTING,
  DEFAULT_BATCH_LENGTH,
  MSG_BUILTINAI_DETECT,
  MSG_BUILTINAI_TRANSLATE,
  OPT_TRANS_BUILTINAI,
  OPT_TRANS_LOCALAI,
  OPT_TRANS_QWENMT,
  URL_CACHE_SUBTITLE,
  URL_CACHE_CONTEXT,
  OPT_LANGS_TO_CODE,
  OPT_LANGDETECTOR_MAP,
  OPT_TRANS_GOOGLE,
  OPT_TRANS_BAIDU,
  OPT_TRANS_TENCENT,
  INPUT_PLACE_TONE,
  INPUT_PLACE_GLOSSARY,
  defaultContextSummaryPrompt,
  buildCombinedContextSummaryPrompt,
  extractClosedContextBlock,
  parseCombinedContextSummaryResponse,
  resolveEmptyApiPrompts,
  resolveSummaryPrompt,
} from "../config";
import { getSetting } from "../libs/storage";
import { logger } from "../libs/log";
import { sha256, withTimeout } from "../libs/utils";
import {
  isSameTranslationLanguage,
  normalizeLanguageCode,
} from "../libs/language";
import { getCacheDigest } from "../libs/cacheDigest";
import { normalizeLegacyTranslationResult } from "./legacyTranslationResult";
import {
  handleTranslate,
  handleDict,
  handleSubtitle,
  buildSubtitleSystemPrompt,
  formatIndexSubtitleEvents,
  handleSummarize,
} from "./trans";
import { getHttpCachePolyfill, putHttpCachePolyfill } from "../libs/cache";
import { getBatchQueue } from "../libs/batchQueue";
import { isBuiltinAIAvailable } from "../libs/browser";
import { chromeDetect, chromeTranslate } from "../libs/builtinAI";
import { fnPolyfill } from "../libs/fetch";
import { normalizeHttpTimeout } from "../libs/request";
import { getFetchPool } from "../libs/pool";
import { supportsServiceFeature } from "../providers/features";
import { getCapabilityDescriptor } from "../providers/capabilities";
import { supportsApiCapability } from "../config/serviceSelection";
import { trustedTypesHelper } from "../libs/trustedTypes";
import { getDocInfo } from "../libs/docInfo";
import { providerCacheSignature } from "../providers/cache";
export {
  apiGoogleLangdetect,
  apiBaiduLangdetect,
  apiTencentLangdetect,
  apiBaiduSuggest,
  apiYoudaoSuggest,
};

const PROMPT_CACHE_SALT = "prompt-cache-default-pair-v5";
const PROMPT_CACHE_SCOPE_BATCH = "batch";
const PROMPT_CACHE_SCOPE_NOBATCH = "nobatch";
const PROMPT_CACHE_SCOPE_DICT = "dict";
const PROMPT_CACHE_SCOPE_PLAIN = "plain";
const PROMPT_CACHE_SCOPE_QWEN_MT = "qwen-mt";

const isGenericChineseLanguageCode = (code) =>
  typeof code === "string" && /^zh$/i.test(code.trim());

const getTranslationLanguageMatch = ({
  fromLang,
  toLang,
  to,
  srLang,
  srCode,
  translateVariants,
}) => {
  if (fromLang !== "auto") return false;

  const isGenericChinese = isGenericChineseLanguageCode(srLang);
  const normalizedSource =
    isGenericChinese && translateVariants
      ? ""
      : normalizeLanguageCode(srCode || srLang);
  const normalizedTarget = normalizeLanguageCode(toLang);

  return (
    isSameTranslationLanguage(
      normalizedSource,
      normalizedTarget,
      translateVariants
    ) ||
    (!isGenericChinese &&
      (!normalizedSource || !normalizedTarget) &&
      srLang === to)
  );
};

function getTranslatePromptCacheScope(apiSetting = {}) {
  if (apiSetting.apiType === OPT_TRANS_QWENMT) {
    return PROMPT_CACHE_SCOPE_QWEN_MT;
  }
  if (!API_SPE_TYPES.ai.has(apiSetting.apiType)) {
    return PROMPT_CACHE_SCOPE_PLAIN;
  }

  return apiSetting.useBatchFetch && API_SPE_TYPES.batch.has(apiSetting.apiType)
    ? PROMPT_CACHE_SCOPE_BATCH
    : PROMPT_CACHE_SCOPE_NOBATCH;
}

function getPromptTemplateFields(apiSetting, promptScope) {
  if (promptScope === PROMPT_CACHE_SCOPE_BATCH) {
    return [
      apiSetting.systemPrompt || "",
      ...[apiSetting.batchUserPrompt, apiSetting.batchProtocol].filter(Boolean),
    ];
  }
  if (promptScope === PROMPT_CACHE_SCOPE_NOBATCH) {
    return [apiSetting.nobatchPrompt || "", apiSetting.nobatchUserPrompt ?? ""];
  }
  if (promptScope === PROMPT_CACHE_SCOPE_DICT) {
    return [apiSetting.dictPrompt || "", apiSetting.dictUserPrompt ?? ""];
  }
  return [];
}

function getPromptParameterUsage(apiSetting, promptScope) {
  const templates = getPromptTemplateFields(apiSetting, promptScope).join("\n");
  // Plugins and request hooks may read task parameters independently of templates.
  const conservative =
    (apiSetting.provider &&
      apiSetting.provider.implementation?.kind !== "native") ||
    (apiSetting.apiType !== OPT_TRANS_LOCALAI && apiSetting.reqHook?.trim()) ||
    promptScope === PROMPT_CACHE_SCOPE_QWEN_MT;
  return {
    tone:
      promptScope !== PROMPT_CACHE_SCOPE_DICT &&
      (conservative || templates.includes(INPUT_PLACE_TONE)),
    glossary: conservative || templates.includes(INPUT_PLACE_GLOSSARY),
  };
}

function getPromptCacheFields(apiSetting = {}, promptScope, glossary = {}) {
  if (promptScope === PROMPT_CACHE_SCOPE_PLAIN) return [];
  const fields = getPromptTemplateFields(apiSetting, promptScope);
  const usage = getPromptParameterUsage(apiSetting, promptScope);
  if (usage.tone) fields.push(apiSetting.tone || "");
  if (usage.glossary) {
    fields.push(apiSetting.aiTerms || "");
    if (apiSetting.terminologySignature)
      fields.push(apiSetting.terminologySignature);
    const entries = Object.entries(glossary || {}).sort();
    if (entries.length) fields.push(JSON.stringify(entries));
  }
  return fields;
}

function getPromptProviderCacheSignature(
  apiSetting,
  capability,
  context,
  promptScope
) {
  if (apiSetting.provider.implementation?.kind !== "native") {
    return providerCacheSignature(apiSetting, capability, context);
  }
  const usage = getPromptParameterUsage(apiSetting, promptScope);
  const projectedApi = { ...apiSetting };
  const projectedContext = { ...context };
  if (!usage.tone) delete projectedApi.tone;
  if (!usage.glossary) {
    delete projectedApi.aiTerms;
    delete projectedApi.terminologySignature;
    delete projectedContext.glossary;
  }
  return providerCacheSignature(projectedApi, capability, projectedContext);
}

async function getPromptCacheSig(apiSetting = {}, promptScope, glossary) {
  const promptText = [
    promptScope,
    ...getPromptCacheFields(apiSetting, promptScope, glossary),
    ...(apiSetting.apiType === OPT_TRANS_LOCALAI
      ? [
          apiSetting.modelRef,
          apiSetting.device,
          apiSetting.temperature,
          apiSetting.maxTokens,
          apiSetting.useContext,
          apiSetting.contextSize,
        ]
      : []),
  ].join("\n");

  return (await getCacheDigest(promptText, PROMPT_CACHE_SALT)).slice(0, 16);
}

/**
 * 同步数据
 * @param {*} url
 * @param {*} key
 * @param {*} data
 * @return/**
 * 跨端/多终端规则与设置数据同步接口。
 * @param {string} url 同步接口的服务器 URL
 * @param {string} key 同步密钥
 * @param {Object} data 待同步的最新设置与规则数据
 * @returns {Promise<Object>} 接口返回的同步判定结果
 */
export const apiSyncData = async (url, key, data) =>
  fetchData(url, {
    headers: {
      "Content-type": "application/json",
      // 对密钥进行 sha256 签名，保障同步的鉴权安全
      Authorization: `Bearer ${await sha256(key, KV_SALT_SYNC)}`,
    },
    method: "POST",
    body: JSON.stringify(data),
  });

const GITHUB_GIST_API = "https://api.github.com/gists";

const getGistHeaders = (token) => ({
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "Content-type": "application/json",
  "X-GitHub-Api-Version": "2022-11-28",
});

export const apiListGists = async (token) =>
  fetchData(`${GITHUB_GIST_API}?per_page=100`, {
    method: "GET",
    headers: getGistHeaders(token),
  });

export const apiCreateGist = async (token, file, description) =>
  fetchData(GITHUB_GIST_API, {
    method: "POST",
    headers: getGistHeaders(token),
    body: JSON.stringify({
      description,
      public: false,
      files: {
        [file.key]: {
          content: file.content,
        },
      },
    }),
  });

export const apiGetGist = async (gistId, token) =>
  fetchData(`${GITHUB_GIST_API}/${gistId}`, {
    method: "GET",
    headers: getGistHeaders(token),
  });

export const apiUpdateGistFile = async (gistId, token, key, content) =>
  fetchData(`${GITHUB_GIST_API}/${gistId}`, {
    method: "PATCH",
    headers: getGistHeaders(token),
    body: JSON.stringify({
      files: {
        [key]: {
          content,
        },
      },
    }),
  });

/**
 * 通用轻量数据拉取函数。
 * @param {string} url 目标 URL
 * @returns {Promise<*>} 拉取的数据内容
 */
export const apiFetch = (url) => fetchData(url);
export const apiFetchText = (url) =>
  fetchData(url, undefined, { expect: "text" });

/**
 * 微软 Edge 在线词典检索（Bing 词典 HTML 爬取解析）。
 * 支持对划词选中的单词进行拼音、音标（英/美）、词意、时态及双语例句等多维度的解析。
 * @param {string} text 待检索查询的单词
 * @returns {Promise<Object|null>} 结构化后的 Bing 词典卡片数据
 */
export const apiMicrosoftDict = async (text) => {
  const cacheOpts = { text };
  const cacheInput = `${URL_CACHE_BINGDICT}?${queryString.stringify(cacheOpts)}`;

  // 1. 读取词典缓存，避免高频划词重复爬取 Bing 网站
  const cache = await getHttpCachePolyfill(cacheInput);
  if (cache) {
    return cache;
  }

  const host = "https://www.bing.com";
  const url = `${host}/dict/search?q=${text}&FORM=BDVSP6&cc=cn`;
  const str = await fetchData(
    url,
    { credentials: "include" }, // 携带 credentials 以免遭到网站人机拦截限制
    { useCache: false }
  );
  if (!str) {
    return null;
  }

  // 2. 利用客户端 DOMParser 提取 HTML 中高度复杂的页面数据
  const parser = new DOMParser();
  const doc = parser.parseFromString(
    trustedTypesHelper.createHTML(str),
    "text/html"
  );

  const word = doc.querySelector("#headword > h1")?.textContent.trim();
  if (!word) {
    return null;
  }

  // 3. 提取基本释义列表 (trs)
  const trs = [];
  doc.querySelectorAll("div.qdef > ul > li").forEach(($li) => {
    const pos = $li.querySelector(".pos")?.textContent?.trim();
    const def = $li.querySelector(".def")?.textContent?.trim();
    trs.push({ pos, def });
  });

  // 4. 提取单词的时态变形 (presents)
  const presents = [];
  doc.querySelectorAll("div.hd_div1>.hd_if>.p1-5").forEach(($li) => {
    const present = $li.textContent?.trim();
    presents.push(present);
  });

  // 5. 提取英汉双解详细释义 (ecs)
  const ecs = [];
  doc.querySelectorAll(".each_seg>.li_pos").forEach(($li) => {
    const pos = $li.querySelector(".pos_lin>.pos")?.textContent?.trim();
    const lis = [];
    $li.querySelectorAll(".de_seg>.se_lis").forEach(($l) => {
      lis.push($l.querySelector(".de_co")?.textContent?.trim());
    });
    ecs.push({ pos, lis });
  });

  // 6. 提取双语例句信息 (sentences)
  const sentences = [];
  doc.querySelectorAll("#sentenceSeg .se_li").forEach(($li) => {
    const eng = $li.querySelector(".sen_en")?.textContent?.trim();
    const chs = $li.querySelector(".sen_cn")?.textContent?.trim();
    if (eng && chs) {
      sentences.push({ eng, chs });
    }
  });

  // 7. 提取英汉真人发音音频和国际音标 (aus)
  const aus = [];
  const $audioUK = doc.querySelector("#bigaud_uk");
  const $audioUS = doc.querySelector("#bigaud_us");

  // 提取英国音标与发音 mp3 路径
  if ($audioUK) {
    const audioUK = host + $audioUK?.dataset?.mp3link;
    const $phoneticUK = $audioUK.parentElement?.previousElementSibling;
    const phoneticUK = $phoneticUK?.textContent
      ?.trim()
      ?.match(/\[(.*?)\]/)?.[1];
    aus.push({ key: "英", audio: audioUK, phonetic: phoneticUK });
  }

  // 提取美国音标与发音 mp3 路径
  if ($audioUS) {
    const audioUS = host + $audioUS?.dataset?.mp3link;
    const $phoneticUS = $audioUS.parentElement?.previousElementSibling;
    const phoneticUS = $phoneticUS?.textContent
      ?.trim()
      ?.match(/\[(.*?)\]/)?.[1];
    aus.push({ key: "美", audio: audioUS, phonetic: phoneticUS });
  }

  // 若上述选择器失效，尝试用备选选择器提取纯文本音标
  if (aus.length === 0) {
    const $pronInfo = doc.querySelector(".hd_pr");
    const $pronInfoUS = doc.querySelector(".hd_prUS");

    if ($pronInfo) {
      const phoneticText = $pronInfo.textContent?.trim();
      const phoneticMatch = phoneticText?.match(/\[([^\]]+)\]/);
      if (phoneticMatch) {
        aus.push({ key: "英", phonetic: phoneticMatch[1] });
      }
    }

    if ($pronInfoUS) {
      const phoneticText = $pronInfoUS.textContent?.trim();
      const phoneticMatch = phoneticText?.match(/\[([^\]]+)\]/);
      if (phoneticMatch) {
        aus.push({ key: "美", phonetic: phoneticMatch[1] });
      }
    }
  }

  const res = { word, trs, aus, ecs, sentences, presents };
  // 存入词典本地缓存
  putHttpCachePolyfill(cacheInput, null, res);

  return res;
};

/**
 * 有道词典 API。
 * @param {string} text 查询单词
 * @returns {Promise<Object|null>} 有道词典的 JSON 响应数据
 */
export const apiYoudaoDict = async (text) => {
  const params = {
    doctype: "json",
    jsonversion: 4,
  };
  const input = `https://dict.youdao.com/jsonapi_s?${queryString.stringify(params)}`;
  const body = queryString.stringify({
    q: text,
    le: "en",
    t: 3,
    client: "web",
    keyfrom: "webdict",
  });
  const init = {
    headers: {
      accept: "application/json, text/plain, */*",
      "accept-language": "en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7,ja;q=0.6",
      "content-type": "application/x-www-form-urlencoded",
    },
    method: "POST",
    body,
  };
  const res = await fetchData(input, init, { useCache: true });

  if (res) {
    await putHttpCachePolyfill(input, init, res);
    return res;
  }

  return null;
};

/**
 * 百度文本转语音 (TTS) API，可用于单词发音朗读。
 * @param {string} text 朗读文本
 * @param {string} lan 语言代号，默认 "uk" (英音)
 * @param {number} spd 语速 (1-9)，默认 3
 * @returns {Promise<ArrayBuffer>} TTS 音频字节流
 */
export const apiBaiduTTS = (text, lan = "uk", spd = 3) => {
  const input = `https://fanyi.baidu.com/gettts?${queryString.stringify({ lan, text, spd })}`;
  return fetchData(input);
};

/**
 * 现代浏览器 (Chrome 127+) 内置 Gemini Nano AI 本地语言识别 API。
 * 依靠扩展 runtime/polyfill 桥接特权页面 API 实现。
 * @param {string} text 待测原文
 * @returns {Promise<string>} 检测出的语言
 */
export const apiBuiltinAIDetect = async (text) => {
  if (!isBuiltinAIAvailable) {
    return "";
  }

  // 跨运行环境调用 chrome.translation.canDetectLanguage() 垫片包装
  const [lang, error] = await fnPolyfill({
    fn: chromeDetect,
    msg: MSG_BUILTINAI_DETECT,
    text,
  });
  if (!error) {
    return lang;
  }

  return "";
};

// 远程语言检测服务映射 (与 libs/detect.js 的 langdetectFns 保持一致，
// 供 BuiltinAI 的自动检测回退使用；此处单独维护以避免与 detect.js 循环依赖)
const LANGDETECT_FNS = {
  [OPT_TRANS_GOOGLE]: apiGoogleLangdetect,
  [OPT_TRANS_BAIDU]: apiBaiduLangdetect,
  [OPT_TRANS_TENCENT]: apiTencentLangdetect,
};

/**
 * BuiltinAI 自动检测源语言失败后的回退解析。
 * 浏览器内置 LanguageDetector 不可用时，改用用户配置的远程语言检测服务
 * 解析出具体源语言；全部失败时返回空串并保留原始错误。
 * @param {string} text 待检测文本
 * @returns {Promise<string>} 解析出的语言代码，失败返回 ""
 */
const resolveBuiltinAISourceLang = async (text) => {
  try {
    const setting = (await getSetting()) || {};
    const { langDetector } = setting;
    if (OPT_LANGDETECTOR_MAP.has(langDetector)) {
      const detectFn = LANGDETECT_FNS[langDetector];
      // BuiltinAI 检测器刚刚失败过，不再重复尝试
      if (detectFn) {
        const lang = await detectFn(text);
        if (lang) {
          const mappedLang = OPT_LANGS_TO_CODE[langDetector].get(lang) || lang;
          return normalizeLanguageCode(mappedLang);
        }
      }
    }
  } catch (err) {
    logger.child("index").warn("detect lang fallback", err);
  }
  return "";
};

/**
 * 浏览器内置 Gemini Nano AI 翻译 API。
 * 整合了超时管理与内置并发频率池（FetchPool），保证前台调用不易发生死锁。
 */
const apiBuiltinAITranslate = async ({
  text,
  from,
  to,
  apiSetting,
  textFormat,
}) => {
  if (!isBuiltinAIAvailable) {
    return ["", true];
  }

  const { fetchInterval, fetchLimit, httpTimeout } = apiSetting;
  // 1. 获取限制并发的频率控制池，保障不频繁打爆本地 AI 进程
  const fetchPool = getFetchPool(fetchInterval, fetchLimit);

  // 2. 执行带有超时机制 (withTimeout) 的本地 AI 翻译
  const result = await withTimeout(
    fetchPool.push(fnPolyfill, {
      fn: chromeTranslate,
      msg: MSG_BUILTINAI_TRANSLATE,
      text,
      from,
      to,
      textFormat,
    }),
    normalizeHttpTimeout(httpTimeout)
  );

  if (!result) {
    throw new Error("apiBuiltinAITranslate got null result");
  }

  const [trText, srLang, error] = result;
  if (error) {
    // 浏览器内置检测失败时，使用用户配置的检测服务解析具体源语言并重试一次。
    if (
      from === "auto" &&
      String(error).includes("Automatic detection of source language failed")
    ) {
      const deLang = await resolveBuiltinAISourceLang(text);
      if (deLang) {
        const mappedFrom =
          OPT_LANGS_FROM_SPEC[OPT_TRANS_BUILTINAI].get(deLang) || deLang;
        const retry = await withTimeout(
          fetchPool.push(fnPolyfill, {
            fn: chromeTranslate,
            msg: MSG_BUILTINAI_TRANSLATE,
            text,
            from: mappedFrom,
            to,
            textFormat,
          }),
          normalizeHttpTimeout(httpTimeout)
        );
        if (!retry) {
          throw new Error("apiBuiltinAITranslate retry got null result");
        }

        const [trTextRetry, srLangRetry, errorRetry] = retry;
        if (errorRetry) {
          throw new Error(`apiBuiltinAITranslate got error: ${errorRetry}`);
        }
        return [trTextRetry, srLangRetry];
      }
    }
    throw new Error(`apiBuiltinAITranslate got error: ${error}`);
  }

  return [trText, srLang];
};

/**
 * 全局统一翻译分发控制网关。
 * 承载了翻译缓存命中判断、并发批量队列合并、流式文本输出处理等最核心的工程化细节。
 * @param {Object} params
 * @param {string} params.text 待翻译的原文字符串 (如果是网页翻译，为被分割出的 DOM 文本块)
 * @param {string} params.fromLang 源语言，默认为 "auto"
 * @param {string} params.toLang 目标翻译语言
 * @param {Object} params.apiSetting 翻译接口的配置参数项
 * @param {string} params.glossary 自定义词汇术语替换表
 * @param {Function} params.onStreamChunk 流式响应增量回调函数 (用于 SSE/LLM 翻译)
 * @param {Object} params.docInfo 视频/文档摘要等额外上下文环境数据
 * @param {boolean} params.useCache 是否应用本地请求缓存 (默认 true)
 * @param {boolean} params.usePool 是否应用限制连接池 (默认 true)
 * @param {boolean} params.translateVariants 是否翻译同一语言的不同变体
 * @param {"text"|"html"} params.textFormat 输入与输出的内容格式，默认为纯文本
 * @param {AbortSignal} params.signal AbortController 传导的取消控制信号
 * @returns {Promise<Object>} 最终解析出的翻译响应数据 (trText, srLang, srCode, isSame)
 */
export const apiTranslate = async (args) => {
  const { scene = {}, terminologyTables, normalTermsApplied = false } = args;
  const api = args.apiSetting || DEFAULT_API_SETTING;
  if (!args.scene && !api.terms && !api.termsList?.length)
    return executeApiTranslate(args);
  const sources = [...terminologySourceList(scene), api];
  const hasTables = sources.some((source) => source.termsList?.length);
  const tables =
    terminologyTables ||
    (hasTables
      ? await loadTerminologySnapshot(sources)
      : EMPTY_TERMINOLOGY_TABLES);
  const resolved = compileTerminology(sources, tables);
  const glossary = { ...resolved.glossary, ...args.glossary };
  if (resolved.missingTableIds.length)
    args.onTerminologyWarning?.(resolved.missingTableIds);
  const protection =
    !normalTermsApplied && resolved.normalEntries.length
      ? protectTerminologyText(args.text, resolved.normalEntries)
      : null;
  const protectedText = protection?.protected;
  // Partial placeholder tokens must never reach the renderer. Final streaming
  // output is emitted only after restoration when ordinary terms are protected.
  const result = await executeApiTranslate({
    ...args,
    glossary,
    apiSetting: {
      ...api,
      aiTerms: "",
      terminologySignature: resolved.signature,
    },
    ...(protectedText && { text: protection.text, onStreamChunk: undefined }),
  });
  if (!protectedText) return result;
  const restored = { ...result, trText: protection.restore(result.trText) };
  args.onStreamChunk?.({ id: 0, text: restored.trText, isComplete: true });
  return restored;
};

const executeApiTranslate = async ({
  text,
  fromLang = "auto",
  toLang,
  apiSetting = DEFAULT_API_SETTING,
  glossary,
  onStreamChunk,
  docInfo,
  useCache = true,
  cacheMode = "default",
  maxBatchLength,
  usePool = true,
  translateVariants = true,
  textFormat = "text",
  signal,
  capture,
}) => {
  if (!text) {
    throw new Error("The text cannot be empty.");
  }
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }

  if (apiSetting?.provider?.implementation?.kind === "script")
    throw Object.assign(
      new Error(
        "Legacy script plugins are no longer supported. Update the plugin to its declarative version and upgrade this service."
      ),
      { code: "LEGACY_SCRIPT_UNSUPPORTED" }
    );

  if (!supportsApiCapability(apiSetting, "translate"))
    throw Object.assign(
      new Error("Translation capability is disabled or unsupported."),
      { code: "CAPABILITY_DISABLED" }
    );
  const useBatchFetch = Boolean(
    apiSetting.useBatchFetch &&
      cacheMode === "default" &&
      supportsServiceFeature(apiSetting, "batch")
  );
  apiSetting = resolveEmptyApiPrompts(
    {
      ...apiSetting,
      useBatchFetch,
      ...(!useBatchFetch &&
        apiSetting.provider?.implementation?.kind !== "native" &&
        apiSetting.provider && { outputProtocol: "text" }),
    },
    "translate"
  );
  const { apiType, apiSlug } = apiSetting;
  const langMap = OPT_LANGS_TO_SPEC[apiType] || OPT_LANGS_SPEC_DEFAULT;
  const fromMap = OPT_LANGS_FROM_SPEC[apiType] || langMap;
  const from = fromMap.get(fromLang);
  const to = langMap.get(toLang);
  if (!to) {
    throw new Error(`The target lang: ${toLang} not support`);
  }

  // REVIEW: 极其精妙的缓存 Key (cacheOpts) 构造。
  // 特别是将项目的 REACT_APP_VERSION 版本号（仅前两位小版本）加入了缓存 key。
  // 这可以确保用户在升级扩展插件后，旧版本的翻译缓存会被自动作废，防止旧的翻译 Prompt/规则影响新版效果。
  // 此外，如果当前是视频字幕翻译，还会缓存前 50 字符的上下文视频摘要信息，使上下文关联缓存更智能。
  const [v1, v2] = process.env.REACT_APP_VERSION.split(".");
  let promptSig = await getPromptCacheSig(
    apiSetting,
    getTranslatePromptCacheScope(apiSetting),
    glossary
  );
  if (apiSetting.provider) {
    promptSig = await getPromptProviderCacheSignature(
      apiSetting,
      "translate",
      {
        promptSig,
        glossary,
        docInfo,
        fromLang,
        toLang,
        textFormat,
      },
      getTranslatePromptCacheScope(apiSetting)
    );
  }
  const cacheOpts = {
    apiSlug,
    text,
    fromLang,
    toLang,
    textFormat,
    translateVariants,
    version: [v1, v2].join("."),
    promptSig,
    ...(/[\r\n]/.test(text) && { newlinePolicy: "raw-lf-v1" }),
    ...(docInfo?.summary && { ctx: docInfo.summary.slice(0, 50) }),
  };
  const cacheInput = `${URL_CACHE_TRAN}?${queryString.stringify(cacheOpts)}`;

  // 1. 查询本地 HTTP/CacheStorage 缓存
  if (useCache && cacheMode === "default") {
    const cache = await getHttpCachePolyfill(cacheInput);
    if (cache?.trText) {
      return {
        ...cache,
        isSame: getTranslationLanguageMatch({
          fromLang,
          toLang,
          to,
          srLang: cache.srLang,
          srCode: cache.srCode,
          translateVariants,
        }),
      };
    }
  }
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }

  // 2. 缓存未命中，分发执行翻译请求
  let translation = [];
  if (apiType === OPT_TRANS_BUILTINAI) {
    // 2.1 浏览器本地 AI 翻译路径
    translation = await apiBuiltinAITranslate({
      text,
      from,
      to,
      apiSetting,
      textFormat,
    });
  } else if (useBatchFetch && supportsServiceFeature(apiSetting, "batch")) {
    // 2.2 支持批量翻译的传统接口 (如 Google/Microsoft/DeepL 等)
    // 使用 BatchQueue 进行零散文本大合并，节省网络交互次数，大幅提升网页整页翻译的载入速度
    const {
      apiSlug,
      batchInterval,
      batchSize,
      batchLength,
      batchConcurrency,
      useStream,
      useContext,
    } = apiSetting;
    const enableStream =
      useStream !== false && supportsServiceFeature(apiSetting, "stream");
    const configuredBatchConcurrency = Number(batchConcurrency);
    const effectiveBatchConcurrency =
      useContext && API_SPE_TYPES.context.has(apiType)
        ? 1
        : Number.isFinite(configuredBatchConcurrency) &&
            configuredBatchConcurrency >= 1
          ? Math.floor(configuredBatchConcurrency)
          : 1;
    // 富文本切分产生的片段必须使用独立队列，否则普通页面请求会重新合并这些片段。
    const lengthKey = maxBatchLength ? `_${maxBatchLength}` : "";
    const key = `${apiSlug}_${fromLang}_${toLang}_${textFormat}_${enableStream ? "stream" : "batch"}_${promptSig}_${effectiveBatchConcurrency}${lengthKey}`;
    const queue = getBatchQueue(key, handleTranslate, {
      batchInterval,
      batchSize: getCapabilityDescriptor(apiSetting, "translate")?.batch
        ?.maxItems
        ? Math.min(
            batchSize || 10,
            getCapabilityDescriptor(apiSetting, "translate").batch.maxItems
          )
        : batchSize,
      batchLength: maxBatchLength
        ? Math.min(batchLength ?? DEFAULT_BATCH_LENGTH, maxBatchLength)
        : batchLength,
      batchConcurrency: effectiveBatchConcurrency,
    });

    translation = await queue.addTask(text, {
      from,
      to,
      fromLang,
      toLang,
      langMap,
      glossary,
      textFormat,
      apiSetting,
      usePool,
      onStreamChunk,
      docInfo,
      signal,
      capture,
    });
  } else {
    // 2.3 不支持批量翻译、需要单个请求执行的 API (如某些流式大模型 API)
    const generator = handleTranslate([text], {
      from,
      to,
      fromLang,
      toLang,
      langMap,
      glossary,
      textFormat,
      apiSetting,
      usePool,
      docInfo,
      onStreamChunk,
      signal,
      capture,
    });

    for await (const item of generator) {
      if (item.id !== 0) {
        continue;
      }

      const isComplete = item.isComplete !== false;
      if (!isComplete) {
        if (onStreamChunk) {
          onStreamChunk({
            id: item.id,
            text: item.partialText,
            ...(item.isSegmentComplete && { isSegmentComplete: true }),
            isComplete: false,
          });
        }
        continue;
      }

      if (onStreamChunk) {
        onStreamChunk({
          id: item.id,
          text: item.result,
          isComplete: true,
        });
      }
      translation = item.result;
    }
  }

  // 3. 对翻译引擎返回的数据格式进行规范化处理
  const { trText, srLang, srCode } = normalizeLegacyTranslationResult(
    translation,
    apiSetting
  );

  if (!trText) {
    throw new Error("translate api got empty trtext");
  }

  // 判断是否发生了“源语言与目标语言相同”的无效翻译情况 (如英文网页翻译为英文)
  const isSame = getTranslationLanguageMatch({
    fromLang,
    toLang,
    to,
    srLang,
    srCode,
    translateVariants,
  });

  // 4. 将成功的结果写入本地网络缓存中
  if (useCache && cacheMode !== "off" && !signal?.aborted) {
    putHttpCachePolyfill(cacheInput, null, { trText, isSame, srLang, srCode });
  }

  return { trText, srLang, srCode, isSame };
};

/**
 * AI 词典查询入口。
 *
 * 该函数负责完成参数校验、语言名映射、缓存 Key 构造与上下文签名计算，
 * 真正的模型请求由 `handleDict` 处理，避免 UI 层直接接触不同 AI 接口差异。
 *
 * @param {Object} params 查询参数
 * @param {string} params.text 待解析的单词、短语或长文本
 * @param {string} [params.fromLang="auto"] 源语言代码
 * @param {string} params.toLang 目标语言代码
 * @param {Object} [params.apiSetting] 已解析出提示词的 API 配置
 * @param {Object} [params.docInfo] 外部传入的页面上下文信息
 * @param {string} [params.context] 当前选区所在段落上下文
 * @param {Function} [params.onStreamChunk] 流式增量 Markdown 回调
 * @param {boolean} [params.useCache=true] 是否读写本地缓存
 * @param {AbortSignal} [params.signal] 取消信号
 * @returns {Promise<string>} AI 词典返回的 Markdown 文本
 */
export const apiDict = async ({
  text,
  fromLang = "auto",
  toLang,
  apiSetting = DEFAULT_API_SETTING,
  docInfo,
  context = "",
  onStreamChunk,
  useCache = true,
  signal,
}) => {
  if (!text) {
    throw new Error("The text cannot be empty.");
  }
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }

  apiSetting = resolveEmptyApiPrompts(apiSetting, "dictionary");
  const { apiType } = apiSetting;
  if (!supportsApiCapability(apiSetting, "dictionary")) {
    throw new Error("AI dictionary only supports AI APIs.");
  }

  // 复用翻译接口的语言规格映射，确保词典提示词中 {{from}}/{{to}} 与该模型兼容。
  const langMap = OPT_LANGS_TO_SPEC[apiType] || OPT_LANGS_SPEC_DEFAULT;
  const from = langMap.get(fromLang);
  const to = langMap.get(toLang);
  if (!to) {
    throw new Error(`The target lang: ${toLang} not support`);
  }

  const [v1, v2] = process.env.REACT_APP_VERSION.split(".");
  const effectiveDocInfo = docInfo || getDocInfo();
  // 缓存需要区分页面信息和选区段落，否则同一个词在不同语境下会错误复用释义。
  const contextSig = await getCacheDigest(
    [
      effectiveDocInfo?.title || "",
      effectiveDocInfo?.description || "",
      effectiveDocInfo?.summary || "",
      context || "",
    ].join("\n"),
    PROMPT_CACHE_SALT
  );
  const cacheOpts = {
    apiSlug: apiSetting.apiSlug,
    text,
    fromLang,
    toLang,
    version: [v1, v2].join("."),
    promptSig: apiSetting.provider
      ? await getPromptProviderCacheSignature(
          apiSetting,
          "dictionary",
          {
            promptSig: await getPromptCacheSig(
              apiSetting,
              PROMPT_CACHE_SCOPE_DICT
            ),
            context,
            docInfo: effectiveDocInfo,
            fromLang,
            toLang,
          },
          PROMPT_CACHE_SCOPE_DICT
        )
      : await getPromptCacheSig(apiSetting, PROMPT_CACHE_SCOPE_DICT),
    contextSig: contextSig.slice(0, 16),
  };
  const cacheInput = `${URL_CACHE_DICT}?${queryString.stringify(cacheOpts)}`;

  if (useCache) {
    const cache = await getHttpCachePolyfill(cacheInput);
    if (cache?.markdown) {
      return cache.markdown;
    }
  }
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }

  const markdown = await handleDict({
    text,
    from,
    to,
    fromLang,
    toLang,
    apiSetting,
    docInfo: effectiveDocInfo,
    context,
    onStreamChunk,
    signal,
  });

  if (useCache) {
    putHttpCachePolyfill(cacheInput, null, { markdown });
  }

  return markdown;
};

/**
 * 专为视频外挂字幕 (Subtitle Segment) 订制的翻译处理函数。
 * 融合了视频上下文摘要，使得大模型字幕翻译语义更加贴合剧情，不会产生传统断句翻译的突兀感。
 * @param {Object} params 包含视频 ID、字幕块标识和当前切片字幕数组等。
 * @param {Function} [params.onSubtitleChunk] 字幕断句流式输出完整句子时触发的增量回调。
 * @param {AbortSignal} [params.signal] 当前字幕处理生命周期的取消信号，会下传到请求层。
 * @returns {Promise<Array<Object>>} 完整字幕断句与翻译结果。
 */
export const apiSubtitle = async (args) => {
  const api = args.apiSetting;
  const scene = args.scene;
  if (!scene && !api?.termsList?.length && !api?.terms)
    return executeApiSubtitle(args);
  const resolved = await resolveTerminology(
    scene || {},
    api,
    args.terminologyTables
  );
  const aiTerms = Object.entries(resolved.glossary)
    .map(([key, value]) => `${key},${value}`)
    .join("\n");
  // Segmentation must retain the original transcript and timing. When ordinary
  // terms are active, translate the completed source cues in the normal text
  // pipeline instead of trusting translations produced during segmentation.
  const normalize = (cues) =>
    resolved.normalEntries.length
      ? cues.map((cue) => ({
          ...cue,
          translation: "",
          _isDraftTranslation: true,
        }))
      : cues;
  const result = await executeApiSubtitle({
    ...args,
    apiSetting: { ...api, aiTerms, terminologySignature: resolved.signature },
    ...(args.onSubtitleChunk && {
      onSubtitleChunk: (chunk) =>
        args.onSubtitleChunk({
          ...chunk,
          subtitles: normalize(chunk.subtitles || []),
        }),
    }),
  });
  return normalize(result);
};

const executeApiSubtitle = async ({
  videoId,
  chunkSign,
  fromLang = "auto",
  toLang,
  events = [],
  apiSetting,
  docInfo,
  previousCues,
  onSubtitleChunk,
  signal,
}) => {
  if (!supportsApiCapability(apiSetting, "segmentSubtitle"))
    throw Object.assign(
      new Error("Subtitle capability is disabled or unsupported."),
      { code: "CAPABILITY_DISABLED" }
    );
  if (!events?.length) return [];
  const formattedEvents = formatIndexSubtitleEvents(
    events,
    apiSetting.subtitlePrompt
  );
  // chunk 哈希同时包含 AI 输入和内部时间轴，避免相同首尾时间误命中旧字幕。
  const chunkHash = (
    await getCacheDigest(
      JSON.stringify(
        formattedEvents.map((item, index) => [
          item.id,
          item.text,
          events[index]?.start,
          events[index]?.end,
          // 新协议记录精确停顿；旧提示词仍使用 p 时继续纳入同一哈希槽位。
          item.pauseMs || item.p || 0,
        ])
      ),
      "subtitle-chunk-v4"
    )
  ).slice(0, 16);
  // 对完成变量替换的最终提示词签名，动态视频上下文无需再维护独立 contextSig。
  const renderedPrompt = buildSubtitleSystemPrompt({
    subtitlePrompt: apiSetting.subtitlePrompt,
    tone: apiSetting.tone,
    from: fromLang,
    to: toLang,
    fromLang,
    toLang,
    docInfo,
    aiTerms: apiSetting.aiTerms,
  });
  const cacheOpts = {
    apiSlug: apiSetting.apiSlug,
    apiType: apiSetting.apiType,
    model: apiSetting.model,
    videoId,
    chunkSign,
    chunkHash,
    fromLang,
    toLang,
    ...(apiSetting.apiType === OPT_TRANS_LOCALAI
      ? {
          modelRef: apiSetting.modelRef,
          device: apiSetting.device,
          temperature: apiSetting.temperature,
          maxTokens: apiSetting.maxTokens,
        }
      : {}),
    segVer: 4,
    terminologySignature: apiSetting.terminologySignature || "",
    promptSig: (apiSetting.provider
      ? await providerCacheSignature(apiSetting, "segmentSubtitle", {
          renderedPrompt,
          docInfo,
          fromLang,
          toLang,
        })
      : await getCacheDigest(renderedPrompt, PROMPT_CACHE_SALT)
    ).slice(0, 16),
  };
  const cacheInput = `${URL_CACHE_SUBTITLE}?${queryString.stringify(cacheOpts)}`;

  // 1. 读取视频字幕缓存
  const cache = await getHttpCachePolyfill(cacheInput);
  if (cache) {
    return cache;
  }

  // 2. 发起使用视频级系统上下文的字幕断句与翻译请求。
  const subtitles = await handleSubtitle({
    events,
    from: fromLang,
    to: toLang,
    apiSetting,
    docInfo,
    ...(previousCues?.length && { previousCues }),
    onSubtitleChunk,
    signal,
  });
  if (subtitles?.length) {
    putHttpCachePolyfill(cacheInput, null, subtitles);
    return subtitles;
  }

  return [];
};

/**
 * 对视频标题、简介和原始字幕轨进行长文本上下文的总结与归纳，提取视频核心大纲 (Video Context Summary)。
 * 归纳出的 summary 会反馈给字幕翻译 API，以便提供语义支撑。
 */
export const apiSummarizeContext = async ({
  videoId,
  title,
  description,
  transcript,
  apiSetting,
  signal,
}) => {
  if (!supportsApiCapability(apiSetting, "summarize"))
    throw Object.assign(
      new Error("Summary capability is disabled or unsupported."),
      { code: "CAPABILITY_DISABLED" }
    );
  const cacheOpts = {
    apiSlug: apiSetting.apiSlug,
    videoId,
    promptVersion: PROMPT_CACHE_SALT,
    ...((apiSetting.provider || apiSetting.enabledCapabilities) && {
      providerSig: await providerCacheSignature(apiSetting, "summarize", {
        title,
        description,
        transcript,
      }),
    }),
  };
  const cacheInput = `${URL_CACHE_CONTEXT}?${queryString.stringify(cacheOpts)}`;

  // 1. 读取总结摘要缓存，避免每次打开同一视频重复对长文本请求总结
  const cache = await getHttpCachePolyfill(cacheInput);
  if (cache) {
    return cache;
  }

  // 2. 调用大模型/特定接口生成视频提炼大纲
  const summary = await handleSummarize({
    title,
    description,
    transcript,
    apiSetting,
    prompt: defaultContextSummaryPrompt,
    signal,
  });

  if (summary) {
    putHttpCachePolyfill(cacheInput, null, summary);
    return summary;
  }

  return "";
};

// 追踪后台合并流式请求正在生成的视频总结 Promise，避免侧栏自动加载（force: false）重复发起同类请求。
const inflightVideoSummaryPromises = new Map();
// 按 cacheInput 追踪视频总结写入代际，防止较早发起的请求在 force: true 之后晚到并覆盖新缓存。
const videoSummaryWriteGenerations = new Map();
// 使用全局单调递增序号，避免 key 被清理后重新从 1 计数导致更早的未完成请求误匹配新代际。
let nextVideoSummaryWriteGeneration = 0;

function beginVideoSummaryWriteGeneration(cacheInput) {
  const generation = ++nextVideoSummaryWriteGeneration;
  videoSummaryWriteGenerations.set(cacheInput, generation);
  return generation;
}

function isLatestVideoSummaryWriteGeneration(cacheInput, generation) {
  return videoSummaryWriteGenerations.get(cacheInput) === generation;
}

function clearVideoSummaryWriteGeneration(cacheInput, generation) {
  if (videoSummaryWriteGenerations.get(cacheInput) === generation) {
    videoSummaryWriteGenerations.delete(cacheInput);
  }
}

async function safePutHttpCache(input, init, data) {
  try {
    await putHttpCachePolyfill(input, init, data);
  } catch (err) {
    logger.child("index").warn("putHttpCachePolyfill failed", err);
  }
}

function createAbortError() {
  if (typeof DOMException === "function") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

function awaitWithAbortSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

/**
 * 单次请求同时生成翻译上下文简报（context）与侧栏视频总结（summary），
 * 并将两份结果分别写入各自缓存，避免重复发送长字幕和双份思考开销。
 */
export const apiSummarizeContextAndVideo = async ({
  videoId,
  title,
  description,
  transcript,
  summaryTranscript = transcript,
  apiSetting,
  videoSummaryApiSetting,
  summaryPrompt,
  to = "zh-CN",
  signal,
  onContextReady,
}) => {
  if (!supportsApiCapability(apiSetting, "summarize"))
    throw Object.assign(
      new Error("Summary capability is disabled or unsupported."),
      { code: "CAPABILITY_DISABLED" }
    );

  const summaryTargetApi = videoSummaryApiSetting || apiSetting;
  const resolvedSummaryPrompt = resolveSummaryPrompt(
    summaryTargetApi,
    summaryPrompt
  );

  const contextCacheOpts = {
    apiSlug: apiSetting.apiSlug,
    videoId,
    promptVersion: PROMPT_CACHE_SALT,
    ...((apiSetting.provider || apiSetting.enabledCapabilities) && {
      providerSig: await providerCacheSignature(apiSetting, "summarize", {
        title,
        description,
        transcript,
      }),
    }),
  };
  const contextCacheInput = `${URL_CACHE_CONTEXT}?${queryString.stringify(contextCacheOpts)}`;

  const summarySig = await getVideoSummarySignature({
    videoId,
    title,
    description,
    transcript: summaryTranscript,
    apiSetting: summaryTargetApi,
    prompt: resolvedSummaryPrompt,
    to,
  });
  const videoCacheOpts = {
    apiSlug: summaryTargetApi.apiSlug,
    videoId,
    to,
    sig: summarySig,
    type: "video_summary",
  };
  const videoCacheInput = `${URL_CACHE_CONTEXT}?${queryString.stringify(videoCacheOpts)}`;

  const [cachedContext, cachedVideoSummary] = await Promise.all([
    getHttpCachePolyfill(contextCacheInput),
    getHttpCachePolyfill(videoCacheInput),
  ]);
  if (cachedContext && cachedVideoSummary) {
    onContextReady?.(cachedContext);
    return { context: cachedContext, summary: cachedVideoSummary };
  }

  if (signal?.aborted) {
    throw createAbortError();
  }

  let resolveInflightSummary;
  const inflightSummaryPromise = new Promise((resolve) => {
    resolveInflightSummary = resolve;
  });
  inflightVideoSummaryPromises.set(videoCacheInput, inflightSummaryPromise);
  const finishInflightSummary = (summaryText = "") => {
    if (
      inflightVideoSummaryPromises.get(videoCacheInput) ===
      inflightSummaryPromise
    ) {
      inflightVideoSummaryPromises.delete(videoCacheInput);
    }
    resolveInflightSummary(summaryText || "");
  };

  // cachedContext 已命中而 cachedVideoSummary 未命中时，先放行翻译并直接走独立视频总结请求，
  // 既省去重复生成 <context> 的开销，也确保不会因 contextDispatched 阻止非流式回退。
  if (cachedContext) {
    onContextReady?.(cachedContext);
    const summaryWriteGeneration =
      beginVideoSummaryWriteGeneration(videoCacheInput);
    try {
      const summary = await handleSummarize({
        title,
        description,
        transcript: summaryTranscript,
        apiSetting: summaryTargetApi,
        prompt: resolvedSummaryPrompt,
        to,
        signal,
      });
      if (
        summary &&
        isLatestVideoSummaryWriteGeneration(
          videoCacheInput,
          summaryWriteGeneration
        )
      ) {
        // 先等待缓存落盘再清理在途表，避免侧栏在落盘窗口内同时未命中缓存与在途表。
        await safePutHttpCache(videoCacheInput, null, summary);
      }
      finishInflightSummary(summary || "");
      return {
        context: cachedContext,
        summary: summary || "",
      };
    } catch (err) {
      finishInflightSummary("");
      if (!signal?.aborted && err?.name !== "AbortError") {
        logger
          .child("index")
          .warn("video summary generation failed with cached context", err);
        return {
          context: cachedContext,
          summary: "",
        };
      }
      throw err;
    } finally {
      clearVideoSummaryWriteGeneration(videoCacheInput, summaryWriteGeneration);
    }
  }

  // cachedVideoSummary 已命中而 cachedContext 未命中时，立即结算在途总结 Promise，
  // 仅执行轻量上下文分析，避免重跑双任务合并提示词并覆盖已有视频总结缓存。
  if (cachedVideoSummary) {
    finishInflightSummary(cachedVideoSummary);
    const context = await handleSummarize({
      title,
      description,
      transcript,
      apiSetting,
      prompt: defaultContextSummaryPrompt,
      signal,
    });
    if (context) {
      await safePutHttpCache(contextCacheInput, null, context);
      onContextReady?.(context);
    }
    return {
      context: context || "",
      summary: cachedVideoSummary,
    };
  }

  let contextDispatched = false;
  let streamedContextDispatched = false;
  let dispatchedContext = "";
  const emitContextReady = (ctx, { fromStream = false } = {}) => {
    if (contextDispatched || !ctx) return;
    contextDispatched = true;
    if (fromStream) {
      streamedContextDispatched = true;
    }
    dispatchedContext = ctx;
    void safePutHttpCache(contextCacheInput, null, ctx);
    onContextReady?.(ctx);
  };

  const combinedPrompt = buildCombinedContextSummaryPrompt(
    resolvedSummaryPrompt
  );
  const summaryWriteGeneration =
    beginVideoSummaryWriteGeneration(videoCacheInput);
  try {
    let raw = "";
    try {
      raw = await handleSummarize({
        title,
        description,
        transcript,
        apiSetting,
        prompt: combinedPrompt,
        to,
        signal,
        // 仅当本次流式请求已产出并放行 </context> 后才禁用非流式回退，避免首包失败无法回退。
        shouldFallbackOnStreamError: () => !streamedContextDispatched,
        onStreamChunk: (partialText) => {
          if (contextDispatched) return;
          const streamedContext = extractClosedContextBlock(partialText);
          if (streamedContext) {
            emitContextReady(streamedContext, { fromStream: true });
          }
        },
      });
    } catch (err) {
      finishInflightSummary("");
      if (contextDispatched && !signal?.aborted && err?.name !== "AbortError") {
        logger
          .child("index")
          .warn(
            "combined summary stream interrupted after context completed",
            err
          );
        return {
          context: dispatchedContext,
          summary: cachedVideoSummary || "",
        };
      }
      throw err;
    }

    const { context, summary } = parseCombinedContextSummaryResponse(raw);
    if (context) {
      emitContextReady(context);
    }
    if (
      summary &&
      isLatestVideoSummaryWriteGeneration(
        videoCacheInput,
        summaryWriteGeneration
      )
    ) {
      // 先等待缓存落盘再清理在途表，避免侧栏在落盘窗口内同时未命中缓存与在途表。
      await safePutHttpCache(videoCacheInput, null, summary);
    }
    const finalSummary = summary || cachedVideoSummary || "";
    finishInflightSummary(finalSummary);

    return {
      context: context || cachedContext || "",
      summary: finalSummary,
    };
  } finally {
    clearVideoSummaryWriteGeneration(videoCacheInput, summaryWriteGeneration);
  }
};

/**
 * 生成视频总结的确定性缓存签名。
 * 综合视频 ID、接口 slug、模型标识、目标语言、提示词模板内容（系统与用户提示词）以及输入内容（标题、简介、字幕），
 * 确保在字幕补全、元数据变更、修改提示词模板或切换语言时均能生成不同的签名。
 */
export const getVideoSummarySignature = async ({
  videoId = "",
  title = "",
  description = "",
  transcript = "",
  apiSetting = {},
  prompt = {},
  to = "zh-CN",
}) => {
  prompt = resolveSummaryPrompt(apiSetting, prompt);
  const contentToDigest = [
    PROMPT_CACHE_SALT,
    videoId,
    apiSetting?.apiSlug || "",
    apiSetting?.modelRef || apiSetting?.model || "",
    to,
    prompt?.slug || "default",
    prompt?.systemPrompt || "",
    prompt?.userPrompt || "",
    title,
    description,
    transcript,
  ].join("\n---\n");

  const digest =
    apiSetting?.provider || apiSetting?.enabledCapabilities
      ? await providerCacheSignature(apiSetting, "summarize", {
          contentToDigest,
        })
      : await getCacheDigest(contentToDigest, "video_summary_v1");
  const sig = (digest || "").slice(0, 16);
  return `${videoId || "video"}_${apiSetting?.apiSlug || "api"}_${to}_${sig}`;
};

/**
 * 对视频标题、简介和原始字幕原稿生成结构化 Markdown 视频总结 (Video Summary)。
 * 支持使用 BuiltinAI、LocalAI 或网络大模型，支持指定自定义总结提示词和目标语言，支持缓存与强制重新生成。
 */
export const apiSummarizeVideo = async ({
  videoId,
  title,
  description,
  transcript,
  apiSetting,
  prompt,
  to = "zh-CN",
  force = false,
  signal,
}) => {
  if (!supportsApiCapability(apiSetting, "summarize"))
    throw Object.assign(
      new Error("Summary capability is disabled or unsupported."),
      { code: "CAPABILITY_DISABLED" }
    );
  prompt = resolveSummaryPrompt(apiSetting, prompt);
  const summarySig = await getVideoSummarySignature({
    videoId,
    title,
    description,
    transcript,
    apiSetting,
    prompt,
    to,
  });

  const cacheOpts = {
    apiSlug: apiSetting.apiSlug,
    videoId,
    to,
    sig: summarySig,
    type: "video_summary",
  };
  const cacheInput = `${URL_CACHE_CONTEXT}?${queryString.stringify(cacheOpts)}`;

  if (!force) {
    const cache = await getHttpCachePolyfill(cacheInput);
    if (cache) {
      return cache;
    }

    const inflight = inflightVideoSummaryPromises.get(cacheInput);
    if (inflight) {
      const inflightSummary = await awaitWithAbortSignal(inflight, signal);
      if (inflightSummary) {
        return inflightSummary;
      }
      if (signal?.aborted) {
        throw createAbortError();
      }
    }
  }

  const summaryWriteGeneration = beginVideoSummaryWriteGeneration(cacheInput);
  try {
    const summary = await handleSummarize({
      title,
      description,
      transcript,
      apiSetting,
      prompt,
      to,
      signal,
      cacheMode: force ? "refresh" : undefined,
    });

    if (summary) {
      if (
        isLatestVideoSummaryWriteGeneration(cacheInput, summaryWriteGeneration)
      ) {
        await safePutHttpCache(cacheInput, null, summary);
      }
      return summary;
    }

    return "";
  } finally {
    clearVideoSummaryWriteGeneration(cacheInput, summaryWriteGeneration);
  }
};
