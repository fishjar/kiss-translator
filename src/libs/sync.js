import {
  APP_LCNAME,
  KV_SETTING_KEY,
  KV_RULES_KEY,
  KV_WORDS_KEY,
  KV_RULES_SHARE_KEY,
  KV_SALT_SHARE,
  OPT_SYNCTYPE_WEBDAV,
  OPT_SYNCTYPE_GIST,
  OPT_SYNCTYPE_S3,
  STOKEY_SETTING,
  STOKEY_RULES,
  STOKEY_WORDS,
  CURRENT_SETTINGS_VERSION,
  getSettingVersion,
} from "../config";
import {
  getSyncWithDefault,
  putSync,
  updateSyncState,
  storage,
} from "./storage";
import {
  apiSyncData,
  apiCreateGist,
  apiListGists,
  apiGetGist,
  apiUpdateGistFile,
  apiFetchText,
} from "../apis";
import { sha256, removeEndchar } from "./utils";
import { fetchPatcher } from "./fetch";
import { getS3Object, putS3Object } from "./s3";
import { logger } from "./log";
import { encryptSyncValue, decryptSyncValue } from "./syncCrypto";
import {
  enqueueStorageSync,
  enqueueStorageWrite,
  findStorageState,
} from "./storageState";

import { isGm } from "./client";
import {
  canSyncDataset,
  getSyncDataTypes,
  needsWebdavVerification,
  SYNC_DATA_TYPES,
} from "./syncScope";
import { syncTerminology } from "./terminologySync";

let webdavRequestPatched = false;
const allowRequest = () => true;
const ensureUnchanged = (current, expected) => {
  if (
    !current ||
    current.updateAt !== expected.updateAt ||
    current.value !== expected.value
  )
    throw new Error("Cloud data changed during passphrase rotation");
};
const GIST_SYNC_DESCRIPTION = "kiss translator sync files";

let webdavModulePromise = null;
export const loadWebdav = () => {
  if (!webdavModulePromise) {
    webdavModulePromise = import("webdav");
  }
  return webdavModulePromise;
};

/**
 * 确保 WebDAV 库的 request 通道只被补丁一次。
 *
 * @param {Object} webdav 动态加载的 webdav 模块
 * @returns {void}
 */
export const ensureWebdavRequestPatched = (webdav) => {
  if (webdavRequestPatched) return;
  webdavRequestPatched = true;

  // WebDAV 同步只在实际使用前安装补丁，避免模块导入时产生隐式全局副作用。
  webdav.getPatcher().patch("request", (opts) => {
    return fetchPatcher(opts.url, {
      method: opts.method,
      headers: opts.headers,
      body: opts.data,
      // 仅在调用方传入 signal 时透传，避免破坏既有回归测试对参数对象的精确断言。
      ...(opts.signal ? { signal: opts.signal } : {}),
      // PROPFIND shows the current file, so the GET must not come from the HTTP cache.
      cache: "no-store",
    });
  });
};

/**
 * 使用 WebDAV 同步规则或设置数据。
 * @param {Object} data 待同步的数据结构
 * @param {string} data.key 数据保存的唯一键值名 (如 setting/rules)
 * @param {string} data.value 数据序列化后的字符串
 * @param {number} data.updateAt 本地最后更新时间戳
 * @param {Object} params WebDAV 连接参数
 * @param {string} params.syncUrl 云端 WebDAV 地址
 * @param {string} params.syncUser 账号用户名
 * @param {string} params.syncKey 账号密码或应用授权码
 * @returns {Promise<Object>} 返回最终云端与本地同步判定后的最新数据对象
 */
const syncByWebdav = async (
  data,
  { syncUrl, syncUser, syncKey, canRequest = allowRequest },
  { readOnly = false, expected, prepareUpload } = {}
) => {
  const webdav = await loadWebdav();
  ensureWebdavRequestPatched(webdav);

  const client = webdav.createClient(syncUrl, {
    username: syncUser,
    password: syncKey,
  });
  const pathname = `/${APP_LCNAME}`;
  const filename = `/${APP_LCNAME}/${data.key}`;

  // 1. 若云端应用根目录不存在，则创建对应文件夹
  if (!(await canRequest())) return;
  if ((await client.exists(pathname)) === false) {
    if (readOnly) return null;
    if (expected) ensureUnchanged(null, expected);
    if (!(await canRequest())) return;
    await client.createDirectory(pathname);
  }

  // 2. 若云端文件已存在，则读取云端内容，对比 updateAt 时间戳以决定“谁覆盖谁”
  if (!(await canRequest())) return;
  const isExist = await client.exists(filename);
  if (!isExist && readOnly) return null;
  if (!isExist && expected) ensureUnchanged(null, expected);
  if (isExist) {
    if (!(await canRequest())) return;
    const cont = await client.getFileContents(filename, { format: "text" });
    const webData = JSON.parse(cont);

    if (expected) ensureUnchanged(webData, expected);
    else {
      if (readOnly) return webData;
      data = await prepareUpload(webData);
      if (!data) return webData;
    }
  }

  // 3. 若云端没有该文件或本地数据更新，则把本地最新数据上传覆盖云端文件
  if (!(await canRequest())) return;
  const uploaded = await client.putFileContents(
    filename,
    JSON.stringify(data, null, 2)
  );
  // Only a confirmed PUT may advance syncAt. The old userscript stub returned undefined.
  if (uploaded !== true) throw new Error("WebDAV upload was not confirmed");
  return data;
};

/**
 * 通过自建 Worker 转发接口同步数据。
 * @param {Object} data 同步数据
 * @param {Object} params Worker 连接参数
 * @param {string} params.syncUrl 自建 Worker API 的基础路径
 * @param {string} params.syncKey 访问 Worker 的校验密钥
 * @returns {Promise<Object>} 同步后的最新数据
 */
const syncByWorker = async (
  data,
  { syncUrl, syncKey, canRequest = allowRequest },
  { expected, prepareUpload } = {}
) => {
  if (!(await canRequest())) return;
  syncUrl = removeEndchar(syncUrl, "/");
  // Worker keeps the stored value on equal or newer revisions. Advancing
  // by just one lets any intervening edit win, so rotation sees a conflict
  // in the write receipt even when this client's clock is ahead.
  if (expected && data.updateAt > expected.updateAt) {
    data = { ...data, updateAt: expected.updateAt + 1 };
  }
  // A zero revision reads or creates the file. Never submit a newer revision
  // until the current passphrase has actually opened the existing backup.
  if (prepareUpload && data.updateAt > 0) {
    const remote = await apiSyncData(`${syncUrl}/sync`, syncKey, {
      ...data,
      updateAt: 0,
    });
    if (!remote) return;
    data = await prepareUpload(remote);
    if (!data) return remote;
    if (!(await canRequest())) return;
  }
  return await apiSyncData(`${syncUrl}/sync`, syncKey, data);
};

export const getGistId = (input = "") => {
  const value = input.trim();
  if (!value) return "";

  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] || "";
  } catch {
    return value;
  }
};

const findGistByDescription = async (syncKey) => {
  const gists = await apiListGists(syncKey);
  return gists
    .filter((gist) => gist.description === GIST_SYNC_DESCRIPTION)
    .sort((a, b) => {
      const timeA = Date.parse(a.updated_at || a.created_at || 0);
      const timeB = Date.parse(b.updated_at || b.created_at || 0);
      return timeB - timeA;
    })[0];
};

const getGistFilename = (key) => {
  if (key.startsWith("kiss-rules_")) return `sync-rules_${key}`;
  if (key === KV_WORDS_KEY) return `sync-words_${key}`;
  return key;
};

const syncByGist = async (
  data,
  { syncUrl, syncKey, destinationRevision = 0, canRequest = allowRequest },
  { readOnly = false, expected, prepareUpload } = {}
) => {
  let gistId = getGistId(syncUrl);
  const filename = getGistFilename(data.key);

  if (!gistId) {
    if (!(await canRequest())) return;
    const existingGist = await findGistByDescription(syncKey);
    if (existingGist?.id) {
      gistId = existingGist.id;
      await putSync(
        { syncUrl: gistId },
        {
          preserveDestination: true,
          expectedDestinationRevision: destinationRevision,
        }
      );
    }
  }

  if (!gistId) {
    if (!(await canRequest())) return;
    if (readOnly) return null;
    if (expected) ensureUnchanged(null, expected);
    const gist = await apiCreateGist(
      syncKey,
      {
        key: filename,
        content: JSON.stringify(data, null, 2),
      },
      GIST_SYNC_DESCRIPTION
    );
    await putSync(
      { syncUrl: gist.id },
      {
        preserveDestination: true,
        expectedDestinationRevision: destinationRevision,
      }
    );
    return data;
  }

  if (!(await canRequest())) return;
  const gist = await apiGetGist(gistId, syncKey);
  const file = gist.files?.[filename] || gist.files?.[data.key];
  if (!file && readOnly) return null;
  if (!file && expected) ensureUnchanged(null, expected);
  if (file) {
    if (!(await canRequest())) return;
    const fileContent =
      file.truncated || !file.content
        ? await apiFetchText(file.raw_url)
        : file.content;
    const gistData = JSON.parse(fileContent);
    if (expected) ensureUnchanged(gistData, expected);
    else {
      if (readOnly) return gistData;
      data = await prepareUpload(gistData);
      if (!data) return gistData;
    }
  }

  if (!(await canRequest())) return;
  const target = expected && !gist.files[filename] ? data.key : filename;
  await apiUpdateGistFile(
    gistId,
    syncKey,
    target,
    JSON.stringify(data, null, 2)
  );
  return data;
};

/**
 * 通过 S3 兼容对象存储同步数据。
 * 对象键由 s3Prefix（留空默认 kiss-translator）与 data.key 组成，无需预先创建目录。
 */
const syncByS3 = async (
  data,
  {
    syncUrl,
    syncUser,
    syncKey,
    s3Bucket,
    s3Region,
    s3Prefix,
    s3ForcePathStyle,
    canRequest = allowRequest,
  },
  { readOnly = false, expected, prepareUpload } = {}
) => {
  const config = {
    endpoint: syncUrl,
    accessKeyId: syncUser,
    secretAccessKey: syncKey,
    bucket: s3Bucket,
    region: s3Region,
    prefix: s3Prefix,
    forcePathStyle: s3ForcePathStyle,
  };

  if (!(await canRequest())) return;
  const content = await getS3Object(config, data.key);
  if (content === null && readOnly) return null;
  if (content === null && expected) ensureUnchanged(null, expected);
  if (content !== null) {
    const remoteData = JSON.parse(content);
    if (expected) ensureUnchanged(remoteData, expected);
    else {
      if (readOnly) return remoteData;
      data = await prepareUpload(remoteData);
      if (!data) return remoteData;
    }
  }

  if (!(await canRequest())) return;
  await putS3Object(config, data.key, JSON.stringify(data, null, 2));
  return data;
};

/**
 * 将同步包的业务 value 加密，保留 key/updateAt 用于远端文件定位与冲突判断。
 * @param {Object} data 同步包
 * @param {string} syncEncryptKey 同步加密口令
 * @returns {Promise<Object>}
 */
const encryptSyncData = async (data, syncEncryptKey) => ({
  ...data,
  value: await encryptSyncValue(data.value, syncEncryptKey),
});

/**
 * 解密同步包中的 value，并保留是否来自新版密文的标记。
 * @param {Object} data 远端返回的同步包
 * @param {string} syncEncryptKey 同步加密口令
 * @returns {Promise<{data: Object, encrypted: boolean}>}
 */
export const decryptSyncData = async (data, syncEncryptKey) => {
  const {
    value,
    encrypted,
    contentUpdatedAt = data.updateAt,
  } = await decryptSyncValue(data.value, syncEncryptKey);
  if (
    !Number.isSafeInteger(data.updateAt) ||
    !Number.isSafeInteger(contentUpdatedAt) ||
    contentUpdatedAt < 0 ||
    contentUpdatedAt > data.updateAt
  )
    throw new Error("Invalid sync revision");
  return {
    data: {
      ...data,
      updateAt: contentUpdatedAt,
      value,
    },
    encrypted,
  };
};

// Give re-encrypted files a newer transport revision without pretending the
// underlying content was edited at rotation time. Pending edits can then win
// the normal comparison once another client has the new passphrase.
export async function advanceSyncRevision(data, previousRevision, passphrase) {
  const updateAt = Math.max(Date.now(), previousRevision + 1);
  if (!Number.isSafeInteger(updateAt)) throw new Error("Invalid sync revision");
  return {
    key: data.key,
    updateAt,
    value: await encryptSyncValue(data.value, passphrase, data.updateAt),
  };
}

export const isSyncConfigIncomplete = ({
  syncType,
  syncUrl,
  syncUser,
  syncKey,
  syncEncryptKey,
  s3Bucket,
}) =>
  !syncKey ||
  !syncEncryptKey ||
  (syncType !== OPT_SYNCTYPE_GIST && !syncUrl) ||
  (syncType === OPT_SYNCTYPE_WEBDAV && !syncUser) ||
  (syncType === OPT_SYNCTYPE_S3 &&
    (!String(syncUrl || "").trim() ||
      !String(syncUser || "").trim() ||
      !String(syncKey || "").trim() ||
      !String(s3Bucket || "").trim()));

/**
 * 按同步类型分发到 Worker / WebDAV / Gist / S3。
 */
export const syncByType = async (syncType, data, args, options) =>
  syncType === OPT_SYNCTYPE_WEBDAV
    ? await syncByWebdav(data, args, options)
    : syncType === OPT_SYNCTYPE_GIST
      ? await syncByGist(data, args, options)
      : syncType === OPT_SYNCTYPE_S3
        ? await syncByS3(data, args, options)
        : await syncByWorker(data, args, options);

/**
 * 将已经读取成功的旧版明文远端数据，用当前同步加密口令回写成密文。
 */
const migratePlainSyncData = async (syncType, data, args, syncEncryptKey) => {
  const encryptedData = await encryptSyncData(data, syncEncryptKey);
  // A rotation may have completed since the plaintext was downloaded.
  await syncByType(syncType, encryptedData, args, { expected: data });
};

/**
 * 核心同步调度器。根据配置的 syncType（WebDAV / Worker）执行对应的网络同步，
 * 并依据“最新修改时间戳”双向更新本地 Storage 与云端。
 * @param {string} key 存储键值 (如 KV_SETTING_KEY, KV_RULES_KEY)
 * @param {*} value 本地最新的状态数据值
 * @returns {Promise<{value: *, isNew: boolean}|undefined>}
 *          value: 最终判定采用的最新数据值，isNew: 标识该数据是否比本地之前的数据新
 */
export const syncData = async (
  key,
  value,
  {
    persistMeta = true,
    deferCommit = false,
    isRequestCurrent = () => true,
    syncConfig,
    automatic = false,
  } = {}
) => {
  const config = syncConfig || (await getSyncWithDefault());
  const {
    syncType,
    syncUrl,
    syncUser,
    syncKey,
    s3Bucket,
    s3Region,
    s3Prefix,
    s3ForcePathStyle,
    syncEncryptKey,
    syncMeta = {},
    destinationRevision = 0,
  } = config;

  // Recheck at each network boundary and inside the final storage transaction.
  // A selection change must also cancel delayed edits and in-flight downloads.
  const allowed = (current) =>
    canSyncDataset(current, key, automatic) &&
    (current.destinationRevision || 0) === destinationRevision &&
    current.syncEncryptKey === syncEncryptKey;
  const canSync = async () => allowed(await getSyncWithDefault());
  if (
    !isRequestCurrent() ||
    !canSyncDataset(config, key, automatic) ||
    !(await canSync())
  )
    return;

  if (
    key === KV_SETTING_KEY &&
    getSettingVersion(value) > CURRENT_SETTINGS_VERSION
  ) {
    throw new Error(
      "Local settings were written by a newer client; update before syncing"
    );
  }

  // 若未填写必要的同步参数，则直接退出不报错
  if (
    isSyncConfigIncomplete({
      syncType,
      syncUrl,
      syncUser,
      syncKey,
      syncEncryptKey,
      s3Bucket,
    })
  ) {
    return;
  }

  const originalMeta = { ...(syncMeta[key] || {}) };
  const unverified = needsWebdavVerification(syncType, originalMeta);
  let { updateAt = 0, syncAt = 0 } = originalMeta;
  const isFirstSync = syncAt === 0;
  if (isFirstSync && !originalMeta.pendingUpload) {
    updateAt = 0; // 若从未同步过，将更新时间置 0 以触发首次拉取云端
  }

  const data = {
    key,
    value: JSON.stringify(value),
    updateAt,
  };
  const args = {
    syncUrl,
    syncUser,
    syncKey,
    s3Bucket,
    s3Region,
    s3Prefix,
    s3ForcePathStyle,
    destinationRevision,
    canRequest: canSync,
  };

  const encryptedData = await encryptSyncData(data, syncEncryptKey);

  if (!isRequestCurrent()) return;

  if (isFirstSync && persistMeta) {
    let currentDestination = false;
    await updateSyncState((current) => {
      if (!allowed(current)) return;
      currentDestination = true;
      const meta = current.syncMeta?.[key] || {};
      if (meta.firstAttemptAt || meta.syncAt) return;
      return {
        ...current,
        syncMeta: {
          ...current.syncMeta,
          [key]: { ...meta, firstAttemptAt: Date.now() },
        },
      };
    });
    if (!currentDestination || !isRequestCurrent()) return;
  }

  // 根据同步类型执行不同的同步方法
  const storageKey = {
    [KV_SETTING_KEY]: STOKEY_SETTING,
    [KV_RULES_KEY]: STOKEY_RULES,
    [KV_WORDS_KEY]: STOKEY_WORDS,
  }[key];
  // A prior successful sync does not prove the key is still current. Verify
  // the actual remote file before replacing it, including after offline edits.
  let inspected;
  let needsConfirmation = false;
  const prepareUpload = async (remote) => {
    const decoded = await decryptSyncData(remote, syncEncryptKey);
    // An old userscript may have diverged from another device for weeks.
    // Allow automatic creation of missing files, but never overwrite either
    // copy on the first conflicting read without a manual sync.
    if (unverified && automatic && decoded.data.value !== data.value) {
      needsConfirmation = true;
      return null;
    }
    if (decoded.data.updateAt >= updateAt) {
      inspected = { remote, decoded };
      return null;
    }
    const previous = JSON.parse(decoded.data.value);
    if (
      key === KV_SETTING_KEY &&
      getSettingVersion(previous) > CURRENT_SETTINGS_VERSION
    )
      throw new Error(
        "Settings were written by a newer client; update before syncing"
      );
    if (remote.updateAt >= updateAt)
      return advanceSyncRevision(data, remote.updateAt, syncEncryptKey);
    return encryptedData;
  };
  if (!(await canSync())) return;
  const encryptedOrLegacyRes = await syncByType(
    syncType,
    encryptedData,
    {
      ...args,
      canRequest: async () => (await canSync()) && isRequestCurrent(),
    },
    { prepareUpload }
  );

  if (needsConfirmation) return;
  if (!encryptedOrLegacyRes) {
    if (!isRequestCurrent() || !(await canSync())) return;
    throw new Error("sync data got err", key);
  }

  const { data: res, encrypted } =
    inspected?.remote === encryptedOrLegacyRes
      ? inspected.decoded
      : await decryptSyncData(encryptedOrLegacyRes, syncEncryptKey);
  const newVal = JSON.parse(res.value);
  if (
    key === KV_SETTING_KEY &&
    getSettingVersion(newVal) > CURRENT_SETTINGS_VERSION
  ) {
    throw new Error(
      "Settings were written by a newer client; update before syncing"
    );
  }
  // 首次同步时本地与远端时间戳可能同为 0；此时内容不同仍需应用远端数据。
  const isNew =
    res.updateAt > updateAt ||
    ((isFirstSync || unverified) &&
      res.updateAt === updateAt &&
      res.value !== data.value);

  // A deferred consumer accepts the value and its metadata under one guard.
  // Never hold this metadata queue while waiting for another controller queue.
  const commit = async ({
    applyValue = async () => {},
    isCurrent = () => true,
    shouldRetry = () => false,
    getRetryTimestamp = () => 0,
  } = {}) => {
    let accepted = false;
    const retryState = (current) =>
      persistMeta && shouldRetry()
        ? {
            ...current,
            syncMeta: {
              ...current.syncMeta,
              [key]: {
                ...current.syncMeta?.[key],
                updateAt: Math.max(
                  current.syncMeta?.[key]?.updateAt || 0,
                  getRetryTimestamp()
                ),
                pendingUpload: true,
              },
            },
          }
        : undefined;
    await updateSyncState(async (current, transaction) => {
      if (!allowed(current)) return undefined;
      const currentMeta = current.syncMeta?.[key] || {};
      if (
        !isCurrent() ||
        (currentMeta.updateAt || 0) !== (originalMeta.updateAt || 0) ||
        (currentMeta.syncAt || 0) !== (originalMeta.syncAt || 0) ||
        !!currentMeta.pendingUpload !== !!originalMeta.pendingUpload
      ) {
        return retryState(current);
      }
      await applyValue(transaction);
      if (!isCurrent()) {
        transaction.discard(storageKey);
        return retryState(current);
      }
      accepted = true;
      if (!persistMeta) return undefined;
      return {
        ...current,
        syncMeta: {
          ...current.syncMeta,
          [key]: {
            updateAt: res.updateAt,
            syncAt: Date.now(),
            ...(isGm &&
              syncType === OPT_SYNCTYPE_WEBDAV && {
                webdavVerified: true,
              }),
          },
        },
      };
    });
    return accepted;
  };
  const migrateLegacy = async () => {
    if (encrypted) return;
    try {
      if (!(await canSync())) return;
      await migratePlainSyncData(syncType, res, args, syncEncryptKey);
    } catch (error) {
      // A failed follow-up cannot undo an already committed data adoption.
      logger
        .child("sync")
        .warn("Unable to encrypt legacy remote sync data", key, error);
    }
  };
  const result = { value: newVal, isNew };
  if (deferCommit) return { ...result, commit, migrateLegacy };
  if (!(await commit())) return { value, isNew: false };
  await migrateLegacy();
  return result;
};

function syncStoredValue(key, storageKey, options = {}) {
  return enqueueStorageSync(storageKey, async () => {
    if (!canSyncDataset(await getSyncWithDefault(), key, options.automatic))
      return;
    let originalState;
    let originalEditVersion;
    let originalCommittedVersion;
    let value;
    let result;
    let requestConfig;
    const hasNewEdit = () => {
      const currentState = findStorageState(storageKey);
      return (
        (originalState && originalState.editVersion !== originalEditVersion) ||
        (currentState && currentState !== originalState && currentState.dirty)
      );
    };
    const hasCommittedEdit = () => {
      const currentState = findStorageState(storageKey);
      return (
        (originalState &&
          originalState.committedEditVersion !== originalCommittedVersion) ||
        (currentState && currentState !== originalState && currentState.dirty)
      );
    };
    const isCurrent = () => {
      const currentState = findStorageState(storageKey);
      return (
        !hasNewEdit() &&
        !currentState?.hasPendingEdits &&
        !currentState?.isRecovering
      );
    };
    do {
      originalState = findStorageState(storageKey);
      originalEditVersion = originalState?.editVersion;
      originalCommittedVersion = originalState?.committedEditVersion;
      const request = await enqueueStorageWrite(storageKey, () =>
        storage.readSyncSnapshot(storageKey)
      );
      value = request.value;
      requestConfig = request.syncConfig;
      if (hasNewEdit()) continue;
      result = await syncData(key, value, {
        ...options,
        deferCommit: true,
        isRequestCurrent: isCurrent,
        syncConfig: requestConfig,
      });
      if (result || !hasNewEdit()) break;
    } while (true);
    if (!result) return result;
    const commitState = findStorageState(storageKey);
    const enqueueCommit = commitState
      ? commitState.enqueueWrite
      : (operation) => enqueueStorageWrite(storageKey, operation);
    const accepted = await enqueueCommit(async () => {
      const committed = await result.commit({
        applyValue: async (transaction) => {
          if (result.isNew) {
            await transaction.setObj(storageKey, result.value);
          }
        },
        isCurrent,
        shouldRetry: hasCommittedEdit,
        getRetryTimestamp: () =>
          Math.max(
            originalState?.editTimestamp || 0,
            findStorageState(storageKey)?.editTimestamp || 0
          ),
      });
      const currentState = findStorageState(storageKey);
      if (committed && currentState && isCurrent()) {
        if (result.isNew) currentState.acceptValue(result.value);
        else currentState.markSynced(currentState.revision);
      }
      return committed;
    });
    if (!accepted) return;
    await result.migrateLegacy();
    return { value: result.value, isNew: result.isNew };
  });
}

/**
 * 同步用户设置 (Setting)。若云端设置更新，则覆盖本地设置。
 */
const syncSetting = async (options) => {
  return syncStoredValue(KV_SETTING_KEY, STOKEY_SETTING, options);
};

/**
 * 包装错误捕获的设置同步入口，避免网络错误阻断其他逻辑。
 */
export const trySyncSetting = async () => {
  try {
    await syncSetting({ automatic: true });
  } catch (err) {
    logger.child("sync").error("sync setting", err.message);
  }
};

/**
 * 同步规则 (Rules)。若云端规则更新，则覆盖本地规则。
 */
const syncRules = async (options) => {
  return syncStoredValue(KV_RULES_KEY, STOKEY_RULES, options);
};

/**
 * 包装错误捕获的规则同步入口。
 */
export const trySyncRules = async () => {
  try {
    await syncRules({ automatic: true });
  } catch (err) {
    logger.child("sync").error("sync user rules", err.message);
  }
};

/**
 * 同步生词本词汇 (Fav Words)。若云端有更新，则覆盖本地。
 */
const syncWords = async (options) => {
  return syncStoredValue(KV_WORDS_KEY, STOKEY_WORDS, options);
};

/**
 * 包装错误捕获的生词本同步入口。
 */
export const trySyncWords = async () => {
  try {
    await syncWords({ automatic: true });
  } catch (err) {
    logger.child("sync").error("sync fav words", err.message);
  }
};

/**
 * 同步并公开分享当前规则。
 * 将用户的规则数组推送到 Worker 云端服务，并生成一个基于 sha256 签名的唯一订阅分享链接。
 * @param {Object} params
 * @param {Array<Object>} params.rules 待分享的规则数组
 * @param {string} params.syncUrl 分享 Worker 端点
 * @param {string} params.syncKey 分享校验密钥
 * @returns {Promise<string>} 返回生成的规则订阅分享 URL
 */
export const syncShareRules = async ({ rules, syncUrl, syncKey }) => {
  const data = {
    key: KV_RULES_SHARE_KEY,
    value: JSON.stringify(rules, null, 2),
    updateAt: Date.now(),
  };
  const args = {
    syncUrl,
    syncKey,
  };

  // REVIEW: 分享规则采用 Worker 接口，直接将全部规则上传云端
  await syncByWorker(data, args);

  // 利用 SHA256 密钥对生成预共享密钥 (psk) 并加固定盐，保障分享接口的鉴权
  // WARNING: 鉴权参数 psk 暴露在 URL 中作为查询参数。如果用户在非 HTTPS 环境下传输或分享该链接，
  // 可能会因网络中间人嗅探或浏览器历史记录泄露该 psk，存在未授权访问或篡改风险。建议强制提示使用 HTTPS URL。
  const psk = await sha256(syncKey, KV_SALT_SHARE);
  const shareUrl = `${syncUrl}/rules?psk=${psk}`;
  return shareUrl;
};

export const trySyncTerminology = async () => {
  try {
    await syncTerminology(syncData, { automatic: true });
  } catch (err) {
    logger.child("sync").error("sync terminology", err.message);
  }
};

const automaticSync = {
  setting: trySyncSetting,
  rules: trySyncRules,
  words: trySyncWords,
  terminology: trySyncTerminology,
};
export const trySyncSelectedData = async (types = SYNC_DATA_TYPES) => {
  for (const type of types) await automaticSync[type]();
};

// Transactional restores and table edits can outlive the view that initiated
// them. Coalesce their categories and use the same ordered startup operations.
const pendingTypes = new Set();
let syncTimer;
export function scheduleDataSync(types) {
  if (!types.length) return;
  for (const type of types) pendingTypes.add(type);
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    const pending = SYNC_DATA_TYPES.filter((type) => pendingTypes.has(type));
    pendingTypes.clear();
    void trySyncSelectedData(pending);
  }, 3000);
}

export function scheduleTerminologySync() {
  scheduleDataSync(["terminology"]);
}

// Process selected datasets in order so Gist discovery finishes before the
// next file is requested. Each operation still rechecks the current selection.
export const syncSelectedData = async () => {
  const selected = getSyncDataTypes(await getSyncWithDefault());
  const operations = {
    setting: syncSetting,
    rules: syncRules,
    words: syncWords,
    terminology: () => syncTerminology(syncData),
  };
  const result = {};
  for (const type of selected) {
    pendingTypes.delete(type);
    result[type] = await operations[type]();
    if (!result[type]) throw new Error("Sync interrupted by a local change");
  }
  return result;
};
