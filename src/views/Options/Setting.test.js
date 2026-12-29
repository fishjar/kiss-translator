/* eslint-disable testing-library/no-container, testing-library/no-unnecessary-act */
// Direct React DOM fixtures require act and explicit DOM queries.
import { act } from "react";
import { createRoot } from "react-dom/client";
import SettingsPage, {
  AutoTranslateClipboardSetting,
  ExtCommands,
} from "./Setting";
import UploadButton from "./UploadButton";
import {
  DEFAULT_SETTING,
  MSG_CONTEXT_MENUS,
  MSG_UPDATE_CSP,
  OPT_TRANS_GEMINI,
  STOKEY_FAB,
  STOKEY_RULES,
  STOKEY_SETTING,
  STOKEY_WORDS,
} from "../../config";
import { sendBgMsg } from "../../libs/msg";
import * as overviewBackup from "../../libs/overviewBackup";
import { storage } from "../../libs/storage";
import { downloadBlobFile } from "../../libs/utils";
import { browser } from "../../libs/browser";
import { I18N } from "../../config/i18n";
import { logger } from "../../libs/log";
import { useAlert } from "../../hooks/Alert";
import { ConfirmProvider } from "../../hooks/Confirm";
import { useSetting } from "../../hooks/Setting";
import { useFab } from "../../hooks/Fab";
import { useShortcut } from "../../hooks/Shortcut";
import { tryClearCaches } from "../../libs/cache";
import {
  hasClipboardReadPermission,
  requestClipboardReadPermission,
} from "../../libs/clipboard";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../libs/browser", () => ({
  browser: {
    commands: { getAll: jest.fn() },
    tabs: { create: jest.fn() },
    permissions: {
      onAdded: { addListener: jest.fn(), removeListener: jest.fn() },
      onRemoved: { addListener: jest.fn(), removeListener: jest.fn() },
    },
  },
}));

jest.mock("../../hooks/I18n", () => ({
  useI18n: () => (key) => key,
}));

jest.mock("../../hooks/Alert", () => ({
  useAlert: jest.fn(),
}));

jest.mock("../../hooks/Setting", () => ({ useSetting: jest.fn() }));
let mockIsExt = true;
jest.mock("../../libs/client", () => ({
  isAutoTranslateClipboardSupported: true,
  get isExt() {
    return mockIsExt;
  },
}));
jest.mock("../../libs/clipboard", () => ({
  CLIPBOARD_READ_PERMISSION: "clipboardRead",
  hasClipboardReadPermission: jest.fn(),
  requestClipboardReadPermission: jest.fn(),
}));
jest.mock("../../hooks/Shortcut", () => ({ useShortcut: jest.fn() }));
jest.mock("./ShortcutInput", () => () => null);
jest.mock("../../hooks/Fab", () => ({ useFab: jest.fn() }));
jest.mock("../../libs/msg", () => ({ sendBgMsg: jest.fn() }));
jest.mock("../../libs/sync", () => ({ scheduleDataSync: jest.fn() }));
jest.mock("../../libs/cache", () => ({ tryClearCaches: jest.fn() }));
jest.mock("../../libs/log", () =>
  jest.requireActual("../../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      kissLog: jest.fn(),
      LogLevel: { INFO: { value: 3 } },
    }))()
  )
);
jest.mock("./UploadButton", () => jest.fn(() => null));
jest.mock("../../libs/utils", () => ({
  ...jest.requireActual("../../libs/utils"),
  downloadBlobFile: jest.fn(),
}));
jest.mock("../../hooks/ValidationInput", () => () => null);
jest.mock("./OverviewHero", () => () => null);

const commands = [
  {
    name: "toggleTranslate",
    description: "Toggle Translate",
    shortcut: "Alt+Q",
  },
];
const alert = {
  info: jest.fn(),
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
};
const originalUserAgent = navigator.userAgent;

function setUserAgent(userAgent) {
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: userAgent,
  });
}

async function renderCommands() {
  const container = document.createElement("div");
  const root = createRoot(container);

  await act(async () => {
    root.render(<ExtCommands />);
  });

  return { container, root };
}

function Settings() {
  return (
    <ConfirmProvider>
      <SettingsPage />
    </ConfirmProvider>
  );
}

async function renderSettings() {
  const container = document.createElement("div");
  const root = createRoot(container);

  await act(async () => {
    root.render(<Settings />);
  });

  return { container, root };
}

describe("Settings overview layout", () => {
  test("legacy native detector instances are projected without enabling disabled entries", async () => {
    browser.commands.getAll.mockResolvedValue([]);
    useAlert.mockReturnValue(alert);
    useSetting.mockReturnValue({
      setting: {
        uiLang: "zh",
        logLevel: 3,
        clearCache: false,
        langDetector: "legacy-google",
        transApis: [
          {
            apiSlug: "legacy-google",
            apiType: "Google",
            apiName: "Legacy detector",
          },
          {
            apiSlug: "disabled-google",
            apiType: "Google",
            apiName: "Disabled detector",
            isDisabled: true,
          },
        ],
      },
      updateSetting: jest.fn(),
    });
    useFab.mockReturnValue({ fab: {}, updateFab: jest.fn() });
    const { container, root } = await renderSettings();
    try {
      expect(container.textContent).toContain("Legacy detector");
      const field = [...container.querySelectorAll("input")]
        .find((input) => input.value === "legacy-google")
        .closest(".MuiFormControl-root");
      act(() =>
        field
          .querySelector('[role="combobox"]')
          .dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, button: 0 })
          )
      );
      expect(
        [...document.querySelectorAll('[role="option"]')].map(
          (option) => option.textContent
        )
      ).not.toContain("Disabled detector");
    } finally {
      act(() => root.unmount());
    }
  });
  test("keeps the list-style grid free of spacing gutters", async () => {
    browser.commands.getAll.mockResolvedValue([]);
    useAlert.mockReturnValue({ info: jest.fn(), success: jest.fn() });
    useSetting.mockReturnValue({
      setting: { uiLang: "zh", logLevel: 3, clearCache: false },
      updateSetting: jest.fn(),
    });
    useFab.mockReturnValue({ fab: {}, updateFab: jest.fn() });

    const { container, root } = await renderSettings();
    const overviewGrid = container.querySelector(
      ".kt-overview-settings > .MuiGrid-container"
    );

    expect(overviewGrid).not.toBeNull();
    expect(overviewGrid.className).not.toMatch(/MuiGrid-spacing-xs-/);

    act(() => root.unmount());
  });
});

describe("Settings cache feedback", () => {
  beforeEach(() => {
    browser.commands.getAll.mockResolvedValue([]);
    alert.success.mockReset();
    alert.error.mockReset();
    useAlert.mockReturnValue(alert);
    useSetting.mockReturnValue({
      setting: { uiLang: "zh", logLevel: 3, clearCache: false },
      updateSetting: jest.fn(),
    });
    useFab.mockReturnValue({ fab: {}, updateFab: jest.fn() });
    tryClearCaches.mockReset();
  });

  test.each([true, false])(
    "waits for cache completion before reporting success=%s",
    async (cleared) => {
      let resolveClear;
      tryClearCaches.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveClear = resolve;
          })
      );
      const { container, root } = await renderSettings();
      const button = Array.from(container.querySelectorAll("button")).find(
        (element) => element.textContent === "clear_all_cache_now"
      );
      act(() => button.click());
      expect(tryClearCaches).toHaveBeenCalledTimes(1);
      expect(alert.success).not.toHaveBeenCalled();
      expect(alert.error).not.toHaveBeenCalled();

      await act(async () => resolveClear(cleared));
      expect(cleared ? alert.success : alert.error).toHaveBeenCalledWith(
        cleared ? "clear_success" : "clear_failed"
      );
      expect(cleared ? alert.error : alert.success).not.toHaveBeenCalled();
      act(() => root.unmount());
    }
  );
});

describe("Settings backup dialogs", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsExt = false;
    useShortcut.mockReturnValue({ shortcut: [], setShortcut: jest.fn() });
    localStorage.clear();
    browser.commands.getAll.mockResolvedValue([]);
    useAlert.mockReturnValue(alert);
    useSetting.mockReturnValue({
      setting: { uiLang: "zh", logLevel: 3, clearCache: false },
      updateSetting: jest.fn(),
    });
    useFab.mockReturnValue({ fab: {}, updateFab: jest.fn() });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    mockIsExt = true;
    localStorage.clear();
  });

  const modal = () => document.querySelector('[role="dialog"]');
  const action = (label, node = modal()) =>
    Array.from(node.querySelectorAll("button")).find(
      (el) => el.textContent === label
    );
  const upload = (text) =>
    act(async () =>
      UploadButton.mock.calls.at(-1)[0].handleImport(text, "backup.json")
    );

  test("focuses cancel and writes only after confirming a reset", async () => {
    const saved = {
      ...DEFAULT_SETTING,
      uiLang: "zh",
      darkMode: "dark",
      transApis: [{ apiSlug: "my-service", apiType: OPT_TRANS_GEMINI }],
    };
    const rules = [{ pattern: "*", apiSlug: "my-service" }];
    await storage.setObj(STOKEY_RULES, rules);
    await storage.setObj(STOKEY_SETTING, saved);
    const { root, container } = await renderSettings();
    try {
      const reset = action("settings_reset", container);
      await act(async () => reset.click());
      expect(modal().textContent).toContain("settings_reset_message");
      expect(document.activeElement).toBe(action("cancel_action"));
      await act(async () => action("cancel_action").click());
      expect(await storage.getObj(STOKEY_SETTING)).toEqual(saved);
      expect(alert.success).not.toHaveBeenCalled();

      await act(async () => reset.click());
      await act(async () => action("settings_reset").click());
      expect(await storage.getObj(STOKEY_SETTING)).toMatchObject({
        uiLang: "zh",
        darkMode: DEFAULT_SETTING.darkMode,
        transApis: DEFAULT_SETTING.transApis,
      });
      expect(await storage.getObj(STOKEY_RULES)).toEqual(rules);
      expect(alert.success).toHaveBeenCalledWith("settings_reset_success");
      expect(sendBgMsg).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });

  test("locks backup actions until reset commits and refreshes browser registrations", async () => {
    mockIsExt = true;
    let finish;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    jest
      .spyOn(overviewBackup, "resetOverviewSettings")
      .mockReturnValue(pending);
    const { root, container } = await renderSettings();
    try {
      const reset = action("settings_reset", container);
      await act(async () => reset.click());
      await act(async () => action("settings_reset").click());
      expect(reset.disabled).toBe(true);
      expect(action("backup_export", container).disabled).toBe(true);
      expect(UploadButton.mock.calls.at(-1)[0].disabled).toBe(true);
      expect(sendBgMsg).not.toHaveBeenCalled();
      await act(async () => finish(["setting"]));
      expect(sendBgMsg).toHaveBeenCalledWith(
        MSG_CONTEXT_MENUS,
        DEFAULT_SETTING.contextMenuType
      );
      expect(sendBgMsg).toHaveBeenCalledWith(MSG_UPDATE_CSP, {
        csplist: DEFAULT_SETTING.csplist,
      });
      expect(reset.disabled).toBe(false);
      expect(alert.success).toHaveBeenCalledWith("settings_reset_success");
    } finally {
      act(() => root.unmount());
    }
  });

  test("distinguishes a failed reset from a failed background refresh", async () => {
    mockIsExt = true;
    jest
      .spyOn(overviewBackup, "resetOverviewSettings")
      .mockRejectedValueOnce(new Error("quota"))
      .mockResolvedValueOnce(["setting"]);
    const { root, container } = await renderSettings();
    try {
      const reset = action("settings_reset", container);
      await act(async () => reset.click());
      await act(async () => action("settings_reset").click());
      expect(alert.error).toHaveBeenCalledWith("settings_reset_failed");
      expect(sendBgMsg).not.toHaveBeenCalled();
      expect(reset.disabled).toBe(false);

      sendBgMsg.mockRejectedValueOnce(new Error("disconnected"));
      await act(async () => reset.click());
      await act(async () => action("settings_reset").click());
      expect(alert.warning).toHaveBeenCalledWith(
        "settings_reset_refresh_failed"
      );
      expect(alert.error).toHaveBeenCalledTimes(1);
      expect(alert.success).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });

  test("previews a versionless file and migrates the legacy API only after confirmation", async () => {
    const imported = {
      darkMode: true,
      uiLang: "en",
      transApis: [
        {
          apiSlug: "legacy-gemini",
          apiType: OPT_TRANS_GEMINI,
          systemPrompt: "Preserve the imported custom batch prompt.",
          key: "fixture",
        },
      ],
      customStyles: [{ styleSlug: "custom", styleCode: "color: blue;" }],
    };
    const { root } = await renderSettings();
    try {
      await upload(JSON.stringify(imported));
      expect(modal().textContent).toContain("backup_settings_group");
      expect(modal().textContent).not.toContain("vocabulary_book");
      expect(modal().querySelector('[value="replace"]')).toBeNull();
      expect(localStorage.length).toBe(0);
      await act(async () => action("cancel").click());
      expect(localStorage.length).toBe(0);
      await upload(JSON.stringify(imported));
      await act(async () => action("import").click());
      const setting = await storage.getObj(STOKEY_SETTING);
      expect(setting).toMatchObject({
        uiLang: "en",
        customStyles: imported.customStyles,
      });
      expect(
        setting.transApis.find((api) => api.apiSlug === "legacy-gemini")
      ).toMatchObject({
        apiSlug: "legacy-gemini",
        key: "fixture",
      });
      expect(JSON.stringify(setting.prompts)).toContain(
        imported.transApis[0].systemPrompt
      );
      expect(await storage.getObj(STOKEY_FAB)).toBeNull();
    } finally {
      act(() => root.unmount());
    }
  });

  test("exports checked groups and restores just settings including floating button preferences", async () => {
    const fab = {
      isHide: true,
      halfHide: false,
      opacity: 0.5,
      size: 40,
      fabClickAction: 1,
      hideExceptionList: "example.com",
    };
    await storage.setObj(STOKEY_FAB, fab);
    await storage.setObj(STOKEY_WORDS, { old: { definition: "old" } });
    const { root, container } = await renderSettings();
    try {
      await act(async () => action("backup_export", container).click());
      const all = modal().querySelector('input[type="checkbox"]');
      expect(all.checked).toBe(true);
      act(() => all.click());
      expect(action("export").disabled).toBe(true);
      act(() => modal().querySelector('[name="setting"]').click());
      act(() => modal().querySelector('[name="words"]').click());
      expect(action("export").disabled).toBe(false);
      await act(async () => action("export").click());
      expect(modal()?.textContent).toBeUndefined();
      const text = downloadBlobFile.mock.calls[0][0];
      expect(JSON.parse(text)).toMatchObject({
        fab,
        words: { old: { definition: "old" } },
      });
      expect(JSON.parse(text).rules).toBeUndefined();
      expect(JSON.parse(text).terminology).toBeUndefined();
      localStorage.clear();
      await upload(text);
      expect(modal().querySelector('[name="rules"]')).toBeNull();
      act(() => modal().querySelector('[name="words"]').click());
      act(() => modal().querySelector('[value="replace"]').click());
      expect(modal().textContent).toContain("backup_replace_selected");
      await act(async () => action("import").click());
      expect(await storage.getObj(STOKEY_FAB)).toEqual(fab);
      expect(await storage.getObj(STOKEY_WORDS)).toBeNull();
      expect(alert.success).toHaveBeenCalledWith("backup_import_success");
    } finally {
      act(() => root.unmount());
    }
  });
});

describe("ExtCommands", () => {
  beforeEach(() => {
    browser.commands.getAll.mockResolvedValue(commands);
    browser.tabs.create.mockReset();
    alert.info.mockReset();
    useAlert.mockReturnValue(alert);
  });

  afterEach(() => {
    setUserAgent(originalUserAgent);
  });

  test("shows Firefox shortcut-management instructions without opening a tab", async () => {
    setUserAgent("Mozilla/5.0 Firefox/141.0");
    const { container, root } = await renderCommands();

    await act(async () => {
      container.querySelector("button").click();
    });

    expect(alert.info).toHaveBeenCalledWith("firefox_shortcut_edit_hint");
    expect(browser.tabs.create).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  test("opens Chromium's extension shortcut page", async () => {
    setUserAgent("Mozilla/5.0 Chrome/139.0.0.0 Safari/537.36");
    const { container, root } = await renderCommands();

    await act(async () => {
      container.querySelector("button").click();
    });

    expect(browser.tabs.create).toHaveBeenCalledWith({
      url: "chrome://extensions/shortcuts",
    });
    expect(alert.info).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  test("uses a two-column layout at large breakpoints", async () => {
    const { container, root } = await renderCommands();
    const commandGridItem = container.querySelector(".MuiGrid-item");

    expect(commandGridItem.classList.contains("MuiGrid-grid-lg-6")).toBe(true);
    expect(commandGridItem.classList.contains("MuiGrid-grid-lg-3")).toBe(false);
    act(() => root.unmount());
  });

  test("opens shortcut settings when Chromium returns no commands", async () => {
    setUserAgent("Mozilla/5.0 Chrome/139.0.0.0 Safari/537.36");
    browser.commands.getAll.mockResolvedValueOnce([]);
    const { container, root } = await renderCommands();
    try {
      const buttons = container.querySelectorAll("button");
      expect(buttons).toHaveLength(1);
      expect(buttons[0].textContent).toContain("shortcuts_setting");
      expect(buttons[0].textContent).toContain("edit");
      act(() => buttons[0].click());
      expect(browser.tabs.create).toHaveBeenCalledTimes(1);
      expect(browser.tabs.create).toHaveBeenCalledWith({
        url: "chrome://extensions/shortcuts",
      });
    } finally {
      act(() => root.unmount());
    }
  });

  test("shows the add-ons hint when Thunderbird returns no commands", async () => {
    setUserAgent("Mozilla/5.0 Gecko/20100101 Thunderbird/140.0");
    browser.commands.getAll.mockResolvedValueOnce([]);
    const { container, root } = await renderCommands();
    try {
      const button = container.querySelector("button");
      expect(button.textContent).toContain("shortcuts_setting");
      act(() => button.click());
      expect(alert.info).toHaveBeenCalledWith("thunderbird_shortcut_edit_hint");
      expect(browser.tabs.create).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });

  test("Thunderbird hints cover every Firefox locale without address bar instructions", () => {
    const hints = I18N.thunderbird_shortcut_edit_hint;
    expect(Object.keys(hints).sort()).toEqual(
      Object.keys(I18N.firefox_shortcut_edit_hint).sort()
    );
    for (const hint of Object.values(hints)) {
      expect(hint).toContain("Thunderbird");
      expect(hint).not.toMatch(
        /about:addons|address bar|地址栏|網址列|アドレスバー|주소 표시줄|adres çubu|thanh địa chỉ/i
      );
    }
  });

  test("renders nothing when Safari returns no commands", async () => {
    setUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
    );
    browser.commands.getAll.mockResolvedValueOnce([]);
    const { container, root } = await renderCommands();
    try {
      expect(container.firstChild).toBeNull();
    } finally {
      act(() => root.unmount());
    }
  });

  test("offers Firefox instructions when every description is missing or empty", async () => {
    setUserAgent("Mozilla/5.0 Firefox/141.0");
    browser.commands.getAll.mockResolvedValueOnce([
      { name: "first", description: "" },
      { name: "second" },
    ]);
    const { container, root } = await renderCommands();
    try {
      expect(container.querySelectorAll("button")).toHaveLength(1);
      act(() => container.querySelector("button").click());
      expect(alert.info).toHaveBeenCalledWith("firefox_shortcut_edit_hint");
      expect(browser.tabs.create).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });

  test("logs lookup failures and keeps shortcut settings accessible", async () => {
    const error = new Error("lookup failed");
    browser.commands.getAll.mockRejectedValueOnce(error);
    const { container, root } = await renderCommands();
    try {
      expect(logger.error).toHaveBeenCalledWith("fetch commands error:", error);
      expect(container.querySelector("button").textContent).toContain(
        "shortcuts_setting"
      );
    } finally {
      act(() => root.unmount());
    }
  });

  test("waits for lookup before showing bound and unbound command rows", async () => {
    let resolveCommands;
    browser.commands.getAll.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCommands = resolve;
      })
    );
    const { container, root } = await renderCommands();
    try {
      expect(container.firstChild).toBeNull();
      await act(async () => {
        resolveCommands([
          ...commands,
          { name: "unbound", description: "Unbound", shortcut: "" },
        ]);
      });
      expect(container.querySelectorAll("button")).toHaveLength(2);
      const inputs = [...container.querySelectorAll("input")];
      expect(inputs.map((input) => input.value)).toEqual(["Alt+Q", ""]);
      for (const input of inputs) {
        expect(
          input
            .closest(".MuiGrid-item")
            .querySelector('button[aria-label="edit"]')
        ).not.toBeNull();
      }
    } finally {
      act(() => root.unmount());
    }
  });
});

async function chooseSelectOption(
  container,
  value,
  name = "autoTranslateClipboard"
) {
  const input = container.querySelector(`input[name="${name}"]`);
  const button = input
    .closest(".MuiInputBase-root")
    .querySelector('[role="combobox"]');

  await act(async () => {
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    await Promise.resolve();
  });
  await act(async () => {
    document.body
      .querySelector(`[role="option"][data-value="${value}"]`)
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("Settings floating button click action", () => {
  const updateSetting = jest.fn();
  const updateFab = jest.fn();
  const storedFab = {
    isHide: false,
    hideExceptionList: "https://example.com/*",
    halfHide: true,
    opacity: 0.4,
    size: 72,
  };

  beforeEach(() => {
    document.body.innerHTML = "";
    mockIsExt = true;
    updateSetting.mockReset();
    updateFab.mockReset();
    useSetting.mockReturnValue({
      setting: {
        uiLang: "en",
        minLength: 2,
        maxLength: 100000,
        logLevel: 3,
        clearCache: false,
      },
      updateSetting,
    });
    useFab.mockReturnValue({ fab: storedFab, updateFab });
    useShortcut.mockReturnValue({ shortcut: [], setShortcut: jest.fn() });
    browser.commands.getAll.mockResolvedValue([]);
    hasClipboardReadPermission.mockResolvedValue(false);
    useAlert.mockReturnValue(alert);
  });

  async function openSettings() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<Settings />);
    });
    return { container, root };
  }

  test.each([
    [0, "fab_click_menu"],
    [1, "fab_click_translate"],
    [2, "fab_click_popup"],
  ])(
    "saves and restores floating button click action %s",
    async (action, label) => {
      useFab.mockReturnValue({
        fab: { ...storedFab, fabClickAction: action === 0 ? 2 : 0 },
        updateFab,
      });
      const { container, root } = await openSettings();

      try {
        await chooseSelectOption(container, action, "fabClickAction");

        expect(updateFab).toHaveBeenCalledTimes(1);
        expect(updateFab).toHaveBeenCalledWith({ fabClickAction: action });
        expect(updateSetting).not.toHaveBeenCalled();
      } finally {
        act(() => root.unmount());
      }

      const savedFab = { ...storedFab, ...updateFab.mock.calls[0][0] };
      updateFab.mockClear();
      useFab.mockReturnValue({ fab: savedFab, updateFab });
      const reopened = await openSettings();

      try {
        const input = reopened.container.querySelector(
          'input[name="fabClickAction"]'
        );
        expect(input.value).toBe(String(action));
        expect(
          input.closest(".MuiInputBase-root").querySelector('[role="combobox"]')
            .textContent
        ).toBe(label);
        expect(
          reopened.container.querySelector('input[name="opacity"]').value
        ).toBe("40");
        expect(
          reopened.container.querySelector('textarea[name="hideExceptionList"]')
            .value
        ).toBe(storedFab.hideExceptionList);
        expect(updateFab).not.toHaveBeenCalled();
      } finally {
        act(() => reopened.root.unmount());
      }
    }
  );

  test("offers the translation panel action outside extension mode", async () => {
    mockIsExt = false;
    const { container, root } = await openSettings();

    try {
      expect(
        container.querySelector('input[name="fabClickAction"]').value
      ).toBe("0");
      await chooseSelectOption(container, 2, "fabClickAction");
      expect(updateFab).toHaveBeenCalledWith({ fabClickAction: 2 });
      expect(updateSetting).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });
});

describe("Settings floating button appearance", () => {
  const updateSetting = jest.fn();
  const updateFab = jest.fn();
  const visibility = {
    isHide: true,
    hideExceptionList: "https://example.com/*",
  };

  beforeEach(() => {
    document.body.innerHTML = "";
    mockIsExt = true;
    updateSetting.mockReset();
    updateFab.mockReset();
    useSetting.mockReturnValue({
      setting: { uiLang: "en", logLevel: 3, clearCache: false },
      updateSetting,
    });
    useFab.mockReturnValue({
      fab: { ...visibility, halfHide: true, opacity: 0.4, size: 72 },
      updateFab,
    });
    useShortcut.mockReturnValue({ shortcut: [], setShortcut: jest.fn() });
    browser.commands.getAll.mockResolvedValue([]);
    hasClipboardReadPermission.mockResolvedValue(false);
    useAlert.mockReturnValue(alert);
  });

  async function renderAppearanceSettings() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<Settings />);
    });
    return { container, root };
  }

  test.each([
    ["missing", undefined],
    ["legacy", { isHide: false }],
    ["invalid", { halfHide: "false", opacity: "invalid", size: "invalid" }],
  ])("shows safe defaults for %s appearance settings", async (_label, fab) => {
    useFab.mockReturnValue({ fab, updateFab });
    const { container, root } = await renderAppearanceSettings();

    try {
      expect(container.querySelector('input[name="halfHide"]').value).toBe(
        "true"
      );
      expect(container.querySelector('input[name="opacity"]').value).toBe(
        "100"
      );
      expect(container.querySelector("#fab-opacity-value").textContent).toBe(
        "100%"
      );
      expect(container.querySelector('input[name="size"]').value).toBe("56");
      expect(container.querySelector("#fab-size-value").textContent).toBe(
        "56 px"
      );
      expect(
        container
          .querySelector(".kt-content-fab")
          .style.getPropertyValue("--kt-fab-size")
      ).toBe("56px");
      expect(
        container.querySelector(".kt-fab-preview-opacity").style.opacity
      ).toBe("1");
      expect(updateFab).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });

  test("keeps preview theme local while the floating button is globally hidden", async () => {
    const pageSetting = Object.freeze({
      uiLang: "en",
      darkMode: "dark",
      logLevel: 3,
      clearCache: false,
    });
    const fabSetting = Object.freeze({
      ...visibility,
      halfHide: true,
      opacity: 0.4,
      size: 72,
    });
    useSetting.mockReturnValue({ setting: pageSetting, updateSetting });
    useFab.mockReturnValue({ fab: fabSetting, updateFab });
    const { container, root } = await renderAppearanceSettings();

    try {
      const stage = container.querySelector(".kt-fab-preview-stage");
      const preview = stage.querySelector(".kt-content-fab");
      expect(stage.getAttribute("data-theme")).toBe("light");
      expect(preview.disabled).toBe(false);
      expect(preview.getAttribute("aria-pressed")).toBe("false");
      expect(preview.getAttribute("aria-label")).toBe("fab_preview_dark");
      expect(preview.querySelector("svg")).not.toBeNull();

      act(() => preview.click());
      expect(stage.getAttribute("data-theme")).toBe("dark");
      expect(preview.getAttribute("aria-pressed")).toBe("true");

      act(() => preview.click());
      expect(stage.getAttribute("data-theme")).toBe("light");
      expect(preview.getAttribute("aria-pressed")).toBe("false");
      expect(container.querySelector('input[name="isHide"]').value).toBe(
        "true"
      );
      expect(container.querySelector('input[name="halfHide"]').value).toBe(
        "true"
      );
      expect(container.querySelector('input[name="opacity"]').value).toBe("40");
      expect(container.querySelector('input[name="size"]').value).toBe("72");
      expect(pageSetting.darkMode).toBe("dark");
      expect(fabSetting).toEqual({
        ...visibility,
        halfHide: true,
        opacity: 0.4,
        size: 72,
      });
      expect(updateSetting).not.toHaveBeenCalled();
      expect(updateFab).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });

  test.each([
    [false, true, false],
    [true, false, true],
  ])(
    "saves half hiding independently when globally hidden=%s",
    async (isHide, halfHide, nextHalfHide) => {
      useFab.mockReturnValue({
        fab: { ...visibility, isHide, halfHide, opacity: 0.4 },
        updateFab,
      });
      const { container, root } = await renderAppearanceSettings();

      try {
        await chooseSelectOption(container, nextHalfHide, "halfHide");

        expect(updateFab).toHaveBeenCalledTimes(1);
        expect(updateFab).toHaveBeenCalledWith({ halfHide: nextHalfHide });
        expect(updateSetting).not.toHaveBeenCalled();
        expect(container.querySelector('input[name="isHide"]').value).toBe(
          String(isHide)
        );
        expect(
          container.querySelector('textarea[name="hideExceptionList"]').value
        ).toBe(visibility.hideExceptionList);
      } finally {
        act(() => root.unmount());
      }
    }
  );

  test.each([
    [10, 0.1],
    [45, 0.45],
    [100, 1],
  ])(
    "saves %s%% opacity without changing visibility or exceptions",
    async (percent, opacity) => {
      const { container, root } = await renderAppearanceSettings();
      const slider = container.querySelector('input[name="opacity"]');

      try {
        expect(slider.disabled).toBe(false);
        expect(slider.min).toBe("10");
        expect(slider.max).toBe("100");
        expect(slider.step).toBe("5");
        expect(
          container.querySelector(`#${slider.getAttribute("aria-labelledby")}`)
            .textContent
        ).toBe("fab_opacity");
        expect(
          container.querySelector(`#${slider.getAttribute("aria-describedby")}`)
            .textContent
        ).toBe("fab_opacity_helper");

        act(() => {
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value"
          ).set.call(slider, String(percent));
          slider.dispatchEvent(new Event("change", { bubbles: true }));
        });

        expect(container.querySelector("#fab-opacity-value").textContent).toBe(
          `${percent}%`
        );
        expect(slider.getAttribute("aria-valuetext")).toBe(`${percent}%`);
        expect(
          container.querySelector(".kt-fab-preview-opacity").style.opacity
        ).toBe(String(opacity));
        expect(updateFab).toHaveBeenCalledTimes(1);
        expect(updateFab).toHaveBeenCalledWith({ opacity });
        expect(updateSetting).not.toHaveBeenCalled();
        expect(container.querySelector('input[name="isHide"]').value).toBe(
          "true"
        );
        expect(
          container.querySelector('textarea[name="hideExceptionList"]').value
        ).toBe(visibility.hideExceptionList);
      } finally {
        act(() => root.unmount());
      }
    }
  );

  test.each([24, 32, 56, 96])(
    "saves %spx size without changing other floating button settings",
    async (size) => {
      const { container, root } = await renderAppearanceSettings();
      const slider = container.querySelector('input[name="size"]');

      try {
        expect(slider.disabled).toBe(false);
        expect(slider.value).toBe("72");
        expect(slider.min).toBe("24");
        expect(slider.max).toBe("96");
        expect(slider.step).toBe("4");
        expect(
          container.querySelector(`#${slider.getAttribute("aria-labelledby")}`)
            .textContent
        ).toBe("fab_size");
        expect(
          container.querySelector(`#${slider.getAttribute("aria-describedby")}`)
            .textContent
        ).toBe("fab_size_helper");

        act(() => {
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value"
          ).set.call(slider, String(size));
          slider.dispatchEvent(new Event("change", { bubbles: true }));
        });

        expect(container.querySelector("#fab-size-value").textContent).toBe(
          `${size} px`
        );
        expect(slider.getAttribute("aria-valuetext")).toBe(`${size} px`);
        expect(
          container
            .querySelector(".kt-content-fab")
            .style.getPropertyValue("--kt-fab-size")
        ).toBe(`${size}px`);
        expect(updateFab).toHaveBeenCalledTimes(1);
        expect(updateFab).toHaveBeenCalledWith({ size });
        expect(updateSetting).not.toHaveBeenCalled();
        expect(container.querySelector('input[name="opacity"]').value).toBe(
          "40"
        );
        expect(container.querySelector('input[name="halfHide"]').value).toBe(
          "true"
        );
        expect(container.querySelector('input[name="isHide"]').value).toBe(
          "true"
        );
        expect(
          container.querySelector('textarea[name="hideExceptionList"]').value
        ).toBe(visibility.hideExceptionList);
      } finally {
        act(() => root.unmount());
      }
    }
  );

  test("reflects appearance updates received from another page", async () => {
    const { container, root } = await renderAppearanceSettings();

    try {
      const preview = container.querySelector(".kt-content-fab");
      act(() => preview.click());
      expect(
        container
          .querySelector(".kt-fab-preview-stage")
          .getAttribute("data-theme")
      ).toBe("dark");
      useFab.mockReturnValue({
        fab: { ...visibility, halfHide: false, opacity: 0.7, size: 88 },
        updateFab,
      });
      await act(async () => {
        root.render(<Settings />);
      });

      expect(container.querySelector('input[name="halfHide"]').value).toBe(
        "false"
      );
      expect(container.querySelector('input[name="opacity"]').value).toBe("70");
      expect(container.querySelector("#fab-opacity-value").textContent).toBe(
        "70%"
      );
      expect(container.querySelector('input[name="size"]').value).toBe("88");
      expect(container.querySelector("#fab-size-value").textContent).toBe(
        "88 px"
      );
      expect(
        container
          .querySelector(".kt-content-fab")
          .style.getPropertyValue("--kt-fab-size")
      ).toBe("88px");
      expect(
        container.querySelector(".kt-fab-preview-opacity").style.opacity
      ).toBe("0.7");
      expect(
        container
          .querySelector(".kt-fab-preview-stage")
          .getAttribute("data-theme")
      ).toBe("dark");
      expect(updateSetting).not.toHaveBeenCalled();
      expect(updateFab).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });
});

describe("AutoTranslateClipboardSetting", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    hasClipboardReadPermission.mockResolvedValue(false);
    requestClipboardReadPermission.mockReset();
    alert.success.mockReset();
    alert.warning.mockReset();
    useAlert.mockReturnValue(alert);
  });

  test("enables the setting only after permission is granted", async () => {
    requestClipboardReadPermission.mockResolvedValue(true);
    const onChange = jest.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <AutoTranslateClipboardSetting value={false} onChange={onChange} />
      );
      await Promise.resolve();
    });

    await chooseSelectOption(container, true);

    expect(requestClipboardReadPermission).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(alert.success).toHaveBeenCalledWith("clipboard_permission_granted");
    act(() => root.unmount());
  });

  test("keeps the setting disabled when permission is denied", async () => {
    requestClipboardReadPermission.mockResolvedValue(false);
    const onChange = jest.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <AutoTranslateClipboardSetting value={false} onChange={onChange} />
      );
      await Promise.resolve();
    });

    await chooseSelectOption(container, true);

    expect(onChange).toHaveBeenCalledWith(false);
    expect(alert.warning).toHaveBeenCalledWith("clipboard_permission_denied");
    act(() => root.unmount());
  });
});

describe("Settings popup default view", () => {
  const setting = {
    uiLang: "en",
    minLength: 2,
    maxLength: 100000,
    clearCache: false,
    logLevel: 3,
    popupDefaultView: "page",
  };
  const updateSetting = jest.fn();
  const updateFab = jest.fn();

  beforeEach(() => {
    document.body.innerHTML = "";
    mockIsExt = true;
    updateSetting.mockReset();
    updateFab.mockReset();
    useSetting.mockReturnValue({ setting, updateSetting });
    useFab.mockReturnValue({ fab: {}, updateFab });
    useShortcut.mockReturnValue({ shortcut: [], setShortcut: jest.fn() });
    browser.commands.getAll.mockResolvedValue([]);
    hasClipboardReadPermission.mockResolvedValue(false);
    useAlert.mockReturnValue(alert);
  });

  async function renderSettings() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<Settings />);
      await Promise.resolve();
    });
    return { container, root };
  }

  test("saves the selected popup default view", async () => {
    const { container, root } = await renderSettings();
    const input = container.querySelector('input[name="popupDefaultView"]');
    const select = input
      .closest(".MuiInputBase-root")
      .querySelector('[role="combobox"]');

    expect(input.value).toBe("page");
    act(() => {
      select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    act(() => {
      document.body
        .querySelector('[role="option"][data-value="text"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(updateSetting).toHaveBeenCalledWith({ popupDefaultView: "text" });
    act(() => root.unmount());
  });

  test.each([
    ["missing", { ...setting, popupDefaultView: undefined }],
    ["invalid", { ...setting, popupDefaultView: "unsupported" }],
  ])("defaults a %s popup view to page", async (_label, currentSetting) => {
    useSetting.mockReturnValue({ setting: currentSetting, updateSetting });
    const { container, root } = await renderSettings();
    const input = container.querySelector('input[name="popupDefaultView"]');

    expect(input.value).toBe("page");
    act(() => root.unmount());
  });

  test("hides the popup default view outside extension mode", async () => {
    mockIsExt = false;
    const { container, root } = await renderSettings();

    expect(
      container.querySelector('input[name="popupDefaultView"]')
    ).toBeNull();
    act(() => root.unmount());
  });
});

describe("Settings check update", () => {
  const updateSetting = jest.fn();
  const updateFab = jest.fn();
  const setting = {
    checkUpdate: true,
  };

  beforeEach(() => {
    document.body.innerHTML = "";
    mockIsExt = true;
    updateSetting.mockReset();
    updateFab.mockReset();
    useSetting.mockReturnValue({ setting, updateSetting });
    useFab.mockReturnValue({ fab: {}, updateFab });
    useShortcut.mockReturnValue({ shortcut: [], setShortcut: jest.fn() });
    browser.commands.getAll.mockResolvedValue([]);
    hasClipboardReadPermission.mockResolvedValue(false);
    useAlert.mockReturnValue({
      success: jest.fn(),
      error: jest.fn(),
      info: jest.fn(),
    });
  });

  async function renderSettings() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<Settings />);
      await Promise.resolve();
    });
    return { container, root };
  }

  test("renders checkUpdate enabled by default and saves changes", async () => {
    useSetting.mockReturnValue({ setting, updateSetting });
    const { container, root } = await renderSettings();
    const input = container.querySelector('input[name="checkUpdate"]');
    const select = input
      .closest(".MuiInputBase-root")
      .querySelector('[role="combobox"]');

    expect(input.value).toBe("true");
    act(() => {
      select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    act(() => {
      document.body
        .querySelector('[role="option"][data-value="false"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(updateSetting).toHaveBeenCalledWith({ checkUpdate: false });
    act(() => root.unmount());
  });

  test("renders checkUpdate as false when setting is disabled", async () => {
    useSetting.mockReturnValue({
      setting: { checkUpdate: false },
      updateSetting,
    });
    const { container, root } = await renderSettings();
    const input = container.querySelector('input[name="checkUpdate"]');

    expect(input.value).toBe("false");
    act(() => root.unmount());
  });

  test("renders autoTranslateLangs multi-select and updates selected languages", async () => {
    useSetting.mockReturnValue({
      setting: { ...setting, autoTranslateLangs: ["zh-CN"] },
      updateSetting,
    });
    const { container, root } = await renderSettings();
    const input = container.querySelector('input[name="autoTranslateLangs"]');
    expect(input).not.toBeNull();
    expect(input.value).toBe("zh-CN");

    const select = input
      .closest(".MuiInputBase-root")
      .querySelector('[role="combobox"]');
    act(() => {
      select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    act(() => {
      document.body
        .querySelector('[role="option"][data-value="ja"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(updateSetting).toHaveBeenCalledWith({
      autoTranslateLangs: ["zh-CN", "ja"],
    });
    act(() => root.unmount());
  });
});
