import { apiSyncData } from "../apis";
import {
  KV_RULES_KEY,
  KV_SETTING_KEY,
  KV_WORDS_KEY,
  STOKEY_SYNC,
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
