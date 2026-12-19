jest.mock("./gm", () => ({ getGmMethod: jest.fn() }));
jest.mock("./client", () => ({ isExt: false, isGm: false }));
jest.mock("./browser", () => ({}));
jest.mock("./log", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      ...jest.requireActual("./log"),
      kissLog: jest.fn(),
    }))()
  )
);

function newPageStorage() {
  let page;
  jest.isolateModules(() => {
    page = require("./storage");
  });
  return page;
}

test("switching services preserves legacy settings and the latest Gist credentials across reloads", async () => {
  const {
    STOKEY_SYNC,
    OPT_SYNCTYPE_GIST,
    OPT_SYNCTYPE_WEBDAV,
  } = require("../config");
  const { selectSyncProfile } = require("./syncProfiles");
  const webdav = {
    syncType: OPT_SYNCTYPE_WEBDAV,
    syncUrl: "https://dav.example.invalid",
    syncUser: "dav-user",
    syncKey: "dav-password",
    syncEncryptKey: "dav-passphrase",
  };
  const shared = {
    autoSync: false,
    syncDataTypes: ["words"],
    dataCaches: { rules: 1 },
  };
  const first = newPageStorage();
  localStorage.clear();
  await first.storage.setObj(STOKEY_SYNC, {
    ...webdav,
    ...shared,
    syncMeta: { words: { syncAt: 42 } },
  });
  const switchTo = (page, type) =>
    page.saveEdit(STOKEY_SYNC, (current) => ({
      ...current,
      ...selectSyncProfile(current, type),
    }));
  await switchTo(first, OPT_SYNCTYPE_GIST);
  expect(await first.getSync()).toMatchObject({
    ...shared,
    syncType: OPT_SYNCTYPE_GIST,
    syncUrl: "",
    syncUser: "",
    syncKey: "",
    syncEncryptKey: "",
    destinationRevision: 1,
    syncMeta: {},
  });

  const gist = {
    syncUrl: "gist-id",
    syncKey: "gist-token",
    syncEncryptKey: "new-passphrase",
  };
  await first.putSync({ syncKey: gist.syncKey, syncEncryptKey: "initial" });
  await first.putSync({ syncUrl: gist.syncUrl }, { preserveDestination: true });
  await first.putSync(
    { syncEncryptKey: gist.syncEncryptKey },
    { preserveDestination: true }
  );
  const gistRevision = (await first.getSync()).destinationRevision;
  const second = newPageStorage();
  await switchTo(second, OPT_SYNCTYPE_WEBDAV);
  expect(await second.getSync()).toMatchObject({
    ...shared,
    ...webdav,
    destinationRevision: gistRevision + 1,
    syncMeta: {},
  });
  await switchTo(second, OPT_SYNCTYPE_GIST);
  expect(await second.getSync()).toMatchObject({ ...gist, syncUser: "" });

  await second.putSync({ syncEncryptKey: "" });
  expect(JSON.stringify(await second.getSync())).not.toContain(
    gist.syncEncryptKey
  );
  await switchTo(second, OPT_SYNCTYPE_WEBDAV);
  await switchTo(second, OPT_SYNCTYPE_GIST);
  expect((await second.getSync()).syncEncryptKey).toBe("");
});

test("preserves metadata updates from independent pages sharing storage", async () => {
  const originalLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
  let queue = Promise.resolve();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      // Model the browser's origin-wide lock manager, shared by both pages.
      request: jest.fn((_name, operation) => {
        const pending = queue.then(operation);
        queue = pending.catch(() => {});
        return pending;
      }),
    },
  });
  try {
    const first = newPageStorage();
    const second = newPageStorage();
    const { STOKEY_SYNC, KV_SETTING_KEY, KV_WORDS_KEY } = require("../config");
    localStorage.clear();
    await first.storage.setObj(STOKEY_SYNC, { syncMeta: {} });

    // Separate registries prevent a module-local queue from hiding the race.
    await Promise.all([
      first.putSyncMeta(KV_SETTING_KEY),
      second.putSyncMeta(KV_WORDS_KEY),
    ]);

    expect(
      Object.keys((await first.getSyncWithDefault()).syncMeta).sort()
    ).toEqual([KV_SETTING_KEY, KV_WORDS_KEY].sort());
  } finally {
    if (originalLocks) Object.defineProperty(navigator, "locks", originalLocks);
    else delete navigator.locks;
  }
});
