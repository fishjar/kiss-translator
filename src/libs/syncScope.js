import {
  KV_RULES_KEY,
  KV_SETTING_KEY,
  KV_WORDS_KEY,
  TERMINOLOGY_SYNC_KEY,
} from "../config/storage";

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
