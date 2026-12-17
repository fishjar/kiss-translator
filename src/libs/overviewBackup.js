import {
  CURRENT_SETTINGS_VERSION,
  DEFAULT_SETTING,
  GLOBAL_KEY,
  STOKEY_FAB,
  STOKEY_RULES,
  STOKEY_SETTING,
  STOKEY_WORDS,
  getSettingVersion,
} from "../config";
import { DEFAULT_FAB } from "../config/fab";
import {
  normalizeStoredSetting,
  readSyncValue,
  withTransaction,
} from "./storage";
import { waitForStorageOperations } from "./storageState";
import { type } from "./utils";

const FORMAT = "kiss-translator-backup";
const FORMAT_VERSION = 1;
const BACKUP_KEYS = [STOKEY_SETTING, STOKEY_FAB, STOKEY_RULES, STOKEY_WORDS];
const isRecord = (value) => type(value) === "object";

// Unlike a rules-only import, a snapshot replaces the ordered list verbatim.
// Do not project through checkRules: that can drop stored fields such as image selectors.
function validateSnapshot({
  format,
  formatVersion,
  setting,
  fab,
  rules,
  words,
}) {
  if (
    format !== FORMAT ||
    formatVersion !== FORMAT_VERSION ||
    !isRecord(setting) ||
    getSettingVersion(setting) > CURRENT_SETTINGS_VERSION ||
    !Array.isArray(setting.transApis) ||
    !setting.transApis.every(isRecord) ||
    !isRecord(fab) ||
    !Array.isArray(rules) ||
    rules.at(-1)?.pattern !== GLOBAL_KEY ||
    !isRecord(words) ||
    !Object.values(words).every(isRecord)
  ) {
    throw new Error("Invalid or unsupported overview backup");
  }
  const patterns = new Set();
  for (const rule of rules) {
    const pattern = typeof rule?.pattern === "string" && rule.pattern.trim();
    if (!pattern || patterns.has(pattern)) {
      throw new Error("Invalid or duplicate rule pattern");
    }
    patterns.add(pattern);
  }
}

export async function exportOverviewBackup() {
  // Vocabulary may still be syncing in the background when Overview unlocks.
  await waitForStorageOperations(BACKUP_KEYS);
  const snapshot = await withTransaction(async (transaction) => ({
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    setting: await readSyncValue(transaction, STOKEY_SETTING),
    fab: (await transaction.getObj(STOKEY_FAB)) ?? DEFAULT_FAB,
    rules: await readSyncValue(transaction, STOKEY_RULES),
    words: await readSyncValue(transaction, STOKEY_WORDS),
  }));
  validateSnapshot(snapshot);
  return JSON.stringify(snapshot, null, 2);
}

export function parseOverviewBackup(text) {
  const data = JSON.parse(text);
  if (!isRecord(data)) throw new Error("Expected a settings or backup file");
  // Never pass an incomplete or newer bundle to the flat settings importer.
  if (
    ["format", "formatVersion", "setting", "rules", "words"].some((key) =>
      Object.hasOwn(data, key)
    )
  ) {
    validateSnapshot(data);
    return data;
  }

  const { fab, ...setting } = data;
  if (
    !Object.keys(setting).some((key) => Object.hasOwn(DEFAULT_SETTING, key)) ||
    getSettingVersion(setting) > CURRENT_SETTINGS_VERSION
  ) {
    throw new Error("Invalid or unsupported settings file");
  }
  // Determine the old schema before merging with current settings.
  return {
    setting: { ...setting, version: getSettingVersion(setting) },
    fab: isRecord(fab) ? fab : undefined,
  };
}

export async function restoreOverviewBackup(snapshot, selected) {
  validateSnapshot(snapshot);
  await waitForStorageOperations(BACKUP_KEYS);
  // Stage all selected changes together. saveEdit maintains the local sync
  // timestamps without importing another device's sync credentials or metadata.
  await withTransaction(async (transaction) => {
    if (selected.has("setting")) {
      await transaction.saveEdit(
        STOKEY_SETTING,
        normalizeStoredSetting(snapshot.setting)
      );
      await transaction.saveEdit(STOKEY_FAB, snapshot.fab);
    }
    if (selected.has("rules"))
      await transaction.saveEdit(STOKEY_RULES, snapshot.rules);
    if (selected.has("words"))
      await transaction.saveEdit(STOKEY_WORDS, snapshot.words);
  });
}
