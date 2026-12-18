import {
  CURRENT_SETTINGS_VERSION,
  getSettingVersion,
  OPT_SYNCTYPE_GIST,
  OPT_SYNCTYPE_WEBDAV,
  OPT_SYNCTYPE_WORKER,
  STOKEY_SETTING,
  STOKEY_RULES,
  STOKEY_WORDS,
} from "../config";
import { getSyncWithDefault, putSync, storage } from "./storage";
import { decryptSyncValue, encryptSyncValue } from "./syncCrypto";
import { syncByType } from "./sync";
import { SYNC_DATA_KEYS, SYNC_DATA_TYPES, canSyncDataset } from "./syncScope";
import {
  exportTerminologyDataset,
  validateTerminologyDataset,
} from "./terminologyStorage";

const localKeys = {
  setting: STOKEY_SETTING,
  rules: STOKEY_RULES,
  words: STOKEY_WORDS,
};

// Worker only exposes a read-or-create POST. Never probe an unselected or
// previously unsynced dataset: even an empty placeholder would create a backup.
function workerTypes(config) {
  const known = SYNC_DATA_TYPES.filter(
    (type) => config.syncMeta?.[SYNC_DATA_KEYS[type]]?.syncAt
  );
  if (
    !known.length ||
    known.some((type) => !canSyncDataset(config, SYNC_DATA_KEYS[type]))
  ) {
    throw new Error("sync_worker_rotation_scope");
  }
  return known;
}

export const changeSyncEncryptKey = async ({
  oldEncryptKey,
  newEncryptKey,
}) => {
  const config = await getSyncWithDefault();
  const {
    syncType,
    syncKey,
    syncUrl,
    syncUser,
    destinationRevision = 0,
  } = config;
  if (
    ![OPT_SYNCTYPE_GIST, OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_WORKER].includes(
      syncType
    ) ||
    !syncKey ||
    !oldEncryptKey ||
    !newEncryptKey ||
    (syncType !== OPT_SYNCTYPE_GIST && !syncUrl) ||
    (syncType === OPT_SYNCTYPE_WEBDAV && !syncUser)
  ) {
    throw new Error("sync setting is incomplete");
  }
  const worker = syncType === OPT_SYNCTYPE_WORKER;
  const types = worker ? workerTypes(config) : SYNC_DATA_TYPES;
  const args = {
    syncKey,
    syncUrl,
    syncUser,
    destinationRevision,
    canRequest: async () => {
      const current = await getSyncWithDefault();
      if (
        (current.destinationRevision || 0) !== destinationRevision ||
        current.syncEncryptKey !== config.syncEncryptKey ||
        (worker &&
          types.some((type) => !canSyncDataset(current, SYNC_DATA_KEYS[type])))
      ) {
        throw new Error(
          "Sync configuration changed during passphrase rotation"
        );
      }
      // Discovery may have resolved a previously unspecified Gist ID.
      if (syncType === OPT_SYNCTYPE_GIST && !args.syncUrl)
        args.syncUrl = current.syncUrl;
      return true;
    },
  };
  const pending = [];
  // Validate every existing file before writing any. File transports only
  // rewrap the remote bytes, preserving timestamps and pending local edits.
  for (const type of types) {
    const key = SYNC_DATA_KEYS[type];
    const request = { key, updateAt: 0 };
    if (worker) {
      const local =
        type === "terminology"
          ? await storage.withTransaction(exportTerminologyDataset)
          : (await storage.readSyncSnapshot(localKeys[type])).value;
      request.value = await encryptSyncValue(
        JSON.stringify(local),
        oldEncryptKey
      );
    }
    const remote = await syncByType(syncType, request, args, {
      readOnly: !worker,
    });
    if (remote === null && !worker) continue;
    if (
      remote?.key !== key ||
      !Number.isSafeInteger(remote.updateAt) ||
      remote.updateAt < 0
    ) {
      throw new Error("Invalid sync data");
    }
    // A previous attempt may have written some files before the connection
    // failed. A retry using the same two passwords can finish the remaining files.
    let value;
    let alreadyRotated = false;
    try {
      ({ value } = await decryptSyncValue(remote.value, oldEncryptKey));
    } catch {
      ({ value } = await decryptSyncValue(remote.value, newEncryptKey));
      alreadyRotated = true;
    }
    const parsed = JSON.parse(value);
    if (type === "terminology") validateTerminologyDataset(parsed);
    if (
      type === "setting" &&
      getSettingVersion(parsed) > CURRENT_SETTINGS_VERSION
    )
      throw new Error(
        "Settings were written by a newer client; update before syncing"
      );
    if (alreadyRotated) continue;
    pending.push({
      remote,
      data: {
        key,
        value: await encryptSyncValue(value, newEncryptKey),
        // The Worker requires a strictly newer revision, even for a rewrap.
        updateAt: remote.updateAt + (worker ? 1 : 0),
      },
    });
  }
  for (const { remote, data } of pending) {
    const written = await syncByType(syncType, data, args, {
      expected: remote,
    });
    if (written?.value !== data.value)
      throw new Error("Cloud data changed during passphrase rotation");
  }
  await args.canRequest();
  await putSync(
    { syncEncryptKey: newEncryptKey },
    {
      preserveDestination: true,
      expectedDestinationRevision: destinationRevision,
    }
  );
};
