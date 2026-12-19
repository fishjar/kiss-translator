import { act } from "react";
import { createRoot } from "react-dom/client";
import { Simulate } from "react-dom/test-utils";
import {
  OPT_SYNCTYPE_ALL,
  OPT_SYNCTYPE_GIST,
  OPT_SYNCTYPE_S3,
  OPT_SYNCTYPE_WEBDAV,
  OPT_SYNCTYPE_WORKER,
} from "../../config";
import SyncSetting from "./SyncSetting";
import { kissLog } from "../../libs/log";
import { syncSelectedData } from "../../libs/sync";
import { changeSyncEncryptKey } from "../../libs/syncKeyRotation";
import SettingsSearchTarget from "./SettingsSearchTarget";
import { getSettingsSearchPrerequisite } from "./search";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let mockInitialSyncType = OPT_SYNCTYPE_WORKER;
let mockInitialSyncConfig = {};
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

      return { sync, updateSync, reloadSync: mockReloadSync };
    },
  };
});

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

jest.mock("../../libs/sync", () => ({
  syncSelectedData: jest.fn(),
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
