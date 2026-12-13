/* eslint-disable testing-library/no-container, testing-library/no-unnecessary-act */
import { act } from "react";
import { createRoot } from "react-dom/client";
import Rules from "./Rules";
import { AlertProvider } from "../../hooks/Alert";
import { SettingProvider } from "../../hooks/Setting";
import {
  DEFAULT_SETTING,
  DEFAULT_SYNC,
  STOKEY_SETTING,
  STOKEY_SYNC,
  STOKEY_RULES,
} from "../../config";
import { storage } from "../../libs/storage";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../apis", () => ({ apiFetch: jest.fn() }));
jest.mock("../../libs/client", () => ({
  isExt: false,
  isGm: false,
  isWeb: true,
}));
jest.mock("../../libs/browser", () => ({ isOptions: () => false }));
jest.mock("../../libs/gm", () => ({ getGmMethod: jest.fn() }));
jest.mock("../../libs/sync", () => ({
  syncData: jest.fn(),
  syncShareRules: jest.fn(),
}));
jest.mock("../../hooks/I18n", () => ({ useI18n: () => (key) => key }));
jest.mock("../../hooks/Confirm", () => ({ useConfirm: () => jest.fn() }));
jest.mock("../../hooks/Api", () => ({
  useApiList: () => ({
    enabledApis: [{ apiSlug: "Microsoft", apiName: "Microsoft" }],
  }),
}));
jest.mock("../../hooks/CustomStyles", () => ({
  useAllTextStyles: () => ({
    allTextStyles: [{ styleSlug: "style_none", styleName: "style_none" }],
  }),
}));
jest.mock("../../libs/log", () =>
  jest.requireActual("../../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      kissLog: jest.fn(),
      LogLevel: { INFO: { value: 1 } },
    }))()
  )
);

function changeField(container, name, value) {
  const input = container.querySelector(`[name="${name}"]`);
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function clickText(container, selector, text) {
  const element = Array.from(container.querySelectorAll(selector)).find(
    (item) => item.textContent === text
  );
  expect(element).toBeDefined();
  await act(async () => element.click());
}

function unloadIsBlocked() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

test.each([true, false])(
  "preserves a renamed editor until persistence settles (success: %s)",
  async (success) => {
    localStorage.clear();
    await storage.setObj(STOKEY_SETTING, {
      ...DEFAULT_SETTING,
      injectRules: false,
      subrulesList: [],
    });
    await storage.setObj(STOKEY_SYNC, DEFAULT_SYNC);
    await storage.setObj(STOKEY_RULES, [
      { pattern: "personal.example", enabled: true, rootsSelector: "article" },
      { pattern: "*", selector: "p", rootsSelector: "body" },
    ]);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let finishSave;
    let saveSpy;
    try {
      await act(async () => {
        root.render(
          <AlertProvider>
            <SettingProvider>
              <Rules />
            </SettingProvider>
          </AlertProvider>
        );
      });
      await clickText(container, '[role="tab"]', "personal_rules");
      await act(async () =>
        container.querySelector(".MuiAccordionSummary-root").click()
      );
      const patternField = container.querySelector('[name="pattern"]');
      changeField(container, "rootsSelector", "main");
      changeField(container, "pattern", "renamed.example");
      expect(unloadIsBlocked()).toBe(true);

      const persist = storage.saveEdit;
      saveSpy = jest.spyOn(storage, "saveEdit").mockImplementationOnce(
        (...args) =>
          new Promise((resolve, reject) => {
            finishSave = () => {
              if (success) resolve(persist(...args));
              else reject(new Error("Storage unavailable"));
            };
          })
      );
      await clickText(container, "button", "save");
      expect(container.querySelector('[name="pattern"]')).toBe(patternField);
      expect(patternField.value).toBe("renamed.example");
      expect(patternField.disabled).toBe(true);
      expect(unloadIsBlocked()).toBe(true);

      await act(async () => {
        finishSave();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(container.querySelector('[name="pattern"]')).toBe(patternField);
      expect(patternField.value).toBe("renamed.example");
      expect(patternField.disabled).toBe(false);
      expect(container.querySelector('[name="rootsSelector"]').value).toBe(
        "main"
      );
      expect(unloadIsBlocked()).toBe(!success);

      const settledPattern = (await storage.getObj(STOKEY_RULES))[0].pattern;
      expect(settledPattern).toBe(
        success ? "renamed.example" : "personal.example"
      );
      if (success) {
        // Reusing the old pattern must create a separate editor identity.
        await act(async () => {
          await storage.saveEdit(STOKEY_RULES, (previous) => [
            { pattern: "personal.example" },
            ...previous,
          ]);
        });
      } else {
        await clickText(container, "button", "save");
      }
      expect(container.querySelector('[name="pattern"]')).toBe(patternField);
      expect(patternField.value).toBe("renamed.example");
      expect(unloadIsBlocked()).toBe(false);
      expect(await storage.getObj(STOKEY_RULES)).toContainEqual(
        expect.objectContaining({
          pattern: "renamed.example",
          rootsSelector: "main",
        })
      );
    } finally {
      saveSpy?.mockRestore();
      act(() => root.unmount());
      container.remove();
      localStorage.clear();
    }
  },
  15000
);

test("clearing legacy rule hooks preserves retry button and other drafts on persistence failure, then updates only hook fields on retry", async () => {
  localStorage.clear();
  await storage.setObj(STOKEY_SETTING, {
    ...DEFAULT_SETTING,
    injectRules: false,
    subrulesList: [],
  });
  await storage.setObj(STOKEY_SYNC, DEFAULT_SYNC);
  await storage.setObj(STOKEY_RULES, [
    {
      pattern: "legacy.example",
      enabled: true,
      rootsSelector: "article",
      transStartHook: "args => args",
      transEndHook: "args => args",
      injectJs: "console.log('old')",
    },
    { pattern: "*", selector: "p", rootsSelector: "body" },
  ]);

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const saveSpy = jest
    .spyOn(storage, "saveEdit")
    .mockRejectedValueOnce(new Error("Storage unavailable"));

  try {
    await act(async () => {
      root.render(
        <AlertProvider>
          <SettingProvider>
            <Rules />
          </SettingProvider>
        </AlertProvider>
      );
    });
    await clickText(container, '[role="tab"]', "personal_rules");
    await act(async () =>
      container.querySelector(".MuiAccordionSummary-root").click()
    );

    // 修改其他字段作为未保存草稿
    changeField(container, "rootsSelector", "main");
    expect(
      Array.from(container.querySelectorAll("button")).find(
        (btn) => btn.textContent === "clear_legacy_hooks"
      )
    ).toBeDefined();

    // 首次点击失败：报错、按钮保留供一键重试、未保存草稿不丢失、存储仍保持旧 Hook
    await clickText(container, "button", "clear_legacy_hooks");
    expect(document.body.textContent).toContain("Storage unavailable");
    expect(
      Array.from(container.querySelectorAll("button")).find(
        (btn) => btn.textContent === "clear_legacy_hooks"
      )
    ).toBeDefined();
    expect(container.querySelector('[name="rootsSelector"]').value).toBe(
      "main"
    );
    expect((await storage.getObj(STOKEY_RULES))[0]).toEqual(
      expect.objectContaining({
        pattern: "legacy.example",
        rootsSelector: "article",
        transStartHook: "args => args",
      })
    );

    // 再次点击一键重试成功：仅清空 3 个 Hook 字段，未保存的 rootsSelector 草稿保留在表单中且不写入存储
    await clickText(container, "button", "clear_legacy_hooks");
    expect(
      Array.from(container.querySelectorAll("button")).find(
        (btn) => btn.textContent === "clear_legacy_hooks"
      )
    ).toBeUndefined();
    expect(container.querySelector('[name="rootsSelector"]').value).toBe(
      "main"
    );
    expect((await storage.getObj(STOKEY_RULES))[0]).toEqual(
      expect.objectContaining({
        pattern: "legacy.example",
        rootsSelector: "article",
        transStartHook: "",
        transEndHook: "",
        injectJs: "",
      })
    );
  } finally {
    saveSpy.mockRestore();
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
  }
}, 15000);

test("legacy_rule_hooks_disabled_notice only mentions blocking transStartHook across all locales", () => {
  const { I18N } = require("../../config/i18n");
  const entry = I18N.legacy_rule_hooks_disabled_notice;
  expect(entry).toBeDefined();
  for (const [, text] of Object.entries(entry)) {
    expect(text).toContain("transStartHook");
    expect(text).not.toContain("transEndHook");
    expect(text).not.toContain("injectJs");
  }
});
