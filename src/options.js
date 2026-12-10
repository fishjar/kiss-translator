import React from "react";
import ReactDOM from "react-dom/client";
import Options from "./views/Options";
import { registerI18n } from "./config/i18n";
import { RULE_EDITOR_I18N } from "./config/i18n.ruleEditor";
import { SUBTITLE_PLAYGROUND_I18N } from "./config/locales/subtitlePlayground";
import { TERMINOLOGY_PLAYGROUND_I18N } from "./config/locales/terminologyPlayground";
import { FILE_TRANSLATE_I18N } from "./config/locales/fileTranslate";
import { CUSTOM_API_HELP_I18N } from "./config/locales/customApiHelp";

if (process.env.REACT_APP_NO_LOCAL_AI === "true") {
  document.title = `${process.env.REACT_APP_NAME || "KISS Translator"} Lite v${process.env.REACT_APP_VERSION}`;
  registerI18n({
    local_ai_title: { zh: "本地 AI", zh_TW: "本機 AI", en: "Local AI" },
    lite_local_ai_unavailable: {
      zh: "Lite 版不提供本地 AI。请安装完整版以使用本地 AI。",
      zh_TW: "Lite 版不提供本機 AI。請安裝完整版以使用本機 AI。",
      en: "Local AI is unavailable in the Lite edition. Install the full edition to use it.",
    },
    lite_view_downloads: {
      zh: "查看下载",
      zh_TW: "查看下載",
      en: "View downloads",
    },
  });
} else {
  registerI18n(require("./config/locales/localAi").LOCAL_AI_I18N);
}
registerI18n(RULE_EDITOR_I18N);
registerI18n(SUBTITLE_PLAYGROUND_I18N);
registerI18n(TERMINOLOGY_PLAYGROUND_I18N);
registerI18n(FILE_TRANSLATE_I18N);
registerI18n(CUSTOM_API_HELP_I18N);

// 标记当前上下文为 "options"，方便其他共享库得知当前处于设置选项页环境
globalThis.__KISS_CONTEXT__ = "options";

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <Options />
  </React.StrictMode>
);
