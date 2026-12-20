import { isApiConfigured } from "../config/serviceSelection";
import { supportsApiCapability } from "../config/serviceSelection";
import { useCallback, useMemo } from "react";
import {
  DEFAULT_API_LIST,
  API_SPE_TYPES,
  normalizeApiModelListUrls,
  normalizeApiThinkingSettings,
} from "../config";
import { useSetting } from "./Setting";
import { createBuiltinInstance } from "../builtin-plugins";
import { validateBuiltinSettingChanges } from "../builtin-plugins/fields";

// 内部辅助 Hook，获取翻译 API 的排序状态和更新配置的方法
function useApiState() {
  const { setting, updateSetting } = useSetting();
  // 统一排序，所有使用transApis的地方都是按照 sortOrder 从小到大排序好的
  const transApis = useMemo(
    () =>
      [
        ...normalizeApiThinkingSettings(
          normalizeApiModelListUrls(setting?.transApis || [])
        ),
      ].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [setting?.transApis]
  );

  return { transApis, updateSetting };
}

// 统一收拢 API 列表顺序，避免批量修改后留下重复或交叉的 sortOrder。
function normalizeApiOrder(apis = []) {
  const pinnedApis = apis
    .filter((api) => api.sortOrder === -1 && !api.isDisabled)
    .map((api) => ({ ...api, sortOrder: -1 }));
  const normalApis = apis
    .filter((api) => api.sortOrder !== -1 && !api.isDisabled)
    .map((api, index) => ({ ...api, sortOrder: index }));
  const disabledApis = apis
    .filter((api) => api.isDisabled)
    .map((api, index) => ({ ...api, sortOrder: 999 + index }));

  return [...pinnedApis, ...normalApis, ...disabledApis];
}

function getDisplayOrderedApis(apis = []) {
  return [...apis].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
}

export const API_SORT_MODES = Object.freeze({
  CUSTOM: "custom",
  ASC: "asc",
  DESC: "desc",
});

const API_NAME_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function getApiDisplayName(api = {}) {
  const displayName = [api.apiName, api.apiType, api.apiSlug].find(
    (value) => typeof value === "string" && value.trim()
  );

  return displayName?.trim() || "";
}

export function compareApisByDisplayName(
  firstApi,
  secondApi,
  direction = API_SORT_MODES.ASC
) {
  const multiplier = direction === API_SORT_MODES.DESC ? -1 : 1;
  const displayNameComparison = API_NAME_COLLATOR.compare(
    getApiDisplayName(firstApi),
    getApiDisplayName(secondApi)
  );

  if (displayNameComparison !== 0) {
    return displayNameComparison * multiplier;
  }

  return (
    API_NAME_COLLATOR.compare(
      firstApi?.apiSlug || "",
      secondApi?.apiSlug || ""
    ) * multiplier
  );
}

function getAlphabeticallySortableApis(apis = []) {
  return getDisplayOrderedApis(apis).filter(
    (api) => api.sortOrder !== -1 && !api.isDisabled
  );
}

function hasSameApiOrder(firstApis, secondApis) {
  return (
    firstApis.length === secondApis.length &&
    firstApis.every((api, index) => api === secondApis[index])
  );
}

export function getApiSortMode(apis = []) {
  const sortableApis = getAlphabeticallySortableApis(apis);
  const ascendingApis = [...sortableApis].sort((firstApi, secondApi) =>
    compareApisByDisplayName(firstApi, secondApi, API_SORT_MODES.ASC)
  );

  if (hasSameApiOrder(sortableApis, ascendingApis)) {
    return API_SORT_MODES.ASC;
  }

  const descendingApis = [...sortableApis].sort((firstApi, secondApi) =>
    compareApisByDisplayName(firstApi, secondApi, API_SORT_MODES.DESC)
  );

  return hasSameApiOrder(sortableApis, descendingApis)
    ? API_SORT_MODES.DESC
    : API_SORT_MODES.CUSTOM;
}

export function sortApisAlphabetically(
  apis = [],
  direction = API_SORT_MODES.ASC
) {
  const displayOrderedApis = getDisplayOrderedApis(apis);
  const pinnedApis = displayOrderedApis.filter(
    (api) => api.sortOrder === -1 && !api.isDisabled
  );
  const normalApis = displayOrderedApis.filter(
    (api) => api.sortOrder !== -1 && !api.isDisabled
  );
  const disabledApis = displayOrderedApis.filter((api) => api.isDisabled);
  const sortedNormalApis = [...normalApis].sort((firstApi, secondApi) =>
    compareApisByDisplayName(firstApi, secondApi, direction)
  );

  return normalizeApiOrder([
    ...pinnedApis,
    ...sortedNormalApis,
    ...disabledApis,
  ]);
}

/**
 * 翻译 API 列表管理的自定义 Hook，支持列表筛选、新增、复制、删除和字母排序
 */
function getUuid() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  if (
    typeof globalThis !== "undefined" &&
    typeof globalThis.crypto?.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function useApiList() {
  const { transApis, updateSetting } = useApiState();

  // 获取用户添加的自定义 API 列表，按照拼音/字母表排序
  // 过滤掉内置 API (如 google, bing, deeplBuiltin 等)
  const userApis = useMemo(
    () => transApis.filter((api) => !API_SPE_TYPES.builtin.has(api.apiSlug)),
    [transApis]
  );

  // 获取内置 API 列表
  const builtinApis = useMemo(
    () => transApis.filter((api) => API_SPE_TYPES.builtin.has(api.apiSlug)),
    [transApis]
  );

  // 获取所有启用的 API 列表
  const enabledApis = useMemo(
    () =>
      transApis.filter(
        (api) =>
          !api.isDisabled &&
          isApiConfigured(api) &&
          supportsApiCapability(api, "translate")
      ),
    [transApis]
  );

  // 获取所有启用的 AI 类型的 API 列表
  const aiEnabledApis = useMemo(
    () => enabledApis.filter((api) => API_SPE_TYPES.ai.has(api.apiType)),
    [enabledApis]
  );

  // 添加一个新的自定义 API
  const addApi = useCallback(
    (apiType) => {
      if (typeof apiType === "object") {
        updateSetting((prev) => ({
          ...prev,
          transApis: [...(prev?.transApis || []), apiType],
        }));
        return apiType.apiSlug;
      }
      // 找到内置的该 API 类型的默认配置模版
      const defaultApiOpt =
        DEFAULT_API_LIST.find((da) => da.apiType === apiType) || {};
      const uuid = getUuid();
      // 使用类型名拼合 UUID 保证 apiSlug 唯一，代表具体 API 实例
      const apiSlug = `${apiType}_${getUuid()}`;
      const apiName = `${apiType}_${uuid.slice(0, 8)}`;
      const newApi = DEFAULT_API_LIST.some((item) => item.apiType === apiType)
        ? createBuiltinInstance(apiType, apiSlug, apiName)
        : {
            ...defaultApiOpt,
            apiSlug,
            apiName,
            apiType,
            isDisabled: false,
            sortOrder: 0,
          };
      updateSetting((prev) => ({
        ...prev,
        transApis: [...(prev?.transApis || []), newApi],
      }));
      return apiSlug;
    },
    [updateSetting]
  );

  // 复制一份现有的 API 配置，并赋予新的 UUID 作为 Slug
  const copyApi = useCallback(
    (sourceApi) => {
      // 禁止复制已停用的旧脚本插件实例，避免制造新的不可执行实例
      if (sourceApi?.provider?.implementation?.kind === "script") return null;
      const uuid = getUuid();
      const apiSlug = `${sourceApi.apiType}_${uuid}`;
      const apiName = `${sourceApi.apiName} - copy`;
      const newApi = {
        // Configuration and execution snapshots belong to the new instance too.
        ...JSON.parse(JSON.stringify(sourceApi)),
        apiSlug,
        apiName,
      };
      if (
        !sourceApi.provider ||
        sourceApi.provider.implementation?.kind === "native"
      )
        validateBuiltinSettingChanges(
          transApis.find((api) => api.apiSlug === sourceApi.apiSlug) ||
            sourceApi,
          newApi
        );
      updateSetting((prev) => ({
        ...prev,
        transApis: [...(prev?.transApis || []), newApi],
      }));
      return apiSlug;
    },
    [transApis, updateSetting]
  );

  // 批量删除翻译 API。
  const deleteApis = useCallback(
    (apiSlugs) => {
      if (!Array.isArray(apiSlugs) || apiSlugs.length === 0) {
        return;
      }

      updateSetting((prev) => {
        const apiSlugSet = new Set(apiSlugs);

        return {
          ...prev,
          transApis: (prev?.transApis || []).filter(
            (api) => !apiSlugSet.has(api.apiSlug)
          ),
        };
      });
    },
    [updateSetting]
  );

  // 删除一个翻译 API 配置项
  const deleteApi = useCallback(
    (apiSlug) => {
      deleteApis([apiSlug]);
    },
    [deleteApis]
  );

  // 批量置顶已启用的 API；禁用项保持禁用状态，不隐式启用。
  const pinApis = useCallback(
    (apiSlugs) => {
      if (!Array.isArray(apiSlugs) || apiSlugs.length === 0) {
        return;
      }

      updateSetting((prev) => {
        const apiSlugSet = new Set(apiSlugs);
        const nextApis = getDisplayOrderedApis(prev?.transApis || []).map(
          (api) =>
            apiSlugSet.has(api.apiSlug) && !api.isDisabled
              ? { ...api, sortOrder: -1 }
              : api
        );

        return {
          ...prev,
          transApis: normalizeApiOrder(nextApis),
        };
      });
    },
    [updateSetting]
  );

  // 批量禁用 API，并统一放到列表底部。
  const disableApis = useCallback(
    (apiSlugs) => {
      if (!Array.isArray(apiSlugs) || apiSlugs.length === 0) {
        return;
      }

      updateSetting((prev) => {
        const apiSlugSet = new Set(apiSlugs);
        const nextApis = getDisplayOrderedApis(prev?.transApis || []).map(
          (api) =>
            apiSlugSet.has(api.apiSlug)
              ? { ...api, isDisabled: true, sortOrder: 999 }
              : api
        );

        return {
          ...prev,
          transApis: normalizeApiOrder(nextApis),
        };
      });
    },
    [updateSetting]
  );

  // 批量启用 API；已启用项保持原状态，刚启用的项回到常规排序区。
  const enableApis = useCallback(
    (apiSlugs) => {
      if (!Array.isArray(apiSlugs) || apiSlugs.length === 0) {
        return;
      }

      updateSetting((prev) => {
        const apiSlugSet = new Set(apiSlugs);
        const nextApis = getDisplayOrderedApis(prev?.transApis || []).map(
          (api) => {
            if (!apiSlugSet.has(api.apiSlug) || !api.isDisabled) {
              return api;
            }

            return { ...api, isDisabled: false, sortOrder: 0 };
          }
        );

        return {
          ...prev,
          transApis: normalizeApiOrder(nextApis),
        };
      });
    },
    [updateSetting]
  );

  // Sort enabled, non-pinned APIs alphabetically by their visible names.
  const alphaSortApis = useCallback(
    (direction = API_SORT_MODES.ASC) => {
      updateSetting((prev) => {
        return {
          ...prev,
          transApis: sortApisAlphabetically(prev?.transApis || [], direction),
        };
      });
    },
    [updateSetting]
  );

  const reorderApis = useCallback(
    (activeSlug, overSlug) => {
      if (!activeSlug || !overSlug || activeSlug === overSlug) return;

      updateSetting((prev) => {
        const apis = [...(prev?.transApis || [])].sort(
          (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)
        );
        const fromIndex = apis.findIndex((api) => api.apiSlug === activeSlug);
        const toIndex = apis.findIndex((api) => api.apiSlug === overSlug);

        if (fromIndex < 0 || toIndex < 0) {
          return prev;
        }

        const nextApis = [...apis];
        const [movedApi] = nextApis.splice(fromIndex, 1);
        nextApis.splice(toIndex, 0, movedApi);

        return {
          ...prev,
          transApis: normalizeApiOrder(nextApis),
        };
      });
    },
    [updateSetting]
  );

  return {
    transApis,
    userApis,
    builtinApis,
    enabledApis,
    aiEnabledApis,
    addApi,
    copyApi,
    deleteApi,
    deleteApis,
    pinApis,
    disableApis,
    enableApis,
    alphaSortApis,
    reorderApis,
  };
}

/**
 * 针对单个具体 API 配置项管理的自定义 Hook
 * @param {string} apiSlug 目标 API 的唯一标识符
 */
export function useApiItem(apiSlug) {
  const { transApis, updateSetting } = useApiState();

  // 获取当前的 API 详情
  const api = useMemo(
    () => transApis.find((a) => a.apiSlug === apiSlug),
    [transApis, apiSlug]
  );

  // 更新当前 API 项的某些属性数据，并防止 Slug 被意外更改
  const update = useCallback(
    (updateData) => {
      return updateSetting((prev) => ({
        ...prev,
        transApis: (prev?.transApis || []).map((item) =>
          item.apiSlug === apiSlug ? { ...item, ...updateData, apiSlug } : item
        ),
      }));
    },
    [apiSlug, updateSetting]
  );

  // Reset provider options while preserving identity, credentials, and list state.
  const reset = useCallback(() => {
    updateSetting((prev) => ({
      ...prev,
      transApis: (prev?.transApis || []).map((item) => {
        if (item.apiSlug === apiSlug) {
          const defaultApiOpt =
            DEFAULT_API_LIST.find((da) => da.apiType === item.apiType) || {};
          return {
            ...defaultApiOpt,
            apiSlug: item.apiSlug,
            apiName: item.apiName,
            apiType: item.apiType,
            key: item.key,
            isDisabled: Boolean(item.isDisabled),
            sortOrder: item.sortOrder ?? 0,
          };
        }
        return item;
      }),
    }));
  }, [apiSlug, updateSetting]);

  return { api, update, reset };
}
