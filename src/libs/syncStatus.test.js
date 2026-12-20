jest.mock("webdav", () => ({
  createClient: jest.fn(),
  getPatcher: jest.fn(() => ({ patch: jest.fn() })),
}));

jest.mock("./sync", () => ({
  loadWebdav: jest.fn(async () => require("webdav")),
  ensureWebdavRequestPatched: jest.fn(),
}));

jest.mock("./s3", () => ({
  getS3Object: jest.fn(),
  putS3Object: jest.fn(),
}));

jest.mock("./storage", () => ({
  getSyncWithDefault: jest.fn(),
  putSync: jest.fn(),
  updateSyncState: jest.fn(),
  storage: {
    withTransaction: jest.fn(),
    readSyncSnapshot: jest.fn(),
  },
}));

import { createClient, getPatcher } from "webdav";
import {
  KV_RULES_KEY,
  KV_SETTING_KEY,
  KV_WORDS_KEY,
  OPT_SYNCTYPE_GIST,
  OPT_SYNCTYPE_S3,
  OPT_SYNCTYPE_WEBDAV,
  OPT_SYNCTYPE_WORKER,
} from "../config";
import { getS3Object, putS3Object } from "./s3";
import { getSyncWithDefault, putSync, updateSyncState } from "./storage";
import { loadWebdav } from "./sync";
import {
  CLOCK_SKEW_THRESHOLD_MS,
  evaluateSyncStatus,
  inspectSyncStatus,
  isInspectConfigComplete,
  isInspectableSyncType,
  parseSyncEnvelopeMetadata,
  sanitizeSyncInspectError,
} from "./syncStatus";
import {
  formatSyncDuration,
  formatSyncTimestamp,
  toBcp47Locale,
} from "./syncStatusFormat";

const BASE_WEBDAV_CONFIG = {
  syncType: OPT_SYNCTYPE_WEBDAV,
  syncUrl: "https://dav.example.com",
  syncUser: "alice",
  syncKey: "SUPER_SECRET_PASSWORD",
  syncEncryptKey: "SUPER_SECRET_PASSPHRASE",
  syncMeta: {},
};

const BASE_S3_CONFIG = {
  syncType: OPT_SYNCTYPE_S3,
  syncUrl: "https://s3.us-east-1.amazonaws.com",
  syncUser: "AKIA_SECRET",
  syncKey: "SK_SECRET",
  s3Bucket: "kiss-bucket",
  s3Region: "us-east-1",
  s3Prefix: "prefix",
  s3ForcePathStyle: true,
  syncEncryptKey: "SUPER_SECRET_PASSPHRASE",
  syncMeta: {},
};

const makePackage = (key, updateAt, value = "cipher-secret-payload") =>
  JSON.stringify({ key, value, updateAt });

const makeEncryptedPackage = (key, fileRevision, contentUpdatedAt) =>
  JSON.stringify({
    key,
    updateAt: fileRevision,
    value: JSON.stringify({
      encrypted: true,
      version: 1,
      alg: "AES-GCM",
      kdf: "PBKDF2-SHA-256",
      iterations: 100000,
      contentUpdatedAt,
      salt: "c2FsdA==",
      iv: "aXY=",
      data: "ZGF0YQ==",
    }),
  });

const httpError = (status, message = `Invalid response: ${status}`) =>
  Object.assign(new Error(message), { status });

beforeEach(() => {
  jest.clearAllMocks();
  getPatcher.mockReturnValue({ patch: jest.fn() });
  loadWebdav.mockResolvedValue({ createClient, getPatcher });
});

describe("syncStatus helpers", () => {
  test("checks inspectable types and required fields without requiring encryption passphrase", () => {
    expect(isInspectableSyncType(OPT_SYNCTYPE_WEBDAV)).toBe(true);
    expect(isInspectableSyncType(OPT_SYNCTYPE_S3)).toBe(true);
    expect(isInspectableSyncType(OPT_SYNCTYPE_WORKER)).toBe(false);
    expect(isInspectableSyncType(OPT_SYNCTYPE_GIST)).toBe(false);

    expect(
      isInspectConfigComplete({ ...BASE_WEBDAV_CONFIG, syncEncryptKey: "" })
    ).toBe(true);
    expect(
      isInspectConfigComplete({ ...BASE_WEBDAV_CONFIG, syncUser: "   " })
    ).toBe(false);
    expect(
      isInspectConfigComplete({ ...BASE_S3_CONFIG, syncEncryptKey: "" })
    ).toBe(true);
    expect(isInspectConfigComplete({ ...BASE_S3_CONFIG, s3Bucket: "" })).toBe(
      false
    );
  });

  test("parses envelope metadata using contentUpdatedAt for rotated encrypted packages and never exposes value", () => {
    const plain = parseSyncEnvelopeMetadata(
      makePackage(KV_SETTING_KEY, 500, "SECRET_VALUE"),
      KV_SETTING_KEY
    );
    expect(plain).toEqual({ updateAt: 500, fileRevision: 500 });
    expect(plain).not.toHaveProperty("value");

    const rotated = parseSyncEnvelopeMetadata(
      makeEncryptedPackage(KV_SETTING_KEY, 900, 300),
      KV_SETTING_KEY
    );
    expect(rotated).toEqual({ updateAt: 300, fileRevision: 900 });
  });

  test.each([
    ["not json", KV_SETTING_KEY],
    ["null", KV_SETTING_KEY],
    ["[]", KV_SETTING_KEY],
    [makePackage("other-key.json", 100), KV_SETTING_KEY],
    [JSON.stringify({ key: KV_SETTING_KEY, value: "x" }), KV_SETTING_KEY],
    [
      JSON.stringify({ key: KV_SETTING_KEY, value: "x", updateAt: -1 }),
      KV_SETTING_KEY,
    ],
    [
      JSON.stringify({ key: KV_SETTING_KEY, value: "x", updateAt: "100" }),
      KV_SETTING_KEY,
    ],
    [
      JSON.stringify({ key: KV_SETTING_KEY, value: 123, updateAt: 100 }),
      KV_SETTING_KEY,
    ],
    [makeEncryptedPackage(KV_SETTING_KEY, 100, 200), KV_SETTING_KEY],
  ])("rejects malformed sync package %#", (raw, key) => {
    expect(() => parseSyncEnvelopeMetadata(raw, key)).toThrow();
  });

  test("sanitizes credentials and URL userinfo from error messages", () => {
    const message = sanitizeSyncInspectError(
      new Error(
        "Failed at https://alice:SUPER_SECRET_PASSWORD@dav.example.com with SUPER_SECRET_PASSPHRASE"
      ),
      BASE_WEBDAV_CONFIG
    );
    expect(message).not.toContain("SUPER_SECRET_PASSWORD");
    expect(message).not.toContain("SUPER_SECRET_PASSPHRASE");
    expect(message).toContain("[redacted]");
  });
});

describe("evaluateSyncStatus pure state machine", () => {
  const now = 1_700_000_000_000;

  test("handles first sync preference vs pendingUpload accurately", () => {
    const result = evaluateSyncStatus({
      syncType: OPT_SYNCTYPE_WEBDAV,
      dataTypes: ["setting", "rules"],
      syncMeta: {
        [KV_SETTING_KEY]: { updateAt: 900, syncAt: 0 },
        [KV_RULES_KEY]: { updateAt: 900, syncAt: 0, pendingUpload: true },
      },
      remoteByKey: {
        [KV_SETTING_KEY]: { state: "present", updateAt: 100 },
        [KV_RULES_KEY]: { state: "present", updateAt: 100 },
      },
      checkedAt: now,
      now,
    });

    expect(result.items[0].status).toBe("first_sync_remote_preferred");
    expect(result.items[1].status).toBe("local_newer");
    expect(result.items[1].pendingUpload).toBe(true);
    expect(result.summary).toBe("mixed");
  });

  test("classifies remote_missing + first_sync_remote_preferred as mixed", () => {
    const result = evaluateSyncStatus({
      syncType: OPT_SYNCTYPE_S3,
      dataTypes: ["setting", "words"],
      syncMeta: {
        [KV_SETTING_KEY]: { updateAt: 100, syncAt: 0 },
        [KV_WORDS_KEY]: { updateAt: 100, syncAt: 100 },
      },
      remoteByKey: {
        [KV_SETTING_KEY]: { state: "present", updateAt: 200 },
        [KV_WORDS_KEY]: { state: "missing" },
      },
      checkedAt: now,
      now,
    });

    expect(result.summary).toBe("mixed");
  });

  test("distinguishes all-error from partial_error and detects clock skew", () => {
    const allFailed = evaluateSyncStatus({
      syncType: OPT_SYNCTYPE_WEBDAV,
      dataTypes: ["setting", "rules"],
      remoteByKey: {
        [KV_SETTING_KEY]: { state: "error", error: "HTTP 401" },
        [KV_RULES_KEY]: { state: "error", error: "HTTP 401" },
      },
      checkedAt: now,
      now,
    });
    expect(allFailed.summary).toBe("error");
    expect(allFailed.sharedError).toBe("HTTP 401");

    const partial = evaluateSyncStatus({
      syncType: OPT_SYNCTYPE_WEBDAV,
      dataTypes: ["setting", "rules"],
      syncMeta: {
        [KV_SETTING_KEY]: {
          updateAt: now + CLOCK_SKEW_THRESHOLD_MS + 1000,
          syncAt: now,
        },
      },
      remoteByKey: {
        [KV_SETTING_KEY]: { state: "present", updateAt: now },
        [KV_RULES_KEY]: { state: "error", error: "HTTP 500" },
      },
      checkedAt: now,
      now,
    });
    expect(partial.summary).toBe("partial_error");
    expect(partial.hasClockSkew).toBe(true);
    expect(partial.items[0].status).toBe("local_newer");
    expect(partial.items[1].status).toBe("unknown");
  });
});

describe("inspectSyncStatus read-only adapters", () => {
  test("returns unsupported/incomplete without network calls", async () => {
    const workerRes = await inspectSyncStatus({
      syncType: OPT_SYNCTYPE_WORKER,
      syncUrl: "https://w.example.com",
      syncKey: "k",
    });
    expect(workerRes.state).toBe("unsupported");

    const gistRes = await inspectSyncStatus({
      syncType: OPT_SYNCTYPE_GIST,
      syncKey: "k",
    });
    expect(gistRes.state).toBe("unsupported");

    const incompleteRes = await inspectSyncStatus({
      ...BASE_WEBDAV_CONFIG,
      syncUser: "",
    });
    expect(incompleteRes.state).toBe("incomplete");

    expect(createClient).not.toHaveBeenCalled();
    expect(getS3Object).not.toHaveBeenCalled();
  });

  test("WebDAV reads 3 files directly without exists(), stays strictly read-only, and hides value", async () => {
    const client = {
      exists: jest.fn(),
      createDirectory: jest.fn(),
      putFileContents: jest.fn(),
      getFileContents: jest.fn(async (filePath) => {
        if (filePath.endsWith(KV_SETTING_KEY))
          return makePackage(KV_SETTING_KEY, 300, "SECRET_SETTING");
        if (filePath.endsWith(KV_RULES_KEY))
          return makePackage(KV_RULES_KEY, 100, "SECRET_RULES");
        return makePackage(KV_WORDS_KEY, 200, "SECRET_WORDS");
      }),
    };
    createClient.mockReturnValue(client);

    const res = await inspectSyncStatus({
      ...BASE_WEBDAV_CONFIG,
      syncMeta: {
        [KV_SETTING_KEY]: { updateAt: 200, syncAt: 100 },
        [KV_RULES_KEY]: { updateAt: 200, syncAt: 100 },
        [KV_WORDS_KEY]: { updateAt: 200, syncAt: 100 },
      },
    });

    expect(res.summary).toBe("mixed");
    expect(res.items.map((item) => item.status)).toEqual([
      "remote_newer",
      "local_newer",
      "in_sync",
    ]);
    expect(client.getFileContents).toHaveBeenCalledTimes(3);
    expect(client.exists).not.toHaveBeenCalled();
    expect(client.createDirectory).not.toHaveBeenCalled();
    expect(client.putFileContents).not.toHaveBeenCalled();
    expect(putSync).not.toHaveBeenCalled();
    expect(updateSyncState).not.toHaveBeenCalled();
    expect(JSON.stringify(res)).not.toMatch(
      /SECRET_SETTING|SECRET_RULES|SECRET_WORDS|SUPER_SECRET_PASSWORD|SUPER_SECRET_PASSPHRASE/
    );
  });

  test("WebDAV verifies root only when all selected files return 404", async () => {
    const client = {
      exists: jest
        .fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false),
      getFileContents: jest.fn().mockRejectedValue(httpError(404)),
      createDirectory: jest.fn(),
      putFileContents: jest.fn(),
    };
    createClient.mockReturnValue(client);

    const missingRes = await inspectSyncStatus(BASE_WEBDAV_CONFIG);
    expect(client.exists).toHaveBeenCalledTimes(1);
    expect(client.exists).toHaveBeenCalledWith("/", {});
    expect(missingRes.summary).toBe("remote_missing");

    const badRootRes = await inspectSyncStatus(BASE_WEBDAV_CONFIG);
    expect(client.exists).toHaveBeenCalledTimes(2);
    expect(badRootRes.summary).toBe("error");
    expect(badRootRes.items.every((item) => item.status === "unknown")).toBe(
      true
    );
  });

  test("WebDAV short-circuits remaining files on 401 Unauthorized", async () => {
    const client = {
      exists: jest.fn(),
      getFileContents: jest
        .fn()
        .mockRejectedValue(httpError(401, "401 Unauthorized")),
    };
    createClient.mockReturnValue(client);

    const res = await inspectSyncStatus(BASE_WEBDAV_CONFIG);
    expect(client.getFileContents).toHaveBeenCalledTimes(1);
    expect(res.summary).toBe("error");
    expect(res.sharedError).toContain("401");
  });

  test("S3 reads in parallel, handles NoSuchKey vs 403/500, and never calls putS3Object", async () => {
    getSyncWithDefault.mockResolvedValue({
      ...BASE_S3_CONFIG,
      syncMeta: {
        [KV_SETTING_KEY]: { updateAt: 200, syncAt: 100 },
        [KV_RULES_KEY]: { updateAt: 200, syncAt: 100 },
        [KV_WORDS_KEY]: { updateAt: 200, syncAt: 100 },
      },
    });
    getS3Object.mockImplementation(async (_cfg, key) => {
      if (key === KV_SETTING_KEY) return null;
      if (key === KV_RULES_KEY) throw new Error("HTTP 403 Forbidden");
      return makePackage(KV_WORDS_KEY, 250, "SECRET_S3_PAYLOAD");
    });

    const res = await inspectSyncStatus();
    expect(getS3Object).toHaveBeenCalledTimes(3);
    expect(putS3Object).not.toHaveBeenCalled();
    expect(res.summary).toBe("partial_error");
    expect(res.items[0].status).toBe("remote_missing");
    expect(res.items[1].status).toBe("unknown");
    expect(res.items[2].status).toBe("remote_newer");
    expect(JSON.stringify(res)).not.toMatch(/SECRET_S3_PAYLOAD|SK_SECRET/);
  });

  test("rethrows AbortError instead of turning cancellation into unknown status", async () => {
    const controller = new AbortController();
    const abortErr = Object.assign(new Error("aborted"), {
      name: "AbortError",
    });

    createClient.mockReturnValue({
      exists: jest.fn(),
      getFileContents: jest.fn().mockRejectedValue(abortErr),
    });
    await expect(
      inspectSyncStatus(BASE_WEBDAV_CONFIG, { signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });

    getS3Object.mockRejectedValue(abortErr);
    await expect(
      inspectSyncStatus(BASE_S3_CONFIG, { signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("syncStatusFormat", () => {
  const mockI18n = (key) => key;

  test("normalizes zh_TW and handles undefined locales without throwing", () => {
    expect(toBcp47Locale("zh_TW")).toBe("zh-TW");
    expect(toBcp47Locale(undefined)).toBeUndefined();

    const ts = Date.UTC(2026, 11, 20, 15, 30, 45);
    expect(() => formatSyncTimestamp(ts, "zh_TW", "never")).not.toThrow();
    expect(() => formatSyncTimestamp(ts, undefined, "never")).not.toThrow();
    expect(formatSyncTimestamp(0, "en", "never")).toBe("never");
    expect(formatSyncTimestamp(NaN, "zh_TW", "never")).toBe("never");
  });

  test("formats readable durations across zh_TW, ru, ar, and undefined", () => {
    expect(formatSyncDuration(500, "en", mockI18n)).toBe(
      "sync_status_diff_moments"
    );
    expect(() => formatSyncDuration(6120_000, "zh_TW", mockI18n)).not.toThrow();
    expect(() => formatSyncDuration(90000_000, "ru", mockI18n)).not.toThrow();
    expect(() => formatSyncDuration(95_000, "ar", mockI18n)).not.toThrow();
    expect(() => formatSyncDuration(45_000, undefined, mockI18n)).not.toThrow();
  });
});
