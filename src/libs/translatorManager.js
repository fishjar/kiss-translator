import { supportsTouch } from "./touchCapability";
import { isInBlacklist } from "./blacklist";
import {
  MSG_TOUCH_TRANSLATE_MODE_SET,
  MSG_TOUCH_TRANSLATE_STATE,
} from "../config";
import { browser } from "./browser";
import { Translator } from "./translator";
import { TransboxManager } from "./tranbox";
import { shortcutRegister } from "./shortcut";
import { sendIframeMsg, sendTopMsg } from "./iframe";
import { frameRulePatch, readPageMessage } from "./pageMessages";
import {
  EVENT_KISS_INNER,
  EVENT_KISS_TRANSLATOR,
  MSG_HOVERNODE_TOGGLE,
  MSG_INPUT_TRANSLATE,
  newI18n,
} from "../config";
import { touchTapListener } from "./touch";
import { AreaSelectOverlay } from "./areaSelectOverlay";
import { ImageTranslateManager } from "./imageTranslate/imageTranslateManager";
import {
  OPT_SHORTCUT_TRANSLATE,
  OPT_SHORTCUT_TRANSONLY,
  OPT_SHORTCUT_STYLE,
  OPT_SHORTCUT_POPUP,
  OPT_SHORTCUT_SETTING,
  MSG_TRANS_TOGGLE,
  MSG_TRANS_TOGGLE_ONLY,
  MSG_TRANS_TOGGLE_STYLE,
  MSG_TRANS_GETRULE,
  MSG_TRANS_PUTRULE,
  MSG_OPEN_TRANBOX,
  MSG_TRANSBOX_TOGGLE,
  MSG_POPUP_TOGGLE,
  MSG_RULE_EDITOR,
  MSG_MOUSEHOVER_TOGGLE,
  MSG_TRANSINPUT_TOGGLE,
  STOKEY_SETTING,
} from "../config";
import { logger } from "./log";
import { getPopupDocumentIdentity } from "./popupDocument";
import { isSameStorageValue } from "./storageEquality";
import {
  MSG_GET_FRAME_ID,
  MSG_VALIDATE_DOCUMENT,
  MSG_IMAGE_SCREENSHOT,
  MSG_TRANSLATE_IMAGE,
  MSG_AREA_SELECT_TRANSLATE,
} from "../config/msg";

/**
 * 前台翻译业务的总生命周期管理器。
 *
 * 这个类负责把网页翻译核心、划词翻译、输入框翻译、弹出面板、
 * 悬浮球、快捷键、油猴菜单和跨 iframe 消息分发组织到同一个
 * start/stop/restart 生命周期里。构造函数刻意不创建 DOM 相关子模块，
 * 因为 SPA 页面可能替换 body/html，运行期子模块必须能被销毁并重建。
 */
export default class TranslatorManager {
  // 全局注册项的清理句柄；这些只随 start/stop 注册，restart 时不重复注册。
  #touchMode = "off";
  #clearShortcuts = [];
  #menuCommandIds = [];
  #clearTouchListeners = [];
  #isActive = false;

  // 初始配置快照。restart 会用运行期状态刷新这些快照，再重建子模块。
  #setting;
  #rule;
  #fabConfig;
  #favWords;
  #isUserscript;
  #isIframe;
  #transboxOnly;
  // Reply routing must work before a child receives its frame ID.
  #documentToken = null;
  #documentInfo = null;
  #documentReady = null;
  #forwardedCommandQueue = Promise.resolve();

  // SPA 容器监听：document 负责 html 替换，documentElement 负责 body 替换。
  #documentObserver = null;
  #documentElementObserver = null;
  #knownDocumentElement = null;
  #knownBody = null;

  // 多个导航/DOM 事件通常会连发，用 0ms timer 合并成一次 rescan/restart。
  #spaRefreshTimer = null;
  #pendingSpaRefresh = null;
  #pendingSpaRefreshReason = "";

  // 绑定后的 handler 必须稳定保存，才能在 stop/restart 时准确 remove。
  #innerMessageHandler = null;
  #browserMessageHandler = null;
  #windowMessageHandler = null;
  #pageRestoreHandler = null;
  #spaNavigationHandler = null;
  #storageChangeHandler = null;
  #storageChanges = null;
  #storageRevision = 0;
  #contextMenuImage = null;
  #resumeAreaSelectInteractions = null;

  // 运行期子模块实例。它们可能挂载 DOM，因此随 restart 销毁并重建。
  _translator = null;
  _transboxManager = null;
  _inputTranslator = null;
  _popupManager = null;
  _fabManager = null;
  _ruleEditorManager = null;
  _areaSelectOverlay = null;
  _imageTranslateManager = null;

  /**
   * 保存启动参数并绑定全局 handler。
   *
   * 不在构造函数里创建 Translator/FAB/Popup 等运行期模块，避免
   * 构造即挂载 DOM。这样 body/html 被 SPA 替换后，可以通过 restart()
   * 只重建运行期模块，而不重复注册全局消息、快捷键和菜单。
   */
  constructor({
    setting,
    rule,
    fabConfig,
    favWords,
    isIframe,
    isUserscript,
    transboxOnly = false,
  }) {
    this.#setting = this.#cloneConfig(setting);
    const touchMode = setting?.mouseHoverSetting?.touchMode;
    this.#touchMode =
      supportsTouch() && ["tap", "swipe"].includes(touchMode)
        ? touchMode
        : "off";
    this.#rule = this.#cloneConfig(rule);
    this.#fabConfig = this.#cloneConfig(fabConfig);
    this.#favWords = this.#cloneConfig(favWords);
    this.#isIframe = isIframe;
    this.#isUserscript = isUserscript;
    this.#transboxOnly = transboxOnly;

    this.#innerMessageHandler = this.#handleInnerMessage.bind(this);
    this.#browserMessageHandler = this.#handleBrowserMessage.bind(this);
    this.#windowMessageHandler = this.#handleWindowMessage.bind(this);
    this.#pageRestoreHandler = this.#handlePageRestore.bind(this);
    this.#spaNavigationHandler = this.#handleSpaNavigation.bind(this);
    this.#storageChangeHandler = this.#handleStorageChange.bind(this);
  }

  /**
   * 启动前台翻译业务。
   *
   * start 注册全局通信、快捷入口和 SPA 监听，并创建运行期子模块。
   * start 是幂等的；重复调用只记录日志，不会重复注册监听器。
   */
  start() {
    if (this.#isActive) {
      logger
        .child("translator-manager")
        .debug("TranslatorManager is already started.");
      return;
    }

    this.#createRuntimeModules();
    this.#initializeDocumentInfo();
    this.#setupMessageListeners();
    this.#setupStorageListener();
    if (!this.#transboxOnly) {
      this.#setupTouchOperations();
    }

    if (!this.#transboxOnly && this.#isUserscript) {
      this.#registerShortcuts();
      if (!this.#isIframe) {
        this.#registerMenus();
      }
    }

    if (!this.#transboxOnly) {
      this.#setupSpaListeners();
    }
    this.#isActive = true;
    logger.child("translator-manager").info("TranslatorManager started.");
  }

  /**
   * 重启运行期子模块，用于 SPA 替换 body/html 后重新挂载。
   *
   * restart 不会重新注册全局消息监听、快捷键、触屏手势或油猴菜单。
   * 它只快照当前运行期状态，销毁挂 DOM 的子模块，再用快照创建新实例。
   * 这能保留用户当前的翻译开关、划词翻译开关和输入框翻译开关。
   */
  restart(reason = "spa-navigation") {
    if (!this.#isActive) {
      logger
        .child("translator-manager")
        .debug("TranslatorManager is not running.");
      return;
    }
    this.#storageRevision += 1;

    // Read live settings and the pre-preview state while the editor session still exists.
    const state = this.#snapshotRuntimeState();
    this.#destroyRuntimeModules();

    this.#setting = state.setting;
    this.#rule = state.rule;
    this.#fabConfig = state.fabConfig;
    this.#favWords = state.favWords;

    this.#createRuntimeModules();
    this.#refreshDocumentElementObserver();
    logger
      .child("translator-manager")
      .debug("TranslatorManager restarted:", reason);
  }

  /**
   * 停止前台翻译业务并释放所有注册项。
   *
   * stop 会清理 SPA timer/observer、全局通信监听、快捷键、触屏手势、
   * 油猴菜单和运行期子模块。stop 后 body/html 变化不应再触发 restart。
   */
  stop() {
    if (!this.#isActive) {
      logger
        .child("translator-manager")
        .debug("TranslatorManager is not running.");
      return;
    }
    this.#storageRevision += 1;

    this.#clearSpaRefreshTimer();
    this.#teardownSpaListeners();
    this.#storageChanges?.removeListener(this.#storageChangeHandler);
    this.#storageChanges = null;

    window.removeEventListener(
      EVENT_KISS_TRANSLATOR,
      this.#windowMessageHandler
    );
    if (this.#isUserscript) {
      window.removeEventListener("message", this.#innerMessageHandler);
    } else {
      browser.runtime.onMessage.removeListener(this.#browserMessageHandler);
      window.removeEventListener(
        "contextmenu",
        this.#rememberContextMenuImage,
        true
      );
      if (this.#isIframe) {
        window.removeEventListener("message", this.#innerMessageHandler);
      }
    }

    this.#clearShortcuts.forEach((clear) => clear());
    this.#clearShortcuts = [];

    this.#clearTouchListeners.forEach((clear) => clear());
    this.#clearTouchListeners = [];

    if (globalThis.GM && this.#menuCommandIds.length > 0) {
      this.#menuCommandIds.forEach((id) => GM.unregisterMenuCommand?.(id));
      this.#menuCommandIds = [];
    }

    this.#destroyRuntimeModules();
    this.#isActive = false;
    logger.child("translator-manager").info("TranslatorManager stopped.");
  }

  /**
   * 创建所有会读写页面 DOM 或注册局部状态的运行期子模块。
   *
   * 每个子模块拿到的都是独立配置副本，避免子模块内部修改状态时污染
   * manager 保存的基线快照；restart 时会用当前运行期 getter 重新同步。
   */
  #createRuntimeModules() {
    if (this.#transboxOnly) {
      this._transboxManager = new TransboxManager({
        ...this.#cloneConfig(this.#setting),
        rule: this.#cloneConfig(this.#rule),
      });
      return;
    }

    this._translator = new Translator({
      rule: this.#cloneConfig(this.#rule),
      setting: this.#cloneConfig(this.#setting),
      favWords: this.#cloneConfig(this.#favWords),
      isUserscript: this.#isUserscript,
      isIframe: this.#isIframe,
    });

    this.#touchMode = this._translator.setTouchMode?.(this.#touchMode) || "off";

    this._transboxManager = new TransboxManager({
      ...this.#cloneConfig(this.#setting),
      rule: this.#cloneConfig(this.#rule),
    });

    // Frames keep page, selection, and hover translation, but no top-level UI.
    if (!this.#isIframe) {
      // Keep top-frame UI out of child-frame startup without loading page scripts.
      const { InputTranslator } = require("./inputTranslate");
      const { PopupManager } = require("./popupManager");
      const { FabManager } = require("./fabManager");
      const { RuleEditorManager } = require("./ruleEditorManager");
      this._inputTranslator = new InputTranslator(
        this.#cloneConfig(this.#setting)
      );
      this._popupManager = new PopupManager({
        translator: this._translator,
        processActions: this.#processActions.bind(this),
      });
      this._ruleEditorManager = new RuleEditorManager({
        translator: this._translator,
        pauseInteractions: () => this.#pausePageInteractions(),
      });
      this._fabManager = new FabManager({
        processActions: this.#processActions.bind(this),
        fabConfig: this.#cloneConfig(this.#fabConfig),
        getSelectionEnabled: () => Boolean(this._transboxManager?.isEnabled()),
        onVisibilityChange: (isHide) => {
          // Persist the confirmed page preference across SPA runtime recreation.
          this.#fabConfig = { ...this.#fabConfig, isHide };
        },
      });
      this._imageTranslateManager = new ImageTranslateManager({
        setting: this.#cloneConfig(this.#setting),
        rule: this.#cloneConfig(this.#rule),
        isIframe: this.#isIframe,
        onScreenshotSessionChange: (active) => {
          if (active) this._fabManager?.suspend();
          else this._fabManager?.resume();
        },
      });
    }
  }

  #pausePageInteractions({ suspendFab = false } = {}) {
    const selectionEnabled = Boolean(this._transboxManager?.isEnabled());
    const inputEnabled = Boolean(
      this._translator?.setting?.inputRule?.transOpen
    );
    this._transboxManager?.disable();
    this._inputTranslator?.disable();
    if (suspendFab) {
      this._fabManager?.suspend();
    }
    return () => {
      if (selectionEnabled) this._transboxManager?.enable();
      if (inputEnabled) this._inputTranslator?.enable();
      if (suspendFab) {
        this._fabManager?.resume();
      }
      this.#notifyTouchState();
    };
  }

  #openAreaSelect() {
    if (this.#isIframe || this.#transboxOnly || !this._translator) {
      return { error: "Area selection is unavailable in this frame." };
    }
    if (this._ruleEditorManager?.session) {
      return {
        error: "Page controls are paused while the rule editor is open.",
      };
    }
    if (this._areaSelectOverlay?.isOpen) {
      this._areaSelectOverlay.close();
      this._areaSelectOverlay = null;
      return { ...this.#getRuntimeResponse(), areaSelectOpened: false };
    }
    const overlay = new AreaSelectOverlay({
      translator: this._translator,
      onOpen: () => {
        this.#resumeAreaSelectInteractions = this.#pausePageInteractions({
          suspendFab: true,
        });
        this._popupManager?.hide();
      },
      onClose: () => {
        if (this._areaSelectOverlay === overlay) {
          this._areaSelectOverlay = null;
        }
        const resume = this.#resumeAreaSelectInteractions;
        this.#resumeAreaSelectInteractions = null;
        resume?.();
      },
    });
    this._areaSelectOverlay = overlay;
    const opened = overlay.start();
    if (!opened) {
      if (this._areaSelectOverlay === overlay) {
        this._areaSelectOverlay = null;
      }
      return { error: "Area selection could not be opened." };
    }
    return { ...this.#getRuntimeResponse(), areaSelectOpened: true };
  }

  /**
   * 销毁运行期子模块，并清空引用以帮助 GC。
   *
   * 这里不清理全局消息、快捷键和菜单；那些属于 start/stop 生命周期。
   * restart 只调用本方法，避免重复注册全局入口。
   */
  #destroyRuntimeModules() {
    this.#contextMenuImage = null;
    this._areaSelectOverlay?.destroy();
    this._areaSelectOverlay = null;
    this.#resumeAreaSelectInteractions = null;
    this._ruleEditorManager?.destroy();
    this._ruleEditorManager = null;
    this._popupManager?.destroy();
    this._imageTranslateManager?.destroy();
    this._fabManager?.destroy();
    this._transboxManager?.disable();
    this._inputTranslator?.disable();
    this._translator?.stop();

    this._translator = null;
    this._transboxManager = null;
    this._inputTranslator = null;
    this._popupManager = null;
    this._fabManager = null;
    this._imageTranslateManager = null;
  }

  /**
   * 克隆配置对象，隔离 manager 快照和子模块运行期可变状态。
   *
   * 优先使用 structuredClone 以保留更多数据类型；如果宿主不支持或克隆
   * 失败，则回退到 JSON clone。本项目当前配置主要是普通 JSON 数据。
   */
  #cloneConfig(value) {
    if (value == null) return value;
    if (typeof globalThis.structuredClone === "function") {
      try {
        return globalThis.structuredClone(value);
      } catch (err) {
        logger
          .child("translator-manager")
          .debug("structuredClone failed, using JSON clone.", err);
      }
    }
    return JSON.parse(JSON.stringify(value));
  }

  /**
   * 从当前运行期实例读取最新状态，作为 restart 重建子模块的输入。
   *
   * Translator 的 getter 会返回当前 rule/setting 的副本，所以可保留
   * 用户在页面内切换过的全文翻译、划词翻译、输入框翻译等开关。
   */
  #snapshotRuntimeState() {
    const editing = this._ruleEditorManager?.session?.runtimeState;
    const setting = this.#cloneConfig(this.#getRuntimeSetting());
    const rule = this.#cloneConfig(this._translator?.rule || this.#rule);
    if (editing) {
      rule.transOpen = editing.enabled ? "true" : "false";
      setting.mouseHoverSetting.useMouseHover = editing.mouseHover;
    }
    return {
      setting,
      rule,
      fabConfig: this.#cloneConfig(this.#fabConfig),
      favWords: this.#cloneConfig(this.#favWords),
    };
  }

  #getRuntimeSetting() {
    const setting = this._translator?.setting || this.#setting;
    if (!this.#transboxOnly || !this._transboxManager) return setting;

    // PDF pages have no Translator to keep the selection setting in sync.
    return {
      ...setting,
      tranboxSetting: {
        ...setting?.tranboxSetting,
        transOpen: this._transboxManager.isEnabled(),
      },
    };
  }

  #initializeDocumentInfo() {
    if (this.#isUserscript) return;
    const identity = getPopupDocumentIdentity();
    this.#documentToken = identity.token;
    if (!this.#isIframe) {
      this.#documentInfo = { ...identity, frameId: 0 };
      return;
    }
    // The background reads frameId from MessageSender; a child cannot infer it
    // from its URL or DOM position, especially across cross-origin frames.
    this.#documentReady = Promise.resolve(
      browser?.runtime?.sendMessage?.({ action: MSG_GET_FRAME_ID })
    )
      .then((frameId) => {
        if (Number.isInteger(frameId)) {
          this.#documentInfo = { ...identity, frameId };
        }
      })
      .catch(() => {})
      .finally(() => {
        this.#documentReady = null;
      });
  }

  #getRuntimeResponse() {
    return {
      rule: this._translator?.rule || this.#rule,
      setting: this.#getRuntimeSetting(),
      capabilities: {
        pageTranslation: Boolean(this._translator),
        selectionTranslation: Boolean(this._transboxManager),
        hoverTranslation: Boolean(this._translator),
        inputTranslation: Boolean(this._inputTranslator),
        ruleEditor: Boolean(this._ruleEditorManager),
      },
      isTopFrame: !this.#isIframe,
      document: this.#documentInfo,
    };
  }

  /**
   * 注册 SPA 相关监听。
   *
   * 采用两层策略：
   * - document/documentElement 的 MutationObserver 发现 body/html 替换时 restart；
   * - pageshow/turbo 事件没有替换容器时只 rescan，修复 BFCache/Turbo 状态过期。
   */
  #setupSpaListeners() {
    this.#documentObserver = new MutationObserver(() => {
      this.#handleDocumentContainerMutation("document");
    });
    // 监听 document 的直接子节点，用于捕捉 documentElement/html 被替换。
    this.#documentObserver.observe(document, { childList: true });

    this.#refreshDocumentElementObserver();
    window.addEventListener("pageshow", this.#pageRestoreHandler);
    document.addEventListener(
      "turbo:frame-load",
      this.#spaNavigationHandler,
      true
    );
  }

  /**
   * 注销 SPA 监听并清空当前已知容器引用。
   */
  #teardownSpaListeners() {
    this.#documentObserver?.disconnect();
    this.#documentObserver = null;

    this.#documentElementObserver?.disconnect();
    this.#documentElementObserver = null;

    this.#knownDocumentElement?.removeEventListener(
      "turbo:load",
      this.#spaNavigationHandler
    );
    this.#knownDocumentElement = null;
    this.#knownBody = null;

    window.removeEventListener("pageshow", this.#pageRestoreHandler);
    document.removeEventListener(
      "turbo:frame-load",
      this.#spaNavigationHandler,
      true
    );
  }

  /**
   * 重新绑定当前 documentElement 上的 body 观察器和 turbo:load 监听。
   *
   * body/html 被替换后，旧 documentElement 上的监听器已经不再可靠；
   * restart 完成后必须刷新已知引用和 observer。
   */
  #refreshDocumentElementObserver() {
    this.#documentElementObserver?.disconnect();
    this.#documentElementObserver = null;

    this.#knownDocumentElement?.removeEventListener(
      "turbo:load",
      this.#spaNavigationHandler
    );

    // 这两个引用是判断“容器是否真的被替换”的基准。
    this.#knownDocumentElement = document.documentElement;
    this.#knownBody = document.body;

    if (!this.#knownDocumentElement) return;

    this.#knownDocumentElement.addEventListener(
      "turbo:load",
      this.#spaNavigationHandler
    );
    this.#documentElementObserver = new MutationObserver(() => {
      this.#handleDocumentContainerMutation("documentElement");
    });
    // 监听 documentElement 的直接子节点，用于捕捉 body 被整体替换。
    this.#documentElementObserver.observe(this.#knownDocumentElement, {
      childList: true,
    });
  }

  /**
   * 处理 DOM 容器观察事件。
   *
   * MutationObserver 会因任意直接子节点变化触发；只有 body/html 引用变化
   * 才说明运行期 DOM 挂载点失效，需要重启子模块。
   */
  #handleDocumentContainerMutation(reason) {
    if (this.#hasDocumentContainerChanged()) {
      this.#scheduleSpaRefresh("restart", reason);
    }
  }

  /**
   * BFCache 恢复处理。
   *
   * 普通首次 pageshow 不需要处理；persisted=true 表示从 BFCache 恢复，
   * content script 不会重新执行，但 Translator 的内部扫描状态可能过期。
   */
  #handlePageRestore(event) {
    if (event.type === "pageshow" && event.persisted !== true) return;
    this.#scheduleSpaRefresh("rescan", event.type);
  }

  /**
   * Turbo 导航完成处理。
   *
   * Turbo 事件本身不一定替换 body/html，因此默认只请求 rescan。
   * 如果同一轮事件里观察到容器替换，调度器会自动升级为 restart。
   */
  #handleSpaNavigation(event) {
    this.#scheduleSpaRefresh("rescan", event.type);
  }

  /**
   * 合并 SPA 刷新请求，并保证 restart 优先于 rescan。
   *
   * 同一次前进/后退可能连续触发 turbo:load、turbo:frame-load、
   * pageshow 和 MutationObserver。这里用 0ms timer 将它们合并，
   * 避免重复 rescan/restart。
   */
  #scheduleSpaRefresh(type, reason) {
    if (!this.#isActive) return;

    if (this.#spaRefreshTimer) {
      clearTimeout(this.#spaRefreshTimer);
      this.#spaRefreshTimer = null;
    }

    // 一旦出现 restart 请求，本轮调度不能被后续 rescan 降级。
    if (type === "restart" || this.#pendingSpaRefresh !== "restart") {
      this.#pendingSpaRefresh = type;
      this.#pendingSpaRefreshReason = reason;
    }

    if (type === "restart") {
      this.#pendingSpaRefreshReason = reason;
    }

    this.#spaRefreshTimer = setTimeout(() => {
      const refreshType = this.#pendingSpaRefresh;
      const refreshReason = this.#pendingSpaRefreshReason;
      this.#spaRefreshTimer = null;
      this.#pendingSpaRefresh = null;
      this.#pendingSpaRefreshReason = "";

      if (!this.#isActive) return;

      if (refreshType === "restart" || this.#hasDocumentContainerChanged()) {
        this.restart(refreshReason);
        return;
      }

      this._translator?.rescan();
      this.#notifyTouchState();
      logger
        .child("translator-manager")
        .debug("TranslatorManager rescanned:", refreshReason);
    }, 0);
  }

  /**
   * 清理尚未执行的 SPA 刷新任务。
   */
  #clearSpaRefreshTimer() {
    if (!this.#spaRefreshTimer) return;

    clearTimeout(this.#spaRefreshTimer);
    this.#spaRefreshTimer = null;
    this.#pendingSpaRefresh = null;
    this.#pendingSpaRefreshReason = "";
  }

  /**
   * 判断当前页面根容器是否已被替换。
   */
  #hasDocumentContainerChanged() {
    return (
      document.documentElement !== this.#knownDocumentElement ||
      document.body !== this.#knownBody
    );
  }

  /**
   * 根据运行环境注册消息通道。
   *
   * Userscript 环境通过 window message 通信；扩展环境通过 runtime.onMessage
   * 接收 background 指令，iframe 中还要监听父页面转发的 window message。
   */
  #setupMessageListeners() {
    if (this.#isUserscript) {
      window.addEventListener("message", this.#innerMessageHandler);
    } else {
      browser.runtime.onMessage.addListener(this.#browserMessageHandler);
      if (!this.#transboxOnly) {
        window.addEventListener(
          "contextmenu",
          this.#rememberContextMenuImage,
          true
        );
      }
      if (this.#isIframe) {
        window.addEventListener("message", this.#innerMessageHandler);
      }
    }

    window.addEventListener(EVENT_KISS_TRANSLATOR, this.#windowMessageHandler);
  }

  #rememberContextMenuImage = (event) => {
    if (!event.isTrusted) return;
    // 浏览器回传图片 URL，但同一页面可能有多张图共用 URL，因此记录实际点击的元素。
    const image = event
      .composedPath()
      .find((node) => node instanceof HTMLImageElement);
    this.#contextMenuImage = image
      ? { image, srcUrl: image.currentSrc || image.src }
      : null;
  };

  /** Keep the active document's API list current without recreating its UI. */
  #setupStorageListener() {
    const storageChanges = browser?.storage?.onChanged;
    if (
      this.#isUserscript ||
      typeof storageChanges?.addListener !== "function" ||
      typeof storageChanges?.removeListener !== "function"
    ) {
      return;
    }
    storageChanges.addListener(this.#storageChangeHandler);
    this.#storageChanges = storageChanges;
    const storageArea = browser?.storage?.local;
    if (typeof storageArea?.get !== "function") return;

    // Settings can change after common.run reads them but before this listener
    // starts. Read once after subscribing, without replacing newer live state.
    const revision = ++this.#storageRevision;
    Promise.resolve()
      .then(() => storageArea.get(STOKEY_SETTING))
      .then((stored) => {
        if (
          !this.#isActive ||
          revision !== this.#storageRevision ||
          this.#storageChanges !== storageChanges
        ) {
          return;
        }
        this.#handleStorageChange(
          { [STOKEY_SETTING]: { newValue: stored?.[STOKEY_SETTING] } },
          "local"
        );
      })
      .catch((error) =>
        logger
          .child("translator-manager")
          .debug("Read current API settings", error)
      );
  }

  #handleStorageChange(changes, areaName) {
    if (!this.#isActive || areaName !== "local") return;
    if (!Object.prototype.hasOwnProperty.call(changes || {}, STOKEY_SETTING)) {
      return;
    }
    this.#storageRevision += 1;
    const value = changes?.[STOKEY_SETTING]?.newValue;
    if (typeof value !== "string") return;

    let setting;
    try {
      setting = JSON.parse(value);
    } catch (_error) {
      return;
    }
    if (
      !setting ||
      typeof setting !== "object" ||
      Array.isArray(setting) ||
      !Array.isArray(setting.transApis) ||
      setting.transApis.some(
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
    this._imageTranslateManager?.updateSetting(setting);
    if (isSameStorageValue(setting.transApis, this.#setting?.transApis)) {
      return;
    }

    // Only the API list is live; runtime feature toggles retain their state.
    const transApis = this.#cloneConfig(setting.transApis);
    this.#setting = { ...this.#setting, transApis };
    this._translator?.updateApiSettings(this.#cloneConfig(transApis));
  }

  /**
   * 根据设置注册触屏手势。
   */
  #setupTouchOperations() {
    if (this.#isIframe) return;

    const { touchModes = [2] } = this._translator.setting;
    if (touchModes.length === 0) {
      return;
    }

    const handleTap = () => {
      this.#processActions({ action: MSG_TRANS_TOGGLE });
    };

    const handleListener = (mode) => {
      let options = null;
      switch (mode) {
        case 2:
        case 3:
        case 4:
          options = { taps: 1, fingers: mode };
          break;
        case 5:
          options = { taps: 2, fingers: 1 };
          break;
        case 6:
          options = { taps: 3, fingers: 1 };
          break;
        case 7:
          options = { taps: 2, fingers: 2 };
          break;
        default:
      }
      if (options) {
        this.#clearTouchListeners.push(touchTapListener(handleTap, options));
      }
    };

    touchModes.forEach((mode) => handleListener(mode));
  }

  /**
   * 处理同窗口 CustomEvent 通信。
   * 网页公开接口只接收固定动作及其必要参数。
   */
  #handleWindowMessage(event) {
    this.#handlePageMessage(event, false);
  }

  /**
   * 处理 iframe 或页面内 postMessage 通信。
   * 跨窗口消息始终不可信，只同步 UI 状态和有限的面板规则字段。
   */
  #handleInnerMessage(event) {
    this.#handlePageMessage(event, true);
  }

  #handlePageMessage(event, isFrame) {
    let message;
    try {
      message = readPageMessage(
        isFrame ? event.data : event.detail,
        isFrame,
        this.#setting
      );
    } catch (_error) {
      // Page-owned getters and proxies may throw while being read.
      return;
    }
    if (message) this.#processActions(message);
  }

  /**
   * 处理扩展 background 发送的 runtime 消息。
   */
  #handleBrowserMessage(message, sender, sendResponse) {
    const shouldRespond =
      !message.responseDocumentToken ||
      message.responseDocumentToken === this.#documentToken;
    // The first delivery belongs only to the selected document. The subsequent
    // broadcast excludes it so toggles cannot execute twice in that document.
    if (
      !shouldRespond ||
      message.sourceDocument?.token === this.#documentToken
    ) {
      return false;
    }
    const respond = (response) => {
      if (shouldRespond) sendResponse(response);
    };
    const processMessage = () => {
      try {
        if (!this.#isActive) {
          respond({
            error: "The requested runtime is no longer active.",
            code: "STALE_DOCUMENT",
          });
          return;
        }
        const result = this.#processActions(message, true);
        respond(result || this.#getRuntimeResponse());
      } catch (error) {
        respond({ error: error?.message || String(error) });
      }
    };
    if (message.sourceDocument) {
      // Verify at each receiving runtime, not before sending the broadcast:
      // navigation can replace the entire page while the message is in flight.
      // The background supplies the tab ID from this runtime's MessageSender.
      // Keep consecutive controls in arrival order even when validation takes
      // different amounts of time. Validate only when this command reaches the
      // queue head so a queued command cannot reuse an earlier document check.
      this.#forwardedCommandQueue = this.#forwardedCommandQueue
        .then(() =>
          browser.runtime.sendMessage({
            action: MSG_VALIDATE_DOCUMENT,
            args: message.sourceDocument,
          })
        )
        .then(
          (current) => {
            if (current === true) processMessage();
            else
              respond({
                error: "The requested document is no longer current.",
                code: "STALE_DOCUMENT",
              });
          },
          (error) => respond({ error: error?.message || String(error) })
        );
      return true;
    }
    if (
      shouldRespond &&
      (message.action === MSG_TRANS_GETRULE || message.responseDocumentToken) &&
      !this.#documentInfo
    ) {
      if (!this.#documentReady) this.#initializeDocumentInfo();
      if (this.#documentReady) {
        // A child must not publish a usable-looking snapshot before the
        // background has supplied the frame ID needed to verify that document.
        this.#documentReady.then(processMessage);
        return true;
      }
    }
    processMessage();
    // Unselected documents neither execute the command nor claim its response.
    return shouldRespond;
  }

  /**
   * 注册页面级快捷键，并保存每个快捷键的清理函数。
   *
   * 键盘事件只会到达获得焦点的文档。Userscript 没有 background 统一分发，
   * 所以子 iframe 也要注册快捷键，并把动作交给顶层页面；顶层页面执行后
   * 再逐层广播给所有 iframe。子 iframe 不在本地执行，避免广播回来时重复切换。
   */
  #registerShortcuts() {
    const { shortcuts, tranboxSetting } = this._translator.setting;
    const run = this.#isIframe
      ? (action) => sendTopMsg(action)
      : (action) => this.#processActions({ action });
    this.#clearShortcuts = [
      shortcutRegister(shortcuts[OPT_SHORTCUT_TRANSLATE], () =>
        run(MSG_TRANS_TOGGLE)
      ),
      shortcutRegister(shortcuts[OPT_SHORTCUT_TRANSONLY], () =>
        run(MSG_TRANS_TOGGLE_ONLY)
      ),
      shortcutRegister(shortcuts[OPT_SHORTCUT_STYLE], () =>
        run(MSG_TRANS_TOGGLE_STYLE)
      ),
      shortcutRegister(shortcuts[OPT_SHORTCUT_POPUP], () =>
        run(MSG_POPUP_TOGGLE)
      ),
      shortcutRegister(tranboxSetting?.tranboxShortcut, () =>
        run(MSG_TRANSBOX_TOGGLE)
      ),
    ];
    // 设置页只从顶层页面打开：沙箱 iframe 可能禁止弹出新窗口。
    if (!this.#isIframe) {
      this.#clearShortcuts.push(
        shortcutRegister(shortcuts[OPT_SHORTCUT_SETTING], () =>
          window.open(process.env.REACT_APP_OPTIONSPAGE, "_blank")
        )
      );
    }
  }

  /**
   * 注册油猴菜单命令。
   */
  #registerMenus() {
    if (!globalThis.GM) return;
    const { contextMenuType, uiLang } = this._translator.setting;
    if (contextMenuType === 0) return;

    const i18n = newI18n(uiLang || "zh");

    this.#menuCommandIds = [
      GM.registerMenuCommand?.(
        i18n("translate_switch"),
        () => this.#processActions({ action: MSG_TRANS_TOGGLE }),
        "Q"
      ),
      GM.registerMenuCommand?.(
        i18n("transonly_alt"),
        () => this.#processActions({ action: MSG_TRANS_TOGGLE_ONLY }),
        "Q"
      ),
      GM.registerMenuCommand?.(
        i18n("toggle_style"),
        () => this.#processActions({ action: MSG_TRANS_TOGGLE_STYLE }),
        "C"
      ),
      GM.registerMenuCommand?.(
        i18n("open_menu"),
        () => this.#processActions({ action: MSG_POPUP_TOGGLE }),
        "K"
      ),
      GM.registerMenuCommand?.(
        i18n("open_setting"),
        () => window.open(process.env.REACT_APP_OPTIONSPAGE, "_blank"),
        "O"
      ),
    ];
  }

  /**
   * 翻译动作分发入口。
   *
   * 顶层页面发起的动作会同步广播给 iframe；来自扩展 background 的动作
   * 已经是统一入口，不再二次广播，避免 iframe 收到重复指令。
   */
  #notifyTouchState() {
    document.dispatchEvent(
      new CustomEvent(EVENT_KISS_INNER, {
        detail: {
          action: MSG_TOUCH_TRANSLATE_STATE,
          touchTranslate: this.#getTouchState(),
        },
      })
    );
  }

  #getTouchState() {
    return {
      mode: this._translator?.touchMode ?? this.#touchMode,
      supported: supportsTouch(),
      direction:
        this._translator?.setting?.mouseHoverSetting?.touchDirection || "right",
      blocked: isInBlacklist(
        window.location.href,
        this._translator?.setting?.mouseHoverSetting?.blacklist
      ),
    };
  }

  #processActions(
    { action, args, expectedDocumentToken } = {},
    fromExt = false
  ) {
    if (!action) return;
    if (
      expectedDocumentToken &&
      expectedDocumentToken !== this.#documentToken
    ) {
      return {
        error: "The requested document is no longer current.",
        code: "STALE_DOCUMENT",
      };
    }
    if (action === MSG_TOUCH_TRANSLATE_STATE)
      return { touchTranslate: this.#getTouchState() };
    if (action === MSG_TOUCH_TRANSLATE_MODE_SET) {
      if (
        (!this._ruleEditorManager?.session || args?.mode === "off") &&
        ["off", "tap", "swipe"].includes(args?.mode) &&
        (args.direction === undefined ||
          ["left", "right"].includes(args.direction))
      ) {
        this.#touchMode =
          (args.direction === undefined
            ? this._translator?.setTouchMode(args.mode)
            : this._translator?.setTouchMode(args.mode, args.direction)) ||
          "off";
        // Saved modes also start in child frames, which have no status bar.
        // Relay off even for extension commands so their controls can stop them.
        if (args.mode === "off") sendIframeMsg(action, { mode: "off" });
      }
      const touchTranslate = this.#getTouchState();
      this.#notifyTouchState();
      return { touchTranslate };
    }
    // Editing belongs to this frame. Never broadcast the editor or its changes.
    if (action === MSG_RULE_EDITOR) {
      if (!this._ruleEditorManager) {
        return { error: "The rule editor is unavailable in this frame." };
      }
      if (this._areaSelectOverlay?.isOpen) {
        this._areaSelectOverlay.close();
        this._areaSelectOverlay = null;
      }
      this._ruleEditorManager.open();
      if (
        !this._ruleEditorManager.session ||
        !this._ruleEditorManager.isVisible
      ) {
        return { error: "The rule editor could not be opened." };
      }
      this._popupManager?.hide();
      this.#notifyTouchState();
      return { ...this.#getRuntimeResponse(), ruleEditorOpened: true };
    }
    if (this._ruleEditorManager?.session && action !== MSG_TRANS_GETRULE) {
      return {
        error: "Page controls are paused while the rule editor is open.",
      };
    }
    if (action === MSG_AREA_SELECT_TRANSLATE) {
      return this.#openAreaSelect();
    }

    const requiresTranslator = [
      MSG_TRANS_TOGGLE,
      MSG_TRANS_TOGGLE_ONLY,
      MSG_TRANS_TOGGLE_STYLE,
      MSG_TRANS_PUTRULE,
      MSG_MOUSEHOVER_TOGGLE,
      MSG_HOVERNODE_TOGGLE,
    ].includes(action);
    const requiresTransbox = [MSG_OPEN_TRANBOX, MSG_TRANSBOX_TOGGLE].includes(
      action
    );
    const requiresInput = [MSG_TRANSINPUT_TOGGLE, MSG_INPUT_TRANSLATE].includes(
      action
    );
    if (
      (requiresTranslator && !this._translator) ||
      (requiresTransbox && !this._transboxManager) ||
      (requiresInput && !this._inputTranslator) ||
      (action === MSG_POPUP_TOGGLE && !this._popupManager)
    ) {
      return {
        error: `Message action is unavailable in this frame: ${action}`,
      };
    }

    // Keep shared translation commands in sync without forwarding top-only UI.
    if (
      !fromExt &&
      !requiresInput &&
      action !== MSG_POPUP_TOGGLE &&
      action !== MSG_TRANS_GETRULE
    ) {
      if (action === MSG_TRANS_PUTRULE) {
        const patch = frameRulePatch(args, this.#setting, true);
        if (patch) sendIframeMsg(action, patch);
      } else {
        const message = readPageMessage({ action, args }, true, this.#setting);
        if (message) sendIframeMsg(message.action, message.args);
      }
    }

    logger.child("translator-manager").debug("process action:", action, args);

    switch (action) {
      case MSG_TRANS_TOGGLE:
        if (typeof args?.enabled === "boolean") {
          args.enabled
            ? this._translator?.enable()
            : this._translator?.disable();
        } else {
          this._translator?.toggle();
        }
        break;
      case MSG_TRANS_TOGGLE_ONLY:
        this._translator?.toggleTransOnly();
        break;
      case MSG_TRANS_TOGGLE_STYLE:
        this._translator?.toggleStyle();
        break;
      case MSG_TRANS_GETRULE:
        break;
      case MSG_TRANS_PUTRULE:
        this._translator?.updateRule(args);
        this.#rule = this.#cloneConfig(this._translator.rule);
        this._imageTranslateManager?.updateRule(args);
        this._transboxManager?.update({ rule: this.#cloneConfig(this.#rule) });
        break;
      case MSG_OPEN_TRANBOX:
        document.dispatchEvent(
          new CustomEvent(EVENT_KISS_INNER, {
            detail: { action: MSG_OPEN_TRANBOX, args },
          })
        );
        break;
      case MSG_POPUP_TOGGLE:
        this._popupManager?.toggle();
        break;
      case MSG_IMAGE_SCREENSHOT:
        this._imageTranslateManager?.startScreenshot();
        break;
      case MSG_TRANSLATE_IMAGE: {
        if (!fromExt || this.#transboxOnly) break;
        const target = this.#contextMenuImage;
        this.#contextMenuImage = null;
        if (
          !target?.image.isConnected ||
          args?.srcUrl !== target.srcUrl ||
          (target.image.currentSrc || target.image.src) !== target.srcUrl
        ) {
          break;
        }
        // 子 frame 仅在显式翻译图片时创建弹窗，不启动悬停按钮或截图框选。
        this._imageTranslateManager ??= new ImageTranslateManager({
          setting: this.#cloneConfig(this._translator.setting),
          rule: this.#cloneConfig(this._translator.rule),
          isIframe: this.#isIframe,
        });
        this._imageTranslateManager.openImage(target.image, "all");
        break;
      }
      case MSG_TRANSBOX_TOGGLE:
        if (typeof args?.enabled === "boolean") {
          args.enabled
            ? this._transboxManager?.enable()
            : this._transboxManager?.disable();
          if (
            Boolean(this._translator?.setting?.tranboxSetting?.transOpen) !==
            args.enabled
          ) {
            this._translator?.toggleTransbox();
          }
        } else {
          this._transboxManager?.toggle();
          this._translator?.toggleTransbox();
        }
        // Notify mounted page controls after the runtime toggle has completed.
        document.dispatchEvent(
          new CustomEvent(EVENT_KISS_INNER, {
            detail: { action: MSG_TRANSBOX_TOGGLE },
          })
        );
        break;
      case MSG_MOUSEHOVER_TOGGLE:
        if (
          typeof args?.enabled !== "boolean" ||
          Boolean(
            this._translator?.setting?.mouseHoverSetting?.useMouseHover
          ) !== args.enabled
        ) {
          this._translator?.toggleMouseHover();
        }
        break;
      case MSG_TRANSINPUT_TOGGLE:
        if (typeof args?.enabled === "boolean") {
          args.enabled
            ? this._inputTranslator?.enable()
            : this._inputTranslator?.disable();
          if (
            Boolean(this._translator?.setting?.inputRule?.transOpen) !==
            args.enabled
          ) {
            this._translator?.toggleInputTranslate();
          }
        } else {
          this._inputTranslator?.toggle();
          this._translator?.toggleInputTranslate();
        }
        break;
      case MSG_HOVERNODE_TOGGLE:
        this._translator?.toggleHoverNode();
        break;
      case MSG_INPUT_TRANSLATE:
        this._inputTranslator?.handleTranslate();
        break;
      default:
        logger
          .child("translator-manager")
          .info("Message action is unavailable:", action);
        return { error: `Message action is unavailable: ${action}` };
    }
    return this.#getRuntimeResponse();
  }
}
