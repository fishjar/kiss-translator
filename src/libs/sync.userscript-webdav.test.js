import { createClient } from "webdav";
import {
  KV_WORDS_KEY,
  OPT_SYNCTYPE_WEBDAV,
  STOKEY_SYNC,
  STOKEY_WORDS,
} from "../config";
import { getSync, getWords, storage } from "./storage";
import { syncSelectedData, trySyncWords } from "./sync";
import { evaluateSyncStatus } from "./syncStatus";

jest.mock("./client", () => ({ isExt: false, isGm: true }));
jest.mock("./browser", () => ({ isOptions: () => true }));
jest.mock("./fetch", () => ({ fetchPatcher: jest.fn() }));
jest.mock("../apis", () => ({}));
jest.mock("webdav", () => ({
  createClient: jest.fn(),
  getPatcher: () => ({ patch: jest.fn() }),
}));
jest.mock("./syncCrypto", () => ({
  encryptSyncValue: async (value) => "cipher:" + value,
  decryptSyncValue: async (value) => ({
    value: value.slice(7),
    encrypted: true,
  }),
}));

const local = { local: {} };
const cloud = { cloud: {} };
const remote = {
  exists: jest.fn(),
  getFileContents: jest.fn(),
  putFileContents: jest.fn(),
};

beforeEach(async () => {
  const store = new Map();
  global.GM = {
    getValue: async (key) => store.get(key),
    setValue: async (key, value) => store.set(key, value),
    deleteValue: async (key) => store.delete(key),
  };
  await storage.setObj(STOKEY_WORDS, local);
  createClient.mockReturnValue(remote);
  remote.exists.mockResolvedValue(true);
  remote.putFileContents.mockResolvedValue(true);
  remote.getFileContents.mockResolvedValue(
    JSON.stringify({
      key: KV_WORDS_KEY,
      updateAt: 0,
      value: "cipher:" + JSON.stringify(cloud),
    })
  );
});

afterEach(() => {
  delete global.GM;
  jest.clearAllMocks();
});

async function seedReceipt(updateAt) {
  await storage.setObj(STOKEY_SYNC, {
    syncType: OPT_SYNCTYPE_WEBDAV,
    syncUrl: "https://dav.example.invalid",
    syncUser: "user",
    syncKey: "token",
    syncEncryptKey: "passphrase",
    syncDataTypes: ["words"],
    syncMeta: { [KV_WORDS_KEY]: { syncAt: 123, updateAt } },
  });
}

test.each([0, 25])(
  "waits for manual sync when old userscript data differs (revision %i)",
  async (updateAt) => {
    await seedReceipt(updateAt);
    const previous = await getSync();
    await trySyncWords();
    expect(remote.getFileContents).toHaveBeenCalledTimes(1);
    expect(remote.putFileContents).not.toHaveBeenCalled();
    expect(await getWords()).toEqual(local);
    expect(await getSync()).toEqual(previous);

    const { items } = evaluateSyncStatus({
      ...previous,
      dataTypes: ["words"],
      remoteByKey: { [KV_WORDS_KEY]: { state: "present", updateAt: 0 } },
    });
    expect(items[0].localSyncAt).toBe(0);
    expect(items[0].status).toBe(
      updateAt ? "local_newer" : "first_sync_remote_preferred"
    );

    await syncSelectedData();
    expect(await getWords()).toEqual(updateAt ? local : cloud);
    expect(remote.putFileContents).toHaveBeenCalledTimes(updateAt ? 1 : 0);
    expect((await getSync()).syncMeta[KV_WORDS_KEY]).toMatchObject({
      updateAt,
      webdavVerified: true,
    });
  }
);

test("a missing remote file can be created automatically after upgrade", async () => {
  await seedReceipt(0);
  remote.exists.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await trySyncWords();
  expect(remote.putFileContents).toHaveBeenCalledWith(
    `/kiss-translator/${KV_WORDS_KEY}`,
    expect.any(String)
  );
  expect((await getSync()).syncMeta[KV_WORDS_KEY].webdavVerified).toBe(true);
});

test("once verified, newer remote edits sync automatically again", async () => {
  await seedReceipt(0);
  await syncSelectedData();
  const newer = { edited: {} };
  remote.getFileContents.mockResolvedValueOnce(
    JSON.stringify({
      key: KV_WORDS_KEY,
      updateAt: 42,
      value: "cipher:" + JSON.stringify(newer),
    })
  );
  await trySyncWords();
  expect(await getWords()).toEqual(newer);
  expect(remote.putFileContents).not.toHaveBeenCalled();
});
