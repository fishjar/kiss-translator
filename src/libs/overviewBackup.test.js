import {
  CURRENT_SETTINGS_VERSION,
  DEFAULT_SETTING,
  DEFAULT_RULES,
  KV_RULES_KEY,
  KV_SETTING_KEY,
  KV_WORDS_KEY,
  STOKEY_FAB,
  STOKEY_DISABLED_SUB_RULES,
  STOKEY_RULES,
  STOKEY_SETTING,
  STOKEY_SYNC,
  STOKEY_WORDS,
} from "../config";
import { DEFAULT_FAB } from "../config/fab";
import { storage } from "./storage";
import {
  exportTerminologyDataset,
  saveTerminologyTable,
  TERMINOLOGY_INDEX,
  TERMINOLOGY_SYNC_KEY,
} from "./terminologyStorage";
import { exportTableFile } from "./terminology";
import { enqueueStorageSync, enqueueStorageWrite } from "./storageState";
import { scheduleDataSync } from "./sync";
import {
  exportOverviewBackup,
  parseOverviewBackup,
  readBackupSummary,
  unlockOverviewBackup,
  restoreOverviewBackup,
  resetOverviewSettings,
} from "./overviewBackup";

jest.mock("./client", () => ({ isExt: false, isGm: false }));
jest.mock("./browser", () => ({}));
jest.mock("./sync", () => ({ scheduleDataSync: jest.fn() }));

const all = ["setting", "rules", "words", "terminology"];
const rules = [
  { pattern: "docs.example.org", enabled: false, selector: "article" },
  { pattern: "example.org", imageSelector: ".photo" },
  {
    pattern: "*",
    transOnly: "true",
    imageTransOpen: "false",
    imageMinWidth: 240,
  },
];
const words = {
  library: {
    createdAt: 42,
    definition: "图书馆",
    examples: ["A public library"],
    source: { sentence: "The library opens.", url: "https://example.org/" },
  },
};
const fab = { isHide: true, opacity: 0.5 };

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

async function createBackup() {
  await storage.setObj(STOKEY_SETTING, {
    version: CURRENT_SETTINGS_VERSION,
    uiLang: "zh",
    subrulesList: [{ url: "https://example.org/rules", selected: true }],
  });
  await storage.setObj(STOKEY_RULES, rules);
  await storage.setObj(STOKEY_WORDS, words);
  await storage.setObj(STOKEY_FAB, fab);
  return parseOverviewBackup(await exportOverviewBackup());
}

test("exports four groups plus local preferences without sync credentials", async () => {
  await storage.setObj(STOKEY_SYNC, { syncUser: "local-only", syncMeta: {} });
  const backup = await createBackup();
  expect(backup).toEqual({
    format: "kiss-translator-backup",
    formatVersion: 1,
    createdAt: expect.any(Number),
    credentialsOmitted: false,
    disabledSubRules: {},
    terminology: { formatVersion: 1, tables: [] },
    setting: (await storage.readSyncSnapshot(STOKEY_SETTING)).value,
    rules: (await storage.readSyncSnapshot(STOKEY_RULES)).value,
    words: (await storage.readSyncSnapshot(STOKEY_WORDS)).value,
    fab,
  });
  expect(JSON.stringify(backup)).not.toContain("local-only");
});

test("reads defaults without creating stored values or sync metadata", async () => {
  expect(parseOverviewBackup(await exportOverviewBackup())).toMatchObject({
    setting: { version: CURRENT_SETTINGS_VERSION },
    rules: DEFAULT_RULES,
    words: {},
    fab: DEFAULT_FAB,
  });
  expect(localStorage.length).toBe(0);
});

test("resets the settings backup group and preserves user data and sync credentials", async () => {
  const backup = await createBackup();
  await storage.setObj(STOKEY_SETTING, {
    ...backup.setting,
    transApis: [{ apiSlug: "custom", key: "fixture" }],
    prompts: [{ slug: "custom-prompt" }],
    customStyles: [{ styleSlug: "custom-style" }],
  });
  await storage.setObj(STOKEY_DISABLED_SUB_RULES, {
    "https://example.org/rules": ["example.org"],
  });
  await storage.setObj(STOKEY_SYNC, {
    syncKey: "sync-token",
    syncEncryptKey: "sync-passphrase",
    syncDataTypes: ["setting"],
    syncMeta: {},
  });
  scheduleDataSync.mockClear();

  await resetOverviewSettings();

  const setting = await storage.getObj(STOKEY_SETTING);
  expect(setting).toMatchObject({
    version: CURRENT_SETTINGS_VERSION,
    uiLang: "zh",
    prompts: [],
    customStyles: DEFAULT_SETTING.customStyles,
    subrulesList: DEFAULT_SETTING.subrulesList,
  });
  expect(setting.transApis).toEqual(DEFAULT_SETTING.transApis);
  expect(await storage.getObj(STOKEY_FAB)).toEqual(DEFAULT_FAB);
  expect(await storage.getObj(STOKEY_DISABLED_SUB_RULES)).toEqual({});
  expect(await storage.getObj(STOKEY_RULES)).toEqual(rules);
  expect(await storage.getObj(STOKEY_WORDS)).toEqual(words);

  const sync = await storage.getObj(STOKEY_SYNC);
  expect(sync).toMatchObject({
    syncKey: "sync-token",
    syncEncryptKey: "sync-passphrase",
  });
  expect(sync.syncMeta[KV_SETTING_KEY]).toMatchObject({ pendingUpload: true });
  expect(scheduleDataSync).toHaveBeenCalledWith(["setting"]);
  await resetOverviewSettings();
  expect(await storage.getObj(STOKEY_SYNC)).toEqual(sync);
  expect(scheduleDataSync).toHaveBeenCalledTimes(1);
});

test("keeps a cleared recognition service until an explicit reset", async () => {
  await storage.setObj(STOKEY_SETTING, {
    version: CURRENT_SETTINGS_VERSION,
    imageTranslateSetting: { recognitionService: null },
  });
  const backup = parseOverviewBackup(await exportOverviewBackup(["setting"]));
  expect(backup.setting.imageTranslateSetting.recognitionService).toBeNull();
  await resetOverviewSettings();
  expect((await storage.getObj(STOKEY_SETTING)).imageTranslateSetting).toEqual(
    DEFAULT_SETTING.imageTranslateSetting
  );
});

test("resetting only local preferences does not mark equivalent settings for upload", async () => {
  const stored = { version: CURRENT_SETTINGS_VERSION, uiLang: "ja" };
  await storage.setObj(STOKEY_SETTING, stored);
  await storage.setObj(STOKEY_FAB, fab);
  await resetOverviewSettings();
  expect(await storage.getObj(STOKEY_SETTING)).toEqual(stored);
  expect(await storage.getObj(STOKEY_FAB)).toEqual(DEFAULT_FAB);
  expect(await storage.getObj(STOKEY_SYNC)).toBeNull();
});

test("reset refuses a newer settings version before changing any preferences", async () => {
  const newer = { version: CURRENT_SETTINGS_VERSION + 1, futureField: true };
  await storage.setObj(STOKEY_SETTING, newer);
  await storage.setObj(STOKEY_FAB, fab);
  await expect(resetOverviewSettings()).rejects.toThrow();
  expect(await storage.getObj(STOKEY_SETTING)).toEqual(newer);
  expect(await storage.getObj(STOKEY_FAB)).toEqual(fab);
  expect(await storage.getObj(STOKEY_SYNC)).toBeNull();
});

test("reset respects disabled automatic sync for a selected dataset", async () => {
  await createBackup();
  await storage.setObj(STOKEY_SYNC, {
    autoSync: false,
    syncKey: "fixture",
    syncEncryptKey: "fixture",
    syncDataTypes: ["setting"],
    syncMeta: { [KV_SETTING_KEY]: { syncAt: 10, updateAt: 5 } },
  });
  scheduleDataSync.mockClear();
  await resetOverviewSettings();
  expect(scheduleDataSync).not.toHaveBeenCalled();
  const { syncMeta } = await storage.getObj(STOKEY_SYNC);
  expect(syncMeta[KV_SETTING_KEY].syncAt).toBe(10);
  expect(syncMeta[KV_SETTING_KEY].updateAt).toBeGreaterThan(5);
});

test("local-only reset without configured sync credentials does not mark pendingUpload", async () => {
  await storage.setObj(STOKEY_SETTING, {
    version: CURRENT_SETTINGS_VERSION,
    darkMode: true,
  });

  await resetOverviewSettings();

  const sync = await storage.getObj(STOKEY_SYNC);
  expect(sync.syncMeta[KV_SETTING_KEY].pendingUpload).toBeFalsy();
  expect(scheduleDataSync).not.toHaveBeenCalled();
});

test("includes pending rule edits and background vocabulary synchronization", async () => {
  const edit = enqueueStorageWrite(STOKEY_RULES, () =>
    storage.setObj(STOKEY_RULES, rules)
  );
  const sync = enqueueStorageSync(STOKEY_WORDS, async () => {
    await edit;
    await storage.setObj(STOKEY_WORDS, words);
  });
  const backup = parseOverviewBackup(await exportOverviewBackup());
  await sync;
  expect(backup).toMatchObject({ rules, words });
});

test("replaces selected datasets intact and keeps local sync state separate", async () => {
  const backup = await createBackup();
  localStorage.clear();
  await storage.setObj(STOKEY_SYNC, {
    syncUser: "destination",
    syncMeta: { [KV_RULES_KEY]: { syncAt: 1, updateAt: 5 } },
  });
  await storage.setObj(STOKEY_RULES, [{ pattern: "old" }, ...DEFAULT_RULES]);
  await storage.setObj(STOKEY_WORDS, { old: {} });
  await restoreOverviewBackup(backup, all, "replace");
  expect(await storage.getObj(STOKEY_SETTING)).toEqual(backup.setting);
  expect(await storage.getObj(STOKEY_FAB)).toEqual(fab);
  expect(await storage.getObj(STOKEY_RULES)).toEqual(rules);
  expect(await storage.getObj(STOKEY_WORDS)).toEqual(words);
  const sync = await storage.getObj(STOKEY_SYNC);
  expect(sync.syncUser).toBe("destination");
  expect(sync.syncMeta).toEqual({
    [KV_SETTING_KEY]: { updateAt: expect.any(Number), pendingUpload: true },
    [KV_RULES_KEY]: { syncAt: 1, updateAt: expect.any(Number) },
    [KV_WORDS_KEY]: { updateAt: expect.any(Number), pendingUpload: true },
  });
  expect(sync.syncMeta[KV_RULES_KEY].updateAt).toBeGreaterThan(5);
  await restoreOverviewBackup(backup, all, "replace");
  expect(await storage.getObj(STOKEY_SYNC)).toEqual(sync);
});

test("restores an empty vocabulary without touching unselected groups", async () => {
  const empty = parseOverviewBackup(await exportOverviewBackup());
  await createBackup();
  await restoreOverviewBackup(empty, ["words"], "replace");
  expect(await storage.getObj(STOKEY_WORDS)).toEqual({});
  expect(await storage.getObj(STOKEY_RULES)).toEqual(rules);
  expect(await storage.getObj(STOKEY_FAB)).toEqual(fab);
  expect(await storage.getObj(STOKEY_SETTING)).toMatchObject({ uiLang: "zh" });
  expect(Object.keys((await storage.getObj(STOKEY_SYNC)).syncMeta)).toEqual([
    KV_WORDS_KEY,
  ]);
});

test.each([
  { formatVersion: 2 },
  { format: undefined },
  { setting: { version: CURRENT_SETTINGS_VERSION + 1, transApis: [] } },
  { setting: { transApis: [], subrulesList: [{}] } },
  { setting: { transApis: [], blacklist: ["example.org"] } },
  { setting: { transApis: [], mouseHoverSetting: { blacklist: false } } },
  { setting: { transApis: [], inputRule: { blacklist: null } } },
  { setting: { transApis: [], tranboxSetting: { blacklist: [] } } },
  { fab: { hideExceptionList: [] } },
  { rules: [{ pattern: "missing-global" }] },
  { rules: [{ pattern: "*" }, { pattern: "*" }] },
  { rules: [null, { pattern: "*" }] },
  { fab: [] },
  { words: [] },
  { words: { invalid: null } },
  { words: { invalid: { examples: "invalid" } } },
  { terminology: { formatVersion: 2, tables: [] } },
  { setting: { transApis: [], prompts: [null] } },
  { setting: { transApis: [], autoTranslateLangs: "zh-CN" } },
  { disabledSubRules: { invalid: [123] } },
])("rejects malformed snapshots before writing %p", async (patch) => {
  const backup = { ...(await createBackup()), ...patch };
  localStorage.clear();
  expect(() => parseOverviewBackup(JSON.stringify(backup))).toThrow();
  await expect(restoreOverviewBackup(backup, all)).rejects.toThrow();
  expect(localStorage.length).toBe(0);
});

const table = (id, terms = "apple,苹果") => ({
  id,
  name: id,
  terms,
  aiTerms: "AI,人工智能",
  description: "",
  normalMatchMode: "auto",
});

test("does not read terminology bodies for previews or unrelated exports", async () => {
  await storage.setObj(TERMINOLOGY_INDEX, [{ id: "missing" }]);
  expect(await readBackupSummary()).toMatchObject({ terminology: 1 });
  const backup = JSON.parse(await exportOverviewBackup(["words"]));
  expect(backup).toEqual({
    format: "kiss-translator-backup",
    formatVersion: 1,
    createdAt: expect.any(Number),
    words: {},
  });
  await expect(exportOverviewBackup(["terminology"])).rejects.toThrow();
  await expect(exportOverviewBackup([])).rejects.toThrow();
  await expect(restoreOverviewBackup(backup, ["rules"])).rejects.toThrow();
  await expect(restoreOverviewBackup(backup, [])).rejects.toThrow();
  expect(await storage.getObj(STOKEY_SYNC)).toBeNull();
});

test("a valid replacement repairs a missing table while merge refuses to discard it", async () => {
  await saveTerminologyTable(table("one"));
  const backup = parseOverviewBackup(
    await exportOverviewBackup(["terminology"])
  );
  await storage.del("kiss_terminology_table:one");
  const before = await storage.getObj(STOKEY_SYNC);
  await expect(
    restoreOverviewBackup(backup, ["terminology"])
  ).rejects.toThrow();
  expect(await storage.getObj(STOKEY_SYNC)).toEqual(before);
  await restoreOverviewBackup(backup, ["terminology"], "replace");
  expect(await exportTerminologyDataset()).toEqual(backup.terminology);
  const repaired = await storage.getObj(STOKEY_SYNC);
  expect(repaired.syncMeta[TERMINOLOGY_SYNC_KEY].updateAt).toBeGreaterThan(
    before.syncMeta[TERMINOLOGY_SYNC_KEY].updateAt
  );
  await restoreOverviewBackup(backup, ["terminology"], "replace");
  expect(await storage.getObj(STOKEY_SYNC)).toEqual(repaired);
});

test("merges by identifiers without dropping word metadata, table references or the global rule", async () => {
  await saveTerminologyTable(table("one"));
  await storage.setObj(STOKEY_DISABLED_SUB_RULES, {
    "https://example.org/rules": ["a"],
  });
  const backup = await createBackup();
  backup.rules[0].termsList = ["one"];
  await storage.setObj(STOKEY_RULES, [
    { pattern: "old" },
    { pattern: "docs.example.org" },
    ...DEFAULT_RULES,
  ]);
  await storage.setObj(STOKEY_WORDS, { old: {}, library: { createdAt: 1 } });
  await storage.setObj(STOKEY_SETTING, {
    version: CURRENT_SETTINGS_VERSION,
    transApis: [{ apiSlug: "local" }],
    subrulesList: [{ url: "old", selected: true }],
  });
  await storage.setObj(STOKEY_DISABLED_SUB_RULES, { old: ["b"] });
  await saveTerminologyTable(table("one", "pear,梨"));
  await saveTerminologyTable(table("two"));
  const before = (await storage.getObj(STOKEY_SYNC)).syncMeta[
    TERMINOLOGY_SYNC_KEY
  ];
  await restoreOverviewBackup(backup, all);
  expect(await storage.getObj(STOKEY_RULES)).toEqual([
    { pattern: "old" },
    ...backup.rules,
  ]);
  expect(await storage.getObj(STOKEY_WORDS)).toEqual({ old: {}, ...words });
  expect((await storage.getObj(STOKEY_SETTING)).transApis[0].apiSlug).toBe(
    "local"
  );
  expect((await storage.getObj(STOKEY_SETTING)).subrulesList).toEqual([
    { url: "old", selected: false },
    ...backup.setting.subrulesList,
  ]);
  expect(await storage.getObj(STOKEY_DISABLED_SUB_RULES)).toEqual({
    old: ["b"],
    ...backup.disabledSubRules,
  });
  expect((await exportTerminologyDataset()).tables).toEqual([
    table("one"),
    table("two"),
  ]);
  const after = (await storage.getObj(STOKEY_SYNC)).syncMeta[
    TERMINOLOGY_SYNC_KEY
  ];
  expect(after.updateAt).toBeGreaterThan(before.updateAt);
  await restoreOverviewBackup(backup, ["terminology"]);
  expect(
    (await storage.getObj(STOKEY_SYNC)).syncMeta[TERMINOLOGY_SYNC_KEY]
  ).toEqual(after);
  await restoreOverviewBackup(backup, ["terminology"], "replace");
  expect(await exportTerminologyDataset()).toEqual(backup.terminology);
});

test("round-trips older rule lists with a leading global rule", async () => {
  const previous = [...rules].reverse();
  await storage.setObj(STOKEY_RULES, previous);
  const backup = parseOverviewBackup(await exportOverviewBackup(["rules"]));
  localStorage.clear();
  await restoreOverviewBackup(backup, ["rules"], "replace");
  expect(await storage.getObj(STOKEY_RULES)).toEqual(previous);
  await restoreOverviewBackup(backup, ["rules"]);
  expect(await storage.getObj(STOKEY_RULES)).toEqual([
    ...previous.slice(1),
    previous[0],
  ]);
});

test("reads previous single-table, rule array, and flat settings JSON formats", async () => {
  expect(
    parseOverviewBackup(exportTableFile(table("one"))).terminology.tables
  ).toEqual([table("one")]);
  expect(parseOverviewBackup(JSON.stringify(rules)).rules).toEqual(rules);
  const old = parseOverviewBackup(
    JSON.stringify({ fab, uiLang: "zh", darkMode: true })
  );
  expect(old.setting.version).toBe(1);
  await storage.setObj(STOKEY_FAB, { size: 48 });
  await restoreOverviewBackup(old, ["setting"]);
  expect(await storage.getObj(STOKEY_FAB)).toEqual({ size: 48, ...fab });
  expect(await storage.getObj(STOKEY_SETTING)).toMatchObject({
    uiLang: "zh",
    version: CURRENT_SETTINGS_VERSION,
  });
  expect(() => parseOverviewBackup('{"random":1}')).toThrow();
  expect(() => parseOverviewBackup('{"version":1}')).toThrow();
  expect(() => parseOverviewBackup('{"blacklist":[]}')).toThrow();
  expect(() =>
    parseOverviewBackup('{"uiLang":"en","fab":{"hideExceptionList":{}}}')
  ).toThrow();
});

test("flat backups merge by ID without injecting presets or dropping local-only records", async () => {
  const local = {
    version: CURRENT_SETTINGS_VERSION,
    uiLang: "zh",
    transApis: [{ apiSlug: "local" }, { apiSlug: "both", apiName: "old" }],
    prompts: [{ slug: "prompt" }],
    customStyles: [{ styleSlug: "style" }],
    subrulesList: [{ url: "local", selected: true }],
  };
  await storage.setObj(STOKEY_SETTING, local);
  const file = parseOverviewBackup(
    JSON.stringify({
      transApis: [{ apiSlug: "other" }, { apiSlug: "both", apiName: "new" }],
      prompts: [],
      customStyles: [],
      subrulesList: [{ url: "imported", selected: true }],
    })
  );
  await restoreOverviewBackup(file, ["setting"]);
  const result = await storage.getObj(STOKEY_SETTING);
  expect(result.transApis.map((api) => api.apiSlug)).toEqual([
    "local",
    "both",
    "other",
  ]);
  expect(result.transApis[1].apiName).toBe("new");
  expect(result).toMatchObject({
    version: CURRENT_SETTINGS_VERSION,
    uiLang: local.uiLang,
    prompts: local.prompts,
    customStyles: local.customStyles,
    subrulesList: [
      { url: "local", selected: false },
      { url: "imported", selected: true },
    ],
  });
  await restoreOverviewBackup(parseOverviewBackup('{"uiLang":"en"}'), [
    "setting",
  ]);
  expect((await storage.getObj(STOKEY_SETTING)).transApis).toEqual(
    result.transApis
  );
});

test("a filtered merge keeps credentials only on unchanged request targets", async () => {
  const native = {
    apiSlug: "native",
    apiType: "OpenAI",
    url: "https://example.org",
    key: "fixture",
    customHeader: "fixture",
    customBody: "fixture",
  };
  const plugin = {
    apiSlug: "plugin",
    apiType: "Plugin",
    pluginConfig: {
      token: "fixture",
      baseUrl: "https://example.org",
      model: "before",
    },
    provider: {
      source: { pluginId: "plugin", serviceId: "service" },
      permissions: { endpointFields: ["baseUrl"] },
      settings: [{ key: "token", isSecret: true }],
    },
  };
  const seed = () =>
    storage.setObj(STOKEY_SETTING, {
      version: CURRENT_SETTINGS_VERSION,
      transApis: [native, plugin],
    });
  await seed();
  const json = await exportOverviewBackup(["setting"], { includeKeys: false });
  expect(json).not.toContain("fixture");
  const backup = parseOverviewBackup(json);
  expect(backup.credentialsOmitted).toBe(true);
  const services = async () => (await storage.getObj(STOKEY_SETTING)).transApis;
  backup.setting.transApis[1].pluginConfig.model = "after";
  await restoreOverviewBackup(backup, ["setting"]);
  expect(await services()).toMatchObject([
    native,
    { pluginConfig: { token: "fixture", model: "after" } },
  ]);

  const early = parseOverviewBackup(json);
  delete early.credentialsOmitted;
  await restoreOverviewBackup(early, ["setting"]);
  expect(await services()).toMatchObject([native, plugin]);
  early.setting.transApis[0].key = "";
  await restoreOverviewBackup(early, ["setting"]);
  expect((await services())[0].key).toBe("");

  await seed();
  await restoreOverviewBackup(backup, ["setting"], "replace");
  expect(JSON.stringify(await services())).not.toContain("fixture");
  await seed();
  const changed = parseOverviewBackup(json);
  changed.setting.transApis[0].url = "https://other.example.org";
  changed.setting.transApis[1].pluginConfig.baseUrl =
    "https://other.example.org";
  await restoreOverviewBackup(changed, ["setting"]);
  expect(JSON.stringify(await services())).not.toContain("fixture");

  await seed();
  backup.setting.transApis[0].apiType = "different";
  backup.setting.transApis[1].provider.source.pluginId = "different";
  await restoreOverviewBackup(backup, ["setting"]);
  expect(JSON.stringify(await services())).not.toContain("fixture");
});

test("can omit credentials from service instances without changing stored settings", async () => {
  const transApis = [
    {
      apiSlug: "sample",
      key: "private",
      customHeader: "private",
      customBody: "private",
    },
    {
      apiSlug: "plugin",
      pluginConfig: { password: "private", custom: "private", model: "local" },
      provider: {
        settings: [
          { key: "password", type: "password" },
          { key: "custom", isSecret: true },
        ],
      },
    },
  ];
  await storage.setObj(STOKEY_SETTING, {
    version: CURRENT_SETTINGS_VERSION,
    transApis,
  });
  expect((await readBackupSummary()).hasKeys).toBe(true);
  const json = await exportOverviewBackup(["setting"], { includeKeys: false });
  expect(json).not.toContain("private");
  expect(JSON.parse(json).setting.transApis[1].pluginConfig).toEqual({
    model: "local",
  });
  expect((await storage.getObj(STOKEY_SETTING)).transApis).toEqual(transApis);
});

test("requires the right file passphrase and only returns a validated preview", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    value: require("crypto").webcrypto,
    configurable: true,
  });
  try {
    await storage.setObj(STOKEY_WORDS, words);
    const file = await exportOverviewBackup(["words"], {
      password: "test-only",
    });
    expect(file).not.toContain("library");
    expect(parseOverviewBackup(file).encrypted).toBe(true);
    await expect(unlockOverviewBackup(file, "different")).rejects.toThrow();
    expect((await unlockOverviewBackup(file, "test-only")).words).toEqual(
      words
    );
    expect(await storage.getObj(STOKEY_SYNC)).toBeNull();
  } finally {
    if (original) Object.defineProperty(globalThis, "crypto", original);
    else delete globalThis.crypto;
  }
});

test("rolls back earlier writes and metadata if the last dataset cannot be saved", async () => {
  const backup = await createBackup();
  localStorage.clear();
  const setItem = Storage.prototype.setItem;
  jest
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (key, value) {
      if (key === STOKEY_WORDS) throw new Error("quota");
      setItem.call(this, key, value);
    });
  await expect(restoreOverviewBackup(backup, all)).rejects.toThrow("quota");
  expect(localStorage.length).toBe(0);
});

test("marks restored unsynced datasets as pendingUpload so first sync does not overwrite them with older cloud data", async () => {
  const backup = await createBackup();
  localStorage.clear();
  await storage.setObj(STOKEY_SYNC, {
    syncKey: "k",
    syncEncryptKey: "p",
    autoSync: true,
    syncMeta: {},
  });

  await restoreOverviewBackup(backup, ["words"], "replace");

  const sync = await storage.getObj(STOKEY_SYNC);
  expect(sync.syncMeta[KV_WORDS_KEY]).toMatchObject({
    pendingUpload: true,
  });
  expect(sync.syncMeta[KV_WORDS_KEY].updateAt).toBeGreaterThan(0);
  expect(scheduleDataSync).toHaveBeenCalledWith(["words"]);
});

test("preserves autoTranslateLangs across backup export and restore", async () => {
  await storage.setObj(STOKEY_SETTING, {
    ...DEFAULT_SETTING,
    autoTranslateLangs: ["zh-CN", "ja"],
  });
  await storage.setObj(STOKEY_FAB, fab);
  const backup = parseOverviewBackup(await exportOverviewBackup());
  expect(backup.setting.autoTranslateLangs).toEqual(["zh-CN", "ja"]);

  localStorage.clear();
  await restoreOverviewBackup(backup, ["setting"], "replace");
  expect((await storage.getObj(STOKEY_SETTING)).autoTranslateLangs).toEqual([
    "zh-CN",
    "ja",
  ]);
});
