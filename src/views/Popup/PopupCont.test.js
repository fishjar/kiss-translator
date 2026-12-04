/* eslint-disable testing-library/no-container, testing-library/no-unnecessary-act */
import { act, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Simulate } from "react-dom/test-utils";
import PopupCont from "./PopupCont";
import { POPUP_STYLES } from "./styles";
import { getVisibleServices } from "./services";
import { tryClearCaches } from "../../libs/cache";
import { saveRule } from "../../libs/rules";
import { isCurrentPopupDocument } from "../../libs/popupDocument";
import { getRulesWithDefault } from "../../libs/storage";
import * as focusModality from "../../hooks/focusModality";
import {
  MSG_RULE_EDITOR,
  MSG_SAVE_RULE,
  MSG_TRANS_GETRULE,
  MSG_TRANS_PUTRULE,
  MSG_TRANS_TOGGLE,
  MSG_MOUSEHOVER_TOGGLE,
  MSG_TOUCH_TRANSLATE_MODE_SET,
  MSG_TOUCH_TRANSLATE_STATE,
  OPT_LANGS_FROM_REVERSED,
} from "../../config";
let mockRealTouchControl = false;
jest.mock(
  "../../components/TouchTranslateControl",
  () => (props) =>
    mockRealTouchControl
      ? require("react").createElement(
          jest.requireActual("../../components/TouchTranslateControl").default,
          props
        )
      : null
);
jest.mock("../../hooks/MouseHover", () => ({
  useMouseHoverSetting: () => ({
    updateMouseHoverSetting: mockUpdateMouseHoverSetting,
  }),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// 选择器列表形态：compileCss 作用域闸整份判无效（危险样式经共享编译路径
// 无法泄漏全局规则；纯声明式危险代码会被作用域包裹，走 valid 编译分支）
const DANGEROUS_STYLE_CODE = "&, body { color: red }";
const mockStyles = Array.from({ length: 7 }, (_, index) => {
  const isBuiltin = index < 5;
  return {
    styleSlug: `style_${index}`,
    styleName: `Style ${index}`,
    styleCode:
      index === 6 ? DANGEROUS_STYLE_CODE : `color: rgb(${index}, 0, 0);`,
    source: isBuiltin ? "builtin" : "custom",
    isBuiltin,
  };
});
const mockUpdateSetting = jest.fn();
const mockUpdateMouseHoverSetting = jest.fn();
const mockGetCurTab = jest.fn();
const mockSendBgMsg = jest.fn(async () => []);
const mockSendTabMsg = jest.fn(async () => undefined);
const mockSendTopFrameMsg = jest.fn(async () => undefined);
const mockCss = jest.fn(() => "mock-preview-class");
let mockIsExt = false;
let mockContextSetting = { blacklist: "" };

jest.mock("../../hooks/I18n", () => ({
  useI18n: () => (key, fallback) =>
    key === "popup_restore_scope_hint" ? "Restore {domain}" : fallback || key,
}));

jest.mock("../../hooks/Setting", () => ({
  useSetting: () => ({
    setting: mockContextSetting,
    updateSetting: mockUpdateSetting,
  }),
}));

jest.mock("../../hooks/CustomStyles", () => ({
  ...jest.requireActual("../../hooks/CustomStyles"),
  useAllTextStyles: () => ({ allTextStyles: mockStyles }),
}));

jest.mock("@emotion/react", () => ({
  ...jest.requireActual("@emotion/react"),
  ClassNames: ({ children }) => children({ css: mockCss }),
}));

jest.mock("../../libs/msg", () => ({
  getCurTab: (...args) => mockGetCurTab(...args),
  sendBgMsg: (...args) => mockSendBgMsg(...args),
  sendTabMsg: (...args) => mockSendTabMsg(...args),
  sendTopFrameMsg: (...args) => mockSendTopFrameMsg(...args),
}));

jest.mock("../../libs/client", () => ({
  get isExt() {
    return mockIsExt;
  },
}));
jest.mock("../../libs/cache", () => ({ tryClearCaches: jest.fn() }));
jest.mock("../../libs/log", () =>
  jest.requireActual("../../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      ...jest.requireActual("../../libs/log"),
      kissLog: jest.fn(),
    }))()
  )
);
jest.mock("../../libs/rules", () => ({ saveRule: jest.fn() }));
jest.mock("../../libs/storage", () => ({
  getRulesWithDefault: jest.fn(async () => []),
}));
jest.mock("../../libs/popupDocument", () => ({
  isCurrentPopupDocument: jest.fn(async () => true),
}));

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function styleChoices(root = document.body) {
  return [...root.querySelectorAll('.kt-popup-style-menu [role="option"]')];
}

function openStyleMenu(container) {
  act(() => container.querySelector(".kt-popup-style-select").click());
}

async function selectStyle(container, name) {
  openStyleMenu(container);
  const choice = styleChoices().find((item) => item.textContent.includes(name));
  await act(async () => choice.click());
}

function languageValues(container) {
  return [...container.querySelectorAll(".kt-popup-language-select")].map(
    (button) =>
      OPT_LANGS_FROM_REVERSED.find(([, name]) => name === button.title)?.[0] ||
      button.title
  );
}

async function selectScope(container, pattern) {
  act(() => container.querySelector(".kt-popup-pattern-button").click());
  const choice = [...document.body.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent.includes(pattern)
  );
  await act(async () => choice.click());
}

function renderPopupCont(
  props = {},
  { statefulRule = false, shadow = false } = {}
) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  let container;
  if (shadow) {
    // 生产拓扑（tranbox.js/shadowDomManager.js 同款）：light 宿主 div 自身无
    // class、无 .kt-m3-root；扩展 UI 与 .kt-m3-root 全部挂在 host.shadowRoot 内。
    const shadowRoot = host.attachShadow({ mode: "open" });
    const shadowBox = document.createElement("div");
    shadowBox.className = "kt-m3-root";
    shadowRoot.appendChild(shadowBox);
    container = document.createElement("div");
    shadowBox.appendChild(container);
  } else {
    container = host;
  }
  const root = createRoot(container);
  const setting = {
    transApis: [
      {
        apiSlug: "google",
        apiName: "Google",
        apiType: "Google",
      },
    ],
    tranboxSetting: { transOpen: true },
    mouseHoverSetting: { useMouseHover: false },
    inputRule: { transOpen: true },
    shortcuts: { toggleTranslate: ["AltLeft", "KeyQ"] },
  };
  const rule = {
    transOpen: "true",
    apiSlug: "google",
    fromLang: "auto",
    toLang: "zh-CN",
    textStyle: "style_6",
    autoScan: "true",
    transOnly: "false",
    hasRichText: "true",
    scanAll: "false",
    isPlainText: false,
  };

  const popupProps = {
    rule,
    setting,
    setRule: jest.fn(),
    ...props,
  };
  const currentSetting = { ...setting, ...props.setting };
  let updateLiveSetting;

  function StatefulPopup() {
    const [currentRule, setCurrentRule] = useState({ ...rule, ...props.rule });
    const [liveSetting, setLiveSetting] = useState(currentSetting);
    updateLiveSetting = setLiveSetting;
    return (
      <PopupCont
        {...popupProps}
        rule={currentRule}
        setRule={setCurrentRule}
        setting={liveSetting}
      />
    );
  }

  act(() => {
    root.render(
      statefulRule ? (
        <StrictMode>
          <StatefulPopup />
        </StrictMode>
      ) : (
        <PopupCont {...popupProps} />
      )
    );
  });

  return {
    container,
    host,
    focusRoot: container.getRootNode(),
    updateRuntimeSetting(nextSetting) {
      act(() => updateLiveSetting(nextSetting));
    },
    rerender(nextProps) {
      act(() => root.render(<PopupCont {...popupProps} {...nextProps} />));
    },
    cleanup() {
      act(() => root.unmount());
      host.remove();
    },
  };
}

describe("PopupCont capability parity", () => {
  beforeEach(() => {
    mockRealTouchControl = false;
    mockIsExt = false;
    mockGetCurTab.mockReset();
    mockGetCurTab.mockResolvedValue({ url: "https://example.com/page" });
    tryClearCaches.mockReset();
    tryClearCaches.mockResolvedValue(true);
    mockSendBgMsg.mockReset();
    mockSendBgMsg.mockResolvedValue([]);
    mockSendTabMsg.mockReset();
    mockSendTabMsg.mockResolvedValue(undefined);
    mockSendTopFrameMsg.mockReset();
    mockSendTopFrameMsg.mockResolvedValue(undefined);
    isCurrentPopupDocument.mockResolvedValue(true);
    mockUpdateSetting.mockReset();
    mockUpdateMouseHoverSetting.mockReset();
    mockUpdateSetting.mockResolvedValue({ changed: true });
    mockContextSetting = { blacklist: "" };
    saveRule.mockReset();
    saveRule.mockResolvedValue({ changed: true });
    getRulesWithDefault.mockReset();
    getRulesWithDefault.mockResolvedValue([]);
    mockCss.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
    document.body.innerHTML = "";
  });

  test.each(["disabled", "removed"])(
    "automatically selects the first enabled service for %s without saving a site rule",
    async (apiSlug) => {
      const transApis = [
        {
          apiType: "Google",
          apiSlug: "disabled",
          apiName: "Disabled",
          isDisabled: true,
          sortOrder: -2,
        },
        { apiType: "Google", apiSlug: "later", apiName: "Later", sortOrder: 3 },
        {
          apiType: "Google",
          apiSlug: "pinned",
          apiName: "Pinned",
          sortOrder: -1,
        },
      ];
      const processActions = jest.fn(({ args }) => ({ rule: args }));
      const view = renderPopupCont(
        { rule: { apiSlug }, setting: { transApis }, processActions },
        { statefulRule: true }
      );
      try {
        await flushEffects();
        expect(processActions).toHaveBeenCalledTimes(1);
        expect(processActions).toHaveBeenCalledWith({
          action: MSG_TRANS_PUTRULE,
          args: { apiSlug: "pinned" },
        });
        expect(
          view.container.querySelector('.kt-popup-service[aria-checked="true"]')
            .textContent
        ).toBe("Pinned");
        expect(
          view.container.querySelectorAll(".kt-popup-service")
        ).toHaveLength(2);
        expect(
          view.container.querySelector(".kt-popup-more-service")
        ).toBeNull();
        expect(saveRule).not.toHaveBeenCalled();
        expect(mockUpdateSetting).not.toHaveBeenCalled();
      } finally {
        view.cleanup();
      }
    }
  );

  test("uses current stored services when the page snapshot still contains a disabled choice", async () => {
    const oldApis = [
      { apiType: "Google", apiSlug: "google", apiName: "Google", sortOrder: 0 },
      { apiType: "Google", apiSlug: "next", apiName: "Next", sortOrder: 1 },
    ];
    const processActions = jest.fn(({ args }) => ({ rule: args }));
    const view = renderPopupCont(
      { setting: { transApis: oldApis }, processActions },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      expect(processActions).not.toHaveBeenCalled();
      mockContextSetting = {
        blacklist: "",
        transApis: [{ ...oldApis[0], isDisabled: true }, oldApis[1]],
      };
      view.updateRuntimeSetting({ transApis: oldApis });
      await flushEffects();
      expect(processActions).toHaveBeenCalledWith({
        action: MSG_TRANS_PUTRULE,
        args: { apiSlug: "next" },
      });
      expect(view.container.querySelectorAll(".kt-popup-service")).toHaveLength(
        1
      );
      expect(
        view.container.querySelector('.kt-popup-service[aria-checked="true"]')
          .textContent
      ).toBe("Next");
      expect(saveRule).not.toHaveBeenCalled();
    } finally {
      view.cleanup();
    }
  });

  test("does not repeatedly retry a rejected automatic fallback", async () => {
    const processActions = jest.fn(() => {
      throw new Error("Receiver rejected fallback");
    });
    const view = renderPopupCont(
      { rule: { apiSlug: "removed" }, processActions },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      await flushEffects();
      expect(processActions).toHaveBeenCalledTimes(1);
      expect(
        view.container.querySelector(".kt-popup-action-error")
      ).not.toBeNull();
      expect(saveRule).not.toHaveBeenCalled();
    } finally {
      view.cleanup();
    }
  });

  test.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    "waits for the receiver's API snapshot before settling fallback (needs retry: %s, capability-only change: %s)",
    async (needsRetry, capabilityOnly) => {
      jest.useFakeTimers();
      const oldApis = [
        { apiType: "Google", apiSlug: "old" },
        {
          apiType: "Google",
          apiSlug: "next",
          isDisabled: !capabilityOnly,
          enabledCapabilities: capabilityOnly ? [] : undefined,
        },
      ];
      const newApis = [
        {
          apiType: "Google",
          apiSlug: "old",
          isDisabled: !capabilityOnly,
          enabledCapabilities: capabilityOnly ? [] : undefined,
        },
        { apiType: "Google", apiSlug: "next", apiName: "Next" },
      ];
      let writes = 0;
      const processActions = jest.fn(({ action }) => {
        if (action === MSG_TRANS_GETRULE)
          return {
            rule: { apiSlug: needsRetry ? "old" : "next" },
            setting: { transApis: newApis },
          };
        writes += 1;
        return writes === 1
          ? { rule: { apiSlug: "old" }, setting: { transApis: oldApis } }
          : { rule: { apiSlug: "next" }, setting: { transApis: newApis } };
      });
      const view = renderPopupCont(
        {
          rule: { apiSlug: "old" },
          setting: { transApis: newApis },
          processActions,
        },
        { statefulRule: true }
      );
      try {
        await flushEffects();
        expect(
          view.container.querySelector('.kt-popup-service[aria-checked="true"]')
            .textContent
        ).toBe("Next");
        for (
          let step = 0;
          step < 3 && processActions.mock.calls.length < 2;
          step += 1
        ) {
          await act(async () => jest.advanceTimersByTime(75));
          await flushEffects();
        }
        expect(processActions).toHaveBeenCalledWith({
          action: MSG_TRANS_GETRULE,
          args: undefined,
        });
        expect(writes).toBe(needsRetry ? 2 : 1);
        expect(
          view.container.querySelector('.kt-popup-service[aria-checked="true"]')
            .textContent
        ).toBe("Next");
        expect(
          view.container.querySelector(".kt-popup-action-error")
        ).toBeNull();
        expect(saveRule).not.toHaveBeenCalled();
      } finally {
        view.cleanup();
      }
    }
  );

  test("does not resend an old fallback after the user selects another available service", async () => {
    jest.useFakeTimers();
    const oldApis = [{ apiType: "Google", apiSlug: "old" }];
    const newApis = [
      { apiType: "Google", apiSlug: "next", apiName: "Next", sortOrder: 0 },
      { apiType: "Google", apiSlug: "manual", apiName: "Manual", sortOrder: 1 },
    ];
    const processActions = jest.fn(({ args }) =>
      args?.apiSlug === "manual"
        ? { rule: { apiSlug: "manual" }, setting: { transApis: newApis } }
        : { rule: { apiSlug: "old" }, setting: { transApis: oldApis } }
    );
    const view = renderPopupCont(
      {
        rule: { apiSlug: "old" },
        setting: { transApis: newApis },
        processActions,
      },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      await act(async () =>
        Array.from(view.container.querySelectorAll(".kt-popup-service"))
          .find((button) => button.textContent === "Manual")
          .click()
      );
      await act(async () => jest.advanceTimersByTime(75));
      await flushEffects();
      expect(processActions).toHaveBeenCalledTimes(2);
      expect(
        view.container.querySelector('.kt-popup-service[aria-checked="true"]')
          .textContent
      ).toBe("Manual");
      expect(view.container.querySelector(".kt-popup-action-error")).toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test("adopts a newer valid receiver choice instead of overriding it with automatic fallback", async () => {
    jest.useFakeTimers();
    const oldApis = [{ apiType: "Google", apiSlug: "old" }];
    const newApis = [
      { apiType: "Google", apiSlug: "next", apiName: "Next" },
      { apiType: "Google", apiSlug: "manual", apiName: "Manual" },
    ];
    const processActions = jest.fn(({ action }) =>
      action === MSG_TRANS_GETRULE
        ? { rule: { apiSlug: "manual" }, setting: { transApis: newApis } }
        : { rule: { apiSlug: "old" }, setting: { transApis: oldApis } }
    );
    const view = renderPopupCont(
      {
        rule: { apiSlug: "old" },
        setting: { transApis: newApis },
        processActions,
      },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      await act(async () => jest.advanceTimersByTime(150));
      await flushEffects();
      expect(
        processActions.mock.calls.filter(
          ([message]) => message.action === MSG_TRANS_PUTRULE
        )
      ).toHaveLength(1);
      expect(
        view.container.querySelector('.kt-popup-service[aria-checked="true"]')
          .textContent
      ).toBe("Manual");
    } finally {
      view.cleanup();
    }
  });

  test.each([
    [
      "disabled",
      "true",
      [{ apiType: "Google", apiSlug: "google", isDisabled: true }],
    ],
    [
      "disabled",
      "false",
      [{ apiType: "Google", apiSlug: "google", isDisabled: true }],
    ],
    ["empty", "true", []],
    ["empty", "false", []],
  ])(
    "disables translation for %s services with transOpen=%s",
    async (_name, transOpen, transApis) => {
      const processActions = jest.fn();
      const view = renderPopupCont(
        {
          rule: { apiSlug: "google", transOpen },
          setting: { transApis },
          processActions,
        },
        { statefulRule: true }
      );
      try {
        await flushEffects();
        expect(
          view.container.querySelectorAll(".kt-popup-service")
        ).toHaveLength(0);
        const emptyState = view.container.querySelector(
          ".kt-popup-services-empty"
        );
        expect(emptyState.textContent).toBe("popup_no_services");
        expect(emptyState.getAttribute("role")).toBe("status");
        expect(view.container.querySelector(".kt-popup-services")).toBeNull();
        expect(emptyState.querySelector("button")).toBeNull();
        const translate = view.container.querySelector(
          ".kt-popup-translate-button"
        );
        expect(translate.disabled).toBe(true);
        expect(translate.getAttribute("aria-pressed")).toBe("false");
        expect(translate.getAttribute("aria-busy")).toBe("false");
        expect(
          view.container.querySelector(".kt-popup-translate-check")
        ).toBeNull();
        await act(async () => translate.click());
        expect(processActions).not.toHaveBeenCalled();
        expect(saveRule).not.toHaveBeenCalled();
      } finally {
        view.cleanup();
      }
    }
  );

  test("recovers the translation action when a service becomes available again", async () => {
    const api = { apiType: "Google", apiSlug: "google", apiName: "Google" };
    const processActions = jest.fn(({ args }) => ({
      rule:
        args && "enabled" in args ? { transOpen: String(args.enabled) } : args,
    }));
    const view = renderPopupCont(
      {
        rule: { transOpen: "false" },
        setting: { transApis: [api] },
        processActions,
      },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      view.updateRuntimeSetting({ transApis: [{ ...api, isDisabled: true }] });
      await flushEffects();
      expect(
        view.container.querySelector(".kt-popup-services-empty")
      ).not.toBeNull();
      expect(
        view.container.querySelector(".kt-popup-translate-button").disabled
      ).toBe(true);
      view.updateRuntimeSetting({ transApis: [api] });
      await flushEffects();
      expect(
        view.container.querySelector(".kt-popup-services-empty")
      ).toBeNull();
      const translate = view.container.querySelector(
        ".kt-popup-translate-button"
      );
      expect(translate.disabled).toBe(false);
      await act(async () => translate.click());
      expect(processActions).toHaveBeenCalledWith({
        action: MSG_TRANS_TOGGLE,
        args: { enabled: true },
      });
      expect(translate.getAttribute("aria-pressed")).toBe("true");
    } finally {
      view.cleanup();
    }
  });

  test("closes an open service menu when the last available service is disabled", async () => {
    const transApis = ["google", "second", "third", "fourth"].map(
      (apiSlug) => ({ apiType: "Google", apiSlug })
    );
    const view = renderPopupCont(
      { setting: { transApis } },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      act(() => view.container.querySelector(".kt-popup-more-service").click());
      expect(
        document.body.querySelectorAll(".kt-popup-service-option")
      ).toHaveLength(4);
      view.updateRuntimeSetting({
        transApis: transApis.map((api) => ({ ...api, isDisabled: true })),
      });
      await flushEffects();
      expect(document.body.querySelector(".kt-popup-service-menu")).toBeNull();
      view.updateRuntimeSetting({ transApis });
      await flushEffects();
      expect(document.body.querySelector(".kt-popup-service-menu")).toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test("keeps blacklist recovery available without enabled services", async () => {
    mockContextSetting = { blacklist: "example.com" };
    const view = renderPopupCont({
      setting: { transApis: [] },
      isDisabledPage: true,
      capabilities: { pageTranslation: false },
    });
    try {
      await flushEffects();
      const restore = view.container.querySelector(
        ".kt-popup-translate-button"
      );
      expect(restore.disabled).toBe(false);
      expect(restore.getAttribute("aria-label")).toBe("popup_restore_site");
      await act(async () => restore.click());
      expect(mockUpdateSetting).toHaveBeenCalled();
    } finally {
      view.cleanup();
    }
  });

  test("rediscovers a disabled page after its blacklist changes in another extension page", async () => {
    mockContextSetting = { blacklist: "example.com" };
    const onPageUnavailable = jest.fn();
    const view = renderPopupCont({
      isDisabledPage: true,
      targetTab: { id: 42, url: "https://example.com/page" },
      capabilities: { pageTranslation: false },
      onPageUnavailable,
    });
    try {
      await flushEffects();
      expect(onPageUnavailable).not.toHaveBeenCalled();
      mockSendTopFrameMsg.mockResolvedValue({
        rule: { transOpen: "false" },
        setting: {},
        document: { token: "resumed", frameId: 0 },
      });
      mockContextSetting = { blacklist: "" };
      view.rerender({});
      await flushEffects();
      expect(mockSendTopFrameMsg).toHaveBeenCalledWith(
        MSG_TRANS_GETRULE,
        undefined,
        42
      );
      expect(onPageUnavailable).toHaveBeenCalledTimes(1);
    } finally {
      view.cleanup();
    }
  });

  test("ignores disabled-page recovery when the popup is retired before the receiver replies", async () => {
    let reply;
    mockSendTopFrameMsg.mockReturnValue(
      new Promise((resolve) => {
        reply = resolve;
      })
    );
    const onPageUnavailable = jest.fn();
    const view = renderPopupCont({
      isDisabledPage: true,
      targetTab: { id: 42, url: "https://example.com/page" },
      capabilities: { pageTranslation: false },
      onPageUnavailable,
    });
    await flushEffects();
    view.cleanup();
    await act(async () => reply({ rule: { transOpen: "false" }, setting: {} }));
    expect(onPageUnavailable).not.toHaveBeenCalled();
  });

  test("real touch controls share the three-column rule action row and use the page receiver", async () => {
    mockRealTouchControl = true;
    window.PointerEvent = MouseEvent;
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: 2,
    });
    const processActions = jest.fn(({ args }) => ({
      touchTranslate: {
        mode: args?.mode || "off",
        supported: true,
        direction: "right",
      },
    }));
    const view = renderPopupCont({ processActions, isContent: true });
    try {
      await flushEffects();
      const control = view.container.querySelector("[data-kiss-touch-ui]");
      const hero = view.container.querySelector(".kt-popup-hero");
      const row = view.container.querySelector(".kt-popup-rule-actions--touch");
      expect(row).not.toBeNull();
      expect(
        Array.from(row.children).map(
          (child) => child.className || child.getAttribute("data-kiss-touch-ui")
        )
      ).toEqual([
        "kt-popup-editor-button",
        "kt-popup-save-button",
        expect.any(String),
      ]);
      expect(control.closest(".kt-popup-rule-actions--touch")).toBe(row);
      expect(control.querySelector("label")).toBeNull();
      expect(
        view.container.querySelectorAll("[data-kiss-touch-ui]")
      ).toHaveLength(1);

      expect(
        hero.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      act(() =>
        control
          .querySelector('[role="combobox"]')
          .dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, button: 0 })
          )
      );
      await act(async () =>
        document.querySelector('[data-value="tap"]').click()
      );
      expect(control.querySelector('[role="combobox"]').textContent).toBe(
        "touch_tap"
      );
    } finally {
      view.cleanup();
    }
  }, 15000);

  test.each([0, 7])(
    "binds touch state and mode changes to captured frame %s without querying the active tab",
    async (frameId) => {
      mockRealTouchControl = true;
      window.PointerEvent = MouseEvent;
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        value: 2,
      });
      const documentInfo = { frameId, token: "captured-touch-document" };
      mockGetCurTab.mockResolvedValue({ id: 99, url: "https://other.example" });
      mockSendTabMsg.mockImplementation(async (action, args) =>
        action === MSG_TRANS_GETRULE
          ? { rule: {}, setting: {}, document: documentInfo }
          : {
              touchTranslate: {
                mode: args?.mode || "off",
                supported: true,
                direction: "right",
              },
            }
      );
      const view = renderPopupCont({
        targetTab: { id: 42, url: "https://captured.example" },
        documentInfo,
      });
      try {
        await flushEffects();
        expect(mockSendTabMsg).toHaveBeenCalledWith(
          MSG_TOUCH_TRANSLATE_STATE,
          undefined,
          { frameId },
          42,
          documentInfo.token
        );
        const control = view.container.querySelector("[data-kiss-touch-ui]");
        act(() =>
          control
            .querySelector('[role="combobox"]')
            .dispatchEvent(
              new MouseEvent("mousedown", { bubbles: true, button: 0 })
            )
        );
        await act(async () =>
          document.querySelector('[data-value="tap"]').click()
        );
        expect(mockSendTabMsg).toHaveBeenCalledWith(
          MSG_TOUCH_TRANSLATE_MODE_SET,
          { mode: "tap" },
          { frameId },
          42,
          documentInfo.token
        );
        expect(mockGetCurTab).not.toHaveBeenCalled();
        expect(mockUpdateMouseHoverSetting).toHaveBeenCalledWith({
          touchMode: "tap",
        });
      } finally {
        view.cleanup();
      }
    }
  );

  test("loads touch state when the initially hidden page tab becomes visible", async () => {
    mockRealTouchControl = true;
    window.PointerEvent = MouseEvent;
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: 2,
    });
    const documentInfo = { frameId: 0, token: "captured-touch-document" };
    mockSendTabMsg.mockImplementation(async (action) =>
      action === MSG_TRANS_GETRULE
        ? { rule: {}, setting: {}, document: documentInfo }
        : {
            touchTranslate: {
              mode: "tap",
              supported: true,
              direction: "right",
            },
          }
    );
    const view = renderPopupCont({
      targetTab: { id: 42, url: "https://captured.example" },
      documentInfo,
      isVisible: false,
    });
    try {
      await flushEffects();
      expect(mockSendTabMsg).not.toHaveBeenCalled();
      expect(view.container.querySelector("[data-kiss-touch-ui]")).toBeNull();
      view.rerender({ isVisible: true });
      await flushEffects();
      expect(
        view.container.querySelector('[data-kiss-touch-ui] [role="combobox"]')
          .textContent
      ).toBe("touch_tap");
      expect(mockUpdateMouseHoverSetting).not.toHaveBeenCalled();
    } finally {
      view.cleanup();
    }
  });

  test.each(["navigation", "hidden", "reshown", "unmounted"])(
    "does not persist a late touch mode response after the popup is %s",
    async (transition) => {
      mockRealTouchControl = true;
      window.PointerEvent = MouseEvent;
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        value: 2,
      });
      const documentInfo = { frameId: 0, token: "captured-touch-document" };
      let finishModeChange;
      mockSendTabMsg.mockImplementation(async (action) => {
        if (action === MSG_TRANS_GETRULE)
          return { rule: {}, setting: {}, document: documentInfo };
        if (action === MSG_TOUCH_TRANSLATE_MODE_SET)
          return new Promise((resolve) => {
            finishModeChange = resolve;
          });
        return {
          touchTranslate: { mode: "off", supported: true, direction: "right" },
        };
      });
      const onPageUnavailable = jest.fn();
      const view = renderPopupCont({
        targetTab: { id: 42, url: "https://captured.example" },
        documentInfo,
        onPageUnavailable,
      });
      let unmounted = false;
      try {
        await flushEffects();
        act(() =>
          view.container
            .querySelector('[data-kiss-touch-ui] [role="combobox"]')
            .dispatchEvent(
              new MouseEvent("mousedown", { bubbles: true, button: 0 })
            )
        );
        act(() => document.querySelector('[data-value="swipe-right"]').click());
        if (transition === "navigation") {
          isCurrentPopupDocument.mockResolvedValue(false);
        } else if (transition === "hidden" || transition === "reshown") {
          view.rerender({ isVisible: false });
          if (transition === "reshown") view.rerender({ isVisible: true });
        } else {
          view.cleanup();
          unmounted = true;
        }
        await act(async () =>
          finishModeChange({
            touchTranslate: {
              mode: "swipe",
              supported: true,
              direction: "right",
            },
          })
        );
        expect(mockUpdateMouseHoverSetting).not.toHaveBeenCalled();
        expect(onPageUnavailable).toHaveBeenCalledTimes(
          transition === "navigation" ? 1 : 0
        );
      } finally {
        if (!unmounted) view.cleanup();
      }
    }
  );

  test("real touch controls remain silent without an injected receiver", async () => {
    mockRealTouchControl = true;
    window.PointerEvent = MouseEvent;
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: 2,
    });
    const view = renderPopupCont();
    try {
      await flushEffects();
      expect(view.container.querySelector("[data-kiss-touch-ui]")).toBeNull();
      expect(view.container.textContent).not.toContain("touch_failed");
      expect(view.container.querySelector(".kt-popup-hero")).not.toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test("keeps page options and site tools available without an advanced disclosure", async () => {
    const view = renderPopupCont();
    try {
      await flushEffects();
      expect(view.container.querySelector(".kt-popup-disclosure")).toBeNull();
      expect(
        [
          ...view.container.querySelectorAll(
            '.kt-popup-option-row[role="switch"]'
          ),
        ].map((row) => row.getAttribute("aria-label"))
      ).toEqual([
        "autoscan_alt",
        "scan_all_nodes",
        "richtext_alt",
        "plain_text_translate",
      ]);
      expect(
        view.container.querySelector(".kt-popup-editor-button")
      ).not.toBeNull();
      expect(
        view.container.querySelector(".kt-popup-save-button")
      ).not.toBeNull();
      expect(
        view.container.querySelector(".kt-popup-cache-button")
      ).not.toBeNull();
      expect(view.container.querySelector(".MuiSnackbar-root")).toBeNull();
      expect(view.container.querySelector('[role="alert"]')).toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test("keeps cache clearing available without a site domain", async () => {
    mockGetCurTab.mockResolvedValueOnce({ url: "" });
    const view = renderPopupCont();
    try {
      await flushEffects();
      const siteButtons = view.container.querySelectorAll(
        ".kt-popup-save-button, .kt-popup-disable-button"
      );
      expect(siteButtons).toHaveLength(2);
      siteButtons.forEach((button) => expect(button.disabled).toBe(true));

      const clearCache = view.container.querySelector(".kt-popup-cache-button");
      expect(clearCache.disabled).toBe(false);

      await act(async () => clearCache.click());

      expect(tryClearCaches).toHaveBeenCalledTimes(1);
      expect(view.container.textContent).toContain("popup_cache_cleared");
    } finally {
      view.cleanup();
    }
  });

  test("opens the rule editor from the content popup without closing the page", async () => {
    const processActions = jest.fn(() => ({ ruleEditorOpened: true }));
    const closeWindow = jest
      .spyOn(window, "close")
      .mockImplementation(() => {});
    const view = renderPopupCont({ processActions, isContent: true });
    try {
      await flushEffects();
      const openEditor = view.container.querySelector(
        ".kt-popup-editor-button"
      );

      await act(async () => openEditor.click());

      expect(processActions).toHaveBeenCalledWith({ action: MSG_RULE_EDITOR });
      expect(mockSendTabMsg).not.toHaveBeenCalled();
      expect(closeWindow).not.toHaveBeenCalled();
      expect(view.container.querySelector('[role="alert"]')).toBeNull();
    } finally {
      view.cleanup();
      closeWindow.mockRestore();
    }
  });

  test("waits for the rule editor message before closing the extension popup", async () => {
    mockIsExt = true;
    let resolveOpen;
    mockSendTopFrameMsg.mockImplementation(
      () => new Promise((resolve) => (resolveOpen = resolve))
    );
    const closeWindow = jest
      .spyOn(window, "close")
      .mockImplementation(() => {});
    const view = renderPopupCont();
    try {
      await flushEffects();
      const openEditor = view.container.querySelector(
        ".kt-popup-editor-button"
      );

      act(() => openEditor.click());

      expect(mockSendTopFrameMsg).toHaveBeenCalledWith(MSG_RULE_EDITOR);
      expect(closeWindow).not.toHaveBeenCalled();

      await act(async () => {
        resolveOpen({ ruleEditorOpened: true });
        await Promise.resolve();
      });
      expect(closeWindow).toHaveBeenCalledTimes(1);
    } finally {
      view.cleanup();
      closeWindow.mockRestore();
    }
  });

  test("swaps both languages atomically while earlier tab messages are pending", async () => {
    const pendingReplies = [];
    mockSendTopFrameMsg.mockResolvedValue({
      rule: { fromLang: "en", toLang: "fr" },
      setting: {},
    });
    mockSendTabMsg.mockImplementation(
      () =>
        new Promise((resolve) => {
          pendingReplies.push(resolve);
        })
    );
    const view = renderPopupCont(
      { rule: { fromLang: "en", toLang: "fr" } },
      { statefulRule: true }
    );
    await flushEffects();
    const swap = view.container.querySelector(".kt-popup-swap");
    const languages = () => languageValues(view.container);

    expect(languages()).toEqual(["en", "fr"]);
    act(() => swap.click());
    expect(languages()).toEqual(["fr", "en"]);
    expect(mockSendTabMsg).toHaveBeenCalledTimes(1);
    expect(mockSendTabMsg).toHaveBeenNthCalledWith(1, MSG_TRANS_PUTRULE, {
      fromLang: "fr",
      toLang: "en",
    });

    act(() => swap.click());
    expect(languages()).toEqual(["en", "fr"]);
    expect(mockSendTabMsg).toHaveBeenCalledTimes(2);
    expect(mockSendTabMsg).toHaveBeenNthCalledWith(2, MSG_TRANS_PUTRULE, {
      fromLang: "en",
      toLang: "fr",
    });

    await act(async () => {
      pendingReplies[1]({ rule: { fromLang: "en", toLang: "fr" } });
      await Promise.resolve();
      pendingReplies[0]({ rule: { fromLang: "fr", toLang: "en" } });
      await Promise.resolve();
    });
    expect(languages()).toEqual(["en", "fr"]);
    expect(mockSendTabMsg).toHaveBeenCalledTimes(2);
    view.cleanup();
  });

  test("keeps consecutive content swaps current and preserves single-field actions", async () => {
    let rule = { fromLang: "en", toLang: "fr" };
    const processActions = jest.fn(({ args }) => {
      rule = { ...rule, ...args };
      return { rule };
    });
    const view = renderPopupCont(
      { rule: { fromLang: "en", toLang: "fr" }, processActions },
      { statefulRule: true }
    );
    await flushEffects();
    const swap = view.container.querySelector(".kt-popup-swap");

    await act(async () => {
      swap.click();
      swap.click();
    });

    expect(processActions).toHaveBeenCalledTimes(2);
    expect(processActions).toHaveBeenNthCalledWith(1, {
      action: MSG_TRANS_PUTRULE,
      args: { fromLang: "fr", toLang: "en" },
    });
    expect(processActions).toHaveBeenNthCalledWith(2, {
      action: MSG_TRANS_PUTRULE,
      args: { fromLang: "en", toLang: "fr" },
    });
    expect(languageValues(view.container)).toEqual(["en", "fr"]);

    await act(async () =>
      view.container.querySelector(".kt-popup-service").click()
    );
    expect(processActions).toHaveBeenCalledTimes(3);
    expect(processActions).toHaveBeenLastCalledWith({
      action: MSG_TRANS_PUTRULE,
      args: { apiSlug: "google" },
    });
    expect(mockSendTabMsg).not.toHaveBeenCalled();
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    view.cleanup();
  });

  test("shows all style choices in a portal listbox menu and keeps the selected custom style", async () => {
    const processActions = jest.fn(({ args }) => ({ rule: args }));
    const view = renderPopupCont({ processActions }, { statefulRule: true });
    try {
      await flushEffects();
      const trigger = view.container.querySelector(".kt-popup-style-select");
      // 入口语义：listbox + aria-controls + 可访问名称含当前样式名（预览值
      // aria-hidden，名称须暴露选中值——WCAG 4.1.2 name/value）
      expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
      // aria-controls 仅在列表挂载（打开）时输出：关闭态不残留悬空引用
      //（与样式卡 aria-controls 展开态口径一致）
      expect(trigger.getAttribute("aria-controls")).toBeNull();
      expect(trigger.getAttribute("aria-label")).toBe(
        "text_style_alt: Style 6"
      );
      // 入口显示预览-only：当前样式为 custom Style 6（选择器列表判
      // unsupported）→ 显式 css_unsupported 提示（读屏可达），样式名不进入口
      expect(trigger.textContent).not.toContain("Style 6");
      expect(trigger.textContent).toContain("css_unsupported");
      // 编译失败状态进可及描述：aria-label 只有样式名，读屏须经
      // aria-describedby 感知失败态（textContent 不构成可及名/描述语义）
      const describedBy = trigger.getAttribute("aria-describedby");
      expect(describedBy).toBeTruthy();
      expect(document.getElementById(describedBy).textContent).toContain(
        "css_unsupported"
      );
      expect(styleChoices()).toHaveLength(0);
      openStyleMenu(view.container);
      const choices = styleChoices();
      expect(choices).toHaveLength(7);
      // 菜单语义：数据单选（listbox 容器 + option 行 + aria-selected）
      const listbox = document.body.querySelector(
        ".kt-popup-style-menu [role='listbox']"
      );
      expect(listbox?.id).toBe("kt-popup-style-list");
      expect(trigger.getAttribute("aria-controls")).toBe("kt-popup-style-list");
      // 宽度钳制经 paperMaxWidth 内联生效（窄视口受 calc(100vw - 24px) 约束）
      const paper = document.body.querySelector(".kt-popup-style-menu");
      expect(paper.style.maxWidth).toBe("min(280px, calc(100vw - 24px))");
      const selected = choices.find(
        (item) => item.getAttribute("aria-selected") === "true"
      );
      expect(selected.textContent).toContain("Style 6");
      expect(selected.className).toContain("kt-popup-style-option--selected");
      // 无 aria-pressed、无 chip/grid 结构、无动作菜单勾选图标
      expect(choices.some((item) => item.hasAttribute("aria-pressed"))).toBe(
        false
      );
      expect(document.body.querySelector(".kt-popup-style-chip")).toBeNull();
      expect(document.body.querySelector(".kt-popup-style-grid")).toBeNull();
      expect(
        document.body.querySelector(".kt-popup-style-menu [role='group']")
      ).toBeNull();
      // custom 样式行预览真实渲染：合法 custom → 作用域编译 + <style> 注入
      const validCustom = choices.find((item) =>
        item.textContent.includes("Style 5")
      );
      expect(validCustom.querySelector("style")).toBeTruthy();
      expect(
        validCustom.querySelector('span[aria-hidden="true"]')?.className
      ).toContain("kt-scope-style_5-preview");
      expect(validCustom.textContent).not.toContain("css_invalid");
      // 危险 CSS custom → css_invalid 提示，无 <style> 注入
      const invalidCustom = choices.find((item) =>
        item.textContent.includes("Style 6")
      );
      expect(invalidCustom.textContent).toContain("css_unsupported");
      expect(invalidCustom.querySelector("style")).toBeNull();
      // builtin 预览走 PopupStylePreview（emotion class 路径）
      expect(JSON.stringify(mockCss.mock.calls)).toContain(
        mockStyles[0].styleCode
      );
      expect(JSON.stringify(mockCss.mock.calls)).not.toContain(
        DANGEROUS_STYLE_CODE
      );
      const nextStyle = choices.find((item) =>
        item.textContent.includes("Style 5")
      );
      await act(async () => {
        nextStyle.click();
        // scriptFocus 经 setTimeout(0) 交回入口本体
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(processActions).toHaveBeenCalledWith({
        action: MSG_TRANS_PUTRULE,
        args: { textStyle: "style_5" },
      });
      // 键盘/指针选择后焦点落回入口本体，不掉落 body
      expect(document.activeElement).toBe(trigger);
      // 选中合法 custom 后入口预览切换为作用域编译演示，名称仍不出现在入口
      expect(trigger.textContent).not.toContain("Style 5");
      expect(trigger.textContent).not.toContain("css_invalid");
      expect(trigger.textContent).toContain("translated_text");
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      // 可访问名称随选中值同步更新
      expect(trigger.getAttribute("aria-label")).toBe(
        "text_style_alt: Style 5"
      );
      // 合法样式：无失败提示，不残留 aria-describedby 引用
      expect(trigger.getAttribute("aria-describedby")).toBeNull();
      expect(view.container.querySelector(".MuiSnackbar-root")).toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test("keeps the style listbox roving tabindex on the active option", async () => {
    const processActions = jest.fn(({ args }) => ({ rule: args }));
    const view = renderPopupCont({ processActions }, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      const choices = styleChoices();
      // roving tabindex：仅当前激活项 tabIndex=0（选中项优先），其余 -1——
      // 打开的 listbox 内必须有 Tab 停靠点（Tab 进入点＝当前激活项），
      // 全 -1 形态令 AT 可交互项枚举缺一腿
      const initial = choices.filter((item) => item.tabIndex === 0);
      expect(initial).toHaveLength(1);
      expect(initial[0].getAttribute("aria-selected")).toBe("true");
      // 方向键交接后 tab 停靠点随焦点翻转：焦点落在任一未选项上，激活项
      // 即翻转到该项（恰一个 0 恒成立）
      act(() => {
        Simulate.focus(choices[0]);
      });
      const after = choices.filter((item) => item.tabIndex === 0);
      expect(after).toHaveLength(1);
      expect(after[0]).toBe(choices[0]);
      act(() => {
        Simulate.focus(choices[3]);
      });
      const last = choices.filter((item) => item.tabIndex === 0);
      expect(last).toHaveLength(1);
      expect(last[0]).toBe(choices[3]);
    } finally {
      view.cleanup();
    }
  });

  test("restores a single roving stop when the focused style is removed", async () => {
    const processActions = jest.fn(({ args }) => ({ rule: args }));
    const view = renderPopupCont({ processActions }, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      const choices = styleChoices();
      // 先让真实 DOM 项取得焦点，再在同一次打开期间移除它并重渲染
      act(() => choices[3].focus());
      expect(choices.filter((item) => item.tabIndex === 0)).toEqual([
        choices[3],
      ]);
      // 移除获得焦点的那一项（style_3），而不是末项
      const [removed] = mockStyles.splice(3, 1);
      try {
        // 用同一 StatefulPopup 树重渲染，保持菜单打开状态
        view.updateRuntimeSetting({ transApis: [] });
        await flushEffects();
        // 焦点交接经 requestAnimationFrame 内的 MutationObserver 重做，等它跑完
        await act(async () => {
          await new Promise((resolve) => requestAnimationFrame(resolve));
        });
        const remaining = styleChoices();
        const zeros = remaining.filter((item) => item.tabIndex === 0);
        expect(zeros).toHaveLength(1);
        expect(remaining).toContain(zeros[0]);
        // 焦点须实际落在该回退项上，而不只是 tabIndex 计数正确
        expect(document.activeElement).toBe(zeros[0]);
      } finally {
        mockStyles.splice(3, 0, removed);
      }
    } finally {
      view.cleanup();
    }
  });

  test("locks M3 listbox geometry, selected state color and entry open-state styling", () => {
    // 3 列 chip 网格与开态环规则键不存在
    expect(POPUP_STYLES).not.toContain("kt-popup-style-chip");
    expect(POPUP_STYLES).not.toContain("kt-popup-style-grid");
    expect(POPUP_STYLES).not.toMatch(
      /\.kt-popup-style-select\[aria-expanded="true"\]\s*\{[^}]*box-shadow/
    );
    // 行几何：行高 48、padding 16、容器圆角 4dp
    const optionRule = POPUP_STYLES.match(
      /\.kt-popup-style-option \{[^}]*\}/
    )?.[0];
    expect(optionRule).toContain("height: 48px");
    expect(optionRule).toContain("padding: 0 16px");
    expect(optionRule).toContain("border-radius: 4px");
    // 选中行 secondary-container 底色，无勾选标记形状
    const selectedRule = POPUP_STYLES.match(
      /\.kt-popup-style-option--selected \{[^}]*\}/
    )?.[0];
    expect(selectedRule).toContain("background: var(--kt-secc)");
    // 菜单宽度钳制
    const menuRule = POPUP_STYLES.match(
      /\.kt-popup-style-menu\.MuiPaper-root \{[^}]*\}/
    )?.[0];
    expect(menuRule).toContain("min-width: 112px");
    expect(menuRule).toContain("max-width: min(280px, calc(100vw - 24px))");
    expect(menuRule).toContain("width: max-content");
    // option 行瞬时 State Layer 反馈保留（on 主题色叠加，暗色模式不失效）
    expect(POPUP_STYLES).toMatch(
      /\.kt-popup-style-option:hover \{[^}]*color-mix\(in srgb, var\(--kt-on\) 8%/
    );
    expect(POPUP_STYLES).toMatch(
      /\.kt-popup-style-option:active \{[^}]*color-mix\(in srgb, var\(--kt-on\) 12%/
    );
    // 入口预览槽：flex 居中 + 高度钳制须容得下下划线系偏移（0.3em offset
    // + 2px thickness 在 13px 字号下最低需 ~22px，20px 会裁掉下划装饰）
    // 装饰带预算：max-height 32px 容得下装饰带（行盒 16px + 下探余量）
    const valueRule = POPUP_STYLES.match(
      /\.kt-popup-style-value \{[^}]*\}/
    )?.[0];
    expect(valueRule).toContain("display: flex");
    expect(valueRule).toContain("justify-content: center");
    expect(valueRule).toContain("max-height: 32px");
    // 聚焦环形态：option 内嵌环（相邻行互不压盖，实测外扩环两两垂直压盖
    // 10px）、菜单纸容器零环（容器非语义停靠点）
    expect(POPUP_STYLES).toMatch(
      /\.kt-popup-style-option:focus-visible \{[^}]*outline: none\; box-shadow: inset 0 0 0 2px var\(--kt-pri\)/
    );
    expect(POPUP_STYLES).toMatch(
      /\.kt-popup-style-menu\.MuiPaper-root:focus,\n?\.kt-popup-style-menu\.MuiPaper-root:focus-visible \{ outline: none/
    );
  });

  test("returns keyboard focus to the style entry after Escape closes the listbox", async () => {
    const view = renderPopupCont();
    try {
      await flushEffects();
      const trigger = view.container.querySelector(".kt-popup-style-select");
      openStyleMenu(view.container);
      // 初始焦点入列表：聚焦选中 option 本体
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      const selectedOption = styleChoices().find(
        (item) => item.getAttribute("aria-selected") === "true"
      );
      expect(document.activeElement).toBe(selectedOption);
      // Escape 收起后焦点回退入口本体
      act(() =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          })
        )
      );
      expect(document.body.querySelector(".kt-popup-style-menu")).toBeNull();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      expect(document.activeElement).toBe(trigger);
    } finally {
      view.cleanup();
    }
  });

  test("waits for cache clearing before showing success", async () => {
    let resolveClear;
    tryClearCaches.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveClear = resolve;
        })
    );
    const view = renderPopupCont();
    await flushEffects();
    const clearCache = view.container.querySelector(".kt-popup-cache-button");

    act(() => clearCache.click());
    expect(tryClearCaches).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).not.toContain("popup_cache_cleared");
    expect(view.container.textContent).not.toContain("popup_cache_failed");

    await act(async () => resolveClear(true));
    expect(view.container.textContent).toContain("popup_cache_cleared");
    view.cleanup();
  });

  test("reports cache clearing failure without a success message", async () => {
    tryClearCaches.mockResolvedValueOnce(false);
    const view = renderPopupCont();
    await flushEffects();
    const clearCache = view.container.querySelector(".kt-popup-cache-button");

    await act(async () => clearCache.click());
    expect(view.container.textContent).toContain("popup_cache_failed");
    expect(view.container.textContent).not.toContain("popup_cache_cleared");
    view.cleanup();
  });

  test("restores the cache action after its inline result timeout", async () => {
    jest.useFakeTimers();
    const view = renderPopupCont();
    try {
      await flushEffects();
      const clearCache = view.container.querySelector(".kt-popup-cache-button");
      await act(async () => clearCache.click());
      expect(clearCache.textContent).not.toContain("clear_cache");
      expect(view.container.querySelector(".MuiSnackbar-root")).toBeNull();
      act(() => jest.advanceTimersByTime(2000));
      expect(clearCache.textContent).toContain("clear_cache");
    } finally {
      view.cleanup();
    }
  });

  test("leaves browser popup support actions in the header menu", async () => {
    const view = renderPopupCont();
    await flushEffects();

    const supportButton = Array.from(
      view.container.querySelectorAll("button")
    ).find((button) => button.textContent.includes("popup_support"));

    expect(supportButton).toBeUndefined();
    expect(view.container.querySelector(".kt-popup-support")).toBeNull();
    view.cleanup();
  });

  test("leaves content support and settings actions to the header", async () => {
    const view = renderPopupCont({
      isContent: true,
      processActions: jest.fn(),
    });
    await flushEffects();
    expect(view.container.querySelector(".kt-popup-support")).toBeNull();
    expect(view.container.querySelector(".kt-popup-all-settings")).toBeNull();
    view.cleanup();
  });

  test("formats stored physical shortcut codes for display", async () => {
    const view = renderPopupCont();
    await flushEffects();

    expect(
      view.container.querySelector(".kt-popup-translate-button").title
    ).toContain("Alt+Q");
    expect(
      view.container.querySelector(".kt-popup-translate-button").title
    ).not.toContain("AltLeft+KeyQ");
    view.cleanup();
  });

  test.each([false, true])(
    "shows global segments without changing preferences until clicked (content: %s)",
    async (isContent) => {
      const processActions = jest.fn();
      const setting = {
        tranboxSetting: { transOpen: true },
        mouseHoverSetting: { useMouseHover: true },
        inputRule: { transOpen: true },
      };
      const view = renderPopupCont({ processActions, setting, isContent });
      await flushEffects();

      [
        "selection_translate",
        "popup_hover_translation",
        "input_translate",
      ].forEach((label) => {
        expect(view.container.textContent).toContain(label);
      });
      expect(processActions).not.toHaveBeenCalled();
      expect(mockUpdateSetting).not.toHaveBeenCalled();
      const group = view.container.querySelector(".kt-popup-global-features");
      expect(group.previousElementSibling.className).toBe(
        "kt-popup-settings-grid"
      );
      expect(group.nextElementSibling.className).toBe(
        "kt-popup-bottom-actions"
      );
      expect(group.getAttribute("role")).toBe("group");
      expect(group.closest('[aria-disabled="true"]')).toBeNull();
      expect(setting).toEqual({
        tranboxSetting: { transOpen: true },
        mouseHoverSetting: { useMouseHover: true },
        inputRule: { transOpen: true },
      });
      view.cleanup();
    }
  );

  test.each([false, true])(
    "confirms and persists a global toggle without saving it in a site rule (content: %s)",
    async (isContent) => {
      mockContextSetting = {
        blacklist: "",
        mouseHoverSetting: { useMouseHover: false, retained: true },
      };
      mockUpdateSetting.mockImplementation(async (reduce) => {
        mockContextSetting = reduce(mockContextSetting);
        return { value: mockContextSetting, changed: true };
      });
      const processActions = jest.fn(({ action, args }) =>
        action === MSG_MOUSEHOVER_TOGGLE
          ? { setting: { mouseHoverSetting: { useMouseHover: args.enabled } } }
          : undefined
      );
      const view = renderPopupCont({ processActions, isContent });
      try {
        await flushEffects();
        await act(async () =>
          view.container
            .querySelector('.kt-popup-global-feature[data-feature="hover"]')
            .click()
        );
        expect(processActions).toHaveBeenCalledWith({
          action: MSG_MOUSEHOVER_TOGGLE,
          args: { enabled: true },
        });
        expect(mockContextSetting.mouseHoverSetting).toEqual({
          useMouseHover: true,
          retained: true,
        });
        expect(
          view.container
            .querySelector(".kt-popup-save-button")
            .getAttribute("data-dirty-count")
        ).toBe("0");
        await act(async () =>
          view.container.querySelector(".kt-popup-save-button").click()
        );
        expect(saveRule.mock.calls[0][0].pattern).toBe(
          isContent ? window.location.hostname : "example.com"
        );
        for (const name of ["tranboxSetting", "mouseHoverSetting", "inputRule"])
          expect(saveRule.mock.calls[0][0]).not.toHaveProperty(name);
      } finally {
        view.cleanup();
      }
    }
  );

  test("keeps permitted global preferences available in the disabled-site snapshot", async () => {
    mockContextSetting = {
      blacklist: "example.com",
      mouseHoverSetting: { useMouseHover: false },
    };
    mockUpdateSetting.mockImplementation(async (reduce) => {
      mockContextSetting = reduce(mockContextSetting);
      return { value: mockContextSetting, changed: true };
    });
    const processActions = jest.fn();
    const view = renderPopupCont({
      isDisabledPage: true,
      processActions,
      capabilities: {
        pageTranslation: false,
        selectionTranslation: false,
        hoverTranslation: true,
        inputTranslation: true,
      },
    });
    try {
      await flushEffects();
      expect(
        view.container.querySelectorAll(".kt-popup-global-feature")
      ).toHaveLength(2);
      expect(
        view.container
          .querySelector(".kt-popup-global-features")
          .closest('[aria-disabled="true"]')
      ).toBeNull();
      const hover = view.container.querySelector(
        '.kt-popup-global-feature[data-feature="hover"]'
      );
      expect(hover.disabled).toBe(false);
      await act(async () => hover.click());
      expect(mockContextSetting.mouseHoverSetting.useMouseHover).toBe(true);
      expect(processActions).not.toHaveBeenCalled();
      expect(
        view.container
          .querySelector(".kt-popup-settings-grid")
          .getAttribute("aria-disabled")
      ).toBe("true");
      expect(
        view.container
          .querySelector(".kt-popup-save-button")
          .getAttribute("data-dirty-count")
      ).toBe("0");
    } finally {
      view.cleanup();
    }
  });

  test("dispatches one explicit page translation state from the main action", async () => {
    const processActions = jest.fn(({ args }) => ({
      rule: { transOpen: args.enabled ? "true" : "false" },
    }));
    const view = renderPopupCont({ processActions }, { statefulRule: true });
    await flushEffects();

    const mainAction = view.container.querySelector(
      ".kt-popup-translate-button"
    );
    await act(async () => {
      mainAction.click();
      await Promise.resolve();
    });

    expect(processActions).toHaveBeenCalledTimes(1);
    expect(processActions).toHaveBeenCalledWith({
      action: MSG_TRANS_TOGGLE,
      args: { enabled: false },
    });
    expect(mainAction.getAttribute("aria-pressed")).toBe("false");
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    view.cleanup();
  });

  test("merges only a confirmed translation state from an async action", async () => {
    jest.useFakeTimers();
    let resolveAction;
    const processActions = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        })
    );
    let liveRule = {
      transOpen: "false",
      apiSlug: "google",
      fromLang: "auto",
      toLang: "zh-CN",
    };
    const setRule = jest.fn((update) => {
      liveRule = typeof update === "function" ? update(liveRule) : update;
    });
    const view = renderPopupCont({ processActions, setRule, rule: liveRule });
    await flushEffects();

    const mainAction = view.container.querySelector(
      ".kt-popup-translate-button"
    );
    act(() => mainAction.click());
    expect(liveRule.transOpen).toBe("true");
    expect(mainAction.disabled).toBe(true);
    expect(mainAction.getAttribute("aria-busy")).toBe("true");
    expect(
      view.container.querySelector(".kt-popup-hero").getAttribute("aria-busy")
    ).toBe("true");

    act(() =>
      view.container.querySelector(".kt-popup-translate-button").click()
    );
    expect(processActions).toHaveBeenCalledTimes(1);

    liveRule = { ...liveRule, apiSlug: "deepl", toLang: "fr" };
    await act(async () => {
      resolveAction({
        rule: {
          transOpen: "true",
          apiSlug: "stale-service",
          toLang: "stale-language",
        },
      });
      await Promise.resolve();
    });

    expect(mainAction.disabled).toBe(false);
    expect(
      view.container.querySelector(".kt-popup-hero").getAttribute("aria-busy")
    ).toBe("true");
    act(() => jest.runOnlyPendingTimers());
    expect(
      view.container.querySelector(".kt-popup-hero").getAttribute("aria-busy")
    ).toBe("false");

    expect(liveRule).toMatchObject({
      transOpen: "true",
      apiSlug: "deepl",
      toLang: "fr",
    });
    expect(
      setRule.mock.calls.every(([update]) => typeof update === "function")
    ).toBe(true);
    view.cleanup();
  });

  test("uses top-frame confirmation and ignores unrelated rule fields", async () => {
    let liveRule = {
      transOpen: "true",
      apiSlug: "google",
      fromLang: "auto",
      toLang: "zh-CN",
    };
    const setRule = jest.fn((update) => {
      liveRule = typeof update === "function" ? update(liveRule) : update;
    });
    mockSendTabMsg.mockResolvedValueOnce({
      rule: {
        transOpen: "false",
        apiSlug: "iframe-service",
        fromLang: "iframe-source",
        toLang: "iframe-target",
      },
    });
    mockSendTopFrameMsg.mockResolvedValueOnce({
      rule: {
        transOpen: "false",
        apiSlug: "top-frame-stale-service",
        fromLang: "top-frame-stale-source",
        toLang: "top-frame-stale-target",
      },
    });
    const view = renderPopupCont({ setRule });
    await flushEffects();

    const mainAction = view.container.querySelector(
      ".kt-popup-translate-button"
    );
    await act(async () => {
      mainAction.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(liveRule).toMatchObject({
      transOpen: "false",
      apiSlug: "google",
      fromLang: "auto",
      toLang: "zh-CN",
    });
    expect(
      setRule.mock.calls.every(([update]) => typeof update === "function")
    ).toBe(true);
    expect(mockSendTabMsg).toHaveBeenCalledWith(MSG_TRANS_TOGGLE, {
      enabled: false,
    });
    expect(mockSendTopFrameMsg).toHaveBeenCalledWith(
      MSG_TRANS_GETRULE,
      undefined,
      undefined
    );
    view.cleanup();
  });

  test("does not accept a command response without a confirming state query", async () => {
    let liveRule = {
      transOpen: "true",
      apiSlug: "google",
      fromLang: "auto",
      toLang: "zh-CN",
    };
    const setRule = jest.fn((update) => {
      liveRule = typeof update === "function" ? update(liveRule) : update;
    });
    mockSendTabMsg.mockResolvedValueOnce({ rule: { transOpen: "false" } });
    const view = renderPopupCont({ setRule });
    await flushEffects();

    const mainAction = view.container.querySelector(
      ".kt-popup-translate-button"
    );
    await act(async () => {
      mainAction.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(liveRule.transOpen).toBe("true");
    expect(setRule).toHaveBeenCalledTimes(2);
    const alert = view.container.querySelector(
      ".kt-popup-translate-label--error"
    );
    expect(alert).not.toBeNull();
    expect(alert.textContent).toContain("rule_toggle_failed");
    expect(view.container.querySelector(".MuiSnackbar-root")).toBeNull();
    view.cleanup();
  });

  test("confirms an enabled child frame when the top frame has no receiver", async () => {
    let liveRule = { transOpen: "true", apiSlug: "google" };
    const setRule = jest.fn((update) => {
      liveRule = typeof update === "function" ? update(liveRule) : update;
    });
    mockSendTabMsg.mockImplementation(async (action) =>
      action === MSG_TRANS_GETRULE
        ? { rule: { transOpen: "false" }, setting: {} }
        : undefined
    );
    const view = renderPopupCont({ setRule });
    await flushEffects();

    await act(async () => {
      view.container.querySelector(".kt-popup-translate-button").click();
    });
    await flushEffects();

    expect(mockSendTopFrameMsg).toHaveBeenCalledWith(
      MSG_TRANS_GETRULE,
      undefined,
      undefined
    );
    expect(mockSendTabMsg).toHaveBeenCalledWith(
      MSG_TRANS_GETRULE,
      undefined,
      undefined,
      undefined
    );
    expect(liveRule.transOpen).toBe("false");
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    view.cleanup();
  });

  test("rolls back when the top frame confirms the opposite state", async () => {
    let liveRule = {
      transOpen: "true",
      apiSlug: "google",
      fromLang: "auto",
      toLang: "zh-CN",
    };
    const setRule = jest.fn((update) => {
      liveRule = typeof update === "function" ? update(liveRule) : update;
    });
    mockSendTopFrameMsg.mockResolvedValueOnce({
      rule: { transOpen: "true" },
    });
    const view = renderPopupCont({ setRule });
    await flushEffects();

    const mainAction = view.container.querySelector(
      ".kt-popup-translate-button"
    );
    await act(async () => {
      mainAction.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(liveRule.transOpen).toBe("true");
    expect(view.container.textContent).toContain("rule_toggle_failed");
    view.cleanup();
  });

  test("selects an overflow service from a portal menu without growing the service row", async () => {
    const setting = {
      transApis: ["google", "deepl", "microsoft", "openai", "claude"].map(
        (apiSlug) => ({
          apiSlug,
          apiName: apiSlug,
          apiType: "Google",
        })
      ),
    };
    const processActions = jest.fn(({ args }) => ({ rule: args }));
    const view = renderPopupCont(
      { setting, processActions },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      const visibleServices = () => [
        ...view.container.querySelectorAll(".kt-popup-service"),
      ];
      expect(visibleServices()).toHaveLength(3);
      const moreServices = view.container.querySelector(
        ".kt-popup-more-service"
      );
      expect(moreServices.getAttribute("aria-haspopup")).toBe("listbox");
      expect(moreServices.getAttribute("aria-expanded")).toBe("false");
      act(() => moreServices.click());
      expect(moreServices.getAttribute("aria-expanded")).toBe("true");
      const choices = [...document.body.querySelectorAll('[role="option"]')];
      const overflowService = choices.find((choice) =>
        choice.textContent.includes("openai")
      );
      expect(overflowService).toBeDefined();
      expect(view.container.contains(overflowService)).toBe(false);
      await act(async () => overflowService.click());
      expect(processActions).toHaveBeenCalledWith({
        action: MSG_TRANS_PUTRULE,
        args: { apiSlug: "openai" },
      });
      expect(visibleServices()).toHaveLength(3);
      expect(visibleServices().map((service) => service.textContent)).toEqual([
        "google",
        "deepl",
        "openai",
      ]);
      expect(moreServices.getAttribute("aria-expanded")).toBe("false");
    } finally {
      view.cleanup();
    }
  });

  test("filters capability-only services from the row, overflow count and menu and reacts to capability changes", async () => {
    const translators = ["one", "two", "three", "four"].map((apiSlug) => ({
      apiSlug,
      apiName: apiSlug,
      apiType: "Google",
    }));
    const otherServices = [
      "recognizeText",
      "analyzeLayout",
      "transcribe",
      "speak",
    ].map((capability) => ({
      apiSlug: capability,
      apiName: capability,
      sortOrder: -1,
      provider: {
        apiVersion: 1,
        implementation: { kind: "native" },
        capabilities: { [capability]: {} },
      },
    }));
    const processActions = jest.fn(({ args }) => ({ rule: args }));
    const view = renderPopupCont(
      {
        rule: { apiSlug: "one" },
        setting: { transApis: [...otherServices, ...translators] },
        processActions,
      },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      const visible = () =>
        [...view.container.querySelectorAll(".kt-popup-service")].map(
          (item) => item.textContent
        );
      expect(visible()).toEqual(["one", "two", "three"]);
      const more = view.container.querySelector(".kt-popup-more-service");
      expect(more.textContent).toContain("+1");
      act(() => more.click());
      expect(
        [...document.body.querySelectorAll('[role="option"]')].map(
          (item) => item.textContent
        )
      ).toEqual(["one", "two", "three", "four"]);
      view.updateRuntimeSetting({
        transApis: [
          ...otherServices,
          { ...translators[0], enabledCapabilities: [] },
          ...translators.slice(1),
        ],
      });
      await flushEffects();
      expect(visible()).toEqual(["two", "three", "four"]);
      expect(processActions).toHaveBeenCalledWith({
        action: MSG_TRANS_PUTRULE,
        args: { apiSlug: "two" },
      });
      expect(saveRule).not.toHaveBeenCalled();
      view.updateRuntimeSetting({ transApis: otherServices });
      await flushEffects();
      expect(
        view.container.querySelector(".kt-popup-services-empty")
      ).not.toBeNull();
      expect(
        view.container.querySelector(".kt-popup-translate-button").disabled
      ).toBe(true);
    } finally {
      view.cleanup();
    }
  });

  test("shows the normal translation action without a disabled-site badge", async () => {
    const view = renderPopupCont();
    try {
      await flushEffects();
      expect(
        view.container.querySelector(".kt-popup-hero--blocked")
      ).toBeNull();
      expect(
        view.container.querySelector(".kt-popup-translate-button").disabled
      ).toBe(false);
      expect(
        view.container.querySelector(".kt-popup-blocked-badge")
      ).toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test.each(["add", "remove"])(
    "rebases a blacklist %s and waits for persistence before showing its result",
    async (operation) => {
      mockContextSetting = {
        blacklist: operation === "remove" ? "example.com" : "",
      };
      let completeSave;
      mockUpdateSetting.mockReturnValueOnce(
        new Promise((resolve) => (completeSave = resolve))
      );
      const view = renderPopupCont();
      try {
        await flushEffects();
        const action =
          operation === "remove"
            ? view.container.querySelector(".kt-popup-translate-button")
            : [...view.container.querySelectorAll("button")].find((button) =>
                button.textContent.includes("popup_disable_site")
              );
        act(() => action.click());
        const reduce = mockUpdateSetting.mock.calls[0][0];
        const current = {
          blacklist: "example.com,other.example",
          retained: true,
        };
        const value = reduce(current);
        expect(value).toEqual(
          operation === "add"
            ? { blacklist: "example.com\nother.example", retained: true }
            : { blacklist: "other.example", retained: true }
        );
        expect(reduce({ blacklist: "other.example" }).blacklist).toBe(
          operation === "add" ? "other.example\nexample.com" : "other.example"
        );
        expect(view.container.querySelector(".MuiSnackbar-root")).toBeNull();
        await act(async () => completeSave({ value, changed: true }));
        expect(view.container.querySelector('[role="alert"]')).toBeNull();
      } finally {
        view.cleanup();
      }
    }
  );

  test("reports a blacklist write failure inline and keeps page controls enabled", async () => {
    mockUpdateSetting.mockRejectedValueOnce(new Error("Storage unavailable"));
    const view = renderPopupCont();
    try {
      await flushEffects();
      const action = [...view.container.querySelectorAll("button")].find(
        (button) => button.textContent.includes("popup_disable_site")
      );
      await act(async () => action.click());
      expect(
        view.container.querySelector(".kt-popup-action-error")
      ).not.toBeNull();
      expect(
        view.container.querySelector(".kt-popup-translate-button").disabled
      ).toBe(false);
      expect(view.container.querySelector(".MuiSnackbar-root")).toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test("restores only the selected blacklist scope and preserves overlapping broad entries", async () => {
    mockContextSetting = {
      blacklist: "docs.example.com\n*.example.com\nother.example\n*",
      retained: true,
    };
    mockUpdateSetting.mockImplementation(async (reduce) => {
      const value = reduce(mockContextSetting);
      mockContextSetting = value;
      return { value, changed: true };
    });
    const view = renderPopupCont({
      targetTab: { id: 42, url: "https://docs.example.com/page" },
    });
    try {
      await flushEffects();
      const restore = view.container.querySelector(
        ".kt-popup-translate-button"
      );
      expect(restore.getAttribute("aria-label")).toBe("popup_restore_site");
      expect(
        [
          ...view.container.querySelectorAll(
            '.kt-popup-option-row[role="switch"]'
          ),
        ].every((row) => row.disabled)
      ).toBe(true);
      expect(
        view.container.querySelector(".kt-popup-style-select").disabled
      ).toBe(true);
      expect(restore.title).toContain("docs.example.com");
      await act(async () => restore.click());
      expect(mockContextSetting).toEqual({
        blacklist: "*.example.com\nother.example\n*",
        retained: true,
      });
      expect(restore.getAttribute("aria-label")).toBe("popup_restore_site");
      await selectScope(view.container, "*.example.com");
      expect(restore.title).toContain("*.example.com");
      await act(async () => restore.click());
      expect(mockContextSetting).toEqual({
        blacklist: "other.example\n*",
        retained: true,
      });
      expect(restore.getAttribute("aria-label")).toBe("popup_restore_site");
      expect(
        view.container.querySelector(".kt-popup-style-select").disabled
      ).toBe(true);
      expect(mockSendTabMsg).not.toHaveBeenCalledWith(
        MSG_TRANS_TOGGLE,
        expect.anything()
      );
    } finally {
      view.cleanup();
    }
  });

  test.each([false, true])(
    "waits for a rule save and includes the live translation flag (extension content: %s)",
    async (extensionContent) => {
      mockIsExt = extensionContent;
      const persist = extensionContent ? mockSendBgMsg : saveRule;
      let completeSave;
      const pending = new Promise((resolve) => (completeSave = resolve));
      persist.mockImplementation((action) =>
        !extensionContent || action === MSG_SAVE_RULE
          ? pending
          : Promise.resolve([])
      );
      const view = renderPopupCont({ isContent: extensionContent });
      try {
        await flushEffects();
        const action = view.container.querySelector(".kt-popup-save-button");
        act(() => action.click());
        expect(action.getAttribute("data-save-status")).toBe("saving");
        const domain = extensionContent
          ? new URL(window.location.href).hostname
          : "example.com";
        expect(persist).toHaveBeenCalledWith(
          ...(extensionContent ? [MSG_SAVE_RULE] : []),
          expect.objectContaining({ pattern: domain, transOpen: "true" })
        );
        expect(action.disabled).toBe(true);
        await act(async () => completeSave({ changed: true }));
        expect(action.getAttribute("data-save-status")).toBe("saved");
        expect(view.container.querySelector(".MuiSnackbar-root")).toBeNull();
      } finally {
        view.cleanup();
      }
    }
  );

  test.each([false, true])(
    "keeps a rejected rule save retryable (extension content: %s)",
    async (extensionContent) => {
      mockIsExt = extensionContent;
      const persist = extensionContent ? mockSendBgMsg : saveRule;
      persist.mockImplementation((action) =>
        !extensionContent || action === MSG_SAVE_RULE
          ? Promise.reject(new Error("Rule persistence failed"))
          : Promise.resolve([])
      );
      const view = renderPopupCont({ isContent: extensionContent });
      try {
        await flushEffects();
        const action = view.container.querySelector(".kt-popup-save-button");
        await act(async () => action.click());
        expect(action.getAttribute("data-save-status")).toBe("error");
        expect(action.disabled).toBe(false);
        expect(view.container.querySelector(".MuiSnackbar-root")).toBeNull();
      } finally {
        view.cleanup();
      }
    }
  );

  test("recognizes an existing rule for the initially selected site", async () => {
    getRulesWithDefault.mockResolvedValue([
      { pattern: "*" },
      { pattern: "example.com", apiSlug: "google" },
    ]);
    const view = renderPopupCont();
    try {
      await flushEffects();
      const action = view.container.querySelector(".kt-popup-save-button");
      expect(action.getAttribute("data-dirty-count")).toBe("0");
      expect(action.textContent).toContain("popup_saved");
      expect(saveRule).not.toHaveBeenCalled();
    } finally {
      view.cleanup();
    }
  });

  test("keeps a completed save marked saved when the initial rule read resolves later", async () => {
    let completeInitialRead;
    getRulesWithDefault.mockReturnValueOnce(
      new Promise((resolve) => {
        completeInitialRead = resolve;
      })
    );
    const view = renderPopupCont();
    try {
      await flushEffects();
      const save = view.container.querySelector(".kt-popup-save-button");
      await act(async () => save.click());
      expect(save.getAttribute("data-save-status")).toBe("saved");
      await act(async () => completeInitialRead([{ pattern: "*" }]));
      expect(save.textContent).toContain("popup_saved");
      expect(save.disabled).toBe(true);
      expect(save.getAttribute("data-dirty-count")).toBe("0");
    } finally {
      view.cleanup();
    }
  });

  test("operates service and display radios and the style grid with arrow keys", async () => {
    const processActions = jest.fn(({ args }) => ({ rule: args }));
    const view = renderPopupCont(
      {
        processActions,
        setting: {
          transApis: ["google", "deepl", "microsoft"].map((apiSlug) => ({
            apiType: "Google",
            apiSlug,
            apiName: apiSlug,
          })),
        },
      },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      const service = view.container.querySelector(
        '.kt-popup-service[aria-checked="true"]'
      );
      service.focus();
      await act(async () =>
        service.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowRight",
            bubbles: true,
            cancelable: true,
          })
        )
      );
      expect(document.activeElement.textContent).toBe("deepl");
      expect(
        view.container.querySelector('.kt-popup-service[aria-checked="true"]')
          .textContent
      ).toBe("deepl");
      const bilingual = view.container.querySelector(
        '.kt-popup-display-mode [aria-checked="true"]'
      );
      bilingual.focus();
      await act(async () =>
        bilingual.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "End",
            bubbles: true,
            cancelable: true,
          })
        )
      );
      expect(
        view.container.querySelector(
          '.kt-popup-display-mode [aria-checked="true"]'
        ).textContent
      ).toBe("popup_translation_only");
      openStyleMenu(view.container);
      // 初始焦点入列表：聚焦选中 option 本体，非容器停靠
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      const selectedOption = styleChoices().find(
        (item) => item.getAttribute("aria-selected") === "true"
      );
      expect(document.activeElement).toBe(selectedOption);
      // MenuList roving 导航：ArrowUp 聚焦相邻 option
      act(() =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowUp",
            bubbles: true,
            cancelable: true,
          })
        )
      );
      expect(styleChoices()).toContain(document.activeElement);
      expect(document.activeElement).not.toBe(selectedOption);
      expect(processActions).toHaveBeenCalledTimes(2);
      // 键盘激活：Enter 经真实 keydown 选中聚焦项（禁止 click() 伪造路径）
      await act(async () =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          })
        )
      );
      expect(processActions).toHaveBeenLastCalledWith({
        action: MSG_TRANS_PUTRULE,
        args: { textStyle: "style_5" },
      });
      expect(document.body.querySelector(".kt-popup-style-menu")).toBeNull();
      // 空格激活：重开菜单后 Space 同样经真实 keydown 选中聚焦项
      openStyleMenu(view.container);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      act(() =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowUp",
            bubbles: true,
            cancelable: true,
          })
        )
      );
      await act(async () =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: " ",
            bubbles: true,
            cancelable: true,
          })
        )
      );
      expect(processActions).toHaveBeenLastCalledWith({
        action: MSG_TRANS_PUTRULE,
        args: { textStyle: "style_4" },
      });
      expect(document.body.querySelector(".kt-popup-style-menu")).toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test("style menu hands initial focus to the selected option and keeps arrow-key navigation", async () => {
    const view = renderPopupCont({}, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      // openStyleMenu() 后用 rAF 冲刷两轮，锁定最终焦点归属：
      // 聚焦 attempt（placement 布尔依赖）与 focusMenuTarget 兜底都挂 rAF。
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      const selected = document.activeElement;
      expect(selected.getAttribute("role")).toBe("option");
      expect(selected.getAttribute("aria-selected")).toBe("true");
      // 方向键在 listbox 内纵向巡航（activeElement 守卫不得把焦点抢回 MenuList）。
      act(() => {
        selected.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })
        );
      });
      // 相邻 option 按下标确定性断言：option 清单即 styleChoices() 返回的
      // .kt-popup-style-menu [role="option"] DOM 序（源自 mockStyles 七项固定
      // 清单 style_0..style_6）；选中项经 aria-selected 结构选取，不做字面量固化。
      const choices = styleChoices();
      const selectedIndex = choices.indexOf(selected);
      expect(document.activeElement).toBe(
        choices[(selectedIndex - 1 + choices.length) % choices.length]
      );
    } finally {
      view.cleanup();
    }
  });

  test("style menu initial focus hands the selected option to scriptFocus", async () => {
    // 契约：初始交接唯一入口 = focusMenuTarget → scriptFocus 聚焦选中
    // option；滚动所有权在 menuFocus 内部（paper.scrollTop 视口增量，
    // 已由 menuFocus/PopupMenu 套件锁定），宿主页面滚动不得被触碰。
    const focusSpy = jest.spyOn(focusModality, "scriptFocus");
    const view = renderPopupCont({}, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      const call = focusSpy.mock.calls.find(
        ([el]) =>
          el?.getAttribute?.("role") === "option" &&
          el?.getAttribute?.("aria-selected") === "true"
      );
      expect(call).toBeDefined();
    } finally {
      focusSpy.mockRestore();
      view.cleanup();
    }
  });

  test("does not steal focus back when the style menu closes on Shift+Tab", async () => {
    // Shift+Tab 与 Tab 同属浏览器默认焦点流：菜单宿主不抢回 opener。
    const view = renderPopupCont({}, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      const focusSpy = jest.spyOn(focusModality, "scriptFocus");
      try {
        act(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Tab",
              shiftKey: true,
              bubbles: true,
            })
          );
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(document.body.querySelector(".kt-popup-style-menu")).toBeNull();
        expect(focusSpy).not.toHaveBeenCalled();
      } finally {
        focusSpy.mockRestore();
      }
    } finally {
      view.cleanup();
    }
  });

  test("does not steal focus back when the style menu closes on Tab", async () => {
    // Tab 关闭沿用浏览器默认焦点流：菜单宿主不得再排入 scriptFocus 抢回
    // opener。探针在初始交接落定后安装，只观测关闭腿。
    const view = renderPopupCont({}, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      const focusSpy = jest.spyOn(focusModality, "scriptFocus");
      try {
        act(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
          );
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(document.body.querySelector(".kt-popup-style-menu")).toBeNull();
        expect(focusSpy).not.toHaveBeenCalled();
      } finally {
        focusSpy.mockRestore();
      }
    } finally {
      view.cleanup();
    }
  });

  test("does not restore focus to a detached style entry after unmount", async () => {
    // 样式菜单 Escape 关闭排入回焦定时器；若在定时器触发前卸载组件，旧实现
    // 的裸 setTimeout 回调仍会对已游离入口调用 scriptFocus（无存活/在树校验）。
    // 修复后卸载 cleanup 取消该定时器，回调亦校验 activeRef 与 isConnected。
    const view = renderPopupCont({}, { statefulRule: true });
    let unmounted = false;
    const safeCleanup = () => {
      if (unmounted) return;
      unmounted = true;
      view.cleanup();
    };
    try {
      await flushEffects();
      openStyleMenu(view.container);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const trigger = view.container.querySelector(".kt-popup-style-select");
      const focusSpy = jest.spyOn(focusModality, "scriptFocus");
      try {
        act(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Escape",
              bubbles: true,
              cancelable: true,
            })
          );
        });
        // 回焦定时器尚未触发即卸载：cleanup 须取消它
        focusSpy.mockClear();
        safeCleanup();
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
        expect(focusSpy.mock.calls.some(([arg]) => arg === trigger)).toBe(
          false
        );
      } finally {
        focusSpy.mockRestore();
      }
    } finally {
      safeCleanup();
    }
  });

  test("keeps default Tab focus flow when a focused style option closes the menu on Tab", async () => {
    // 焦点在样式 option 本体上按 Tab：菜单关闭且浏览器默认焦点转移不被取消
    const view = renderPopupCont({}, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const option = styleChoices().find(
        (item) => item.getAttribute("aria-selected") === "true"
      );
      const focusSpy = jest.spyOn(focusModality, "scriptFocus");
      try {
        const event = new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
          composed: true,
        });
        act(() => {
          option.dispatchEvent(event);
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(event.defaultPrevented).toBe(false);
        expect(document.body.querySelector(".kt-popup-style-menu")).toBeNull();
        expect(focusSpy).not.toHaveBeenCalled();
      } finally {
        focusSpy.mockRestore();
      }
    } finally {
      view.cleanup();
    }
  });

  test("keeps default Shift+Tab focus flow when a focused style option closes the menu", async () => {
    const view = renderPopupCont({}, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const option = styleChoices().find(
        (item) => item.getAttribute("aria-selected") === "true"
      );
      const focusSpy = jest.spyOn(focusModality, "scriptFocus");
      try {
        const event = new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
          composed: true,
        });
        act(() => {
          option.dispatchEvent(event);
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(event.defaultPrevented).toBe(false);
        expect(document.body.querySelector(".kt-popup-style-menu")).toBeNull();
        expect(focusSpy).not.toHaveBeenCalled();
      } finally {
        focusSpy.mockRestore();
      }
    } finally {
      view.cleanup();
    }
  });

  test("does not steal focus back when the style menu closes on a backdrop click", async () => {
    // 遮罩关闭同 Tab：沿用默认焦点流，宿主不抢回 opener。
    const view = renderPopupCont({}, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      const focusSpy = jest.spyOn(focusModality, "scriptFocus");
      try {
        const backdrop = document.body.querySelector(".MuiBackdrop-root");
        expect(backdrop).not.toBeNull();
        act(() => {
          Simulate.click(backdrop);
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(document.body.querySelector(".kt-popup-style-menu")).toBeNull();
        expect(focusSpy).not.toHaveBeenCalled();
      } finally {
        focusSpy.mockRestore();
      }
    } finally {
      view.cleanup();
    }
  });

  test("returns the opener focus through scriptFocus when Escape closes the style menu", async () => {
    // Escape 关闭时经 scriptFocus 把焦点交回 opener；Tab/backdrop 关闭不回焦。
    const view = renderPopupCont({}, { statefulRule: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      const trigger = view.container.querySelector(".kt-popup-style-select");
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      const focusSpy = jest.spyOn(focusModality, "scriptFocus");
      try {
        act(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Escape",
              bubbles: true,
              cancelable: true,
            })
          );
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(document.body.querySelector(".kt-popup-style-menu")).toBeNull();
        expect(focusSpy).toHaveBeenCalledWith(trigger);
      } finally {
        focusSpy.mockRestore();
      }
    } finally {
      view.cleanup();
    }
  });

  test("keeps a style_none placeholder when the rule names a removed style", async () => {
    // 规则指向已不存在的样式：值区不得空转，也不得把列表第一项冒充当前样式。
    const view = renderPopupCont({
      rule: {
        transOpen: "true",
        apiSlug: "google",
        fromLang: "auto",
        toLang: "zh-CN",
        textStyle: "style_removed",
        autoScan: "true",
        transOnly: "false",
        hasRichText: "true",
        scanAll: "false",
        isPlainText: false,
      },
    });
    try {
      await flushEffects();
      const trigger = view.container.querySelector(".kt-popup-style-select");
      const value = trigger.querySelector(".kt-popup-style-value");
      expect(value).toBeTruthy();
      expect(value.textContent).toBe("style_none");
      expect(trigger.className).toContain("kt-popup-style-select");
      openStyleMenu(view.container);
      const selected = styleChoices().filter(
        (item) => item.getAttribute("aria-selected") === "true"
      );
      expect(selected).toHaveLength(0);
    } finally {
      view.cleanup();
    }
  });

  test("style menu keeps focus on the selected option inside a shadow tree (production topology)", async () => {
    // tranbox/shadowDomManager 生产拓扑下 .kt-m3-root 位于 host.shadowRoot
    // 内，document.activeElement 被重定向为 host，light 夹具（renderPopupCont 默认
    // 直接挂 body）永远测不出该重定向。本用例复刻生产挂载形态，锁定守卫在
    // shadow 域同样不得把焦点从选中 option 抢回 MenuList。
    const view = renderPopupCont({}, { statefulRule: true, shadow: true });
    try {
      await flushEffects();
      openStyleMenu(view.container);
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      const focused = view.focusRoot.activeElement;
      expect(focused.getAttribute("role")).toBe("option");
      expect(focused.getAttribute("aria-selected")).toBe("true");
      expect(document.activeElement).toBe(view.host);
      act(() => {
        focused.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })
        );
      });
      const choices = styleChoices(view.host.shadowRoot);
      const selectedIndex = choices.indexOf(focused);
      expect(view.focusRoot.activeElement).toBe(
        choices[(selectedIndex - 1 + choices.length) % choices.length]
      );
    } finally {
      view.cleanup();
    }
  });

  test("counts only the nine site fields and excludes translation and global settings", async () => {
    const rule = {
      fromLang: "en",
      toLang: "fr",
      apiSlug: "google",
      textStyle: "style_6",
      transOnly: "false",
      hasRichText: "true",
      scanAll: "false",
      isPlainText: false,
      autoScan: "true",
      transOpen: "false",
    };
    const view = renderPopupCont({ rule });
    try {
      await flushEffects();
      const save = view.container.querySelector(".kt-popup-save-button");
      view.rerender({
        rule: { ...rule, transOpen: "true" },
        setting: { blacklist: "other.example" },
      });
      expect(save.getAttribute("data-dirty-count")).toBe("0");
      view.rerender({
        rule: {
          ...rule,
          fromLang: "fr",
          toLang: "en",
          apiSlug: "deepl",
          textStyle: "style_0",
          transOnly: "true",
          hasRichText: "false",
          scanAll: "true",
          isPlainText: true,
          autoScan: "false",
          transOpen: "true",
        },
      });
      expect(save.getAttribute("data-dirty-count")).toBe("9");
    } finally {
      view.cleanup();
    }
  });

  test("preserves a newer edit when an earlier save completes", async () => {
    let completeSave;
    saveRule.mockReturnValueOnce(
      new Promise((resolve) => (completeSave = resolve))
    );
    const processActions = jest.fn(({ args }) => ({ rule: args }));
    const view = renderPopupCont({ processActions }, { statefulRule: true });
    try {
      await flushEffects();
      const save = view.container.querySelector(".kt-popup-save-button");
      await act(async () =>
        view.container
          .querySelector('.kt-popup-option-row[aria-label="autoscan_alt"]')
          .click()
      );
      expect(save.getAttribute("data-dirty-count")).toBe("1");
      act(() => save.click());
      expect(saveRule.mock.calls[0][0].autoScan).toBe("false");
      await act(async () =>
        view.container
          .querySelector('.kt-popup-option-row[aria-label="scan_all_nodes"]')
          .click()
      );
      await act(async () => completeSave());
      expect(save.getAttribute("data-dirty-count")).toBe("1");
      expect(
        view.container
          .querySelector('.kt-popup-option-row[aria-label="scan_all_nodes"]')
          .getAttribute("aria-checked")
      ).toBe("true");
      expect(save.disabled).toBe(false);
    } finally {
      view.cleanup();
    }
  });

  test("uses one captured tab for the site label, command, and state confirmation", async () => {
    mockSendTopFrameMsg.mockResolvedValue({ rule: { transOpen: "false" } });
    const view = renderPopupCont({
      targetTab: { id: 42, url: "https://captured.example/article" },
    });
    await flushEffects();

    expect(mockGetCurTab).not.toHaveBeenCalled();
    expect(
      view.container.querySelector(".kt-popup-pattern-button").textContent
    ).toContain("captured.example");
    await act(async () => {
      view.container.querySelector(".kt-popup-translate-button").click();
    });
    expect(mockSendTabMsg).toHaveBeenCalledWith(
      MSG_TRANS_TOGGLE,
      { enabled: false },
      undefined,
      42
    );
    expect(mockSendTopFrameMsg).toHaveBeenCalledWith(
      MSG_TRANS_GETRULE,
      undefined,
      42
    );
    view.cleanup();
  });

  test("reports a routed execution error even if the runtime flag was changed", async () => {
    const documentInfo = { token: "captured-document", frameId: 0 };
    mockSendTabMsg.mockImplementation(async (action) =>
      action === MSG_TRANS_GETRULE
        ? {
            rule: { transOpen: "true" },
            setting: {},
            document: documentInfo,
          }
        : { error: "Translation initialization failed" }
    );
    const view = renderPopupCont(
      {
        rule: { transOpen: "false" },
        targetTab: { id: 42, url: "https://example.com/page" },
        documentInfo,
      },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      await act(async () =>
        view.container.querySelector(".kt-popup-translate-button").click()
      );
      expect(mockSendTabMsg).toHaveBeenCalledTimes(1);
      expect(mockSendTabMsg).toHaveBeenCalledWith(
        MSG_TRANS_TOGGLE,
        { enabled: true },
        undefined,
        42,
        undefined,
        documentInfo.token
      );
      expect(
        view.container
          .querySelector(".kt-popup-translate-button")
          .getAttribute("aria-pressed")
      ).toBe("false");
      expect(view.container.textContent).toContain("rule_toggle_failed");
    } finally {
      view.cleanup();
    }
  });

  test("confirms a routed broadcast through the same captured document", async () => {
    const documentInfo = { token: "captured-document", frameId: 7 };
    mockSendTabMsg.mockResolvedValue({
      rule: { transOpen: "true" },
      setting: {},
      document: documentInfo,
    });
    const view = renderPopupCont(
      {
        rule: { transOpen: "false" },
        targetTab: { id: 42, url: "https://example.com/page" },
        documentInfo,
        isTopFrame: false,
      },
      { statefulRule: true }
    );
    try {
      await flushEffects();
      await act(async () =>
        view.container.querySelector(".kt-popup-translate-button").click()
      );
      expect(mockSendTabMsg).toHaveBeenNthCalledWith(
        1,
        MSG_TRANS_TOGGLE,
        { enabled: true },
        undefined,
        42,
        undefined,
        documentInfo.token
      );
      expect(mockSendTabMsg).toHaveBeenNthCalledWith(
        2,
        MSG_TRANS_GETRULE,
        undefined,
        { frameId: 7 },
        42,
        documentInfo.token
      );
      expect(
        view.container
          .querySelector(".kt-popup-translate-button")
          .getAttribute("aria-pressed")
      ).toBe("true");
      expect(view.container.querySelector('[role="alert"]')).toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test.each([false, true])(
    "checks receiver availability after a closed reply channel without confirming the action: %s",
    async (receiverAvailable) => {
      const documentInfo = { token: "captured-document", frameId: 7 };
      const onPageUnavailable = jest.fn();
      mockSendTabMsg
        .mockRejectedValueOnce(new Error("The message channel closed"))
        .mockResolvedValue(
          receiverAvailable
            ? {
                rule: { transOpen: "true" },
                setting: {},
                document: documentInfo,
              }
            : undefined
        );
      const view = renderPopupCont(
        {
          rule: { transOpen: "false" },
          targetTab: { id: 42, url: "https://example.com/page" },
          documentInfo,
          onPageUnavailable,
        },
        { statefulRule: true }
      );
      try {
        await flushEffects();
        await act(async () =>
          view.container.querySelector(".kt-popup-translate-button").click()
        );
        expect(mockSendTabMsg).toHaveBeenCalledTimes(2);
        expect(onPageUnavailable).toHaveBeenCalledTimes(
          receiverAvailable ? 0 : 1
        );
        expect(
          view.container
            .querySelector(".kt-popup-translate-button")
            .getAttribute("aria-pressed")
        ).toBe("false");
        expect(view.container.textContent).toContain("rule_toggle_failed");
      } finally {
        view.cleanup();
      }
    }
  );

  test.each(["save", "blacklist"])(
    "preserves the selected scope for %s after the same page finishes loading",
    async (action) => {
      const targetTab = {
        id: 42,
        url: "https://example.com/page",
        status: "loading",
      };
      const view = renderPopupCont({ targetTab });
      try {
        await flushEffects();
        await selectScope(view.container, "*.example.com");
        view.rerender({ targetTab: { ...targetTab, status: "complete" } });
        await flushEffects();
        expect(
          view.container.querySelector(".kt-popup-pattern-button").textContent
        ).toContain("*.example.com");
        const button =
          action === "save"
            ? view.container.querySelector(".kt-popup-save-button")
            : [...view.container.querySelectorAll("button")].find((candidate) =>
                candidate.textContent.includes("popup_disable_site")
              );
        await act(async () => button.click());
        expect(saveRule).toHaveBeenCalledTimes(action === "save" ? 1 : 0);
        const pattern =
          action === "save"
            ? saveRule.mock.calls[0][0].pattern
            : mockUpdateSetting.mock.calls[0][0]({ blacklist: "" }).blacklist;
        expect(pattern).toBe("*.example.com");
      } finally {
        view.cleanup();
      }
    }
  );

  test("keeps child-frame translation controls without top-frame tools", async () => {
    const view = renderPopupCont({
      isTopFrame: false,
      capabilities: {
        pageTranslation: true,
        selectionTranslation: true,
        hoverTranslation: true,
        inputTranslation: false,
        ruleEditor: false,
      },
    });
    await flushEffects();

    expect(
      view.container.querySelector(".kt-popup-translate-button").disabled
    ).toBe(false);
    expect(
      view.container.querySelector(".kt-popup-settings-grid")
    ).not.toBeNull();
    expect(view.container.textContent).not.toContain("rule_editor_open");
    view.cleanup();
  });

  test("keeps cache clearing available when a PDF receiver cannot translate the page", async () => {
    const view = renderPopupCont({
      capabilities: {
        pageTranslation: false,
        selectionTranslation: true,
        hoverTranslation: false,
        inputTranslation: false,
        ruleEditor: false,
      },
    });
    try {
      await flushEffects();
      const mainAction = view.container.querySelector(
        ".kt-popup-translate-button"
      );
      expect(mainAction.disabled).toBe(true);
      expect(mainAction.getAttribute("aria-pressed")).toBe("false");
      expect(
        view.container
          .querySelector(".kt-popup-language-row")
          .getAttribute("aria-disabled")
      ).toBe("true");
      expect(
        view.container.querySelector(".kt-popup-style-select").disabled
      ).toBe(true);
      expect(
        view.container.querySelector(".kt-popup-editor-button")
      ).toBeNull();
      expect(
        view.container.querySelector(".kt-popup-cache-button").disabled
      ).toBe(false);
      act(() => mainAction.click());
      expect(mockSendTabMsg).not.toHaveBeenCalled();
      expect(view.container.querySelector(".kt-popup-disclosure")).toBeNull();
    } finally {
      view.cleanup();
    }
  });

  test.each(["service", "style", "languages"])(
    "restores the previous %s when the page has no receiver",
    async (control) => {
      const view = renderPopupCont(
        {
          rule: { apiSlug: "deepl", fromLang: "en", toLang: "fr" },
        },
        { statefulRule: true }
      );
      await flushEffects();
      if (control === "style") openStyleMenu(view.container);
      const clickTarget =
        control === "service"
          ? view.container.querySelector(".kt-popup-service")
          : control === "style"
            ? styleChoices().find((choice) =>
                choice.textContent.includes("Style 0")
              )
            : view.container.querySelector(".kt-popup-swap");

      await act(async () => clickTarget.click());
      await flushEffects();

      expect(
        view.container.querySelector('.kt-popup-service[aria-checked="true"]')
      ).toBeNull();
      // 入口预览-only：失败回退后的选中样式经菜单 aria-selected 核证
      if (control === "style") {
        openStyleMenu(view.container);
        expect(
          styleChoices().find(
            (item) => item.getAttribute("aria-selected") === "true"
          ).textContent
        ).toContain("Style 6");
      }
      expect(languageValues(view.container)).toEqual(["en", "fr"]);
      expect(view.container.textContent).toContain("popup_action_failed");
      view.cleanup();
    }
  );

  test("keeps the popup open when the rule editor has no receiver", async () => {
    const closeWindow = jest
      .spyOn(window, "close")
      .mockImplementation(() => {});
    const view = renderPopupCont();
    try {
      await flushEffects();
      await act(async () =>
        view.container.querySelector(".kt-popup-editor-button").click()
      );
      expect(closeWindow).not.toHaveBeenCalled();
      expect(
        view.container
          .querySelector(".kt-popup-editor-button")
          .getAttribute("data-error")
      ).toBe("true");
    } finally {
      view.cleanup();
      closeWindow.mockRestore();
    }
  });

  test("ignores an old missing receiver after a newer language change succeeds", async () => {
    let finishOldAction;
    mockSendTabMsg.mockReturnValueOnce(
      new Promise((resolve) => {
        finishOldAction = resolve;
      })
    );
    mockSendTopFrameMsg
      .mockResolvedValueOnce({
        rule: { fromLang: "en", toLang: "fr" },
        setting: {},
      })
      .mockResolvedValue(undefined);
    const onPageUnavailable = jest.fn();
    const view = renderPopupCont(
      {
        rule: { fromLang: "en", toLang: "fr" },
        onPageUnavailable,
      },
      { statefulRule: true }
    );
    await flushEffects();

    act(() => view.container.querySelector(".kt-popup-swap").click());
    await act(async () =>
      view.container.querySelector(".kt-popup-swap").click()
    );
    await act(async () => finishOldAction());
    await flushEffects();

    expect(languageValues(view.container)).toEqual(["en", "fr"]);
    expect(onPageUnavailable).not.toHaveBeenCalled();
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    view.cleanup();
  });

  test("restores only the failed service while preserving a concurrent style change", async () => {
    let failService;
    mockSendTabMsg.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        failService = reject;
      })
    );
    mockSendTopFrameMsg.mockResolvedValue({
      rule: { apiSlug: "google", textStyle: "style_0" },
      setting: {},
    });
    const view = renderPopupCont(
      {
        setting: {
          transApis: ["google", "deepl"].map((apiSlug) => ({
            apiType: "Google",
            apiSlug,
            apiName: apiSlug,
          })),
        },
      },
      { statefulRule: true }
    );
    await flushEffects();

    act(() => view.container.querySelectorAll(".kt-popup-service")[1].click());
    await selectStyle(view.container, "Style 0");
    await act(async () => failService(new Error("Page action rejected")));

    expect(
      view.container.querySelector('.kt-popup-service[aria-checked="true"]')
        .textContent
    ).toContain("google");
    // 入口预览-only：并发样式改动（style_0）经菜单 aria-selected 核证
    openStyleMenu(view.container);
    expect(
      styleChoices().find(
        (item) => item.getAttribute("aria-selected") === "true"
      ).textContent
    ).toContain("Style 0");
    expect(view.container.textContent).toContain("popup_action_failed");
    view.cleanup();
  });

  test("adopts an older confirmed change after a newer request was rejected", async () => {
    let finishFirstAction;
    const processActions = jest
      .fn()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishFirstAction = resolve;
        })
      )
      .mockRejectedValueOnce(new Error("Newer request rejected"));
    const view = renderPopupCont(
      {
        rule: { fromLang: "en", toLang: "fr" },
        processActions,
      },
      { statefulRule: true }
    );
    await flushEffects();
    act(() => view.container.querySelector(".kt-popup-swap").click());
    await act(async () =>
      view.container.querySelector(".kt-popup-swap").click()
    );
    await act(async () =>
      finishFirstAction({
        rule: { fromLang: "fr", toLang: "en" },
      })
    );

    expect(languageValues(view.container)).toEqual(["fr", "en"]);
    view.cleanup();
  });
});

describe("getVisibleServices", () => {
  const services = [
    { key: "builtin", name: "BuiltinAI" },
    { key: "google", name: "Google" },
    { key: "microsoft", name: "Microsoft" },
    { key: "deepl", name: "DeepL" },
  ];

  test("shows three services while preserving an active service outside the first three", () => {
    expect(getVisibleServices(services, "deepl", false)).toEqual([
      services[0],
      services[1],
      services[3],
    ]);
  });

  test("shows every service after expanding more", () => {
    expect(getVisibleServices(services, "microsoft", true)).toEqual(services);
  });

  test("falls back to the first three services when the active key is stale", () => {
    expect(getVisibleServices(services, "missing", false)).toEqual(
      services.slice(0, 3)
    );
  });
});
