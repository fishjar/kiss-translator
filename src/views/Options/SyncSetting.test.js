import { act } from "react";
import { createRoot } from "react-dom/client";
import { Simulate } from "react-dom/test-utils";
import {
  KV_RULES_KEY,
  KV_SETTING_KEY,
  KV_WORDS_KEY,
  OPT_SYNCTYPE_ALL,
  OPT_SYNCTYPE_GIST,
  OPT_SYNCTYPE_S3,
  OPT_SYNCTYPE_WEBDAV,
  OPT_SYNCTYPE_WORKER,
} from "../../config";
import SyncSetting from "./SyncSetting";
import { kissLog } from "../../libs/log";
import { syncSelectedData } from "../../libs/sync";
import * as syncScope from "../../libs/syncScope";
import { changeSyncEncryptKey } from "../../libs/syncKeyRotation";
import { fetchRemoteSyncSnapshots } from "../../libs/syncStatus";
import SettingsSearchTarget from "./SettingsSearchTarget";
import { getSettingsSearchPrerequisite } from "./search";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let mockInitialSyncType = OPT_SYNCTYPE_WORKER;
let mockInitialSyncConfig = {};
let mockSyncLoading = false;
let mockPendingSyncKeys = [];
let mockReceiveSync;
const mockUpdateSync = jest.fn();
const mockReloadSync = jest.fn();
const mockConfirm = jest.fn();
const mockAlertSuccess = jest.fn();
const mockAlertError = jest.fn();

jest.mock("../../hooks/I18n", () => ({
  useI18n: () => (key) => key,
}));

jest.mock("../../hooks/Sync", () => {
  const React = require("react");

  return {
    useSync: () => {
      const [sync, setSync] = React.useState(() => ({
        syncType: mockInitialSyncType,
        syncUrl: "",
        syncUser: "",
        syncKey: "",
        syncEncryptKey: "",
        ...mockInitialSyncConfig,
      }));
      mockReceiveSync = setSync;
      const updateSync = async (change) => {
        mockUpdateSync(change);
        setSync((current) => ({
          ...current,
          ...(typeof change === "function" ? change(current) : change),
        }));
      };

      return {
        sync,
        isLoading: mockSyncLoading,
        updateSync,
        reloadSync: mockReloadSync,
      };
    },
  };
});

jest.mock("./index", () => ({
  useOptionsSyncPending: () => mockPendingSyncKeys,
}));

jest.mock("../../hooks/Alert", () => ({
  useAlert: () => ({
    error: mockAlertError,
    success: mockAlertSuccess,
  }),
}));

jest.mock("../../hooks/Confirm", () => ({
  useConfirm: () => mockConfirm,
}));

jest.mock("../../hooks/Setting", () => ({
  useSetting: () => ({ reloadSetting: jest.fn() }),
}));

jest.mock("../../libs/overviewBackup", () => ({
  readBackupSummary: async () => ({ rules: 1, words: 3, terminology: 2 }),
}));

jest.mock("../../libs/s3", () => ({
  getS3Object: jest.fn(),
  putS3Object: jest.fn(),
}));

jest.mock("../../libs/sync", () => ({
  syncSelectedData: jest.fn(),
  loadWebdav: jest.fn(),
  ensureWebdavRequestPatched: jest.fn(),
}));

jest.mock("../../libs/syncStatus", () => ({
  ...jest.requireActual("../../libs/syncStatus"),
  fetchRemoteSyncSnapshots: jest.fn(async () => ({
    checkedAt: Date.now(),
    remoteByKey: {},
  })),
}));

jest.mock("../../libs/syncKeyRotation", () => ({
  changeSyncEncryptKey: jest.fn(),
}));

jest.mock("../../libs/log", () =>
  jest.requireActual("../../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      kissLog: jest.fn(),
      LogLevel: { INFO: { value: 1 } },
    }))()
  )
);

function renderSyncSetting(initialSyncType, target = "", syncConfig = {}) {
  mockInitialSyncType = initialSyncType;
  mockInitialSyncConfig = syncConfig;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <SettingsSearchTarget
        target={target}
        label={target}
        fallbackLabel={getSettingsSearchPrerequisite("/sync", target)}
      >
        <SyncSetting />
      </SettingsSearchTarget>
    )
  );

  const radios = () => [
    ...container.querySelectorAll('.kt-sync-method[role="radio"]'),
  ];
  const radioFor = (syncType) =>
    radios().find((radio) => radio.textContent.includes(syncType));

  return {
    container,
    radioFor,
    radios,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function pressKey(element, key) {
  act(() => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

describe("SyncSetting automatic sync", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
  });

  test("defaults old configurations to enabled and saves the switch as a boolean", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WORKER);
    const input = view.container.querySelector('[name="autoSync"]');
    expect(input.checked).toBe(true);
    expect(
      view.container.querySelector("#auto-sync-description").textContent
    ).toBe("auto_sync_description");

    await act(async () => input.click());
    expect(mockUpdateSync).toHaveBeenLastCalledWith({ autoSync: false });
    expect(input.checked).toBe(false);
    await act(async () => input.click());
    expect(mockUpdateSync).toHaveBeenLastCalledWith({ autoSync: true });
    view.unmount();
  });

  test("defaults to three groups, requires confirmation for terminology and permits an empty local selection", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_GIST, "", {
      syncKey: "fixture",
      syncEncryptKey: "fixture",
    });
    const group = (key) =>
      view.container.querySelector(`input[name="sync-${key}"]`);
    try {
      expect(group("setting").checked).toBe(true);
      expect(group("rules").checked).toBe(true);
      expect(group("words").checked).toBe(true);
      expect(group("terminology").checked).toBe(false);
      expect(group("all").getAttribute("aria-checked")).toBe("mixed");
      mockConfirm.mockResolvedValueOnce(false);
      await act(async () => group("terminology").click());
      expect(mockUpdateSync).not.toHaveBeenCalled();
      await act(async () => group("all").click());
      expect(mockUpdateSync).toHaveBeenLastCalledWith({
        syncDataTypes: ["setting", "rules", "words", "terminology"],
      });
      expect(group("terminology").checked).toBe(true);
      await act(async () => group("all").click());
      expect(mockUpdateSync).toHaveBeenLastCalledWith({ syncDataTypes: [] });
      const syncButton = [...view.container.querySelectorAll("button")].find(
        (button) => button.textContent.trim() === "sync_now"
      );
      expect(syncButton.disabled).toBe(true);
      await act(async () => group("words").click());
      expect(mockUpdateSync).toHaveBeenLastCalledWith({
        syncDataTypes: ["words"],
      });
      expect(syncButton.disabled).toBe(false);
    } finally {
      view.unmount();
    }
  });

  test("cancelling WebDAV recovery leaves both copies untouched", async () => {
    const verification = jest
      .spyOn(syncScope, "needsWebdavVerification")
      .mockReturnValue(true);
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", {
      syncUrl: "https://dav.example.invalid",
      syncUser: "user",
      syncKey: "token",
      syncEncryptKey: "passphrase",
    });
    try {
      mockConfirm.mockResolvedValueOnce(false);
      const button = [...view.container.querySelectorAll("button")].find(
        (element) => element.textContent.trim() === "sync_now"
      );
      await act(async () => button.click());
      expect(mockConfirm).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "sync_webdav_recovery",
          focusCancel: true,
        })
      );
      expect(syncSelectedData).not.toHaveBeenCalled();
      expect(mockAlertSuccess).not.toHaveBeenCalled();
    } finally {
      verification.mockRestore();
      view.unmount();
    }
  });

  test("warns before resuming a previously synchronized category", async () => {
    const { KV_WORDS_KEY } = require("../../config");
    const view = renderSyncSetting(OPT_SYNCTYPE_GIST, "", {
      syncDataTypes: [],
      syncMeta: { [KV_WORDS_KEY]: { syncAt: 1234 } },
    });
    try {
      mockConfirm.mockResolvedValueOnce(false);
      await act(async () =>
        view.container.querySelector('[name="sync-words"]').click()
      );
      expect(mockConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ message: "sync_scope_enable_warning" })
      );
      expect(mockUpdateSync).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  test.each([false, true])(
    "manual sync remains available when automatic sync is off (failure: %s)",
    async (fails) => {
      const view = renderSyncSetting(OPT_SYNCTYPE_GIST, "", {
        autoSync: false,
        syncKey: "test-token",
        syncEncryptKey: "test-passphrase",
      });
      expect(view.container.querySelector('[name="autoSync"]').checked).toBe(
        false
      );
      const button = [...view.container.querySelectorAll("button")].find(
        (element) => element.textContent.trim() === "sync_now"
      );
      expect(button.disabled).toBe(false);
      if (fails) {
        syncSelectedData.mockRejectedValueOnce(new Error("network failed"));
      } else {
        syncSelectedData.mockResolvedValueOnce({});
      }
      await act(async () => button.click());
      expect(syncSelectedData).toHaveBeenCalledWith();
      expect(fails ? mockAlertError : mockAlertSuccess).toHaveBeenCalledWith(
        fails ? "sync_failed: network failed" : "sync_success"
      );
      expect(button.disabled).toBe(false);
      view.unmount();
    }
  );
});

describe("SyncSetting method selection", () => {
  beforeEach(() => {
    mockUpdateSync.mockReset();
  });

  test("guides a Gist URL search to the sync type without changing preferences", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_GIST, "data_sync_url");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));

    expect(view.container.querySelector('[name="syncUrl"]')).toBeNull();
    expect(
      view.container.querySelector(
        '[data-settings-search-target="data_sync_url"]'
      )
    ).toBe(view.container.querySelector(".kt-sync-methods"));
    expect(view.radioFor(OPT_SYNCTYPE_GIST).getAttribute("aria-checked")).toBe(
      "true"
    );
    expect(mockUpdateSync).not.toHaveBeenCalled();
    view.unmount();
  });

  test("keeps only the selected method in the tab order", () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV);

    expect(view.radios()).toHaveLength(OPT_SYNCTYPE_ALL.length);
    expect(view.radioFor(OPT_SYNCTYPE_WEBDAV).tabIndex).toBe(0);
    expect(view.radioFor(OPT_SYNCTYPE_WORKER).tabIndex).toBe(-1);
    expect(view.radioFor(OPT_SYNCTYPE_GIST).tabIndex).toBe(-1);
    expect(view.radioFor(OPT_SYNCTYPE_S3).tabIndex).toBe(-1);

    view.unmount();
  });

  test.each([
    ["ArrowRight", OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_GIST],
    ["ArrowRight", OPT_SYNCTYPE_GIST, OPT_SYNCTYPE_S3],
    ["ArrowRight", OPT_SYNCTYPE_S3, OPT_SYNCTYPE_WORKER],
    ["ArrowDown", OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_GIST],
    ["ArrowLeft", OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_WORKER],
    ["ArrowLeft", OPT_SYNCTYPE_WORKER, OPT_SYNCTYPE_S3],
    ["ArrowUp", OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_WORKER],
    ["Home", OPT_SYNCTYPE_S3, OPT_SYNCTYPE_WORKER],
    ["End", OPT_SYNCTYPE_WORKER, OPT_SYNCTYPE_S3],
  ])(
    "%s focuses and selects the target method",
    (key, initialSyncType, expectedSyncType) => {
      const view = renderSyncSetting(initialSyncType);
      const initialRadio = view.radioFor(initialSyncType);

      act(() => initialRadio.focus());
      pressKey(initialRadio, key);

      const expectedRadio = view.radioFor(expectedSyncType);
      expect(document.activeElement).toBe(expectedRadio);
      expect(expectedRadio.getAttribute("aria-checked")).toBe("true");
      expect(expectedRadio.tabIndex).toBe(0);
      expect(initialRadio.tabIndex).toBe(-1);
      expect(mockUpdateSync).toHaveBeenCalledTimes(1);

      view.unmount();
    }
  );

  test("does not write when the selected method is clicked again", () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WORKER);

    act(() => view.radioFor(OPT_SYNCTYPE_WORKER).click());

    expect(mockUpdateSync).not.toHaveBeenCalled();
    view.unmount();
  });

  test("keeps typed credentials per service and hides them again when switching", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", {
      syncEncryptKey: "webdav-passphrase",
      autoSync: false,
      syncDataTypes: ["words"],
    });
    const field = (name) => view.container.querySelector(`[name="${name}"]`);
    const change = (name, value) =>
      act(() => Simulate.change(field(name), { target: { name, value } }));
    try {
      change("syncUrl", "https://dav.example.invalid");
      change("syncUser", "dav-user");
      change("syncKey", "dav-password");
      for (const label of ["data_sync_key", "data_sync_encrypt_key"]) {
        await act(async () =>
          view.container
            .querySelector(`button[aria-label="show ${label}"]`)
            .click()
        );
      }
      expect(field("syncKey").type).toBe("text");
      expect(field("syncEncryptKey").type).toBe("text");

      await act(async () => view.radioFor(OPT_SYNCTYPE_S3).click());
      for (const name of ["syncUrl", "syncUser", "syncKey", "syncEncryptKey"]) {
        expect(field(name).value).toBe("");
      }
      expect(field("syncKey").type).toBe("password");
      expect(field("syncEncryptKey").type).toBe("password");
      expect(field("autoSync").checked).toBe(false);
      expect(field("sync-words").checked).toBe(true);
      expect(field("sync-rules").checked).toBe(false);
      change("syncUrl", "https://s3.example.invalid");
      change("syncKey", "s3-secret");
      change("s3Bucket", "backups");
      await act(async () => field("s3ForcePathStyle").click());

      pressKey(view.radioFor(OPT_SYNCTYPE_S3), "ArrowLeft");
      expect(field("syncUrl")).toBeNull();
      expect(field("syncKey").value).toBe("");
      change("syncKey", "gist-token");
      pressKey(view.radioFor(OPT_SYNCTYPE_GIST), "ArrowLeft");
      expect(field("syncUrl").value).toBe("https://dav.example.invalid");
      expect(field("syncUser").value).toBe("dav-user");
      expect(field("syncKey").value).toBe("dav-password");
      expect(field("syncEncryptKey").value).toBe("webdav-passphrase");

      await act(async () => view.radioFor(OPT_SYNCTYPE_S3).click());
      expect(field("syncUrl").value).toBe("https://s3.example.invalid");
      expect(field("syncKey").value).toBe("s3-secret");
      expect(field("s3Bucket").value).toBe("backups");
      expect(field("s3ForcePathStyle").checked).toBe(true);
      await act(async () => view.radioFor(OPT_SYNCTYPE_GIST).click());
      expect(field("syncKey").value).toBe("gist-token");
    } finally {
      view.unmount();
    }
  });

  test("a switch in another tab hides the new key and rejects a stale field edit", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WORKER);
    const key = () => view.container.querySelector('[name="syncKey"]');
    try {
      await act(async () =>
        view.container
          .querySelector('button[aria-label="show data_sync_key"]')
          .click()
      );
      expect(key().type).toBe("text");
      act(() => {
        // The storage controller rebases pending edits on the latest snapshot.
        mockReceiveSync({ syncType: OPT_SYNCTYPE_GIST, syncKey: "gist-token" });
        Simulate.change(key(), {
          target: { name: "syncKey", value: "worker-key" },
        });
      });
      expect(key().type).toBe("password");
      expect(key().value).toBe("gist-token");
    } finally {
      view.unmount();
    }
  });

  test("keeps the encryption dialog named and width-safe", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WORKER);
    const openDialog = view.container.querySelector(
      'button[aria-label="data_sync_encrypt_key"]'
    );

    await act(async () => openDialog.click());

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog.getAttribute("aria-labelledby")).toBe(
      "sync-encryption-dialog-title"
    );
    expect(
      document.getElementById("sync-encryption-dialog-title").textContent
    ).toBe("set_sync_encrypt_key");
    const fields = dialog.querySelector(
      ".MuiDialogContent-root .MuiStack-root"
    );
    expect(getComputedStyle(fields).width).toBe("360px");
    expect(getComputedStyle(fields).maxWidth).toBe("100%");
    expect(dialog.className).toContain("MuiDialog-paperWidthSm");
    expect(dialog.className).toContain("MuiDialog-paperFullWidth");
    expect(
      Array.from(dialog.querySelectorAll(".MuiInputLabel-root")).every(
        (label) => label.getAttribute("data-shrink") === "true"
      )
    ).toBe(true);
    view.unmount();
  });

  test("reloads the saved passphrase after successful rotation without a second write", async () => {
    const oldEncryptKey = "previous";
    const newEncryptKey = "replacement";
    const view = renderSyncSetting(OPT_SYNCTYPE_GIST, "", {
      syncEncryptKey: oldEncryptKey,
    });
    try {
      const edit = view.container.querySelector(
        'button[aria-label="data_sync_encrypt_key"]'
      );
      await act(async () => edit.click());
      const dialog = document.body.querySelector('[role="dialog"]');
      const inputs = dialog.querySelectorAll('input[type="password"]');
      act(() => {
        [oldEncryptKey, newEncryptKey, newEncryptKey].forEach((value, i) =>
          Simulate.change(inputs[i], { target: { value } })
        );
      });
      const save = [...dialog.querySelectorAll("button")].find(
        (button) => button.textContent.trim() === "save"
      );
      changeSyncEncryptKey.mockRejectedValueOnce(new Error("upload failed"));
      await act(async () => save.click());
      expect(changeSyncEncryptKey).toHaveBeenCalledWith({
        oldEncryptKey,
        newEncryptKey,
      });
      expect(mockUpdateSync).not.toHaveBeenCalled();

      changeSyncEncryptKey.mockResolvedValueOnce();
      await act(async () => save.click());
      expect(mockReloadSync).toHaveBeenCalledTimes(1);
      expect(mockUpdateSync).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  test("renders warnings merged into a single warning alert", () => {
    const workerView = renderSyncSetting(OPT_SYNCTYPE_WORKER);
    const warningAlerts = workerView.container.querySelectorAll(
      ".MuiAlert-standardWarning"
    );
    expect(warningAlerts).toHaveLength(1);
    expect(warningAlerts[0].textContent).toContain("sync_warn");
    expect(warningAlerts[0].textContent).toContain("sync_warn_2");
    expect(warningAlerts[0].textContent).not.toContain("sync_warn_gist");
    workerView.unmount();

    const gistView = renderSyncSetting(OPT_SYNCTYPE_GIST);
    const gistWarningAlerts = gistView.container.querySelectorAll(
      ".MuiAlert-standardWarning"
    );
    expect(gistWarningAlerts).toHaveLength(1);
    expect(gistWarningAlerts[0].textContent).toContain("sync_warn");
    expect(gistWarningAlerts[0].textContent).toContain("sync_warn_2");
    expect(gistWarningAlerts[0].textContent).toContain("sync_warn_gist");
    gistView.unmount();
  });
});

describe("SyncSetting S3 configuration", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
    });
  });

  test("renders S3 fields, persists path-style switch, and validates required fields", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_S3, "", {
      syncUrl: "https://acct.r2.cloudflarestorage.com",
      syncUser: "AKIA_TEST",
      syncKey: "SECRET_TEST",
      s3Bucket: "   ",
      s3Region: "auto",
      s3Prefix: "kiss",
      s3ForcePathStyle: false,
      syncEncryptKey: "passphrase",
    });

    expect(view.container.querySelector('[name="syncUrl"]')).not.toBeNull();
    expect(view.container.querySelector('[name="s3Bucket"]')).not.toBeNull();
    expect(view.container.querySelector('[name="s3Region"]')).not.toBeNull();
    expect(view.container.querySelector('[name="s3Prefix"]')).not.toBeNull();
    expect(view.container.querySelector('[name="syncUser"]')).not.toBeNull();
    expect(view.container.querySelector('[name="syncKey"]')).not.toBeNull();

    const syncButton = [...view.container.querySelectorAll("button")].find(
      (element) => element.textContent.trim() === "sync_now"
    );
    expect(syncButton.disabled).toBe(true);

    const pathStyleSwitch = view.container.querySelector(
      '[name="s3ForcePathStyle"]'
    );
    expect(pathStyleSwitch.checked).toBe(false);
    await act(async () => pathStyleSwitch.click());
    expect(mockUpdateSync).toHaveBeenCalledTimes(1);
    expect(pathStyleSwitch.checked).toBe(true);

    view.unmount();

    const readyView = renderSyncSetting(OPT_SYNCTYPE_S3, "", {
      syncUrl: "https://acct.r2.cloudflarestorage.com",
      syncUser: "AKIA_TEST",
      syncKey: "SECRET_TEST",
      s3Bucket: "my-bucket",
      syncEncryptKey: "passphrase",
    });
    const readyButton = [
      ...readyView.container.querySelectorAll("button"),
    ].find((element) => element.textContent.trim() === "sync_now");
    expect(readyButton.disabled).toBe(false);
    readyView.unmount();
  });

  test("guides a hidden S3 field search to sync type when another method is selected", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WORKER, "s3_bucket");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));

    expect(view.container.querySelector('[name="s3Bucket"]')).toBeNull();
    expect(
      view.container.querySelector('[data-settings-search-target="s3_bucket"]')
    ).toBe(view.container.querySelector(".kt-sync-methods"));
    view.unmount();
  });

  test("round-trips S3 share string with Unicode prefix and omits S3 fields for Worker", async () => {
    let clipboardText = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: jest.fn(async (text) => {
          clipboardText = text;
        }),
        readText: jest.fn(async () => clipboardText),
      },
      configurable: true,
    });

    const s3View = renderSyncSetting(OPT_SYNCTYPE_S3, "", {
      syncUrl: "https://s3.us-east-1.amazonaws.com",
      syncUser: "AKIA_TEST",
      syncKey: "SECRET_TEST",
      s3Bucket: "my-bucket",
      s3Region: "ap-northeast-1",
      s3Prefix: "备份/kiss",
      s3ForcePathStyle: true,
      syncEncryptKey: "passphrase",
    });
    const copyButton = [...s3View.container.querySelectorAll("button")].find(
      (element) => element.textContent.trim() === "copy"
    );
    await act(async () => copyButton.click());
    expect(clipboardText.startsWith("kt_")).toBe(true);
    s3View.unmount();

    const targetView = renderSyncSetting(OPT_SYNCTYPE_WORKER, "", {
      syncUrl: "https://worker.example.invalid",
      syncKey: "worker-key",
      syncUser: "hidden-legacy-user",
      syncEncryptKey: "worker-passphrase",
    });
    const importButton = [
      ...targetView.container.querySelectorAll("button"),
    ].find((element) => element.textContent.trim() === "import");
    await act(async () => importButton.click());
    const targetCopy = [
      ...targetView.container.querySelectorAll("button"),
    ].find((element) => element.textContent.trim() === "copy");
    await act(async () => targetCopy.click());
    expect(JSON.parse(atob(clipboardText.slice(3)))).toEqual({
      syncType: OPT_SYNCTYPE_S3,
      syncUrl: "https://s3.us-east-1.amazonaws.com",
      syncUser: "AKIA_TEST",
      syncKey: "SECRET_TEST",
      s3Bucket: "my-bucket",
      s3Region: "ap-northeast-1",
      s3Prefix: "备份/kiss",
      s3ForcePathStyle: true,
      syncEncryptKey: "passphrase",
    });

    await act(async () => targetView.radioFor(OPT_SYNCTYPE_WORKER).click());
    await act(async () => targetCopy.click());
    const decodedWorker = JSON.parse(atob(clipboardText.slice(3)));
    expect(decodedWorker).toEqual({
      syncType: OPT_SYNCTYPE_WORKER,
      syncUrl: "https://worker.example.invalid",
      syncUser: "",
      syncKey: "worker-key",
      syncEncryptKey: "worker-passphrase",
    });

    targetView.unmount();
  });

  test("does not log raw share strings or clipboard text when copying or importing", async () => {
    let clipboardText = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: jest.fn(async (text) => {
          clipboardText = text;
        }),
        readText: jest.fn(async () => clipboardText),
      },
      configurable: true,
    });

    const view = renderSyncSetting(OPT_SYNCTYPE_S3, "", {
      syncUrl: "https://s3.us-east-1.amazonaws.com",
      syncUser: "AKIA_SECRET_USER",
      syncKey: "SECRET_ACCESS_KEY_VALUE",
      s3Bucket: "my-bucket",
      syncEncryptKey: "SUPER_SECRET_PASSPHRASE",
    });
    const copyButton = [...view.container.querySelectorAll("button")].find(
      (element) => element.textContent.trim() === "copy"
    );
    const importButton = [...view.container.querySelectorAll("button")].find(
      (element) => element.textContent.trim() === "import"
    );

    kissLog.mockClear();
    await act(async () => copyButton.click());
    expect(clipboardText.startsWith("kt_")).toBe(true);
    expect(kissLog.mock.calls).toEqual([["Share string copied to clipboard"]]);
    expect(JSON.stringify(kissLog.mock.calls)).not.toContain(clipboardText);
    expect(JSON.stringify(kissLog.mock.calls)).not.toContain(
      "SECRET_ACCESS_KEY_VALUE"
    );

    kissLog.mockClear();
    await act(async () => importButton.click());
    expect(kissLog.mock.calls).toEqual([["read_clipboard"]]);
    expect(JSON.stringify(kissLog.mock.calls)).not.toContain(clipboardText);

    const invalidClipboard = "not-a-share-string-PRIVATE_CLIPBOARD_TOKEN";
    clipboardText = invalidClipboard;
    mockUpdateSync.mockClear();
    kissLog.mockClear();
    await act(async () => importButton.click());
    expect(mockUpdateSync).not.toHaveBeenCalled();
    expect(kissLog.mock.calls).toEqual([
      ["read_clipboard"],
      ["Invalid share string"],
    ]);
    expect(JSON.stringify(kissLog.mock.calls)).not.toContain(invalidClipboard);

    view.unmount();
  });
});

describe("SyncSetting status panel", () => {
  const baseWebdav = {
    syncUrl: "https://dav.example.com",
    syncUser: "alice",
    syncKey: "secret",
    syncEncryptKey: "passphrase",
    syncMeta: {
      [KV_SETTING_KEY]: {
        updateAt: 1_700_000_200_000,
        syncAt: 1_700_000_100_000,
      },
      [KV_RULES_KEY]: {
        updateAt: 1_700_000_100_000,
        syncAt: 1_700_000_100_000,
      },
      [KV_WORDS_KEY]: {
        updateAt: 1_700_000_100_000,
        syncAt: 1_700_000_100_000,
      },
    },
  };

  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSyncLoading = false;
    mockPendingSyncKeys = [];
    mockConfirm.mockResolvedValue(true);
    mockReloadSync.mockResolvedValue(undefined);
    fetchRemoteSyncSnapshots.mockResolvedValue({
      checkedAt: 1_700_000_300_000,
      remoteByKey: {
        [KV_SETTING_KEY]: { state: "present", updateAt: 1_700_000_100_000 },
        [KV_RULES_KEY]: { state: "present", updateAt: 1_700_000_200_000 },
        [KV_WORDS_KEY]: { state: "present", updateAt: 1_700_000_100_000 },
      },
    });
  });

  test("auto-checks once for complete WebDAV config and hides panel for Worker/Gist", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    await act(async () => Promise.resolve());

    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector(".kt-sync-status")).not.toBeNull();
    expect(view.container.textContent).toContain("sync_status_summary_mixed");
    const settingItem = view.container.querySelector(
      '[data-testid="sync-status-item-setting"]'
    );
    const rulesItem = view.container.querySelector(
      '[data-testid="sync-status-item-rules"]'
    );
    const wordsItem = view.container.querySelector(
      '[data-testid="sync-status-item-words"]'
    );
    expect(settingItem.textContent).toContain("sync_status_diff_local_newer");
    expect(rulesItem.textContent).toContain("sync_status_diff_remote_newer");
    expect(wordsItem.textContent).toContain("sync_status_item_in_sync");
    // 融合进「同步范围」后，每项的 sync_last_success 只应出现一次，不再重复展示。
    expect(
      (settingItem.textContent.match(/sync_last_success/g) || []).length
    ).toBe(1);
    expect(
      view.container.querySelectorAll('[data-testid^="sync-status-item-"]')
        .length
    ).toBe(3);
    view.unmount();

    fetchRemoteSyncSnapshots.mockClear();
    const workerView = renderSyncSetting(OPT_SYNCTYPE_WORKER, "", {
      syncUrl: "https://worker.example.com",
      syncKey: "k",
    });
    expect(workerView.container.querySelector(".kt-sync-status")).toBeNull();
    expect(fetchRemoteSyncSnapshots).not.toHaveBeenCalled();
    workerView.unmount();

    const gistView = renderSyncSetting(OPT_SYNCTYPE_GIST, "", {
      syncKey: "ghp_test",
    });
    expect(gistView.container.querySelector(".kt-sync-status")).toBeNull();
    expect(fetchRemoteSyncSnapshots).not.toHaveBeenCalled();
    gistView.unmount();
  });

  test("skips check when config is incomplete and waits while startup sync is pending", async () => {
    const incomplete = renderSyncSetting(OPT_SYNCTYPE_S3, "", {
      syncUrl: "https://s3.example.com",
      syncUser: "ak",
      syncKey: "sk",
      s3Bucket: "",
    });
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).not.toHaveBeenCalled();
    expect(incomplete.container.textContent).toContain(
      "sync_status_incomplete"
    );
    incomplete.unmount();

    mockPendingSyncKeys = ["kiss-translator_setting_v2"];
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).not.toHaveBeenCalled();
    view.unmount();
  });

  test("invalidates stale result when connection changes, keeps errors inside panel, and prevents duplicate clicks", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    await act(async () => Promise.resolve());
    expect(view.container.textContent).toContain("sync_status_summary_mixed");

    const urlInput = view.container.querySelector('[name="syncUrl"]');
    await act(async () => {
      Simulate.change(urlInput, {
        target: { name: "syncUrl", value: "https://dav2.example.com" },
      });
    });
    expect(view.container.textContent).toContain("sync_status_config_changed");
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);

    const pending = deferred();
    fetchRemoteSyncSnapshots.mockReturnValueOnce(pending.promise);
    const recheckBtn = view.container.querySelector(
      `button[aria-label="sync_status_recheck"]`
    );
    await act(async () => {
      recheckBtn.click();
      recheckBtn.click();
    });
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(2);
    expect(recheckBtn.disabled).toBe(true);

    await act(async () => {
      pending.reject(new Error("HTTP 503 Unavailable"));
    });
    expect(mockAlertError).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain("sync_status_summary_error");
    expect(view.container.textContent).toContain("HTTP 503 Unavailable");
    view.unmount();
  });

  test("refreshes after sync and passphrase rotation without turning refresh failure into sync error", async () => {
    syncSelectedData.mockResolvedValueOnce({ setting: { isNew: false } });
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);

    fetchRemoteSyncSnapshots.mockRejectedValueOnce(new Error("offline"));
    const syncBtn = [...view.container.querySelectorAll("button")].find(
      (element) => element.textContent.trim() === "sync_now"
    );
    await act(async () => {
      syncBtn.click();
    });
    await act(async () => Promise.resolve());

    expect(mockAlertSuccess).toHaveBeenCalledWith("sync_success");
    expect(mockAlertError).not.toHaveBeenCalled();
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(2);
    expect(view.container.textContent).toContain("offline");
    view.unmount();
  });

  test("recomputes status live when local syncMeta updates without extra network calls and never shows 1970", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", {
      ...baseWebdav,
      syncMeta: {
        [KV_SETTING_KEY]: { updateAt: 0, syncAt: 0 },
        [KV_RULES_KEY]: {
          updateAt: 1_700_000_100_000,
          syncAt: 1_700_000_100_000,
        },
        [KV_WORDS_KEY]: {
          updateAt: 1_700_000_100_000,
          syncAt: 1_700_000_100_000,
        },
      },
    });
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).not.toContain("1970");
    expect(
      view.container.querySelector('[data-testid="sync-status-item-setting"]')
        .textContent
    ).toContain("sync_status_item_first_sync_remote");

    await act(async () => {
      mockReceiveSync((current) => ({
        ...current,
        syncMeta: {
          ...current.syncMeta,
          [KV_RULES_KEY]: {
            updateAt: 1_700_000_900_000,
            syncAt: 1_700_000_100_000,
          },
        },
      }));
    });
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);
    expect(
      view.container.querySelector('[data-testid="sync-status-item-rules"]')
        .textContent
    ).toContain("sync_status_diff_local_newer");
    view.unmount();
  });

  test("shows not modified instead of unknown when both local and present cloud updateAt are 0", async () => {
    fetchRemoteSyncSnapshots.mockResolvedValueOnce({
      checkedAt: 1_700_000_300_000,
      remoteByKey: {
        [KV_SETTING_KEY]: { state: "present", updateAt: 0 },
        [KV_RULES_KEY]: { state: "present", updateAt: 0 },
        [KV_WORDS_KEY]: { state: "present", updateAt: 0 },
      },
    });
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", {
      ...baseWebdav,
      syncMeta: {
        [KV_SETTING_KEY]: { updateAt: 0, syncAt: 1_700_000_100_000 },
        [KV_RULES_KEY]: { updateAt: 0, syncAt: 1_700_000_100_000 },
        [KV_WORDS_KEY]: { updateAt: 0, syncAt: 1_700_000_100_000 },
      },
    });
    await act(async () => Promise.resolve());

    const wordsItem = view.container.querySelector(
      '[data-testid="sync-status-item-words"]'
    );
    expect(wordsItem.textContent).toContain("sync_status_item_in_sync");
    expect(wordsItem.textContent).toContain("sync_status_not_modified");
    expect(wordsItem.textContent).not.toContain("sync_status_unknown_value");
    expect(wordsItem.textContent).not.toContain("1970");
    view.unmount();
  });

  test("does not auto-check when filling the missing field after opening incomplete", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", {
      ...baseWebdav,
      syncKey: "",
    });
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).not.toHaveBeenCalled();

    const keyInput = view.container.querySelector('[name="syncKey"]');
    await act(async () => {
      Simulate.change(keyInput, {
        target: { name: "syncKey", value: "a" },
      });
    });
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).not.toHaveBeenCalled();
    view.unmount();
  });

  test("ignores a stale response that resolves after a connection change", async () => {
    const stale = deferred();
    fetchRemoteSyncSnapshots.mockReturnValueOnce(stale.promise);

    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);

    const urlInput = view.container.querySelector('[name="syncUrl"]');
    await act(async () => {
      Simulate.change(urlInput, {
        target: { name: "syncUrl", value: "https://dav-new.example.com" },
      });
    });
    expect(view.container.textContent).toContain("sync_status_config_changed");

    await act(async () => {
      stale.resolve({
        checkedAt: 1_700_000_500_000,
        remoteByKey: {
          [KV_SETTING_KEY]: { state: "present", updateAt: 1_700_000_100_000 },
        },
      });
    });
    expect(view.container.textContent).toContain("sync_status_config_changed");
    expect(view.container.textContent).not.toContain(
      "sync_status_summary_local_newer"
    );
    view.unmount();
  });

  test("refreshes status after passphrase rotation without masking success", async () => {
    changeSyncEncryptKey.mockResolvedValueOnce(undefined);
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);

    const editBtn = view.container.querySelector(
      'button[aria-label="data_sync_encrypt_key"]'
    );
    await act(async () => {
      editBtn.click();
    });

    const inputs = [...document.querySelectorAll('[role="dialog"] input')];
    await act(async () => {
      Simulate.change(inputs[0], { target: { value: "old-passphrase" } });
      Simulate.change(inputs[1], { target: { value: "new-passphrase" } });
      Simulate.change(inputs[2], { target: { value: "new-passphrase" } });
    });

    fetchRemoteSyncSnapshots.mockRejectedValueOnce(new Error("timeout"));
    const saveBtn = [
      ...document.querySelectorAll('[role="dialog"] button'),
    ].find((element) => element.textContent.trim() === "save");
    await act(async () => {
      saveBtn.click();
    });
    await act(async () => Promise.resolve());

    expect(changeSyncEncryptKey).toHaveBeenCalledTimes(1);
    expect(mockAlertSuccess).toHaveBeenCalledWith("sync_success");
    expect(mockAlertError).not.toHaveBeenCalled();
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(2);
    expect(view.container.textContent).toContain("timeout");
    view.unmount();
  });

  test("shows scope-changed notice without fake errors when adding terminology after check", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);

    const terminologyCheckbox = view.container.querySelector(
      'input[name="sync-terminology"]'
    );
    await act(async () => {
      terminologyCheckbox.click();
    });

    expect(view.container.textContent).toContain("sync_status_scope_changed");
    expect(view.container.textContent).not.toContain(
      "sync_status_summary_partial_error"
    );
    expect(view.container.textContent).not.toContain("Unknown error");
    expect(
      view.container.querySelector(
        '[data-testid="sync-status-item-terminology"]'
      )
    ).toBeNull();
    view.unmount();
  });

  test("does not report config changed when useSync finishes initial hydration", async () => {
    mockSyncLoading = true;
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).not.toHaveBeenCalled();

    mockSyncLoading = false;
    await act(async () => {
      mockReceiveSync((current) => ({ ...current }));
    });
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).not.toContain(
      "sync_status_config_changed"
    );
    view.unmount();
  });

  test("debounces a remote refresh when background sync advances syncAt without showing stale local-newer", async () => {
    jest.useFakeTimers();
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    try {
      await act(async () => Promise.resolve());
      expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);
      expect(view.container.textContent).toContain("sync_status_summary_mixed");

      fetchRemoteSyncSnapshots.mockResolvedValueOnce({
        checkedAt: 1_700_000_600_000,
        remoteByKey: {
          [KV_SETTING_KEY]: { state: "present", updateAt: 1_700_000_500_000 },
          [KV_RULES_KEY]: { state: "present", updateAt: 1_700_000_500_000 },
          [KV_WORDS_KEY]: { state: "present", updateAt: 1_700_000_100_000 },
        },
      });

      // 模拟后台连续完成 setting 与 rules 的自动同步，推进 syncAt。
      await act(async () => {
        mockReceiveSync((current) => ({
          ...current,
          syncMeta: {
            ...current.syncMeta,
            [KV_SETTING_KEY]: {
              updateAt: 1_700_000_500_000,
              syncAt: 1_700_000_500_000,
            },
          },
        }));
      });
      await act(async () => {
        mockReceiveSync((current) => ({
          ...current,
          syncMeta: {
            ...current.syncMeta,
            [KV_RULES_KEY]: {
              updateAt: 1_700_000_500_000,
              syncAt: 1_700_000_500_000,
            },
          },
        }));
      });

      // 防抖等待窗口内进入检查态，不拿新 syncMeta 对比旧快照误报“本地较新”。
      expect(view.container.textContent).toContain("sync_status_checking");
      expect(view.container.textContent).not.toContain(
        "sync_status_diff_local_newer"
      );
      expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);

      await act(async () => {
        jest.advanceTimersByTime(350);
      });
      await act(async () => Promise.resolve());

      expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(2);
      expect(view.container.textContent).toContain(
        "sync_status_summary_in_sync"
      );
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  test("refreshes again when background sync completes while an initial check is in flight", async () => {
    jest.useFakeTimers();
    const initialRequest = deferred();
    fetchRemoteSyncSnapshots.mockReturnValueOnce(initialRequest.promise);

    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    try {
      await act(async () => Promise.resolve());
      expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);

      // 初始检查尚未返回时，后台同步完成了 setting 上传并推进 syncAt。
      await act(async () => {
        mockReceiveSync((current) => ({
          ...current,
          syncMeta: {
            ...current.syncMeta,
            [KV_SETTING_KEY]: {
              updateAt: 1_700_000_500_000,
              syncAt: 1_700_000_500_000,
            },
          },
        }));
      });

      fetchRemoteSyncSnapshots.mockResolvedValueOnce({
        checkedAt: 1_700_000_600_000,
        remoteByKey: {
          [KV_SETTING_KEY]: { state: "present", updateAt: 1_700_000_500_000 },
          [KV_RULES_KEY]: { state: "present", updateAt: 1_700_000_100_000 },
          [KV_WORDS_KEY]: { state: "present", updateAt: 1_700_000_100_000 },
        },
      });

      await act(async () => {
        initialRequest.resolve({
          checkedAt: 1_700_000_400_000,
          remoteByKey: {
            [KV_SETTING_KEY]: { state: "present", updateAt: 1_700_000_100_000 },
            [KV_RULES_KEY]: { state: "present", updateAt: 1_700_000_100_000 },
            [KV_WORDS_KEY]: { state: "present", updateAt: 1_700_000_100_000 },
          },
        });
      });

      await act(async () => {
        jest.advanceTimersByTime(350);
      });
      await act(async () => Promise.resolve());

      expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(2);
      expect(view.container.textContent).toContain(
        "sync_status_summary_in_sync"
      );
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  test("shows a single scope-changed hint when replacing all checked items with an unchecked item", async () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WEBDAV, "", baseWebdav);
    await act(async () => Promise.resolve());
    expect(fetchRemoteSyncSnapshots).toHaveBeenCalledTimes(1);

    await act(async () => {
      view.container.querySelector('input[name="sync-terminology"]').click();
    });
    await act(async () => {
      view.container.querySelector('input[name="sync-setting"]').click();
    });
    await act(async () => {
      view.container.querySelector('input[name="sync-rules"]').click();
    });
    await act(async () => {
      view.container.querySelector('input[name="sync-words"]').click();
    });

    const statusBar = view.container.querySelector(".kt-sync-status");
    expect(statusBar.textContent).toContain("sync_status_scope_changed");
    expect(statusBar.textContent).not.toContain("sync_status_not_checked");
    expect(
      (statusBar.textContent.match(/sync_status_scope_changed/g) || []).length
    ).toBe(1);
    expect(statusBar.querySelectorAll(".MuiAlert-root")).toHaveLength(0);
    view.unmount();
  });
});
