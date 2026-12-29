import { syncData, syncSelectedData } from "./sync";
import { changeSyncEncryptKey } from "./syncKeyRotation";
import {
  apiCreateGist,
  apiSyncData,
  apiGetGist,
  apiListGists,
  apiUpdateGistFile,
} from "../apis";
import {
  getSettingWithDefault,
  getRulesWithDefault,
  getSyncWithDefault,
  getWordsWithDefault,
  putSync,
  setSetting,
  setRules,
  setWords,
  updateSyncState,
  storage,
} from "./storage";
import { decryptSyncValue, encryptSyncValue } from "./syncCrypto";
import { TERMINOLOGY_SYNC_KEY } from "./terminologyStorage";
import { getS3Object, putS3Object } from "./s3";
import { createClient, getPatcher } from "webdav";

jest.mock("../config", () => ({
  ...jest.requireActual("../config/client"),
  ...jest.requireActual("../config/prompt"),
  APP_LCNAME: "kiss-translator",
  KV_SETTING_KEY: "kiss-setting_v2.json",
  KV_RULES_KEY: "kiss-rules_v2.json",
  KV_WORDS_KEY: "kiss-words.json",
  STOKEY_SETTING: "setting",
  STOKEY_RULES: "rules",
  STOKEY_WORDS: "words",
  STOKEY_SYNC: "sync",
  KV_RULES_SHARE_KEY: "kiss-rules-share_v2.json",
  KV_SALT_SHARE: "share-salt",
  OPT_SYNCTYPE_WEBDAV: "WebDAV",
  OPT_SYNCTYPE_WORKER: "KISS-Worker",
  OPT_SYNCTYPE_GIST: "GitHub Gist",
  OPT_SYNCTYPE_S3: "S3",
}));

jest.mock("./storage", () => ({
  getSyncWithDefault: jest.fn(),
  putSync: jest.fn(),
  updateSyncState: jest.fn(),
  getSettingWithDefault: jest.fn(),
  getRulesWithDefault: jest.fn(),
  getWordsWithDefault: jest.fn(),
  getSetting: jest.fn(),
  getRules: jest.fn(),
  getWords: jest.fn(),
  setSetting: jest.fn(),
  setRules: jest.fn(),
  setWords: jest.fn(),
  storage: {
    withTransaction: jest.fn(),
    readSyncSnapshot: jest.fn(),
    getObj: async () => [],
  },
}));

jest.mock("../apis", () => ({
  apiSyncData: jest.fn(),
  apiCreateGist: jest.fn(),
  apiListGists: jest.fn(),
  apiGetGist: jest.fn(),
  apiUpdateGistFile: jest.fn(),
  apiFetchText: jest.fn(),
}));

jest.mock("./utils", () => ({
  sha256: jest.fn(),
  removeEndchar: jest.fn((value) => value.replace(/\/$/, "")),
}));

jest.mock("webdav", () => ({
  createClient: jest.fn(),
  getPatcher: jest.fn(() => ({
    patch: jest.fn(),
  })),
}));

jest.mock("./fetch", () => ({
  fetchPatcher: jest.fn(),
}));

jest.mock("./s3", () => ({
  getS3Object: jest.fn(),
  putS3Object: jest.fn(),
}));

jest.mock("./log", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      kissLog: jest.fn(),
    }))()
  )
);

jest.mock("./syncCrypto", () => ({
  encryptSyncValue: jest.fn(),
  decryptSyncValue: jest.fn(),
}));

const SYNC_DESCRIPTION = "kiss translator sync files";
const SYNC_KEY = "github-token";
const SYNC_ENCRYPT_KEY = "sync-encrypt-passphrase";
const RECOVERY_OLD_ENCRYPT_KEY = "recovery-old-passphrase";
const NEW_SYNC_ENCRYPT_KEY = "new-sync-encrypt-passphrase";
const SETTING_KEY = "kiss-setting_v2.json";
const RULES_KEY = "kiss-rules_v2.json";
const WORDS_KEY = "kiss-words.json";

beforeEach(() => {
  const transaction = {
    getObj: (key) =>
      key === "kiss_terminology_index_v1"
        ? Promise.resolve([])
        : getSyncWithDefault(),
    setObj: (key, value) =>
      ({
        setting: setSetting,
        rules: setRules,
        words: setWords,
      })[key](value),
  };
  storage.withTransaction.mockImplementation((operation) =>
    operation(transaction)
  );
  storage.readSyncSnapshot.mockImplementation(async (key) => ({
    value: await {
      setting: getSettingWithDefault,
      rules: getRulesWithDefault,
      words: getWordsWithDefault,
    }[key](),
    syncConfig: await getSyncWithDefault(),
  }));
  updateSyncState.mockImplementation(async (updater) => {
    const current = await getSyncWithDefault();
    const next = await updater(current, transaction);
    if (next !== undefined) await putSync({ syncMeta: next.syncMeta });
    return next ?? current;
  });
});

const gistFileContent = (value, updateAt) =>
  JSON.stringify({
    key: SETTING_KEY,
    value: JSON.stringify(value),
    updateAt,
  });

const encryptedGistFileContent = (value, updateAt, key = SETTING_KEY) =>
  JSON.stringify({
    key,
    value: `cipher:${Buffer.from(JSON.stringify(value)).toString("base64")}`,
    updateAt,
  });

describe("WebDAV sync", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getPatcher.mockReturnValue({ patch: jest.fn() });
    encryptSyncValue.mockImplementation((value) =>
      Promise.resolve(`cipher:${Buffer.from(value).toString("base64")}`)
    );
    decryptSyncValue.mockImplementation((value) =>
      Promise.resolve({
        value: Buffer.from(value.slice("cipher:".length), "base64").toString(),
        encrypted: true,
      })
    );
  });

  test.each([false, undefined])(
    "does not advance syncAt when WebDAV returns %s for a PUT",
    async (result) => {
      getSyncWithDefault.mockResolvedValue({
        syncType: "WebDAV",
        syncUrl: "https://dav.example.invalid",
        syncUser: "user",
        syncKey: "password",
        syncEncryptKey: SYNC_ENCRYPT_KEY,
        syncMeta: { [SETTING_KEY]: { updateAt: 42, syncAt: 40 } },
      });
      const client = {
        exists: jest.fn().mockResolvedValue(false),
        createDirectory: jest.fn(),
        putFileContents: jest.fn().mockResolvedValue(result),
      };
      createClient.mockReturnValue(client);

      await expect(syncData(SETTING_KEY, { local: true })).rejects.toThrow(
        "WebDAV upload was not confirmed"
      );
      expect(client.createDirectory).toHaveBeenCalledWith("/kiss-translator");
      expect(client.putFileContents).toHaveBeenCalledTimes(1);
      expect(putSync).not.toHaveBeenCalled();
    }
  );

  test("applies different remote data with an equal initial timestamp", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "WebDAV",
      syncUrl: "https://dav.example.com",
      syncUser: "user",
      syncKey: "password",
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {},
    });
    const client = {
      exists: jest.fn().mockResolvedValue(true),
      getFileContents: jest.fn().mockResolvedValue(
        JSON.stringify({
          key: SETTING_KEY,
          value: `cipher:${Buffer.from(
            JSON.stringify({ remote: true })
          ).toString("base64")}`,
          updateAt: 0,
        })
      ),
      putFileContents: jest.fn(),
    };
    createClient.mockReturnValue(client);

    const result = await syncData(SETTING_KEY, { local: true });

    expect(client.putFileContents).not.toHaveBeenCalled();
    expect(result).toEqual({ value: { remote: true }, isNew: true });
  });

  test("does not mark equal-timestamp legacy remote data as new after a prior sync", async () => {
    const remoteLegacySetting = {
      version: 1,
      transApis: [{ systemPrompt: "legacy inline prompt" }],
    };
    const localMigratedSetting = {
      version: 3,
      prompts: [{ slug: "migrated-prompt" }],
      transApis: [{ batchPromptSlug: "migrated-prompt" }],
    };
    getSyncWithDefault.mockResolvedValue({
      syncType: "WebDAV",
      syncUrl: "https://dav.example.com",
      syncUser: "user",
      syncKey: "password",
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {
        [SETTING_KEY]: {
          updateAt: 100,
          syncAt: 1,
        },
      },
    });
    const client = {
      exists: jest.fn().mockResolvedValue(true),
      getFileContents: jest.fn().mockResolvedValue(
        JSON.stringify({
          key: SETTING_KEY,
          value: `cipher:${Buffer.from(
            JSON.stringify(remoteLegacySetting)
          ).toString("base64")}`,
          updateAt: 100,
        })
      ),
      putFileContents: jest.fn(),
    };
    createClient.mockReturnValue(client);

    const result = await syncData(SETTING_KEY, localMigratedSetting);

    expect(client.putFileContents).not.toHaveBeenCalled();
    expect(result.isNew).toBe(false);
  });
});

describe("GitHub Gist sync", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    encryptSyncValue.mockImplementation((value) =>
      Promise.resolve(`cipher:${Buffer.from(value).toString("base64")}`)
    );
    decryptSyncValue.mockImplementation((value) => {
      if (value.startsWith("bad-cipher:")) {
        return Promise.reject(new Error("decrypt failed"));
      }
      if (value.startsWith("cipher:")) {
        return Promise.resolve({
          value: Buffer.from(
            value.slice("cipher:".length),
            "base64"
          ).toString(),
          encrypted: true,
        });
      }
      return Promise.resolve({ value, encrypted: false });
    });
    jest.spyOn(Date, "now").mockReturnValue(1000);
  });

  afterEach(() => {
    Date.now.mockRestore();
  });

  test("skips sync when encryption passphrase is missing", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "GitHub Gist",
      syncUrl: "existing-gist",
      syncKey: SYNC_KEY,
      syncEncryptKey: "",
      syncMeta: {},
    });

    const result = await syncData(SETTING_KEY, { local: true });

    expect(result).toBeUndefined();
    expect(apiGetGist).not.toHaveBeenCalled();
    expect(encryptSyncValue).not.toHaveBeenCalled();
  });

  test("uses the current automatic-sync preference instead of a queued snapshot", async () => {
    const snapshot = {
      syncType: "GitHub Gist",
      syncUrl: "existing-gist",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      autoSync: true,
    };
    getSyncWithDefault.mockResolvedValue({ ...snapshot, autoSync: false });

    expect(
      await syncData(
        SETTING_KEY,
        { local: true },
        {
          automatic: true,
          syncConfig: snapshot,
        }
      )
    ).toBeUndefined();
    expect(apiGetGist).not.toHaveBeenCalled();
    expect(encryptSyncValue).not.toHaveBeenCalled();
  });

  test.each([undefined, true])(
    "automatic sync remains enabled when autoSync is %s",
    async (autoSync) => {
      getSyncWithDefault.mockResolvedValue({
        syncType: "GitHub Gist",
        syncUrl: "existing-gist",
        syncKey: SYNC_KEY,
        syncEncryptKey: SYNC_ENCRYPT_KEY,
        autoSync,
      });
      apiGetGist.mockResolvedValue({ files: {} });
      await syncData(SETTING_KEY, { local: true }, { automatic: true });
      expect(apiUpdateGistFile).toHaveBeenCalledTimes(1);
    }
  );

  test("does not upload when automatic sync is disabled during Gist discovery", async () => {
    const config = {
      syncType: "GitHub Gist",
      syncUrl: "",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
    };
    getSyncWithDefault.mockResolvedValue(config);
    apiListGists.mockImplementationOnce(async () => {
      getSyncWithDefault.mockResolvedValue({ ...config, autoSync: false });
      return [];
    });

    expect(
      await syncData(SETTING_KEY, { local: true }, { automatic: true })
    ).toBeUndefined();
    expect(apiCreateGist).not.toHaveBeenCalled();
    expect(apiUpdateGistFile).not.toHaveBeenCalled();
  });

  test("reuses the newest existing fixed-description gist when syncUrl is empty", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "GitHub Gist",
      syncUrl: "",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {
        [SETTING_KEY]: {
          updateAt: 100,
          syncAt: 1,
        },
      },
    });
    apiListGists.mockResolvedValue([
      {
        id: "legacy-timestamped",
        description: `${SYNC_DESCRIPTION}-1780891711256`,
        updated_at: "2026-06-08T01:00:00Z",
      },
      {
        id: "fixed-old",
        description: SYNC_DESCRIPTION,
        updated_at: "2026-06-08T02:00:00Z",
      },
      {
        id: "fixed-new",
        description: SYNC_DESCRIPTION,
        updated_at: "2026-06-08T03:00:00Z",
      },
    ]);
    apiGetGist.mockResolvedValue({
      files: {
        [SETTING_KEY]: {
          content: gistFileContent({ remote: true }, 200),
        },
      },
    });

    const result = await syncData(SETTING_KEY, { local: true });

    expect(apiCreateGist).not.toHaveBeenCalled();
    expect(apiGetGist).toHaveBeenCalledWith("fixed-new", SYNC_KEY);
    expect(putSync).toHaveBeenCalledWith(
      { syncUrl: "fixed-new" },
      {
        preserveDestination: true,
        expectedDestinationRevision: 0,
      }
    );
    expect(result).toEqual({ value: { remote: true }, isNew: true });
  });

  test("creates one fixed-description gist when syncUrl is empty and none exists", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "GitHub Gist",
      syncUrl: "",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {},
    });
    apiListGists.mockResolvedValue([]);
    apiCreateGist.mockResolvedValue({ id: "created-gist" });

    const result = await syncData(SETTING_KEY, { local: true });

    expect(apiCreateGist).toHaveBeenCalledWith(
      SYNC_KEY,
      {
        key: SETTING_KEY,
        content: JSON.stringify(
          {
            key: SETTING_KEY,
            value: `cipher:${Buffer.from(
              JSON.stringify({ local: true })
            ).toString("base64")}`,
            updateAt: 0,
          },
          null,
          2
        ),
      },
      SYNC_DESCRIPTION
    );
    expect(putSync).toHaveBeenCalledWith(
      { syncUrl: "created-gist" },
      {
        preserveDestination: true,
        expectedDestinationRevision: 0,
      }
    );
    expect(encryptSyncValue).toHaveBeenCalledWith(
      JSON.stringify({ local: true }),
      SYNC_ENCRYPT_KEY
    );
    expect(encryptSyncValue).not.toHaveBeenCalledWith(
      expect.any(String),
      SYNC_KEY
    );
    expect(result).toEqual({ value: { local: true }, isNew: false });
  });

  test("returns remote value when an existing gist file is newer", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "GitHub Gist",
      syncUrl: "https://gist.github.com/fishjar/existing-gist",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {
        [SETTING_KEY]: {
          updateAt: 10,
          syncAt: 1,
        },
      },
    });
    apiGetGist.mockResolvedValue({
      files: {
        [SETTING_KEY]: {
          content: encryptedGistFileContent({ remote: true }, 50),
        },
      },
    });

    const result = await syncData(SETTING_KEY, { local: true });

    expect(apiListGists).not.toHaveBeenCalled();
    expect(apiUpdateGistFile).not.toHaveBeenCalled();
    expect(result).toEqual({ value: { remote: true }, isNew: true });
  });

  test("decrypts encrypted remote value when an existing gist file is newer", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "GitHub Gist",
      syncUrl: "existing-gist",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {
        [SETTING_KEY]: {
          updateAt: 10,
          syncAt: 1,
        },
      },
    });
    apiGetGist.mockResolvedValue({
      files: {
        [SETTING_KEY]: {
          content: encryptedGistFileContent({ remote: true }, 50),
        },
      },
    });

    const result = await syncData(SETTING_KEY, { local: true });

    expect(apiUpdateGistFile).not.toHaveBeenCalled();
    expect(decryptSyncValue).toHaveBeenCalledWith(
      expect.any(String),
      SYNC_ENCRYPT_KEY
    );
    expect(decryptSyncValue).not.toHaveBeenCalledWith(
      expect.any(String),
      SYNC_KEY
    );
    expect(result).toEqual({ value: { remote: true }, isNew: true });
  });

  test("migrates newer legacy plaintext gist data to encrypted content", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "GitHub Gist",
      syncUrl: "existing-gist",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {
        [SETTING_KEY]: {
          updateAt: 10,
          syncAt: 1,
        },
      },
    });
    apiGetGist.mockResolvedValue({
      files: {
        [SETTING_KEY]: {
          content: gistFileContent({ remote: true }, 50),
        },
      },
    });

    const result = await syncData(SETTING_KEY, { local: true });

    expect(apiUpdateGistFile).toHaveBeenCalledWith(
      "existing-gist",
      SYNC_KEY,
      SETTING_KEY,
      JSON.stringify(
        {
          key: SETTING_KEY,
          value: `cipher:${Buffer.from(
            JSON.stringify({ remote: true })
          ).toString("base64")}`,
          updateAt: 50,
        },
        null,
        2
      )
    );
    expect(result).toEqual({ value: { remote: true }, isNew: true });
  });

  test("patches the existing gist file when local data is newer", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "GitHub Gist",
      syncUrl: "existing-gist",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {
        [SETTING_KEY]: {
          updateAt: 200,
          syncAt: 1,
        },
      },
    });
    apiGetGist.mockResolvedValue({
      files: {
        [SETTING_KEY]: {
          content: gistFileContent({ remote: true }, 100),
        },
      },
    });

    const result = await syncData(SETTING_KEY, { local: true });

    expect(apiUpdateGistFile).toHaveBeenCalledWith(
      "existing-gist",
      SYNC_KEY,
      SETTING_KEY,
      JSON.stringify(
        {
          key: SETTING_KEY,
          value: `cipher:${Buffer.from(
            JSON.stringify({ local: true })
          ).toString("base64")}`,
          updateAt: 200,
        },
        null,
        2
      )
    );
    expect(result).toEqual({ value: { local: true }, isNew: false });
  });

  test("replaces older legacy plaintext gist data with encrypted local content", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "GitHub Gist",
      syncUrl: "existing-gist",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {
        [SETTING_KEY]: {
          updateAt: 200,
          syncAt: 1,
        },
      },
    });
    apiGetGist.mockResolvedValue({
      files: {
        [SETTING_KEY]: {
          content: gistFileContent({ remote: true }, 100),
        },
      },
    });

    await syncData(SETTING_KEY, { local: true });

    const uploadedContent = apiUpdateGistFile.mock.calls[0][3];
    expect(uploadedContent).not.toContain('"local":true');
    expect(JSON.parse(uploadedContent).value).toMatch(/^cipher:/);
  });

  test("stops setting sync when encrypted remote data cannot be decrypted", async () => {
    getSyncWithDefault.mockResolvedValue({
      syncType: "GitHub Gist",
      syncUrl: "existing-gist",
      syncKey: SYNC_KEY,
      syncEncryptKey: SYNC_ENCRYPT_KEY,
      syncMeta: {
        [SETTING_KEY]: {
          updateAt: 10,
          syncAt: 1,
        },
      },
    });
    getSettingWithDefault.mockResolvedValue({ local: true });
    apiGetGist.mockResolvedValue({
      files: {
        [SETTING_KEY]: {
          content: JSON.stringify({
            key: SETTING_KEY,
            value: "bad-cipher:value",
            updateAt: 50,
          }),
        },
      },
    });

    await expect(syncSelectedData()).rejects.toThrow("decrypt failed");

    expect(setSetting).not.toHaveBeenCalled();
    expect(apiUpdateGistFile).not.toHaveBeenCalled();
  });

  test.each([
    [SETTING_KEY, "decrypt failed"],
    [RULES_KEY, "decrypt failed"],
    [WORDS_KEY, "decrypt failed"],
    [TERMINOLOGY_SYNC_KEY, "Invalid terminology dataset"],
  ])(
    "rejects a passphrase change before applying data if %s is invalid",
    async (key, error) => {
      getSyncWithDefault.mockResolvedValue({
        syncType: "GitHub Gist",
        syncUrl: "existing-gist",
        syncKey: SYNC_KEY,
        syncEncryptKey: SYNC_ENCRYPT_KEY,
        syncMeta: {},
      });
      getSettingWithDefault.mockResolvedValue({ local: true });
      getRulesWithDefault.mockResolvedValue([]);
      getWordsWithDefault.mockResolvedValue({});
      const files = {};
      // Earlier files are newer than local data and would be adopted by a normal sync.
      for (const [name, value] of [
        [SETTING_KEY, { remote: true }],
        [RULES_KEY, [{ pattern: "*" }]],
        [WORDS_KEY, { hello: true }],
        [TERMINOLOGY_SYNC_KEY, { formatVersion: 1, tables: [] }],
      ]) {
        files[name] = { content: encryptedGistFileContent(value, 50, name) };
      }
      files[key].content =
        key === TERMINOLOGY_SYNC_KEY
          ? encryptedGistFileContent({ formatVersion: 9, tables: [] }, 50, key)
          : JSON.stringify({ key, value: "bad-cipher:value", updateAt: 50 });
      apiGetGist.mockResolvedValue({ files });

      await expect(
        changeSyncEncryptKey({
          oldEncryptKey: SYNC_ENCRYPT_KEY,
          newEncryptKey: NEW_SYNC_ENCRYPT_KEY,
        })
      ).rejects.toThrow(error);

      expect(setSetting).not.toHaveBeenCalled();
      expect(setRules).not.toHaveBeenCalled();
      expect(setWords).not.toHaveBeenCalled();
      expect(apiUpdateGistFile).not.toHaveBeenCalled();
      expect(putSync).not.toHaveBeenCalled();
    }
  );

  const rotate = () =>
    changeSyncEncryptKey({
      oldEncryptKey: RECOVERY_OLD_ENCRYPT_KEY,
      newEncryptKey: NEW_SYNC_ENCRYPT_KEY,
    });
  const rotationConfig = {
    syncType: "GitHub Gist",
    syncUrl: "existing-gist",
    syncKey: SYNC_KEY,
    syncEncryptKey: SYNC_ENCRYPT_KEY,
    autoSync: false,
    syncDataTypes: ["words"],
    syncMeta: { [WORDS_KEY]: { updateAt: 100, syncAt: 1 } },
  };
  const remoteTables = { formatVersion: 1, tables: [] };

  test("rewraps only existing Gist data with the supplied old passphrase, without applying or exporting local data", async () => {
    getSyncWithDefault.mockResolvedValue(rotationConfig);
    const files = {
      [SETTING_KEY]: {
        content: encryptedGistFileContent({ remote: true }, 50),
      },
      [TERMINOLOGY_SYNC_KEY]: {
        content: encryptedGistFileContent(
          remoteTables,
          75,
          TERMINOLOGY_SYNC_KEY
        ),
      },
    };
    apiGetGist.mockResolvedValue({ files });
    await rotate();
    expect(decryptSyncValue).toHaveBeenCalledTimes(2);
    for (const [, key] of decryptSyncValue.mock.calls)
      expect(key).toBe(RECOVERY_OLD_ENCRYPT_KEY);
    expect(encryptSyncValue.mock.calls).toEqual([
      [JSON.stringify({ remote: true }), NEW_SYNC_ENCRYPT_KEY, 50],
      [JSON.stringify(remoteTables), NEW_SYNC_ENCRYPT_KEY, 75],
    ]);
    expect(storage.readSyncSnapshot).not.toHaveBeenCalled();
    expect(storage.withTransaction).not.toHaveBeenCalled();
    expect(
      apiUpdateGistFile.mock.calls.map(([, , file, content]) => [
        file,
        JSON.parse(content).updateAt,
      ])
    ).toEqual([
      [SETTING_KEY, 1000],
      [TERMINOLOGY_SYNC_KEY, 1000],
    ]);
    expect(putSync).toHaveBeenCalledTimes(1);
    expect(putSync).toHaveBeenCalledWith(
      { syncEncryptKey: NEW_SYNC_ENCRYPT_KEY },
      { preserveDestination: true, expectedDestinationRevision: 0 }
    );
  });

  test("keeps the old passphrase if re-encrypting an existing terminology file fails", async () => {
    getSyncWithDefault.mockResolvedValue(rotationConfig);
    apiGetGist.mockResolvedValue({
      files: {
        [TERMINOLOGY_SYNC_KEY]: {
          content: encryptedGistFileContent(
            remoteTables,
            1,
            TERMINOLOGY_SYNC_KEY
          ),
        },
      },
    });
    apiUpdateGistFile.mockRejectedValueOnce(new Error("upload failed"));
    await expect(rotate()).rejects.toThrow("upload failed");
    expect(putSync).not.toHaveBeenCalled();
  });

  test("resumes a partially completed rotation without rewriting files already using the new key", async () => {
    getSyncWithDefault.mockResolvedValue(rotationConfig);
    apiGetGist.mockResolvedValue({
      files: {
        [SETTING_KEY]: {
          content: encryptedGistFileContent({ remote: true }, 50),
        },
        [TERMINOLOGY_SYNC_KEY]: {
          content: encryptedGistFileContent(
            remoteTables,
            75,
            TERMINOLOGY_SYNC_KEY
          ),
        },
      },
    });
    decryptSyncValue.mockRejectedValueOnce(new Error("old key rejected"));
    await rotate();
    expect(decryptSyncValue.mock.calls.map(([, key]) => key)).toEqual([
      RECOVERY_OLD_ENCRYPT_KEY,
      NEW_SYNC_ENCRYPT_KEY,
      RECOVERY_OLD_ENCRYPT_KEY,
    ]);
    expect(apiUpdateGistFile).toHaveBeenCalledTimes(1);
    expect(apiUpdateGistFile.mock.calls[0][2]).toEqual(TERMINOLOGY_SYNC_KEY);
    expect(putSync).toHaveBeenCalledTimes(1);
  });

  test("changing the passphrase never creates missing files or directories", async () => {
    getSyncWithDefault.mockResolvedValue(rotationConfig);
    apiGetGist.mockResolvedValue({ files: {} });
    await rotate();
    expect(apiUpdateGistFile).not.toHaveBeenCalled();
    expect(apiCreateGist).not.toHaveBeenCalled();
    const dav = {
      exists: jest.fn(async () => false),
      createDirectory: jest.fn(),
      putFileContents: jest.fn(),
    };
    createClient.mockReturnValue(dav);
    getSyncWithDefault.mockResolvedValue({
      ...rotationConfig,
      syncType: "WebDAV",
      syncUser: "user",
    });
    await rotate();
    expect(dav.createDirectory).not.toHaveBeenCalled();
    expect(dav.putFileContents).not.toHaveBeenCalled();
    expect(encryptSyncValue).not.toHaveBeenCalled();
  });

  test("aborts if the cloud revision changed between inspection and re-encryption", async () => {
    getSyncWithDefault.mockResolvedValue(rotationConfig);
    apiGetGist
      .mockResolvedValueOnce({
        files: {
          [SETTING_KEY]: { content: encryptedGistFileContent({ v: 1 }, 1) },
        },
      })
      .mockResolvedValue({
        files: {
          [SETTING_KEY]: { content: encryptedGistFileContent({ v: 2 }, 2) },
        },
      });
    await expect(rotate()).rejects.toThrow("changed");
    expect(apiUpdateGistFile).not.toHaveBeenCalled();
    expect(putSync).not.toHaveBeenCalled();
  });

  test("Worker uses only selected keys with successful sync history and checks the write receipt", async () => {
    getSyncWithDefault.mockResolvedValue({
      ...rotationConfig,
      syncType: "KISS-Worker",
      syncDataTypes: ["words", "setting"],
    });
    getWordsWithDefault.mockResolvedValue({ local: {} });
    apiSyncData.mockImplementation(async (_url, _key, packet) =>
      packet.updateAt === 0
        ? JSON.parse(encryptedGistFileContent({ remote: {} }, 50, WORDS_KEY))
        : packet
    );
    await rotate();
    expect(
      apiSyncData.mock.calls.map(([, , packet]) => [
        packet.key,
        packet.updateAt,
      ])
    ).toEqual([
      [WORDS_KEY, 0],
      [WORDS_KEY, 51],
    ]);
    expect(encryptSyncValue).toHaveBeenLastCalledWith(
      JSON.stringify({ remote: {} }),
      NEW_SYNC_ENCRYPT_KEY,
      50
    );
    expect(setWords).not.toHaveBeenCalled();
    expect(putSync).toHaveBeenCalledTimes(1);
  });

  test("Worker does not probe or change the password when a previously synced dataset is excluded", async () => {
    getSyncWithDefault.mockResolvedValue({
      ...rotationConfig,
      syncType: "KISS-Worker",
      syncDataTypes: [],
    });
    await expect(rotate()).rejects.toThrow("sync_worker_rotation_scope");
    expect(apiSyncData).not.toHaveBeenCalled();
    expect(putSync).not.toHaveBeenCalled();
  });
});

describe("S3 sync", () => {
  const s3Config = {
    syncType: "S3",
    syncUrl: "https://s3.us-east-1.amazonaws.com",
    syncUser: "AKIA_TEST",
    syncKey: "SECRET_TEST",
    s3Bucket: "my-bucket",
    s3Region: "us-east-1",
    s3Prefix: "backups/kiss",
    s3ForcePathStyle: true,
    syncEncryptKey: SYNC_ENCRYPT_KEY,
    syncMeta: {},
  };

  beforeEach(() => {
    jest.clearAllMocks();
    encryptSyncValue.mockImplementation((value) =>
      Promise.resolve(`cipher:${Buffer.from(value).toString("base64")}`)
    );
    decryptSyncValue.mockImplementation((value) =>
      Promise.resolve({
        value: value.startsWith("cipher:")
          ? Buffer.from(value.slice("cipher:".length), "base64").toString()
          : value,
        encrypted: value.startsWith("cipher:"),
      })
    );
  });

  test("uploads local data on initial sync when remote S3 object is missing", async () => {
    getSyncWithDefault.mockResolvedValue({ ...s3Config });
    getS3Object.mockResolvedValue(null);
    putS3Object.mockResolvedValue();

    const result = await syncData(SETTING_KEY, { darkMode: "dark" });

    expect(getS3Object).toHaveBeenCalledWith(
      {
        endpoint: s3Config.syncUrl,
        accessKeyId: s3Config.syncUser,
        secretAccessKey: s3Config.syncKey,
        bucket: s3Config.s3Bucket,
        region: s3Config.s3Region,
        prefix: s3Config.s3Prefix,
        forcePathStyle: true,
      },
      SETTING_KEY
    );
    expect(putS3Object).toHaveBeenCalledTimes(1);
    const uploaded = JSON.parse(putS3Object.mock.calls[0][2]);
    expect(uploaded.key).toBe(SETTING_KEY);
    expect(uploaded.updateAt).toBe(0);
    expect(result).toEqual({ value: { darkMode: "dark" }, isNew: false });
  });

  test("rejects without uploading when S3 GET fails with a generic 404", async () => {
    getSyncWithDefault.mockResolvedValue({ ...s3Config });
    getS3Object.mockRejectedValue(new Error("HTTP 404 Not Found"));

    await expect(syncData(SETTING_KEY, { darkMode: "dark" })).rejects.toThrow(
      "HTTP 404 Not Found"
    );
    expect(putS3Object).not.toHaveBeenCalled();
  });

  test("downloads newer remote S3 data without writing back", async () => {
    getSyncWithDefault.mockResolvedValue({
      ...s3Config,
      syncMeta: { [SETTING_KEY]: { updateAt: 100, syncAt: 100 } },
    });
    getS3Object.mockResolvedValue(
      encryptedGistFileContent({ fromCloud: true }, 200)
    );

    const result = await syncData(SETTING_KEY, { fromCloud: false });

    expect(putS3Object).not.toHaveBeenCalled();
    expect(result).toEqual({ value: { fromCloud: true }, isNew: true });
  });

  test("uploads local S3 data when local timestamp is newer", async () => {
    getSyncWithDefault.mockResolvedValue({
      ...s3Config,
      syncMeta: { [SETTING_KEY]: { updateAt: 300, syncAt: 100 } },
    });
    getS3Object.mockResolvedValue(
      encryptedGistFileContent({ fromCloud: true }, 200)
    );

    const result = await syncData(SETTING_KEY, { fromLocal: true });

    expect(putS3Object).toHaveBeenCalledTimes(1);
    expect(JSON.parse(putS3Object.mock.calls[0][2]).updateAt).toBe(300);
    expect(result).toEqual({ value: { fromLocal: true }, isNew: false });
  });

  test("migrates legacy plaintext S3 object via expected check", async () => {
    getSyncWithDefault.mockResolvedValue({ ...s3Config });
    getS3Object.mockResolvedValue(gistFileContent({ legacy: true }, 50));

    const result = await syncData(SETTING_KEY, { legacy: false });

    expect(result).toEqual({ value: { legacy: true }, isNew: true });
    expect(getS3Object).toHaveBeenCalledTimes(2);
    expect(putS3Object).toHaveBeenCalledTimes(1);
    expect(JSON.parse(putS3Object.mock.calls[0][2]).value).toMatch(/^cipher:/);
  });

  test.each([
    ["syncUrl", "   "],
    ["syncUser", "   "],
    ["syncKey", "   "],
    ["s3Bucket", ""],
    ["s3Bucket", "   "],
  ])(
    "skips S3 sync when required field %s is blank (%j)",
    async (field, val) => {
      getSyncWithDefault.mockResolvedValue({ ...s3Config, [field]: val });

      const result = await syncData(SETTING_KEY, { a: 1 });

      expect(result).toBeUndefined();
      expect(getS3Object).not.toHaveBeenCalled();
      expect(putS3Object).not.toHaveBeenCalled();
    }
  );

  test("aborts automatic S3 PUT if autoSync is disabled during GET", async () => {
    let autoSync = true;
    getSyncWithDefault.mockImplementation(async () => ({
      ...s3Config,
      autoSync,
      syncMeta: { [SETTING_KEY]: { updateAt: 200, syncAt: 100 } },
    }));
    getS3Object.mockImplementation(async () => {
      autoSync = false;
      return encryptedGistFileContent({ old: true }, 100);
    });

    const result = await syncData(
      SETTING_KEY,
      { fresh: true },
      { automatic: true }
    );

    expect(result).toBeUndefined();
    expect(putS3Object).not.toHaveBeenCalled();
  });

  test("rotates encryption passphrase for existing S3 datasets", async () => {
    const nowSpy = jest.spyOn(Date, "now").mockReturnValue(9999);
    try {
      getSyncWithDefault.mockResolvedValue({ ...s3Config });
      getS3Object.mockImplementation(async (_config, key) =>
        encryptedGistFileContent(
          key === TERMINOLOGY_SYNC_KEY ? { formatVersion: 1, tables: [] } : {},
          100,
          key
        )
      );
      putS3Object.mockResolvedValue();

      await changeSyncEncryptKey({
        oldEncryptKey: SYNC_ENCRYPT_KEY,
        newEncryptKey: NEW_SYNC_ENCRYPT_KEY,
      });

      // 4 次预读校验 + 4 次 expected 校验（读+写）。
      expect(getS3Object).toHaveBeenCalledTimes(8);
      expect(putS3Object).toHaveBeenCalledTimes(4);
      const lastConfig = putS3Object.mock.calls[3][0];
      expect(lastConfig.bucket).toBe("my-bucket");
      expect(lastConfig.prefix).toBe("backups/kiss");
      expect(lastConfig.forcePathStyle).toBe(true);
      expect(putS3Object.mock.calls[3][1]).toBe("kiss-terminology_v1.json");
      expect(putSync).toHaveBeenLastCalledWith(
        { syncEncryptKey: NEW_SYNC_ENCRYPT_KEY },
        { preserveDestination: true, expectedDestinationRevision: 0 }
      );
    } finally {
      nowSpy.mockRestore();
    }
  });
});
