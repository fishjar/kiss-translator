import { terminologyWarningHandler } from "../libs/terminologyWarning";
import { loadTerminologySnapshot } from "../libs/terminologyStorage";
import { isMatch } from "../libs/utils.js";
import { availableApiForScene } from "../config/serviceSelection.js";
import { DEFAULT_SUBTITLE_SETTING } from "../config/setting.js";
import { STOKEY_SETTING } from "../config/storage.js";
import { logger } from "../libs/log.js";
import { injectJs, INJECTOR } from "../injectors/index.js";
import { saveEdit } from "../libs/storage.js";
import { setIconStyleSnapshot } from "../styles/iconStyleStore.js";

// Keep the player in the existing bundle but evaluate it only for matched pages.
function startYouTube(options) {
  const { YouTubeInitializer } = require("./YouTubeCaptionProvider.js");
  return YouTubeInitializer(options);
}

// 各视频平台对应的字幕初始化拦截器配置
// YouTube 桌面版与手机版（m.youtube.com）共用同一 provider：字幕数据层
// （timedtext 拦截/抓取）一致，播放器 DOM 差异在 provider/UI 层适配。
export const providers = [
  { pattern: "https://www.youtube.com", start: startYouTube },
  { pattern: "https://m.youtube.com", start: startYouTube },
];

/** Persist only the subtitle position against the latest stored settings. */
export function persistSubtitlePosition(positionRatio) {
  return saveEdit(STOKEY_SETTING, (currentSetting) => ({
    ...currentSetting,
    subtitleSetting: {
      ...(currentSetting.subtitleSetting || DEFAULT_SUBTITLE_SETTING),
      positionRatio,
    },
  }))
    .then(() => undefined)
    .catch((err) => {
      logger.child("subtitle").warn("save subtitle position failed", err);
    });
}

/**
 * 运行双语字幕翻译服务的主入口。
 * 该函数根据当前网页的 href URL，匹配已注册的视频服务提供商列表。
 * 如果匹配成功，则执行底层的 XHR 拦截脚本注入（用于劫持平台字幕数据请求，如 YouTube 的 timedtext 接口），
 * 接着获取用户的字幕/翻译配置，并初始化启动对应平台的字幕翻译渲染引擎。
 *
 * @param {object} params - 引导参数对象
 * @param {string} params.href - 当前浏览器网页的完整链接 (document.location.href)
 * @param {object} params.setting - 全局用户配置选项，包括 subtitleSetting 和 transApis
 */
export async function runSubtitle({ href, setting }) {
  try {
    // 独立入口快照同步：字幕菜单的字形档经共享 store 读取，入口初始化即写入
    setIconStyleSnapshot(setting.iconStyle);

    // 获取字幕配置，若无则使用默认字幕配置
    const subtitleSetting = setting.subtitleSetting || DEFAULT_SUBTITLE_SETTING;

    // 如果用户在设置中关闭了视频双语字幕翻译功能，则不执行任何后续操作，直接返回
    if (!subtitleSetting.enabled) {
      return;
    }

    // 根据当前网页 URL (href) 查找是否有匹配的字幕服务提供商（例如匹配 YouTube 网址）
    const provider = providers.find((item) => isMatch(href, item.pattern));
    if (provider) {
      // 1. 注入底层的劫持脚本 (INJECTOR.subtitle)
      // 该操作会在原生页面环境中动态注入一段 JS 脚本，用以劫持底层的 XHR (XMLHttpRequest) 请求。
      // 这对于拦截 YouTube 的 timedtext 异步字幕请求并将其回传给当前扩展至关重要。
      const id = "kiss-translator-inject-subtitle-js";
      injectJs(INJECTOR.subtitle, id);

      // 2. 获取当前字幕翻译所关联的翻译 API 配置 (apiSetting)
      const transApis = setting.transApis || [];
      const apiSetting = availableApiForScene(
        subtitleSetting,
        transApis,
        "translate"
      );

      if (!apiSetting) throw new Error("没有可用的字幕翻译接口");

      // 3. 启动特定平台的字幕翻译与渲染引擎 (如 YouTubeCaptionProvider)
      // 将整理好的字幕配置、翻译 API 配置、所有已启用的 API 列表以及 UI 界面语言传递给对应的 provider
      const segmentationApi = transApis.find(
        (api) => api.apiSlug === subtitleSetting.segSlug
      );
      const sources = [subtitleSetting, apiSetting, segmentationApi].filter(
        Boolean
      );
      const terminologyTables = sources.some(
        (source) => source.termsList?.length
      )
        ? await loadTerminologySnapshot(sources)
        : [];
      provider.start({
        terminologyTables,
        onTerminologyWarning: terminologyWarningHandler(setting.uiLang),
        ...subtitleSetting,
        apiSlug: apiSetting.apiSlug,
        apiSetting,
        transApis,
        prompts: setting.prompts,
        uiLang: setting.uiLang,
        translateVariants: setting.translateVariants ?? true,
        parseLatex: setting.parseLatex ?? false,
        onSubtitlePositionChange: persistSubtitlePosition,
      });
    }
  } catch (err) {
    logger.child("subtitle").error("start subtitle provider failed", err);
  }
}
