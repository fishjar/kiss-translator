import fs from "fs";
import path from "path";
import { parseSync } from "@babel/core";
import { LOCAL_AI_I18N } from "./locales/localAi";
import { LITE_I18N } from "./locales/lite";
import { FILE_TRANSLATE_I18N } from "./locales/fileTranslate";
import { RULE_EDITOR_I18N } from "./i18n.ruleEditor";
import { SUBTITLE_PLAYGROUND_I18N } from "./locales/subtitlePlayground";
import { TERMINOLOGY_PLAYGROUND_I18N } from "./locales/terminologyPlayground";
import { CUSTOM_API_HELP_I18N } from "./locales/customApiHelp";
import { I18N, UI_LANGS, newI18n } from "./i18n";
import { AR_I18N } from "./i18n.ar";
import { RU_I18N } from "./i18n.ru";
import { TEXTAREA_GRIP_STYLE_KEYS } from "./textareaGripStyles";

test("covers every supported locale for every registered label", () => {
  const locales = UI_LANGS.map(([locale]) => locale);
  const missing = Object.entries(I18N).flatMap(([key, translations]) =>
    locales
      .filter((locale) => !translations[locale])
      .map((locale) => `${key}:${locale}`)
  );

  expect(missing).toEqual([]);
});

test("ships every extension message in every public locale", () => {
  const directory = path.resolve(__dirname, "../../public/_locales");
  const english = JSON.parse(
    fs.readFileSync(path.join(directory, "en/messages.json"), "utf8")
  );
  const missing = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const messages = JSON.parse(
      fs.readFileSync(path.join(directory, entry.name, "messages.json"), "utf8")
    );
    for (const key of Object.keys(english)) {
      if (!messages[key]?.message?.trim()) missing.push(`${entry.name}:${key}`);
    }
  }
  expect(missing).toEqual([]);
});

// i18n.js 以 `I18N[key].ru = RU_I18N[key] ?? I18N[key].en` 英文兜底填充
// ru（i18n.js 合并段），上述全语言遍历断言对 ru 缺键恒绿——RU_I18N 的
// 键完整性必须单独对账。本断言锁定 textarea 拉伸手柄功能域 18 键：任一
// 键在 RU_I18N 缺失或为空即红（俄语用户静默回退英文文案的回归守护）。
test("ships every textarea grip label as a native Russian translation", () => {
  // grip_style_* 键从单一事实源 TEXTAREA_GRIP_STYLE_KEYS（config 层手写
  // 清单，与组件内 GRIP_SVGS 注册表的有序恒等由 TextareaResizeGrip.test.js
  // 的双向对账用例锁定）派生：清单键为连字符形态，i18n 键为下划线形态，
  // 派生时以 replace(/-/g, "_") 归一——新增样式须先更新清单方能进入本守护；
  // 4 个功能键与样式清单无关联，保留字面量。
  const gripKeys = [
    "field_resize_height",
    "field_resize_unlock_hint",
    "settings_textarea_grip_style",
    "settings_textarea_grip_style_desc",
    ...TEXTAREA_GRIP_STYLE_KEYS.map(
      (key) => `grip_style_${key.replace(/-/g, "_")}`
    ),
  ];
  const missing = gripKeys.filter(
    (key) =>
      !Object.prototype.hasOwnProperty.call(RU_I18N, key) || !RU_I18N[key]
  );
  expect(missing).toEqual([]);
});

test("provides distinct popup loading and domain status labels", () => {
  expect(I18N.popup_loading.en).toBe("Loading…");
  expect(I18N.popup_loading.en).not.toBe(I18N.popup_translating.en);
  expect(I18N.popup_domain_allowed.en).toBe("Not blocked");
  expect(I18N.popup_domain_allowed.en).not.toBe(I18N.popup_domain_active.en);
  expect(I18N.popup_more_services.en).toBe("More translation services");
});

test("registers the stop_speaking label for TTS playing states", () => {
  // i18n.js 合并段会把 RU_I18N[key] 回填为 I18N[key].ru，AR_I18N 同理回填 ar，故期望对象含 ru 与 ar。
  expect(I18N.stop_speaking).toEqual({
    zh: "停止朗读",
    en: "Stop",
    zh_TW: "停止朗讀",
    ja: "読み上げを停止",
    ko: "읽기 중지",
    tr: "Okumayı durdur",
    vi: "Dừng đọc",
    ru: "Остановить чтение",
    ar: "إيقاف",
  });
  expect(RU_I18N.stop_speaking).toBe("Остановить чтение");
});

test("integrates Russian translations with M3 labels and product identity", () => {
  expect(UI_LANGS.map(([locale]) => locale)).toContain("ru");
  expect(I18N.app_name.ru).toBe("KISS Translator");
  expect(I18N.translate.ru).toBe("Перевести");
  expect(I18N.discard_api_changes_confirm.ru).toBe(
    I18N.discard_api_changes_confirm.en
  );
});

test("provides default text when key is not found", () => {
  const i18n = newI18n("en");
  expect(i18n("nonexistent_key")).toBe("nonexistent_key");
  expect(i18n("nonexistent_key", "Fallback")).toBe("Fallback");
  expect(i18n("nonexistent_key", "")).toBe("");
  expect(i18n("app_name")).not.toBe("app_name");
});

test("registers image recognition labels without loading file translation locales", () => {
  const keys = [
    "image_screenshot_translate",
    "image_recognition_service",
    "image_setting_recognition_service",
    "recognition_service_select",
    "recognition_with_coordinates",
    "recognition_text_only",
    "api_unavailable_here",
  ];
  for (const [locale] of UI_LANGS) {
    const i18n = newI18n(locale);
    for (const key of keys) {
      expect(i18n(key, "MISSING")).not.toBe("MISSING");
    }
  }
});

test("all static UI translation keys are registered, including calls with a fallback", () => {
  const dictionary = {
    ...I18N,
    ...LITE_I18N,
    ...LOCAL_AI_I18N,
    ...FILE_TRANSLATE_I18N,
    ...RULE_EDITOR_I18N,
    ...SUBTITLE_PLAYGROUND_I18N,
    ...TERMINOLOGY_PLAYGROUND_I18N,
    ...CUSTOM_API_HELP_I18N,
  };
  const missing = [];
  const duplicateLocaleKeys = [];
  const visit = (node, file) => {
    if (!node || typeof node !== "object") return;
    if (
      node.type === "ObjectExpression" &&
      file.includes(`${path.sep}locales${path.sep}`)
    ) {
      const keys = node.properties
        .filter(
          (property) => property.type === "ObjectProperty" && !property.computed
        )
        .map((property) => property.key.name || property.key.value);
      keys.forEach((key, index) => {
        if (keys.indexOf(key) !== index)
          duplicateLocaleKeys.push(`${file}:${key}`);
      });
    }
    if (
      node.type === "CallExpression" &&
      node.callee?.name === "i18n" &&
      node.arguments[0]?.type === "StringLiteral" &&
      !dictionary[node.arguments[0].value]
    ) {
      missing.push(file + ":" + node.arguments[0].value);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((item) => visit(item, file));
      else if (value && typeof value === "object") visit(value, file);
    }
  };
  const scan = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) scan(file);
      else if (file.endsWith(".js") && !file.includes(".test.")) {
        visit(
          parseSync(fs.readFileSync(file, "utf8"), {
            babelrc: false,
            configFile: false,
            parserOpts: { plugins: ["jsx"] },
          }),
          file
        );
      }
    }
  };
  scan(path.resolve(__dirname, ".."));
  expect(missing).toEqual([]);
  expect(duplicateLocaleKeys).toEqual([]);
});

// 划词弹窗头部消歧后的文案锁：跟随菜单项与设置项 follow_selection
// （zh「翻译框跟随选中文本」）同源命名；「固定弹窗」副注改为「失焦不隐藏」。
// RU_I18N 是 i18n.js 之外的独立覆盖层（i18n.js 合并段按 RU_I18N[key] ?? en
// 兜底），上述全语言遍历对 ru 覆盖层缺键恒绿，故两键在此单独锁定。
test("disambiguates the panel pin and follow-selection labels", () => {
  expect(I18N.btn_tip_follow_selection.zh).toBe("跟随选中文本");
  expect(I18N.btn_tip_follow_selection.en).toBe("Follow selected text");
  expect(I18N.btn_tip_click_away.zh).toBe("固定弹窗（失焦不隐藏）");
  expect(I18N.btn_tip_click_away.en).toBe(
    "Pin panel (stay visible on focus loss)"
  );
  expect(RU_I18N.btn_tip_follow_selection).toBe(
    "Следовать за выделенным текстом"
  );
  expect(RU_I18N.btn_tip_click_away).toBe(
    "Закрепить панель (не скрывается при потере фокуса)"
  );
});

test("ships native Russian and Arabic translations for sync status labels", () => {
  const syncStatusKeys = Object.keys(I18N).filter((key) =>
    key.startsWith("sync_status_")
  );
  expect(syncStatusKeys.length).toBeGreaterThan(20);
  const fallbackRu = syncStatusKeys.filter(
    (key) => !I18N[key].ru || I18N[key].ru === I18N[key].en
  );
  const fallbackAr = syncStatusKeys.filter(
    (key) => !I18N[key].ar || I18N[key].ar === I18N[key].en
  );
  expect(fallbackRu).toEqual([]);
  expect(fallbackAr).toEqual([]);
});

test("ships native Arabic, Russian, and full locale parity for subtitle vocabulary labels", () => {
  const keys = [
    "favorite_word_examples",
    "subtitle_example",
    "vocabulary_empty_tip",
    "subtitle_phrase_invalid_hint",
  ];
  const locales = UI_LANGS.map(([locale]) => locale);
  const missing = [];
  for (const key of keys) {
    for (const locale of locales) {
      if (!I18N[key]?.[locale]?.trim()) {
        missing.push(`${key}:${locale}`);
      }
    }
    expect(AR_I18N[key]?.trim()).toBeTruthy();
    expect(AR_I18N[key]).not.toBe(I18N[key]?.en);
    expect(I18N[key]?.ru?.trim()).toBeTruthy();
    expect(I18N[key]?.ru).not.toBe(I18N[key]?.en);
  }
  expect(missing).toEqual([]);
});
