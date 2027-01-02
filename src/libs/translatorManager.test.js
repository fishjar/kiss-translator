import { MSG_AREA_SELECT_TRANSLATE, MSG_TRANSLATE_IMAGE } from "../config/msg";

const mockAreaSelectInstances = [];

const mockTranslatorInstances = [];
const mockTranslatorArgs = [];
const mockTransboxInstances = [];
const mockTransboxArgs = [];
const mockInputTranslatorInstances = [];
const mockPopupInstances = [];
const mockFabInstances = [];
const mockImageTranslateInstances = [];
const mockPopupDocumentIdentity = jest.fn();
const activeManagers = [];

jest.mock("./popupDocument", () => ({
  getPopupDocumentIdentity: () => mockPopupDocumentIdentity(),
}));

jest.mock("./ruleEditorManager", () => ({
  RuleEditorManager: class {
    destroy = jest.fn();
    open = jest.fn();
  },
}));

jest.mock("./areaSelectOverlay", () => ({
  AreaSelectOverlay: jest.fn(),
}));

jest.mock("../config", () => ({
  GLOBAL_KEY: "*",
  OPT_STYLE_ALL: ["style_none"],
  EVENT_KISS_INNER: "kiss-inner",
  EVENT_KISS_TRANSLATOR: "kiss-translator",
  MSG_HOVERNODE_TOGGLE: "hovernode-toggle",
  MSG_INPUT_TRANSLATE: "input-translate",
  MSG_TRANS_TOGGLE: "trans-toggle",
  MSG_TRANS_TOGGLE_ONLY: "trans-toggle-only",
  MSG_TRANS_TOGGLE_STYLE: "trans-toggle-style",
  MSG_TRANS_GETRULE: "trans-getrule",
  MSG_TRANS_PUTRULE: "trans-putrule",
  MSG_OPEN_TRANBOX: "open-tranbox",
  MSG_TRANSBOX_TOGGLE: "transbox-toggle",
  MSG_POPUP_TOGGLE: "popup-toggle",
  MSG_RULE_EDITOR: "rule-editor",
  MSG_MOUSEHOVER_TOGGLE: "mousehover-toggle",
  MSG_TOUCH_TRANSLATE_MODE_SET: "touch-mode-set",
  MSG_TOUCH_TRANSLATE_STATE: "touch-state",
  MSG_TRANSINPUT_TOGGLE: "transinput-toggle",
  STOKEY_SETTING: "kiss-setting",
  OPT_SHORTCUT_TRANSLATE: "translate",
  OPT_SHORTCUT_TRANSONLY: "transonly",
  OPT_SHORTCUT_STYLE: "style",
  OPT_SHORTCUT_POPUP: "popup",
  OPT_SHORTCUT_SETTING: "setting",
  newI18n: () => (key) => key,
}));

jest.mock("./browser", () => ({
  browser: {
    storage: {
      local: {
        get: jest.fn(),
      },
      onChanged: {
        addListener: jest.fn(),
        removeListener: jest.fn(),
      },
    },
    runtime: {
      sendMessage: jest.fn(),
      onMessage: {
        addListener: jest.fn(),
        removeListener: jest.fn(),
      },
    },
  },
}));

jest.mock("./translator", () => ({
  Translator: jest.fn(),
}));

jest.mock("./tranbox", () => ({
  TransboxManager: jest.fn().mockImplementation((setting) => {
    mockTransboxArgs.push(setting);
    let enabled = Boolean(setting.tranboxSetting?.transOpen);
    const instance = {
      isEnabled: jest.fn(() => enabled),
      enable: jest.fn(() => {
        enabled = true;
      }),
      disable: jest.fn(() => {
        enabled = false;
      }),
      toggle: jest.fn(() => {
        enabled = !enabled;
      }),
      update: jest.fn(),
    };
    mockTransboxInstances.push(instance);
    return instance;
  }),
}));

jest.mock("./inputTranslate", () => ({
  InputTranslator: jest.fn().mockImplementation(() => {
    const instance = {
      enable: jest.fn(),
      disable: jest.fn(),
      toggle: jest.fn(),
      handleTranslate: jest.fn(),
    };
    mockInputTranslatorInstances.push(instance);
    return instance;
  }),
}));

jest.mock("./popupManager", () => ({
  PopupManager: jest.fn().mockImplementation(() => {
    const instance = {
      destroy: jest.fn(),
      toggle: jest.fn(),
      hide: jest.fn(),
    };
    mockPopupInstances.push(instance);
    return instance;
  }),
}));

jest.mock("./fabManager", () => ({
  FabManager: jest.fn().mockImplementation(() => {
    const instance = {
      destroy: jest.fn(),
      suspend: jest.fn(),
      resume: jest.fn(),
    };
    mockFabInstances.push(instance);
    return instance;
  }),
}));

jest.mock("./imageTranslate/imageTranslateManager", () => ({
  ImageTranslateManager: jest.fn().mockImplementation(() => {
    const instance = {
      destroy: jest.fn(),
      updateSetting: jest.fn(),
      updateRule: jest.fn(),
      startScreenshot: jest.fn(),
      openImage: jest.fn(),
    };
    mockImageTranslateInstances.push(instance);
    return instance;
  }),
}));

jest.mock("./shortcut", () => ({
  shortcutRegister: jest.fn(() => jest.fn()),
}));

jest.mock("./touch", () => ({
  touchTapListener: jest.fn(() => jest.fn()),
}));

jest.mock("./iframe", () => ({
  sendIframeMsg: jest.fn(),
  sendTopMsg: jest.fn(),
}));

jest.mock("./log", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      logger: {
        debug: jest.fn(),
        info: jest.fn(),
      },
    }))()
  )
);

const { browser } = require("./browser");
const { Translator } = require("./translator");
const { TransboxManager } = require("./tranbox");
const { InputTranslator } = require("./inputTranslate");
const { PopupManager } = require("./popupManager");
const { FabManager } = require("./fabManager");
const {
  ImageTranslateManager,
} = require("./imageTranslate/imageTranslateManager");
const { AreaSelectOverlay } = require("./areaSelectOverlay");
const { sendIframeMsg, sendTopMsg } = require("./iframe");
const { shortcutRegister } = require("./shortcut");
const TranslatorManager = require("./translatorManager").default;

function setupMockConstructors() {
  // Userscript frames register shortcuts and call the returned cleanup on stop.
  shortcutRegister.mockImplementation(() => jest.fn());
  Translator.mockImplementation((args) => {
    mockTranslatorArgs.push(args);
    const instance = {
      setting: args.setting,
      rule: args.rule,
      stop: jest.fn(),
      setTouchMode: jest.fn(function (mode, direction) {
        if (direction)
          this.setting.mouseHoverSetting = {
            ...this.setting.mouseHoverSetting,
            touchDirection: direction,
          };
        return mode;
      }),
      rescan: jest.fn(),
      toggle: jest.fn(),
      enable: jest.fn(function enable() {
        this.rule.transOpen = "true";
      }),
      disable: jest.fn(function disable() {
        this.rule.transOpen = "false";
      }),
      toggleTransOnly: jest.fn(),
      toggleStyle: jest.fn(),
      updateRule: jest.fn(function updateRule(patch) {
        this.rule = { ...this.rule, ...patch };
      }),
      updateApiSettings: jest.fn(function updateApiSettings(transApis) {
        this.setting = { ...this.setting, transApis };
      }),
      toggleTransbox: jest.fn(function toggleTransbox() {
        this.setting.tranboxSetting.transOpen =
          !this.setting.tranboxSetting.transOpen;
      }),
      toggleMouseHover: jest.fn(function toggleMouseHover() {
        this.setting.mouseHoverSetting.useMouseHover =
          !this.setting.mouseHoverSetting.useMouseHover;
      }),
      toggleInputTranslate: jest.fn(function toggleInputTranslate() {
        this.setting.inputRule.transOpen = !this.setting.inputRule.transOpen;
      }),
      toggleHoverNode: jest.fn(),
    };
    mockTranslatorInstances.push(instance);
    return instance;
  });

  TransboxManager.mockImplementation((setting) => {
    mockTransboxArgs.push(setting);
    let enabled = Boolean(setting.tranboxSetting?.transOpen);
    const instance = {
      isEnabled: jest.fn(() => enabled),
      enable: jest.fn(() => {
        enabled = true;
      }),
      disable: jest.fn(() => {
        enabled = false;
      }),
      toggle: jest.fn(() => {
        enabled = !enabled;
      }),
      update: jest.fn(),
    };
    mockTransboxInstances.push(instance);
    return instance;
  });

  InputTranslator.mockImplementation(() => {
    const instance = {
      enable: jest.fn(),
      disable: jest.fn(),
      toggle: jest.fn(),
      handleTranslate: jest.fn(),
    };
    mockInputTranslatorInstances.push(instance);
    return instance;
  });

  PopupManager.mockImplementation(() => {
    const instance = {
      destroy: jest.fn(),
      toggle: jest.fn(),
      hide: jest.fn(),
    };
    mockPopupInstances.push(instance);
    return instance;
  });

  FabManager.mockImplementation(() => {
    const instance = {
      destroy: jest.fn(),
      suspend: jest.fn(),
      resume: jest.fn(),
    };
    mockFabInstances.push(instance);
    return instance;
  });

  ImageTranslateManager.mockImplementation(() => {
    const instance = {
      destroy: jest.fn(),
      updateSetting: jest.fn(),
      updateRule: jest.fn(),
      startScreenshot: jest.fn(),
      openImage: jest.fn(),
    };
    mockImageTranslateInstances.push(instance);
    return instance;
  });

  AreaSelectOverlay.mockImplementation((opts) => {
    const instance = {
      isOpen: false,
      start: jest.fn(() => {
        instance.isOpen = true;
        opts.onOpen?.();
        return true;
      }),
      close: jest.fn(() => {
        if (!instance.isOpen) return;
        instance.isOpen = false;
        opts.onClose?.();
      }),
      destroy: jest.fn(() => {
        instance.isOpen = false;
        opts.onClose?.();
      }),
      opts,
    };
    mockAreaSelectInstances.push(instance);
    return instance;
  });
}

function createManager({
  rule = { transOpen: "true" },
  setting = {},
  fabConfig = { isHide: false },
  isUserscript = false,
  isIframe = false,
  transboxOnly = false,
} = {}) {
  const manager = new TranslatorManager({
    setting: {
      touchModes: [],
      shortcuts: {},
      tranboxSetting: { transOpen: true },
      mouseHoverSetting: { useMouseHover: false },
      inputRule: { transOpen: true },
      contextMenuType: 0,
      ...setting,
    },
    rule,
    fabConfig,
    favWords: [],
    isIframe,
    isUserscript,
    transboxOnly,
  });
  activeManagers.push(manager);
  return manager;
}

function replaceBody() {
  const newBody = document.createElement("body");
  document.body.replaceWith(newBody);
}

async function flushMutationObserver() {
  await Promise.resolve();
  await Promise.resolve();
}

async function flushStorageRead() {
  for (let step = 0; step < 6; step += 1) await Promise.resolve();
}

function deferredStorageRead() {
  let resolve;
  const promise = new Promise((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function sendRuntimeMessage(message) {
  const runtimeHandler = browser.runtime.onMessage.addListener.mock.calls[0][0];
  const sendResponse = jest.fn();
  runtimeHandler(message, {}, sendResponse);
  expect(sendResponse).toHaveBeenCalledTimes(1);
  return sendResponse.mock.calls[0][0];
}

function sendRuntimeMessageAsync(message) {
  const handler = browser.runtime.onMessage.addListener.mock.calls[0][0];
  return new Promise((resolve) => {
    expect(handler(message, {}, resolve)).toBe(true);
  });
}

function sendSettingChange(setting, areaName = "local") {
  const handler = browser.storage.onChanged.addListener.mock.calls[0][0];
  handler({ "kiss-setting": { newValue: JSON.stringify(setting) } }, areaName);
}

describe("TranslatorManager SPA lifecycle", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    document.documentElement.innerHTML = "<head></head><body></body>";
    jest.clearAllMocks();
    browser.runtime.sendMessage.mockReset().mockResolvedValue(12);
    browser.storage.local.get.mockReset().mockResolvedValue({});
    mockPopupDocumentIdentity.mockReset();
    mockPopupDocumentIdentity.mockReturnValue({
      token: "current-document",
      url: "https://example.com/page",
    });

    mockTranslatorInstances.length = 0;
    mockTranslatorArgs.length = 0;
    mockTransboxInstances.length = 0;
    mockTransboxArgs.length = 0;
    mockInputTranslatorInstances.length = 0;
    mockPopupInstances.length = 0;
    mockFabInstances.length = 0;
    mockImageTranslateInstances.length = 0;
    mockAreaSelectInstances.length = 0;
    activeManagers.length = 0;
    setupMockConstructors();
  });

  afterEach(() => {
    activeManagers.forEach((manager) => manager.stop());
    activeManagers.length = 0;
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  test.each([false, true])(
    "translates only the clicked DOM image (iframe: %s)",
    (isIframe) => {
      const addListener = jest.spyOn(window, "addEventListener");
      const manager = createManager({ isIframe });
      let onContextMenu;
      try {
        manager.start();
        [, onContextMenu] = addListener.mock.calls.find(
          ([type]) => type === "contextmenu"
        );
      } finally {
        addListener.mockRestore();
      }
      document.body.innerHTML =
        '<img src="/same.png"><a href="/link"><img src="/same.png"></a>';
      const clicked = document.querySelector("a img");
      const click = () =>
        sendRuntimeMessage({
          action: MSG_TRANSLATE_IMAGE,
          args: { srcUrl: clicked.src },
        });
      const remember = (isTrusted = true) =>
        onContextMenu({ isTrusted, composedPath: () => [clicked] });

      remember(false);
      click();
      expect(
        manager._imageTranslateManager?.openImage.mock.calls || []
      ).toEqual([]);
      expect(Boolean(manager._imageTranslateManager)).toBe(!isIframe);

      remember();
      click();
      const imageManager = manager._imageTranslateManager;
      expect(imageManager.openImage).toHaveBeenCalledWith(clicked, "all");
      click();
      remember();
      clicked.remove();
      click();
      expect(imageManager.openImage).toHaveBeenCalledTimes(1);
    }
  );

  test.each([true, false])(
    "restarts runtime modules with the user's latest translation switch (%s) when body is replaced",
    async (enabled) => {
      const manager = createManager({ rule: { transOpen: String(!enabled) } });
      manager.start();
      sendRuntimeMessage({ action: "trans-toggle", args: { enabled } });

      replaceBody();
      await flushMutationObserver();
      jest.runOnlyPendingTimers();

      expect(Translator).toHaveBeenCalledTimes(2);
      expect(mockTranslatorArgs[1].rule.transOpen).toBe(String(enabled));
      expect(mockTranslatorInstances[0].stop).toHaveBeenCalledTimes(1);
      expect(mockPopupInstances[0].destroy).toHaveBeenCalledTimes(1);
      expect(mockFabInstances[0].destroy).toHaveBeenCalledTimes(1);
      expect(browser.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
      expect(browser.storage.onChanged.addListener).toHaveBeenCalledTimes(1);
    }
  );

  test("coordinates screenshot FAB suspension and closes the image session before destroying the FAB", () => {
    const manager = createManager();
    manager.start();
    const { onScreenshotSessionChange } =
      ImageTranslateManager.mock.calls[0][0];
    onScreenshotSessionChange(true);
    expect(mockFabInstances[0].suspend).toHaveBeenCalledTimes(1);
    onScreenshotSessionChange(false);
    expect(mockFabInstances[0].resume).toHaveBeenCalledTimes(1);
    manager.stop();
    expect(
      mockImageTranslateInstances[0].destroy.mock.invocationCallOrder[0]
    ).toBeLessThan(mockFabInstances[0].destroy.mock.invocationCallOrder[0]);
  });

  test.each([false, true])(
    "preserves a confirmed FAB page preference after replacing the body (initial hide: %s)",
    async (isHide) => {
      const fabConfig = { isHide, hideExceptionList: "*", size: 72 };
      const manager = createManager({ fabConfig });
      manager.start();
      const { onVisibilityChange } = FabManager.mock.calls[0][0];
      onVisibilityChange(!isHide);

      replaceBody();
      await flushMutationObserver();
      jest.runOnlyPendingTimers();

      expect(FabManager).toHaveBeenCalledTimes(2);
      expect(FabManager.mock.calls[1][0].fabConfig).toEqual({
        ...fabConfig,
        isHide: !isHide,
      });
      expect(fabConfig.isHide).toBe(isHide);
    }
  );

  describe("saved touch settings", () => {
    let originalPointer, originalTouchPoints;
    beforeEach(() => {
      originalPointer = window.PointerEvent;
      originalTouchPoints = Object.getOwnPropertyDescriptor(
        navigator,
        "maxTouchPoints"
      );
      window.PointerEvent = MouseEvent;
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        value: 2,
      });
    });
    afterEach(() => {
      window.PointerEvent = originalPointer;
      if (originalTouchPoints) {
        Object.defineProperty(navigator, "maxTouchPoints", originalTouchPoints);
      } else {
        delete navigator.maxTouchPoints;
      }
    });

    test.each([
      ["off", "left", false],
      ["tap", "right", false],
      ["swipe", "left", false],
      ["swipe", "right", true],
      [undefined, undefined, false],
      ["invalid", "right", false],
    ])("initializes %s / %s in iframe=%s", (mode, direction, isIframe) => {
      const manager = createManager({
        isIframe,
        setting: {
          mouseHoverSetting: { touchMode: mode, touchDirection: direction },
        },
      });
      manager.start();
      expect(mockTranslatorInstances[0].setTouchMode).toHaveBeenCalledWith(
        ["tap", "swipe"].includes(mode) ? mode : "off"
      );
      expect(
        sendRuntimeMessage({ action: "touch-state" }).touchTranslate.direction
      ).toBe(direction || "right");
    });

    test.each(["page", "extension"])(
      "closing from %s stops saved touch mode in child frames",
      (source) => {
        const manager = createManager({
          setting: { mouseHoverSetting: { touchMode: "tap" } },
        });
        manager.start();
        const child = createManager({
          isIframe: true,
          setting: { mouseHoverSetting: { touchMode: "swipe" } },
        });
        child.start();
        expect(mockTranslatorInstances[1].setTouchMode).toHaveBeenCalledWith(
          "swipe"
        );
        const command = { action: "touch-mode-set", args: { mode: "off" } };
        if (source === "page") {
          PopupManager.mock.calls[0][0].processActions(command);
        } else {
          sendRuntimeMessage(command);
        }
        expect(
          mockTranslatorInstances[0].setTouchMode
        ).toHaveBeenLastCalledWith("off");
        expect(sendIframeMsg).toHaveBeenCalledWith(
          command.action,
          command.args
        );

        // Deliver the parent message to the child, as sendIframeMsg does.
        sendIframeMsg.mockClear();
        window.dispatchEvent(new MessageEvent("message", { data: command }));
        expect(
          mockTranslatorInstances[1].setTouchMode
        ).toHaveBeenLastCalledWith("off");
        // Nested frames must receive off as well.
        expect(sendIframeMsg).toHaveBeenCalledWith(
          command.action,
          command.args
        );
      }
    );

    test("leaves saved touch settings intact on a mouse-only PC", () => {
      Object.defineProperty(navigator, "maxTouchPoints", { value: 0 });
      const manager = createManager({
        setting: {
          mouseHoverSetting: { touchMode: "swipe", touchDirection: "left" },
        },
      });
      manager.start();
      expect(mockTranslatorInstances[0].setTouchMode).toHaveBeenCalledWith(
        "off"
      );
      expect(mockTranslatorArgs[0].setting.mouseHoverSetting).toEqual({
        touchMode: "swipe",
        touchDirection: "left",
      });
    });

    test("uses new saved settings on a fresh page, retaining current state on SPA rebuild", () => {
      const transApis = [{ apiSlug: "selected" }];
      const manager = createManager({
        setting: {
          transApis,
          mouseHoverSetting: { touchMode: "tap", touchDirection: "right" },
        },
      });
      manager.start();
      sendSettingChange({
        transApis,
        mouseHoverSetting: { touchMode: "swipe", touchDirection: "left" },
      });
      expect(
        sendRuntimeMessage({ action: "touch-state" }).touchTranslate
      ).toMatchObject({ mode: "tap", direction: "right" });
      sendRuntimeMessage({ action: "touch-mode-set", args: { mode: "off" } });
      manager.restart();
      expect(
        sendRuntimeMessage({ action: "touch-state" }).touchTranslate
      ).toMatchObject({ mode: "off", direction: "right" });
      manager.stop();
      const next = createManager({
        setting: {
          transApis,
          mouseHoverSetting: { touchMode: "swipe", touchDirection: "left" },
        },
      });
      next.start();
      const response = jest.fn();
      browser.runtime.onMessage.addListener.mock.calls.at(-1)[0](
        { action: "touch-state" },
        {},
        response
      );
      expect(response.mock.calls[0][0].touchTranslate).toMatchObject({
        mode: "swipe",
        direction: "left",
      });
    });
  });

  test("explicit swipe direction survives runtime recreation and rejects invalid directions", () => {
    const manager = createManager();
    manager.start();
    expect(
      sendRuntimeMessage({
        action: "touch-mode-set",
        args: { mode: "swipe", direction: "left" },
      }).touchTranslate
    ).toMatchObject({ mode: "swipe", direction: "left" });
    manager.restart();
    expect(
      sendRuntimeMessage({ action: "touch-state" }).touchTranslate
    ).toMatchObject({ mode: "swipe", direction: "left" });
    expect(
      sendRuntimeMessage({
        action: "touch-mode-set",
        args: { mode: "swipe", direction: "invalid" },
      }).touchTranslate.direction
    ).toBe("left");
  });

  test("explicit touch mode changes survive runtime recreation", () => {
    const manager = createManager();
    manager.start();
    expect(
      sendRuntimeMessage({ action: "touch-state" }).touchTranslate.mode
    ).toBe("off");
    expect(
      sendRuntimeMessage({ action: "touch-mode-set", args: { mode: "tap" } })
        .touchTranslate.mode
    ).toBe("tap");
    manager.restart();
    expect(mockTranslatorInstances[1].setTouchMode).toHaveBeenCalledWith("tap");
    expect(mockTranslatorArgs[1].setting.mouseHoverSetting).toEqual({
      useMouseHover: false,
    });
    manager.stop();
    const nextDocument = createManager();
    nextDocument.start();
    const respond = jest.fn();
    browser.runtime.onMessage.addListener.mock.calls.at(-1)[0](
      { action: "touch-state" },
      {},
      respond
    );
    expect(respond.mock.calls[0][0].touchTranslate.mode).toBe("off");
  });

  test.each(["touch-state", "touch-mode-set"])(
    "rejects %s addressed to a replaced document",
    (action) => {
      const manager = createManager();
      manager.start();
      const translator = mockTranslatorInstances[0];
      translator.setTouchMode.mockClear();

      expect(
        sendRuntimeMessage({
          action,
          args: { mode: "tap" },
          expectedDocumentToken: "old-document",
        })
      ).toEqual({
        error: "The requested document is no longer current.",
        code: "STALE_DOCUMENT",
      });
      expect(translator.setTouchMode).not.toHaveBeenCalled();
      expect(
        sendRuntimeMessage({
          action: "touch-state",
          expectedDocumentToken: "current-document",
        }).touchTranslate.mode
      ).toBe("off");
    }
  );

  test("keeps touch state queries and exit available while editing rules", () => {
    const manager = createManager();
    manager.start();
    const { processActions } = PopupManager.mock.calls[0][0];
    processActions({ action: "touch-mode-set", args: { mode: "tap" } });
    manager._ruleEditorManager.session = {};
    mockTranslatorInstances[0].setTouchMode.mockClear();

    expect(processActions({ action: "touch-state" }).touchTranslate.mode).toBe(
      "tap"
    );
    expect(
      processActions({ action: "touch-mode-set", args: { mode: "swipe" } })
        .touchTranslate.mode
    ).toBe("tap");
    expect(mockTranslatorInstances[0].setTouchMode).not.toHaveBeenCalled();
    expect(
      processActions({ action: "touch-mode-set", args: { mode: "off" } })
        .touchTranslate.mode
    ).toBe("off");
    expect(mockTranslatorInstances[0].setTouchMode).toHaveBeenCalledWith("off");
    expect(sendIframeMsg).toHaveBeenCalledWith("touch-mode-set", {
      mode: "off",
    });
  });

  test("does not restart after stop", async () => {
    const manager = createManager();
    manager.start();
    manager.stop();

    replaceBody();
    await flushMutationObserver();
    jest.runOnlyPendingTimers();

    expect(Translator).toHaveBeenCalledTimes(1);
  });

  test.each(["disabled", "removed"])(
    "updates the active API list when the selected service is %s",
    (change) => {
      const transApis = [
        { apiSlug: "selected", sortOrder: 0 },
        { apiSlug: "fallback", sortOrder: 1 },
      ];
      const manager = createManager({
        rule: { transOpen: "true", apiSlug: "selected", toLang: "fr" },
        setting: { transApis, uiLang: "en" },
      });
      manager.start();
      const translator = manager._translator;
      translator.setting.mouseHoverSetting.useMouseHover = true;
      translator.setting.inputRule.transOpen = false;
      translator.updateApiSettings.mockImplementation(
        function updateApis(apis) {
          this.setting = { ...this.setting, transApis: apis };
          this.rule = { ...this.rule, apiSlug: "fallback" };
        }
      );
      const nextApis =
        change === "disabled"
          ? [{ ...transApis[0], isDisabled: true }, transApis[1]]
          : [transApis[1]];

      sendSettingChange({
        transApis: nextApis,
        uiLang: "zh-CN",
        mouseHoverSetting: { useMouseHover: false },
        inputRule: { transOpen: true },
      });

      expect(translator.updateApiSettings).toHaveBeenCalledWith(nextApis);
      expect(manager._translator).toBe(translator);
      expect(Translator).toHaveBeenCalledTimes(1);
      expect(translator.stop).not.toHaveBeenCalled();
      expect(mockPopupInstances[0].destroy).not.toHaveBeenCalled();
      expect(sendRuntimeMessage({ action: "trans-getrule" })).toMatchObject({
        rule: { transOpen: "true", apiSlug: "fallback", toLang: "fr" },
        setting: {
          transApis: nextApis,
          uiLang: "en",
          mouseHoverSetting: { useMouseHover: true },
          inputRule: { transOpen: false },
        },
      });

      manager.restart("api-settings-test");
      expect(mockTranslatorArgs[1].setting.transApis).toEqual(nextApis);
      expect(mockTranslatorArgs[1].rule.apiSlug).toBe("fallback");
    }
  );

  test("catches API changes made between the initial settings read and manager startup", async () => {
    const initialApis = [{ apiSlug: "selected" }];
    const currentApis = [{ apiSlug: "fallback" }];
    browser.storage.local.get.mockResolvedValueOnce({
      "kiss-setting": JSON.stringify({
        transApis: currentApis,
        uiLang: "zh-CN",
        mouseHoverSetting: { useMouseHover: false },
      }),
    });
    const manager = createManager({
      setting: { transApis: initialApis, uiLang: "en" },
    });
    manager.start();
    const translator = manager._translator;
    translator.setting.mouseHoverSetting.useMouseHover = true;
    await flushStorageRead();

    expect(browser.storage.local.get).toHaveBeenCalledWith("kiss-setting");
    expect(
      browser.storage.onChanged.addListener.mock.invocationCallOrder[0]
    ).toBeLessThan(browser.storage.local.get.mock.invocationCallOrder[0]);
    expect(translator.updateApiSettings).toHaveBeenCalledWith(currentApis);
    expect(translator.setting).toMatchObject({
      transApis: currentApis,
      uiLang: "en",
      mouseHoverSetting: { useMouseHover: true },
    });
    expect(manager._translator).toBe(translator);
    expect(Translator).toHaveBeenCalledTimes(1);
    expect(translator.stop).not.toHaveBeenCalled();
    expect(mockPopupInstances[0].destroy).not.toHaveBeenCalled();

    manager.start();
    manager.restart("catch-up-read-test");
    await flushStorageRead();
    expect(browser.storage.local.get).toHaveBeenCalledTimes(1);
  });

  test("a later settings event wins over an older startup read", async () => {
    const read = deferredStorageRead();
    browser.storage.local.get.mockReturnValueOnce(read.promise);
    const manager = createManager({
      setting: { transApis: [{ apiSlug: "initial" }] },
    });
    manager.start();
    await flushStorageRead();
    const currentApis = [{ apiSlug: "current" }];
    sendSettingChange({ transApis: currentApis });
    read.resolve({
      "kiss-setting": JSON.stringify({ transApis: [{ apiSlug: "outdated" }] }),
    });
    await flushStorageRead();

    expect(manager._translator.setting.transApis).toEqual(currentApis);
    expect(manager._translator.updateApiSettings).toHaveBeenCalledTimes(1);
  });

  test("ignores a startup read that finishes after the manager stops", async () => {
    const read = deferredStorageRead();
    browser.storage.local.get.mockReturnValueOnce(read.promise);
    const manager = createManager({
      setting: { transApis: [{ apiSlug: "initial" }] },
    });
    manager.start();
    await flushStorageRead();
    const translator = manager._translator;
    manager.stop();
    read.resolve({
      "kiss-setting": JSON.stringify({ transApis: [{ apiSlug: "outdated" }] }),
    });
    await flushStorageRead();

    expect(translator.updateApiSettings).not.toHaveBeenCalled();
    expect(manager._translator).toBeNull();
    expect(Translator).toHaveBeenCalledTimes(1);
  });

  test("an earlier start cannot overwrite a later start's caught-up API list", async () => {
    const firstRead = deferredStorageRead();
    const currentApis = [{ apiSlug: "current" }];
    browser.storage.local.get
      .mockReturnValueOnce(firstRead.promise)
      .mockResolvedValueOnce({
        "kiss-setting": JSON.stringify({ transApis: currentApis }),
      });
    const manager = createManager({
      setting: { transApis: [{ apiSlug: "initial" }] },
    });
    manager.start();
    await flushStorageRead();
    manager.stop();
    manager.start();
    await flushStorageRead();
    firstRead.resolve({
      "kiss-setting": JSON.stringify({ transApis: [{ apiSlug: "outdated" }] }),
    });
    await flushStorageRead();

    expect(manager._translator.setting.transApis).toEqual(currentApis);
    expect(manager._translator.updateApiSettings).toHaveBeenCalledTimes(1);
    expect(browser.storage.local.get).toHaveBeenCalledTimes(2);
  });

  test("a runtime restart preserves its snapshot over a pending startup read", async () => {
    const read = deferredStorageRead();
    browser.storage.local.get.mockReturnValueOnce(read.promise);
    const manager = createManager({
      setting: { transApis: [{ apiSlug: "initial" }] },
    });
    manager.start();
    await flushStorageRead();
    const currentApis = [{ apiSlug: "runtime-current" }];
    manager._translator.updateApiSettings(currentApis);
    manager.restart("api-snapshot-test");
    read.resolve({
      "kiss-setting": JSON.stringify({ transApis: [{ apiSlug: "outdated" }] }),
    });
    await flushStorageRead();

    expect(manager._translator.setting.transApis).toEqual(currentApis);
    expect(manager._translator.updateApiSettings).not.toHaveBeenCalled();
    expect(browser.storage.local.get).toHaveBeenCalledTimes(1);
  });

  test.each(["reject", "throw"])(
    "keeps the settings listener usable when startup reads %s",
    async (failure) => {
      if (failure === "reject") {
        browser.storage.local.get.mockRejectedValueOnce(
          new Error("Read failed")
        );
      } else {
        browser.storage.local.get.mockImplementationOnce(() => {
          throw new Error("Read failed");
        });
      }
      const manager = createManager({
        setting: { transApis: [{ apiSlug: "initial" }] },
      });
      manager.start();
      await flushStorageRead();
      expect(manager._translator.updateApiSettings).not.toHaveBeenCalled();
      const currentApis = [{ apiSlug: "current" }];
      sendSettingChange({ transApis: currentApis });
      expect(manager._translator.setting.transApis).toEqual(currentApis);
    }
  );

  test.each([
    {
      name: "sort order",
      nextApis: [
        { apiSlug: "other", sortOrder: 0 },
        { apiSlug: "selected", sortOrder: 10 },
      ],
    },
    {
      name: "an added service",
      nextApis: [
        { apiSlug: "selected", sortOrder: 0 },
        { apiSlug: "other", sortOrder: 1 },
        { apiSlug: "new", sortOrder: 2 },
      ],
    },
    {
      name: "another removed service",
      nextApis: [{ apiSlug: "selected", sortOrder: 0 }],
    },
  ])("keeps a valid selection after editing $name", ({ nextApis }) => {
    const manager = createManager({
      rule: { transOpen: "false", apiSlug: "selected" },
      setting: {
        transApis: [
          { apiSlug: "selected", sortOrder: 0 },
          { apiSlug: "other", sortOrder: 1 },
        ],
      },
    });
    manager.start();
    const translator = manager._translator;

    sendSettingChange({ transApis: nextApis });
    sendSettingChange({ transApis: nextApis, uiLang: "zh-CN" });

    expect(translator.updateApiSettings).toHaveBeenCalledTimes(1);
    expect(translator.updateApiSettings).toHaveBeenCalledWith(nextApis);
    expect(sendRuntimeMessage({ action: "trans-getrule" })).toMatchObject({
      rule: { transOpen: "false", apiSlug: "selected" },
      setting: { transApis: nextApis },
    });
    expect(Translator).toHaveBeenCalledTimes(1);
  });

  test.each([
    undefined,
    null,
    "not-json",
    JSON.stringify(null),
    JSON.stringify([]),
    JSON.stringify("settings"),
    JSON.stringify({ uiLang: "zh-CN" }),
    JSON.stringify({ transApis: null }),
    JSON.stringify({ transApis: {} }),
    JSON.stringify({ transApis: [null] }),
    JSON.stringify({ transApis: [[]] }),
    JSON.stringify({ transApis: [{}] }),
    JSON.stringify({ transApis: [{ apiSlug: " " }] }),
    JSON.stringify({ transApis: [{ apiSlug: 1 }] }),
    { transApis: [{ apiSlug: "fallback" }] },
  ])("ignores malformed or missing API settings: %p", (newValue) => {
    const manager = createManager({
      setting: { transApis: [{ apiSlug: "selected" }] },
    });
    manager.start();
    const handler = browser.storage.onChanged.addListener.mock.calls[0][0];

    handler({ "kiss-setting": { newValue } }, "local");

    expect(manager._translator.updateApiSettings).not.toHaveBeenCalled();
    expect(manager._translator.setting.transApis).toEqual([
      { apiSlug: "selected" },
    ]);
    expect(Translator).toHaveBeenCalledTimes(1);
  });

  test("ignores other storage keys, areas, and unchanged API settings", () => {
    const transApis = [{ apiSlug: "selected", sortOrder: 1 }];
    const manager = createManager({ setting: { transApis } });
    manager.start();
    const handler = browser.storage.onChanged.addListener.mock.calls[0][0];
    const nextValue = JSON.stringify({ transApis: [{ apiSlug: "fallback" }] });

    handler(undefined, "local");
    handler({ other: { newValue: nextValue } }, "local");
    handler({ "kiss-setting": { newValue: nextValue } }, "sync");
    sendSettingChange({ transApis, uiLang: "zh-CN" });
    sendSettingChange({ transApis: [{ sortOrder: 1, apiSlug: "selected" }] });

    expect(manager._translator.updateApiSettings).not.toHaveBeenCalled();
    expect(manager._translator.setting.transApis).toEqual(transApis);
  });

  test("maintains one storage listener across start and restart, then cleans up", () => {
    const manager = createManager({
      setting: { transApis: [{ apiSlug: "selected" }] },
    });
    manager.start();
    manager.start();
    manager.restart("listener-test");
    const handler = browser.storage.onChanged.addListener.mock.calls[0][0];

    expect(browser.storage.onChanged.addListener).toHaveBeenCalledTimes(1);
    manager.stop();
    manager.stop();
    expect(browser.storage.onChanged.removeListener).toHaveBeenCalledTimes(1);
    expect(browser.storage.onChanged.removeListener).toHaveBeenCalledWith(
      handler
    );
    handler(
      { "kiss-setting": { newValue: JSON.stringify({ transApis: [] }) } },
      "local"
    );
    expect(mockTranslatorInstances[1].updateApiSettings).not.toHaveBeenCalled();

    manager.start();
    expect(browser.storage.onChanged.addListener).toHaveBeenCalledTimes(2);
    expect(browser.storage.onChanged.addListener.mock.calls[1][0]).toBe(
      handler
    );
  });

  test("does not register extension storage events in userscript mode", () => {
    const manager = createManager({ isUserscript: true, isIframe: true });
    manager.start();
    manager.stop();

    expect(browser.storage.onChanged.addListener).not.toHaveBeenCalled();
    expect(browser.storage.onChanged.removeListener).not.toHaveBeenCalled();
    expect(browser.storage.local.get).not.toHaveBeenCalled();
  });

  test.each([undefined, {}, { get: null }])(
    "keeps live events working without optional local storage reads: %p",
    (local) => {
      const previousLocal = browser.storage.local;
      browser.storage.local = local;
      try {
        const manager = createManager({
          setting: { transApis: [{ apiSlug: "initial" }] },
        });
        manager.start();
        const currentApis = [{ apiSlug: "current" }];
        sendSettingChange({ transApis: currentApis });
        expect(manager._translator.setting.transApis).toEqual(currentApis);
        expect(browser.storage.onChanged.addListener).toHaveBeenCalledTimes(1);
      } finally {
        browser.storage.local = previousLocal;
      }
    }
  );

  test.each([
    undefined,
    {},
    { onChanged: { addListener: jest.fn() } },
    { onChanged: { removeListener: jest.fn() } },
  ])("supports unavailable extension storage events: %p", (storage) => {
    const previousStorage = browser.storage;
    browser.storage = storage;
    try {
      const manager = createManager();
      manager.start();
      manager.stop();
      expect(Translator).toHaveBeenCalledTimes(1);
      if (storage?.onChanged?.addListener) {
        expect(storage.onChanged.addListener).not.toHaveBeenCalled();
      }
    } finally {
      browser.storage = previousStorage;
    }
  });

  test("keeps an empty API list current for transbox-only restarts", () => {
    const manager = createManager({
      transboxOnly: true,
      setting: { transApis: [{ apiSlug: "selected" }], uiLang: "en" },
    });
    manager.start();

    sendSettingChange({ transApis: [], uiLang: "zh-CN" });

    expect(
      sendRuntimeMessage({ action: "trans-getrule" }).setting
    ).toMatchObject({
      transApis: [],
      uiLang: "en",
      tranboxSetting: { transOpen: true },
    });
    manager.restart("api-settings-test");
    expect(mockTransboxArgs[1].transApis).toEqual([]);
    expect(Translator).not.toHaveBeenCalled();
  });

  test("preserves disabled translation and UI settings across restart", async () => {
    const manager = createManager({
      rule: { transOpen: "false" },
      setting: {
        tranboxSetting: { transOpen: false },
        inputRule: { transOpen: false },
      },
    });
    manager.start();

    replaceBody();
    await flushMutationObserver();
    jest.runOnlyPendingTimers();

    expect(mockTranslatorArgs[1].rule.transOpen).toBe("false");
    expect(mockTransboxArgs[1].tranboxSetting.transOpen).toBe(false);
    expect(mockTranslatorArgs[1].setting.inputRule.transOpen).toBe(false);
  });

  test.each([true, false])(
    "restores pre-editor translation state %s and explicit feature settings on restart",
    (enabled) => {
      const manager = createManager();
      manager.start();
      sendRuntimeMessage({
        action: "transbox-toggle",
        args: { enabled: false },
      });
      sendRuntimeMessage({
        action: "transinput-toggle",
        args: { enabled: false },
      });

      const translator = mockTranslatorInstances[0];
      const editor = manager._ruleEditorManager;
      editor.session = { runtimeState: { enabled, mouseHover: enabled } };
      translator.rule = {
        transOpen: enabled ? "false" : "true",
        selector: ".article",
      };
      translator.setting.mouseHoverSetting.useMouseHover = !enabled;

      manager.restart("rule-editor-state-test");

      expect(editor.destroy).toHaveBeenCalledTimes(1);
      expect(mockTranslatorArgs[1].rule).toEqual({
        transOpen: enabled ? "true" : "false",
        selector: ".article",
      });
      expect(
        mockTranslatorArgs[1].setting.mouseHoverSetting.useMouseHover
      ).toBe(enabled);
      expect(mockTransboxArgs[1].tranboxSetting.transOpen).toBe(false);
      expect(mockTranslatorArgs[1].setting.inputRule.transOpen).toBe(false);
      expect(translator.setting.mouseHoverSetting.useMouseHover).toBe(!enabled);
    }
  );

  test("coalesces navigation rescan and body replacement into one restart", async () => {
    const manager = createManager();
    manager.start();

    document.documentElement.dispatchEvent(new Event("turbo:load"));
    replaceBody();
    await flushMutationObserver();
    jest.runOnlyPendingTimers();

    expect(Translator).toHaveBeenCalledTimes(2);
    expect(mockTranslatorInstances[0].rescan).not.toHaveBeenCalled();
  });

  test("rescans on bfcache pageshow when the document container is unchanged", () => {
    const manager = createManager();
    manager.start();

    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true })
    );
    jest.runOnlyPendingTimers();

    expect(mockTranslatorInstances[0].rescan).toHaveBeenCalledTimes(1);
    expect(Translator).toHaveBeenCalledTimes(1);
  });

  test("starts only the transbox and message listener in transbox-only mode", () => {
    const manager = createManager({ transboxOnly: true });
    manager.start();

    expect(TransboxManager).toHaveBeenCalledTimes(1);
    expect(Translator).not.toHaveBeenCalled();
    expect(InputTranslator).not.toHaveBeenCalled();
    expect(PopupManager).not.toHaveBeenCalled();
    expect(FabManager).not.toHaveBeenCalled();
    expect(browser.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
  });

  test("passes open-tranbox args through the inner event", () => {
    const manager = createManager({ transboxOnly: true });
    const eventHandler = jest.fn();
    manager.start();
    document.addEventListener("kiss-inner", eventHandler);

    const runtimeHandler =
      browser.runtime.onMessage.addListener.mock.calls[0][0];
    const sendResponse = jest.fn();
    runtimeHandler(
      { action: "open-tranbox", args: { text: "hello" } },
      {},
      sendResponse
    );

    expect(eventHandler).toHaveBeenCalledTimes(1);
    expect(eventHandler.mock.calls[0][0].detail).toEqual({
      action: "open-tranbox",
      args: { text: "hello" },
    });

    document.removeEventListener("kiss-inner", eventHandler);
  });

  test.each([true, false])(
    "keeps reopened Popup toggles in sync in transbox-only mode from %s",
    (initialEnabled) => {
      const manager = createManager({
        transboxOnly: true,
        setting: { tranboxSetting: { transOpen: initialEnabled } },
      });
      manager.start();

      for (const expected of [
        !initialEnabled,
        initialEnabled,
        !initialEnabled,
      ]) {
        const reopened = sendRuntimeMessage({ action: "trans-getrule" });
        const message = {
          action: "transbox-toggle",
          args: { enabled: !reopened.setting.tranboxSetting.transOpen },
        };
        const response = sendRuntimeMessage(message);
        expect(response.setting.tranboxSetting.transOpen).toBe(expected);
        expect(mockTransboxInstances[0].isEnabled()).toBe(expected);

        const replayed = sendRuntimeMessage(message);
        expect(replayed.setting.tranboxSetting.transOpen).toBe(expected);
        expect(mockTransboxInstances[0].isEnabled()).toBe(expected);
      }

      for (const expected of [initialEnabled, !initialEnabled]) {
        const response = sendRuntimeMessage({ action: "transbox-toggle" });
        expect(response.setting.tranboxSetting.transOpen).toBe(expected);
        expect(mockTransboxInstances[0].isEnabled()).toBe(expected);
        const reopened = sendRuntimeMessage({ action: "trans-getrule" });
        expect(reopened.setting.tranboxSetting.transOpen).toBe(expected);
      }
    }
  );

  test.each([true, false])(
    "preserves the live transbox-only state across restart from %s",
    (initialEnabled) => {
      const tranboxSetting = {
        transOpen: initialEnabled,
        tranboxShortcut: "Alt+S",
      };
      const manager = createManager({
        transboxOnly: true,
        setting: { tranboxSetting, uiLang: "en" },
      });
      manager.start();
      sendRuntimeMessage({ action: "transbox-toggle" });

      manager.restart("pdf-selection-state-test");

      const response = sendRuntimeMessage({ action: "trans-getrule" });
      expect(response.setting.tranboxSetting).toEqual({
        ...tranboxSetting,
        transOpen: !initialEnabled,
      });
      expect(response.setting.uiLang).toBe("en");
      expect(mockTransboxInstances[1].isEnabled()).toBe(!initialEnabled);
      expect(mockTransboxArgs[1].tranboxSetting.transOpen).toBe(
        !initialEnabled
      );
      expect(tranboxSetting.transOpen).toBe(initialEnabled);
      expect(Translator).not.toHaveBeenCalled();
    }
  );

  test("returns current translator settings and rules in normal mode", () => {
    const manager = createManager();
    manager.start();
    const translator = mockTranslatorInstances[0];
    translator.setting.uiLang = "en";
    translator.rule = { transOpen: "false", toLang: "en" };

    sendRuntimeMessage({
      action: "transbox-toggle",
      args: { enabled: false },
    });
    const response = sendRuntimeMessage({ action: "trans-getrule" });

    expect(response).toEqual({
      rule: translator.rule,
      setting: translator.setting,
      capabilities: {
        pageTranslation: true,
        selectionTranslation: true,
        hoverTranslation: true,
        inputTranslation: true,
        ruleEditor: true,
      },
      isTopFrame: true,
      document: {
        token: "current-document",
        url: "https://example.com/page",
        frameId: 0,
      },
    });
    expect(response.setting.uiLang).toBe("en");
    expect(response.setting.tranboxSetting.transOpen).toBe(false);
    expect(mockTransboxInstances[0].isEnabled()).toBe(false);
  });

  test("applies an explicit page translation state without double toggling", () => {
    const manager = createManager();
    manager.start();

    const runtimeHandler =
      browser.runtime.onMessage.addListener.mock.calls[0][0];
    runtimeHandler(
      { action: "trans-toggle", args: { enabled: false } },
      {},
      jest.fn()
    );
    runtimeHandler(
      { action: "trans-toggle", args: { enabled: true } },
      {},
      jest.fn()
    );

    expect(mockTranslatorInstances[0].disable).toHaveBeenCalledTimes(1);
    expect(mockTranslatorInstances[0].enable).toHaveBeenCalledTimes(1);
    expect(mockTranslatorInstances[0].toggle).not.toHaveBeenCalled();
  });

  test("keeps the legacy page translation toggle when no state is supplied", () => {
    const manager = createManager();
    manager.start();

    const runtimeHandler =
      browser.runtime.onMessage.addListener.mock.calls[0][0];
    runtimeHandler({ action: "trans-toggle" }, {}, jest.fn());

    expect(mockTranslatorInstances[0].toggle).toHaveBeenCalledTimes(1);
    expect(mockTranslatorInstances[0].enable).not.toHaveBeenCalled();
    expect(mockTranslatorInstances[0].disable).not.toHaveBeenCalled();
  });

  test("applies explicit feature states without flipping them on replay", () => {
    const manager = createManager();
    manager.start();

    const runtimeHandler =
      browser.runtime.onMessage.addListener.mock.calls[0][0];
    const send = (action, enabled) =>
      runtimeHandler({ action, args: { enabled } }, {}, jest.fn());

    send("transbox-toggle", false);
    send("transbox-toggle", false);
    send("mousehover-toggle", true);
    send("mousehover-toggle", true);
    send("transinput-toggle", false);
    send("transinput-toggle", false);

    expect(mockTransboxInstances[0].disable).toHaveBeenCalledTimes(2);
    expect(mockTranslatorInstances[0].toggleTransbox).toHaveBeenCalledTimes(1);
    expect(mockTranslatorInstances[0].setting.tranboxSetting.transOpen).toBe(
      false
    );
    expect(mockTranslatorInstances[0].toggleMouseHover).toHaveBeenCalledTimes(
      1
    );
    expect(
      mockTranslatorInstances[0].setting.mouseHoverSetting.useMouseHover
    ).toBe(true);
    expect(mockInputTranslatorInstances[0].disable).toHaveBeenCalledTimes(2);
    expect(
      mockTranslatorInstances[0].toggleInputTranslate
    ).toHaveBeenCalledTimes(1);
    expect(mockTranslatorInstances[0].setting.inputRule.transOpen).toBe(false);
  });

  test("keeps legacy feature toggles when no desired state is supplied", () => {
    const manager = createManager();
    manager.start();

    const runtimeHandler =
      browser.runtime.onMessage.addListener.mock.calls[0][0];
    ["transbox-toggle", "mousehover-toggle", "transinput-toggle"].forEach(
      (action) => runtimeHandler({ action }, {}, jest.fn())
    );

    expect(mockTransboxInstances[0].toggle).toHaveBeenCalledTimes(1);
    expect(mockTranslatorInstances[0].toggleTransbox).toHaveBeenCalledTimes(1);
    expect(mockTranslatorInstances[0].toggleMouseHover).toHaveBeenCalledTimes(
      1
    );
    expect(mockInputTranslatorInstances[0].toggle).toHaveBeenCalledTimes(1);
    expect(
      mockTranslatorInstances[0].toggleInputTranslate
    ).toHaveBeenCalledTimes(1);
  });

  test("reports live selection availability to the FAB after toggles and restart", () => {
    const manager = createManager({
      setting: { tranboxSetting: { transOpen: false } },
    });
    manager.start();
    const { getSelectionEnabled } = FabManager.mock.calls[0][0];
    const { processActions } = PopupManager.mock.calls[0][0];
    const snapshots = [];
    const onSelectionChange = (event) => {
      if (event.detail.action === "transbox-toggle") {
        snapshots.push(getSelectionEnabled());
      }
    };
    document.addEventListener("kiss-inner", onSelectionChange);

    try {
      expect(getSelectionEnabled()).toBe(false);
      for (const enabled of [true, true, false]) {
        processActions({ action: "transbox-toggle", args: { enabled } });
      }
      processActions({ action: "transbox-toggle" });
      processActions({ action: "transbox-toggle" });

      expect(snapshots).toEqual([true, true, false, true, false]);
      expect(getSelectionEnabled()).toBe(false);

      manager.restart("selection-state-test");
      expect(FabManager.mock.calls[1][0].getSelectionEnabled()).toBe(false);
      expect(mockTransboxArgs[1].tranboxSetting.transOpen).toBe(false);
    } finally {
      document.removeEventListener("kiss-inner", onSelectionChange);
    }
  });

  test.each([
    {
      name: "a child frame",
      options: { isIframe: true },
      capabilities: {
        pageTranslation: true,
        selectionTranslation: true,
        hoverTranslation: true,
        inputTranslation: false,
        ruleEditor: false,
      },
      isTopFrame: false,
    },
    {
      name: "a PDF selection-only frame",
      options: { transboxOnly: true },
      capabilities: {
        pageTranslation: false,
        selectionTranslation: true,
        hoverTranslation: false,
        inputTranslation: false,
        ruleEditor: false,
      },
      isTopFrame: true,
    },
  ])(
    "reports the modules available in $name",
    async ({ options, capabilities, isTopFrame }) => {
      browser.runtime.sendMessage.mockResolvedValue(12);
      const manager = createManager(options);
      manager.start();
      await flushMutationObserver();

      expect(sendRuntimeMessage({ action: "trans-getrule" })).toEqual(
        expect.objectContaining({ capabilities, isTopFrame })
      );
    }
  );

  test("rejects top-only operations in child frames while retaining translation", () => {
    const manager = createManager({ isIframe: true });
    manager.start();

    expect(InputTranslator).not.toHaveBeenCalled();
    expect(PopupManager).not.toHaveBeenCalled();
    expect(FabManager).not.toHaveBeenCalled();
    expect(TransboxManager).toHaveBeenCalledTimes(1);

    for (const action of [
      "transinput-toggle",
      "input-translate",
      "rule-editor",
    ]) {
      expect(sendRuntimeMessage({ action })).toEqual({
        error: expect.any(String),
      });
    }
    expect(
      mockTranslatorInstances[0].toggleInputTranslate
    ).not.toHaveBeenCalled();

    for (const action of [
      "trans-toggle",
      "transbox-toggle",
      "mousehover-toggle",
    ]) {
      const response = sendRuntimeMessage({ action });
      expect(response.error).toBeUndefined();
      expect(response.isTopFrame).toBe(false);
    }
    expect(mockTranslatorInstances[0].toggle).toHaveBeenCalledTimes(1);
    expect(mockTransboxInstances[0].toggle).toHaveBeenCalledTimes(1);
    expect(mockTranslatorInstances[0].toggleMouseHover).toHaveBeenCalledTimes(
      1
    );
    expect(sendIframeMsg).not.toHaveBeenCalled();
  });

  describe("userscript shortcuts", () => {
    const shortcuts = {
      translate: ["AltLeft", "KeyQ"],
      transonly: ["AltLeft", "KeyW"],
      style: ["AltLeft", "KeyC"],
      popup: ["AltLeft", "KeyK"],
      setting: ["AltLeft", "KeyO"],
    };
    const tranboxShortcut = ["AltLeft", "KeyS"];
    const setting = {
      shortcuts,
      tranboxSetting: { transOpen: true, tranboxShortcut },
    };
    const findShortcut = (keys) =>
      shortcutRegister.mock.calls.find(
        ([registered]) => JSON.stringify(registered) === JSON.stringify(keys)
      );
    const press = (keys) => {
      const registration = findShortcut(keys);
      expect(registration).toBeDefined();
      registration[1]();
    };

    test.each([
      ["translate", shortcuts.translate, "trans-toggle"],
      ["translate-only", shortcuts.transonly, "trans-toggle-only"],
      ["style", shortcuts.style, "trans-toggle-style"],
      ["popup", shortcuts.popup, "popup-toggle"],
      ["selection", tranboxShortcut, "transbox-toggle"],
    ])(
      "a child frame hands the %s shortcut to the top frame",
      (_name, keys, action) => {
        createManager({ isUserscript: true, isIframe: true, setting }).start();

        press(keys);

        // The top frame runs the action and relays it back down, so the
        // focused child must neither act nor relay on the key press itself.
        expect(sendTopMsg).toHaveBeenCalledTimes(1);
        expect(sendTopMsg).toHaveBeenCalledWith(action);
        expect(sendIframeMsg).not.toHaveBeenCalled();
        const translator = mockTranslatorInstances[0];
        expect(translator.toggle).not.toHaveBeenCalled();
        expect(translator.toggleTransOnly).not.toHaveBeenCalled();
        expect(translator.toggleStyle).not.toHaveBeenCalled();
        expect(mockTransboxInstances[0].toggle).not.toHaveBeenCalled();
      }
    );

    test("a child frame applies the relayed action once without sending it up again", () => {
      createManager({ isUserscript: true, isIframe: true, setting }).start();
      press(shortcuts.translate);
      sendTopMsg.mockClear();

      window.dispatchEvent(
        new MessageEvent("message", { data: { action: "trans-toggle" } })
      );

      expect(mockTranslatorInstances[0].toggle).toHaveBeenCalledTimes(1);
      expect(sendTopMsg).not.toHaveBeenCalled();
    });

    test("a child frame leaves the settings shortcut to the top frame", () => {
      createManager({ isUserscript: true, isIframe: true, setting }).start();

      expect(findShortcut(shortcuts.setting)).toBeUndefined();
    });

    test("the top frame runs its shortcuts itself and relays them to frames", () => {
      createManager({ isUserscript: true, setting }).start();

      press(shortcuts.translate);

      expect(mockTranslatorInstances[0].toggle).toHaveBeenCalledTimes(1);
      expect(sendIframeMsg).toHaveBeenCalledWith("trans-toggle", undefined);
      expect(sendTopMsg).not.toHaveBeenCalled();
      expect(findShortcut(shortcuts.setting)).toBeDefined();
    });

    test("the extension registers no page shortcuts in any frame", () => {
      createManager({ setting }).start();
      createManager({ isIframe: true, setting }).start();

      expect(shortcutRegister).not.toHaveBeenCalled();
    });
  });

  test("rejects page operations when only PDF selection translation exists", () => {
    const manager = createManager({ transboxOnly: true });
    manager.start();

    for (const action of [
      "trans-toggle",
      "trans-putrule",
      "mousehover-toggle",
      "transinput-toggle",
      "rule-editor",
    ]) {
      expect(sendRuntimeMessage({ action })).toEqual({
        error: expect.any(String),
      });
    }
    expect(mockTransboxInstances[0].isEnabled()).toBe(true);
  });

  test("confirms direct operations without forwarding top-only commands", () => {
    const manager = createManager();
    manager.start();
    const { processActions } = PopupManager.mock.calls[0][0];

    const response = processActions({
      action: "transinput-toggle",
      args: { enabled: false },
    });
    processActions({ action: "input-translate" });
    expect(response.setting.inputRule.transOpen).toBe(false);
    expect(sendIframeMsg).not.toHaveBeenCalled();

    processActions({ action: "transbox-toggle", args: { enabled: false } });
    expect(sendIframeMsg).toHaveBeenCalledWith("transbox-toggle", {
      enabled: false,
    });
  });

  test("confirms a rule editor only after its session is visible", () => {
    const manager = createManager();
    manager.start();
    const editor = manager._ruleEditorManager;
    editor.open.mockImplementation(() => {
      editor.session = {};
      editor.isVisible = true;
      mockTranslatorInstances[0].touchMode = "off";
    });
    const onTouchState = jest.fn();
    document.addEventListener("kiss-inner", onTouchState);
    let response;
    try {
      response = sendRuntimeMessage({ action: "rule-editor" });
    } finally {
      document.removeEventListener("kiss-inner", onTouchState);
    }

    expect(response.ruleEditorOpened).toBe(true);
    expect(onTouchState).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({
          action: "touch-state",
          touchTranslate: expect.objectContaining({ mode: "off" }),
        }),
      })
    );
    expect(mockPopupInstances[0].hide).toHaveBeenCalledTimes(1);
    expect(sendIframeMsg).not.toHaveBeenCalled();
    expect(sendRuntimeMessage({ action: "transbox-toggle" })).toEqual({
      error: expect.any(String),
    });
    expect(mockTransboxInstances[0].toggle).not.toHaveBeenCalled();
  });

  test("keeps the Popup open when the rule editor cannot mount", () => {
    const manager = createManager();
    manager.start();

    expect(sendRuntimeMessage({ action: "rule-editor" })).toEqual({
      error: "The rule editor could not be opened.",
    });
    expect(mockPopupInstances[0].hide).not.toHaveBeenCalled();
  });

  test("reports runtime operation failures through the existing error response", () => {
    const manager = createManager();
    manager.start();
    manager._ruleEditorManager.open.mockImplementation(() => {
      throw new Error("Editor initialization failed.");
    });

    expect(sendRuntimeMessage({ action: "rule-editor" })).toEqual({
      error: "Editor initialization failed.",
    });
    expect(mockPopupInstances[0].hide).not.toHaveBeenCalled();
  });

  test("rejects a guarded command addressed to a replaced document", () => {
    const manager = createManager();
    manager.start();
    expect(
      sendRuntimeMessage({
        action: "trans-toggle",
        args: { enabled: true },
        expectedDocumentToken: "old-document",
      })
    ).toEqual({
      error: "The requested document is no longer current.",
      code: "STALE_DOCUMENT",
    });
    expect(mockTranslatorInstances[0].enable).not.toHaveBeenCalled();
    expect(
      sendRuntimeMessage({
        action: "trans-getrule",
        expectedDocumentToken: "current-document",
      }).document.token
    ).toBe("current-document");
  });

  test.each([
    "current-document",
    "child-document",
    "removed-document",
    undefined,
  ])(
    "executes a routed command only in its selected document: %s",
    async (responseDocumentToken) => {
      browser.runtime.sendMessage.mockResolvedValue(12);
      createManager().start();
      mockPopupDocumentIdentity.mockReturnValue({
        token: "child-document",
        url: "https://example.com/child",
      });
      createManager({ isIframe: true }).start();
      await flushMutationObserver();

      for (const [index, token] of [
        "current-document",
        "child-document",
      ].entries()) {
        const handler =
          browser.runtime.onMessage.addListener.mock.calls[index][0];
        const reply = jest.fn();
        const selected =
          !responseDocumentToken || responseDocumentToken === token;
        expect(
          handler(
            {
              action: "trans-toggle",
              args: { enabled: true },
              responseDocumentToken,
            },
            {},
            reply
          )
        ).toBe(selected);
        expect(reply).toHaveBeenCalledTimes(selected ? 1 : 0);
        if (selected) {
          expect(reply).toHaveBeenCalledWith(
            expect.objectContaining({
              document: expect.objectContaining({ token }),
            })
          );
        }
        expect(mockTranslatorInstances[index].enable).toHaveBeenCalledTimes(
          selected ? 1 : 0
        );
      }
      expect(sendIframeMsg).not.toHaveBeenCalled();
    }
  );

  test.each([
    { selected: true, throws: true },
    { selected: false, throws: true },
    { selected: true, throws: false },
    { selected: false, throws: false },
  ])(
    "only the selected document reports command errors (selected: $selected, throws: $throws)",
    async ({ selected, throws }) => {
      const manager = createManager({ isIframe: true });
      manager.start();
      await flushMutationObserver();
      mockTranslatorInstances[0].enable.mockImplementation(() => {
        throw new Error("Translation initialization failed.");
      });
      const handler = browser.runtime.onMessage.addListener.mock.calls[0][0];
      const reply = jest.fn();

      expect(
        handler(
          {
            action: throws ? "trans-toggle" : "transinput-toggle",
            args: { enabled: true },
            responseDocumentToken: selected
              ? "current-document"
              : "another-document",
          },
          {},
          reply
        )
      ).toBe(selected);
      expect(reply).toHaveBeenCalledTimes(selected ? 1 : 0);
      if (selected) {
        expect(reply).toHaveBeenCalledWith({
          error: throws
            ? "Translation initialization failed."
            : "Message action is unavailable in this frame: transinput-toggle",
        });
      }
      expect(mockTranslatorInstances[0].enable).toHaveBeenCalledTimes(
        selected && throws ? 1 : 0
      );
    }
  );

  test.each([0, 12])(
    "verifies a forwarded command's source frame %s before executing in another frame",
    async (frameId) => {
      const sourceDocument = { token: "selected-document", frameId };
      createManager({ isIframe: true }).start();
      await flushMutationObserver();
      let verify;
      browser.runtime.sendMessage.mockReturnValueOnce(
        new Promise((resolve) => (verify = resolve))
      );
      const response = sendRuntimeMessageAsync({
        action: "trans-toggle",
        sourceDocument,
      });
      await flushMutationObserver();
      expect(mockTranslatorInstances[0].toggle).not.toHaveBeenCalled();
      expect(browser.runtime.sendMessage).toHaveBeenLastCalledWith({
        action: "validate_document",
        args: sourceDocument,
      });
      verify(true);
      await expect(response).resolves.toMatchObject({
        document: { token: "current-document" },
      });
      expect(mockTranslatorInstances[0].toggle).toHaveBeenCalledTimes(1);
      expect(sendIframeMsg).not.toHaveBeenCalled();
    }
  );

  test("does not execute the selected document's toggle again during forwarding", () => {
    createManager().start();
    const handler = browser.runtime.onMessage.addListener.mock.calls[0][0];
    const reply = jest.fn();
    expect(
      handler(
        {
          action: "trans-toggle",
          sourceDocument: { token: "current-document", frameId: 0 },
        },
        {},
        reply
      )
    ).toBe(false);
    expect(mockTranslatorInstances[0].toggle).not.toHaveBeenCalled();
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });

  test.each([false, undefined, "true"])(
    "rejects a forwarded command when its replaced source cannot be verified: %s",
    async (verification) => {
      createManager().start();
      browser.runtime.sendMessage.mockResolvedValue(verification);
      await expect(
        sendRuntimeMessageAsync({
          action: "trans-toggle",
          sourceDocument: { token: "old-document", frameId: 0 },
        })
      ).resolves.toMatchObject({ code: "STALE_DOCUMENT" });
      expect(mockTranslatorInstances[0].toggle).not.toHaveBeenCalled();
    }
  );

  test("does not execute a forwarded command after its receiving runtime stops", async () => {
    const manager = createManager();
    manager.start();
    let verify;
    browser.runtime.sendMessage.mockReturnValueOnce(
      new Promise((resolve) => (verify = resolve))
    );
    const response = sendRuntimeMessageAsync({
      action: "trans-toggle",
      sourceDocument: { token: "selected-document", frameId: 12 },
    });
    await flushMutationObserver();
    manager.stop();
    verify(true);
    await expect(response).resolves.toMatchObject({ code: "STALE_DOCUMENT" });
    expect(mockTranslatorInstances[0].toggle).not.toHaveBeenCalled();
  });

  test("reports verification failure without executing a forwarded command", async () => {
    createManager().start();
    browser.runtime.sendMessage.mockRejectedValue(new Error("Frame removed."));
    await expect(
      sendRuntimeMessageAsync({
        action: "trans-toggle",
        sourceDocument: { token: "selected-document", frameId: 12 },
      })
    ).resolves.toEqual({ error: "Frame removed." });
    expect(mockTranslatorInstances[0].toggle).not.toHaveBeenCalled();
  });

  test("preserves the arrival order of forwarded controls while verification is pending", async () => {
    createManager().start();
    const sourceDocument = { token: "selected-document", frameId: 12 };
    let verifyFirst;
    browser.runtime.sendMessage
      .mockReturnValueOnce(new Promise((resolve) => (verifyFirst = resolve)))
      .mockResolvedValueOnce(true);
    const firstResponse = sendRuntimeMessageAsync({
      action: "trans-putrule",
      args: { apiSlug: "service-one" },
      sourceDocument,
    });
    const secondResponse = sendRuntimeMessageAsync({
      action: "trans-putrule",
      args: { toLang: "fr" },
      sourceDocument,
    });
    await flushMutationObserver();
    expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(mockTranslatorInstances[0].updateRule).not.toHaveBeenCalled();
    verifyFirst(true);
    await Promise.all([firstResponse, secondResponse]);
    expect(mockTranslatorInstances[0].updateRule.mock.calls).toEqual([
      [{ apiSlug: "service-one" }],
      [{ toLang: "fr" }],
    ]);
  });

  test("continues checking queued controls after a verification rejects", async () => {
    createManager().start();
    browser.runtime.sendMessage
      .mockRejectedValueOnce(new Error("Frame removed."))
      .mockResolvedValueOnce(true);
    const sourceDocument = { token: "selected-document", frameId: 12 };
    const firstResponse = sendRuntimeMessageAsync({
      action: "trans-toggle",
      sourceDocument,
    });
    const secondResponse = sendRuntimeMessageAsync({
      action: "trans-toggle-only",
      sourceDocument,
    });
    await expect(firstResponse).resolves.toEqual({ error: "Frame removed." });
    await secondResponse;
    expect(mockTranslatorInstances[0].toggle).not.toHaveBeenCalled();
    expect(mockTranslatorInstances[0].toggleTransOnly).toHaveBeenCalledTimes(1);
  });

  test.each([true, false])(
    "only the selected document reports an inactive runtime (selected: %s)",
    (selected) => {
      const manager = createManager();
      manager.start();
      const handler = browser.runtime.onMessage.addListener.mock.calls[0][0];
      manager.stop();
      const reply = jest.fn();

      expect(
        handler(
          {
            action: "trans-toggle",
            args: { enabled: true },
            responseDocumentToken: selected
              ? "current-document"
              : "another-document",
          },
          {},
          reply
        )
      ).toBe(selected);
      expect(reply).toHaveBeenCalledTimes(selected ? 1 : 0);
      if (selected) {
        expect(reply).toHaveBeenCalledWith({
          error: "The requested runtime is no longer active.",
          code: "STALE_DOCUMENT",
        });
      }
      expect(mockTranslatorInstances[0].enable).not.toHaveBeenCalled();
    }
  );

  test.each([true, false])(
    "does not claim a routed query while another child identity is pending (stopped: %s)",
    async (stopped) => {
      let resolveFrameId;
      browser.runtime.sendMessage.mockReturnValue(
        new Promise((resolve) => {
          resolveFrameId = resolve;
        })
      );
      const manager = createManager({ isIframe: true });
      manager.start();
      const handler = browser.runtime.onMessage.addListener.mock.calls[0][0];
      const reply = jest.fn();
      expect(
        handler(
          {
            action: "trans-getrule",
            responseDocumentToken: "another-document",
          },
          {},
          reply
        )
      ).toBe(false);
      if (stopped) manager.stop();
      resolveFrameId(12);
      await flushMutationObserver();
      expect(reply).not.toHaveBeenCalled();
    }
  );

  test("uses the background's frame ID for a child document", async () => {
    browser.runtime.sendMessage.mockResolvedValue(12);
    const manager = createManager({ isIframe: true });
    manager.start();
    await flushMutationObserver();
    expect(sendRuntimeMessage({ action: "trans-getrule" }).document).toEqual({
      token: "current-document",
      url: "https://example.com/page",
      frameId: 12,
    });
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({
      action: "get_frame_id",
    });
  });

  test.each([
    { stopped: false, responseDocumentToken: undefined },
    { stopped: true, responseDocumentToken: undefined },
    { stopped: false, responseDocumentToken: "current-document" },
    { stopped: true, responseDocumentToken: "current-document" },
  ])(
    "waits for child identity before answering a snapshot (stopped: $stopped, response token: $responseDocumentToken)",
    async ({ stopped, responseDocumentToken }) => {
      let resolveFrameId;
      browser.runtime.sendMessage.mockReturnValue(
        new Promise((resolve) => {
          resolveFrameId = resolve;
        })
      );
      const manager = createManager({ isIframe: true });
      manager.start();
      const handler = browser.runtime.onMessage.addListener.mock.calls[0][0];
      const reply = jest.fn();
      const response = new Promise((resolve) => {
        expect(
          handler(
            { action: "trans-getrule", responseDocumentToken },
            {},
            (value) => {
              reply(value);
              resolve(value);
            }
          )
        ).toBe(true);
      });
      expect(reply).not.toHaveBeenCalled();
      if (stopped) manager.stop();
      resolveFrameId(12);
      if (stopped) {
        await expect(response).resolves.toMatchObject({
          code: "STALE_DOCUMENT",
        });
      } else {
        await expect(response).resolves.toMatchObject({
          document: { token: "current-document", frameId: 12 },
          isTopFrame: false,
        });
      }
      expect(reply).toHaveBeenCalledTimes(1);
    }
  );

  test("cleans up transbox-only runtime on stop", () => {
    const manager = createManager({ transboxOnly: true });
    manager.start();
    manager.stop();

    expect(browser.runtime.onMessage.removeListener).toHaveBeenCalledWith(
      browser.runtime.onMessage.addListener.mock.calls[0][0]
    );
    expect(mockTransboxInstances[0].disable).toHaveBeenCalledTimes(1);
  });

  test("syncs settings and rules to imageTranslateManager on storage update and MSG_TRANS_PUTRULE", () => {
    const manager = createManager({
      setting: { transApis: [{ apiSlug: "initial" }] },
    });
    manager.start();
    const imageManager = mockImageTranslateInstances[0];

    const newSetting = {
      transApis: [{ apiSlug: "updated" }],
      imageTranslateSetting: { fromLang: "en" },
    };
    sendSettingChange(newSetting);
    expect(imageManager.updateSetting).toHaveBeenCalledWith(
      expect.objectContaining(newSetting)
    );

    const newRule = { minWidth: 150 };
    const handler = browser.runtime.onMessage.addListener.mock.calls[0][0];
    handler({ action: "trans-putrule", args: newRule }, {}, jest.fn());
    expect(imageManager.updateRule).toHaveBeenCalledWith(newRule);
    expect(mockTransboxInstances[0].update).toHaveBeenCalledWith({
      rule: expect.objectContaining(newRule),
    });
  });

  test("preserves complete selection rules across successive patches", () => {
    const rule = {
      toLang: "zh-CN",
      terms: "React,框架",
      aiTerms: "component,组件",
      termsList: ["frontend"],
      terminologySources: [{ terms: "React,框架", termsList: ["frontend"] }],
    };
    const manager = createManager({ rule });
    manager.start();
    const handler = browser.runtime.onMessage.addListener.mock.calls.at(-1)[0];
    handler({ action: "trans-putrule", args: { toLang: "en" } }, {}, jest.fn());
    handler(
      { action: "trans-putrule", args: { fromLang: "ja" } },
      {},
      jest.fn()
    );
    expect(mockTransboxInstances.at(-1).update).toHaveBeenLastCalledWith({
      rule: expect.objectContaining({ ...rule, toLang: "en", fromLang: "ja" }),
    });
  });

  test("passes initial rule to TransboxManager on creation", () => {
    const rule = { terms: "apple,苹果", termsList: ["tbl_1"] };
    const manager = createManager({ rule });
    manager.start();
    expect(mockTransboxArgs[mockTransboxArgs.length - 1]).toEqual(
      expect.objectContaining({
        rule: expect.objectContaining(rule),
      })
    );
  });

  describe("security: external event and iframe message isolation", () => {
    test("snapshots a changing action getter before dispatch", () => {
      createManager().start();
      let reads = 0;
      const detail = {
        get action() {
          return ++reads === 1 ? "trans-toggle" : "trans-putrule";
        },
        args: { toLang: "fr", transStartHook: "args => args" },
      };
      window.dispatchEvent(new CustomEvent("kiss-translator", { detail }));
      expect(reads).toBe(1);
      expect(mockTranslatorInstances[0].toggle).toHaveBeenCalledTimes(1);
      expect(mockTranslatorInstances[0].updateRule).not.toHaveBeenCalled();
    });

    test("ignores throwing getters without dispatching or broadcasting", () => {
      createManager().start();
      const detail = {
        action: "trans-toggle",
        get args() {
          throw new Error("page getter");
        },
      };
      expect(() =>
        window.dispatchEvent(new CustomEvent("kiss-translator", { detail }))
      ).not.toThrow();
      expect(mockTranslatorInstances[0].toggle).not.toHaveBeenCalled();
      expect(sendIframeMsg).not.toHaveBeenCalled();
    });

    test("snapshots enabled and strips internal routing fields", () => {
      createManager().start();
      let reads = 0;
      const detail = {
        action: "trans-toggle",
        expectedDocumentToken: "attacker-token",
        args: {
          get enabled() {
            return ++reads === 1;
          },
        },
      };
      window.dispatchEvent(new CustomEvent("kiss-translator", { detail }));
      expect(reads).toBe(1);
      expect(mockTranslatorInstances[0].enable).toHaveBeenCalledTimes(1);
      expect(sendIframeMsg).toHaveBeenCalledWith("trans-toggle", {
        enabled: true,
      });
    });

    test("projects content panel updates and applies them in nested frames", () => {
      createManager().start();
      const patch = { toLang: "fr", isPlainText: true };
      PopupManager.mock.calls[0][0].processActions({
        action: "trans-putrule",
        args: { ...patch, transStartHook: "args => args" },
      });
      expect(mockTranslatorInstances[0].updateRule).toHaveBeenCalledWith(
        expect.objectContaining({ transStartHook: "args => args" })
      );
      expect(sendIframeMsg).toHaveBeenLastCalledWith("trans-putrule", patch);
      createManager({ isIframe: true }).start();
      sendIframeMsg.mockClear();
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://other.invalid",
          data: { action: "trans-putrule", args: patch },
        })
      );
      expect(mockTranslatorInstances[1].updateRule).toHaveBeenCalledWith(patch);
      expect(sendIframeMsg).toHaveBeenLastCalledWith("trans-putrule", patch);
    });

    test.each([
      "transStartHook",
      "transEndHook",
      "injectJs",
      "injectCss",
      "reqHook",
      "__proto__",
    ])("rejects a mixed iframe patch containing %s", (field) => {
      createManager({ isIframe: true }).start();
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            action: "trans-putrule",
            args: { toLang: "fr", [field]: "payload" },
          },
        })
      );
      expect(mockTranslatorInstances[0].updateRule).not.toHaveBeenCalled();
      expect(sendIframeMsg).not.toHaveBeenCalled();
    });

    test("rejects trans-putrule from untrusted DOM kiss-translator CustomEvent", () => {
      createManager().start();
      const patch = {
        transStartHook: "args => args",
        injectJs: "document.title = 'audit'",
      };
      window.dispatchEvent(
        new CustomEvent("kiss-translator", {
          detail: { action: "trans-putrule", args: patch },
        })
      );
      expect(mockTranslatorInstances[0].updateRule).not.toHaveBeenCalled();
    });

    test("allows authorized UI action from untrusted DOM kiss-translator CustomEvent", () => {
      createManager().start();
      window.dispatchEvent(
        new CustomEvent("kiss-translator", {
          detail: { action: "trans-toggle" },
        })
      );
      expect(mockTranslatorInstances[0].toggle).toHaveBeenCalled();
    });

    test("rejects trans-putrule from cross-window iframe postMessage", () => {
      createManager({ isIframe: true }).start();
      const patch = { transStartHook: "args => args" };
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://attacker.invalid",
          source: window,
          data: { action: "trans-putrule", args: patch },
        })
      );
      expect(mockTranslatorInstances[0].updateRule).not.toHaveBeenCalled();
    });

    test("allows authorized sync action from iframe postMessage", () => {
      createManager({ isIframe: true }).start();
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://trusted.local",
          source: window,
          data: { action: "trans-toggle" },
        })
      );
      expect(mockTranslatorInstances[0].toggle).toHaveBeenCalled();
    });
  });

  describe("area select translate lifecycle", () => {
    test("opens and toggles area selection in top frame while pausing and resuming page interactions", () => {
      const manager = createManager();
      manager.start();

      const openRes = sendRuntimeMessage({
        action: MSG_AREA_SELECT_TRANSLATE,
      });
      expect(openRes.areaSelectOpened).toBe(true);
      expect(mockAreaSelectInstances).toHaveLength(1);
      expect(mockAreaSelectInstances[0].start).toHaveBeenCalledTimes(1);
      expect(mockPopupInstances[0].hide).toHaveBeenCalledTimes(1);
      expect(mockFabInstances[0].suspend).toHaveBeenCalledTimes(1);
      expect(mockTransboxInstances[0].disable).toHaveBeenCalledTimes(1);
      expect(mockInputTranslatorInstances[0].disable).toHaveBeenCalledTimes(1);

      const toggleRes = sendRuntimeMessage({
        action: MSG_AREA_SELECT_TRANSLATE,
      });
      expect(toggleRes.areaSelectOpened).toBe(false);
      expect(mockAreaSelectInstances[0].close).toHaveBeenCalledTimes(1);
      expect(mockFabInstances[0].resume).toHaveBeenCalledTimes(1);
      expect(mockTransboxInstances[0].enable).toHaveBeenCalledTimes(1);
      expect(mockInputTranslatorInstances[0].enable).toHaveBeenCalledTimes(1);
    });

    test("rejects area selection in iframes and transbox-only frames", () => {
      const iframeManager = createManager({ isIframe: true });
      iframeManager.start();
      expect(sendRuntimeMessage({ action: MSG_AREA_SELECT_TRANSLATE })).toEqual(
        {
          error: "Area selection is unavailable in this frame.",
        }
      );
      expect(mockAreaSelectInstances).toHaveLength(0);
    });

    test("blocks area selection while the rule editor session is active", () => {
      const manager = createManager();
      manager.start();
      manager._ruleEditorManager.session = { runtimeState: { enabled: true } };

      const res = sendRuntimeMessage({ action: MSG_AREA_SELECT_TRANSLATE });
      expect(res).toEqual({
        error: "Page controls are paused while the rule editor is open.",
      });
      expect(mockAreaSelectInstances).toHaveLength(0);
      expect(mockFabInstances[0].suspend).not.toHaveBeenCalled();
    });

    test("closes active area selection before opening the rule editor so pause state stays consistent", () => {
      const manager = createManager();
      manager.start();
      const events = [];
      mockTransboxInstances[0].enable.mockImplementation(() =>
        events.push("transbox-enable")
      );
      mockInputTranslatorInstances[0].enable.mockImplementation(() =>
        events.push("input-enable")
      );
      manager._ruleEditorManager.open.mockImplementation(() => {
        events.push("rule-editor-open");
        manager._ruleEditorManager.session = {};
        manager._ruleEditorManager.isVisible = true;
      });

      const openArea = sendRuntimeMessage({
        action: MSG_AREA_SELECT_TRANSLATE,
      });
      expect(openArea.areaSelectOpened).toBe(true);
      expect(mockAreaSelectInstances).toHaveLength(1);

      const openEditor = sendRuntimeMessage({ action: "rule-editor" });
      expect(openEditor.ruleEditorOpened).toBe(true);
      expect(mockAreaSelectInstances[0].close).toHaveBeenCalledTimes(1);
      expect(mockFabInstances[0].resume).toHaveBeenCalledTimes(1);
      expect(events).toEqual([
        "transbox-enable",
        "input-enable",
        "rule-editor-open",
      ]);
      expect(manager._areaSelectOverlay).toBeNull();
    });
  });
});
