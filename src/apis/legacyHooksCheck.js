// 旧版创建自定义接口时预填的纯日志示例模板（不会改写请求或响应），升级后不应误阻断
const LEGACY_DEFAULT_REQ_HOOK = `async (args, { url, body, headers, userMsg, method } = {}) => {
  console.log("request hook args:", { args, url, body, headers, userMsg, method });
  // return { url, body, headers, userMsg, method };
};`;

const LEGACY_DEFAULT_RES_HOOK = `async ({ res, ...args }) => {
  console.log("response hook args:", { res, args });
  // const translations = [["你好", "zh"]];
  // const modelMsg = "";
  // return { translations, modelMsg };
};`;

const normalizeLegacyHook = (value) =>
  typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";

/**
 * 判断自定义接口是否包含用户实际编写/修改过的旧版 reqHook 或 resHook。
 * 与旧版内置纯日志示例模板完全一致的字段视为无害，不触发停用阻断。
 */
export function hasCustomLegacyApiHooks(apiSetting) {
  const req = normalizeLegacyHook(apiSetting?.reqHook);
  const res = normalizeLegacyHook(apiSetting?.resHook);
  const hasCustomReq = Boolean(req) && req !== LEGACY_DEFAULT_REQ_HOOK.trim();
  const hasCustomRes = Boolean(res) && res !== LEGACY_DEFAULT_RES_HOOK.trim();
  return hasCustomReq || hasCustomRes;
}
