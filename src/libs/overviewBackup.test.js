import {
  CURRENT_SETTINGS_VERSION,
  DEFAULT_RULES,
  KV_RULES_KEY,
  KV_SETTING_KEY,
  KV_WORDS_KEY,
  STOKEY_FAB,
  STOKEY_RULES,
  STOKEY_SETTING,
  STOKEY_SYNC,
  STOKEY_WORDS,
} from "../config";
import { DEFAULT_FAB } from "../config/fab";
import { storage } from "./storage";
import { enqueueStorageSync, enqueueStorageWrite } from "./storageState";
import {
  exportOverviewBackup,
  parseOverviewBackup,
  restoreOverviewBackup,
} from "./overviewBackup";

jest.mock("./client", () => ({ isExt: false, isGm: false }));
jest.mock("./browser", () => ({}));

const all = new Set(["setting", "rules", "words"]);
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

test("exports the same three values as sync, plus FAB, without the sync configuration", async () => {
  await storage.setObj(STOKEY_SYNC, { syncUser: "local-only", syncMeta: {} });
  const backup = await createBackup();
  expect(backup).toEqual({
    format: "kiss-translator-backup",
    formatVersion: 1,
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
  await restoreOverviewBackup(backup, all);
  expect(await storage.getObj(STOKEY_SETTING)).toEqual(backup.setting);
  expect(await storage.getObj(STOKEY_FAB)).toEqual(fab);
  expect(await storage.getObj(STOKEY_RULES)).toEqual(rules);
  expect(await storage.getObj(STOKEY_WORDS)).toEqual(words);
  const sync = await storage.getObj(STOKEY_SYNC);
  expect(sync.syncUser).toBe("destination");
  expect(sync.syncMeta).toEqual({
    [KV_SETTING_KEY]: { updateAt: expect.any(Number) },
    [KV_RULES_KEY]: { syncAt: 1, updateAt: expect.any(Number) },
    [KV_WORDS_KEY]: { updateAt: expect.any(Number) },
  });
  expect(sync.syncMeta[KV_RULES_KEY].updateAt).toBeGreaterThan(5);
  await restoreOverviewBackup(backup, all);
  expect(await storage.getObj(STOKEY_SYNC)).toEqual(sync);
});

test("restores an empty vocabulary without touching unselected groups", async () => {
  const empty = parseOverviewBackup(await exportOverviewBackup());
  await createBackup();
  await restoreOverviewBackup(empty, new Set(["words"]));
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
  { rules: [{ pattern: "missing-global" }] },
  { rules: [{ pattern: "*" }, { pattern: "*" }] },
  { rules: [null, { pattern: "*" }] },
  { fab: [] },
  { words: [] },
  { words: { invalid: null } },
])("rejects malformed snapshots before writing %p", async (patch) => {
  const backup = { ...(await createBackup()), ...patch };
  localStorage.clear();
  expect(() => parseOverviewBackup(JSON.stringify(backup))).toThrow();
  await expect(restoreOverviewBackup(backup, all)).rejects.toThrow();
  expect(localStorage.length).toBe(0);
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
