const labels = {
  popup_text_request_failed: [
    "请求失败（{status}）",
    "Request failed ({status})",
    "請求失敗（{status}）",
  ],
  popup_text_auth_failed: [
    "请在设置中检查 API Key",
    "Check the API key in settings",
    "請在設定中檢查 API Key",
  ],
  popup_text_failed: [
    "翻译失败，请重试",
    "Translation failed. Please try again.",
    "翻譯失敗，請重試",
  ],
  popup_text_retry: ["重试", "Retry", "重試"],
  popup_text_auto_badge: ["自动", "Auto", "自動"],
  popup_text_source_placeholder: [
    "输入要翻译的文本",
    "Enter text to translate",
    "輸入要翻譯的文字",
  ],
  popup_text_clear: ["清空原文", "Clear source text", "清空原文"],
  popup_text_reload: ["重新翻译", "Translate again", "重新翻譯"],
  popup_text_split_label: [
    "调整原文和译文高度",
    "Adjust source and translation heights",
    "調整原文和譯文高度",
  ],
  popup_text_split_hint: [
    "拖动调整高度，双击恢复；方向键调整",
    "Drag to resize, double-click to reset; use arrow keys to adjust",
    "拖曳調整高度，連按兩下恢復；方向鍵調整",
  ],
  popup_text_service_menu: [
    "翻译服务 · 可多选，结果上下平铺",
    "Translation services · Select multiple to stack results",
    "翻譯服務 · 可多選，結果上下排列",
  ],
  popup_text_service_count: [
    "{count} 个服务",
    "{count} services",
    "{count} 個服務",
  ],
  popup_text_select_service: [
    "选择翻译服务",
    "Choose translation services",
    "選擇翻譯服務",
  ],
  popup_text_no_services: [
    "请选择翻译服务以查看译文",
    "Select a translation service to see results",
    "請選擇翻譯服務以查看譯文",
  ],
  popup_text_result_empty: [
    "译文将在这里显示",
    "Translation will appear here.",
    "譯文將在這裡顯示",
  ],
  popup_no_services: [
    "未启用翻译服务",
    "No translation services enabled",
    "未啟用翻譯服務",
  ],
  popup_auto_detect: ["自动检测", "Auto detect", "自動偵測"],
  popup_global_features: ["全局功能", "Global features", "全域功能"],
  popup_global_feature_scope: [
    "{feature}：对所有网站生效",
    "{feature}: applies to all websites",
    "{feature}：對所有網站生效",
  ],
  popup_global_features_hint: ["全局功能", "Global features", "全域功能"],
  popup_global_toggle_failed: ["失败", "Failed", "失敗"],
  popup_hover_translation: ["悬停翻译", "Hover translation", "懸停翻譯"],
  popup_restore_site: ["恢复启用", "Enable again", "恢復啟用"],
  popup_restore_scope_hint: [
    "从黑名单移除 {domain}",
    "Remove {domain} from the blacklist",
    "從黑名單移除 {domain}",
  ],
  popup_show_original: ["显示原文", "Show original", "顯示原文"],
  popup_translated: ["已翻译", "Translated", "已翻譯"],
  popup_match_scope: ["匹配范围", "Match scope", "符合範圍"],
  popup_match_scope_hint: [
    "规则与黑名单的匹配范围",
    "Rule and blacklist match scope",
    "規則與黑名單的符合範圍",
  ],
  popup_scope_exact: ["仅此域名", "This domain only", "僅此網域"],
  popup_scope_subdomains: [
    "包含所有子域名",
    "Include subdomains",
    "包含所有子網域",
  ],
  popup_site_disabled: [
    "已在此网站停用",
    "Disabled on this site",
    "已在此網站停用",
  ],
  popup_display_mode: ["显示方式", "Display mode", "顯示方式"],
  popup_bilingual: ["双语对照", "Bilingual", "雙語對照"],
  popup_translation_only: ["仅译文", "Translation only", "僅譯文"],
  popup_style: ["样式", "Style", "樣式"],
  site_auto_exceptions: [
    "站点自动翻译例外",
    "Site auto-translation exceptions",
    "網站自動翻譯例外",
  ],
  site_auto_restore_inheritance: [
    "恢复继承",
    "Restore inheritance",
    "恢復繼承",
  ],
  popup_site_auto: ["本站自动翻译", "Auto-translate this site", "本站自動翻譯"],
  popup_site_auto_hint: [
    "立即翻译或恢复原文，仅记住当前域名和端口的设置",
    "Translate or restore this page now and remember the setting for this host and port only.",
    "立即翻譯或還原原文，僅記住目前網域和連接埠的設定",
  ],
  popup_save_site: ["保存到本站", "Save for this site", "儲存至本站"],
  popup_save_changes: [
    "保存 {count} 项修改",
    "Save {count} changes",
    "儲存 {count} 項修改",
  ],
  popup_saving: ["保存中…", "Saving…", "儲存中…"],
  popup_saved: ["已保存", "Saved", "已儲存"],
  popup_save_failed: [
    "保存失败 · 重试",
    "Save failed · Retry",
    "儲存失敗 · 重試",
  ],
  popup_save_site_hint: [
    "把当前语言、服务、样式和页面选项保存为 {domain} 的规则",
    "Save languages, service, style and page options for {domain}",
    "將目前語言、服務、樣式和頁面選項儲存為 {domain} 的規則",
  ],
  popup_save_changes_hint: [
    "将保存到 {domain}：{fields}",
    "Save for {domain}: {fields}",
    "將儲存至 {domain}：{fields}",
  ],
  popup_list_separator: ["、", ", ", "、"],
  popup_edit_rule: ["编辑网站规则", "Edit site rule", "編輯網站規則"],
  popup_editor_opening: [
    "正在页面中打开…",
    "Opening in page…",
    "正在頁面中開啟…",
  ],
  popup_editor_failed: [
    "打开失败 · 重试",
    "Open failed · Retry",
    "開啟失敗 · 重試",
  ],
  popup_disable_site: ["在此网站停用", "Disable on this site", "在此網站停用"],
  popup_cache_cleared: ["已清除", "Cleared", "已清除"],
  popup_cache_failed: ["清除失败", "Clear failed", "清除失敗"],
  area_select_translate: [
    "框选区域翻译",
    "Area select translate",
    "框選區域翻譯",
  ],
  popup_area_select_hint: [
    "像截图一样框选网页局部进行双语翻译",
    "Select a region on the webpage for bilingual translation",
    "像截圖一樣框選網頁局部進行雙語翻譯",
  ],
  area_select_hint_hover: [
    "拖拽框选网页区域或点击高亮块 · 双击直接翻译 · 右键 / Esc 取消",
    "Drag to select a webpage region or click a highlighted block · Double-click to translate · Right-click / Esc to cancel",
    "拖曳框選網頁區域或點擊高亮區塊 · 雙擊直接翻譯 · 右鍵 / Esc 取消",
  ],
  area_select_hint_selected: [
    "已命中 {total} 个段落（未译 {untranslated} · 已译 {translated}）· Enter / 双击确认",
    "Matched {total} paragraphs ({untranslated} untranslated · {translated} translated) · Enter / Double-click to confirm",
    "已命中 {total} 個段落（未譯 {untranslated} · 已譯 {translated}）· Enter / 雙擊確認",
  ],
  area_select_hint_empty: [
    "当前选区未命中可翻译文本，可拖动选框调整范围",
    "No translatable text in selection. Drag handles or edges to adjust.",
    "目前選區未命中可翻譯文字，可拖動選框調整範圍",
  ],
  area_select_no_api: [
    "请先启用至少一个翻译服务",
    "Enable at least one translation service first",
    "請先啟用至少一個翻譯服務",
  ],
  area_select_bilingual: ["双语翻译", "Bilingual translate", "雙語翻譯"],
  area_select_action_translate: ["翻译区域", "Translate area", "翻譯區域"],
  area_select_retranslate: ["重新翻译", "Retranslate", "重新翻譯"],
  area_select_restore: ["还原原文", "Restore original", "還原原文"],
  area_select_reselect: ["重选", "Reselect", "重選"],
};

// Provide English fallbacks for languages without popup-specific translations.
export const POPUP_I18N = Object.fromEntries(
  Object.entries(labels).map(([key, [zh, en, zh_TW]]) => [
    key,
    { zh, en, zh_TW, ja: en, ko: en, tr: en, vi: en, ru: en },
  ])
);
