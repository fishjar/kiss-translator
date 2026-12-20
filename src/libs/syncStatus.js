/**
 * @file syncStatus.js
 * @description WebDAV / S3 同步状态的只读检查与纯状态判定模块。
 * 仅解析远端同步包外层明文元数据（key / updateAt）及加密 envelope 的明文
 * contentUpdatedAt，不解密、不返回、不记录云端业务 value，也不修改任何本地或云端数据。
 */

import { APP_LCNAME, OPT_SYNCTYPE_S3, OPT_SYNCTYPE_WEBDAV } from "../config";
import { scrub } from "./diagnostics/privacy";
import { getS3Object } from "./s3";
import { getSyncWithDefault } from "./storage";
import { ensureWebdavRequestPatched, loadWebdav } from "./sync";
import { parseSyncValueEnvelope } from "./syncCrypto";
import { getSyncDataTypes, SYNC_DATA_KEYS, SYNC_DATA_TYPES } from "./syncScope";

export const INSPECTABLE_SYNC_TYPES = [OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_S3];
export const CLOCK_SKEW_THRESHOLD_MS = 5 * 60 * 1000;
const MAX_ERROR_TEXT_LENGTH = 240;

const isAbortError = (error, signal) =>
  Boolean(signal?.aborted) || error?.name === "AbortError";

const isValidHttpUrl = (value) => {
  try {
    const parsed = new URL(String(value || "").trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

const stripUrlCredentials = (text) =>
  String(text || "").replace(
    /\b(https?:\/\/)([^/\s:@?#]+)(?::([^/\s@?#]*))?@/gi,
    "$1[redacted]@"
  );

const normalizeTimestamp = (value) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;

/**
 * 判断同步后端是否支持本期只读状态检查。
 * @param {string} syncType
 * @returns {boolean}
 */
export const isInspectableSyncType = (syncType) =>
  INSPECTABLE_SYNC_TYPES.includes(syncType);

/**
 * 判断只读检查所需的连接配置是否完整（不需要同步加密口令）。
 * @param {Object} syncConfig
 * @returns {boolean}
 */
export const isInspectConfigComplete = (syncConfig = {}) => {
  const { syncType, syncUrl, syncUser, syncKey, s3Bucket } = syncConfig || {};
  const hasUrl = Boolean(String(syncUrl || "").trim());
  const hasUser = Boolean(String(syncUser || "").trim());
  const hasKey = Boolean(String(syncKey || "").trim());
  if (syncType === OPT_SYNCTYPE_WEBDAV) {
    return hasUrl && hasUser && hasKey;
  }
  if (syncType === OPT_SYNCTYPE_S3) {
    return (
      hasUrl && hasUser && hasKey && Boolean(String(s3Bucket || "").trim())
    );
  }
  return false;
};

/**
 * 归一化本次检查覆盖的数据集顺序（严格跟随 syncScope）。
 * @param {Array<string>|undefined} dataTypes
 * @param {Object} syncConfig
 * @returns {Array<string>}
 */
const resolveDataTypes = (dataTypes, syncConfig = {}) => {
  if (Array.isArray(dataTypes)) {
    return SYNC_DATA_TYPES.filter((type) => dataTypes.includes(type));
  }
  return getSyncDataTypes(syncConfig);
};

/**
 * 对检查过程中的错误信息进行摘要提取与脱敏，确保绝不向 UI 暴露密码、Secret、口令或 URL 凭据。
 * @param {unknown} error
 * @param {Object} [syncConfig]
 * @returns {string}
 */
export const sanitizeSyncInspectError = (error, syncConfig = {}) => {
  const rawMessage =
    typeof error === "string" ? error : error?.message || String(error || "");
  let detail = rawMessage;

  if (rawMessage) {
    try {
      const parsed = JSON.parse(rawMessage);
      if (parsed && typeof parsed.status === "number") {
        const statusPart = `HTTP ${parsed.status}${
          parsed.statusText ? ` ${parsed.statusText}` : ""
        }`;
        detail = statusPart;
      }
    } catch {
      // 非 JSON 错误按原文本继续脱敏。
    }
  } else if (typeof error?.status === "number") {
    detail = `HTTP ${error.status}`;
  }

  const secrets = [
    syncConfig?.syncKey,
    syncConfig?.syncUser,
    syncConfig?.syncEncryptKey,
  ].filter((item) => typeof item === "string" && item.length > 0);

  const sanitized = scrub(stripUrlCredentials(detail), secrets)
    .replace(/\s+/g, " ")
    .trim();

  if (!sanitized) return "Unknown error";
  return sanitized.length > MAX_ERROR_TEXT_LENGTH
    ? `${sanitized.slice(0, MAX_ERROR_TEXT_LENGTH)}...`
    : sanitized;
};

/**
 * 仅解析远端同步包的外层 key / updateAt，以及加密包 envelope 中用于真实内容比较的明文 contentUpdatedAt。
 * 绝不返回、缓存或暴露 value 字段。
 *
 * @param {string} rawText 远端 JSON 文本
 * @param {string} expectedKey 期望的同步键名
 * @returns {{updateAt: number, fileRevision: number}}
 */
export const parseSyncEnvelopeMetadata = (rawText, expectedKey) => {
  if (typeof rawText !== "string") {
    throw new Error("Invalid sync package format");
  }
  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid sync package format");
  }
  if (parsed.key !== expectedKey) {
    throw new Error("Sync package key mismatch");
  }
  if (
    typeof parsed.updateAt !== "number" ||
    !Number.isSafeInteger(parsed.updateAt) ||
    parsed.updateAt < 0
  ) {
    throw new Error("Invalid sync revision");
  }
  if (typeof parsed.value !== "string") {
    throw new Error("Invalid sync package value");
  }

  // 与 decryptSyncData 保持一致：口令轮换会把传输版本推进到外层 updateAt，
  // 而真实内容修改时间保存在加密 envelope 的明文字段 contentUpdatedAt 中。
  const envelope = parseSyncValueEnvelope(parsed.value);
  const contentUpdatedAt = envelope?.contentUpdatedAt;
  if (contentUpdatedAt !== undefined) {
    if (
      typeof contentUpdatedAt !== "number" ||
      !Number.isSafeInteger(contentUpdatedAt) ||
      contentUpdatedAt < 0 ||
      contentUpdatedAt > parsed.updateAt
    ) {
      throw new Error("Invalid sync revision");
    }
    return {
      updateAt: contentUpdatedAt,
      fileRevision: parsed.updateAt,
    };
  }

  return {
    updateAt: parsed.updateAt,
    fileRevision: parsed.updateAt,
  };
};

/**
 * 纯函数：结合本地 syncMeta 与远端只读快照，计算每项状态、时间差、时钟偏移与汇总方向。
 * @param {Object} params
 * @returns {Object}
 */
export const evaluateSyncStatus = ({
  syncType,
  syncMeta = {},
  dataTypes = SYNC_DATA_TYPES,
  remoteByKey = {},
  checkedAt = 0,
  now = Date.now(),
} = {}) => {
  const activeTypes = SYNC_DATA_TYPES.filter((type) =>
    dataTypes.includes(type)
  );
  const items = activeTypes.map((kind) => {
    const key = SYNC_DATA_KEYS[kind];
    const meta = syncMeta?.[key] || {};
    const localUpdateAt = normalizeTimestamp(meta.updateAt);
    const localSyncAt = normalizeTimestamp(meta.syncAt);
    const pendingUpload = Boolean(meta.pendingUpload);
    const firstSync = localSyncAt === 0;
    const remote = remoteByKey?.[key];

    const remoteState =
      remote?.state === "present"
        ? "present"
        : remote?.state === "missing"
          ? "missing"
          : "error";
    const remoteUpdateAt =
      remoteState === "present" ? normalizeTimestamp(remote.updateAt) : null;

    let status;
    if (remoteState === "error") {
      status = "unknown";
    } else if (remoteState === "missing") {
      status = "remote_missing";
    } else if (firstSync && !pendingUpload) {
      // 首次同步且无待上传标记时，syncData 会把本地有效时间视为 0 并优先拉取云端。
      status = "first_sync_remote_preferred";
    } else if (remoteUpdateAt > localUpdateAt) {
      status = "remote_newer";
    } else if (localUpdateAt > remoteUpdateAt) {
      status = "local_newer";
    } else {
      status = "in_sync";
    }

    const diffMs =
      remoteState === "present" && localUpdateAt > 0 && remoteUpdateAt > 0
        ? localUpdateAt - remoteUpdateAt
        : null;
    const clockSkew =
      (localUpdateAt > 0 && localUpdateAt - now > CLOCK_SKEW_THRESHOLD_MS) ||
      (remoteUpdateAt !== null &&
        remoteUpdateAt > 0 &&
        remoteUpdateAt - now > CLOCK_SKEW_THRESHOLD_MS);

    return {
      key,
      kind,
      localUpdateAt,
      localSyncAt,
      pendingUpload,
      firstSync,
      remoteState,
      remoteUpdateAt,
      status,
      diffMs,
      clockSkew,
      ...(remoteState === "error" && {
        error: remote?.error || "Unknown error",
      }),
    };
  });

  const hasClockSkew = items.some((item) => item.clockSkew);
  const errorItems = items.filter((item) => item.status === "unknown");
  const errorCount = errorItems.length;
  const uniqueErrors = [...new Set(errorItems.map((item) => item.error))];
  const sharedError =
    errorCount > 0 && uniqueErrors.length === 1 ? uniqueErrors[0] : "";

  const hasUpload = items.some(
    (item) => item.status === "local_newer" || item.status === "remote_missing"
  );
  const hasDownload = items.some(
    (item) =>
      item.status === "remote_newer" ||
      item.status === "first_sync_remote_preferred"
  );
  const nonSyncDownloadItems = items.filter(
    (item) =>
      item.status === "remote_newer" ||
      item.status === "first_sync_remote_preferred"
  );

  let summary;
  let firstSyncPreferred = false;
  if (items.length === 0) {
    summary = "empty";
  } else if (errorCount === items.length) {
    summary = "error";
  } else if (errorCount > 0) {
    summary = "partial_error";
  } else if (items.every((item) => item.status === "remote_missing")) {
    summary = "remote_missing";
  } else if (items.every((item) => item.status === "in_sync")) {
    summary = "in_sync";
  } else if (hasUpload && hasDownload) {
    summary = "mixed";
  } else if (hasUpload) {
    summary = "local_newer";
  } else {
    summary = "remote_newer";
    firstSyncPreferred =
      nonSyncDownloadItems.length > 0 &&
      nonSyncDownloadItems.every(
        (item) => item.status === "first_sync_remote_preferred"
      );
  }

  return {
    state: "ready",
    syncType,
    checkedAt,
    summary,
    firstSyncPreferred,
    hasClockSkew,
    ...(summary === "error" && sharedError ? { sharedError } : {}),
    items,
  };
};

/**
 * WebDAV 只读采集：
 * - 直接按序发 GET（不先发 PROPFIND exists，正常 3 次请求代替 6 次，降低坚果云等限流风险）；
 * - 首项遇 401 时短路其余项，避免用错误凭据连续请求；
 * - 仅当选中项全部 404 时补发 1 次 exists("/") 验根，区分“真缺备份”与“填错 URL”。
 */
const fetchWebdavRemoteSnapshots = async (
  syncConfig,
  { dataTypes, signal }
) => {
  const { syncUrl, syncUser, syncKey } = syncConfig;
  const remoteByKey = {};

  if (!isValidHttpUrl(syncUrl)) {
    const error = sanitizeSyncInspectError(
      new Error("Invalid WebDAV URL"),
      syncConfig
    );
    for (const type of dataTypes) {
      remoteByKey[SYNC_DATA_KEYS[type]] = { state: "error", error };
    }
    return remoteByKey;
  }

  const webdav = await loadWebdav();
  ensureWebdavRequestPatched(webdav);
  const client = webdav.createClient(syncUrl.trim(), {
    username: syncUser,
    password: syncKey,
  });
  const requestOptions = signal ? { signal } : {};

  let authError = "";
  let allMissing = dataTypes.length > 0;

  for (const type of dataTypes) {
    const key = SYNC_DATA_KEYS[type];
    if (authError) {
      remoteByKey[key] = { state: "error", error: authError };
      allMissing = false;
      continue;
    }

    try {
      const content = await client.getFileContents(`/${APP_LCNAME}/${key}`, {
        format: "text",
        ...requestOptions,
      });
      const metadata = parseSyncEnvelopeMetadata(content, key);
      remoteByKey[key] = {
        state: "present",
        updateAt: metadata.updateAt,
      };
      allMissing = false;
    } catch (error) {
      if (isAbortError(error, signal)) throw error;
      if (error?.status === 404) {
        remoteByKey[key] = { state: "missing" };
        continue;
      }
      allMissing = false;
      const sanitized = sanitizeSyncInspectError(error, syncConfig);
      if (error?.status === 401) {
        authError = sanitized;
      }
      remoteByKey[key] = { state: "error", error: sanitized };
    }
  }

  if (allMissing) {
    try {
      const rootExists = await client.exists("/", requestOptions);
      if (rootExists === false) {
        const error = sanitizeSyncInspectError(
          new Error("WebDAV root path not found"),
          syncConfig
        );
        for (const type of dataTypes) {
          remoteByKey[SYNC_DATA_KEYS[type]] = { state: "error", error };
        }
      }
    } catch (error) {
      if (isAbortError(error, signal)) throw error;
      const sanitized = sanitizeSyncInspectError(error, syncConfig);
      for (const type of dataTypes) {
        remoteByKey[SYNC_DATA_KEYS[type]] = {
          state: "error",
          error: sanitized,
        };
      }
    }
  }

  return remoteByKey;
};

/**
 * S3 只读采集：并行 GET 各选中对象，复用 getS3Object 的严格 NoSuchKey 判定。
 */
const fetchS3RemoteSnapshots = async (syncConfig, { dataTypes, signal }) => {
  const s3Config = {
    endpoint: syncConfig.syncUrl,
    accessKeyId: syncConfig.syncUser,
    secretAccessKey: syncConfig.syncKey,
    bucket: syncConfig.s3Bucket,
    region: syncConfig.s3Region,
    prefix: syncConfig.s3Prefix,
    forcePathStyle: syncConfig.s3ForcePathStyle,
  };
  const remoteByKey = {};

  const settled = await Promise.allSettled(
    dataTypes.map(async (type) => {
      const key = SYNC_DATA_KEYS[type];
      const content = await getS3Object(s3Config, key, { signal });
      if (content === null) {
        return { key, snapshot: { state: "missing" } };
      }
      const metadata = parseSyncEnvelopeMetadata(content, key);
      return {
        key,
        snapshot: { state: "present", updateAt: metadata.updateAt },
      };
    })
  );

  for (let i = 0; i < settled.length; i += 1) {
    const result = settled[i];
    const key = SYNC_DATA_KEYS[dataTypes[i]];
    if (result.status === "fulfilled") {
      remoteByKey[key] = result.value.snapshot;
    } else {
      if (isAbortError(result.reason, signal)) throw result.reason;
      remoteByKey[key] = {
        state: "error",
        error: sanitizeSyncInspectError(result.reason, syncConfig),
      };
    }
  }

  return remoteByKey;
};

/**
 * 仅拉取远端元数据快照，供 UI 结合实时 syncMeta 零请求重算状态。
 * @param {Object} syncConfig
 * @param {Object} [options]
 * @returns {Promise<{checkedAt: number, remoteByKey: Object}>}
 */
export const fetchRemoteSyncSnapshots = async (
  syncConfig,
  { dataTypes, signal } = {}
) => {
  const resolvedTypes = resolveDataTypes(dataTypes, syncConfig);
  const checkedAt = Date.now();
  if (resolvedTypes.length === 0) {
    return { checkedAt, remoteByKey: {} };
  }

  const remoteByKey =
    syncConfig.syncType === OPT_SYNCTYPE_S3
      ? await fetchS3RemoteSnapshots(syncConfig, {
          dataTypes: resolvedTypes,
          signal,
        })
      : await fetchWebdavRemoteSnapshots(syncConfig, {
          dataTypes: resolvedTypes,
          signal,
        });

  return { checkedAt: Date.now(), remoteByKey };
};

/**
 * 同步状态只读检查总入口。
 * 不传 syncConfig 时从持久化配置读取；不改变任何本地数据、元数据或远端对象。
 *
 * @param {Object} [syncConfigInput]
 * @param {Object} [options]
 * @param {Array<string>} [options.dataTypes]
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.now]
 * @returns {Promise<Object>}
 */
export const inspectSyncStatus = async (
  syncConfigInput,
  { dataTypes, signal, now } = {}
) => {
  const syncConfig = syncConfigInput || (await getSyncWithDefault());
  const syncType = syncConfig?.syncType;

  if (!isInspectableSyncType(syncType)) {
    return {
      state: "unsupported",
      syncType,
      checkedAt: 0,
      summary: "unsupported",
      firstSyncPreferred: false,
      hasClockSkew: false,
      items: [],
    };
  }

  if (!isInspectConfigComplete(syncConfig)) {
    return {
      state: "incomplete",
      syncType,
      checkedAt: 0,
      summary: "incomplete",
      firstSyncPreferred: false,
      hasClockSkew: false,
      items: [],
    };
  }

  const resolvedTypes = resolveDataTypes(dataTypes, syncConfig);
  if (resolvedTypes.length === 0) {
    return evaluateSyncStatus({
      syncType,
      syncMeta: syncConfig.syncMeta || {},
      dataTypes: [],
      remoteByKey: {},
      checkedAt: Date.now(),
      now,
    });
  }

  const { checkedAt, remoteByKey } = await fetchRemoteSyncSnapshots(
    syncConfig,
    {
      dataTypes: resolvedTypes,
      signal,
    }
  );

  return evaluateSyncStatus({
    syncType,
    syncMeta: syncConfig.syncMeta || {},
    dataTypes: resolvedTypes,
    remoteByKey,
    checkedAt,
    now,
  });
};
