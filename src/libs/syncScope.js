import {
  KV_RULES_KEY,
  KV_SETTING_KEY,
  KV_WORDS_KEY,
  TERMINOLOGY_SYNC_KEY,
} from "../config/storage";
import { OPT_SYNCTYPE_WEBDAV } from "../config";
import { isGm } from "./client";

// Older userscripts recorded syncAt even when no request left the device.
// Keep the edit revision, but don't trust that receipt until this dataset syncs.
export const needsWebdavVerification = (syncType, meta) =>
  isGm &&
  syncType === OPT_SYNCTYPE_WEBDAV &&
  meta?.syncAt > 0 &&
  !meta.webdavVerified;

/** Per-client sync selection. Large personal terminology libraries stay local by default. */
export const SYNC_DATA_KEYS = {
  setting: KV_SETTING_KEY,
  rules: KV_RULES_KEY,
  words: KV_WORDS_KEY,
  terminology: TERMINOLOGY_SYNC_KEY,
};
export const SYNC_DATA_TYPES = Object.keys(SYNC_DATA_KEYS);
const DEFAULT_SYNC_DATA_TYPES = ["setting", "rules", "words"];

export function getSyncDataTypes(syncConfig = {}) {
  const selected = syncConfig?.syncDataTypes;
  if (selected === undefined) return [...DEFAULT_SYNC_DATA_TYPES];
  if (!Array.isArray(selected)) return [];
  return SYNC_DATA_TYPES.filter((type) => selected.includes(type));
}

export function canSyncDataset(config, key, automatic = false) {
  return (
    (!automatic || config?.autoSync !== false) &&
    getSyncDataTypes(config).some((type) => SYNC_DATA_KEYS[type] === key)
  );
}
