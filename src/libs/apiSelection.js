import { supportsApiCapability } from "../config/serviceSelection";

export function getEnabledApis(transApis = []) {
  return transApis
    .map((api, index) => ({ api, index }))
    .filter(
      ({ api }) =>
        api?.apiSlug &&
        !api.isDisabled &&
        supportsApiCapability(api, "translate")
    )
    .sort((a, b) => {
      const orderA = Number(a.api.sortOrder) || 0;
      const orderB = Number(b.api.sortOrder) || 0;
      return orderA - orderB || a.index - b.index;
    })
    .map(({ api }) => api);
}

export function resolveApiSelection(transApis, apiSlug) {
  const enabledApis = getEnabledApis(transApis);
  const direct = enabledApis.find((api) => api.apiSlug === apiSlug);
  if (direct) return direct;
  // 若用户显式指定的服务是仍然存在且未禁用的旧脚本插件，保留原选择以触发 LEGACY_SCRIPT_UNSUPPORTED，
  // 严禁静默改道到 Google 等其他第三方翻译服务
  const legacyScript = (transApis || []).find(
    (api) =>
      api?.apiSlug === apiSlug &&
      !api.isDisabled &&
      api.provider?.implementation?.kind === "script"
  );
  if (legacyScript) return legacyScript;
  return enabledApis[0];
}

export function normalizeRuleApi(rule, transApis) {
  const api = resolveApiSelection(transApis, rule.apiSlug);
  return api && api.apiSlug !== rule.apiSlug
    ? { ...rule, apiSlug: api.apiSlug }
    : rule;
}
