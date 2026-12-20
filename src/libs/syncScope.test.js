import { apiSyncData } from "../apis";
import {
  KV_RULES_KEY,
  KV_SETTING_KEY,
  KV_WORDS_KEY,
  STOKEY_SYNC,
  STOKEY_RULES,
  STOKEY_SETTING,
  STOKEY_WORDS,
  TERMINOLOGY_INDEX,
  TERMINOLOGY_SYNC_KEY,
} from "../config/storage";
import { OPT_SYNCTYPE_WORKER } from "../config";
import { storage, getSyncWithDefault, putSync } from "./storage";
import { waitForStorageOperations } from "./storageState";
import {
  scheduleTerminologySync,
  syncSelectedData,
  trySyncSelectedData,
  trySyncWords,
} from "./sync";
import { getSyncDataTypes } from "./syncScope";
import {
  restoreOverviewBackup,
  parseOverviewBackup,
  exportOverviewBackup,
} from "./overviewBackup";
import {
  exportTerminologyDataset,
  saveTerminologyTable,
} from "./terminologyStorage";

jest.mock("./client", () => ({ isExt: false, isGm: false }));
jest.mock("./browser", () => ({ isOptions: () => true }));
jest.mock("webextension-polyfill", () => ({}));
jest.mock("../apis", () => ({ apiSyncData: jest.fn() }));
jest.mock("./fetch", () => ({ fetchPatcher: jest.fn() }));
jest.mock("./syncCrypto", () => ({
  encryptSyncValue: async (value) => "cipher:" + value,
  decryptSyncValue: async (value) => ({
    value: value.slice(7),
    encrypted: true,
  }),
}));

const table = {
  id: "local",
  name: "Local",
  description: "",
  terms: "a,b",
  aiTerms: "",
  normalMatchMode: "auto",
};
const sentKeys = () => apiSyncData.mock.calls.map(([, , data]) => data.key);

// A restored dataset with pending edits first checks the Worker at revision
// zero. Count the subsequent write separately so duplicate uploads still fail.
function expectRestoreUploads(...keys) {
  const requests = apiSyncData.mock.calls.map(([, , data]) => data);
  expect(requests).toHaveLength(keys.length * 2);
  return keys.map((key, index) => {
    expect(requests[index * 2]).toMatchObject({ key, updateAt: 0 });
    const upload = requests[index * 2 + 1];
    expect(upload.key).toBe(key);
    expect(upload.updateAt).toBeGreaterThan(0);
    return upload;
  });
}

beforeEach(async () => {
  localStorage.clear();
  await storage.setObj(STOKEY_SYNC, {
    syncType: OPT_SYNCTYPE_WORKER,
    syncUrl: "https://example.invalid",
    syncKey: "fixture",
    syncEncryptKey: "fixture",
    syncMeta: {},
  });
  await saveTerminologyTable(table);
  apiSyncData.mockImplementation(async (url, token, data) => data);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test("older clients keep their three datasets without opening terminology bodies", async () => {
  const read = jest.spyOn(Storage.prototype, "getItem");
  await trySyncSelectedData();
  expect(sentKeys()).toEqual([KV_SETTING_KEY, KV_RULES_KEY, KV_WORDS_KEY]);
  expect(read).not.toHaveBeenCalledWith("kiss_terminology_table:local");
  expect(
    (await getSyncWithDefault()).syncMeta[TERMINOLOGY_SYNC_KEY].syncAt
  ).toBeFalsy();
});

test("an empty or malformed selection cannot silently enable uploads", async () => {
  expect(getSyncDataTypes({ syncDataTypes: "words" })).toEqual([]);
  expect(
    getSyncDataTypes({ syncDataTypes: ["unknown", "words", "words"] })
  ).toEqual(["words"]);
  await putSync({ syncDataTypes: [] });
  await trySyncSelectedData();
  expect(await syncSelectedData()).toEqual({});
  expect(sentKeys()).toEqual([]);
});

test("manual sync uses the same selection while automatic sync is off", async () => {
  await putSync({ syncDataTypes: ["terminology"], autoSync: false });
  await trySyncSelectedData();
  expect(sentKeys()).toEqual([]);
  const remote = { formatVersion: 1, tables: [{ ...table, id: "remote" }] };
  apiSyncData.mockResolvedValueOnce({
    key: TERMINOLOGY_SYNC_KEY,
    value: "cipher:" + JSON.stringify(remote),
    updateAt: 0,
  });
  const result = await syncSelectedData();
  expect(sentKeys()).toEqual([TERMINOLOGY_SYNC_KEY]);
  expect(result.terminology.isNew).toBe(true);
  expect(await exportTerminologyDataset()).toEqual(remote);
  expect((await getSyncWithDefault()).autoSync).toBe(false);
});

test("a pending terminology save uses the latest selection and coalesces edits", async () => {
  jest.useFakeTimers();
  await putSync({ syncDataTypes: ["terminology"] });
  scheduleTerminologySync();
  await putSync({ syncDataTypes: [] });
  jest.advanceTimersByTime(3000);
  await waitForStorageOperations([TERMINOLOGY_INDEX]);
  expect(sentKeys()).toEqual([]);
  await putSync({ syncDataTypes: ["terminology"] });
  scheduleTerminologySync();
  await saveTerminologyTable({ ...table, terms: "a,c" });
  scheduleTerminologySync();
  jest.advanceTimersByTime(3000);
  await waitForStorageOperations([TERMINOLOGY_INDEX]);
  expect(sentKeys()).toEqual([TERMINOLOGY_SYNC_KEY]);
  expect(apiSyncData.mock.calls[0][2].value).toContain("a,c");
});

async function flushRestores() {
  jest.advanceTimersByTime(3000);
  // Datasets run serially. Drain each queue after the preceding one settles.
  for (const key of [
    STOKEY_SETTING,
    STOKEY_RULES,
    STOKEY_WORDS,
    TERMINOLOGY_INDEX,
  ]) {
    await waitForStorageOperations([key]);
  }
}

test("restore queues changed selected datasets and rechecks the scope before upload", async () => {
  jest.useFakeTimers();
  const types = ["rules", "words", "terminology"];
  await putSync({ syncDataTypes: types });
  const backup = parseOverviewBackup(await exportOverviewBackup(types));
  backup.rules.unshift({ pattern: "example.org" });
  backup.words = { saved: {} };
  backup.terminology.tables[0].terms = "a,edited";
  await restoreOverviewBackup(backup, types);
  await putSync({ syncDataTypes: ["rules", "terminology"] });
  expect(sentKeys()).toEqual([]);
  await flushRestores();
  const [, terminology] = expectRestoreUploads(
    KV_RULES_KEY,
    TERMINOLOGY_SYNC_KEY
  );
  expect(terminology.value).toContain("a,edited");
  apiSyncData.mockClear();
  await restoreOverviewBackup(backup, types);
  await flushRestores();
  expect(sentKeys()).toEqual([]);
});

test("restores while disabled, excluded or only changing local preferences never queue uploads", async () => {
  jest.useFakeTimers();
  const backup = parseOverviewBackup(
    await exportOverviewBackup(["setting", "words"])
  );
  backup.fab.isHide = true;
  backup.words = { saved: {} };
  await putSync({ syncDataTypes: ["setting"] });
  await restoreOverviewBackup(backup, ["setting", "words"]);
  await putSync({ autoSync: false, syncDataTypes: ["setting", "words"] });
  backup.words = { another: {} };
  await restoreOverviewBackup(backup, ["words"]);
  await putSync({ autoSync: true });
  await flushRestores();
  expect(sentKeys()).toEqual([]);
});

test("a failed multi-group restore cannot schedule partial uploads", async () => {
  jest.useFakeTimers();
  const backup = parseOverviewBackup(
    await exportOverviewBackup(["rules", "words"])
  );
  backup.rules.unshift({ pattern: "example.org" });
  backup.words = { saved: {} };
  const original = Storage.prototype.setItem;
  jest
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (key, value) {
      if (key === STOKEY_WORDS) throw new Error("quota");
      original.call(this, key, value);
    });
  await expect(
    restoreOverviewBackup(backup, ["rules", "words"])
  ).rejects.toThrow("quota");
  await flushRestores();
  expect(sentKeys()).toEqual([]);
});

test("manual sync consumes the scheduled vocabulary restore", async () => {
  jest.useFakeTimers();
  await putSync({ syncDataTypes: ["words"] });
  const backup = parseOverviewBackup(await exportOverviewBackup(["words"]));
  backup.words = { saved: {} };
  await restoreOverviewBackup(backup, ["words"]);
  await syncSelectedData();
  await flushRestores();
  const [words] = expectRestoreUploads(KV_WORDS_KEY);
  expect(words.value).toContain("saved");
});

test("manual sync reports an interrupted download after another tab deselects the category", async () => {
  await putSync({ syncDataTypes: ["words"] });
  apiSyncData.mockImplementationOnce(async (url, token, data) => {
    await putSync({ syncDataTypes: [] });
    return data;
  });
  await expect(syncSelectedData()).rejects.toThrow("interrupted");
  expect(
    (await getSyncWithDefault()).syncMeta[KV_WORDS_KEY].syncAt
  ).toBeFalsy();
});

test("a response arriving after opt-out cannot replace local words or mark them synced", async () => {
  await storage.setObj(STOKEY_WORDS, { local: true });
  apiSyncData.mockImplementationOnce(async () => {
    await putSync({ syncDataTypes: [] });
    return {
      key: KV_WORDS_KEY,
      value: 'cipher:{"remote":true}',
      updateAt: 123,
    };
  });
  await trySyncWords();
  expect(sentKeys()).toEqual([KV_WORDS_KEY]);
  expect(await storage.getObj(STOKEY_WORDS)).toEqual({ local: true });
  expect(
    (await getSyncWithDefault()).syncMeta[KV_WORDS_KEY].syncAt
  ).toBeFalsy();
});
