import {
  CURRENT_SETTINGS_VERSION,
  DEFAULT_API_LIST,
  DEFAULT_SETTING,
  GLOBAL_KEY,
  STOKEY_DISABLED_SUB_RULES,
  STOKEY_FAB,
  STOKEY_RULES,
  STOKEY_SETTING,
  STOKEY_WORDS,
  getSettingVersion,
  migrateSettingToV5,
} from "../config";
import { DEFAULT_FAB } from "../config/fab";
import { projectInstanceConfig } from "../providers/instances";
import {
  normalizeStoredSetting,
  readSyncValue,
  recordSyncEdit,
  withTransaction,
} from "./storage";
import { isSameStorageValue } from "./storageEquality";
import { waitForStorageOperations } from "./storageState";
import { scheduleDataSync } from "./sync";
import { canSyncDataset, SYNC_DATA_KEYS } from "./syncScope";
import { decryptSyncValue, encryptSyncValue } from "./syncCrypto";
import { parseTableFile } from "./terminology";
import {
  TERMINOLOGY_INDEX,
  TERMINOLOGY_SYNC_KEY,
  applyTerminologyDataset,
  exportTerminologyDataset,
  validateTerminologyDataset,
} from "./terminologyStorage";

const FORMAT = "kiss-translator-backup";
const VERSION = 1;
const CREDENTIAL_FIELDS = ["key", "customHeader", "customBody"];
const GROUP_KEYS = {
  setting: [STOKEY_SETTING, STOKEY_FAB, STOKEY_DISABLED_SUB_RULES],
  rules: [STOKEY_RULES],
  words: [STOKEY_WORDS],
  terminology: [TERMINOLOGY_INDEX],
};
export const BACKUP_GROUPS = Object.keys(GROUP_KEYS);
const SETTING_LISTS = {
  transApis: "apiSlug",
  prompts: "slug",
  customStyles: "styleSlug",
  subrulesList: "url",
};
const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const records = (value) => Array.isArray(value) && value.every(isRecord);

function check(valid) {
  if (!valid) throw new Error("Invalid or unsupported backup");
}

function checkStringFields(value, fields) {
  for (const key of fields) {
    if (Object.hasOwn(value, key)) check(typeof value[key] === "string");
  }
}

function validateFab(fab) {
  check(isRecord(fab));
  checkStringFields(fab, ["hideExceptionList"]);
}

function validateSetting(setting, partial) {
  check(isRecord(setting));
  check(
    Object.keys(DEFAULT_SETTING).some(
      (key) => key !== "version" && Object.hasOwn(setting, key)
    )
  );
  if (Object.hasOwn(setting, "version")) {
    const version = Number(setting.version);
    check(
      Number.isInteger(version) &&
        version >= 1 &&
        version <= CURRENT_SETTINGS_VERSION
    );
  }
  if (!partial) check(Array.isArray(setting.transApis));
  checkStringFields(setting, ["uiLang", "blacklist", "csplist", "orilist"]);
  if (Object.hasOwn(setting, "darkMode"))
    check(["boolean", "string"].includes(typeof setting.darkMode));
  for (const [field, id] of Object.entries(SETTING_LISTS)) {
    if (!Object.hasOwn(setting, field)) continue;
    check(records(setting[field]));
    for (const entry of setting[field]) {
      check(typeof entry[id] === "string" && entry[id].trim());
    }
  }
  for (const [key, value] of Object.entries(DEFAULT_SETTING)) {
    if (!Object.hasOwn(setting, key)) continue;
    if (Array.isArray(value)) check(Array.isArray(setting[key]));
    if (isRecord(value)) check(isRecord(setting[key]));
  }
  // Page startup passes these directly to isInBlacklist, which splits text.
  for (const key of ["tranboxSetting", "inputRule", "mouseHoverSetting"]) {
    if (setting[key]) checkStringFields(setting[key], ["blacklist"]);
  }
  for (const api of setting.transApis || []) {
    if (api.termsList !== undefined) check(Array.isArray(api.termsList));
  }
}

// Preserve the full rule schema and order, including fields omitted by the
// subscription rule normalizer. Migrations can place the global rule first.
function validateRules(rules) {
  check(records(rules) && rules.some((rule) => rule.pattern === GLOBAL_KEY));
  const patterns = new Set();
  for (const rule of rules) {
    const pattern = typeof rule.pattern === "string" && rule.pattern.trim();
    check(pattern && !patterns.has(pattern));
    if (rule.termsList !== undefined) check(Array.isArray(rule.termsList));
    patterns.add(pattern);
  }
}

export function backupGroups(data) {
  return BACKUP_GROUPS.filter((group) => Object.hasOwn(data, group));
}

function validateBackup(data) {
  check(data.format === FORMAT && data.formatVersion === VERSION);
  check(backupGroups(data).length > 0);
  if (Object.hasOwn(data, "setting")) {
    validateSetting(data.setting, false);
    validateFab(data.fab);
    if (Object.hasOwn(data, "credentialsOmitted"))
      check(typeof data.credentialsOmitted === "boolean");
    if (Object.hasOwn(data, "disabledSubRules")) {
      check(
        isRecord(data.disabledSubRules) &&
          Object.values(data.disabledSubRules).every(
            (list) =>
              Array.isArray(list) && list.every((p) => typeof p === "string")
          )
      );
    }
  } else {
    check(
      !Object.hasOwn(data, "fab") &&
        !Object.hasOwn(data, "disabledSubRules") &&
        !Object.hasOwn(data, "credentialsOmitted")
    );
  }
  if (Object.hasOwn(data, "rules")) validateRules(data.rules);
  if (Object.hasOwn(data, "words")) {
    check(
      isRecord(data.words) &&
        Object.entries(data.words).every(
          ([word, entry]) =>
            word.trim() &&
            isRecord(entry) &&
            (entry.examples == null || Array.isArray(entry.examples))
        )
    );
  }
  if (Object.hasOwn(data, "terminology")) {
    validateTerminologyDataset(data.terminology);
  }
  return data;
}

function waitForGroups(groups) {
  check(groups.length && groups.every((key) => BACKUP_GROUPS.includes(key)));
  return waitForStorageOperations(groups.flatMap((key) => GROUP_KEYS[key]));
}

// The overview can open while vocabulary is still syncing. Read only the
// directory for the preview so opting out never loads large table bodies.
export async function readBackupSummary(groups = BACKUP_GROUPS) {
  await waitForGroups(groups);
  return withTransaction(async (tx) => {
    const summary = {};
    if (groups.includes("setting")) {
      const { transApis } = await readSyncValue(tx, STOKEY_SETTING);
      summary.hasKeys = transApis.some(hasCredentials);
    }
    if (groups.includes("rules"))
      summary.rules = (await readSyncValue(tx, STOKEY_RULES)).length;
    if (groups.includes("words"))
      summary.words = Object.keys(await readSyncValue(tx, STOKEY_WORDS)).length;
    if (groups.includes("terminology"))
      summary.terminology = (await tx.getObj(TERMINOLOGY_INDEX))?.length ?? 0;
    return summary;
  });
}

function hasCredentials(api) {
  return Boolean(
    // A bundled preset may ship with a public key, even on a fresh profile.
    (api.key &&
      api.key !==
        DEFAULT_API_LIST.find((preset) => preset.apiType === api.apiType)
          ?.key) ||
      api.customHeader ||
      api.customBody ||
      (api.pluginConfig &&
        (!api.provider ||
          Object.values(projectInstanceConfig(api).secrets).some(Boolean)))
  );
}

function omitCredentials(api) {
  const { key, customHeader, customBody, pluginConfig, ...rest } = api;
  if (pluginConfig && api.provider)
    rest.pluginConfig = projectInstanceConfig(api).config;
  return rest;
}

function omittedCredentials(backup) {
  if (!backup.format) return false;
  if (backup.credentialsOmitted !== undefined) return backup.credentialsOmitted;
  // Early v1 exports removed all three fields across every service without
  // recording the checkbox. An explicit empty field still means "clear".
  return backup.setting.transApis.every(
    (api) =>
      !CREDENTIAL_FIELDS.some((field) => Object.hasOwn(api, field)) &&
      !hasCredentials(api)
  );
}

// A slug identifies a record, but is insufficient to authorize reusing its
// credentials. Keep them only for the same service, definition and endpoints.
function restoreCredentials(local, incoming) {
  if (
    !local ||
    [
      "apiType",
      "sourceType",
      "url",
      "modelListUrl",
      "region",
      "reqHook",
      "resHook",
      "provider",
    ].some((key) => !isSameStorageValue(local[key], incoming[key]))
  )
    return incoming;
  const endpoints = local.provider?.permissions?.endpointFields || [];
  if (
    endpoints.some(
      (key) => local.pluginConfig?.[key] !== incoming.pluginConfig?.[key]
    )
  )
    return incoming;
  const restored = { ...incoming };
  for (const key of CREDENTIAL_FIELDS) {
    if (Object.hasOwn(local, key) && !Object.hasOwn(incoming, key))
      restored[key] = local[key];
  }
  if (local.provider && local.pluginConfig && incoming.pluginConfig) {
    restored.pluginConfig = {
      ...projectInstanceConfig(local).secrets,
      ...incoming.pluginConfig,
    };
  }
  return restored;
}

export async function exportOverviewBackup(
  groups = BACKUP_GROUPS,
  { includeKeys = true, password = "" } = {}
) {
  await waitForGroups(groups);
  const data = await withTransaction(async (tx) => {
    const snapshot = {
      format: FORMAT,
      formatVersion: VERSION,
      createdAt: Date.now(),
    };
    if (groups.includes("setting")) {
      const setting = await readSyncValue(tx, STOKEY_SETTING);
      snapshot.credentialsOmitted = !includeKeys;
      snapshot.setting = includeKeys
        ? setting
        : {
            ...setting,
            transApis: setting.transApis.map(omitCredentials),
          };
      snapshot.fab = (await tx.getObj(STOKEY_FAB)) ?? DEFAULT_FAB;
      snapshot.disabledSubRules =
        (await tx.getObj(STOKEY_DISABLED_SUB_RULES)) ?? {};
    }
    if (groups.includes("rules"))
      snapshot.rules = await readSyncValue(tx, STOKEY_RULES);
    if (groups.includes("words"))
      snapshot.words = await readSyncValue(tx, STOKEY_WORDS);
    if (groups.includes("terminology"))
      snapshot.terminology = await exportTerminologyDataset(tx);
    return snapshot;
  });
  const json = JSON.stringify(validateBackup(data));
  return password ? encryptSyncValue(json, password) : json;
}

export function parseOverviewBackup(text) {
  const data = JSON.parse(text);
  const base = { format: FORMAT, formatVersion: VERSION };
  if (Array.isArray(data)) return validateBackup({ ...base, rules: data });
  check(isRecord(data));
  if (data.encrypted === true && typeof data.data === "string")
    return { encrypted: true, text };
  if (data.table && !data.format && !backupGroups(data).length) {
    return validateBackup({
      ...base,
      terminology: { formatVersion: 1, tables: [parseTableFile(text)] },
    });
  }
  // Never fall back to applying an incomplete bundle as a settings patch.
  if (
    ["format", "formatVersion", "encrypted", ...BACKUP_GROUPS].some((key) =>
      Object.hasOwn(data, key)
    )
  ) {
    return validateBackup(data);
  }
  const { fab, ...setting } = data;
  validateSetting(setting, true);
  if (fab !== undefined) validateFab(fab);
  return { setting: { ...setting, version: getSettingVersion(setting) }, fab };
}

export async function unlockOverviewBackup(text, password) {
  const result = await decryptSyncValue(text, password);
  check(result.encrypted);
  return validateBackup(JSON.parse(result.value));
}

// Incoming records take precedence. Use stable identifiers, never names or
// list indexes, so imported service and terminology references still resolve.
function mergeById(local, incoming, key, mergeEntry) {
  const merged = new Map(local.map((item) => [item[key], item]));
  for (const item of incoming) {
    const id = item[key];
    merged.set(id, mergeEntry ? mergeEntry(merged.get(id), item) : item);
  }
  return [...merged.values()];
}

function mergeSettings(current, incoming, credentialsOmitted) {
  // Migrate only the incoming patch. Running migrations on the merged value
  // would also rewrite current services and inject presets absent from the file.
  const patch = { ...migrateSettingToV5(incoming) };
  if (!incoming.transApis) delete patch.transApis;
  else if (patch.transApis.length > incoming.transApis.length) {
    const ids = new Set(incoming.transApis.map((api) => api.apiSlug));
    patch.transApis = patch.transApis.filter((api) => ids.has(api.apiSlug));
  }
  const result = { ...current, ...patch };
  for (const [field, id] of Object.entries(SETTING_LISTS)) {
    if (patch[field])
      result[field] = mergeById(
        current[field],
        patch[field],
        id,
        field === "transApis" && credentialsOmitted
          ? restoreCredentials
          : undefined
      );
  }
  if (patch.subrulesList?.some((source) => source.selected)) {
    const selected = patch.subrulesList.find((source) => source.selected).url;
    result.subrulesList = result.subrulesList.map((source) => ({
      ...source,
      selected: source.url === selected,
    }));
  }
  return result;
}

export async function restoreOverviewBackup(data, groups, mode = "merge") {
  const legacy = !Object.hasOwn(data, "format");
  if (legacy) {
    check(
      mode === "merge" &&
        Object.keys(data).every((key) => key === "setting" || key === "fab")
    );
    validateSetting(data.setting, true);
    if (data.fab !== undefined) validateFab(data.fab);
  } else validateBackup(data);
  check(
    ["merge", "replace"].includes(mode) &&
      groups.every((group) => backupGroups(data).includes(group))
  );
  await waitForGroups(groups);
  const merge = mode === "merge";
  const changed = [];
  // Commit all groups and their local edit timestamps together. The backup
  // cannot choose storage keys, sync destinations or other clients' revisions.
  const sync = await withTransaction(async (tx) => {
    if (groups.includes("setting")) {
      const current = await readSyncValue(tx, STOKEY_SETTING);
      check(getSettingVersion(current) <= CURRENT_SETTINGS_VERSION);
      const setting = merge
        ? mergeSettings(current, data.setting, omittedCredentials(data))
        : data.setting;
      const normalized = normalizeStoredSetting(setting);
      if (!isSameStorageValue(current, normalized)) {
        const receipt = await tx.saveEdit(STOKEY_SETTING, normalized);
        if (receipt.changed) changed.push("setting");
      }
      if (data.fab)
        await tx.saveEdit(STOKEY_FAB, (old) =>
          merge ? { ...old, ...data.fab } : data.fab
        );
      if (data.disabledSubRules) {
        await tx.saveEdit(STOKEY_DISABLED_SUB_RULES, (old) => {
          if (!merge) return data.disabledSubRules;
          const combined = { ...old };
          for (const [url, patterns] of Object.entries(data.disabledSubRules)) {
            combined[url] = [...new Set([...(old?.[url] || []), ...patterns])];
          }
          return combined;
        });
      }
    }
    if (groups.includes("rules")) {
      const receipt = await tx.saveEdit(STOKEY_RULES, (old) => {
        if (!merge) return data.rules;
        const rules = mergeById(old, data.rules, "pattern");
        return [
          ...rules.filter((r) => r.pattern !== GLOBAL_KEY),
          data.rules.find((rule) => rule.pattern === GLOBAL_KEY),
        ];
      });
      if (receipt.changed) changed.push("rules");
    }
    if (groups.includes("words")) {
      const receipt = await tx.saveEdit(STOKEY_WORDS, (old) =>
        merge ? { ...old, ...data.words } : data.words
      );
      if (receipt.changed) changed.push("words");
    }
    if (groups.includes("terminology")) {
      let next = data.terminology;
      if (merge) {
        const current = await exportTerminologyDataset(tx);
        next = {
          ...current,
          tables: mergeById(current.tables, next.tables, "id"),
        };
      }
      if (await applyTerminologyDataset(next, tx)) {
        await recordSyncEdit(tx, TERMINOLOGY_SYNC_KEY);
        changed.push("terminology");
      }
    }
    if (changed.length) {
      // 显式恢复且尚未首次同步的类别需标记 pendingUpload，避免首次自动同步将 updateAt 置 0 后被云端旧副本覆盖
      return tx.updateSyncState((current) => {
        const nextMeta = { ...current.syncMeta };
        let updated = false;
        for (const type of changed) {
          const syncKey = SYNC_DATA_KEYS[type];
          const meta = nextMeta[syncKey];
          if (meta && !meta.syncAt && !meta.pendingUpload) {
            nextMeta[syncKey] = { ...meta, pendingUpload: true };
            updated = true;
          }
        }
        return updated ? { ...current, syncMeta: nextMeta } : undefined;
      });
    }
  });
  // Storage notifications refresh subscribers, but only controller edits
  // normally schedule uploads. Queue these edits after the entire commit.
  if (sync?.syncKey && sync.syncEncryptKey) {
    scheduleDataSync(
      changed.filter((type) => canSyncDataset(sync, SYNC_DATA_KEYS[type], true))
    );
  }
  if (changed.includes("terminology")) {
    globalThis.window?.dispatchEvent(new Event("kiss-terminology-changed"));
  }
}

/** Restore the same local preference group that overview backup exports. */
export async function resetOverviewSettings() {
  await waitForGroups(["setting"]);
  const changed = [];
  const sync = await withTransaction(async (tx) => {
    const setting = normalizeStoredSetting(DEFAULT_SETTING);
    const receipt = await tx.saveEdit(STOKEY_SETTING, setting);
    if (receipt.changed) changed.push("setting");
    await tx.saveEdit(STOKEY_FAB, DEFAULT_FAB);
    await tx.saveEdit(STOKEY_DISABLED_SUB_RULES, {});

    if (!changed.length) return undefined;
    return tx.updateSyncState((current) => {
      const nextMeta = { ...current.syncMeta };
      let updated = false;
      for (const type of changed) {
        const syncKey = SYNC_DATA_KEYS[type];
        const meta = nextMeta[syncKey];
        if (meta && !meta.syncAt && !meta.pendingUpload) {
          nextMeta[syncKey] = { ...meta, pendingUpload: true };
          updated = true;
        }
      }
      return updated ? { ...current, syncMeta: nextMeta } : undefined;
    });
  });

  if (sync?.syncKey && sync.syncEncryptKey) {
    scheduleDataSync(
      changed.filter((type) => canSyncDataset(sync, SYNC_DATA_KEYS[type], true))
    );
  }
  return changed;
}
