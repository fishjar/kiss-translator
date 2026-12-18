import { act } from "react";
import { createRoot } from "react-dom/client";
import { Simulate } from "react-dom/test-utils";
import {
  OPT_SYNCTYPE_ALL,
  OPT_SYNCTYPE_GIST,
  OPT_SYNCTYPE_WEBDAV,
  OPT_SYNCTYPE_WORKER,
} from "../../config";
import SyncSetting from "./SyncSetting";
import { syncSelectedData } from "../../libs/sync";
import { changeSyncEncryptKey } from "../../libs/syncKeyRotation";
import SettingsSearchTarget from "./SettingsSearchTarget";
import { getSettingsSearchPrerequisite } from "./search";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let mockInitialSyncType = OPT_SYNCTYPE_WORKER;
let mockInitialSyncConfig = {};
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
      const updateSync = async (patch) => {
        mockUpdateSync(patch);
        setSync((current) => ({ ...current, ...patch }));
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

    view.unmount();
  });

  test.each([
    ["ArrowRight", OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_GIST],
    ["ArrowRight", OPT_SYNCTYPE_GIST, OPT_SYNCTYPE_WORKER],
    ["ArrowDown", OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_GIST],
    ["ArrowLeft", OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_WORKER],
    ["ArrowLeft", OPT_SYNCTYPE_WORKER, OPT_SYNCTYPE_GIST],
    ["ArrowUp", OPT_SYNCTYPE_WEBDAV, OPT_SYNCTYPE_WORKER],
    ["Home", OPT_SYNCTYPE_GIST, OPT_SYNCTYPE_WORKER],
    ["End", OPT_SYNCTYPE_WORKER, OPT_SYNCTYPE_GIST],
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
      expect(mockUpdateSync).toHaveBeenCalledWith({
        syncType: expectedSyncType,
      });

      view.unmount();
    }
  );

  test("does not write when the selected method is clicked again", () => {
    const view = renderSyncSetting(OPT_SYNCTYPE_WORKER);

    act(() => view.radioFor(OPT_SYNCTYPE_WORKER).click());

    expect(mockUpdateSync).not.toHaveBeenCalled();
    view.unmount();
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
