const DEEPL_FREE_URL = "https://oneshot-free.www.deepl.com/v1/translate";
const DEEPL_FREE_MAX_UNITS = 1500;

const deeplSourceCode = (language) => {
  const code = String(language || "")
    .trim()
    .split("-", 1)[0]
    .toLowerCase();
  return code === "auto" ? "" : code;
};

const deeplTargetCode = (language) => {
  const lowered = String(language || "")
    .trim()
    .toLowerCase();
  if (["zh-tw", "zh-hk", "zh-mo", "zh-hant"].includes(lowered)) {
    return "zh-Hant";
  }
  const regionalCodes = {
    "en-gb": "en-GB",
    "pt-pt": "pt-PT",
    "es-419": "es-419",
    "fr-ca": "fr-CA",
    "de-ch": "de-CH",
  };
  if (regionalCodes[lowered]) return regionalCodes[lowered];

  const primary = lowered.split("-", 1)[0];
  return { zh: "zh-Hans", en: "en-US", pt: "pt-BR" }[primary] || primary;
};

const buildDeeplBody = (text, from, to) => ({
  text: [text],
  target_lang: deeplTargetCode(to),
  ...(deeplSourceCode(from) && { source_lang: deeplSourceCode(from) }),
});

export const genDeeplFree = ({ texts, from, toLang, to }) => {
  const text = texts.join(" ");
  // DeepL 的匿名 oneshot 接口按 UTF-16 单元限长，超限请求会被拒绝。
  if (text.length > DEEPL_FREE_MAX_UNITS) {
    throw new Error("DeepL 免费接口单次最多翻译 1500 个字符");
  }

  const headers = {
    Accept: "application/json",
    Authorization: "None",
    "Content-Type": "application/json",
  };
  return {
    url: DEEPL_FREE_URL,
    body: buildDeeplBody(text, from, toLang || to),
    headers,
  };
};

const normalizeText = (text) =>
  String(text || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

export const parseDeeplFreeResponse = (
  response,
  { texts = [], toLang = "" }
) => {
  if (response?.error || response?.errors?.length) {
    throw new Error("DeepL 返回了错误");
  }
  const translation = response?.translations?.[0];
  const result = translation?.text;
  if (typeof result !== "string" || !result.trim()) {
    throw new Error("DeepL 返回了空结果");
  }
  const normalizedResult = result.toLowerCase();
  if (
    normalizedResult.includes("older version of deepl") ||
    normalizedResult.includes("旧版本的 deepl")
  ) {
    throw new Error("DeepL 接口已过期，请更新至最新接口");
  }

  const source = texts.join(" ");
  if (normalizeText(result) === normalizeText(source)) {
    const detected = deeplSourceCode(translation.detected_source_language);
    const target = deeplSourceCode(toLang);
    // 原样回显且目标语言不匹配时，多为接口不支持该目标语言。
    if (!detected || !target || detected !== target) {
      throw new Error("DeepL 未返回译文");
    }
  }
  return [[result, translation.detected_source_language]];
};
