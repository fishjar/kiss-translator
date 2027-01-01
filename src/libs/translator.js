import { terminologyWarningHandler } from "./terminologyWarning";
import {
  compileTerminology,
  terminologySourceList,
  EMPTY_TERMINOLOGY_TABLES,
} from "./terminology";
import { loadTerminologySnapshot } from "./terminologyStorage";
import { TouchParagraph, touchParent, isTouchExcluded } from "./touchParagraph";
import { isInBlacklist } from "./blacklist";
import {
  APP_LCNAME,
  GLOBLA_RULE,
  GLOBAL_KEY,
  DEFAULT_SETTING,
  // DEFAULT_MOUSEHOVER_KEY,
  OPT_STYLE_NONE,
  DEFAULT_MOUSE_HOVER_BUBBLE_STYLE,
  DEFAULT_MOUSE_HOVER_HOLD_DELAY,
  DEFAULT_MOUSE_HOVER_SETTING,
  OPT_HIGHLIGHT_WORDS_BEFORETRANS,
  OPT_HIGHLIGHT_WORDS_AFTERTRANS,
  OPT_HIGHLIGHT_WORDS_BOTH,
  OPT_MOUSE_HOVER_DISPLAY_BUBBLE,
  OPT_MOUSE_HOVER_HOLD_BUTTON_RIGHT,
  OPT_MOUSE_HOVER_TRANS_AREA,
  OPT_MOUSE_HOVER_TRANS_DISPLAY_BLOCK,
  OPT_MOUSE_HOVER_TRANS_DISPLAY_INLINE,
  OPT_MOUSE_HOVER_TRANS_PARAGRAPH,
  OPT_MOUSE_HOVER_TRANS_REGION,
  OPT_SPLIT_PARAGRAPH_PUNCTUATION,
  OPT_SPLIT_PARAGRAPH_DISABLE,
  OPT_SPLIT_PARAGRAPH_TEXTLENGTH,
  MSG_INJECT_CSS,
  MSG_UPDATE_ICON,
  EVENT_FAVORITE_WORD_CHANGE,
  OPT_DICT_BING,
  OPT_DICT_MAP,
  OPT_TRANS_GOOGLE_2,
  OPT_TRANS_BUILTINAI,
  newI18n,
} from "../config";
import { resolveApiPromptSettings } from "../config/prompt";
import {
  availableApiForScene,
  withScenePrompt,
} from "../config/serviceSelection";
import { supportsServiceFeature } from "../providers/features";
import { debounce, scheduleIdle, genEventName, parseAITerms } from "./utils";
import {
  parseTerms,
  buildTermsRegex,
  buildTermsMatcher,
  applyTermReplace,
} from "./terms";
import { escapeHTML, decodeHTMLLineBreaks } from "./html";
import {
  compilePlaceholderConfig,
  escapeRegex,
  resolvePlaceholderSettings,
} from "./placeholderConfig";
import { parseMathInText } from "./mathParse";
import { apiMicrosoftDict, apiTranslate, apiYoudaoDict } from "../apis";
import { logger } from "./log";
import {
  genTextClass,
  HIDDEN_ORIGINAL_ATTR,
  HIDDEN_ORIGINAL_SELECTOR,
} from "./style";
import { createLoadingSVG, createRetrySVG } from "./svg";
import { shortcutRegister } from "./shortcut";
import { tryDetectLang } from "./detect";
import { isSameTranslationLanguage } from "./language";
import { trustedTypesHelper } from "./trustedTypes";
import { injectJs, INJECTOR } from "../injectors";
import { injectInternalCss } from "./injector";
import { isExt } from "./client";
import { sendBgMsg } from "./msg";
import { getDocInfo } from "./docInfo";
import {
  isInNonContent,
  NON_CONTENT_SELECTOR,
  MATH_ACCESSIBILITY_COPY_CLASS,
  visitTranslationTargets,
  BLOCK_LAYOUT_TAGS,
  getNodeLayout,
  hasBlockLayout,
  isInlineHidden,
  isInInlineHidden,
  getInlineContentRole,
  getInlineVisibleText,
  getRenderedVisibleText,
  getOpenOrClosedShadowRoot,
  normalizeRenderedTextNode,
  cloneWithoutInlineHidden,
  getPreservedInlineAncestor,
} from "./translationTargets";
import { readNextPlainTextChunk } from "./plainTextChunk";
import { normalizeRuleApi } from "./apiSelection";
import { isSameStorageValue } from "./storageEquality";
import { KISS_UI_SELECTOR } from "./kissUi";
import {
  collectNodeVisualRects,
  doesNodeIntersectSelection,
} from "./areaSelectGeometry";

const PARAGRAPH_METADATA_SELECTOR = "script, style, template";
const EMPTY_TRANSLATION_WRAPPERS = Object.freeze([]);

// 判定“这次按住在翻译触发前就已经在移动”的最小位移 (CSS 像素)。
// 用于区分两种按住：一按下就开始移动（本意是拖拽/手势）与按住不动、
// 看到译文之后才移动（本意就是翻译）。取 3px 以排除像素级抖动噪声。
const MOUSE_HOLD_MOVING_FLOOR = 3;

// 自动启动在文档尚未 complete 时的最大等待上限 (ms)：优先等 window load 完成 SSR hydrate，
// 同时设置兜底超时，避免慢图片或第三方资源阻塞翻译启动。
const HYDRATION_WAIT_CAP_MS = 1500;

// Keep pre-scanning large documents where a cold scan can stall the first
// translation. Read a single bounded item instead of counting the whole DOM.
const MAX_DEFERRED_SCAN_ELEMENTS = 3000;

// 同一事件循环内单 wrapper 允许自动重挂 normalize() 清理文本的次数上限，
// 防止宿主 MutationObserver 在每次 childList 变更后反复调用 normalize() 形成死循环。
const MAX_NORMALIZE_RECOVERIES_PER_TICK = 4;

/**
 * @class Translator
 * @description 翻译核心逻辑封装
 */
// Only wrappers created by this runtime are trusted across instance recreation.
const touchTranslationOwners = new WeakMap();
const translatedLinkSources = new WeakMap();
const temporarySourceMoves = new WeakMap();
// 仅译文模式下就地隐藏的文本节点原文缓存（不移出父节点，防止 React/Vue/Next 报 NotFoundError）
const hiddenOriginalText = new WeakMap();
// 记录就地隐藏文本节点所属的译文 wrapper，供 normalize() 清理检测与原位重挂归属
const hiddenTextOwners = new WeakMap();
// 仅译文隐藏裸文本时挂载在 wrapper 内的空文本哨兵：
// 宿主调用 parent.normalize() 会连同该哨兵一并移除，而框架显式 removeChild 原文节点不会触碰它，
// 借此在隔离世界（content script）下也能准确区分 normalize() 清理与框架主动卸载。
const normalizeCanaries = new WeakMap();
const TRANSLATED_LINK_EVENTS = ["click", "auxclick", "contextmenu"];

function isCustomElement(node) {
  return node.localName?.includes("-") || node.hasAttribute?.("is");
}

function getLinkBranches(sourceLinks, host) {
  const branches = new Set();
  for (const link of sourceLinks) {
    let keepConnected = isCustomElement(host);
    for (let node = link; node && node !== host; node = node.parentElement) {
      keepConnected ||= isCustomElement(node);
      if (node.parentNode === host) {
        if (keepConnected) branches.add(node);
        break;
      }
    }
  }
  return branches;
}

function isPageScan(options) {
  return !options.touch && !("generation" in options);
}

function getRuntimeApiSettings(api) {
  if (!api) return api;
  const settings = { ...api };
  delete settings.apiName;
  delete settings.sortOrder;
  return settings;
}

function resolveTranslatorSceneApi(scene, apis) {
  const api = availableApiForScene(scene, apis);
  if (api && !api.isDisabled) {
    return api;
  }
  const apiSlug = scene?.apiSlug;
  if (!apiSlug) return undefined;
  // 若用户为当前场景显式选择了仍存在且未禁用的旧版脚本插件，保留该实例以便在执行入口
  // 抛出 LEGACY_SCRIPT_UNSUPPORTED 迁移错误，避免静默退出或自动改道至其他服务。
  return apis?.find(
    (item) =>
      item?.apiSlug === apiSlug &&
      !item.isDisabled &&
      item.provider?.implementation?.kind === "script"
  );
}

function hasFavoriteHighlights(mode) {
  return (
    mode === OPT_HIGHLIGHT_WORDS_BEFORETRANS ||
    mode === OPT_HIGHLIGHT_WORDS_AFTERTRANS ||
    mode === OPT_HIGHLIGHT_WORDS_BOTH
  );
}

export class Translator {
  // HTML 元素标签分类
  static TAGS = {
    // 强制换行标签
    BREAK_LINE: new Set(["BR", "WBR"]),
    BLOCK: BLOCK_LAYOUT_TAGS,
    // 需要被作为占位符替换以保持原文格式不被机器翻译破坏的复杂标签
    REPLACE: new Set([
      "ABBR",
      "CODE",
      "DFN",
      "IMG",
      "KBD",
      "OUTPUT",
      "RP",
      "RT",
      "SAMP",
      "SUB",
      "SUP",
      "SVG",
      "TIME",
      "VAR",
    ]),
    // 需要被包装翻译的行内样式或逻辑标签
    WARP: new Set([
      "A",
      "B",
      "BDO",
      "BDI",
      "BIG",
      "CITE",
      "DEL",
      "EM",
      "FONT",
      "I",
      "INS",
      "MARK",
      "Q",
      "RUBY",
      "S",
      "SMALL",
      "SPAN",
      "STRONG",
      "U",
    ]),
  };

  // 译文相关 CSS 类名配置
  static KISS_CLASS = {
    warpper: `${APP_LCNAME}-wrapper`,
    inner: `${APP_LCNAME}-inner`,
    term: `${APP_LCNAME}-term`,
    br: `${APP_LCNAME}-br`,
    space: `${APP_LCNAME}-space`,
    highlight: `${APP_LCNAME}-highlight`,
    retry: `${APP_LCNAME}-retry`,
    backup: `${APP_LCNAME}-backup`,
    original: `${APP_LCNAME}-original`,
    hoverBubble: `${APP_LCNAME}-hover-bubble`,
  };

  // 内置过滤与跳过翻译的正则表达式规则（URL、邮箱、路径、数字、日期、模板等）
  static BUILTIN_SKIP_PATTERNS = [
    // 1. URL (覆盖 http, https, ftp, file 协议)
    /^(?:(?:https?|ftp|file):\/\/|www\.)[^\s/$.?#].[^\s]*$/i,

    // 2. 邮箱地址
    /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/,

    // 3. 文件路径 (为 Unix 和 Windows 做了简化)
    /^(?:[a-zA-Z]:\\|\/|\\)(?:[\w\-. ]+\/|[\w\-. ]+\\)*[\w\-. ]*\.?[\w\-. ]*$/,

    // 4. UUID (通用唯一标识符)
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,

    // 5. 纯数字字符串 (整数, 浮点数, 包含常见分隔符)
    // 同时也处理单位 (如 px, %, em, rem 等) 和货币符号。
    /^[$\u00A2-\u00A5\u20A0-\u20CF]?\s?-?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d+)?\s?(?:px|%|em|rem|pt|vw|vh|deg|s|ms)?$/,

    // 6. 版本号 (例如 v1.2.3, 10.0.1)
    /^v?\d+(\.\d+){1,3}$/,

    // 7. ISO 8601 日期/时间格式
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/,

    // 8. 模板占位符 (例如 {{var}}, ${var}, __VAR__)
    /^({{[^}]+}}|\${[^}]+}|__\w+__|%\w+)$/,

    // 9. CSS 选择器 (简单的 class/ID) 和十六进制颜色值
    /^(?:\.|#)[\w-]+$|^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/,

    // 10. 用户名 (例如 @username, @user.name, @user-name)
    /^@[\w.-]+$/,

    // 11. HTML 实体
    /^&\w+;$/,

    // 12. 中括号包裹的序号 (例如 [1], [99])
    /^\[\d+\]$/,

    // 13. 简单时间格式 (例如 12:30, 9:45:30)
    /^\d{1,2}:\d{2}(:\d{2})?$/,

    // 14. 包含常见扩展名的文件名 (例如: document.pdf, image.jpeg)
    /^[^\s\\/:]+?\.[a-zA-Z0-9]{2,5}$/,
  ];

  static DEFAULT_OPTIONS = DEFAULT_SETTING; // 默认配置选项
  static DEFAULT_RULE = GLOBLA_RULE; // 默认匹配规则

  // 判断是否为普通的 DOM 元素节点
  static isElement(el) {
    return el instanceof Element;
  }

  // 判断是否为 DOM 元素节点或文档片段
  static isElementOrFragment(el) {
    return el instanceof Element || el instanceof DocumentFragment;
  }

  /**
   * 判断目标元素是否为块级（Block）节点
   * @param {Node} el - 待检测的 DOM 节点
   * @returns {boolean}
   */
  static isBlockNode(el) {
    if (!Translator.isElementOrFragment(el)) return false;
    return hasBlockLayout(el);
  }

  // 判断是否包含块级子元素
  static hasBlockNode(el) {
    if (!Translator.isElementOrFragment(el)) return false;
    for (const child of el.childNodes) {
      if (Translator.isBlockNode(child)) {
        return true;
      }
    }
    return false;
  }

  // 判断是否直接包含非空文本节点
  static hasTextNode(el) {
    if (!Translator.isElementOrFragment(el)) return false;
    for (let child = el.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === Node.TEXT_NODE && /\S/.test(child.nodeValue)) {
        return true;
      }
    }
    return false;
  }

  // 特殊字符转义
  static escapeRegex(str) {
    return escapeRegex(str);
  }

  // 内置忽略元素
  static KISS_IGNORE_SELECTOR = KISS_UI_SELECTOR;

  static BUILTIN_IGNORE_SELECTOR = `area, audio, br, canvas,
  data, datalist, embed, head, iframe, input, noscript, map,
  object, param, picture, progress,
  script, style, track, textarea, template,
  video, wbr, [contenteditable='true' i], [contenteditable=''],
  [contenteditable='plaintext-only' i], .monaco-editor, .CodeMirror,
  .cm-editor, .ace_editor`;

  #setting; // 设置选项
  #rule; // 规则
  #isInitialized = false; // 初始化状态
  #scanDeferred = false;
  #editorPaused = false;
  #isJsInjected = false; // 注入用户JS
  #isShadowRootJsInjected = false; //
  #mouseHoverEnabled = false; // 鼠标悬停翻译
  #enabled = false; // 全局默认状态
  #runId = 0; // 用于中止过期的异步请求
  #translationController = new AbortController();

  #transOnlyRevertTimer = null;
  #transOnlyRevertTarget = null;
  #transOnlyRevertEnabled = false;
  #hydrationCleanup = null;
  #boundTransOnlyMouseOver = null;
  #boundTransOnlyMouseOut = null;
  #termEntries = []; // 排序后的术语条目（parseTerms 输出，供 applyTermReplace 使用）
  #combinedTermsRegex; // 专业术语正则表达式
  #termMatcher = null; // 术语扫描 matcher（buildTermsMatcher 一次物化，热路径零编译）
  #combinedSkipsRegex; // 跳过文本正则表达式

  #placeholderCache = null; // 缓存正则对象
  #translationTagName = APP_LCNAME; // 翻译容器的标签名
  #eventName = ""; // 通信事件名称
  #boundTranslatedLinkActivation = (event) =>
    this.#handleTranslatedLinkActivation(event);
  #docInfo = {}; // 网页信息
  #terminologyWarning = null;
  #terminologyTables = [];
  #terminologyReady = false;
  #terminologyLoading = null;
  #requestTerminologySnapshots = new Map();
  #glossary = {}; // AI词典
  #blockSelectorInvalid = false; // 自定义块级选择器是否已确认无效
  #textClass = {}; // 译文样式class
  #textSheet = null; // CSSStyleSheet 实例（Firefox 内容脚本中不可用时为 null）
  #textStylesRaw = ""; // 原始 CSS 文本（Firefox adoptedStyleSheets 回退备用）
  #hasTextStyles = false; // 延迟注入标记：仅在需要渲染/初始化译文时才向 document.head 注入样式
  #useSheetFallback = false; // Firefox 跨作用域限制标记：adoptedStyleSheets 不可用时直接走内联 <style>
  #apisMap = new Map(); // 用于接口快速查找
  #favWords = []; // 收藏词汇
  // Replace the array on edits so cached regexes expire with their word lists.
  #favoriteWordRegexes = new WeakMap();
  #favoriteHighlightScopes = new Set(); // 已进入收藏词高亮流程的扫描单元
  #favoriteSourceGroups = new WeakMap(); // 高亮替换节点时同步翻译组持有的原文

  #observedNodes = new WeakSet(); // 存储所有被识别出的、可翻译的 DOM 节点单元
  #linkBoundaries = new WeakSet();
  #translationNodes = new WeakMap(); // 存储所有插入到页面的译文节点
  #viewNodes = new Set(); // 当前在可视范围内的单元
  #processedNodes = new WeakMap(); // 已处理（已执行翻译DOM操作）的单元
  #regionTranslatedNodes = new Set(); // 通过区域框选独立触发翻译的单元
  #rootNodes = new Set(); // 已监控的根节点
  #skipMoNodes = new WeakSet(); // 忽略变化的节点
  #ignoredMutationTargets = new WeakSet(); // 临时忽略扩展自身 DOM 调整产生的变化
  #normalizeRecoveryCounts = new WeakMap(); // 单轮事件循环内 normalize() 自动重挂计数
  #plainTextPreprocessingNodes = new Map();

  #removeKeydownHandler; // 快捷键清理函数
  #removeKeydownHandler2; // 备用快捷键清理函数
  #removeMouseHoldHandlers; // 按住鼠标按键触发方式的清理函数
  #touchController = null;
  #touchPending = new Map();

  get touchMode() {
    return this.#touchController?.mode || "off";
  }

  setTouchMode(mode, direction) {
    if (["left", "right"].includes(direction)) {
      this.#setting.mouseHoverSetting = {
        ...this.#setting.mouseHoverSetting,
        touchDirection: direction,
      };
    }
    for (const [node, token] of this.#touchPending) {
      token.cancelled = true;
      this.#cleanupDirectTranslations(node);
      this.#processedNodes.delete(node);
    }
    this.#touchPending.clear();
    if (!this.#touchController) {
      this.#touchController = new TouchParagraph({
        resolve: (origin) => this.#resolveTouchNode(origin),
        toggle: (node) => this.#toggleTouchNode(node),
        isOwned: (wrapper) => Boolean(this.#touchTranslationOwner(wrapper)),
        allowed: (node) => this.#isHoldTargetAllowed(node),
      });
    }
    const blocked = isInBlacklist(
      window.location.href,
      this.#setting.mouseHoverSetting?.blacklist
    );
    this.#touchController.setMode(
      blocked ? "off" : mode,
      this.#setting.mouseHoverSetting?.touchDirection || "right"
    );
    if (this.#touchController.mode !== "off") {
      if (!this.#isInitialized) {
        this.#init();
      } else if (this.#touchController.mode === "swipe") {
        // 按需收集已监控的段落，避免长期持有节点引用
        for (const root of this.#rootNodes) {
          if (!root.isConnected) continue;
          const walker = document.createTreeWalker(
            root,
            NodeFilter.SHOW_ELEMENT
          );
          for (let node = walker.currentNode; node; node = walker.nextNode()) {
            if (this.#observedNodes.has(node))
              this.#touchController.observe(node);
          }
        }
      }
      this.#touchController.flush();
    }
    return this.#touchController.mode;
  }

  #touchTranslationOwner(wrapper) {
    const owner = touchTranslationOwners.get(wrapper);
    return wrapper.isConnected && owner?.contains(wrapper) ? owner : null;
  }

  #resolveTouchNode(origin) {
    if (
      this.#editorPaused ||
      isTouchExcluded(origin, (wrapper) =>
        Boolean(this.#touchTranslationOwner(wrapper))
      )
    )
      return null;
    for (
      let node = origin;
      node && node !== document.body;
      node = touchParent(node)
    ) {
      const owner = this.#touchTranslationOwner(node);
      if (owner && this.#isHoldTargetAllowed(owner)) return owner;
      if (this.#observedNodes.has(node) && this.#isHoldTargetAllowed(node))
        return node;
    }
    return null;
  }

  #toggleTouchNode(node) {
    if (
      !node.isConnected ||
      isTouchExcluded(node) ||
      !this.#isHoldTargetAllowed(node) ||
      this.#touchPending.has(node)
    )
      return false;
    if (this.#processedNodes.has(node)) {
      this.#cleanupDirectTranslations(node);
      return true;
    }
    const token = { cancelled: false };
    this.#touchPending.set(node, token);
    const valid = () =>
      !token.cancelled && node.isConnected && !this.#editorPaused;
    this.#processNode(node, { blockDisplay: true, touch: true, valid }).finally(
      () => {
        if (this.#touchPending.get(node) === token)
          this.#touchPending.delete(node);
      }
    );
    return true;
  }

  #mouseHoldTimer = null; // 按住按键等待触发翻译的定时器
  #mouseHoldActive = false; // 是否处于按住状态
  #mouseHoldTriggered = false; // 本次按住是否已经触发过翻译
  #mouseHoldArmedButton = null; // 本次按住所用的鼠标按键（0 左键 / 2 右键），未按住时为 null
  #mouseHoldStartX = 0; // 按住时的起始 X 坐标
  #mouseHoldStartY = 0; // 按住时的起始 Y 坐标
  #mouseHoldDownTarget = null; // 按住按下时的事件目标（坐标定位失败时兜底）
  #boundMouseDownHandler = null; // 鼠标按键按下事件
  #boundMouseUpHandler = null; // 鼠标按键松开事件
  #boundMouseHoldMoveHandler = null; // 按住期间移动取消事件
  #boundMouseHoldClickHandler = null; // 按住翻译后拦截点击的事件
  #boundMouseHoldContextMenuHandler = null; // 右键按住的右键菜单事件
  #boundCancelMouseHold = null; // 取消按住状态的绑定函数
  #mouseHoldSuppressClick = false; // 本次按住翻译成功后是否阻止松开时的点击
  #mouseHoldSuppressContextMenu = false; // 本次右键按住翻译成功后是否屏蔽原生右键菜单
  #mouseHoldSuppressMenuToken = 0; // 菜单屏蔽标记的代次，防止过期兜底定时器清掉新一轮的标记
  #mouseHoldPreventClickEnabled = false; // 本次按住是否启用“阻止点击跳转”
  #mouseHoldInteractive = false; // 按住起点是否位于链接/按钮等可交互元素上
  #mouseHoldRevertContext = null; // 本次按住实际切换了什么（用于被浏览器手势接管后反向撤回）
  #mouseHoldMenuFiredWhilePressing = false; // 本次按住期间是否已经弹过原生菜单（按下即弹菜单的平台）
  #mouseHoldMovedBeforeTrigger = false; // 翻译触发前指针是否已经在移动（本意是拖拽/手势）
  #holdRequestConcurrency = 0; // 按住触发翻译的在途 API 请求数
  #holdRequestWaiters = []; // 等待并发名额的翻译请求
  #holdRequestLimit = 5; // 按住触发翻译的最大并发请求数
  #holdUnitsCache = new WeakMap(); // 区域容器 -> 已收集的翻译单元（DOM 变更/重扫描时失效）
  #holdGeneration = 0; // 按住操作代次：语言检测期间还原/重触发后用于废弃过期任务
  #holdProcessGenerations = new WeakMap(); // 节点 -> 当前语言检测中的按住代次，用于竞态回滚处理状态
  #hoveredNode = null; // 存储当前悬停的可翻译节点
  #hoverPointer = { x: 0, y: 0 }; // 最近一次鼠标位置，用于定位气泡
  #hoverPointerValid = false; // 是否已经收到过有效的 mousemove 坐标
  #hoverDeepElement = null; // 最近一次 mousemove 在 Shadow DOM 内的实际目标（composedPath[0]）
  #hoverBubbleNode = null; // 鼠标悬停气泡容器
  #hoverBubbleTarget = null; // 当前气泡绑定的原文节点
  #hoverBubbleRunId = 0; // 用于丢弃过期的气泡翻译请求
  #favoriteHoverTimer = null;
  #favoriteHoverTarget = null;
  #hoverOriginalTimer = null; // 延迟显示隐藏原文的定时器
  #hoverOriginalTimerTarget = null; // 当前等待显示原文的译文容器
  #boundMouseMoveHandler; // 鼠标事件
  #boundKeyDownHandler; // 键盘事件
  #windowMessageHandler = null;
  #boundFavoriteWordChange = null;
  #boundFavoriteMouseOver = null;
  #boundFavoriteMouseOut = null;

  #debouncedFindShadowRoot = null;

  #io; // IntersectionObserver
  #mo; // MutationObserver
  #dmm; // DebounceMouseMover

  // Discovery and host-only updates must not override a queued subtree update.
  #rescanQueue = new Map();

  #translationUpdates = [];
  #cancelTranslationUpdateFlush = null;

  // Batch writes across paragraphs before measuring layout again. Keep each
  // promise tied to its node's processing state so cleanup can cancel it.
  #queueTranslationUpdate(hostNode, callback, excludedElements = []) {
    return new Promise((resolve, reject) => {
      this.#translationUpdates.push({
        hostNode,
        callback,
        excludedElements,
        appliedRule: this.#processedNodes.get(hostNode),
        runId: this.#runId,
        resolve,
        reject,
      });
      if (this.#cancelTranslationUpdateFlush === null) {
        const flushUpdates = () => {
          this.#cancelTranslationUpdateFlush = null;
          const updates = this.#translationUpdates;
          this.#translationUpdates = [];
          const excluded = new Set(
            updates.flatMap((update) => update.excludedElements)
          );
          this.#withViewportAnchor(() => {
            for (const update of updates) {
              if (
                update.runId !== this.#runId ||
                !update.hostNode.isConnected ||
                this.#processedNodes.get(update.hostNode) !== update.appliedRule
              ) {
                if (
                  this.#processedNodes.get(update.hostNode) ===
                  update.appliedRule
                ) {
                  this.#processedNodes.delete(update.hostNode);
                }
                update.resolve(false);
                continue;
              }
              try {
                update.resolve(update.callback());
              } catch (err) {
                update.reject(err);
              }
            }
          }, excluded);
        };
        if (document.hidden) {
          const timeoutId = setTimeout(flushUpdates, 0);
          this.#cancelTranslationUpdateFlush = () => clearTimeout(timeoutId);
        } else {
          const frameId = requestAnimationFrame(flushUpdates);
          this.#cancelTranslationUpdateFlush = () =>
            cancelAnimationFrame(frameId);
        }
      }
    });
  }

  #cancelTranslationUpdates(shouldCancel = () => true) {
    this.#translationUpdates = this.#translationUpdates.filter((update) => {
      if (!shouldCancel(update.hostNode)) return true;
      if (this.#processedNodes.get(update.hostNode) === update.appliedRule) {
        this.#processedNodes.delete(update.hostNode);
      }
      update.resolve(false);
      return false;
    });
    if (
      !this.#translationUpdates.length &&
      this.#cancelTranslationUpdateFlush !== null
    ) {
      this.#cancelTranslationUpdateFlush();
      this.#cancelTranslationUpdateFlush = null;
    }
  }

  // 获取当前视口中的稳定锚点，用于 DOM 高度/结构发生改变（如插入译文）后保持滚动条位置，防止页面视觉闪烁或滚动位置发生偏移
  #captureViewportAnchor(excludedElements) {
    if (!document.elementFromPoint || !window.scrollBy) return null;

    // 测试视口中部的三个不同纵坐标点（50%, 33%, 66%），确保抓取到一个有效的可视 DOM 节点
    const points = [0.5, 0.33, 0.66];
    for (const ratio of points) {
      const x = Math.max(0, Math.floor(window.innerWidth / 2));
      const y = Math.max(
        0,
        Math.min(window.innerHeight - 1, Math.floor(window.innerHeight * ratio))
      );
      const element = document.elementFromPoint(x, y);
      let anchor = this.#normalizeViewportAnchor(element);
      // Descendants of removed or hidden originals are unstable anchors too.
      for (let node = anchor; node; ) {
        const parent = node.parentElement || node.getRootNode?.()?.host || null;
        if (excludedElements?.has(node)) anchor = parent;
        node = parent;
      }
      if (!anchor?.isConnected) continue;

      const rect = anchor.getBoundingClientRect();
      if (rect.width || rect.height) {
        return { element: anchor, top: rect.top };
      }
    }

    return null;
  }

  // 规范化视口锚点，如果是译文容器节点，则向上归纳为对应的原文节点，以保证高度恢复的稳定性
  #normalizeViewportAnchor(element) {
    if (!element) return null;

    const wrapper = element.closest?.(`.${Translator.KISS_CLASS.warpper}`);
    if (!wrapper) return element;

    const { nodes } = this.#translationNodes.get(wrapper) || {};
    const originalNode = nodes?.find((node) => node.isConnected);
    if (originalNode?.nodeType === Node.ELEMENT_NODE) return originalNode;
    if (originalNode?.parentElement?.isConnected)
      return originalNode.parentElement;

    return wrapper.previousElementSibling || wrapper.parentElement;
  }

  // 恢复滚动视口的锚点位置，通过计算锚点元素的位移差进行补偿滚动
  #restoreViewportAnchor(anchor) {
    if (!anchor?.element?.isConnected) return;

    const scrollingElement =
      document.scrollingElement || document.documentElement;
    if (!scrollingElement) return;

    const overflowY = window.getComputedStyle(scrollingElement).overflowY;
    const canScrollDocument =
      scrollingElement.scrollHeight > scrollingElement.clientHeight &&
      overflowY !== "hidden" &&
      overflowY !== "clip";
    if (!canScrollDocument) return;

    const currentTop = anchor.element.getBoundingClientRect().top;
    const offset = currentTop - anchor.top;
    // 如果位移差超过 0.5 像素，则平滑滚动以补偿该差值
    if (Math.abs(offset) > 0.5) {
      window.scrollBy(0, offset);
    }
  }

  // 包装执行 DOM 修改的回调函数，并在前后自动完成视口滚动稳定保护
  #withViewportAnchor(callback, excludedElements) {
    const anchor = this.#captureViewportAnchor(excludedElements);
    try {
      return callback();
    } finally {
      this.#restoreViewportAnchor(anchor);
    }
  }

  // 忽略元素
  get #ignoreSelector() {
    return this.#getIgnoreSelector(this.#rule);
  }

  #getIgnoreSelector(rule) {
    if (
      rule.scanAll === "true" ||
      rule.isPlainText === true ||
      rule.isPlainText === "true"
    ) {
      return Translator.KISS_IGNORE_SELECTOR;
    }

    const selectors = [Translator.KISS_IGNORE_SELECTOR];
    if (rule.autoScan !== "false") {
      selectors.push(Translator.BUILTIN_IGNORE_SELECTOR);
    }

    const userSelector = rule.ignoreSelector?.trim();
    if (userSelector) {
      selectors.push(userSelector);
    }

    return selectors.join(", ");
  }

  #getContentRole(
    element,
    rule = this.#rule,
    readLayout = getNodeLayout,
    ignoreSelector = this.#getIgnoreSelector(rule),
    isKeptInline = (node) => this.#isKeptInline(node, rule, readLayout)
  ) {
    if (!Translator.isElement(element)) return "translate";
    return getInlineContentRole(element, {
      readLayout,
      ignoreSelector,
      kissIgnoreSelector: Translator.KISS_IGNORE_SELECTOR,
      isKeptInline,
    });
  }

  #isInlineContentSkipped(element) {
    return this.#getContentRole(element) === "skip";
  }

  #getSourceText(node) {
    if (isInNonContent(node) || this.#isKissIgnoredNode(node)) return "";
    return getInlineVisibleText(node, (element) =>
      this.#isInlineContentSkipped(element)
    );
  }

  #getBubbleSourceText(node) {
    if (isInNonContent(node) || this.#isKissIgnoredNode(node)) return "";
    return getRenderedVisibleText(node, (element) =>
      this.#isInlineContentSkipped(element)
    ).trim();
  }

  #matchesBlockSelector(node, rule = this.#rule) {
    const selector = rule.blockSelector?.trim();
    if (
      !selector ||
      (rule === this.#rule && this.#blockSelectorInvalid) ||
      !Translator.isElement(node)
    ) {
      return false;
    }

    try {
      return node.matches(selector);
    } catch (err) {
      if (rule === this.#rule) this.#blockSelectorInvalid = true;
      logger.child("translator").warn("invalid blockSelector", err);
      return false;
    }
  }

  #appendCssText(node, cssText, label) {
    if (typeof cssText !== "string" || !cssText.trim()) return;

    try {
      const style = node?.style;
      if (
        !style ||
        typeof style !== "object" ||
        typeof style.cssText !== "string"
      ) {
        return;
      }

      style.cssText = `${style.cssText || ""}${cssText}`;
    } catch (err) {
      logger.child("translator").warn("append rule style error", label, err);
    }
  }

  #isBlockNode(node, scanContext = null) {
    if (scanContext) return scanContext.isBlock(node);
    if (this.#matchesBlockSelector(node)) return true;
    return hasBlockLayout(
      node,
      (child) => this.#matchesBlockSelector(child),
      (child) => this.#getContentRole(child) !== "translate"
    );
  }

  #hasBlockNode(node) {
    if (!Translator.isElementOrFragment(node)) return false;
    for (const child of node.childNodes) {
      if (this.#isBlockNode(child)) {
        return true;
      }
    }
    return false;
  }

  #getPlainTextChunkLimit() {
    const maxLength = Number(this.#setting.maxLength);
    // 单个纯文本块必须小于 maxLength，避免后续 #isInvalidText 直接过滤。
    const hardLimit = Number.isFinite(maxLength)
      ? Math.max(1, maxLength - 1)
      : 3000;

    // 控制默认块大小，避免纯文本页面一次请求过长文本。
    return Math.min(3000, hardLimit);
  }

  #createPlainTextChunkNode(chunk) {
    if (chunk.type !== "text" || !chunk.value) return null;

    const span = document.createElement("span");
    span.style.cssText = "display: block; white-space: pre-wrap;";
    span.textContent = chunk.value;

    return span;
  }

  #appendPlainTextPreBatch(pre, state, isInitialBatch = false) {
    if (this.#plainTextPreprocessingNodes.get(pre) !== state) return;
    if (
      state.runId !== this.#runId ||
      !pre.isConnected ||
      !this.#rule.isPlainText
    ) {
      this.#restorePlainTextPreSource(pre, state);
      return;
    }

    const limit = this.#getPlainTextChunkLimit();
    const maxNodes = isInitialBatch ? 20 : 100;
    const maxDuration = isInitialBatch ? Infinity : 10;
    const startedAt = performance.now?.() || Date.now();
    const fragment = document.createDocumentFragment();
    const textNodes = [];
    let nodeCount = 0;

    while (
      (state.offset < state.source.length || state.pendingBreaks > 0) &&
      nodeCount < maxNodes
    ) {
      if (state.pendingBreaks > 0) {
        fragment.appendChild(document.createElement("br"));
        state.pendingBreaks--;
        nodeCount++;
        continue;
      }

      const chunk = readNextPlainTextChunk(state.source, state.offset, limit);
      if (!chunk) break;

      state.offset = chunk.nextOffset;

      if (chunk.type === "break") {
        // 一个换行只结束当前 span；连续换行额外生成 br 来保留空白行。
        state.pendingBreaks += chunk.count;
      } else {
        const node = this.#createPlainTextChunkNode(chunk);
        if (node) {
          fragment.appendChild(node);
          textNodes.push(node);
          nodeCount++;
        }
      }

      if (
        !isInitialBatch &&
        nodeCount > 0 &&
        (performance.now?.() || Date.now()) - startedAt >= maxDuration
      ) {
        break;
      }
    }

    if (fragment.childNodes.length) {
      pre.appendChild(fragment);
      textNodes.forEach((node) => this.#startObserveNode(node));
    }

    if (state.offset < state.source.length || state.pendingBreaks > 0) {
      scheduleIdle(() => this.#appendPlainTextPreBatch(pre, state), 100);
    } else {
      this.#plainTextPreprocessingNodes.delete(pre);
    }
  }

  #restorePlainTextPreSource(pre, state) {
    if (this.#plainTextPreprocessingNodes.get(pre) !== state) return;
    this.#withIgnoredMutations([pre], () => {
      pre.replaceChildren(document.createTextNode(state.source));
      delete pre.dataset.kissPreprocessed;
    });
    this.#plainTextPreprocessingNodes.delete(pre);
  }

  #restorePendingPlainTextPreSources() {
    for (const [pre, state] of this.#plainTextPreprocessingNodes) {
      this.#restorePlainTextPreSource(pre, state);
    }
  }

  #initPlainTextPre(pre) {
    if (isInInlineHidden(pre)) return;
    // 保留原有结构，避免将隐藏子节点和元数据展平成正文。
    if (
      pre.querySelector(PARAGRAPH_METADATA_SELECTOR) ||
      Array.from(pre.querySelectorAll("*")).some(isInlineHidden)
    )
      return;
    if (pre.dataset.kissPreprocessed === "true") {
      return;
    }

    // 使用 textContent 读取纯文本，避免把 <tag> 这类内容重新解析成 HTML。
    const state = {
      source: pre.textContent || "",
      offset: 0,
      runId: this.#runId,
      pendingBreaks: 0,
    };

    pre.dataset.kissPreprocessed = "true";
    this.#plainTextPreprocessingNodes.set(pre, state);
    pre.replaceChildren();
    this.#appendPlainTextPreBatch(pre, state, true);
  }

  // 接口参数
  // todo: 不用频繁查找计算
  get #apiSetting() {
    return resolveTranslatorSceneApi(this.#rule, this.#setting.transApis);
  }

  // 气泡模式可使用独立接口；配置失效时继续跟随当前网页规则。
  get #hoverBubbleApiSetting() {
    const scene = this.#setting.mouseHoverSetting;
    const apiSlug = scene?.apiSlug;
    if (!apiSlug || apiSlug === GLOBAL_KEY) {
      return this.#apiSetting;
    }

    const apiSetting = resolveTranslatorSceneApi(
      scene,
      this.#setting.transApis
    );
    return apiSetting || this.#apiSetting;
  }

  get #transAllnow() {
    const apiValue = this.#apisMap.get(this.#rule.apiSlug)?.transAllnow;
    if (apiValue !== undefined) {
      return apiValue === true || apiValue === "true";
    }

    return (
      this.#setting.transAllnow === true || this.#setting.transAllnow === "true"
    );
  }

  get #rootMargin() {
    const apiValue = this.#apisMap.get(this.#rule.apiSlug)?.rootMargin;
    const legacyValue = this.#setting.rootMargin;
    const value =
      apiValue !== undefined && apiValue !== ""
        ? apiValue
        : legacyValue !== undefined && legacyValue !== ""
          ? legacyValue
          : 500;
    const rootMargin = Number(value);

    return Number.isFinite(rootMargin) ? rootMargin : 500;
  }

  #getPlaceholderConfig(apiSetting = this.#apiSetting) {
    const settings = resolvePlaceholderSettings(apiSetting || this.#apiSetting);
    const { placeholder, placetag, format } = settings;
    const key = JSON.stringify([placeholder, placetag, format]);
    if (this.#placeholderCache?.key === key) {
      return this.#placeholderCache.config;
    }

    const config = compilePlaceholderConfig(settings);
    this.#placeholderCache = { key, config };
    return config;
  }

  constructor({ rule = {}, setting = {}, favWords = [] }) {
    this.#setting = { ...Translator.DEFAULT_OPTIONS, ...setting };
    this.#rule = normalizeRuleApi(
      {
        ...Translator.DEFAULT_RULE,
        ...rule,
        isPlainText: rule.isPlainText === true || rule.isPlainText === "true",
      },
      this.#setting.transApis
    );
    this.#favWords = this.#dedupeFavoriteWords(favWords);
    this.#apisMap = new Map(
      this.#setting.transApis.map((api) => [api.apiSlug, api])
    );

    this.#eventName = genEventName();
    this.#combinedSkipsRegex = new RegExp(
      Translator.BUILTIN_SKIP_PATTERNS.map((r) => `(${r.source})`).join("|")
    );

    this.#parseTerms(this.#rule.terms);
    // this.#parseAITerms(this.#rule.aiTerms);
    this.#glossary = parseAITerms(this.#rule.aiTerms);

    this.#boundMouseMoveHandler = this.#handleMouseMove.bind(this);
    this.#boundKeyDownHandler = this.#handleKeyDown.bind(this);

    this.#dmm = this.#createDebounceMouseMover();

    this.#windowMessageHandler = this.#handleWindowMessage.bind(this);
    this.#boundFavoriteWordChange = this.#handleFavoriteWordChange.bind(this);
    this.#boundFavoriteMouseOver = this.#handleFavoriteMouseOver.bind(this);
    this.#boundFavoriteMouseOut = this.#handleFavoriteMouseOut.bind(this);
    document.addEventListener(
      EVENT_FAVORITE_WORD_CHANGE,
      this.#boundFavoriteWordChange
    );
    document.addEventListener("mouseover", this.#boundFavoriteMouseOver);
    document.addEventListener("mouseout", this.#boundFavoriteMouseOut);
    this.#observeTranslatedLinkActivation();
    this.#debouncedFindShadowRoot = debounce(
      this.#findAndObserveShadowRoot.bind(this),
      300
    );

    // 鼠标悬停翻译
    if (this.#setting.mouseHoverSetting.useMouseHover) {
      this.#enableMouseHover();
    }

    // 仅显示译文模式下悬浮恢复原文
    if (
      this.#rule.transOnly === "true" &&
      this.#rule.transOnlyRevert === "true"
    ) {
      this.#enableTransOnlyRevert();
    }

    this.#scheduleAutoRun();
  }

  // 自动启动时若文档尚未 complete（正处于解析或框架 hydrate 窗口），
  // 等待 window load（设最大超时兜底）后再执行挂载，避免在 React/Vue/Next hydrate 期间篡改 DOM。
  // 不使用 requestIdleCallback：在异步 hydrate 脚本下载期间主线程空闲，会过早触发。
  #scheduleAutoRun() {
    this.#cancelScheduledAutoRun();
    if (this.#rule.transOpen !== "true" && !this.#setting.preInit) {
      return;
    }

    const needsHydrationWait = this.#rule.transOpen === "true";
    if (
      document.readyState === "complete" ||
      (!needsHydrationWait && document.readyState !== "loading")
    ) {
      this.#run();
      return;
    }

    let settled = false;
    let timeoutId = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      this.#cancelScheduledAutoRun();
      this.#run();
    };
    const waitAfterDomReady = () => {
      if (settled) return;
      if (!needsHydrationWait || document.readyState === "complete") {
        finish();
        return;
      }
      window.addEventListener("load", finish, { once: true });
      timeoutId = setTimeout(finish, HYDRATION_WAIT_CAP_MS);
    };

    this.#hydrationCleanup = () => {
      settled = true;
      document.removeEventListener("DOMContentLoaded", waitAfterDomReady);
      window.removeEventListener("load", finish);
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", waitAfterDomReady, {
        once: true,
      });
    } else {
      waitAfterDomReady();
    }
  }

  #cancelScheduledAutoRun() {
    if (this.#hydrationCleanup) {
      const cleanup = this.#hydrationCleanup;
      this.#hydrationCleanup = null;
      cleanup();
    }
  }

  // 启动
  #run = () => {
    if (this.#editorPaused) return;
    if (this.#rule.transOpen === "true") {
      this.enable();
    } else if (this.#setting.preInit && !this.#isInitialized) {
      if (
        this.#needsIdleScan() ||
        document.body
          ?.getElementsByTagName("*")
          .item(MAX_DEFERRED_SCAN_ELEMENTS)
      ) {
        this.#init();
      } else {
        this.#ensureTextStyles();
        this.#scanDeferred = true;
      }
    }
  };

  // These features depend on the page index or on side effects of initialization
  // even when full-page translation is off.
  #needsIdleScan() {
    return (
      this.#mouseHoverEnabled ||
      this.#rule.highlightWords === OPT_HIGHLIGHT_WORDS_BEFORETRANS ||
      this.#rule.highlightWords === OPT_HIGHLIGHT_WORDS_BOTH ||
      this.#rule.isPlainText ||
      this.#rule.injectCss ||
      this.#rule.scanAll === "true" ||
      this.#rule.hasShadowroot === "true"
    );
  }

  #startDeferredScanIfNeeded() {
    if (!this.#scanDeferred || !this.#needsIdleScan()) return false;
    this.#init();
    return true;
  }

  // 初始化
  #init() {
    this.#scanDeferred = false;
    this.#isInitialized = true;
    // The API viewport margin may have changed while the page was idle.
    this.#io = this.#createIntersectionObserver();
    this.#mo = this.#createMutationObserver();
    this.#ensureTextStyles();
    // 重新初始化意味着规则/DOM 都可能变化，按住翻译的区域单元缓存全部失效
    this.#holdUnitsCache = new WeakMap();

    // 注入JS/CSS
    this.#initInjector();

    // 纯文本预处理
    if (this.#rule.isPlainText && this.#apiSetting) {
      document.querySelectorAll("pre").forEach((pre) => {
        this.#initPlainTextPre(pre);
      });
    }

    // 查找根节点并扫描
    document
      .querySelectorAll(this.#rule.rootsSelector || "body")
      .forEach((root) => {
        this.#startObserveRoot(root);
      });

    if (this.#rule.scanAll === "true" || this.#rule.hasShadowroot === "true") {
      this.#attachShadowRootListener();
      this.#findAndObserveShadowRoot();
    }
  }

  #handleWindowMessage(event) {
    if (event.data?.type === "KISS_SHADOW_ROOT_CREATED") {
      this.#debouncedFindShadowRoot();
    }
  }

  #attachShadowRootListener() {
    if (!this.#isShadowRootJsInjected) {
      const id = "kiss-translator-inject-shadowroot-js";
      injectJs(INJECTOR.shadowroot, id);

      this.#isShadowRootJsInjected = true;
    }

    window.addEventListener("message", this.#windowMessageHandler);
  }

  #removeShadowRootListener() {
    window.removeEventListener("message", this.#windowMessageHandler);
  }

  // 查找现有的所有shadowroot
  #findAndObserveShadowRoot() {
    try {
      this.#findAllShadowRoots().forEach((shadowRoot) => {
        this.#startObserveShadowRoot(shadowRoot);
      });
    } catch (err) {
      logger.child("translator").warn("findAllShadowRoots", err);
    }
  }

  #ensureTextStyles() {
    if (this.#hasTextStyles) return;
    this.#createTextStyles();
  }

  // 创建样式
  #createTextStyles() {
    const [textClass, textStyles] = genTextClass(this.#setting.customStyles);
    this.#textClass = textClass;
    this.#textStylesRaw = textStyles;
    this.#hasTextStyles = true;

    try {
      const textSheet = new CSSStyleSheet();
      textSheet.replaceSync(textStyles);
      this.#textSheet = textSheet;
    } catch (err) {
      logger
        .child("translator")
        .info("createTextStyles: CSSStyleSheet not available", err);
      // CSSStyleSheet 在当前环境不可用（Firefox 内容脚本等），改用内联 <style>
      this.#useSheetFallback = true;
    }
  }

  // 注入样式（优先 adoptedStyleSheets，失败时回退到 <style>）
  #injectSheet(shadowRoot) {
    this.#ensureTextStyles();
    if (this.#useSheetFallback || !this.#textSheet) {
      this.#injectSheetFallback(shadowRoot);
      return;
    }

    try {
      if (!shadowRoot.adoptedStyleSheets.includes(this.#textSheet)) {
        shadowRoot.adoptedStyleSheets = [
          ...shadowRoot.adoptedStyleSheets,
          this.#textSheet,
        ];
      }
    } catch {
      // Firefox 跨作用域限制：内容脚本的 CSSStyleSheet 无法赋值给页面 ShadowRoot
      this.#useSheetFallback = true;
      this.#injectSheetFallback(shadowRoot);
    }
  }

  // 回退方案：通过内联 <style> 元素注入样式（兼容 Firefox）
  #injectSheetFallback(shadowRoot) {
    const fallbackStyleId = `${APP_LCNAME}-fallback-style`;
    if (shadowRoot.getElementById(fallbackStyleId)) return;

    const style = document.createElement("style");
    style.id = fallbackStyleId;
    style.textContent = this.#textStylesRaw || "";
    shadowRoot.append(style);
  }

  // 解析专业术语字符串
  #parseTerms(termsString) {
    this.#termEntries = [];
    this.#combinedTermsRegex = null;
    this.#termMatcher = null;

    const sources = [
      ...terminologySourceList(this.#rule),
      this.#apiSetting || {},
    ];
    if (
      this.#rule.terminologySources ||
      sources.some(
        (source) =>
          source.termsList?.length || (source !== this.#rule && source.terms)
      )
    ) {
      const resolved = compileTerminology(sources, this.#terminologyTables);
      this.#termEntries = resolved.normalEntries;
      this.#combinedTermsRegex = buildTermsRegex(resolved.normalEntries);
      this.#termMatcher = buildTermsMatcher(resolved.normalEntries);
      return;
    }
    if (!termsString || typeof termsString !== "string") return;

    // 纯函数解析：按 key.length 降序、同 key 去重、非法正则收集。
    // fast 模式跳过跨术语 O(n²) 冲突分析，避免阻塞 Translator 初始化；
    // 跨术语 conflicting-pattern 诊断由 Playground / CLI 的完整模式负责。
    const { terms, invalid, diagnostics, hasErrors } = parseTerms(termsString, {
      fullDiagnostics: false,
    });

    if (invalid.length > 0) {
      invalid.forEach(({ key, error }) =>
        logger.child("translator").warn("Invalid RegExp for term:", key, error)
      );
    }

    // 保留诊断与 hasErrors 日志（供 Playground / 控制台排查），但不再因任一非法段
    // 禁用整份术语：parseTerms 已逐条排除非法项，返回的 terms 是可安全应用的合法集合。
    if (hasErrors) {
      logger
        .child("translator")
        .warn("Term parse errors (legal terms still applied): ", diagnostics);
    }

    this.#termEntries = terms;
    this.#combinedTermsRegex = buildTermsRegex(terms);
    // matcher 一次物化槽位表与 phase 正则，逐文本节点扫描零编译；
    // 规则更新走 #parseTerms 整体重建，热更新自然失效。
    this.#termMatcher = buildTermsMatcher(terms);
  }

  // #parseAITerms(termsString) {
  //   if (!termsString || typeof termsString !== "string") return;

  //   try {
  //     this.#glossary = Object.fromEntries(
  //       termsString
  //         .split(/\n|;/)
  //         .map((line) => {
  //           const [k = "", v = ""] = line.split(",").map((s) => s.trim());
  //           return [k, v];
  //         })
  //         .filter(([k]) => k)
  //     );
  //   } catch (err) {
  //     kissLog("parse aiterms", err);
  //   }
  // }

  // // todo: 利用AI总结
  // #getDocDescription() {
  //   try {
  //     const meta = document.querySelector('meta[name="description"]');
  //     const description = meta?.getAttribute("content") || "";
  //     return truncateWords(description);
  //   } catch (err) {
  //     kissLog("get description", err);
  //   }
  //   return "";
  // }

  // 监控翻译单元的可见性
  #createIntersectionObserver() {
    const { transInterval } = this.#setting;
    const rootMargin = this.#rootMargin;

    const pending = new Set();
    const flush = debounce(() => {
      if (this.#io !== observer) return;
      pending.forEach((node) => this.#syncViewportNode(node));
      pending.clear();
    }, transInterval);

    const observer = new IntersectionObserver(
      (entries) => {
        // Disconnecting cannot retract a notification already queued by the browser.
        if (this.#io !== observer) return;
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            this.#viewNodes.add(entry.target);
            pending.add(entry.target);
            flush();
          } else {
            this.#viewNodes.delete(entry.target);
          }
        });
      },
      { threshold: 0.01, rootMargin: `${rootMargin}px 0px ${rootMargin}px 0px` }
    );
    return observer;
  }

  // 监控页面动态变化
  #createMutationObserver() {
    return new MutationObserver((mutations) => {
      // 两轮遍历共用本次回调的 UI 祖先判断；下次 DOM 变更重新检查。
      const scanContext = this.#createScanContext();
      const removedParents = new Map();
      const insertedBeforeRemoval = new Set();
      const changedTargets = new Set();
      const externalHiddenTextMutations = new Set();
      const normalizedRemovedNodes = new Set();
      const normalizedWrappers = new Map();
      for (const mutation of mutations) {
        if (this.#isIgnoredMutation(mutation, scanContext)) continue;
        if (mutation.type === "characterData") {
          const isExternalHiddenEdit =
            this.#isExternalHiddenTextMutation(mutation);
          if (isExternalHiddenEdit) {
            externalHiddenTextMutations.add(mutation.target);
          }
          if (
            mutation.oldValue !== mutation.target.nodeValue ||
            isExternalHiddenEdit
          ) {
            changedTargets.add(mutation.target);
          }
        } else if (mutation.type === "childList") {
          for (const node of mutation.removedNodes) {
            const normalizedOwner = this.#getNormalizedHiddenTextOwner(
              node,
              mutation.target,
              externalHiddenTextMutations
            );
            if (normalizedOwner) {
              normalizedRemovedNodes.add(node);
              let hints = normalizedWrappers.get(normalizedOwner);
              if (!hints) {
                hints = new Map();
                normalizedWrappers.set(normalizedOwner, hints);
              }
              hints.set(node, {
                previousSibling: mutation.previousSibling,
                nextSibling: mutation.nextSibling,
              });
              continue;
            }
            // 框架主动移除已就地隐藏的文本节点（哨兵仍在 wrapper 内或 wrapper 一并被移除）：
            // 清理缓存与归属，防止后续 normalize() 或还原将其复活。
            if (
              node.nodeType === Node.TEXT_NODE &&
              node.parentNode === null &&
              hiddenOriginalText.has(node)
            ) {
              hiddenOriginalText.delete(node);
              hiddenTextOwners.delete(node);
            }
            if (!removedParents.has(node)) removedParents.set(node, new Set());
            removedParents.get(node).add(mutation.target);
          }
          for (const node of mutation.addedNodes) {
            if (!removedParents.has(node)) insertedBeforeRemoval.add(node);
          }
          if (
            Array.from(mutation.addedNodes).some(
              (node) => !this.#isTranslationInsertion(node)
            ) ||
            // An externally removed wrapper also makes its host stale.
            Array.from(mutation.removedNodes).some(
              (node) =>
                !this.#skipMoNodes.has(node) &&
                !normalizedRemovedNodes.has(node)
            )
          ) {
            changedTargets.add(mutation.target);
          }
        }
      }

      if (normalizedWrappers.size) {
        normalizedWrappers.forEach((hints, wrapper) => {
          const data = this.#translationNodes.get(wrapper);
          if (!data) return;
          const count = this.#normalizeRecoveryCounts.get(wrapper) || 0;
          if (count >= MAX_NORMALIZE_RECOVERIES_PER_TICK) return;
          this.#normalizeRecoveryCounts.set(wrapper, count + 1);
          if (count === 0) {
            setTimeout(() => this.#normalizeRecoveryCounts.delete(wrapper), 0);
          }
          this.#reattachNormalizedTextNodes(wrapper, data, hints);
          this.#armNormalizeCanary(wrapper);
        });
      }

      if (removedParents.size && this.#favoriteHighlightScopes.size) {
        this.#releaseDetachedFavoriteScopes(removedParents);
      }

      for (const mutation of mutations) {
        if (this.#isIgnoredMutation(mutation, scanContext)) continue;

        if (mutation.type === "characterData") {
          const isExternalHiddenEdit =
            this.#isExternalHiddenTextMutation(mutation);
          if (isExternalHiddenEdit) {
            // 宿主框架更新或清空了就地隐藏的文本节点：丢弃旧原文缓存，防止还原时写回旧值
            hiddenOriginalText.delete(mutation.target);
            hiddenTextOwners.delete(mutation.target);
          }
          const isInsideHiddenOriginal =
            isExternalHiddenEdit ||
            Boolean(
              mutation.target.parentElement?.closest?.(HIDDEN_ORIGINAL_SELECTOR)
            );
          if (
            isExternalHiddenEdit ||
            (mutation.oldValue !== mutation.target.nodeValue &&
              (isInsideHiddenOriginal ||
                !this.#combinedSkipsRegex.test(mutation.target.nodeValue)))
          ) {
            this.#queueForRescan(mutation.target.parentElement, false, true);
          }
        } else if (mutation.type === "childList") {
          if (
            !mutation.addedNodes.length &&
            Array.from(mutation.removedNodes).every((node) =>
              normalizedRemovedNodes.has(node)
            )
          ) {
            continue;
          }
          if (
            getPreservedInlineAncestor(
              mutation.target,
              scanContext.isKeptInline
            )
          ) {
            this.#queueForRescan(mutation.target, false, true);
            continue;
          }
          let nodes = new Set();
          let hasText = false;
          if (
            Array.from(mutation.removedNodes).some((node) => {
              if (normalizedRemovedNodes.has(node)) return false;
              if (this.#isTranslationInsertion(node)) {
                return (
                  !node.isConnected &&
                  touchTranslationOwners.get(node) === mutation.target
                );
              }
              // Independent units do not contribute to their parent's source.
              // Inline/text removals must override a queued discovery-only scan.
              return (
                node.nodeType === Node.TEXT_NODE ||
                (Translator.isElementOrFragment(node) &&
                  !this.#isIndependentTranslationSubtree(node, scanContext))
              );
            })
          ) {
            this.#queueForRescan(mutation.target, false, true);
          }
          mutation.addedNodes.forEach((node) => {
            if (this.#isTranslationInsertion(node)) return;

            if (node.nodeType === Node.TEXT_NODE) {
              hasText = true;
            } else if (Translator.isElementOrFragment(node)) {
              nodes.add(node);
            }
          });
          if (hasText) {
            this.#queueForRescan(mutation.target, false, true);
          }
          nodes.forEach((node) => {
            const parents = removedParents.get(node);
            // Same identity and same parent prove a reorder, not a clone or
            // an insertion from outside the observed tree. Inline reorders,
            // cross-parent moves and source edits still need invalidation.
            const preserveTranslations =
              parents?.size === 1 &&
              parents.has(mutation.target) &&
              !insertedBeforeRemoval.has(node) &&
              node.parentNode === mutation.target &&
              node.isConnected &&
              this.#isIndependentTranslationSubtree(node, scanContext) &&
              !Array.from(changedTargets).some((target) =>
                node.contains(target)
              );
            this.#queueForRescan(node, preserveTranslations);
          });
        }
      }
    });
  }

  #isTranslationInsertion(node) {
    return (
      this.#skipMoNodes.has(node) ||
      node.nodeName?.toLowerCase() === this.#translationTagName
    );
  }

  // 判断 characterData 变更是否来自宿主框架对已就地隐藏文本节点的写入（包括显式清空为 ""）
  #isExternalHiddenTextMutation(mutation) {
    if (
      mutation.type !== "characterData" ||
      !hiddenOriginalText.has(mutation.target)
    ) {
      return false;
    }
    return (
      mutation.target.nodeValue !== "" ||
      !this.#ignoredMutationTargets.has(mutation.target)
    );
  }

  #isIgnoredMutation(mutation, scanContext) {
    const target = mutation.target;
    if (this.#isExternalHiddenTextMutation(mutation)) {
      return false;
    }
    const moves = temporarySourceMoves.get(target);
    if (
      moves &&
      mutation.type === "childList" &&
      Array.from(mutation.addedNodes).every((node) => moves.added.has(node)) &&
      Array.from(mutation.removedNodes).every((node) => moves.removed.has(node))
    ) {
      return true;
    }
    return (
      this.#ignoredMutationTargets.has(target) ||
      (mutation.type === "characterData" &&
        this.#ignoredMutationTargets.has(target.parentNode)) ||
      this.#skipMoNodes.has(target) ||
      this.#plainTextPreprocessingNodes.has(target) ||
      scanContext.isKissIgnored(
        target.nodeType === Node.TEXT_NODE ? target.parentElement : target
      )
    );
  }

  #withIgnoredMutations(targets, callback) {
    const validTargets = targets.filter((target) => target instanceof Node);
    validTargets.forEach((target) => this.#ignoredMutationTargets.add(target));
    try {
      return callback();
    } finally {
      queueMicrotask(() => {
        validTargets.forEach((target) =>
          this.#ignoredMutationTargets.delete(target)
        );
      });
    }
  }

  #findObservedHoverTarget(node) {
    while (node && node !== document.body) {
      if (this.#observedNodes.has(node)) return node;
      node = node.parentElement;
    }
    return null;
  }

  // 节流的鼠标悬停事件
  #createDebounceMouseMover() {
    return debounce((targetNode) => {
      if (!targetNode.isConnected) return;
      const startNode = targetNode;
      const favoriteWord = startNode.closest?.(
        `.${Translator.KISS_CLASS.highlight}`
      );
      if (favoriteWord && this.#isFavoriteHighlightInScope(favoriteWord)) {
        this.#hoveredNode = null;
        this.#clearHoverOriginalTimer();
        return;
      }

      // 仅译文模式下，真实鼠标目标是扩展生成的译文容器；必须先于普通页面节点识别。
      const translationWrapper = startNode.closest?.(
        `.${Translator.KISS_CLASS.warpper}`
      );
      const {
        mouseHoverKey = [],
        mouseHoverKey2 = [],
        mouseHoverKeyHold = false,
        mouseHoverKey2Hold = false,
      } = this.#setting.mouseHoverSetting;
      const hasMouseHoverTrigger =
        mouseHoverKey.length > 0 ||
        mouseHoverKey2.length > 0 ||
        mouseHoverKeyHold ||
        mouseHoverKey2Hold;

      if (translationWrapper) {
        this.#hoveredNode = translationWrapper;
        if (this.#canShowOriginalInHoverBubble(translationWrapper)) {
          if (hasMouseHoverTrigger) {
            // 配置了快捷键时只记录目标，等待快捷键回调立即显示原文。
            this.#clearHoverOriginalTimer();
            if (this.#hoverBubbleTarget !== translationWrapper) {
              this.#hideHoverBubble();
            }
          } else {
            this.#scheduleOriginalHoverBubble(translationWrapper);
          }
        } else {
          this.#hideHoverBubble();
        }
        return;
      }

      if (
        this.#hoverOriginalTimerTarget ||
        this.#hoverBubbleTarget?.classList?.contains(
          Translator.KISS_CLASS.warpper
        )
      ) {
        // 鼠标已离开译文，取消待显示任务并清除现有原文气泡。
        this.#hideHoverBubble();
      }

      // A cold scan populates the target index. Shortcut users still wait for the key.
      if (!hasMouseHoverTrigger && !this.#isInitialized) {
        this.#init();
      }
      const foundNode = this.#findObservedHoverTarget(startNode);
      this.#hoveredNode = foundNode || startNode;
      if (!hasMouseHoverTrigger && foundNode) {
        this.#toggleTargetNode(foundNode);
      } else if (!foundNode && this.#isMouseHoverBubbleMode()) {
        this.#hideHoverBubble();
      }
    }, 100);
  }

  // 跟踪鼠标下的可翻译节点
  #handleMouseMove(event) {
    this.#hoverPointer = { x: event.clientX, y: event.clientY };
    this.#hoverPointerValid = true;
    if (
      this.#isMouseHoverBubbleMode() &&
      this.#hoverBubbleNode &&
      !this.#hoverBubbleNode.hidden
    ) {
      this.#positionHoverBubble();
    }
    let targetNode = event.composedPath()[0];
    // 记录 Shadow DOM 内的实际目标：elementFromPoint 对 Shadow DOM 只返回宿主元素
    this.#hoverDeepElement =
      targetNode?.nodeType === Node.ELEMENT_NODE
        ? targetNode
        : targetNode?.parentElement || targetNode;
    this.#dmm(targetNode);
  }

  // 快捷键按下时的处理器
  #handleKeyDown() {
    if (!this.#isInitialized) {
      this.#init();
    }
    let targetNode = this.#hoveredNode;
    // 译文容器不属于 observedNodes，快捷键路径需要在普通可翻译节点校验之前处理。
    if (this.#canShowOriginalInHoverBubble(targetNode)) {
      this.#showOriginalHoverBubble(targetNode);
      return;
    }
    if (targetNode?.classList?.contains(Translator.KISS_CLASS.warpper)) return;
    targetNode = this.#findObservedHoverTarget(targetNode);
    if (targetNode) this.#toggleTargetNode(targetNode);
  }

  // 触发段落翻译
  toggleHoverNode() {
    this.#handleKeyDown();
  }

  // 获取按住按键触发翻译需要等待的毫秒数
  #getMouseHoldDelay() {
    const delay = Number(this.#setting.mouseHoverSetting?.mouseHoverHoldDelay);
    return Number.isFinite(delay) && delay > 0
      ? delay
      : DEFAULT_MOUSE_HOVER_HOLD_DELAY;
  }

  // 按住按键译文是否独立成块显示（默认独立成块，便于长文对照阅读）
  #getMouseHoldBlockDisplay() {
    const display =
      this.#setting.mouseHoverSetting?.mouseHoverTransDisplay ||
      OPT_MOUSE_HOVER_TRANS_DISPLAY_BLOCK;
    return display !== OPT_MOUSE_HOVER_TRANS_DISPLAY_INLINE;
  }

  // 纯触屏设备（无任何支持悬停的指针输入）上“按住鼠标按键”没有对应语义，
  // 长按会触发系统菜单/选词，容易误触发翻译，因此不注册按住监听。
  // 使用 any-hover：触屏为主但外接鼠标/触控板的混合设备仍应启用。
  // matchMedia 不可用或抛错时（极旧环境）默认启用。
  #isHoldSupportedByDevice() {
    try {
      return (
        typeof window.matchMedia !== "function" ||
        window.matchMedia("(any-hover: hover)").matches
      );
    } catch (err) {
      return true;
    }
  }

  // 注册“按住鼠标按键不放”触发翻译/还原的监听
  #registerMouseHoldHandler() {
    if (this.#removeMouseHoldHandlers) return;

    this.#boundMouseDownHandler = (event) => this.#handleMouseHoldDown(event);
    this.#boundMouseUpHandler = (event) => this.#handleMouseHoldUp(event);
    this.#boundMouseHoldMoveHandler = (event) =>
      this.#handleMouseHoldMove(event);
    this.#boundMouseHoldClickHandler = (event) =>
      this.#handleMouseHoldClick(event);
    this.#boundMouseHoldContextMenuHandler = (event) =>
      this.#handleMouseHoldContextMenu(event);
    this.#boundCancelMouseHold = () => this.#cancelMouseHold();

    document.addEventListener("mousedown", this.#boundMouseDownHandler, true);
    document.addEventListener("mouseup", this.#boundMouseUpHandler, true);
    document.addEventListener("mousemove", this.#boundMouseHoldMoveHandler, {
      capture: true,
      passive: true,
    });
    document.addEventListener("click", this.#boundMouseHoldClickHandler, true);
    window.addEventListener("blur", this.#boundCancelMouseHold);
    document.addEventListener("visibilitychange", this.#boundCancelMouseHold);
    // 触摸手势被浏览器接管（按住后滚动/系统手势）时取消，避免残留状态触发翻译
    document.addEventListener(
      "pointercancel",
      this.#boundCancelMouseHold,
      true
    );
    // 右键菜单：左键模式下弹出菜单即取消按住；右键模式下需保留按住并按选项决定是否屏蔽菜单
    document.addEventListener(
      "contextmenu",
      this.#boundMouseHoldContextMenuHandler,
      true
    );

    this.#removeMouseHoldHandlers = () => {
      document.removeEventListener(
        "mousedown",
        this.#boundMouseDownHandler,
        true
      );
      document.removeEventListener("mouseup", this.#boundMouseUpHandler, true);
      document.removeEventListener(
        "mousemove",
        this.#boundMouseHoldMoveHandler,
        true
      );
      document.removeEventListener(
        "click",
        this.#boundMouseHoldClickHandler,
        true
      );
      window.removeEventListener("blur", this.#boundCancelMouseHold);
      document.removeEventListener(
        "visibilitychange",
        this.#boundCancelMouseHold
      );
      document.removeEventListener(
        "pointercancel",
        this.#boundCancelMouseHold,
        true
      );
      document.removeEventListener(
        "contextmenu",
        this.#boundMouseHoldContextMenuHandler,
        true
      );
      this.#removeMouseHoldHandlers = null;
      this.#boundCancelMouseHold = null;
      this.#boundMouseHoldContextMenuHandler = null;
    };
  }

  // 当前配置的按住触发按键（0 = 鼠标左键，2 = 鼠标右键）
  #getMouseHoldButton() {
    return this.#setting.mouseHoverSetting?.mouseHoverHoldButton ===
      OPT_MOUSE_HOVER_HOLD_BUTTON_RIGHT
      ? 2
      : 0;
  }

  // 右键模式下按住翻译成功后是否屏蔽原生右键菜单
  #shouldSuppressContextMenu() {
    return this.#shouldBooleanSetting(
      "mouseHoverSuppressContextMenu",
      this.#setting.mouseHoverSetting?.mouseHoverSuppressContextMenu
    );
  }

  // 右键模式下按住被浏览器手势接管（如 Edge 内置鼠标手势）时是否撤回译文
  #shouldRevertOnGesture() {
    return this.#shouldBooleanSetting(
      "mouseHoverHoldRevertOnGesture",
      this.#setting.mouseHoverSetting?.mouseHoverHoldRevertOnGesture
    );
  }

  // 读取布尔型按住选项：键缺失时统一回落到 DEFAULT_MOUSE_HOVER_SETTING，
  // 避免“设置界面显示开、运行时按关执行”（默认值只保留一处来源）
  #shouldBooleanSetting(key, value) {
    return value === undefined
      ? Boolean(DEFAULT_MOUSE_HOVER_SETTING[key])
      : Boolean(value);
  }

  // 屏蔽原生右键菜单
  #blockContextMenu(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
  }

  // 清除“本次按住要屏蔽右键菜单”的标记（并推进代次，避免兜底定时器误清）
  #clearHoldMenuSuppression() {
    this.#mouseHoldSuppressContextMenu = false;
    this.#mouseHoldSuppressMenuToken += 1;
  }

  // 目标当前是否处于已翻译状态。
  // 单一节点用“直接子节点”判定，与清理原语（#findTranslationWrappers 的
  // :scope > 语义）保持一致；否则“节点内已有被翻译过的后代”会让判定偏成
  // 已翻译，撤回方向反掉。区域容器则按整块范围查找任意后代译文。
  #hasHoldTranslation(context) {
    const { target } = context;
    if (!Translator.isElement(target)) return false;
    if (context.kind === "area") {
      return Boolean(
        target.querySelector?.(`.${Translator.KISS_CLASS.warpper}`)
      );
    }
    return this.#findTranslationWrappers(target).length > 0;
  }

  // 这次按住在该目标上是否真的会产生译文。
  // 规则允许但文本无效（空白/单字符/超长）时 #processNode 会直接跳过，
  // 此时不能谎报“已接受”，否则会误吞右键菜单；已翻译过的目标（还原方向）不受此限。
  #hasHoldTranslatableText(node) {
    if (!Translator.isElement(node)) return false;
    if (this.#processedNodes.has(node)) return true;
    return !this.#isInvalidText(this.#getSourceText(node));
  }

  // 记住本次按住的翻译目标，供被浏览器手势接管后反向撤回
  #rememberMouseHoldRevert(kind, target, blockDisplay) {
    this.#mouseHoldRevertContext = { kind, target, blockDisplay };
  }

  // 反向撤回本次按住的改动。
  // 判据取“撤回时刻”的状态而不是“触发时刻”：译文容器由异步流程插入，
  // 触发瞬间通常还查不到，按触发时刻判断会一律偏成“还原”。
  #revertMouseHoldTranslation() {
    const context = this.#mouseHoldRevertContext;
    this.#mouseHoldRevertContext = null;
    if (!context) return;
    // 与触发路径保持一致：推进代次。否则这里发起的异步任务会在语言检测
    // 之后因代次不等于 #holdGeneration 被当作过期任务丢弃（fromLang=auto 时
    // 译文就放不回来了）。
    const generation = this.#holdGeneration + 1;
    this.#holdGeneration = generation;
    try {
      if (context.kind === "bubble") {
        this.#hideHoverBubble();
        return;
      }
      // 当前已有译文 = 本次按住是“翻译”，撤回即移除（区域整块还原、单元只清自身）；
      // 当前没有译文 = 本次按住是“还原”，撤回即把译文翻回来
      if (this.#hasHoldTranslation(context)) {
        if (context.kind === "area") {
          this.#restoreHoverBlock(context.target);
        } else {
          this.#cleanupDirectTranslations(context.target);
        }
        return;
      }
      if (context.kind === "area") {
        this.#toggleHoverBlock(context.target, generation);
      } else {
        this.#toggleTargetNode(
          context.target,
          true,
          context.blockDisplay,
          generation
        );
      }
    } catch (err) {
      logger.child("translator").warn("mouse hold revert", err);
    }
  }

  // 这次按住被浏览器接管了（松开事件不会派发，页面只能从事后的 mousemove
  // 里通过 buttons 得知按键已松开）：撤回译文并结束按住状态。
  // 只有“翻译触发前指针已经在移动”的按住才撤回——那种按住的本意是拖拽/手势；
  // 先按住不动、看到译文之后才开始移动的，说明译文正是用户要的，予以保留。
  #handleMouseHoldTakeover() {
    if (this.#shouldRevertOnGesture() && this.#mouseHoldMovedBeforeTrigger) {
      this.#revertMouseHoldTranslation();
    } else {
      this.#mouseHoldRevertContext = null;
    }
    // 译文已撤回，没有理由再屏蔽随后的右键菜单
    this.#clearHoldMenuSuppression();
    this.#cancelMouseHold();
  }

  // 鼠标按键按下：等待设定的延迟后触发翻译/还原
  #handleMouseHoldDown(event) {
    if (event.button !== this.#getMouseHoldButton()) return;
    // 新的一次按下先结束上一轮状态：上一次按住的 mouseup 可能已经丢失
    // （浏览器手势/窗口外松开），残留的屏蔽标记会吞掉下面输入框的右键菜单
    this.#cancelMouseHold();
    this.#clearHoldMenuSuppression();
    // Shadow DOM 内的按下会被重定向为宿主元素，这里取合成路径上的真实目标，
    // 否则 Shadow DOM 里的输入框/可编辑区域无法被下面的排除规则识别
    const path = event.composedPath?.();
    const deepTarget = path?.length ? path[0] : event.target;
    const target =
      deepTarget?.nodeType === Node.ELEMENT_NODE
        ? deepTarget
        : deepTarget?.parentElement || event.target;
    if (
      target?.closest?.(
        "input, textarea, select, [contenteditable='true'], [contenteditable='']"
      )
    ) {
      return;
    }

    this.#mouseHoldActive = true;
    this.#mouseHoldTriggered = false;
    // 记录本次按住所用的按键：按住期间切换左键/右键模式时，
    // 松开事件仍按本次按下的按键来匹配，避免状态残留
    this.#mouseHoldArmedButton = event.button;
    this.#mouseHoldSuppressClick = false;
    this.#mouseHoldPreventClickEnabled = Boolean(
      this.#setting.mouseHoverSetting?.mouseHoverPreventClick
    );
    this.#mouseHoldInteractive = Boolean(
      target?.closest?.("button, a, [role='button'], [role='link'], summary")
    );
    this.#mouseHoldStartX = event.clientX;
    this.#mouseHoldStartY = event.clientY;
    this.#mouseHoldDownTarget = target;
    // 新的一次按下开始，上一轮用于撤回的上下文作废
    this.#mouseHoldRevertContext = null;
    this.#mouseHoldMenuFiredWhilePressing = false;
    this.#mouseHoldMovedBeforeTrigger = false;

    this.#mouseHoldTimer = setTimeout(() => {
      this.#mouseHoldTimer = null;
      if (!this.#mouseHoldActive) return;
      // 按住过程中如果已经产生了文字选区（正在拖选），不触发翻译
      const selectionText = window.getSelection?.()?.toString()?.trim();
      if (selectionText) return;
      this.#mouseHoldTriggered = true;
      // 先为本次按住生成候选代次，只有目标解析和规则校验实际接受后
      // 才推进全局代次，避免“按在无效目标上”误伤其他正在检测的任务。
      const generation = this.#holdGeneration + 1;
      const accepted = this.#handleMouseHoldToggle(generation);
      if (accepted) {
        this.#holdGeneration = generation;
        if (this.#mouseHoldArmedButton === 2) {
          // 右键模式：翻译成功后屏蔽这次松开时的原生右键菜单，
          // 避免菜单盖住译文（关闭该选项时保留原生菜单）
          if (this.#shouldSuppressContextMenu()) {
            this.#mouseHoldSuppressContextMenu = true;
            this.#mouseHoldSuppressMenuToken += 1;
          }
        } else if (
          // 左键模式：只有实际接受（翻译或还原）了目标时才启用点击抑制：
          // 被规则排除或未命中任何目标的按住不应吞掉后续的导航/按钮点击
          this.#mouseHoldPreventClickEnabled &&
          this.#mouseHoldInteractive
        ) {
          this.#mouseHoldSuppressClick = true;
        }
      }
    }, this.#getMouseHoldDelay());
  }

  // 鼠标按键松开：取消本次按住状态
  #handleMouseHoldUp(event) {
    // 按住期间可能切换了左键/右键模式，本次按下的按键与当前配置的按键
    // 任一匹配都结束按住状态，避免 mouseup 被漏掉后状态长期残留
    if (
      event.button !== this.#mouseHoldArmedButton &&
      event.button !== this.#getMouseHoldButton()
    ) {
      return;
    }
    this.#cancelMouseHold();
  }

  // 右键菜单事件：
  // - 左键模式：按住期间弹出菜单即取消按住（原有行为）
  // - 右键模式：短按右键保留原生菜单；按住翻译成功的那一次屏蔽菜单
  #handleMouseHoldContextMenu(event) {
    // 本次右键按住已经触发过翻译：屏蔽菜单并消费标志
    if (this.#mouseHoldSuppressContextMenu) {
      this.#mouseHoldSuppressContextMenu = false;
      this.#blockContextMenu(event);
      return;
    }
    // 右键按住的按住状态仍然有效（部分平台在按下瞬间就触发 contextmenu）
    if (this.#mouseHoldActive && this.#mouseHoldArmedButton === 2) {
      if (this.#shouldSuppressContextMenu()) {
        // 屏蔽菜单但保留按住状态，让翻译仍能触发。
        // 翻译尚未触发就弹菜单 = 该平台“按下即弹菜单”（macOS/Linux），
        // 记下来：这类按住本来就不会有 mouseup，不能当成手势接管而撤回译文
        if (!this.#mouseHoldTriggered) {
          this.#mouseHoldMenuFiredWhilePressing = true;
        }
        this.#blockContextMenu(event);
      } else {
        // 保留原生菜单：菜单接管了这次右键，结束尚未完成的按住，
        // 否则菜单打开后（该平台不再派发 mouseup）仍会弹出译文
        this.#cancelMouseHold();
      }
      return;
    }
    this.#cancelMouseHold();
  }

  // 按住期间鼠标明显移动（拖选/拖动）时取消触发
  #handleMouseHoldMove(event) {
    if (!this.#mouseHoldActive) return;
    // 页面报告“没有任何按键按下”，但我们仍在跟踪这次按住 = 松开事件丢失
    // （Edge 内置手势等浏览器接管，或松手发生在窗口外）。
    if (typeof event.buttons === "number" && event.buttons === 0) {
      if (
        this.#mouseHoldArmedButton === 2 &&
        !this.#mouseHoldMenuFiredWhilePressing
      ) {
        this.#handleMouseHoldTakeover();
        return;
      }
      // 非接管场景（左键模式、按下即弹菜单的平台）：页面自绘的合成 mousemove
      // 也可能带 buttons=0，因此只在翻译已经触发后才据此结束按住；
      // 触发前仍走位移规则，保持原有行为
      if (this.#mouseHoldTriggered) {
        this.#cancelMouseHold();
        return;
      }
    }
    if (this.#mouseHoldTriggered) return;
    const distance = Math.hypot(
      event.clientX - this.#mouseHoldStartX,
      event.clientY - this.#mouseHoldStartY
    );
    // 触发前就已明显移动 = 这次按下的本意是拖拽/手势（而不是按住翻译），
    // 供“被浏览器手势接管”时判断要不要撤回译文
    if (distance >= MOUSE_HOLD_MOVING_FLOOR) {
      this.#mouseHoldMovedBeforeTrigger = true;
    }
    const moved =
      Math.abs(event.clientX - this.#mouseHoldStartX) > 6 ||
      Math.abs(event.clientY - this.#mouseHoldStartY) > 6;
    if (moved) this.#cancelMouseHold();
  }

  // 按住链接/按钮翻译成功后，松开时的点击不再触发跳转或按钮点击
  #handleMouseHoldClick(event) {
    if (!this.#mouseHoldSuppressClick) return;
    this.#mouseHoldSuppressClick = false;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
  }

  // 取消按住触发的等待状态
  #cancelMouseHold() {
    this.#mouseHoldActive = false;
    this.#mouseHoldTriggered = false;
    this.#mouseHoldArmedButton = null;
    this.#mouseHoldPreventClickEnabled = false;
    this.#mouseHoldInteractive = false;
    this.#mouseHoldDownTarget = null;
    this.#mouseHoldRevertContext = null;
    this.#mouseHoldMenuFiredWhilePressing = false;
    this.#mouseHoldMovedBeforeTrigger = false;
    if (this.#mouseHoldSuppressClick) {
      // click 事件在 mouseup 之后同步触发，这里仅作为兜底清理，
      // 避免窗口失焦等场景下标志残留导致下一次点击被误拦截。
      setTimeout(() => {
        this.#mouseHoldSuppressClick = false;
      }, 0);
    }
    if (this.#mouseHoldSuppressContextMenu) {
      // 右键菜单在 mouseup 之后紧接着触发（部分平台在按下时触发），
      // 这里延迟兜底清理，避免上下文被中断时标志残留。
      // 带上代次判断：清理期间如果又完成了一次右键按住，不能把新标记清掉。
      const token = this.#mouseHoldSuppressMenuToken;
      setTimeout(() => {
        if (this.#mouseHoldSuppressMenuToken === token) {
          this.#mouseHoldSuppressContextMenu = false;
        }
      }, 500);
    }
    if (this.#mouseHoldTimer) {
      clearTimeout(this.#mouseHoldTimer);
      this.#mouseHoldTimer = null;
    }
  }

  // 按住按键到点后执行：优先翻译/还原光标所在的整块文字区域
  #handleMouseHoldToggle(generation) {
    if (!this.#isInitialized) {
      this.#init();
    }
    let targetNode = this.#hoveredNode;
    // 触发瞬间重新用鼠标坐标定位，避免滚动/动态渲染后悬停节点过期
    // （Outlook 邮件正文等页面容易出现只命中第一行的问题）。
    // 页面刚加载、尚未收到 mousemove 时，退回 mousedown 时的坐标。
    const pointerX = this.#hoverPointerValid
      ? this.#hoverPointer.x
      : this.#mouseHoldStartX;
    const pointerY = this.#hoverPointerValid
      ? this.#hoverPointer.y
      : this.#mouseHoldStartY;
    try {
      const el = document.elementFromPoint?.(pointerX, pointerY);
      if (el) {
        // Shadow DOM 命中时 elementFromPoint 只返回宿主元素；
        // 若最近一次 mousemove 的实际目标位于该宿主的 Shadow Root 内，改用实际目标
        let hit = el;
        const deep = this.#hoverDeepElement;
        if (deep && el.shadowRoot?.contains?.(deep)) {
          hit = deep;
        }
        // 链接/按钮等可交互文字元素优先作为独立翻译目标，
        // 避免跳转到其外层容器后翻译范围过大。
        const atomic = this.#findAtomicHoldTarget(hit);
        if (atomic) {
          targetNode = atomic;
        } else {
          let resolved = null;
          let node = hit;
          while (node && node !== document.body) {
            if (this.#observedNodes.has(node)) {
              resolved = node;
              break;
            }
            node = node.parentElement;
          }
          // 鼠标下的节点尚未被扫描/登记时，优先采用本次命中元素，
          // 避免 DOM 被动态替换后过期的悬停节点胜出。
          if (
            !resolved &&
            Translator.isElement(hit) &&
            hit !== document.body &&
            hit !== document.documentElement
          ) {
            resolved = hit;
          }
          if (resolved) {
            targetNode = resolved;
          }
        }
      }
    } catch (err) {
      logger.child("translator").warn("mouse hold resolve target", err);
    }
    // 坐标定位失败时退回 mousedown 按下时的目标元素
    if (!targetNode) {
      targetNode = this.#mouseHoldDownTarget;
    }
    if (this.#canShowOriginalInHoverBubble(targetNode)) {
      this.#showOriginalHoverBubble(targetNode);
      this.#rememberMouseHoldRevert("bubble", targetNode, false);
      return true;
    }
    if (!targetNode) return false;
    // 鼠标悬停在译文容器上时，还原其所属的原始翻译单元
    if (targetNode.classList?.contains(Translator.KISS_CLASS.warpper)) {
      targetNode = targetNode.parentElement || targetNode;
    }

    // 链接、按钮等短文本元素作为独立翻译单元处理；
    // 这些元素通常位于导航/按钮等紧凑布局中，译文始终使用行内显示，
    // 避免块级译文把单行导航撑成两行甚至被容器裁剪。
    // 是否翻译仍遵循规则设置（不翻译节点选择器、根节点选择器、目标元素选择器等）。
    const atomicTarget = this.#findAtomicHoldTarget(targetNode);
    if (atomicTarget) {
      if (this.#isHoldTargetAllowed(atomicTarget)) {
        // 单字符图标按钮等文本无效的目标不会产生译文，不能算“已接受”
        if (!this.#hasHoldTranslatableText(atomicTarget)) return false;
        this.#toggleTargetNode(atomicTarget, true, false, generation);
        this.#rememberMouseHoldRevert("node", atomicTarget, false);
        return true;
      }
      // 原子目标被规则排除时，回退到悬停时登记的容器/原文单元
      targetNode = this.#hoveredNode;
      if (targetNode?.classList?.contains(Translator.KISS_CLASS.warpper)) {
        targetNode = targetNode.parentElement || targetNode;
      }
    }

    // 规则设置优先：不满足不翻译节点选择器/根节点/目标选择器时直接跳过
    if (!this.#isHoldTargetAllowed(targetNode)) return false;

    // 容器内的文本全部位于块级子节点中时（如链接包裹 h1/span），
    // 直接翻译容器会因块级子节点被分段规则切断而落空，
    // 应下钻到最深层的文本容器（Yahoo 新闻标题等结构）。
    if (!Translator.hasTextNode(targetNode)) {
      const leaf = this.#findDeepestTextLeaf(targetNode);
      if (leaf && leaf !== targetNode && this.#isHoldTargetAllowed(leaf)) {
        targetNode = leaf;
      }
    }

    const transMode =
      this.#setting.mouseHoverSetting?.mouseHoverTransMode ||
      OPT_MOUSE_HOVER_TRANS_AREA;
    if (transMode === OPT_MOUSE_HOVER_TRANS_PARAGRAPH) {
      // 只翻译当前段：与旧版鼠标悬停翻译行为一致
      if (!this.#hasHoldTranslatableText(targetNode)) return false;
      const blockDisplay = this.#getMouseHoldBlockDisplay();
      this.#toggleTargetNode(targetNode, true, blockDisplay, generation);
      this.#rememberMouseHoldRevert("node", targetNode, blockDisplay);
      return true;
    }

    const area = this.#findMouseHoverAreaNode(targetNode, transMode);
    if (!area || area === targetNode) {
      if (!this.#hasHoldTranslatableText(targetNode)) return false;
      const blockDisplay = this.#getMouseHoldBlockDisplay();
      this.#toggleTargetNode(targetNode, true, blockDisplay, generation);
      this.#rememberMouseHoldRevert("node", targetNode, blockDisplay);
      return true;
    }
    const accepted = this.#toggleHoverBlock(area, generation);
    if (accepted) this.#rememberMouseHoldRevert("area", area, false);
    return accepted;
  }

  // 查找可作为独立翻译目标的链接/按钮等可交互文字元素。
  // 按钮、链接、summary 等元素即使不在常规扫描范围内，
  // 也允许通过按住按键单独翻译，便于处理图标旁文字、按钮文案等短文本。
  #findAtomicHoldTarget(node) {
    let current = node;
    while (current && current !== document.body) {
      if (Translator.isElement(current)) {
        try {
          if (
            current.matches?.(
              "button, a, [role='button'], [role='link'], summary"
            ) &&
            (current.textContent || "").trim()
          ) {
            // 链接/按钮内部没有直接文本时，优先定位最深层的文本容器，
            // 让译文与解除截断的样式直接作用在真正的文本元素上
            // （如 <a><span>标题</span></a>，Yahoo 新闻标题即此类结构）。
            if (!Translator.hasTextNode(current)) {
              const leaf = this.#findSingleTextLeaf(current);
              if (leaf) return leaf;
            }
            // 链接/按钮内部只有块级内容时（如链接直接包裹 h2/p 等），
            // 把它当作原子目标会导致内部块被分段规则跳过而翻译失败，
            // 应退回由悬停登记的标题/段落节点处理。
            if (this.#hasBlockNode(current)) {
              break;
            }
            return current;
          }
        } catch (err) {
          // 忽略无效选择器
        }
      }
      current = current.parentElement;
    }
    return null;
  }

  // 查找可交互元素内唯一的非空文本叶子元素（行内文本容器）。
  // 若内部已经存在译文容器，则返回译文宿主，保证再次按住时能正确还原。
  #findSingleTextLeaf(node) {
    if (!Translator.isElement(node)) return null;
    const wrapper = node.querySelector?.(`.${Translator.KISS_CLASS.warpper}`);
    if (wrapper?.parentElement && wrapper.parentElement !== node) {
      return wrapper.parentElement;
    }
    let leaf = null;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let current;
    while ((current = walker.nextNode())) {
      if (!current.nodeValue?.trim()) continue;
      if (leaf) return null; // 存在多个非空文本节点时不下钻
      leaf = current.parentElement;
    }
    if (!leaf || leaf === node) return null;
    if (leaf.matches?.("button, a, [role='button'], [role='link'], summary")) {
      return null;
    }
    return leaf;
  }

  // 查找容器内文本最长的深层文本叶子元素。
  // 用于按住翻译的目标是外层容器、而真实文本在块级子节点内的情况。
  #findDeepestTextLeaf(node) {
    if (!Translator.isElement(node)) return null;
    let best = null;
    let bestLength = 0;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let current;
    while ((current = walker.nextNode())) {
      const text = current.nodeValue?.trim() || "";
      if (!text) continue;
      if (
        current.parentElement?.closest?.(`.${Translator.KISS_CLASS.warpper}`)
      ) {
        continue;
      }
      if (text.length > bestLength) {
        bestLength = text.length;
        best = current.parentElement;
      }
    }
    if (!best || best === node) return null;
    if (best.matches?.("button, a, [role='button'], [role='link'], summary")) {
      return null;
    }
    return best;
  }

  // 目标是否位于规则设置的根节点内（rootsSelector）
  #isWithinRuleRoots(node) {
    if (this.#rootNodes.size === 0) return true;
    let el = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    while (el) {
      for (const root of this.#rootNodes) {
        if (root === el || root.contains?.(el)) return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  // autoScan=false 时，目标必须匹配规则设置的目标元素选择器（selector）
  #matchesRuleTargetSelector(node) {
    if (this.#rule.autoScan !== "false") return true;
    const selector = this.#rule.selector?.trim();
    if (!selector) return true;
    const el = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (!Translator.isElement(el)) return false;
    try {
      return Boolean(el.matches(selector));
    } catch (err) {
      return false;
    }
  }

  // 按住翻译的目标是否允许翻译（遵循个人/订阅/全局规则设置）
  #isHoldTargetAllowed(node) {
    if (!node) return false;
    if (node.closest?.(this.#ignoreSelector)) return false;
    if (!this.#isWithinRuleRoots(node)) return false;
    if (!this.#matchesRuleTargetSelector(node)) return false;
    return true;
  }

  // 查找“翻译整个区域”模式下的区域容器。
  // 使用两层限制：
  // 按住左键区域翻译的目标容器定位：
  // - 翻译整篇文章（area）：优先最近的 article/main/[role=main] 等文章框架；
  // - 翻译最近区域（region）：优先“最近的、包含多个文字块”的容器，
  //   在 Outlook 中即邮件正文容器本身，不会把上方标题栏圈进来；
  // 两种模式下未命中时都退回鼠标上方最外层块级容器。
  #findMouseHoverAreaNode(node, scopeMode = OPT_MOUSE_HOVER_TRANS_AREA) {
    let el = node;
    if (el?.nodeType === Node.TEXT_NODE) {
      el = el.parentElement;
    }
    if (!Translator.isElementOrFragment(el)) return null;
    if (el.classList?.contains(Translator.KISS_CLASS.warpper)) return el;

    let current = el;
    let topmostBlock = el;
    let strong = null;
    let multi = null;
    while (current && current !== document.body) {
      const parent = current.parentElement;
      if (
        !parent ||
        parent === document.body ||
        parent === document.documentElement ||
        parent.closest?.(this.#ignoreSelector) ||
        !this.#isWithinRuleRoots(parent)
      ) {
        break;
      }
      if (!this.#isBlockNode(parent)) break;
      if (!strong && this.#isHoverAreaContainer(parent)) {
        strong = parent;
      }
      if (!multi && this.#countTextBlockChildren(parent) >= 2) {
        multi = parent;
      }
      topmostBlock = parent;
      current = parent;
    }
    if (scopeMode === OPT_MOUSE_HOVER_TRANS_REGION) {
      // 最近区域优先
      return multi || strong || topmostBlock;
    }
    // 整篇文章优先
    return strong || multi || topmostBlock;
  }

  // 判断节点是否为语义化的内容容器（整篇文章/主区域）
  #isHoverAreaContainer(node) {
    if (!Translator.isElement(node)) return false;
    try {
      return Boolean(
        node.matches?.("article, main, [role='main'], [role='article']")
      );
    } catch (err) {
      return false;
    }
  }

  // 统计容器内可直接翻译的文字块数量（含容器自身的直接文本）
  #countTextBlockChildren(node) {
    let count = Translator.hasTextNode(node) ? 1 : 0;
    for (const child of node.children || []) {
      if (!Translator.isElement(child)) continue;
      if (!this.#isBlockNode(child)) continue;
      if (child.closest?.(this.#ignoreSelector)) continue;
      if (child.textContent?.trim()) count += 1;
    }
    return count;
  }

  // 整块翻译/还原区域内的所有翻译单元。
  // 返回是否实际接受（翻译或还原）了目标，供点击抑制判断使用。
  // generation 为按住操作代次，透传给各单元用于废弃过期任务。
  #toggleHoverBlock(container, generation) {
    if (!this.#isInitialized) {
      this.#init();
    }
    // 区域容器必须在规则设置的根节点内，避免越界翻译
    if (!this.#isWithinRuleRoots(container)) {
      return false;
    }
    let units = this.#holdUnitsCache.get(container);
    if (!units) {
      this.#scanNode(container);
      units = this.#collectHoverBlockUnits(container);
      // 空结果不缓存：区域可能尚未扫描完成，下次按住再尝试
      if (units.length > 0) {
        this.#holdUnitsCache.set(container, units);
      }
    }
    // 缓存与新鲜收集的单元统一执行完整规则校验（ignore/roots/selector）：
    // updateRule 收紧范围规则后，旧的已观察单元不会被继续翻译
    units = units.filter(
      (unit) =>
        this.#isHoldTargetAllowed(unit) && this.#hasHoldTranslatableText(unit)
    );
    if (units.length === 0) {
      // 没有可翻译单元时退回悬停节点；文本无效则如实返回“未接受”，
      // 否则会在没有译文的情况下误吞右键菜单
      if (!this.#hasHoldTranslatableText(this.#hoveredNode)) return false;
      this.#toggleTargetNode(
        this.#hoveredNode,
        true,
        this.#getMouseHoldBlockDisplay(),
        generation
      );
      return true;
    }

    const allProcessed = units.every((unit) => this.#processedNodes.has(unit));
    if (allProcessed) {
      this.#restoreHoverBlock(container);
      return true;
    }

    units.forEach((unit) => {
      if (!this.#processedNodes.has(unit)) {
        this.#processNode(unit, {
          blockDisplay: this.#getMouseHoldBlockDisplay(),
          limitConcurrency: true,
          generation,
        });
      }
    });
    return true;
  }

  // 并发限流：区域模式按住触发可能一次翻译几十个单元，
  // 限制同时在途的 API 请求数，避免瞬间打满服务端限流配额。
  #acquireHoldRequestSlot() {
    if (this.#holdRequestConcurrency < this.#holdRequestLimit) {
      this.#holdRequestConcurrency += 1;
      // 快速路径直接返回 undefined，调用方同步继续，不引入额外微任务
      return undefined;
    }
    return new Promise((resolve) => {
      this.#holdRequestWaiters.push(resolve);
    });
  }

  #releaseHoldRequestSlot() {
    const next = this.#holdRequestWaiters.shift();
    if (next) {
      next(); // 名额直接转给下一个等待者，在途总数保持不变
    } else {
      this.#holdRequestConcurrency -= 1;
    }
  }

  // 收集区域内最外层（互不包含）的已观察翻译单元
  #collectHoverBlockUnits(container) {
    const units = [];
    const maxLength = Number(this.#setting.maxLength) || 100000;
    const visit = (node, isRoot) => {
      if (!Translator.isElementOrFragment(node)) return;
      // 根节点需检查整条祖先链；递归进入的子节点其祖先已在上一层验证过，
      // 只需 matches 检查自身，避免每个节点都重复遍历祖先链。
      const isIgnored = isRoot
        ? node.closest?.(this.#ignoreSelector)
        : node.matches?.(this.#ignoreSelector);
      if (isIgnored) return;
      if (this.#observedNodes.has(node)) {
        // 已处理单元保留还原/取消能力；新单元只按实际可翻译原文判断长度。
        // 超大容器继续下钻到子单元，不把隐藏内容或已渲染的译文计入上限。
        const isOversized =
          !this.#processedNodes.has(node) &&
          this.#getSourceText(node).trim().length > maxLength;
        if (!isOversized) {
          units.push(node);
        }
      }
      // 即使节点自身被观察也继续下钻：混合容器（自身含直接文本 + 块级子节点）
      // 需要同时翻译其直接文本与子单元，避免只翻译第一行/跳过块级子节点。
      for (const child of node.children || []) {
        visit(child, false);
      }
    };
    visit(container, true);
    return units;
  }

  // 还原整块区域：移除区域内所有译文并清除相关处理状态
  #restoreHoverBlock(container) {
    this.#cleanupAllTranslations(container);
    const clearState = (node) => {
      if (!Translator.isElementOrFragment(node)) return;
      if (this.#observedNodes.has(node) || node === container) {
        this.#processedNodes.delete(node);
      }
      for (const child of node.children || []) {
        clearState(child);
      }
    };
    clearState(container);
  }

  // 切换节点翻译状态
  // forceInline 为 true 时（如按住鼠标左键触发），忽略气泡展示模式，
  // 始终使用双语行内翻译并保留译文，方便下一次按住还原。
  // generation 为按住操作代次：语言检测期间还原/重触发后，过期任务据此废弃。
  #toggleTargetNode(
    targetNode,
    forceInline = false,
    blockDisplay = false,
    generation
  ) {
    if (!forceInline && this.#isMouseHoverBubbleMode()) {
      this.#translateHoverBubbleNode(targetNode);
      return;
    }

    if (this.#processedNodes.has(targetNode)) {
      const hasPendingTranslation =
        this.#translationUpdates.some(
          ({ hostNode }) => hostNode === targetNode
        ) ||
        this.#findTranslationWrappers(targetNode).some(
          (wrapper) => !this.#translationNodes.has(wrapper)
        );
      if (hasPendingTranslation) {
        // 按住路径需要“再次按住还原”：移除仍处于 loading 的 wrapper，
        // 后续请求会通过 wrapper.isConnected 防护丢弃过期结果。
        if (!forceInline) return;
        this.#cleanupDirectTranslations(targetNode);
        return;
      }
      this.#cleanupDirectTranslations(targetNode);
    } else {
      this.#processNode(targetNode, { blockDisplay, generation });
    }
  }

  // 判断当前鼠标悬停翻译是否处于气泡展示模式
  #isMouseHoverBubbleMode() {
    return (
      this.#setting.mouseHoverSetting?.displayMode ===
      OPT_MOUSE_HOVER_DISPLAY_BUBBLE
    );
  }

  // 原文气泡只依赖气泡模式和“隐藏原文”，不要求额外开启行内悬浮恢复选项。
  #shouldUseOriginalHoverBubble() {
    return (
      this.#mouseHoverEnabled &&
      this.#isMouseHoverBubbleMode() &&
      this.#rule.transOnly === "true"
    );
  }

  // 确认译文容器仍保存着本次翻译对应的隐藏原文节点。
  #canShowOriginalInHoverBubble(wrapper) {
    if (
      !this.#shouldUseOriginalHoverBubble() ||
      !wrapper?.classList?.contains(Translator.KISS_CLASS.warpper)
    ) {
      return false;
    }

    const data = this.#translationNodes.get(wrapper);
    return Boolean(data?.isHide && data.nodes?.length);
  }

  // 递归读取节点原文：对就地隐藏的文本节点返回缓存值，对元素节点读取其子树原文。
  #readOriginalNodeText(node) {
    if (!node) return "";
    if (node.nodeType === Node.TEXT_NODE) {
      return hiddenOriginalText.has(node)
        ? hiddenOriginalText.get(node)
        : node.nodeValue || "";
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      let text = "";
      for (let child = node.firstChild; child; child = child.nextSibling) {
        text += this.#readOriginalNodeText(child);
      }
      return text;
    }
    return node.textContent || "";
  }

  // 读取当前译文对应的原文内容，不改变页面布局。
  #getOriginalText(wrapper) {
    const { nodes = [] } = this.#translationNodes.get(wrapper) || {};
    return nodes
      .map((node) => this.#readOriginalNodeText(node))
      .join("")
      .trim();
  }

  // 取消直接悬停模式下尚未到期的原文气泡任务。
  #clearHoverOriginalTimer() {
    if (this.#hoverOriginalTimer) {
      clearTimeout(this.#hoverOriginalTimer);
      this.#hoverOriginalTimer = null;
    }
    this.#hoverOriginalTimerTarget = null;
  }

  // 快捷键为空时，沿用“悬浮显示原文延迟”的时长后再展示气泡。
  #scheduleOriginalHoverBubble(wrapper) {
    if (
      this.#hoverBubbleTarget === wrapper &&
      this.#hoverBubbleNode?.isConnected
    ) {
      return;
    }
    if (this.#hoverOriginalTimerTarget === wrapper) return;

    this.#hideHoverBubble();
    const parsedDelay = parseFloat(this.#rule.transOnlyRevertDelay);
    const delay = Number.isFinite(parsedDelay) ? Math.max(0, parsedDelay) : 0.5;
    this.#hoverOriginalTimerTarget = wrapper;
    this.#hoverOriginalTimer = setTimeout(() => {
      this.#hoverOriginalTimer = null;
      this.#hoverOriginalTimerTarget = null;
      if (
        // 定时器到期时再次校验，避免鼠标移动或规则切换后显示过期内容。
        this.#hoveredNode === wrapper &&
        this.#canShowOriginalInHoverBubble(wrapper)
      ) {
        this.#showOriginalHoverBubble(wrapper);
      }
    }, delay * 1000);
  }

  // 直接复用气泡容器显示缓存原文，不发起反向翻译请求。
  #showOriginalHoverBubble(wrapper) {
    this.#clearHoverOriginalTimer();
    const text = this.#getOriginalText(wrapper);
    if (!text) {
      this.#hideHoverBubble();
      return;
    }

    this.#hideHoverBubble();
    this.#hoverBubbleTarget = wrapper;
    this.#showHoverBubble(text);
  }

  // 获取元素的 shadowRoot（支持 closed 模式）
  #getShadowRoot(element) {
    return getOpenOrClosedShadowRoot(element);
  }

  #isKissIgnoredNode(node) {
    return (
      node?.nodeType === Node.ELEMENT_NODE &&
      (node.closest
        ? Boolean(node.closest(Translator.KISS_IGNORE_SELECTOR))
        : Boolean(node.matches?.(Translator.KISS_IGNORE_SELECTOR)))
    );
  }

  // 找页面所有 ShadowRoot
  #findAllShadowRoots(root = document.body, results = new Set()) {
    // const start = performance.now();
    try {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (this.#isKissIgnoredNode(node)) {
          continue;
        }

        const shadowRoot = this.#getShadowRoot(node);
        if (shadowRoot) {
          results.add(shadowRoot);
          this.#findAllShadowRoots(shadowRoot, results);
        }
      }
    } catch (err) {
      logger.child("translator").warn("无法访问某个 shadowRoot", err);
    }
    // const end = performance.now();
    // const duration = end - start;
    // console.log(`findAllShadowRoots 耗时：${duration} 毫秒`);
    return results;
  }

  // 向上查找发生变化的块级元素
  #findChangeContainer(startNode, scanContext = null) {
    const isKeptInline =
      scanContext?.isKeptInline || ((node) => this.#isKeptInline(node));
    const preserved = getPreservedInlineAncestor(startNode, isKeptInline);
    const scanStart = preserved ? preserved.parentElement : startNode;
    const ignoreSelector = scanContext?.ignoreSelector ?? this.#ignoreSelector;
    if (
      !Translator.isElementOrFragment(scanStart) ||
      scanStart.closest?.(ignoreSelector)
    ) {
      return null;
    }

    let current = scanStart;
    while (current && current !== document.body) {
      if (current.classList?.contains(Translator.KISS_CLASS.original)) {
        current = current.parentElement;
        continue;
      }
      if (
        this.#isBlockNode(current, scanContext) ||
        this.#observedNodes.has(current)
      ) {
        // 确保找到的容器在我们监控的根节点内
        for (const root of this.#rootNodes) {
          if (root.contains(current)) {
            return current;
          }
        }
      }
      current = current.parentElement;
    }

    return null;
  }

  // “脏容器”队列
  #queueForRescan(
    target,
    preserveTranslations = false,
    preserveDescendants = false
  ) {
    const queue = this.#rescanQueue;
    const firstTarget = queue.size === 0;
    const queued = queue.get(target);
    if (
      !queued ||
      (!preserveTranslations &&
        (queued.preserveTranslations || !preserveDescendants))
    ) {
      queue.set(target, {
        preserveTranslations,
        preserveDescendants,
      });
    }
    if (firstTarget) {
      scheduleIdle(() => {
        // A reset discards the old queue. Detach this batch before doing any
        // DOM work so a failed scan cannot block future observer deliveries.
        if (queue !== this.#rescanQueue || this.#editorPaused) return;
        this.#rescanQueue = new Map();
        this.#holdUnitsCache = new WeakMap();
        const cleanup = {
          scanContext: this.#createScanContext(),
          cleanedContainers: new Set(),
          wrappers: new Set(),
        };
        const containers = new Set();
        // Invalidate the entire batch before scanning. An ancestor scan can
        // start immediate child translation that a later cleanup would cancel.
        queue.forEach((options, target) => {
          const container = this.#invalidateChangedContainer(
            target,
            options,
            cleanup
          );
          if (container) containers.add(container);
        });
        // Overlapping subtrees share one removal and viewport anchor.
        this.#cleanupTranslationElements(cleanup.wrappers);
        if (containers.size) {
          // 清理译文可能改变相邻节点的样式，重扫需要重新读取布局。
          const targetOptions = this.#targetOptions();
          containers.forEach((container) =>
            this.#scanNode(container, targetOptions)
          );
        }
      }, 100);
    }
  }

  // 处理“脏容器”
  #invalidateChangedContainer(
    changedNode,
    { preserveTranslations, preserveDescendants },
    { scanContext, cleanedContainers, wrappers }
  ) {
    const container = this.#findChangeContainer(changedNode, scanContext);
    if (!container) return;

    if (!preserveTranslations) {
      const preserved = getPreservedInlineAncestor(
        changedNode,
        scanContext.isKeptInline
      );
      if (preserved) this.#cleanupAllTranslations(preserved, wrappers);
      this.#processedNodes.delete(container); // 删除处理状态，允许重新翻译
      if (!preserveDescendants) {
        // Inserted or moved subtrees may contain stale/duplicated wrappers.
        // If an inline insertion resolves to an ancestor host, only that host's
        // own source changed; its other descendants keep their translations.
        this.#cleanupAllTranslations(changedNode, wrappers);
      }
      if (
        (preserveDescendants || container !== changedNode) &&
        !cleanedContainers.has(container)
      ) {
        cleanedContainers.add(container);
        this.#collectUnitTranslations(container, scanContext, wrappers);
      }
    }
    // Even a reorder must discover previously untranslated targets.
    return container;
  }

  // 重新观察
  #reIO(node) {
    this.#io.unobserve(node);
    this.#io.observe(node);
  }

  // 重新观察可视范围内全部节点
  #reIOViewNodes() {
    this.#viewNodes.forEach((n) => this.#reIO(n));
  }

  #linkViewportHost(node) {
    while (this.#linkBoundaries.has(node) && node.parentElement) {
      node = node.parentElement;
    }
    return node;
  }

  #syncViewportNode(target) {
    const pending = [target];
    while (pending.length) {
      const node = pending.pop();
      if (!node.isConnected) continue;
      if (this.#observedNodes.has(node)) this.#performSyncNode(node);
      for (const child of node.children) {
        if (this.#linkBoundaries.has(child)) pending.push(child);
      }
    }
  }

  // 监控shadowroot
  #startObserveShadowRoot(shadowRoot) {
    try {
      if (this.#isKissIgnoredNode(shadowRoot.host)) {
        return;
      }
      this.#startObserveRoot(shadowRoot);
      this.#injectSheet(shadowRoot);
    } catch (err) {
      logger.child("translator").info("startObserveShadowRoot", err);
    }
  }

  // 监控根节点
  #startObserveRoot(root) {
    if (this.#rootNodes.has(root)) return;
    this.#rootNodes.add(root);
    if (root instanceof ShadowRoot) this.#observeTranslatedLinkActivation(root);
    this.#mo.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      characterDataOldValue: true,
    });
    this.#scanNode(root);
  }

  // 开始/重新监控节点
  #startObserveNode(node, targetOptions = null) {
    // todo: DocumentFragment 无法被 this.#io.observe
    if (
      !Translator.isElement(node) ||
      isInInlineHidden(node, targetOptions?.getLayout)
    )
      return;
    this.#touchController?.observe(node);
    if (this.#tryAdoptExistingTranslationHost(node)) {
      if (hasFavoriteHighlights(this.#rule.highlightWords)) {
        this.#favoriteHighlightScopes.add(node);
      }
      if (!this.#observedNodes.has(node)) {
        this.#observedNodes.add(node);
        this.#io.observe(node);
      }
      return;
    }

    if (
      this.#rule.highlightWords === OPT_HIGHLIGHT_WORDS_BEFORETRANS ||
      this.#rule.highlightWords === OPT_HIGHLIGHT_WORDS_BOTH
    ) {
      // Reattached paragraphs missed favorite removals while they were detached.
      if (
        this.#observedNodes.has(node) &&
        !this.#favoriteHighlightScopes.has(node)
      ) {
        this.#removeFavoriteWordHighlights(undefined, [node]);
      }
      this.#favoriteHighlightScopes.add(node);
      this.#highlightWordsDeeply(node);
    }

    const viewportHost = this.#linkViewportHost(node);
    if (viewportHost !== node) {
      this.#observedNodes.add(node);
      // Link branches share their enclosing unit's visibility, including
      // display: contents branches that cannot intersect by themselves.
      if (this.#viewNodes.has(viewportHost) || this.#transAllnow) {
        this.#performSyncNode(node);
      } else {
        this.#io.observe(viewportHost);
      }
      return;
    }

    // 立即翻译的节点不依赖视口回调，原文更新后也需要在重扫时重新处理。
    if (this.#enabled && this.#transAllnow) {
      this.#observedNodes.add(node);
      this.#processNode(node);
      return;
    }

    // 未监控
    if (!this.#observedNodes.has(node)) {
      this.#observedNodes.add(node);
      this.#io.observe(node);
      return;
    }

    // 已监控，但未处理状态，且在可视范围
    if (!this.#processedNodes.has(node) && this.#viewNodes.has(node)) {
      this.#reIO(node);
    }
  }

  #createScanContext(rule = this.#rule) {
    // One synchronous scan or batched rescan owns these snapshots. Later scans
    // always read live styles again, including after display changes.
    const layouts = new WeakMap();
    const contentRoles = new WeakMap();
    const keptInlines = new WeakMap();
    const blockLayouts = new WeakMap();
    const kissIgnored = new WeakMap();
    const ignoreSelector = this.#getIgnoreSelector(rule);
    const readLayout = (node) => {
      if (!node || typeof node !== "object") return getNodeLayout(node);
      if (!layouts.has(node)) layouts.set(node, getNodeLayout(node));
      return layouts.get(node);
    };
    const isKissIgnored = (node) => {
      if (node?.nodeType !== Node.ELEMENT_NODE) return false;
      if (!kissIgnored.has(node)) {
        kissIgnored.set(node, this.#isKissIgnoredNode(node));
      }
      return kissIgnored.get(node);
    };
    const isKeptInline = (node) => {
      if (!Translator.isElement(node)) return false;
      if (!keptInlines.has(node)) {
        keptInlines.set(
          node,
          this.#isKeptInline(node, rule, readLayout, isKissIgnored)
        );
      }
      return keptInlines.get(node);
    };
    const getContentRole = (node) => {
      if (!Translator.isElement(node)) return "translate";
      if (!contentRoles.has(node))
        contentRoles.set(
          node,
          this.#getContentRole(
            node,
            rule,
            readLayout,
            ignoreSelector,
            isKeptInline
          )
        );
      return contentRoles.get(node);
    };
    const isPreserved = (node) => getContentRole(node) !== "translate";
    const isForcedBlock = (node) => this.#matchesBlockSelector(node, rule);
    const isBlock = (node) =>
      hasBlockLayout(
        node,
        isForcedBlock,
        isPreserved,
        readLayout,
        blockLayouts
      );
    return {
      ignoreSelector,
      readLayout,
      getContentRole,
      isKissIgnored,
      isKeptInline,
      isBlock,
      targetOptions: {
        ...rule,
        ignoreSelector,
        getLayout: readLayout,
        isBlock,
        isPreservedInline: isKeptInline,
        hasText: Translator.hasTextNode,
        wrapperClass: Translator.KISS_CLASS.warpper,
      },
    };
  }

  #targetOptions(rule = this.#rule) {
    return this.#createScanContext(rule).targetOptions;
  }

  #scanNode(rootNode, targetOptions = this.#targetOptions()) {
    if (this.#editorPaused) return;
    visitTranslationTargets(
      rootNode,
      {
        ...targetOptions,
        isLinkBoundary: (node) => this.#linkBoundaries.has(node),
      },
      (node) => this.#startObserveNode(node, targetOptions)
    );
  }

  // Read-only structural candidates, before language and request filtering.
  previewRule(rule = this.#rule) {
    const options = this.#targetOptions(rule);
    const targets = new Set();
    const roots = Array.from(
      document.querySelectorAll(rule.rootsSelector || "body")
    );
    roots.forEach((root) =>
      visitTranslationTargets(root, options, (node) => {
        if (node.nodeType === 1 && /\S/.test(node.textContent || ""))
          targets.add(node);
      })
    );
    return {
      targets: Array.from(targets),
      roots,
      ignoreSelector: options.ignoreSelector,
    };
  }

  ruleRangeContext(rule = this.#rule) {
    return {
      roots: Array.from(
        document.querySelectorAll(rule.rootsSelector || "body")
      ),
      ignoreSelector: this.#getIgnoreSelector(rule),
    };
  }

  beginRuleEditing() {
    const state = {
      enabled: this.#enabled,
      mouseHover: this.#mouseHoverEnabled,
      touchMode: this.#touchController?.mode || "off",
    };
    this.setRuleEditingPreview(false);
    return state;
  }

  setRuleEditingPreview(show) {
    if (show) {
      this.#editorPaused = false;
      this.enable();
    } else {
      this.#cleanupAllNodes();
      this.stop({ preserveInjector: true });
      this.#runId++;
      this.#editorPaused = true;
    }
  }

  endRuleEditing(state, restore = true) {
    this.stop({ preserveInjector: restore });
    this.#editorPaused = false;
    this.#rule.transOpen = state.enabled ? "true" : "false";
    this.#setting.mouseHoverSetting.useMouseHover = state.mouseHover;
    if (!restore) return;
    document.addEventListener(
      EVENT_FAVORITE_WORD_CHANGE,
      this.#boundFavoriteWordChange
    );
    document.addEventListener("mouseover", this.#boundFavoriteMouseOver);
    document.addEventListener("mouseout", this.#boundFavoriteMouseOut);
    this.#observeTranslatedLinkActivation();
    if (state.mouseHover) this.#enableMouseHover();
    this.#syncTransOnlyRevert();
    this.#run();
    this.setTouchMode(state.touchMode || "off");
  }

  // 处理一个待翻译的节点
  async #processNode(node, options = {}) {
    if (
      !this.#apiSetting ||
      this.#processedNodes.has(node) ||
      !Translator.isElementOrFragment(node) ||
      isInInlineHidden(node)
    ) {
      return;
    }

    if (options.valid && !options.valid()) return;
    // Invalid sources must not become processed/restorable hold targets.
    const sourceText = this.#getSourceText(node);
    if (this.#isInvalidText(sourceText)) return;
    if (
      this.#rule.highlightWords === OPT_HIGHLIGHT_WORDS_BOTH &&
      !this.#favoriteHighlightScopes.has(node)
    ) {
      this.#favoriteHighlightScopes.add(node);
      this.#highlightWordsDeeply(node);
    }
    const appliedRule = { ...this.#rule };
    this.#processedNodes.set(node, appliedRule);
    // 按住操作代次与 runId：语言检测等异步环节完成后据此判断任务是否已过期
    const generation = options.generation;
    const runId = this.#runId;
    if (generation !== undefined) {
      this.#holdProcessGenerations.set(node, generation);
    } else {
      this.#holdProcessGenerations.delete(node);
    }

    // 提前进行语言检测
    let deLang = "";
    const {
      fromLang = "auto",
      toLang,
      splitParagraph = OPT_SPLIT_PARAGRAPH_DISABLE,
      splitLength = 100,
    } = this.#rule;
    const {
      langDetector,
      skipLangs = [],
      translateVariants = true,
    } = this.#setting;
    if (fromLang === "auto") {
      // revert 529
      deLang = await tryDetectLang(sourceText, langDetector);
      // 语言检测期间可能发生了还原、重新触发或停止/重扫：
      // 任务已失效，不再创建译文容器或发起翻译请求。
      // 只撤销本任务的标记，不能清除重扫后新任务的状态。
      if (
        (options.valid && !options.valid()) ||
        runId !== this.#runId ||
        this.#processedNodes.get(node) !== appliedRule ||
        this.#editorPaused ||
        (generation !== undefined && generation !== this.#holdGeneration)
      ) {
        if (this.#processedNodes.get(node) === appliedRule) {
          this.#processedNodes.delete(node);
          this.#holdProcessGenerations.delete(node);
          // 重新开启时，视口同步可能已被旧标记跳过；此时补发当前任务。
          // 按住操作不能自动重试，关闭或离开视口的节点等待下次触发。
          if (
            !options.touch &&
            generation === undefined &&
            this.#enabled &&
            !this.#editorPaused &&
            node.isConnected &&
            this.#viewNodes.has(this.#linkViewportHost(node))
          ) {
            return this.#processNode(node);
          }
        }
        return;
      }
      if (generation !== undefined) {
        this.#holdProcessGenerations.delete(node);
      }
      if (
        deLang &&
        (isSameTranslationLanguage(deLang, toLang, translateVariants) ||
          skipLangs.includes(deLang))
      ) {
        // 保留处理状态，不做删除
        // this.#processedNodes.delete(node);
        return;
      }
    }

    // 切分长段落
    if (splitParagraph !== OPT_SPLIT_PARAGRAPH_DISABLE) {
      this.#splitTextNodesBySentence(node, splitParagraph, splitLength);
    }

    if (options.valid && !options.valid()) return;
    const translations = this.#translateChildGroups(
      Array.from(node.childNodes),
      node,
      deLang,
      options
    );
    if (options.touch) await Promise.all(translations);
  }

  #translateChildGroups(children, host, deLang, options) {
    const translations = [];
    let nodeGroup = [];
    const flushGroup = () => {
      if (!nodeGroup.length) return;
      translations.push(
        this.#translateNodeGroup(nodeGroup, host, deLang, options)
      );
      nodeGroup = [];
    };
    for (const child of children) {
      const shouldBreak = this.#shouldBreak(child);
      const shouldGroup =
        child.nodeType === Node.ELEMENT_NODE ||
        child.nodeType === Node.TEXT_NODE;
      if (shouldBreak) {
        flushGroup();
        if (
          this.#linkBoundaries.has(child) &&
          isPageScan(options) &&
          this.#getContentRole(child) === "translate"
        ) {
          this.#startObserveNode(child);
        }
      } else if (shouldGroup) {
        nodeGroup.push(child);
      }
    }
    flushGroup();
    return translations;
  }

  // 高亮词汇
  #highlightTextNode(textNode, wordRegex) {
    if (
      textNode.parentElement?.closest(
        `.${Translator.KISS_CLASS.highlight}, ${Translator.KISS_IGNORE_SELECTOR}`
      )
    ) {
      return;
    }

    wordRegex.lastIndex = 0;
    if (!wordRegex.test(textNode.textContent)) {
      return;
    }

    const fragments = textNode.textContent.split(wordRegex);
    const newNodes = [];

    fragments.forEach((fragment, i) => {
      if (!fragment) return;

      if (i % 2 === 1) {
        // 奇数索引是匹配到的关键词
        const bTag = document.createElement("b");
        bTag.className = Translator.KISS_CLASS.highlight;
        bTag.dataset.kissFavoriteWord = this.#normalizeFavoriteWord(fragment);
        bTag.style.cssText = this.#rule.highlightStyle || "";
        bTag.textContent = fragment;
        this.#skipMoNodes.add(bTag);
        newNodes.push(bTag);
      } else {
        // 偶数索引是普通文本
        const newTextNode = document.createTextNode(fragment);
        this.#skipMoNodes.add(newTextNode);
        newNodes.push(newTextNode);
      }
    });

    if (newNodes.length > 0) {
      // Marking new nodes alone does not suppress removal of the old source.
      this.#withIgnoredMutations([textNode.parentNode], () =>
        this.#replaceFavoriteSourceNode(textNode, newNodes)
      );
    }
  }

  #replaceFavoriteSourceNode(node, replacements) {
    const group = this.#favoriteSourceGroups.get(node);
    const index = group?.indexOf(node) ?? -1;
    if (index !== -1) {
      group.splice(index, 1, ...replacements);
      replacements.forEach((replacement) =>
        this.#favoriteSourceGroups.set(replacement, group)
      );
      this.#favoriteSourceGroups.delete(node);
    }
    node.replaceWith(...replacements);
  }

  // 高亮词汇
  #highlightWordsDeeply(parentNode, words = this.#favWords) {
    if (!parentNode || words.length === 0) {
      return;
    }

    let wordRegex = this.#favoriteWordRegexes.get(words);
    if (!wordRegex) {
      wordRegex = new RegExp(
        `\\b(${words.map(escapeRegex).join("|")})\\b`,
        "gi"
      );
      this.#favoriteWordRegexes.set(words, wordRegex);
    }

    if (Translator.isElementOrFragment(parentNode)) {
      const walker = document.createTreeWalker(
        parentNode,
        NodeFilter.SHOW_TEXT,
        {
          acceptNode: (node) =>
            node.parentElement?.closest(
              `.${Translator.KISS_CLASS.highlight}, ${Translator.KISS_IGNORE_SELECTOR}`
            )
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_ACCEPT,
        },
        false
      );

      const nodesToProcess = [];
      let node;
      while ((node = walker.nextNode())) {
        nodesToProcess.push(node);
      }

      nodesToProcess.forEach((textNode) => {
        this.#highlightTextNode(textNode, wordRegex);
      });
    } else if (parentNode.nodeType === Node.TEXT_NODE) {
      this.#highlightTextNode(parentNode, wordRegex);
    }
  }

  #normalizeFavoriteWord(word) {
    return typeof word === "string" ? word.trim().toLowerCase() : "";
  }

  #dedupeFavoriteWords(words) {
    const seen = new Set();
    return (Array.isArray(words) ? words : []).filter((word) => {
      const normalized = this.#normalizeFavoriteWord(word);
      if (!normalized || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });
  }

  #releaseDetachedFavoriteScopes(removedParents) {
    // Check final connectivity after same-batch moves. Internal moves into
    // legacy template backups have already been excluded by #isIgnoredMutation.
    const stack = [];
    for (const node of removedParents.keys()) {
      if (node.nodeType === Node.ELEMENT_NODE && !node.isConnected) {
        stack.push(node);
      }
    }

    // Limit cleanup to removed subtrees even on pages with thousands of scopes.
    while (stack.length && this.#favoriteHighlightScopes.size) {
      const node = stack.pop();
      this.#favoriteHighlightScopes.delete(node);
      for (
        let child = node.firstElementChild;
        child;
        child = child.nextElementSibling
      ) {
        stack.push(child);
      }
      if (
        node instanceof HTMLTemplateElement &&
        node.classList.contains(Translator.KISS_CLASS.backup)
      ) {
        stack.push(node.content);
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        // 移除 Shadow DOM 宿主时不会触发其内部 MutationObserver，需一并递归释放
        const shadowRoot = this.#getShadowRoot(node);
        if (shadowRoot) {
          stack.push(shadowRoot);
        }
      }
    }
  }

  #handleFavoriteWordChange(event) {
    const { word, isFavorite } = event.detail || {};
    const normalized = this.#normalizeFavoriteWord(word);
    if (!normalized || typeof isFavorite !== "boolean") return;

    if (isFavorite) {
      if (
        !this.#favWords.some(
          (item) => this.#normalizeFavoriteWord(item) === normalized
        )
      ) {
        this.#favWords = [...this.#favWords, word.trim()];
      }
    } else {
      this.#favWords = this.#favWords.filter(
        (item) => this.#normalizeFavoriteWord(item) !== normalized
      );
    }

    if (!hasFavoriteHighlights(this.#rule.highlightWords)) return;

    const scopes = new Set(this.#favoriteHighlightScopes);
    const hiddenWrappers = [];
    this.#favoriteHighlightScopes.forEach((scope) => {
      this.#findTranslationWrappers(scope).forEach((wrapper) => {
        const backup = this.#getTranslationBackup(wrapper);
        if (backup?.content.childNodes.length) {
          scopes.add(backup.content);
          return;
        }
        const data = this.#translationNodes.get(wrapper);
        // 悬浮临时还原中的原文当前可见且译文已隐藏，不可再次就地隐藏导致双向不可见
        if (data?.isHide && wrapper !== this.#transOnlyRevertTarget) {
          hiddenWrappers.push([wrapper, data]);
        }
      });
    });

    // 就地隐藏的文本节点当前值为空，更新收藏词高亮前临时还原，更新后再就地隐藏
    hiddenWrappers.forEach(([wrapper, data]) => {
      this.#restoreOriginal(wrapper, data);
    });
    try {
      if (isFavorite) {
        // Share one cache key across scopes without compiling the full list.
        const addedWords = [word.trim()];
        scopes.forEach((scope) => {
          this.#highlightWordsDeeply(scope, addedWords);
        });
      } else {
        this.#removeFavoriteWordHighlights(normalized, scopes);
      }
    } finally {
      hiddenWrappers.forEach(([wrapper, data]) => {
        if (
          wrapper.isConnected &&
          this.#translationNodes.get(wrapper)?.isHide &&
          wrapper !== this.#transOnlyRevertTarget
        ) {
          this.#removeOriginal(data, wrapper);
        }
      });
    }
  }

  #removeFavoriteWordHighlights(
    normalizedWord,
    scopes = this.#favoriteHighlightScopes
  ) {
    const highlightSelector = `.${Translator.KISS_CLASS.highlight}`;
    const highlights = new Set();
    const collect = (node) => {
      if (
        (normalizedWord === undefined ||
          node.dataset.kissFavoriteWord === normalizedWord) &&
        !node.closest(Translator.KISS_IGNORE_SELECTOR)
      ) {
        highlights.add(node);
      }
    };
    scopes.forEach((scope) => {
      if (scope.matches?.(highlightSelector)) collect(scope);
      scope.querySelectorAll?.(highlightSelector).forEach(collect);
    });

    highlights.forEach((highlight) => {
      const textNode = document.createTextNode(highlight.textContent || "");
      this.#skipMoNodes.add(textNode);
      // Merging can remove an adjacent source node that was never highlighted.
      this.#withIgnoredMutations([highlight.parentNode], () => {
        this.#replaceFavoriteSourceNode(highlight, [textNode]);
        this.#mergeFavoriteHighlightText(textNode);
      });
    });
  }

  #mergeFavoriteHighlightText(textNode) {
    let mergedNode = textNode;
    const group = this.#favoriteSourceGroups.get(textNode);
    const previous = mergedNode.previousSibling;
    if (
      previous?.nodeType === Node.TEXT_NODE &&
      this.#favoriteSourceGroups.get(previous) === group
    ) {
      this.#skipMoNodes.add(previous);
      previous.nodeValue += mergedNode.nodeValue;
      this.#replaceFavoriteSourceNode(mergedNode, []);
      mergedNode = previous;
    }

    const next = mergedNode.nextSibling;
    if (
      next?.nodeType === Node.TEXT_NODE &&
      this.#favoriteSourceGroups.get(next) === group
    ) {
      this.#skipMoNodes.add(mergedNode);
      mergedNode.nodeValue += next.nodeValue;
      this.#replaceFavoriteSourceNode(next, []);
    }
  }

  #isFavoriteHighlightInScope(highlight) {
    for (const scope of this.#favoriteHighlightScopes) {
      if (scope === highlight || scope.contains?.(highlight)) return true;
    }
    return false;
  }

  // 切分文本段落
  #splitTextNodesBySentence(parentNode, splitParagraph, splitLength) {
    const sentenceEndRegexForSplit = /[。！？]+|[.?!]+(?=\s+|$)/g;

    [...parentNode.childNodes].forEach((node) => {
      if (node.nodeType !== Node.TEXT_NODE || node.textContent.trim() === "") {
        return;
      }

      const text = node.textContent;
      const parts = [];
      let lastIndex = 0;
      let match;

      while ((match = sentenceEndRegexForSplit.exec(text)) !== null) {
        let realEndIndex = match.index + match[0].length;
        while (realEndIndex < text.length && /\s/.test(text[realEndIndex])) {
          realEndIndex++;
        }
        parts.push(text.substring(lastIndex, realEndIndex));
        lastIndex = realEndIndex;
        sentenceEndRegexForSplit.lastIndex = realEndIndex;
      }
      if (lastIndex < text.length) {
        parts.push(text.substring(lastIndex));
      }

      const validParts = parts.filter((part) => part.trim().length > 0);
      if (validParts.length <= 1) {
        return;
      }

      const newNodes = validParts.map((part) => {
        const newNode = document.createTextNode(part);
        this.#skipMoNodes.add(newNode);
        return newNode;
      });

      // Sentence splitting changes DOM structure without changing the source.
      this.#withIgnoredMutations([parentNode], () =>
        node.replaceWith(...newNodes)
      );
    });

    const sentenceEndRegexForTest = /(?:[。！？?!]+|(?<!\d)\.)\s*$/;
    let textLength = 0;

    [...parentNode.childNodes].forEach((node) => {
      if (this.#getParagraphAuxiliaryRole(node)) return;
      // 文本长度与句末判断同 #getSourceText 过滤口径：元素子节点统一走
      // getInlineVisibleText（auxiliary + 共享跳过谓词），KISS UI / 忽略
      // 元素（含无元素子级的叶子元素）文本不计数、不参与句末判断；文本
      // 节点维持 textContent 原状。
      const text =
        node.nodeType === Node.ELEMENT_NODE
          ? getInlineVisibleText(
              node,
              (element) =>
                Boolean(this.#getParagraphAuxiliaryRole(element)) ||
                this.#isInlineContentSkipped(element)
            )
          : node.textContent;
      textLength += text.length;

      const isSentenceEnd = sentenceEndRegexForTest.test(text);
      if (
        !isSentenceEnd ||
        node.nextSibling?.nodeName?.toUpperCase() === "BR"
      ) {
        return;
      }

      if (
        splitParagraph === OPT_SPLIT_PARAGRAPH_PUNCTUATION ||
        (splitParagraph === OPT_SPLIT_PARAGRAPH_TEXTLENGTH &&
          textLength >= splitLength)
      ) {
        textLength = 0;

        const br = document.createElement("br");
        br.className = Translator.KISS_CLASS.br;
        this.#skipMoNodes.add(br);

        this.#withIgnoredMutations([parentNode], () => node.after(br));
      }
    });
  }

  #cleanupSourceArtifacts(parentNode, scanContext = null) {
    if (!parentNode) return;
    const stack = [parentNode];
    while (stack.length) {
      const current = stack.pop();
      this.#withIgnoredMutations([current], () => {
        for (const child of Array.from(current.children)) {
          if (
            this.#rule.highlightWords === OPT_HIGHLIGHT_WORDS_AFTERTRANS &&
            child.classList.contains(Translator.KISS_CLASS.highlight)
          ) {
            child.replaceWith(document.createTextNode(child.textContent));
          } else if (child.classList.contains(Translator.KISS_CLASS.br)) {
            child.remove();
          } else if (!this.#shouldBreak(child, true, scanContext)) {
            stack.push(child);
          }
        }
        // normalize() also descends into independent paragraphs and can change
        // their saved source nodes. Merge only this unit's inline source, and
        // never merge hidden Text nodes so sibling groups keep their identity and cache.
        for (const child of Array.from(current.childNodes)) {
          if (
            child.nodeType === Node.TEXT_NODE &&
            child.parentNode === current &&
            !hiddenOriginalText.has(child)
          ) {
            while (
              child.nextSibling?.nodeType === Node.TEXT_NODE &&
              !hiddenOriginalText.has(child.nextSibling)
            ) {
              const next = child.nextSibling;
              child.nodeValue += next.nodeValue;
              next.remove();
            }
          }
        }
      });
    }
  }

  #isIndependentTranslationSubtree(node, scanContext = null) {
    if (this.#linkBoundaries.has(node)) return true;
    if (
      !Translator.isElementOrFragment(node) ||
      !this.#shouldBreak(node, false, scanContext)
    )
      return false;
    if (this.#rule.autoScan === "true")
      return this.#isBlockNode(node, scanContext);
    // Selected descendants are separate units in manual mode too. Their
    // enclosing cards can move without changing the selected source.
    return (
      node.matches?.(this.#rule.selector) ||
      Boolean(node.querySelector(this.#rule.selector))
    );
  }

  // Only inline keep elements may bypass configurable ignores inside a paragraph.
  #isKeptInline(
    node,
    rule = this.#rule,
    readLayout = getNodeLayout,
    isKissIgnoredFn = null
  ) {
    if (!Translator.isElement(node)) return false;
    const selector = rule.keepSelector;
    // 规则合并后可能没有需要保留的元素，避免遍历时反复匹配空选择器并抛异常。
    if (typeof selector !== "string" || !selector.trim()) return false;
    try {
      return (
        node.matches(selector) &&
        !node.matches(NON_CONTENT_SELECTOR) &&
        // 只对保留候选查找 UI 祖先，普通节点在扫描热路径上直接短路。
        !(isKissIgnoredFn
          ? isKissIgnoredFn(node)
          : this.#isKissIgnoredNode(node)) &&
        !["hidden", "block"].includes(readLayout(node)) &&
        !this.#matchesBlockSelector(node, rule)
      );
    } catch (err) {
      logger
        .child("translator")
        .warn("keepSelector match error", selector, err);
      return false;
    }
  }

  /**
   * 不生成布局盒的节点作为辅助节点，不因标签类型中断段落。
   * @param {Node} node 待判断的节点。
   * @returns {"boundary" | "auxiliary" | undefined}
   *   `"boundary"` 表示在此结束当前翻译组。
   *   `"auxiliary"` 表示保留在原文节点组中，继续分组，且节点内容不送翻。
   *   `undefined` 表示交由常规段落边界规则处理。
   */
  #getParagraphAuxiliaryRole(node, scanContext = null) {
    if (!Translator.isElement(node)) return undefined;
    const isKissIgnored = scanContext
      ? scanContext.isKissIgnored(node)
      : this.#isKissIgnoredNode(node);
    if (
      this.#matchesBlockSelector(node) ||
      isKissIgnored ||
      node.localName === this.#translationTagName
    )
      return "boundary";
    const contentRole = scanContext
      ? scanContext.getContentRole(node)
      : this.#getContentRole(node);
    if (contentRole !== "skip") return undefined;
    const hidden = scanContext
      ? scanContext.readLayout(node) === "hidden"
      : isInlineHidden(node);
    if (hidden || node.matches(PARAGRAPH_METADATA_SELECTOR)) return "auxiliary";
    if (
      Translator.TAGS.BREAK_LINE.has(node.tagName) ||
      this.#isBlockNode(node, scanContext)
    )
      return "boundary";
    return "auxiliary";
  }

  // Group boundaries and recursion stops differ: skipped inline subtrees are
  // retained in the source group, but cleanup must never enter them.
  #shouldBreak(node, breakAtAuxiliary = false, scanContext = null) {
    if (this.#linkBoundaries.has(node)) return true;
    if (!Translator.isElementOrFragment(node)) return false;
    const auxiliaryRole = this.#getParagraphAuxiliaryRole(node, scanContext);
    if (auxiliaryRole) return breakAtAuxiliary || auxiliaryRole === "boundary";
    const kept = scanContext
      ? scanContext.isKeptInline(node)
      : this.#isKeptInline(node);
    if (kept) return false;
    if (Translator.TAGS.BREAK_LINE.has(node.nodeName?.toUpperCase()))
      return true;
    if (this.#rule.autoScan === "true")
      return this.#isBlockNode(node, scanContext);
    return Boolean(
      node.matches?.(this.#rule.selector) ||
        node.querySelector?.(this.#rule.selector)
    );
  }

  // 判断行内 <a> 是否仅包含保留的行内后代（如 <a><code>...</code></a> 或
  // <a><span><code>...</code></span></a>），且不含任何待翻译的非空白文本。
  #isKeptOnlyInlineLink(node) {
    if (
      !Translator.isElement(node) ||
      node.tagName?.toUpperCase() !== "A" ||
      ["hidden", "block"].includes(getNodeLayout(node)) ||
      this.#matchesBlockSelector(node)
    ) {
      return false;
    }

    let hasKeptDescendant = false;
    const walk = (parent) => {
      for (const child of parent.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          if (child.textContent.trim()) return false;
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE || isInlineHidden(child)) {
          continue;
        }
        const role = this.#getContentRole(child);
        if (role === "skip") continue;
        if (role === "keep") {
          hasKeptDescendant = true;
          continue;
        }
        if (
          Translator.TAGS.BREAK_LINE.has(child.tagName?.toUpperCase()) ||
          this.#isBlockNode(child)
        ) {
          return false;
        }
        if (!walk(child)) return false;
      }
      return true;
    };

    return walk(node) && hasKeptDescendant;
  }

  // 判断序列化后的文本在去除富文本包装标签和替换占位符后是否已无待翻译文本
  // （若包含本地术语替换占位符则保留，确保术语译文仍能正常渲染）
  #isPlaceholderOnlyText(text, placeholderMap, placeholderConfig) {
    if (typeof text !== "string" || !placeholderConfig) return false;
    if (placeholderMap) {
      for (const value of placeholderMap.values()) {
        if (
          typeof value === "string" &&
          value.includes(Translator.KISS_CLASS.term)
        ) {
          return false;
        }
      }
    }
    const { openRegex, closeRegex, placeholderRegex } = placeholderConfig;
    const stripped = text
      .replace(openRegex, "")
      .replace(closeRegex, "")
      .replace(placeholderRegex, "")
      .trim();
    return stripped.length === 0;
  }

  // 过滤文本
  #isInvalidText(text) {
    if (typeof text !== "string") {
      return true;
    }

    const trimmedText = text.trim();

    if (!trimmedText) {
      return true;
    }

    // 文本长度
    if (
      trimmedText.length < this.#setting.minLength ||
      trimmedText.length > this.#setting.maxLength
    ) {
      return true;
    }

    // 单个非字母数字字符。
    if (trimmedText.length === 1 && !trimmedText.match(/[a-zA-Z]/)) {
      return true;
    }

    // 只是一个数字
    if (!isNaN(parseFloat(trimmedText)) && isFinite(trimmedText)) {
      return true;
    }

    // 正则匹配
    if (this.#combinedSkipsRegex.test(trimmedText)) {
      return true;
    }

    return false;
  }

  // 将不同来源的异常统一转成可展示、可复制的纯文本错误信息
  #formatTranslateError(error) {
    if (error instanceof Error) {
      const tag = error.name ? `[${error.name}]` : "[UnknownError]";
      const msg = error.message ? ` ${error.message}` : "";
      return `${tag}${msg}\n${error.stack || ""}`;
    }

    if (typeof error === "string") {
      return error;
    }

    try {
      const jsonText = JSON.stringify(error);
      return jsonText || String(error);
    } catch (_) {
      return String(error);
    }
  }

  // 将文本写入剪贴板；当 Clipboard API 不可用时，回退到临时文本框复制
  async #copyText(text) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }

    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.cssText =
      "position: fixed; left: -9999px; top: 0; opacity: 0;";

    document.body.appendChild(textarea);
    try {
      textarea.focus();
      textarea.select();
      document.execCommand("copy");
    } finally {
      textarea.remove();
    }
  }

  // 创建带错误信息浮层的重试按钮，浮层内支持直接复制错误内容
  #createRetryErrorNode(errorText, onRetry) {
    const i18n = newI18n(this.#setting.uiLang || "zh");
    const copyText = i18n("copy", "Copy");
    const isDarkMode =
      this.#setting.darkMode === "dark" ||
      (this.#setting.darkMode === "auto" &&
        window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    const panelBg = isDarkMode ? "#1f1f23" : "#ffffff";
    const panelText = isDarkMode
      ? "rgba(255, 255, 255, 0.82)"
      : "rgba(0, 0, 0, 0.78)";
    const panelBorder = isDarkMode
      ? "rgba(32, 156, 238, 0.45)"
      : "rgba(32, 156, 238, 0.28)";
    const panelShadow = isDarkMode
      ? "0 8px 24px rgba(0, 0, 0, 0.42)"
      : "0 8px 24px rgba(0, 0, 0, 0.16)";
    const errorColor = isDarkMode ? "#ff8a80" : "#d32f2f";
    const buttonBg = isDarkMode
      ? "rgba(32, 156, 238, 0.14)"
      : "rgba(32, 156, 238, 0.08)";
    const buttonHoverBg = isDarkMode
      ? "rgba(32, 156, 238, 0.24)"
      : "rgba(32, 156, 238, 0.16)";

    const container = document.createElement("span");
    container.style.cssText =
      "position: relative; display: inline-flex; align-items: center; vertical-align: middle;";

    const retryIcon = createRetrySVG();
    retryIcon.classList.add(Translator.KISS_CLASS.retry);
    retryIcon.setAttribute("role", "button");
    retryIcon.setAttribute("tabindex", "0");

    const panel = document.createElement("span");
    panel.className = "notranslate";
    panel.setAttribute("data-kiss-ui", "");
    panel.setAttribute("translate", "no");
    panel.style.cssText = [
      "position: fixed",
      "left: 0",
      "top: 0",
      "z-index: 2147483647",
      "display: none",
      "box-sizing: border-box",
      "width: max-content",
      "max-width: min(420px, calc(100vw - 16px))",
      "max-height: 240px",
      "overflow: auto",
      "padding: 10px 10px 8px 12px",
      `border: 1px solid ${panelBorder}`,
      "border-left: 3px solid #209CEE",
      "border-radius: 6px",
      `background: ${panelBg}`,
      `color: ${panelText}`,
      `box-shadow: ${panelShadow}`,
      "font-size: 12px",
      "line-height: 1.5",
      "font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      "white-space: pre-wrap",
      "overflow-wrap: anywhere",
      "user-select: text",
      "visibility: hidden",
    ].join("; ");

    const message = document.createElement("span");
    message.textContent = errorText;
    message.style.cssText = `color: ${errorColor};`;

    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.textContent = copyText;
    copyButton.style.cssText = [
      "display: flex",
      "align-items: center",
      "justify-content: center",
      "width: fit-content",
      "margin-top: 8px",
      "padding: 3px 8px",
      "border: 1px solid rgba(32, 156, 238, 0.35)",
      "border-radius: 4px",
      `background: ${buttonBg}`,
      "color: #209CEE",
      "font-size: 12px",
      "line-height: 1.4",
      "font-weight: 500",
      "cursor: pointer",
      "transition: background 0.2s ease, border-color 0.2s ease",
    ].join("; ");
    copyButton.addEventListener("mouseenter", () => {
      copyButton.style.background = buttonHoverBg;
      copyButton.style.borderColor = "rgba(32, 156, 238, 0.55)";
    });
    copyButton.addEventListener("mouseleave", () => {
      copyButton.style.background = buttonBg;
      copyButton.style.borderColor = "rgba(32, 156, 238, 0.35)";
    });
    copyButton.addEventListener("click", async (e) => {
      e.stopPropagation();
      e.preventDefault();

      try {
        await this.#copyText(errorText);
        copyButton.textContent = "OK";
        setTimeout(() => {
          copyButton.textContent = copyText;
        }, 800);
      } catch (copyErr) {
        logger
          .child("translator")
          .error("copy translate error: ", this.#formatTranslateError(copyErr));
      }
    });

    let hideTimer = null;

    const clearHideTimer = () => {
      if (!hideTimer) return;
      clearTimeout(hideTimer);
      hideTimer = null;
    };

    // 浮层挂到 body，避免被正文节点的 stacking context 或 overflow 裁剪。
    const updatePanelPosition = () => {
      if (!container.isConnected) {
        hidePanel();
        return;
      }

      const anchorRect = container.getBoundingClientRect();
      const viewportGap = 8;
      const panelGap = 6;
      const panelRect = panel.getBoundingClientRect();
      const panelWidth = panelRect.width;
      const panelHeight = panelRect.height;
      const maxLeft = window.innerWidth - panelWidth - viewportGap;
      const maxTop = window.innerHeight - panelHeight - viewportGap;

      let left = anchorRect.left;
      let top = anchorRect.bottom + panelGap;

      if (top > maxTop) {
        top = anchorRect.top - panelHeight - panelGap;
      }

      panel.style.left = `${Math.max(viewportGap, Math.min(left, maxLeft))}px`;
      panel.style.top = `${Math.max(viewportGap, Math.min(top, maxTop))}px`;
      panel.style.visibility = "visible";
    };

    const showPanel = () => {
      clearHideTimer();
      if (!panel.isConnected) {
        document.body.appendChild(panel);
      }
      panel.style.display = "block";
      panel.style.visibility = "hidden";
      updatePanelPosition();
      window.addEventListener("scroll", updatePanelPosition, true);
      window.addEventListener("resize", updatePanelPosition);
    };

    const hidePanel = () => {
      clearHideTimer();
      window.removeEventListener("scroll", updatePanelPosition, true);
      window.removeEventListener("resize", updatePanelPosition);
      panel.style.display = "none";
      panel.style.visibility = "hidden";
      panel.remove();
    };

    const hidePanelSoon = () => {
      clearHideTimer();
      hideTimer = setTimeout(() => {
        const activeElement = document.activeElement;
        if (
          container.matches(":hover") ||
          panel.matches(":hover") ||
          container.contains(activeElement) ||
          panel.contains(activeElement)
        ) {
          return;
        }

        hidePanel();
      }, 80);
    };

    container.addEventListener("mouseenter", showPanel);
    container.addEventListener("mouseleave", hidePanelSoon);
    container.addEventListener("focusin", showPanel);
    container.addEventListener("focusout", (e) => {
      if (panel.contains(e.relatedTarget)) return;
      if (container.contains(e.relatedTarget)) return;
      hidePanelSoon();
    });
    panel.addEventListener("mouseenter", showPanel);
    panel.addEventListener("mouseleave", hidePanelSoon);
    panel.addEventListener("focusin", showPanel);
    panel.addEventListener("focusout", (e) => {
      if (container.contains(e.relatedTarget)) return;
      if (panel.contains(e.relatedTarget)) return;
      hidePanelSoon();
    });
    retryIcon.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      hidePanel();
      onRetry();
    });
    retryIcon.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.stopPropagation();
      e.preventDefault();
      hidePanel();
      onRetry();
    });

    panel.appendChild(message);
    panel.appendChild(copyButton);
    container.appendChild(retryIcon);

    return container;
  }

  // 翻译内联节点
  // options.blockDisplay 为 true 时（按住鼠标左键触发），译文以独立块的形式
  // 显示在原文下方，并留出上下间距（margin: 8px 0），便于对照阅读。
  async #translateNodeGroup(nodes, hostNode, deLang, options = {}) {
    if (options.valid && !options.valid()) return;
    if (isInInlineHidden(hostNode)) return;
    const currentRunId = this.#runId;
    const signal = this.#translationController.signal;
    const {
      transTag,
      textStyle,
      transOnly,
      termsStyle,
      textExtStyle,
      selectStyle,
      parentStyle,
      grandStyle,
      // detectRemote,
      toLang,
      // skipLangs = [],
      highlightWords,
      transOrder = "original-first",
      wrapOriginal,
      originalTextStyle,
    } = options.touch
      ? { ...this.#rule, transOnly: "false", transOrder: "original-first" }
      : this.#rule;
    if (hasFavoriteHighlights(highlightWords)) {
      nodes.forEach((node) => this.#favoriteSourceGroups.set(node, nodes));
    }
    const {
      newlineLength,
      // langDetector，
    } = this.#setting;
    const parentNode = hostNode.parentElement;
    const hideOrigin = transOnly === "true";
    // 在 try 外声明，供 catch 分支判断本译文容器是否已被还原移除
    let wrapper = null;

    try {
      const selectedApi = options.touch
        ? this.#hoverBubbleApiSetting
        : this.#apiSetting;
      if (!selectedApi) return;
      const placeholderConfig = this.#getPlaceholderConfig(selectedApi);
      const requestScene = {
        ...(options.touch ? this.#setting.mouseHoverSetting : this.#rule),
      };
      let terminology = this.#prepareRequestTerminology(selectedApi);
      if (terminology.then) terminology = await terminology;
      if (
        signal.aborted ||
        currentRunId !== this.#runId ||
        (options.valid && !options.valid())
      )
        return;
      const [processedString, placeholderMap, sourceLinks] =
        this.#serializeForTranslation(
          nodes,
          termsStyle,
          terminology,
          placeholderConfig,
          isPageScan(options)
        );
      if (sourceLinks.length) {
        const branches = getLinkBranches(sourceLinks, hostNode);
        if (branches.size) {
          // Wrapping a custom element (e.g. wrapOriginal) or moving it across
          // parents can trigger disconnectedCallback and reset its page state.
          branches.forEach((node) => this.#linkBoundaries.add(node));
          this.#translateChildGroups(nodes, hostNode, deLang, options);
          return;
        }
      }
      if (
        this.#isInvalidText(processedString) ||
        (placeholderMap.size > 0 &&
          this.#isPlaceholderOnlyText(
            processedString,
            placeholderMap,
            placeholderConfig
          ))
      )
        return;

      // Requests trim fragment edges. Retain separators next to links when
      // the original text is hidden and can no longer provide that space.
      const first = nodes[0];
      const last = nodes.at(-1);
      const leadingSpace =
        this.#linkBoundaries.has(first.previousSibling) &&
        /^\s/.test(first.textContent)
          ? " "
          : "";
      const trailingSpace =
        this.#linkBoundaries.has(last.nextSibling) &&
        /\s$/.test(last.textContent)
          ? " "
          : "";

      wrapper = document.createElement(this.#translationTagName);
      wrapper.className = `${Translator.KISS_CLASS.warpper} notranslate`;
      touchTranslationOwners.set(wrapper, hostNode);

      const inner = document.createElement(transTag);
      inner.lang = toLang;
      inner.className = `${Translator.KISS_CLASS.inner} ${this.#textClass[textStyle] || ""}`;
      if (textExtStyle?.trim()) {
        inner.style.cssText = textExtStyle; // 附加内联样式
      }
      inner.appendChild(createLoadingSVG());

      // 将 <br> 作为 wrapper 的子节点，以便 toggleTranslationOnly 统一管理
      if (options.blockDisplay) {
        wrapper.style.display = "block";
        wrapper.style.margin = "8px 0";
        wrapper.style.boxSizing = "border-box";
        wrapper.appendChild(inner);
      } else if (processedString.length > newlineLength) {
        const br = document.createElement("br");
        br.hidden = hideOrigin;
        if (transOrder === "translation-first") {
          // 译文在上：inner → br
          wrapper.appendChild(inner);
          wrapper.appendChild(br);
        } else {
          // 原文在上：br → inner
          wrapper.appendChild(br);
          wrapper.appendChild(inner);
        }
      } else {
        const space = document.createElement("span");
        space.textContent = " ";
        space.className = Translator.KISS_CLASS.space;
        space.hidden = hideOrigin;
        if (transOrder === "translation-first") {
          wrapper.appendChild(inner);
          wrapper.appendChild(space);
        } else {
          wrapper.appendChild(space);
          wrapper.appendChild(inner);
        }
      }

      const inserted = await this.#queueTranslationUpdate(hostNode, () => {
        if (
          (options.valid && !options.valid()) ||
          nodes.some((node) => node.parentNode !== hostNode)
        )
          return false;
        // 根据 transOrder 选项决定译文显示位置
        if (transOrder === "translation-first") {
          nodes[0].before(wrapper); // 译文在上
        } else {
          nodes[nodes.length - 1].after(wrapper); // 原文在上（默认）
        }
        return true;
      });
      if (!inserted || currentRunId !== this.#runId || !wrapper.isConnected)
        return;

      const streamRenderMode = selectedApi.streamRenderMode || "disabled";
      const isStreamRender =
        streamRenderMode !== "disabled" &&
        selectedApi.useStream &&
        supportsServiceFeature(selectedApi, "stream");

      let translationFinished = false;
      let renderedText;
      const renderTranslatedText = (text) => {
        if (text === renderedText) return;
        const html = this.#restoreFromTranslation(
          text,
          placeholderMap,
          placeholderConfig,
          selectedApi.apiType
        );
        inner.innerHTML = trustedTypesHelper.createHTMLWithMathJax(
          `${leadingSpace}${html}${trailingSpace}`
        );
        if (sourceLinks.length) {
          const attribute = this.#linkSourceAttribute;
          inner.querySelectorAll(`a[${attribute}]`).forEach((link) => {
            const source = sourceLinks[Number(link.getAttribute(attribute))];
            link.removeAttribute(attribute);
            if (source && link.hasAttribute("href")) {
              translatedLinkSources.set(link, source);
            }
          });
        }
        renderedText = text;
      };

      // Only realtime mode displays unfinished text, at most once per frame.
      let rafId = null;
      let pendingText = "";
      let hasFirstChunk = false;
      const innerRef = inner;

      // 异步刷新临时文本缓冲区到 DOM 中
      const flushPendingText = () => {
        if (!hasFirstChunk) {
          innerRef.textContent = "";
          innerRef.appendChild(document.createTextNode(pendingText));
          hasFirstChunk = true;
        } else {
          const textNode = innerRef.firstChild;
          if (textNode) {
            textNode.nodeValue = pendingText; // 直接修改 TextNode 的 nodeValue 避免触发表单级 Reflow
          }
        }
        rafId = null;
      };

      // 流式 Chunk 回调函数
      const onStreamChunk = isStreamRender
        ? (chunk) => {
            // 防过期控制，若本轮翻译请求已因用户点击关闭或被新请求覆盖，则立刻抛弃
            if (this.#runId !== currentRunId) return;
            // 容器已被还原移除时同样停止流式写入，避免向脱离文档的节点空转渲染
            if (!wrapper.isConnected || (options.valid && !options.valid()))
              return;
            const { text, isComplete, isSegmentComplete } = chunk;
            if (!text || isComplete || translationFinished) return;

            // A complete segment can be shown while the provider validates
            // the rest of the batch. Final results use the same renderer below.
            if (isSegmentComplete) {
              if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
              }
              this.#queueTranslationUpdate(hostNode, () => {
                if (
                  translationFinished ||
                  !wrapper.isConnected ||
                  (options.valid && !options.valid())
                )
                  return;
                renderTranslatedText(text);
              }).catch((err) =>
                logger.child("translator").warn("segment preview failed", err)
              );
            } else if (streamRenderMode === "realtime") {
              pendingText = text;
              if (!rafId) {
                // 开启 RAF 排队渲染
                rafId = requestAnimationFrame(flushPendingText);
              }
            }
          }
        : null;

      // 2. 发起真实的翻译网络请求
      // 区域模式按住触发可能一次翻译几十个单元，先获取并发名额再发请求，
      // 把同时在途的请求数限制在 #holdRequestLimit 内，避免打满服务端限流配额。
      if (options.limitConcurrency) {
        const wait = this.#acquireHoldRequestSlot();
        if (wait) await wait;
        // 等待并发名额期间，容器可能已被第二次按住还原移除；
        // 重新检查后丢弃任务并释放名额，避免把已还原的文本外发给翻译服务
        if (!wrapper.isConnected || (options.valid && !options.valid())) {
          this.#releaseHoldRequestSlot();
          return;
        }
      }
      let translatedText;
      let isSameLang;
      try {
        const result = await this.#translateFetch(
          processedString,
          deLang,
          onStreamChunk,
          selectedApi,
          signal,
          true,
          terminology,
          requestScene
        );
        translatedText = result.trText;
        isSameLang = result.isSame;
      } finally {
        translationFinished = true;
        if (rafId !== null) cancelAnimationFrame(rafId);
        if (options.limitConcurrency) {
          this.#releaseHoldRequestSlot();
        }
      }

      if (this.#runId !== currentRunId) {
        throw new Error("Request terminated");
      }

      // 还原/清理（如区域模式按住第二次）可能已把本译文容器从文档移除，
      // 此时丢弃过期结果：继续执行会把包裹/就地隐藏原文等 DOM 变更作用到已还原的
      // 原文上（仅译文模式下原文会被错误隐藏），并把脱离文档的 wrapper 重新
      // 登记进 #translationNodes 造成状态泄漏。
      if (!wrapper.isConnected || (options.valid && !options.valid())) return;

      // 如果翻译文本为空，或者识别出来的源语言与目标语言一致，则移除临时的翻译 Loading 容器
      if (!translatedText || isSameLang) {
        await this.#queueTranslationUpdate(hostNode, () => {
          touchTranslationOwners.delete(wrapper);
          wrapper.remove();
        }, [wrapper]);
        return;
      }

      await this.#queueTranslationUpdate(
        hostNode,
        () => {
          if (!wrapper.isConnected || (options.valid && !options.valid()))
            return;
          // The display mode may change while the response waits for a frame.
          const hideOrigin = !options.touch && this.#rule.transOnly === "true";
          const separator = wrapper.querySelector(
            `:scope > br, :scope > .${Translator.KISS_CLASS.space}`
          );
          if (separator) separator.hidden = hideOrigin;
          renderTranslatedText(translatedText);

          let originalWrapper = null;
          if (wrapOriginal === "true") {
            originalWrapper = this.#wrapOriginalNodes(nodes, originalTextStyle);
          }

          const translationData = {
            nodes,
            originalWrapper,
            isHide: hideOrigin,
          };
          this.#translationNodes.set(wrapper, translationData);

          // 高亮词汇需在就地隐藏之前执行，避免文本节点置空后无法匹配收藏词
          if (highlightWords === OPT_HIGHLIGHT_WORDS_AFTERTRANS) {
            this.#favoriteHighlightScopes.add(hostNode);
            [...nodes].forEach((node) => this.#highlightWordsDeeply(node));
          }

          if (hideOrigin) {
            this.#removeOriginal(translationData, wrapper);
          }

          // 附加样式
          this.#appendCssText(hostNode, selectStyle, "selectStyle");
          this.#appendCssText(parentNode, parentStyle, "parentStyle");
          this.#appendCssText(
            parentNode?.parentElement,
            grandStyle,
            "grandStyle"
          );
          // 依据 Chrome MV3 合规要求，已移除 transEndHook 动态脚本执行；保留兼容读取不报错。
        },
        nodes
      );
    } catch (err) {
      if (
        signal.aborted ||
        currentRunId !== this.#runId ||
        (options.valid && !options.valid())
      )
        return;
      // 容器已被还原移除时丢弃过期失败结果，避免 “Request terminated” 分支的
      // #cleanupDirectTranslations(hostNode) 误删宿主上随后产生的新译文，
      // 也避免在已脱离文档的容器里渲染重试按钮。
      if (wrapper && !wrapper.isConnected) return;

      const errorText = this.#formatTranslateError(err);
      logger.child("translator").error("translate group error: ", errorText);
      if (!wrapper) {
        this.#processedNodes.delete(hostNode);
        return;
      }
      if (err?.message === "Request terminated") {
        this.#cleanupDirectTranslations(hostNode);
        return;
      }

      // 失败重试按钮
      try {
        // 只处理本次请求自己的 wrapper：宿主上可能还有其他分组已成功的译文
        const inner = wrapper.querySelector(`.${Translator.KISS_CLASS.inner}`);
        if (inner) {
          inner.textContent = "";
          const retryNode = this.#createRetryErrorNode(errorText, () => {
            this.#withViewportAnchor(() => {
              touchTranslationOwners.delete(wrapper);
              wrapper.remove();
            });
            this.#processedNodes.delete(hostNode);
            this.#translateNodeGroup(nodes, hostNode, deLang, options);
          });
          inner.appendChild(retryNode);
        }
      } catch (retryErr) {
        logger.child("translator").warn("retry icon error: ", retryErr.message);
        this.#cleanupDirectTranslations(hostNode);
      }
    }
  }

  // 获取悬停气泡的样式，如果用户未设置则使用默认样式
  #handleFavoriteMouseOver(event) {
    const eventTarget = event.composedPath?.()[0] || event.target;
    const highlight = eventTarget.closest?.(
      `.${Translator.KISS_CLASS.highlight}`
    );
    if (!highlight || !this.#isFavoriteHighlightInScope(highlight)) return;
    if (highlight.contains(event.relatedTarget)) return;

    this.#hoverPointer = { x: event.clientX, y: event.clientY };
    if (this.#favoriteHoverTarget === highlight) return;

    this.#hideHoverBubble();
    this.#favoriteHoverTarget = highlight;
    this.#favoriteHoverTimer = setTimeout(() => {
      this.#favoriteHoverTimer = null;
      this.#showFavoriteWordTooltip(highlight);
    }, 300);
  }

  #handleFavoriteMouseOut(event) {
    const eventTarget = event.composedPath?.()[0] || event.target;
    const highlight = eventTarget.closest?.(
      `.${Translator.KISS_CLASS.highlight}`
    );
    if (!highlight || !this.#isFavoriteHighlightInScope(highlight)) return;
    if (highlight.contains(event.relatedTarget)) return;
    if (this.#favoriteHoverTarget === highlight) {
      this.#hideHoverBubble();
    }
  }

  #clearFavoriteHoverTimer() {
    if (this.#favoriteHoverTimer) {
      clearTimeout(this.#favoriteHoverTimer);
      this.#favoriteHoverTimer = null;
    }
  }

  async #showFavoriteWordTooltip(highlight) {
    if (
      this.#favoriteHoverTarget !== highlight ||
      !highlight.isConnected ||
      !this.#isFavoriteHighlightInScope(highlight)
    ) {
      return;
    }

    const word = (
      (highlight.closest(`.${Translator.KISS_CLASS.warpper}`) &&
        highlight.dataset.kissFavoriteWord) ||
      highlight.textContent ||
      ""
    ).trim();
    const i18n = newI18n(this.#setting.uiLang || "zh");
    const currentRunId = ++this.#hoverBubbleRunId;
    this.#hoverBubbleTarget = highlight;
    this.#showFavoriteBubble(
      i18n("favorite_word_lookup_loading", "Looking up..."),
      "loading"
    );

    if (!/^[a-zA-Z]+(?:['’][a-zA-Z]+)?$/.test(word)) {
      this.#showFavoriteBubble(
        i18n(
          "favorite_word_lookup_unavailable",
          "Dictionary lookup is unavailable for this word."
        ),
        "unavailable"
      );
      return;
    }

    const enDict = this.#setting.tranboxSetting?.enDict;
    if (!OPT_DICT_MAP.has(enDict)) {
      this.#showFavoriteBubble(
        i18n(
          "favorite_word_lookup_unavailable",
          "Dictionary lookup is unavailable for this word."
        ),
        "unavailable"
      );
      return;
    }

    try {
      const rawResult =
        enDict === OPT_DICT_BING
          ? await apiMicrosoftDict(word)
          : await apiYoudaoDict(word);
      if (
        this.#hoverBubbleRunId !== currentRunId ||
        this.#hoverBubbleTarget !== highlight
      ) {
        return;
      }

      const result = this.#normalizeFavoriteDictionaryResult(
        enDict,
        rawResult,
        word
      );
      if (result.definitions.length === 0) {
        this.#showFavoriteBubble(
          i18n("favorite_word_definition_not_found", "No definition found."),
          "empty"
        );
        return;
      }

      this.#showFavoriteBubble(
        this.#createFavoriteDictionaryNode(result),
        "ready"
      );
    } catch (err) {
      if (
        this.#hoverBubbleRunId !== currentRunId ||
        this.#hoverBubbleTarget !== highlight
      ) {
        return;
      }
      logger.child("translator").warn("favorite word lookup failed", err);
      this.#showFavoriteBubble(
        i18n("favorite_word_lookup_failed", "Failed to load definition."),
        "error"
      );
    }
  }

  #normalizeFavoriteDictionaryResult(enDict, data, fallbackWord) {
    if (enDict === OPT_DICT_BING) {
      return {
        word: data?.word || fallbackWord,
        phonetics: (data?.aus || [])
          .filter(({ phonetic }) => phonetic)
          .map(({ key, phonetic }) => `${key ? `${key} ` : ""}[${phonetic}]`),
        definitions: (data?.trs || [])
          .filter(({ def }) => def)
          .map(({ pos, def }) => ({ pos, text: def })),
      };
    }

    const wordData = data?.ec?.word;
    const phonetics = [];
    if (wordData?.ukphone) phonetics.push(`英 [${wordData.ukphone}]`);
    if (wordData?.usphone) phonetics.push(`美 [${wordData.usphone}]`);
    return {
      word: wordData?.["return-phrase"] || fallbackWord,
      phonetics,
      definitions: (wordData?.trs || [])
        .filter(({ tran }) => tran)
        .map(({ pos, tran }) => ({ pos, text: tran })),
    };
  }

  #createFavoriteDictionaryNode({ word, phonetics, definitions }) {
    const container = document.createElement("div");
    const title = document.createElement("div");
    title.style.cssText = "font-weight: 700; margin-bottom: 6px;";
    title.textContent = word;
    container.appendChild(title);

    if (phonetics.length > 0) {
      const phonetic = document.createElement("div");
      phonetic.style.cssText = "opacity: 0.75; margin-bottom: 6px;";
      phonetic.textContent = phonetics.join("  ");
      container.appendChild(phonetic);
    }

    definitions.forEach(({ pos, text }) => {
      const definition = document.createElement("div");
      definition.style.cssText = "margin: 3px 0;";
      definition.textContent = `${pos ? `[${pos}] ` : ""}${text}`;
      container.appendChild(definition);
    });

    return container;
  }

  #showFavoriteBubble(content, state) {
    this.#showHoverBubble(content, state);
    this.#hoverBubbleNode?.style.setProperty("max-height", "60vh", "important");
    this.#hoverBubbleNode?.style.setProperty("overflow-y", "auto", "important");
  }

  #getHoverBubbleStyle() {
    const userStyle =
      this.#setting.mouseHoverSetting?.bubbleStyle ||
      DEFAULT_MOUSE_HOVER_BUBBLE_STYLE;
    const normalizedUserStyle = userStyle.trim().replace(/;+$/, "");
    return `${normalizedUserStyle};
position: fixed !important;
z-index: 2147483647 !important;
box-sizing: border-box !important;
pointer-events: none !important;
white-space: pre-wrap !important;
overflow-wrap: anywhere !important;`;
  }

  // 确保悬停气泡的 DOM 元素存在并已挂载到 body
  #ensureHoverBubble() {
    if (this.#hoverBubbleNode?.isConnected) {
      return this.#hoverBubbleNode;
    }

    const bubble = document.createElement("div");
    bubble.className = `${Translator.KISS_CLASS.hoverBubble} notranslate`;
    bubble.setAttribute("role", "tooltip");
    document.body.appendChild(bubble);
    this.#hoverBubbleNode = bubble;

    return bubble;
  }

  // 计算并更新悬停气泡的位置，使其跟随鼠标且不溢出视口
  #positionHoverBubble() {
    const bubble = this.#hoverBubbleNode;
    if (!bubble) return;

    const gap = 12;
    const viewportGap = 8;
    let left = this.#hoverPointer.x + gap;
    let top = this.#hoverPointer.y + gap;

    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;

    const rect = bubble.getBoundingClientRect();
    const maxLeft = window.innerWidth - rect.width - viewportGap;
    const maxTop = window.innerHeight - rect.height - viewportGap;

    left = Math.max(viewportGap, Math.min(left, maxLeft));
    top = Math.max(viewportGap, Math.min(top, maxTop));

    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;
  }

  // 显示悬停气泡内容并更新其状态与位置
  #showHoverBubble(content, state = "ready") {
    const bubble = this.#ensureHoverBubble();
    bubble.style.cssText = this.#getHoverBubbleStyle();
    bubble.dataset.state = state;
    bubble.replaceChildren(
      content instanceof Node ? content : document.createTextNode(content)
    );
    bubble.hidden = false;
    this.#positionHoverBubble();
  }

  // 隐藏并移除悬停气泡，同时通过递增 RunId 废弃正在进行的翻译请求
  #hideHoverBubble() {
    this.#clearHoverOriginalTimer();
    this.#clearFavoriteHoverTimer();
    this.#hoverBubbleRunId++;
    this.#hoverBubbleTarget = null;
    this.#favoriteHoverTarget = null;
    if (this.#hoverBubbleNode) {
      this.#hoverBubbleNode.remove();
      this.#hoverBubbleNode = null;
    }
  }

  // 气泡模式下翻译目标节点，处理请求竞态与错误边界
  async #translateHoverBubbleNode(node) {
    const signal = this.#translationController.signal;
    this.#clearHoverOriginalTimer();
    if (!this.#hoverBubbleApiSetting) {
      this.#hideHoverBubble();
      return;
    }
    if (!Translator.isElementOrFragment(node)) return;
    if (this.#hoverBubbleTarget === node && this.#hoverBubbleNode) return;

    const text = this.#getBubbleSourceText(node);
    if (this.#isInvalidText(text)) {
      this.#hideHoverBubble();
      return;
    }

    const currentRunId = ++this.#hoverBubbleRunId;
    this.#hoverBubbleTarget = node;
    this.#showHoverBubble(createLoadingSVG(), "loading");

    try {
      let deLang = "";
      const { fromLang = "auto", toLang } = this.#rule;
      const {
        langDetector,
        skipLangs = [],
        translateVariants = true,
      } = this.#setting;
      if (fromLang === "auto") {
        deLang = await tryDetectLang(text, langDetector);
        if (
          deLang &&
          (isSameTranslationLanguage(deLang, toLang, translateVariants) ||
            skipLangs.includes(deLang))
        ) {
          if (this.#hoverBubbleRunId === currentRunId) {
            this.#hideHoverBubble();
          }
          return;
        }
      }

      if (
        this.#hoverBubbleRunId !== currentRunId ||
        this.#hoverBubbleTarget !== node
      ) {
        return;
      }

      const selectedApi = this.#hoverBubbleApiSetting;
      let terminology = this.#prepareRequestTerminology(selectedApi);
      if (terminology.then) terminology = await terminology;
      if (
        signal.aborted ||
        this.#hoverBubbleRunId !== currentRunId ||
        this.#hoverBubbleTarget !== node
      )
        return;
      const { trText, isSame } = await this.#translateFetch(
        text,
        deLang,
        null,
        selectedApi,
        signal,
        false,
        terminology
      );
      if (
        signal.aborted ||
        this.#hoverBubbleRunId !== currentRunId ||
        this.#hoverBubbleTarget !== node
      ) {
        return;
      }

      if (!trText || isSame) {
        this.#hideHoverBubble();
        return;
      }

      // 气泡以纯文本渲染，开启后将模型输出的行内 LaTeX 转成可读的 Unicode
      const bubbleText = Array.isArray(trText) ? trText[0] : trText;
      this.#showHoverBubble(
        this.#setting.parseLatex ? parseMathInText(bubbleText) : bubbleText
      );
    } catch (err) {
      if (
        signal.aborted ||
        this.#hoverBubbleRunId !== currentRunId ||
        this.#hoverBubbleTarget !== node
      ) {
        return;
      }
      this.#showHoverBubble(this.#formatTranslateError(err), "error");
    }
  }

  get #linkSourceAttribute() {
    return `data-${this.#eventName.toLowerCase().replace(/[^a-z0-9-]/g, "")}-link`;
  }

  // 处理节点转为翻译字符串
  #serializeForTranslation(
    nodes,
    termsStyle,
    terminology,
    placeholderConfig,
    preserveLinks
  ) {
    const preserveFavoriteHighlights =
      this.#rule.highlightWords === OPT_HIGHLIGHT_WORDS_BOTH &&
      this.#rule.hasRichText === "true";
    const termEntries =
      terminology?.resolved.normalEntries || this.#termEntries;
    const termMatcher = terminology
      ? terminology.matcher
      : this.#termMatcher || this.#combinedTermsRegex;
    let replaceCounter = 0; // {{n}}
    let wrapCounter = 0; // <tagn>
    const placeholderMap = new Map();
    const { startDelimiter, endDelimiter } = placeholderConfig;
    const newlinePreserveCache = new Map();
    const sourceLinks = [];
    const linkSourceAttribute = this.#linkSourceAttribute;
    const markClonedLink = (source, clone) => {
      if (
        preserveLinks &&
        source instanceof HTMLAnchorElement &&
        source.hasAttribute("href")
      ) {
        clone.setAttribute(linkSourceAttribute, sourceLinks.length);
        sourceLinks.push(source);
      }
    };

    const pushReplace = (html) => {
      replaceCounter++;
      const placeholder = `${startDelimiter}${replaceCounter}${endDelimiter}`;
      placeholderMap.set(placeholder, html);
      return placeholder;
    };

    const traverse = (node, preserveLayout = false) => {
      if (isInlineHidden(node)) return "";
      if (
        node.nodeType !== Node.ELEMENT_NODE &&
        node.nodeType !== Node.TEXT_NODE
      ) {
        return "";
      }

      // 文本节点
      if (node.nodeType === Node.TEXT_NODE) {
        let text = normalizeRenderedTextNode(node, newlinePreserveCache);

        // 专业术语替换：matcher 一次物化（热路径零编译），applyTermReplace 内部重置 lastIndex
        if (termMatcher) {
          const { output } = applyTermReplace(
            text,
            termEntries,
            (termEntry, fullMatch) => {
              const termValue = termEntry.value;
              return pushReplace(
                `<i class="${Translator.KISS_CLASS.term}" style="${termsStyle}">${termValue || fullMatch}</i>`
              );
            },
            termMatcher
          );
          text = output;
        }

        return escapeHTML(text);
      }

      // 元素节点
      if (node.nodeType === Node.ELEMENT_NODE) {
        const contentRole = this.#getContentRole(node);
        if (contentRole === "skip") return "";
        const preserveLink =
          preserveLinks &&
          node instanceof HTMLAnchorElement &&
          node.hasAttribute("href");

        // Atomic inline boxes share the surrounding sentence, but their inner
        // layout must survive reconstruction (e.g. Google's counter-flips).
        // DOMPurify unwraps custom/unknown shells, so flatten their layout
        // descendants too instead of exposing blocks in the surrounding text.
        const preserveStructure =
          this.#rule.hasRichText === "true" &&
          !node.localName.includes("-") &&
          !(node instanceof HTMLUnknownElement) &&
          (preserveLayout || getNodeLayout(node) === "atomic");

        // 只有双向高亮模式会把收藏词标记作为行内富文本发送。
        if (
          node.classList.contains(Translator.KISS_CLASS.highlight) &&
          !preserveFavoriteHighlights
        ) {
          return Array.from(node.childNodes, (child) =>
            traverse(child, preserveStructure)
          ).join("");
        }

        const keptInline =
          contentRole === "keep" || this.#isKeptOnlyInlineLink(node);

        if (keptInline && node.matches('mjx-container.MathJax[jax="SVG"]')) {
          const copy = node.previousElementSibling;
          const math = copy?.firstElementChild;
          if (
            copy?.classList.contains(MATH_ACCESSIBILITY_COPY_CLASS) &&
            math?.localName === "math"
          ) {
            // MathJax SVG 的字形引用会被清洗。用同一公式的原生 MathML 回填，
            // 保留 mathjax_ignore，避免维基重新渲染，并去掉与原文冲突的 ID。
            const formula = math.cloneNode(true);
            formula.removeAttribute("id");
            formula.querySelectorAll("[id]").forEach((child) => {
              child.removeAttribute("id");
            });
            return pushReplace(formula.outerHTML);
          }
        }

        if (
          (this.#rule.hasRichText === "true" &&
            Translator.TAGS.REPLACE.has(node.tagName)) ||
          keptInline ||
          // node.matches(this.#ignoreSelector) ||
          !node.textContent.trim()
        ) {
          const serializedNode = cloneWithoutInlineHidden(node, markClonedLink);
          serializedNode
            .querySelectorAll(
              `${Translator.KISS_IGNORE_SELECTOR}, ${NON_CONTENT_SELECTOR}`
            )
            .forEach((child) => child.remove());
          // SVG 公式的字形引用 <use> 会被清洗，译文里只能看到读屏用的 MathML 副本。
          // 拆掉副本的外壳，否则 MathJax 样式会把它隐藏，公式就变成空白。
          serializedNode
            .querySelectorAll("mjx-assistive-mml")
            .forEach((copy) => {
              if (!copy.closest('mjx-container[jax="CHTML"]')) {
                copy.replaceWith(...copy.childNodes);
              }
            });
          if (!preserveFavoriteHighlights) {
            serializedNode
              .querySelectorAll(`.${Translator.KISS_CLASS.highlight}`)
              .forEach((child) => child.replaceWith(...child.childNodes));
          }
          if (
            node.tagName?.toUpperCase() === "IMG" ||
            node.tagName?.toUpperCase() === "SVG"
          ) {
            const width = node.offsetWidth;
            const height = node.offsetHeight;
            if (width > 0) {
              serializedNode.style.width = `${width}px`;
            }
            if (height > 0) {
              serializedNode.style.height = `${height}px`;
            }
          }
          return pushReplace(serializedNode.outerHTML);
        }

        let innerContent = "";
        node.childNodes.forEach((child) => {
          try {
            innerContent += traverse(child, preserveStructure);
          } catch (err) {
            logger
              .child("translator")
              .warn("traverse child error", child.nodeName, err);
          }
        });

        if (
          preserveLink ||
          (this.#rule.hasRichText === "true" &&
            (preserveStructure ||
              Translator.TAGS.WARP.has(node.tagName?.toUpperCase())))
        ) {
          wrapCounter++;
          const { tagName, format } = placeholderConfig;

          // Snapshot the shell before an asynchronous request or DOM update.
          const attributes = Array.from(node.attributes, ({ name, value }) => [
            name,
            value,
          ]);
          if (preserveLink) {
            // The source ID stays in local reconstruction data, outside the
            // translation request. It remains stable even if labels reorder.
            attributes.push([linkSourceAttribute, String(sourceLinks.length)]);
            sourceLinks.push(node);
          }
          placeholderMap.set(`TAG_${wrapCounter}`, {
            tagName: node.localName,
            attributes,
          });

          // 生成占位符
          let startPlaceholder, endPlaceholder;
          if (format === "attribute") {
            // 属性格式：<a i=1>content</a>
            startPlaceholder = `<${tagName} i=${wrapCounter}>`;
            endPlaceholder = `</${tagName}>`;
          } else {
            // 简洁格式：<a1>content</a1>
            startPlaceholder = `<${tagName}${wrapCounter}>`;
            endPlaceholder = `</${tagName}${wrapCounter}>`;
          }

          return `${startPlaceholder}${innerContent}${endPlaceholder}`;
        }

        return innerContent;
      }

      return "";
    };

    let processedString = nodes
      .map((node) => traverse(node))
      .join("")
      .trim();

    // 先清理整个翻译片段两端的源码排版空白，只保护正文内部的 Tab。
    // 不能逐个 trim 文本节点，否则会破坏行内元素之间的必要空格。
    processedString = processedString.replace(/\t/g, () => pushReplace("&#9;"));

    return [processedString, placeholderMap, sourceLinks];
  }

  // 将翻译后的文本与之前序列化时抽离的 HTML 占位符、标签和术语映射进行合并还原，恢复原网页的富文本格式与 DOM 结构
  #restoreFromTranslation(
    translatedText,
    placeholderMap,
    placeholderConfig,
    apiType
  ) {
    // 原始 DOM br 仍在映射中；只先恢复接口用来传递正文 LF 的 br。
    if (apiType === OPT_TRANS_GOOGLE_2 || apiType === OPT_TRANS_BUILTINAI) {
      translatedText = decodeHTMLLineBreaks(translatedText);
    }
    if (!placeholderMap.size) {
      return translatedText;
    }

    if (!translatedText) return "";

    const { safeTag, openRegex, closeRegex, tagRegex, splitPlaceholderRegex } =
      placeholderConfig;
    const restoreAttr = "data-kiss-restore";
    let textToParse = translatedText;
    let result = translatedText;

    try {
      // 有的翻译服务会把富文本标签插在数字占位符中间，例如 {{1}<i2>}。
      // 只合并当前请求已知的占位符，并保留被移出的标签及其顺序。
      textToParse = textToParse.replace(splitPlaceholderRegex, (match) => {
        const tags = match.match(tagRegex);
        if (!tags) return match;
        const placeholder = match.replace(tagRegex, "");
        return placeholderMap.has(placeholder)
          ? placeholder + tags.join("")
          : match;
      });

      // 1. 规范化占位符：将不同翻译源返回的不同占位标签（如 <a1>... </a1> 或 <span i=1>...）统一替换为统一的临时标记格式 `<span data-kiss-restore="序号">`
      textToParse = textToParse.replace(
        openRegex,
        `<${safeTag} ${restoreAttr}="$1">`
      );
      textToParse = textToParse.replace(closeRegex, `</${safeTag}>`);

      // 2. DOM 静态解析：使用 DOMParser 将规范后的 HTML 字符串解析成一个虚拟 DOM 树，以便精确操作和避免正则嵌套标签还原出错的问题
      const parser = new DOMParser();
      const doc = parser.parseFromString(
        trustedTypesHelper.createHTML(textToParse),
        "text/html"
      );

      // 3. 查找所有临时标记节点
      const selector = `${safeTag}[${restoreAttr}]`;
      const placeholders = Array.from(doc.querySelectorAll(selector));

      // Rebuild from the leaves in this inert document. Parsing individual
      // table fragments would strip cells/rows without their parent context.
      // The complete tree is sanitized before insertion into the live page.
      placeholders.reverse().forEach((node) => {
        const index = node.getAttribute(restoreAttr);
        if (index) {
          const shell = placeholderMap.get(`TAG_${index}`);
          if (shell) {
            const element = doc.createElement(shell.tagName);
            for (const [name, value] of shell.attributes) {
              element.setAttribute(name, value);
            }
            while (node.firstChild) element.appendChild(node.firstChild);
            node.replaceWith(element);
          }
        }
      });

      // 获取还原完毕后的富文本 HTML 字符串
      result = doc.body.innerHTML;
    } catch (e) {
      logger
        .child("translator")
        .warn("DOMParser restore failed, fallback to raw", e);
      // 如果 DOMParser 解析出错（比如翻译源返回了破碎的 HTML 片段），则回退，继续尝试用正则直接替换普通占位符
    }

    // 5. 还原普通无语义占位符（如术语、Tab、行内图片或不可翻译标记 {{1}}、{{2}} 等）
    result = result.replace(
      placeholderConfig.placeholderRegex,
      (match) => placeholderMap.get(match) || match
    );

    return result;
  }

  // Keep each request's matcher, glossary and API signature on the same snapshot.
  #prepareRequestTerminology(api = {}) {
    const sources = [...terminologySourceList(this.#rule), api];
    const key = JSON.stringify(
      sources.map(({ terms, aiTerms, termsList }) => [
        terms || "",
        aiTerms || "",
        termsList || [],
      ])
    );
    if (this.#requestTerminologySnapshots.has(key))
      return this.#requestTerminologySnapshots.get(key);
    const compile = (tables) => {
      const resolved = compileTerminology(sources, tables);
      return {
        tables,
        resolved,
        matcher: buildTermsMatcher(resolved.normalEntries),
      };
    };
    const ids = sources.flatMap((source) => source.termsList || []);
    if (
      !ids.length ||
      (this.#terminologyReady &&
        ids.every((id) =>
          [...terminologySourceList(this.#rule), this.#apiSetting || {}].some(
            (source) => source.termsList?.includes(id)
          )
        ))
    ) {
      const snapshot = compile(
        ids.length ? this.#terminologyTables : EMPTY_TERMINOLOGY_TABLES
      );
      this.#requestTerminologySnapshots.set(key, snapshot);
      return snapshot;
    }
    const pending = loadTerminologySnapshot(sources)
      .then(compile)
      .finally(() => {
        if (this.#requestTerminologySnapshots.get(key) === pending)
          this.#requestTerminologySnapshots.delete(key);
      });
    this.#requestTerminologySnapshots.set(key, pending);
    return pending;
  }

  // 发起翻译请求
  async #translateFetch(
    text,
    deLang = "",
    onStreamChunk = null,
    apiSettingOverride = null,
    signal = this.#translationController.signal,
    normalTermsApplied = true,
    terminology = null,
    sceneOverride = null
  ) {
    const { toLang } = this.#rule;
    const fromLang = deLang || this.#rule.fromLang;
    const hoverScene = apiSettingOverride && this.#setting.mouseHoverSetting;
    const scene = sceneOverride || hoverScene || this.#rule;
    const selectedApi = apiSettingOverride || this.#apiSetting;
    if (!selectedApi || selectedApi.isDisabled) {
      return Promise.reject(
        new Error("No enabled translation service is available.")
      );
    }
    const rawApiSetting = { ...selectedApi };
    if (!terminology) {
      terminology = this.#prepareRequestTerminology(rawApiSetting);
      if (terminology.then) terminology = await terminology;
    }
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");

    const apiSetting = resolveApiPromptSettings(
      withScenePrompt(rawApiSetting, scene),
      this.#setting.prompts,
      this.#setting.subtitleSetting
    );

    const glossary = { ...terminology.resolved.glossary };

    const args = {
      text,
      fromLang,
      toLang,
      apiSetting,
      glossary,
      onStreamChunk,
      textFormat: "html",
      scene: this.#rule,
      terminologyTables: terminology.tables,
      normalTermsApplied,
      onTerminologyWarning: (this.#terminologyWarning ||=
        terminologyWarningHandler(this.#setting.uiLang)),
      translateVariants: this.#setting.translateVariants,
    };

    // 依据 Chrome MV3 合规要求，已停用 transStartHook 动态脚本执行；
    // 若本地规则仍残留旧 Hook，阻断请求避免在用户不知情时误发至原默认服务。
    if (
      typeof this.#rule.transStartHook === "string" &&
      this.#rule.transStartHook.trim()
    ) {
      const err = new Error(
        "LEGACY_HOOK_UNSUPPORTED: transStartHook is no longer supported. Please review and save your rule settings."
      );
      err.code = "LEGACY_HOOK_UNSUPPORTED";
      throw err;
    }
    // Hooks and request preparation may finish after this session was cancelled.
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    return apiTranslate({ ...args, signal });
  }

  #cancelTranslationRequests() {
    this.#requestTerminologySnapshots.clear();
    this.#runId++;
    this.#translationController.abort();
    this.#translationController = new AbortController();
    this.#hideHoverBubble();
  }

  // Collect direct wrappers before callers move or remove them. Most hosts
  // have no translation on the first scan, so allocate only on a match.
  #findTranslationWrappers(parentNode) {
    let wrappers;
    for (
      let child = parentNode.firstElementChild;
      child;
      child = child.nextElementSibling
    ) {
      if (child.classList?.contains(Translator.KISS_CLASS.warpper)) {
        (wrappers ??= []).push(child);
      }
    }
    return wrappers ?? EMPTY_TRANSLATION_WRAPPERS;
  }

  // 清理所有插入的译文dom
  #cleanupAllNodes() {
    this.#cancelTranslationUpdates();
    this.#rootNodes.forEach((root) => this.#cleanupAllTranslations(root));
    this.#regionTranslatedNodes.forEach((node) => {
      if (node.isConnected) {
        this.#cleanupDirectTranslations(node);
      } else {
        this.#io?.unobserve?.(node);
        this.#observedNodes.delete(node);
        this.#viewNodes.delete(node);
      }
      this.#processedNodes.delete(node);
    });
    this.#regionTranslatedNodes.clear();
  }

  #cleanupTranslationElements(elements) {
    const wrappers = Array.from(elements);
    if (!wrappers.length) return;

    // 这些节点会在清理期间被移除或解包，不能作为最终的视口锚点
    const excludedAnchors = new Set(wrappers);
    wrappers.forEach((wrapper) => {
      const originalWrapper =
        this.#translationNodes.get(wrapper)?.originalWrapper;
      if (originalWrapper) excludedAnchors.add(originalWrapper);
    });

    this.#withViewportAnchor(() => {
      // Cleanup normalizes adjacent source text; that is our own write, not a
      // second page edit requiring another translation request.
      this.#withIgnoredMutations(
        wrappers.map((wrapper) => wrapper.parentNode),
        () => wrappers.forEach((el) => this.#removeTranslationElement(el))
      );
    }, excludedAnchors);
  }

  // 清理节点下面所有译文dom
  #cleanupAllTranslations(root, pendingWrappers = null) {
    this.#cancelTranslationUpdates((node) => root.contains(node));
    const wrappers = root.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`);
    if (pendingWrappers) {
      wrappers.forEach((wrapper) => pendingWrappers.add(wrapper));
    } else {
      this.#cleanupTranslationElements(wrappers);
    }
  }

  #collectUnitTranslations(root, scanContext, wrappers) {
    const hosts = new Set();
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      hosts.add(node);
      for (const child of node.children) {
        if (child.classList.contains(Translator.KISS_CLASS.warpper)) {
          wrappers.add(child);
        } else if (!this.#shouldBreak(child, true, scanContext)) {
          stack.push(child);
        }
      }
    }
    // Inline hosts can become part of their parent's source after an edit.
    // Invalidate their pending detection/rendering too, while leaving
    // independent descendant paragraphs and their saved source nodes intact.
    this.#cancelTranslationUpdates((node) => hosts.has(node));
    hosts.forEach((node) => this.#processedNodes.delete(node));
  }

  // 清理子节点译文dom
  #cleanupDirectTranslations(node) {
    this.#cancelTranslationUpdates((hostNode) => hostNode === node);
    this.#cleanupTranslationElements(this.#findTranslationWrappers(node));
  }

  #collectExistingTranslationNodes(wrapper) {
    const { transOrder = "original-first" } = this.#rule;
    const nodes = [];
    const isOriginalBefore = transOrder !== "translation-first";
    let current = isOriginalBefore
      ? wrapper.previousSibling
      : wrapper.nextSibling;

    if (current?.classList?.contains(Translator.KISS_CLASS.original)) {
      return [current];
    }

    while (current) {
      if (this.#shouldBreak(current)) break;

      if (
        current.nodeType === Node.ELEMENT_NODE ||
        current.nodeType === Node.TEXT_NODE
      ) {
        if (isOriginalBefore) {
          nodes.unshift(current);
        } else {
          nodes.push(current);
        }
      }

      current = isOriginalBefore
        ? current.previousSibling
        : current.nextSibling;
    }

    return nodes;
  }

  // 仅用于兼容历史版本或 Turbo 缓存残留的 <template> 原文备份
  #getTranslationBackup(wrapper) {
    return wrapper.querySelector(
      `:scope > template.${Translator.KISS_CLASS.backup}`
    );
  }

  #observeTranslatedLinkActivation(root = window) {
    for (const type of TRANSLATED_LINK_EVENTS) {
      root.addEventListener(type, this.#boundTranslatedLinkActivation, true);
    }
  }

  #removeTranslatedLinkActivation(root = window) {
    for (const type of TRANSLATED_LINK_EVENTS) {
      root.removeEventListener(type, this.#boundTranslatedLinkActivation, true);
    }
  }

  #syncTranslatedLinkAttributes(source, link, baseURI) {
    const href = source.getAttribute("href");
    let url;
    try {
      if (href !== null) url = new URL(href, baseURI);
    } catch {
      // A malformed or removed destination cannot be proxied.
    }
    const isWebLink = url?.protocol === "http:" || url?.protocol === "https:";
    if (!isWebLink) {
      if (href !== link.getAttribute("href")) link.removeAttribute("href");
      return null;
    }
    for (const attribute of ["href", "target", "download", "rel"]) {
      const value = source.getAttribute(attribute);
      if (value === null) link.removeAttribute(attribute);
      else if (value !== link.getAttribute(attribute))
        link.setAttribute(attribute, value);
    }
    return url;
  }

  #handleTranslatedLinkActivation(event) {
    const target = event.composedPath()[0];
    const link = target?.closest?.("a");
    if (!(link instanceof HTMLAnchorElement)) return;

    // A click inside the original anchor already reaches its listeners with
    // the original event. Only translated copies need to forward it.
    const source = translatedLinkSources.get(link);
    if (!source) return;

    const wrapper = target.closest(`.${Translator.KISS_CLASS.warpper}`);
    const host = touchTranslationOwners.get(wrapper);
    const data = this.#translationNodes.get(wrapper);
    if (!data || !host?.isConnected || wrapper.parentNode !== host) return;

    const backup = this.#getTranslationBackup(wrapper);
    const isBackedUp = backup?.content.contains(source);
    if (!isBackedUp && !host.contains(source)) return;

    const url = this.#syncTranslatedLinkAttributes(source, link, host.baseURI);
    if (!url) return;

    if (
      event.type !== "click" ||
      event.defaultPrevented ||
      !event.cancelable ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      source.hasAttribute("download")
    ) {
      return;
    }

    if (isBackedUp) {
      this.#activateBackedUpLink(wrapper, backup, source, link, url, event);
      return;
    }

    if (data.isHide || Boolean(source.closest?.(HIDDEN_ORIGINAL_SELECTOR))) {
      this.#activateConnectedSourceLink(host, source, link, url, event);
      return;
    }

    // Let the site's listeners cancel navigation on the original anchor,
    // including when the link would otherwise open another tab.
    if (!host.contains(source) || source.href !== url.href) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    source.click();
  }

  #dispatchSourceLinkActivation(host, source, event) {
    const targetWindow = host.ownerDocument?.defaultView || window;
    const sourceEvent = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: event.view ?? null,
      detail: event.detail,
      screenX: event.screenX,
      screenY: event.screenY,
      clientX: event.clientX,
      clientY: event.clientY,
      button: event.button,
      buttons: event.buttons,
    });

    let reachedWindow = false;
    let handledBySite = false;
    // Listen on targetWindow in the bubble phase so site handlers run first;
    // record whether they cancelled the event, then suppress the synthetic
    // click's default action so only the original trusted click navigates.
    const suppressSourceDefault = (e) => {
      if (e !== sourceEvent) return;
      reachedWindow = true;
      handledBySite = e.defaultPrevented;
      e.preventDefault();
    };
    targetWindow.addEventListener("click", suppressSourceDefault);
    let notCancelled = true;
    try {
      notCancelled = source.dispatchEvent(sourceEvent);
    } finally {
      targetWindow.removeEventListener("click", suppressSourceDefault);
    }

    const sourceNavigated = !reachedWindow && notCancelled;
    if (!reachedWindow) {
      handledBySite = !notCancelled;
    }
    return { handledBySite, sourceNavigated };
  }

  // 对就地隐藏或已接回宿主的原链接派发合成点击：让站点事件监听先运行并同步动态 href/download，
  // 若站点未拦截则放行原可信点击完成导航（保留用户手势与原生下载能力）。
  #activateConnectedSourceLink(host, source, link, url, event) {
    if (!host.contains(source) || source.href !== url.href) {
      return { sourceNavigated: false };
    }
    const { handledBySite, sourceNavigated } =
      this.#dispatchSourceLinkActivation(host, source, event);

    event.stopImmediatePropagation();
    const updatedUrl =
      !handledBySite && !sourceNavigated && host.contains(source)
        ? this.#syncTranslatedLinkAttributes(source, link, host.baseURI)
        : null;

    if (handledBySite || sourceNavigated || !updatedUrl) {
      event.preventDefault();
    }
    return { sourceNavigated };
  }

  // 兼容历史 <template> 原文备份中的链接激活（新译文均走就地隐藏路径）
  #activateBackedUpLink(wrapper, backup, source, link, url, event) {
    const host = wrapper.parentNode;
    const { content } = backup;
    const units = new Set(content.childNodes);
    const pending = temporarySourceMoves.get(host);
    const moves = pending || { added: new Set(), removed: new Set() };
    if (!pending) temporarySourceMoves.set(host, moves);
    units.forEach((node) => moves.added.add(node));

    // Give the original anchor its page ancestry for activation. Suppress
    // only the backup's own DOM moves so new content from the site is scanned.
    const data = this.#translationNodes.get(wrapper);
    const restoreBackup = () => {
      if (
        wrapper.parentNode !== host ||
        backup.parentNode !== wrapper ||
        this.#translationNodes.get(wrapper) !== data
      ) {
        return;
      }
      const restorePending = temporarySourceMoves.get(host);
      const restoreMoves = restorePending || {
        added: new Set(),
        removed: new Set(),
      };
      if (!restorePending) temporarySourceMoves.set(host, restoreMoves);
      for (const node of Array.from(host.childNodes)) {
        if (!units.has(node)) continue;
        restoreMoves.removed.add(node);
        content.appendChild(node);
      }
      if (!restorePending) {
        queueMicrotask(() => temporarySourceMoves.delete(host));
      }
      if (data.originalWrapper?.parentNode === content) {
        data.nodes = Array.from(data.originalWrapper.childNodes);
      } else {
        data.nodes = Array.from(content.childNodes);
        data.originalWrapper = null;
      }
    };

    let deferRestore = false;
    try {
      if (this.#rule.transOrder === "translation-first") wrapper.after(content);
      else wrapper.before(content);

      const { sourceNavigated } = this.#activateConnectedSourceLink(
        host,
        source,
        link,
        url,
        event
      );
      if (sourceNavigated) {
        deferRestore = true;
      }
    } finally {
      if (!pending) queueMicrotask(() => temporarySourceMoves.delete(host));
      if (deferRestore) {
        // Defer backup restoration to a macrotask so Firefox's asynchronous
        // link navigation task still sees the connected source anchor.
        setTimeout(restoreBackup, 0);
      } else {
        restoreBackup();
      }
    }
  }

  #getOriginalStyleClass(style) {
    return this.#textClass[style] || this.#textClass[OPT_STYLE_NONE] || "";
  }

  #wrapOriginalNodes(nodes, style) {
    if (!nodes?.length) return null;

    const parent = nodes[0].parentNode;
    if (!parent || nodes.some((node) => node.parentNode !== parent)) {
      return null;
    }

    const originalWrapper = document.createElement("span");
    originalWrapper.className = [
      Translator.KISS_CLASS.original,
      this.#getOriginalStyleClass(style),
    ]
      .filter(Boolean)
      .join(" ");

    this.#withIgnoredMutations([parent, originalWrapper], () => {
      nodes[0].before(originalWrapper);
      nodes.forEach((node) => originalWrapper.appendChild(node));
    });

    return originalWrapper;
  }

  #unwrapOriginal(originalWrapper) {
    if (!originalWrapper?.parentNode) return;

    const parent = originalWrapper.parentNode;
    this.#withIgnoredMutations([parent, originalWrapper], () => {
      originalWrapper.replaceWith(...originalWrapper.childNodes);
    });
  }

  #getOriginalUnits({ nodes = [], originalWrapper } = {}) {
    return originalWrapper ? [originalWrapper] : nodes;
  }

  #setOriginalStyle(originalWrapper, oldStyle, newStyle) {
    if (!originalWrapper) return;

    const oldClass = this.#getOriginalStyleClass(oldStyle);
    const newClass = this.#getOriginalStyleClass(newStyle);
    if (oldClass) originalWrapper.classList.remove(oldClass);
    if (newClass) originalWrapper.classList.add(newClass);
  }

  #isHiddenOriginalNode(node) {
    if (!node) return false;
    if (node.nodeType === Node.TEXT_NODE) {
      return hiddenOriginalText.has(node);
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      return node.getAttribute(HIDDEN_ORIGINAL_ATTR) === "true";
    }
    return false;
  }

  #tryAdoptExistingTranslationHost(hostNode) {
    if (!Translator.isElementOrFragment(hostNode)) return false;

    const wrappers = this.#findTranslationWrappers(hostNode);
    if (!wrappers.length) return false;
    // Rediscovery must retain the processing token used by pending DOM writes.
    if (this.#processedNodes.has(hostNode)) return true;

    wrappers.forEach((wrapper) => {
      if (touchTranslationOwners.has(wrapper))
        touchTranslationOwners.set(wrapper, hostNode);
      const backup = this.#getTranslationBackup(wrapper);
      const backupNodes = backup ? Array.from(backup.content.childNodes) : [];
      const hasBackupNodes = backupNodes.length > 0;
      const collectedNodes = hasBackupNodes
        ? backupNodes
        : this.#collectExistingTranslationNodes(wrapper);
      const originalWrapper = collectedNodes.find((node) =>
        node.classList?.contains(Translator.KISS_CLASS.original)
      );
      const nodes = originalWrapper
        ? Array.from(originalWrapper.childNodes)
        : collectedNodes;
      const isHide =
        hasBackupNodes ||
        collectedNodes.some((node) => this.#isHiddenOriginalNode(node));
      this.#translationNodes.set(wrapper, {
        nodes,
        originalWrapper,
        isHide,
      });
      if (isHide && !originalWrapper) {
        let hasHiddenText = false;
        nodes.forEach((node) => {
          if (
            node.nodeType === Node.TEXT_NODE &&
            hiddenOriginalText.has(node)
          ) {
            hiddenTextOwners.set(node, wrapper);
            hasHiddenText = true;
          }
        });
        if (hasHiddenText && !this.#wasNormalized(wrapper)) {
          this.#armNormalizeCanary(wrapper);
        }
      }
      if (hasFavoriteHighlights(this.#rule.highlightWords)) {
        nodes.forEach((node) => this.#favoriteSourceGroups.set(node, nodes));
      }
      nodes.forEach((node) => {
        if (node.nodeType === Node.ELEMENT_NODE) {
          this.#processedNodes.set(node, { ...this.#rule });
        }
      });
    });

    this.#processedNodes.set(hostNode, { ...this.#rule });
    this.#observedNodes.add(hostNode);
    this.#viewNodes.add(this.#linkViewportHost(hostNode));
    return true;
  }

  // 清理译文；视口锚点由批量清理方法统一维护
  #removeTranslationElement(el) {
    const parentElement = el.parentElement;
    this.#processedNodes.delete(parentElement);

    // 若待清理译文正处于悬浮临时还原态，同步清理引用避免后续 mouseout 死锁
    if (el === this.#transOnlyRevertTarget) {
      this.#clearTransOnlyRevertTimer();
      this.#transOnlyRevertTarget = null;
    }

    // 如果是仅显示译文模式，先恢复原文
    const data = this.#translationNodes.get(el);
    if (data?.isHide) {
      this.#restoreOriginal(el, data);
    } else {
      this.#clearNormalizeCanary(el);
    }
    if (data?.originalWrapper) {
      this.#unwrapOriginal(data.originalWrapper);
    }

    this.#translationNodes.delete(el);
    touchTranslationOwners.delete(el);
    el.remove();

    this.#cleanupSourceArtifacts(parentElement);
  }

  // 恢复原文（优先兼容历史 template 备份，默认就地恢复文本与元素可见性）
  #restoreOriginal(el, data) {
    const content = this.#getTranslationBackup(el)?.content;
    if (content?.hasChildNodes()) {
      const originalUnits = Array.from(content.childNodes);
      if (el !== this.#transOnlyRevertTarget) {
        // Restore the live backup in DOM order. A site may have already moved
        // individual source nodes to another position while the group was hidden.
        const { originalWrapper } = data;
        if (originalWrapper?.parentNode === content) {
          data.nodes = Array.from(originalWrapper.childNodes);
        } else {
          data.nodes = originalUnits;
          data.originalWrapper = null;
        }
      }
      const parent = el.parentElement;
      if (parent && originalUnits.length) {
        const sourceParents = originalUnits.map((node) => node.parentNode);
        this.#withIgnoredMutations([...sourceParents, parent], () => {
          const frag = document.createDocumentFragment();
          originalUnits.forEach((node) => {
            // 清理可能随 originalUnits 被移入 template 的残留未决 wrapper/loading 图标
            if (node.nodeType === Node.ELEMENT_NODE) {
              node
                .querySelectorAll?.(`.${Translator.KISS_CLASS.warpper}`)
                .forEach((w) => w.remove());
            }
            frag.appendChild(node);
          });
          if (this.#rule.transOrder === "translation-first") {
            el.after(frag);
          } else {
            el.before(frag);
          }
        });
      }
      return;
    }

    const originalUnits = this.#getOriginalUnits(data);
    if (!originalUnits.length) {
      this.#clearNormalizeCanary(el);
      return;
    }

    // 若宿主在仅译文隐藏期间调用了 parent.normalize()，浏览器会移除被置空的文本节点与哨兵；
    // 在还原原文前先将它们按原位重挂回宿主父容器，避免写回已脱离节点导致页面留白。
    if (this.#wasNormalized(el)) {
      this.#reattachNormalizedTextNodes(el, data, null, {
        suppressRemoved: true,
      });
    }
    this.#clearNormalizeCanary(el);

    const textTargets = originalUnits.filter(
      (node) => node.nodeType === Node.TEXT_NODE && hiddenOriginalText.has(node)
    );
    const restore = () => {
      originalUnits.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          if (hiddenOriginalText.has(node)) {
            const saved = hiddenOriginalText.get(node);
            hiddenOriginalText.delete(node);
            hiddenTextOwners.delete(node);
            // 若宿主框架已在隐藏期间写入新文本，保留新值不被旧原文覆盖
            if (node.nodeValue === "") {
              node.nodeValue = saved;
            }
          }
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          node.removeAttribute(HIDDEN_ORIGINAL_ATTR);
        }
      });
    };

    if (textTargets.length) {
      this.#withIgnoredMutations(textTargets, restore);
    } else {
      restore();
    }
  }

  // 在译文 wrapper 内放置空文本哨兵，用于识别宿主对父容器调用 normalize()
  #armNormalizeCanary(wrapper) {
    if (!wrapper) return;
    let canary = normalizeCanaries.get(wrapper);
    if (!canary) {
      canary = document.createTextNode("");
      normalizeCanaries.set(wrapper, canary);
    }
    if (canary.parentNode !== wrapper) {
      wrapper.appendChild(canary);
    }
  }

  #clearNormalizeCanary(wrapper) {
    if (!wrapper) return;
    const canary = normalizeCanaries.get(wrapper);
    if (canary) {
      normalizeCanaries.delete(wrapper);
      canary.remove();
    }
  }

  #wasNormalized(wrapper) {
    if (!wrapper) return false;
    const canary = normalizeCanaries.get(wrapper);
    return Boolean(canary && canary.parentNode === null);
  }

  // 判断被移除的空文本节点是否属于 normalize() 误清（而非框架主动 removeChild 或清空容器）
  #getNormalizedHiddenTextOwner(node, parent, externalHiddenTextMutations) {
    if (
      node.nodeType !== Node.TEXT_NODE ||
      node.parentNode !== null ||
      node.nodeValue !== "" ||
      externalHiddenTextMutations.has(node) ||
      !hiddenOriginalText.has(node)
    ) {
      return null;
    }
    const wrapper = hiddenTextOwners.get(node);
    if (!wrapper || wrapper === this.#transOnlyRevertTarget) return null;
    if (wrapper.parentNode !== parent || !parent?.isConnected) return null;
    const data = this.#translationNodes.get(wrapper);
    if (
      !data?.isHide ||
      data.originalWrapper ||
      !data.nodes?.includes(node) ||
      !this.#wasNormalized(wrapper)
    ) {
      return null;
    }
    return wrapper;
  }

  #recordTemporarySourceMove(parent, { added = [], removed = [] }) {
    if (!parent || (!added.length && !removed.length)) return;
    const pending = temporarySourceMoves.get(parent);
    const moves = pending || { added: new Set(), removed: new Set() };
    if (!pending) temporarySourceMoves.set(parent, moves);
    added.forEach((node) => moves.added.add(node));
    removed.forEach((node) => moves.removed.add(node));
    queueMicrotask(() => {
      added.forEach((node) => moves.added.delete(node));
      removed.forEach((node) => moves.removed.delete(node));
      if (
        !moves.added.size &&
        !moves.removed.size &&
        temporarySourceMoves.get(parent) === moves
      ) {
        temporarySourceMoves.delete(parent);
      }
    });
  }

  // 将因 parent.normalize() 被浏览器清理的就地隐藏空文本节点按原位重新挂回父容器
  #reattachNormalizedTextNodes(
    wrapper,
    data,
    hints = null,
    { suppressRemoved = false } = {}
  ) {
    const parent = wrapper?.parentNode;
    if (!parent || data?.originalWrapper || !data?.nodes?.length) return [];

    const nodes = data.nodes;
    const reattached = [];
    // 自右向左恢复：同一批次多个相邻空文本均被 normalize() 移除时，
    // 右侧节点先落位后，左侧节点可直接以其为 nextSibling 锚点，精确保持原始 DOM 顺序。
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (
        node.nodeType !== Node.TEXT_NODE ||
        node.parentNode !== null ||
        node.nodeValue !== "" ||
        !hiddenOriginalText.has(node)
      ) {
        continue;
      }

      const hint = hints?.get(node);
      let inserted = false;
      if (hint?.nextSibling?.parentNode === parent) {
        parent.insertBefore(node, hint.nextSibling);
        inserted = true;
      } else if (hint?.previousSibling?.parentNode === parent) {
        parent.insertBefore(node, hint.previousSibling.nextSibling);
        inserted = true;
      }

      if (!inserted) {
        for (let j = i + 1; j < nodes.length; j++) {
          if (nodes[j].parentNode === parent) {
            parent.insertBefore(node, nodes[j]);
            inserted = true;
            break;
          }
        }
      }

      if (!inserted) {
        for (let j = i - 1; j >= 0; j--) {
          if (nodes[j].parentNode === parent) {
            parent.insertBefore(node, nodes[j].nextSibling);
            inserted = true;
            break;
          }
        }
      }

      if (!inserted) {
        if (this.#rule.transOrder === "translation-first") {
          parent.insertBefore(node, wrapper.nextSibling);
        } else {
          parent.insertBefore(node, wrapper);
        }
      }

      reattached.push(node);
    }

    if (reattached.length) {
      this.#recordTemporarySourceMove(parent, {
        added: reattached,
        removed: suppressRemoved ? reattached : [],
      });
    }
    return reattached;
  }

  // 隐藏原文显示单元（就地隐藏：文本节点置空缓存，元素加隐藏属性，不改变 parentNode）
  #removeOriginal(data, wrapper = null) {
    const originalUnits = this.#getOriginalUnits(data);
    if (!originalUnits.length) return;

    const textTargets = originalUnits.filter(
      (node) => node.nodeType === Node.TEXT_NODE
    );
    const hide = () => {
      originalUnits.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          if (!hiddenOriginalText.has(node)) {
            hiddenOriginalText.set(node, node.nodeValue ?? "");
          }
          if (wrapper) {
            hiddenTextOwners.set(node, wrapper);
          }
          if (node.nodeValue !== "") {
            node.nodeValue = "";
          }
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          node.setAttribute(HIDDEN_ORIGINAL_ATTR, "true");
        }
      });
    };

    if (textTargets.length) {
      this.#withIgnoredMutations(textTargets, hide);
      if (wrapper && !data?.originalWrapper) {
        this.#armNormalizeCanary(wrapper);
      }
    } else {
      hide();
      this.#clearNormalizeCanary(wrapper);
    }
  }

  // 切换译文和双语显示
  #toggleTranslationOnly(node, transOnly) {
    this.#findTranslationWrappers(node).forEach((el) => {
      const br = el.querySelector(":scope > br");
      const space = el.querySelector(
        `:scope > span.${Translator.KISS_CLASS.space}`
      );
      const data = this.#translationNodes.get(el);
      if (!data) return;
      if (transOnly === "true") {
        // 双语变为仅译文
        this.#withViewportAnchor(() => {
          if (br) br.hidden = true;
          if (space) space.hidden = true;
          this.#removeOriginal(data, el);
        });
        this.#translationNodes.set(el, { ...data, isHide: true });
      } else {
        // 仅译文变为双语
        this.#withViewportAnchor(() => {
          if (br) br.hidden = false;
          if (space) space.hidden = false;
          if (el === this.#transOnlyRevertTarget) {
            // 悬浮还原期间译文 .inner 被临时隐藏；切回双语时必须恢复显示并清空追踪状态
            const inner = el.querySelector(
              `:scope > .${Translator.KISS_CLASS.inner}`
            );
            if (inner) inner.style.display = "";
            this.#transOnlyRevertTarget = null;
          }
          this.#restoreOriginal(el, data);
        });
        this.#translationNodes.set(el, { ...data, isHide: false });
      }
    });
  }

  // 根据 transOrder 调整 wrapper 位置
  #adjustWrapperPosition(wrapper, nodes, transOrder) {
    if (!nodes || !nodes.length) return;

    const { originalWrapper } = this.#translationNodes.get(wrapper) || {};
    const positionNodes = originalWrapper ? [originalWrapper] : nodes;

    // 获取第一个和最后一个原文节点的位置
    const firstNode = positionNodes[0];
    const lastNode = positionNodes[positionNodes.length - 1];

    // 获取 wrapper 和原文节点的父容器
    const wrapperParent = wrapper.parentElement;
    const firstNodeParent = firstNode?.parentElement;
    const lastNodeParent = lastNode?.parentElement;

    // 仅在同一父容器下才需要调整位置
    if (wrapperParent !== firstNodeParent || wrapperParent !== lastNodeParent) {
      return;
    }

    // br 是 wrapper 的子节点，只需调整 wrapper 相对于原文节点的位置
    if (transOrder === "translation-first") {
      // 译文在上：wrapper 应在原文节点前面
      if (firstNode.previousElementSibling !== wrapper) {
        firstNode.before(wrapper);
      }
    } else {
      // 原文在上（默认）：wrapper 应在原文节点后面
      if (lastNode.nextElementSibling !== wrapper) {
        lastNode.after(wrapper);
      }
    }
  }

  // 更新样式
  #updateStyle(node, oldStyle, newStyle) {
    this.#findTranslationWrappers(node).forEach((el) => {
      const inner = el.querySelector(
        `:scope > .${Translator.KISS_CLASS.inner}`
      );
      inner.classList.remove(this.#textClass[oldStyle]);
      inner.classList.add(this.#textClass[newStyle]);
    });
  }

  #updateOriginalWrapping(node, wrapOriginal, originalTextStyle) {
    this.#findTranslationWrappers(node).forEach((wrapper) => {
      const data = this.#translationNodes.get(wrapper);
      if (!data) return;

      // 在包裹/解包前先还原再重隐藏，确保隐藏状态在内部节点与 originalWrapper 之间干净迁移；
      // 悬浮临时还原中的条目保持可见，不重隐藏以免译文与原文同时消失。
      const isActivelyHidden = Boolean(
        data.isHide && wrapper !== this.#transOnlyRevertTarget
      );
      if (wrapOriginal === "true" && !data.originalWrapper) {
        if (isActivelyHidden) this.#restoreOriginal(wrapper, data);
        const originalWrapper = this.#wrapOriginalNodes(
          data.nodes,
          originalTextStyle
        );
        const nextData = originalWrapper ? { ...data, originalWrapper } : data;
        if (originalWrapper) {
          this.#translationNodes.set(wrapper, nextData);
        }
        if (isActivelyHidden) this.#removeOriginal(nextData, wrapper);
      } else if (wrapOriginal !== "true" && data.originalWrapper) {
        if (isActivelyHidden) this.#restoreOriginal(wrapper, data);
        this.#unwrapOriginal(data.originalWrapper);
        const nextData = {
          ...data,
          originalWrapper: null,
        };
        this.#translationNodes.set(wrapper, nextData);
        if (isActivelyHidden) this.#removeOriginal(nextData, wrapper);
      }
    });
  }

  #updateOriginalStyle(node, oldStyle, newStyle) {
    this.#findTranslationWrappers(node).forEach((wrapper) => {
      const { originalWrapper } = this.#translationNodes.get(wrapper) || {};
      this.#setOriginalStyle(originalWrapper, oldStyle, newStyle);
    });
  }

  // 更新文本顺序
  #updateTransOrder(node, transOrder) {
    this.#findTranslationWrappers(node).forEach((el) => {
      const { nodes } = this.#translationNodes.get(el) || {};
      if (nodes && nodes.length) {
        this.#withViewportAnchor(() => {
          this.#adjustWrapperPosition(el, nodes, transOrder);
        });
      }
    });
  }

  // 刷新节点翻译
  #refreshNode(node) {
    this.#cleanupDirectTranslations(node);
    this.#processedNodes.delete(node);
    this.#processNode(node);
  }

  // 使指定节点的状态与当前的全局同步
  #performSyncNode(node) {
    const appliedRule = this.#processedNodes.get(node);
    if (!appliedRule) {
      this.#enabled && this.#processNode(node);
      return;
    }

    const {
      apiSlug,
      fromLang,
      toLang,
      hasRichText,
      textStyle,
      transOnly,
      transOrder = "original-first",
      wrapOriginal,
      originalTextStyle,
    } = this.#rule;

    const needsRefresh =
      appliedRule.apiSlug !== apiSlug ||
      appliedRule.fromLang !== fromLang ||
      appliedRule.toLang !== toLang ||
      appliedRule.hasRichText !== hasRichText;

    // 需要重新翻译
    if (needsRefresh) {
      Object.assign(appliedRule, {
        apiSlug,
        fromLang,
        toLang,
        hasRichText,
        textStyle,
        transOnly,
        transOrder,
        wrapOriginal,
        originalTextStyle,
      });
      this.#refreshNode(node); // 会自动应用新样式
      return;
    }

    // 样式规则过时
    if (appliedRule.textStyle !== textStyle) {
      const oldStyle = appliedRule.textStyle;
      appliedRule.textStyle = textStyle;
      this.#updateStyle(node, oldStyle, textStyle);
    }

    if (appliedRule.wrapOriginal !== wrapOriginal) {
      appliedRule.wrapOriginal = wrapOriginal;
      this.#withViewportAnchor(() => {
        this.#updateOriginalWrapping(node, wrapOriginal, originalTextStyle);
      });
    }

    if (appliedRule.originalTextStyle !== originalTextStyle) {
      const oldStyle = appliedRule.originalTextStyle;
      appliedRule.originalTextStyle = originalTextStyle;
      this.#updateOriginalStyle(node, oldStyle, originalTextStyle);
    }

    // 文本顺序规则过时
    if (appliedRule.transOrder !== transOrder) {
      appliedRule.transOrder = transOrder;
      this.#updateTransOrder(node, transOrder);
    }

    // 切换原文显示
    if (appliedRule.transOnly !== transOnly) {
      appliedRule.transOnly = transOnly;
      this.#toggleTranslationOnly(node, transOnly);
    }
  }

  // 停止监听，重置参数
  #resetOptions() {
    this.#cancelTranslationUpdates();
    this.#rescanQueue = new Map();
    // 停止/重扫会清理实例状态，语言检测中的按住任务必须立即过期
    this.#holdGeneration += 1;
    this.#removeShadowRootListener();

    this.#debouncedFindShadowRoot.cancel();
    this.#io?.disconnect();
    this.#mo?.disconnect();
    this.#io = null;
    this.#mo = null;
    this.#restorePendingPlainTextPreSources();
    this.#viewNodes.clear();
    this.#rootNodes.forEach((root) => {
      if (root instanceof ShadowRoot)
        this.#removeTranslatedLinkActivation(root);
    });
    this.#rootNodes.clear();
    this.#favoriteHighlightScopes.clear();
    this.#favoriteSourceGroups = new WeakMap();
    this.#observedNodes = new WeakSet();
    this.#linkBoundaries = new WeakSet();
    this.#translationNodes = new WeakMap();
    this.#processedNodes = new WeakMap();
    this.#regionTranslatedNodes.clear();
    this.#holdProcessGenerations = new WeakMap();
    this.#plainTextPreprocessingNodes = new Map();
    this.#ignoredMutationTargets = new WeakSet();
    this.#normalizeRecoveryCounts = new WeakMap();
  }

  // 开启鼠标悬停翻译
  #enableMouseHover() {
    if (this.#mouseHoverEnabled) return;
    this.#mouseHoverEnabled = true;
    this.#setting.mouseHoverSetting.useMouseHover = true;

    if (this.#shouldUseOriginalHoverBubble() && this.#transOnlyRevertTarget) {
      this.#clearTransOnlyRevertTimer();
      this.#hideOriginalTemporarily(this.#transOnlyRevertTarget);
    }

    document.addEventListener("mousemove", this.#boundMouseMoveHandler);
    const {
      mouseHoverKey = [],
      mouseHoverKey2 = [],
      mouseHoverKeyHold = false,
      mouseHoverKey2Hold = false,
    } = this.#setting.mouseHoverSetting;
    const hasMouseHold = mouseHoverKeyHold || mouseHoverKey2Hold;
    if (hasMouseHold && this.#isHoldSupportedByDevice()) {
      this.#registerMouseHoldHandler();
    }
    if (
      mouseHoverKey.length === 0 &&
      mouseHoverKey2.length === 0 &&
      !hasMouseHold
    ) {
      // 没有任何触发方式时，鼠标悬停即直接翻译
      return;
    }
    const hasPrimaryShortcut = mouseHoverKey.length > 0;
    const hasAltShortcut = mouseHoverKey2.length > 0;
    this.#removeKeydownHandler = hasPrimaryShortcut
      ? shortcutRegister(mouseHoverKey, this.#boundKeyDownHandler)
      : undefined;
    const isSameShortcut =
      hasPrimaryShortcut &&
      hasAltShortcut &&
      mouseHoverKey.length === mouseHoverKey2.length &&
      mouseHoverKey.every((key, idx) => key === mouseHoverKey2[idx]);
    this.#removeKeydownHandler2 =
      hasAltShortcut && !isSameShortcut
        ? shortcutRegister(mouseHoverKey2, this.#boundKeyDownHandler)
        : undefined;
  }

  // 禁用鼠标悬停翻译
  #disableMouseHover() {
    if (!this.#mouseHoverEnabled) return;
    this.#mouseHoverEnabled = false;
    this.#dmm.cancel();
    this.#setting.mouseHoverSetting.useMouseHover = false;
    this.#hoveredNode = null;
    this.#hideHoverBubble();

    document.removeEventListener("mousemove", this.#boundMouseMoveHandler);
    this.#removeKeydownHandler?.();
    this.#removeKeydownHandler2?.();
    this.#removeMouseHoldHandlers?.();
    this.#cancelMouseHold();
    // 关闭鼠标悬停翻译时同样废弃语言检测中的按住任务
    this.#holdGeneration += 1;
    this.#holdUnitsCache = new WeakMap();
  }

  #enableTransOnlyRevert() {
    if (this.#transOnlyRevertEnabled) return;
    this.#transOnlyRevertEnabled = true;

    this.#boundTransOnlyMouseOver = (e) => {
      if (this.#shouldUseOriginalHoverBubble()) return;

      const wrapper = e.target.closest?.(`.${Translator.KISS_CLASS.warpper}`);
      if (wrapper) {
        const data = this.#translationNodes.get(wrapper);
        if (!data || !data.isHide) return;
        if (this.#transOnlyRevertTarget === wrapper) return;

        this.#clearTransOnlyRevertTimer();
        const delay = parseFloat(this.#rule.transOnlyRevertDelay) || 0.5;
        this.#transOnlyRevertTimer = setTimeout(() => {
          this.#showOriginalTemporarily(wrapper, data);
        }, delay * 1000);
        return;
      }

      if (this.#transOnlyRevertTarget) {
        const data = this.#translationNodes.get(this.#transOnlyRevertTarget);
        if (data) {
          const origNodes = data.nodes || [];
          for (const node of origNodes) {
            if (node === e.target || node.contains?.(e.target)) return;
          }
        }
      }
    };

    this.#boundTransOnlyMouseOut = (e) => {
      if (this.#shouldUseOriginalHoverBubble()) return;

      if (!this.#transOnlyRevertTarget) {
        const wrapper = e.target.closest?.(`.${Translator.KISS_CLASS.warpper}`);
        if (wrapper) this.#clearTransOnlyRevertTimer();
        return;
      }

      const wrapper = this.#transOnlyRevertTarget;
      const related = e.relatedTarget;

      if (related && (wrapper.contains(related) || related === wrapper)) return;
      // 恢复的原文通常是文本节点，无法成为事件目标；鼠标停在原文上时 relatedTarget 是承载它们的父元素。
      if (related && related === wrapper.parentElement) return;

      const data = this.#translationNodes.get(wrapper);
      if (data && related) {
        // 开启“包裹原文”时恢复的单元是包裹元素，而非 data.nodes。
        for (const node of this.#getOriginalUnits(data)) {
          if (node === related || node.contains?.(related)) return;
        }
      }

      this.#clearTransOnlyRevertTimer();
      this.#hideOriginalTemporarily(wrapper);
    };

    document.addEventListener("mouseover", this.#boundTransOnlyMouseOver);
    document.addEventListener("mouseout", this.#boundTransOnlyMouseOut);
  }

  #disableTransOnlyRevert() {
    if (!this.#transOnlyRevertEnabled) return;
    this.#transOnlyRevertEnabled = false;

    this.#clearTransOnlyRevertTimer();
    if (this.#transOnlyRevertTarget) {
      this.#hideOriginalTemporarily(this.#transOnlyRevertTarget);
    }

    document.removeEventListener("mouseover", this.#boundTransOnlyMouseOver);
    document.removeEventListener("mouseout", this.#boundTransOnlyMouseOut);
    this.#boundTransOnlyMouseOver = null;
    this.#boundTransOnlyMouseOut = null;
  }

  #clearTransOnlyRevertTimer() {
    if (this.#transOnlyRevertTimer) {
      clearTimeout(this.#transOnlyRevertTimer);
      this.#transOnlyRevertTimer = null;
    }
  }

  #showOriginalTemporarily(wrapper, data) {
    this.#withViewportAnchor(() => {
      this.#restoreOriginal(wrapper, data);
      const inner = wrapper.querySelector(
        `:scope > .${Translator.KISS_CLASS.inner}`
      );
      if (inner) inner.style.display = "none";
      const br = wrapper.querySelector(":scope > br");
      if (br) br.hidden = true;
    });
    this.#transOnlyRevertTarget = wrapper;
  }

  #hideOriginalTemporarily(wrapper) {
    const data = this.#translationNodes.get(wrapper);
    if (this.#transOnlyRevertTarget === wrapper) {
      this.#transOnlyRevertTarget = null;
    }
    if (!data) return;
    this.#withViewportAnchor(() => {
      this.#removeOriginal(data, wrapper);
      const inner = wrapper.querySelector(
        `:scope > .${Translator.KISS_CLASS.inner}`
      );
      if (inner) inner.style.display = "";
    });
  }

  // 注入JS/CSS
  async #initInjector() {
    if (this.#isJsInjected) {
      return;
    }
    this.#isJsInjected = true;

    try {
      // const { injectJs, injectCss } = this.#rule;
      // if (isExt) {
      //   injectJs && sendBgMsg(MSG_INJECT_JS, injectJs);
      //   injectCss && sendBgMsg(MSG_INJECT_CSS, injectCss);
      // } else {
      //   injectJs &&
      //     injectInlineJs(injectJs, "kiss-translator-userinit-injector");
      //   injectCss && injectInternalCss(injectCss);
      // }

      const { injectCss } = this.#rule;

      if (isExt) {
        injectCss && sendBgMsg(MSG_INJECT_CSS, injectCss);
      } else {
        injectCss && injectInternalCss(injectCss);
      }
      // 依据 Chrome MV3 合规要求，已移除 injectJs 动态脚本执行，仅保留样式注入。
    } catch (err) {
      logger.child("translator").warn("inject css", err);
    }
  }

  // 移除JS/CSS
  #removeInjector() {
    document
      .querySelectorAll(`[data-source^="kiss-inject"]`)
      ?.forEach((el) => el.remove());
  }

  // 切换鼠标悬停翻译
  toggleMouseHover() {
    this.#mouseHoverEnabled
      ? this.#disableMouseHover()
      : this.#enableMouseHover();
    this.#startDeferredScanIfNeeded();
  }

  // 统一加载当前规则与接口引用的术语表；enable() 与区域框选翻译共用该逻辑。
  #ensureTerminologyLoaded() {
    const sources = [
      ...terminologySourceList(this.#rule),
      this.#apiSetting || {},
    ];
    if (
      this.#terminologyReady ||
      !sources.some((source) => source.termsList?.length)
    ) {
      return null;
    }
    if (!this.#terminologyLoading) {
      const runId = this.#runId;
      const pending = loadTerminologySnapshot(sources)
        .then((tables) => {
          if (runId !== this.#runId) return false;
          this.#terminologyTables = tables;
          this.#terminologyReady = true;
          this.#parseTerms(this.#rule.terms);
          const missing = compileTerminology(sources, tables).missingTableIds;
          if (missing.length) {
            logger
              .child("translator")
              .warn("Terminology tables unavailable", missing);
          }
          return true;
        })
        .catch((error) => {
          logger.child("translator").warn("Unable to load terminology", error);
          return false;
        })
        .finally(() => {
          if (this.#terminologyLoading === pending) {
            this.#terminologyLoading = null;
          }
        });
      this.#terminologyLoading = pending;
    }
    return this.#terminologyLoading;
  }

  #createRegionVisualOptions(scanContext) {
    return {
      wrapperClass: Translator.KISS_CLASS.warpper,
      originalClass: Translator.KISS_CLASS.original,
      isChildBlock: (el) =>
        scanContext.isBlock(el) ||
        this.#linkBoundaries.has(el) ||
        this.#observedNodes.has(el),
    };
  }

  #pruneRegionTranslatedNodes() {
    for (const node of this.#regionTranslatedNodes) {
      if (!node?.isConnected) {
        this.#io?.unobserve?.(node);
        this.#observedNodes.delete(node);
        this.#viewNodes.delete(node);
        this.#processedNodes.delete(node);
        this.#regionTranslatedNodes.delete(node);
      }
    }
  }

  #collectRegionCandidates(scanContext, { forceAutoScan = false } = {}) {
    const roots = this.#rootNodes.size
      ? Array.from(this.#rootNodes)
      : [document.body].filter(Boolean);
    const options = {
      ...scanContext.targetOptions,
      ...(forceAutoScan ? { autoScan: "true" } : {}),
      isLinkBoundary: (node) => this.#linkBoundaries.has(node),
    };
    const targets = new Set();
    roots.forEach((root) => {
      visitTranslationTargets(root, options, (node) => {
        if (!Translator.isElement(node) || isInInlineHidden(node)) return;
        if (this.#isKissIgnoredNode(node)) return;
        if (this.#hasHoldTranslatableText(node)) {
          targets.add(node);
        }
      });
    });
    return Array.from(targets);
  }

  // 预采集候选节点及其视觉矩形，供拖拽框选期间在 rAF 中做纯矩形相交判定。
  collectRegionTargetEntries({ forceAutoScan = false } = {}) {
    if (this.#editorPaused) return [];
    if (!this.#isInitialized) {
      this.#init();
    }
    const scanContext = this.#createScanContext();
    const visualOptions = this.#createRegionVisualOptions(scanContext);
    return this.#collectRegionCandidates(scanContext, { forceAutoScan }).map(
      (node) => ({
        node,
        rects: collectNodeVisualRects(node, visualOptions),
        box: node.getBoundingClientRect?.() || null,
      })
    );
  }

  // 根据视口矩形收集相交的可翻译单元（供 PixPin 式区域框选翻译使用）。
  collectTargetsInRect(rect) {
    if (this.#editorPaused || !rect || rect.w <= 0 || rect.h <= 0) {
      return [];
    }
    if (!this.#isInitialized) {
      this.#init();
    }
    const scanContext = this.#createScanContext();
    const visualOptions = this.#createRegionVisualOptions(scanContext);
    let hits = this.#collectRegionCandidates(scanContext).filter((node) =>
      doesNodeIntersectSelection(node, rect, visualOptions)
    );
    // 站点规则关闭 autoScan 且窄选择器未命中时，对用户显式框选的范围回退智能扫描。
    if (!hits.length && this.#rule.autoScan === "false") {
      hits = this.#collectRegionCandidates(scanContext, {
        forceAutoScan: true,
      }).filter((node) =>
        doesNodeIntersectSelection(node, rect, visualOptions)
      );
    }
    return hits;
  }

  // 返回用于框选悬停高亮探测的所有候选单元集合。
  collectRegionTargets() {
    if (this.#editorPaused) return [];
    if (!this.#isInitialized) {
      this.#init();
    }
    const scanContext = this.#createScanContext();
    return this.#collectRegionCandidates(scanContext);
  }

  getRegionSelectionStats(nodes = []) {
    let translated = 0;
    let total = 0;
    const seen = new Set();
    for (const node of nodes) {
      if (!Translator.isElement(node) || seen.has(node)) continue;
      seen.add(node);
      total += 1;
      if (
        this.#processedNodes.has(node) ||
        this.#findTranslationWrappers(node).length > 0
      ) {
        translated += 1;
      }
    }
    return {
      total,
      translated,
      untranslated: Math.max(0, total - translated),
    };
  }

  hasApiConfigured() {
    return Boolean(this.#apiSetting);
  }

  // 仅对选定节点集合执行原生双语翻译，不改变整页翻译开关状态。
  async translateRegionNodes(
    nodes = [],
    { retranslate = false, transOnly } = {}
  ) {
    if (this.#editorPaused) {
      return { total: 0, translated: 0 };
    }
    if (!this.#isInitialized) {
      this.#init();
    }
    const runId = this.#runId;
    const pendingTerm = this.#ensureTerminologyLoaded();
    if (pendingTerm) {
      const loaded = await pendingTerm;
      if (
        !loaded ||
        runId !== this.#runId ||
        this.#editorPaused ||
        !this.#isInitialized
      ) {
        return { total: nodes?.length || 0, translated: 0 };
      }
    }
    if (!this.#apiSetting) {
      return { total: nodes?.length || 0, translated: 0, error: "NO_API" };
    }
    this.#pruneRegionTranslatedNodes();
    if (
      (transOnly === "true" || transOnly === "false") &&
      transOnly !== this.#rule.transOnly
    ) {
      this.updateRule({ transOnly });
    }
    this.#terminologyWarning ||= terminologyWarningHandler(
      this.#setting.uiLang
    );

    const uniqueNodes = [];
    const seen = new Set();
    for (const node of nodes) {
      if (
        !Translator.isElement(node) ||
        !node.isConnected ||
        seen.has(node) ||
        isInInlineHidden(node) ||
        this.#isKissIgnoredNode(node)
      ) {
        continue;
      }
      seen.add(node);
      uniqueNodes.push(node);
    }

    let translated = 0;
    for (const unit of uniqueNodes) {
      if (
        retranslate &&
        (this.#processedNodes.has(unit) ||
          this.#findTranslationWrappers(unit).length > 0)
      ) {
        this.#cleanupDirectTranslations(unit);
        this.#processedNodes.delete(unit);
      }
      if (this.#processedNodes.has(unit)) continue;
      this.#observedNodes.add(unit);
      this.#io.observe(unit);
      this.#viewNodes.add(unit);
      this.#regionTranslatedNodes.add(unit);
      this.#processNode(unit, { limitConcurrency: true });
      translated += 1;
    }
    return { total: uniqueNodes.length, translated };
  }

  // 还原选定区域内已生成的译文，保留页面其余部分的翻译状态不变。
  restoreRegionNodes(nodes = []) {
    this.#pruneRegionTranslatedNodes();
    let restored = 0;
    const seen = new Set();
    for (const unit of nodes) {
      if (!Translator.isElement(unit) || seen.has(unit)) continue;
      seen.add(unit);
      const hadRegionTracking = this.#regionTranslatedNodes.delete(unit);
      const hasTranslation =
        this.#processedNodes.has(unit) ||
        this.#findTranslationWrappers(unit).length > 0;
      if (hasTranslation) {
        this.#cleanupDirectTranslations(unit);
        this.#processedNodes.delete(unit);
        restored += 1;
      }
      if (!this.#enabled && (hadRegionTracking || hasTranslation)) {
        this.#io?.unobserve?.(unit);
        this.#observedNodes.delete(unit);
        this.#viewNodes.delete(unit);
      }
    }
    return { total: seen.size, restored };
  }

  // 开启翻译
  enable() {
    if (this.#editorPaused) return;
    this.#cancelScheduledAutoRun();
    // SPA restarts and popup replies read the switch while terminology is still loading.
    this.#rule.transOpen = "true";

    const pending = this.#ensureTerminologyLoaded();
    if (pending) {
      const runId = this.#runId;
      return pending.then((loaded) => {
        if (
          !loaded ||
          runId !== this.#runId ||
          this.#editorPaused ||
          this.#rule.transOpen !== "true"
        ) {
          return;
        }
        if (this.#enabled) {
          this.#terminologyWarning = terminologyWarningHandler(
            this.#setting.uiLang
          );
          this.rescan();
        } else {
          this.enable();
        }
      });
    }

    if (this.#enabled) return;
    this.#terminologyWarning = terminologyWarningHandler(this.#setting.uiLang);
    this.#enabled = true;
    this.#cancelTranslationRequests();
    this.#restorePendingPlainTextPreSources();

    if (this.#isInitialized) {
      if (
        this.#transAllnow ||
        this.#regionTranslatedNodes.size > 0 ||
        (this.#rule.isPlainText &&
          this.#apiSetting &&
          document.querySelector('pre:not([data-kiss-preprocessed="true"])'))
      ) {
        this.rescan();
      } else {
        this.#reIOViewNodes();
      }
    } else {
      this.#init();
    }

    if (this.#rule.transTitle === "true") {
      this.#translateTitle();
    }

    isExt && sendBgMsg(MSG_UPDATE_ICON, true);
  }

  // 翻译页面标题
  async #translateTitle() {
    if (!this.#apiSetting) return;
    const runId = this.#runId;
    const signal = this.#translationController.signal;
    const docInfo = getDocInfo();
    if (!docInfo?.title) return;

    try {
      const deLang = await tryDetectLang(docInfo.title);
      if (runId !== this.#runId || this.#editorPaused) return;
      const { trText } = await this.#translateFetch(
        docInfo.title,
        deLang,
        null,
        null,
        signal,
        false
      );
      if (runId !== this.#runId || this.#editorPaused) return;
      this.#docInfo.title = document.title; // 缓存原标题
      document.title = trText || docInfo.title;
    } catch (err) {
      logger.child("translator").info("translate title", err);
    }
  }

  // Explicitly switching off also cancels a start still waiting for the DOM or terminology.
  disable() {
    this.#cancelScheduledAutoRun();
    this.#rule.transOpen = "false";
    const suspendScan =
      this.#enabled &&
      !this.#needsIdleScan() &&
      this.touchMode === "off" &&
      this.#regionTranslatedNodes.size === 0;
    if (this.#enabled || this.#terminologyLoading)
      this.#deactivateTranslation();
    if (suspendScan) {
      // A disconnected index misses edits. Rebuild from the live roots on the
      // next activation instead of replaying stale viewport entries.
      this.#resetOptions();
      this.#isInitialized = false;
      this.#scanDeferred = true;
    }
  }

  // Teardown is shared with SPA replacement and editor pauses. Keep the page preference intact.
  #deactivateTranslation() {
    this.#cancelTranslationRequests();
    this.#terminologyLoading = null;
    if (!this.#enabled) return;
    this.#enabled = false;
    this.#terminologyReady = false;
    // 关闭翻译时立即废弃语言检测中的按住任务
    this.#holdGeneration += 1;

    this.#cleanupAllNodes();
    this.#restorePendingPlainTextPreSources();

    // 恢复页面标题
    if (this.#rule.transTitle === "true" && this.#docInfo.title) {
      document.title = this.#docInfo.title;
    }

    isExt && sendBgMsg(MSG_UPDATE_ICON, false);
  }

  // 重新扫描页面
  rescan({ clearFavoriteHighlights = false } = {}) {
    if (!this.#isInitialized || this.#editorPaused) return;
    this.#cancelTranslationRequests();
    const touchMode = this.#touchController?.mode || "off";
    this.setTouchMode("off");

    this.#cleanupAllNodes();
    if (clearFavoriteHighlights) this.#removeFavoriteWordHighlights();
    this.#resetOptions();

    // 重新初始化
    this.#init();
    this.setTouchMode(touchMode);
  }

  // 切换是否翻译
  toggle() {
    this.#enabled ||
    this.#terminologyLoading ||
    (this.#hydrationCleanup && this.#rule.transOpen === "true")
      ? this.disable()
      : this.enable();
  }

  toggleTransOnly() {
    if (!this.#enabled) {
      this.#rule.transOnly = "true";
      this.enable();
    } else {
      const newValue = this.#rule.transOnly === "true" ? "false" : "true";
      this.updateRule({ transOnly: newValue });
    }
  }

  // 按配置顺序轮换译文样式
  toggleStyle() {
    const { styleCycle } = this.#setting;
    if (styleCycle.length === 0) return;
    const currentStyle = this.#rule.textStyle;
    const nextStyle =
      styleCycle[(styleCycle.indexOf(currentStyle) + 1) % styleCycle.length];
    if (nextStyle !== currentStyle) this.updateRule({ textStyle: nextStyle });
  }

  // 切换划词翻译
  toggleTransbox() {
    this.#setting.tranboxSetting.transOpen =
      !this.#setting.tranboxSetting.transOpen;
  }

  // 切换输入框翻译
  toggleInputTranslate() {
    this.#setting.inputRule.transOpen = !this.#setting.inputRule.transOpen;
  }

  // 停止运行
  stop({ preserveInjector = false } = {}) {
    this.#cancelScheduledAutoRun();
    this.#deactivateTranslation();
    this.setTouchMode("off");
    document.removeEventListener(
      EVENT_FAVORITE_WORD_CHANGE,
      this.#boundFavoriteWordChange
    );
    document.removeEventListener("mouseover", this.#boundFavoriteMouseOver);
    document.removeEventListener("mouseout", this.#boundFavoriteMouseOut);
    this.#removeTranslatedLinkActivation();
    this.#resetOptions();
    this.#disableMouseHover();
    this.#disableTransOnlyRevert();
    // 编辑暂停会复用本实例；保留样式，避免恢复时重复执行初始化 JS。
    if (!preserveInjector) this.#removeInjector();
    this.#isInitialized = false;
    this.#scanDeferred = false;
  }

  // 更新规则
  updateRule(newRule, apiState = {}) {
    const effectiveRule = normalizeRuleApi(
      { ...this.#rule, ...newRule },
      this.#setting.transApis
    );
    newRule = { ...newRule, apiSlug: effectiveRule.apiSlug };
    if (Object.prototype.hasOwnProperty.call(newRule, "isPlainText")) {
      newRule = {
        ...newRule,
        isPlainText:
          newRule.isPlainText === true || newRule.isPlainText === "true",
      };
    }
    let hasChanged = false;
    const oldHighlightWords = this.#rule.highlightWords;
    const newHighlightWords = newRule.highlightWords ?? oldHighlightWords;
    const switchesBothHighlight =
      (oldHighlightWords === OPT_HIGHLIGHT_WORDS_BOTH) !==
      (newHighlightWords === OPT_HIGHLIGHT_WORDS_BOTH);
    let needsRescan = switchesBothHighlight;
    if (
      ["apiSlug", "fromLang", "toLang", "hasRichText"].some(
        (key) =>
          Object.prototype.hasOwnProperty.call(newRule, key) &&
          newRule[key] !== this.#rule[key]
      )
    ) {
      this.#cancelTranslationRequests();
    }
    const oldTransAllnow = apiState.oldTransAllnow ?? this.#transAllnow;
    const oldRootMargin = apiState.oldRootMargin ?? this.#rootMargin;
    for (const key in newRule) {
      if (
        Object.prototype.hasOwnProperty.call(this.#rule, key) &&
        this.#rule[key] !== newRule[key]
      ) {
        this.#rule[key] = newRule[key];
        if (
          key === "autoScan" ||
          key === "selector" ||
          key === "ignoreSelector" ||
          key === "keepSelector" ||
          key === "blockSelector" ||
          key === "hasShadowroot" ||
          key === "rootsSelector" ||
          key === "scanAll" ||
          key === "isPlainText"
        ) {
          needsRescan = true;
        } else {
          hasChanged = true;
        }
      }
    }

    // 配置变更时清空正则缓存
    this.#placeholderCache = null;
    this.#blockSelectorInvalid = false;

    if (
      !newRule.terminologySources &&
      this.#rule.terminologySources &&
      ["terms", "aiTerms", "termsList"].some((key) =>
        Object.prototype.hasOwnProperty.call(newRule, key)
      )
    ) {
      const patch = Object.fromEntries(
        ["terms", "aiTerms", "termsList"]
          .filter((key) => Object.prototype.hasOwnProperty.call(newRule, key))
          .map((key) => [key, newRule[key]])
      );
      const [first = {}, ...rest] = this.#rule.terminologySources;
      this.#rule.terminologySources = [{ ...first, ...patch }, ...rest];
    }

    // terms 变更时重新解析术语：updateRule 可能由扩展/Popup 在运行期推送新规则，
    // 必须同步刷新 #termEntries 与 #combinedTermsRegex，否则术语停留在构造时的旧值
    // （历史缺陷：只有 #rule.terms 被覆盖，解析状态不更新导致新术语静默不生效）。
    // 用 hasOwnProperty 判定（与上方 3991 行一致）：显式传 terms: undefined 不触发重解析，
    // 避免把解析状态置位到 undefined 派生值。
    if (
      ["terms", "termsList", "terminologySources", "apiSlug"].some((key) =>
        Object.prototype.hasOwnProperty.call(newRule, key)
      )
    ) {
      this.#terminologyReady = false;
      this.#parseTerms(this.#rule.terms);
    }

    // aiTerms 变更时同步刷新 #glossary：与 #terms 同类的运行时不对称缺陷——
    // 构造后运行期更新规则里的 AI 术语若不同步重解析，glossary 会停留构造时旧值，
    // 导致 AI 翻译静默不生效。这里与 terms 分支并列，保持两者解析状态一致。
    if (Object.prototype.hasOwnProperty.call(newRule, "aiTerms")) {
      this.#glossary = parseAITerms(this.#rule.aiTerms);
    }

    const hasSelectedTables = [
      ...terminologySourceList(this.#rule),
      this.#apiSetting || {},
    ].some((source) => source.termsList?.length);
    if (
      (this.#enabled || this.#terminologyLoading) &&
      !this.#terminologyReady &&
      (hasSelectedTables || this.#terminologyLoading)
    ) {
      this.#cancelTranslationRequests();
      this.#terminologyLoading = null;
      if (this.#enabled && !hasSelectedTables) this.rescan();
      else this.enable();
      return;
    }

    if (this.#startDeferredScanIfNeeded()) {
      this.#syncTransOnlyRevert();
      return;
    }

    const needsTriggerRescan =
      this.#enabled &&
      (oldTransAllnow !== this.#transAllnow ||
        String(oldRootMargin) !== String(this.#rootMargin));

    if (
      apiState.forceRescan ||
      needsRescan ||
      needsTriggerRescan ||
      (this.#enabled && this.#transAllnow)
    ) {
      this.rescan({
        clearFavoriteHighlights:
          switchesBothHighlight &&
          newHighlightWords !== OPT_HIGHLIGHT_WORDS_BOTH &&
          newHighlightWords !== OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      });
      this.#syncTransOnlyRevert();
      return;
    }

    if (hasChanged) {
      this.#reIOViewNodes();
      this.#syncTransOnlyRevert();
    }
  }

  updateApiSettings(transApis) {
    if (
      !Array.isArray(transApis) ||
      transApis.some(
        (api) =>
          !api ||
          typeof api !== "object" ||
          Array.isArray(api) ||
          typeof api.apiSlug !== "string" ||
          !api.apiSlug.trim()
      )
    ) {
      return;
    }

    const oldApi = this.#apiSetting;
    const oldHoverApi = this.#hoverBubbleApiSetting;
    const oldTransAllnow = this.#transAllnow;
    const oldRootMargin = this.#rootMargin;
    const nextApis = transApis.map((api) => ({ ...api }));
    this.#setting = { ...this.#setting, transApis: nextApis };
    this.#apisMap = new Map(nextApis.map((api) => [api.apiSlug, api]));
    const nextRule = normalizeRuleApi(this.#rule, nextApis);
    const enabledApi = resolveTranslatorSceneApi(nextRule, nextApis);
    const selectionChanged = oldApi?.apiSlug !== enabledApi?.apiSlug;
    const hoverScene = this.#setting.mouseHoverSetting;
    const hoverApiSlug = hoverScene?.apiSlug;
    const hoverApi =
      hoverApiSlug && hoverApiSlug !== GLOBAL_KEY
        ? resolveTranslatorSceneApi(hoverScene, nextApis)
        : undefined;
    const nextHoverApi = hoverApi || enabledApi;
    const apiSettingsChanged =
      !isSameStorageValue(
        getRuntimeApiSettings(oldApi),
        getRuntimeApiSettings(enabledApi)
      ) ||
      !isSameStorageValue(
        getRuntimeApiSettings(oldHoverApi),
        getRuntimeApiSettings(nextHoverApi)
      );

    this.#hideHoverBubble();
    this.updateRule(
      { apiSlug: nextRule.apiSlug },
      {
        forceRescan: selectionChanged || apiSettingsChanged,
        oldTransAllnow,
        oldRootMargin,
      }
    );

    if (
      (selectionChanged || apiSettingsChanged) &&
      this.#rule.transTitle === "true"
    ) {
      if (this.#docInfo.title) document.title = this.#docInfo.title;
      if (enabledApi && this.#enabled) this.#translateTitle();
    }
  }

  #syncTransOnlyRevert() {
    if (this.#editorPaused) {
      this.#disableTransOnlyRevert();
      return;
    }
    // 退出气泡模式或关闭“隐藏原文”时，清理仍在等待或显示的原文气泡。
    if (!this.#shouldUseOriginalHoverBubble()) {
      this.#clearHoverOriginalTimer();
      if (
        this.#hoverBubbleTarget?.classList?.contains(
          Translator.KISS_CLASS.warpper
        )
      ) {
        this.#hideHoverBubble();
      }
    }

    const shouldEnable =
      this.#rule.transOnly === "true" && this.#rule.transOnlyRevert === "true";
    if (shouldEnable && !this.#transOnlyRevertEnabled) {
      this.#enableTransOnlyRevert();
    } else if (!shouldEnable && this.#transOnlyRevertEnabled) {
      this.#disableTransOnlyRevert();
    }
  }

  get setting() {
    return { ...this.#setting };
  }

  get rule() {
    // A hidden editor preview reports off without changing the page preference.
    return {
      ...this.#rule,
      transOpen: this.#editorPaused ? "false" : this.#rule.transOpen,
    };
  }

  get eventName() {
    return this.#eventName;
  }
}
