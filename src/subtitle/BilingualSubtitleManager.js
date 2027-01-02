import { logger } from "../libs/log.js";
import { truncateWords, throttle } from "../libs/utils.js";
import { decodeHTMLEntities } from "../libs/html.js";
import { parseMathInText } from "../libs/mathParse.js";
import { apiTranslate } from "../apis/index.js";
import { mergeAbortSignals } from "../libs/request.js";
import { resolveApiPromptSettings } from "../config/prompt.js";
import {
  availableApiForScene,
  withScenePrompt,
} from "../config/serviceSelection.js";
import { trustedTypesHelper } from "../libs/trustedTypes.js";
import { isSubtitleModeEnabled } from "./modes.js";
import {
  addWordHoverStyles,
  WordTooltipController,
  wrapWordsWithSpans,
} from "./wordHover.js";

export const resolveSubtitleTranslateApi = (setting = {}) => {
  const selectedApi =
    availableApiForScene(setting, setting.transApis || [], "translate") ||
    (!setting.transApis && setting.apiSetting);
  if (!selectedApi) return null;
  return resolveApiPromptSettings(
    withScenePrompt(selectedApi, setting),
    setting.prompts,
    setting
  );
};

export const buildHoverTranslationConfig = (setting = {}) => ({
  apiSetting: resolveSubtitleTranslateApi(setting),
  fromLang: setting.fromLang || "auto",
  toLang: setting.toLang,
  translateVariants: setting.translateVariants ?? true,
});

/**
 * @class BilingualSubtitleManager
 * @description 负责控制在 YouTube 原生视频播放器上悬浮渲染双语字幕，以及对字幕进行预翻译缓存管理的核心逻辑类
 */
export class BilingualSubtitleManager {
  // --- 私有成员变量 ---
  #videoEl; // 当前绑定的 HTMLVideoElement 播放器实例
  #formattedSubtitles = []; // 已经分句整理好的全部字幕数组
  #captionWindowEl = null; // 悬浮字幕窗口的内部 DOM 引用
  #paperEl = null; // 悬浮字幕外层背景画布 DOM 引用
  #currentSubtitleIndex = -1; // 当前正在显示的字幕在数组中的索引，-1 代表无字幕显示
  #renderedSubtitle = null; // 当前实际渲染在字幕窗口中的字幕对象，避免与播放时间错位
  #setting = {}; // 全局设置项副本
  #isAdPlaying = false; // 当前视频是否正在播放 YouTube 广告
  #throttledTriggerTranslations; // 预翻译请求防抖节流函数
  #wordTooltipController = null; // 划词查义气泡弹窗控制器
  #seekSyncRafId = null; // 控制进度 seek 完毕后强制同步的 requestAnimationFrame ID
  #translationSessionId = 0; // 当前翻译会话版本 ID，用于防竞态过滤过期异步请求
  #abortController = null; // 用于在实例销毁时中止所有尚未返回的网络请求
  #captionHovered = false;
  #isDragging = false;
  #isPhraseGestureActive = false;
  #hasPendingCaptionRender = false;
  #pendingCaptionSubtitle = undefined;
  #lastRenderSignature = null;
  #cleanupDragging = null;
  #clearHoverPlaybackOwnership = () => {
    this.#wasPlayingBeforeHover = false;
  };
  #wasPlayingBeforeHover = false; // 记录鼠标 hover 单词前视频是否原本处于播放状态，用于离开时恢复播放
  #hoverTarget = null;
  #playerControlBarObserver = null; // 监听播放器底部控制条显隐突变的 MutationObserver
  #playerResizeObserver = null; // 记住位置时监听播放器尺寸变化
  #syncPaperBottomAfterDrag = null; // 拖拽结束后按当前控制条状态修正字幕位置
  #syncPaperPosition = null; // 按当前播放器尺寸和控制条状态重算字幕位置

  /**
   * @param {object} options
   * @param {HTMLVideoElement} options.videoEl - 原生网页 video 节点
   * @param {Array<object>} options.formattedSubtitles - 标准字幕数据列表
   * @param {object} options.setting - 配置对象
   */
  constructor({ videoEl, formattedSubtitles, setting }) {
    this.#setting = setting;
    this.#videoEl = videoEl;
    this.#formattedSubtitles = formattedSubtitles;
    this.#abortController = new AbortController();

    // 绑定事件上下文，确保回调中 this 指向本管理实例
    this.onTimeUpdate = this.onTimeUpdate.bind(this);
    this.onSeeking = this.onSeeking.bind(this);
    this.onSeek = this.onSeek.bind(this);

    // 对预翻译机制进行节流控制，以 (setting.throttleTrans 缺省 30秒) 为步长触发，防止频繁向服务端发送翻译请求
    this.#throttledTriggerTranslations = throttle(
      this.#triggerTranslations.bind(this),
      (setting.throttleTrans ?? 30) * 1000
    );

    // 如果启用了悬浮背词/查词翻译功能，将所需 CSS 样式表写入 head
    if (this.#isHoverLookupEnabled()) {
      addWordHoverStyles();
      this.#wordTooltipController = new WordTooltipController({
        getVideoContainer: () => this.#videoEl.parentElement?.parentElement,
        getTimestamp: () => this.#getCurrentSubtitleStartTime(),
        getTranslationConfig:
          this.#setting.getTranslationConfig ||
          (() => buildHoverTranslationConfig(this.#setting)),
        getSubtitleContext: () => this.#getCurrentSubtitleContext(),
        translatePhrase: (phrase, subtitleContext, options) =>
          this.translatePhrase(phrase, subtitleContext, options),
        autoFavWord: this.#setting.autoFavWord === true,
        ...(typeof this.#setting.i18n === "function"
          ? { i18n: this.#setting.i18n }
          : {}),
        closeDelay: this.#setting.hoverLookupCloseDelay,
        onClose: ({ relatedTarget }) =>
          this.#restoreHoverPlayback(relatedTarget),
      });
    }
  }

  // 判定是否激活了悬浮查词翻译功能
  #isHoverLookupEnabled() {
    return isSubtitleModeEnabled(
      this.#setting.hoverLookupMode,
      this.#setting.enhanceMode
    );
  }

  /**
   * 启动字幕显示及监听流程
   */
  start() {
    if (this.#formattedSubtitles.length === 0) {
      logger
        .child("subtitle")
        .debug("Bilingual Subtitles: No subtitles to display.");
      return;
    }

    logger.child("subtitle").debug("Bilingual Subtitle Manager: Starting...");
    this.#createCaptionWindow(); // 1. 创建悬浮字幕 DOM 树并挂载到网页
    this.#attachEventListeners(); // 2. 绑定视频播放事件
    this.onTimeUpdate(); // 3. 触发一次初始化同步渲染
  }

  /**
   * 销毁当前实例，全面清理 DOM 元素、未决请求、事件监听以及轮询定时器，防止内存泄漏
   */
  destroy() {
    logger.child("subtitle").debug("Bilingual Subtitle Manager: Destroying...");
    this.#wasPlayingBeforeHover = false;
    this.#captionHovered = false;
    this.#isPhraseGestureActive = false;
    this.#hasPendingCaptionRender = false;
    this.#pendingCaptionSubtitle = undefined;
    this.#lastRenderSignature = null;
    this.#currentSubtitleIndex = -1;
    this.#renderedSubtitle = null;
    this.#cleanupDragging?.();
    this.#cleanupDragging = null;
    this.#translationSessionId += 1; // 递增会话 ID，使当前在途的异步请求回调全部失效
    this.#abortController?.abort(); // 中止未返回的底层请求
    this.#abortController = null;
    this.onSubtitleUpdate = null;
    this.#removeEventListeners(); // 解绑视频播放监听
    this.#throttledTriggerTranslations?.cancel(); // 取消节流触发器
    if (this.#seekSyncRafId !== null) {
      cancelAnimationFrame(this.#seekSyncRafId);
      this.#seekSyncRafId = null;
    }
    // 移除字幕渲染容器
    this.#captionWindowEl?.parentElement?.parentElement?.remove();
    // 释放 MutationObserver 监听器
    this.#playerControlBarObserver?.disconnect();
    this.#playerControlBarObserver = null;
    this.#playerResizeObserver?.disconnect();
    this.#playerResizeObserver = null;
    this.#syncPaperBottomAfterDrag = null;
    this.#syncPaperPosition = null;
    this.#formattedSubtitles = [];
    this.#wordTooltipController?.destroy();
    this.#wordTooltipController = null;
  }

  /**
   * 更新当前是否处于广告播放阶段
   * 在广告播放时会隐藏我们的双语字幕，广告结束自动恢复
   */
  setIsAdPlaying(isPlaying) {
    this.#isAdPlaying = isPlaying;
    this.onTimeUpdate();
  }

  /**
   * 监听 YouTube 原生控制栏的显示状态突变。
   * 字幕贴近底部时，控制条弹出需要临时上浮，控制条隐退后回到用户确认的基础位置。
   */
  #observePlayerControlBar() {
    // 手机版没有 .html5-video-player/.ytp-left-controls：退到播放器容器，
    // 控制栏高度按 48px 估算，只做底部定位，不监听桌面版 autohide 类。
    const player =
      this.#videoEl.closest(".html5-video-player, ytm-player, #player") ||
      this.#videoEl.parentElement?.parentElement;
    if (!player) return;
    const controlBar = player.querySelector(".ytp-left-controls");
    const controlBarHeight = controlBar
      ? parseFloat(getComputedStyle(controlBar).height)
      : 48;
    const rememberPosition = this.#setting.rememberPosition === true;
    const configuredRatio = Number(this.#setting.positionRatio);
    let positionRatio =
      rememberPosition &&
      Number.isFinite(configuredRatio) &&
      configuredRatio >= 0 &&
      configuredRatio <= 1
        ? configuredRatio
        : 0.05;

    const clampBaseBottom = (bottom) => {
      const playerHeight = player.clientHeight;
      const captionHeight = this.#paperEl?.offsetHeight || 0;
      const maxBottom = Math.max(0, playerHeight - captionHeight);
      return Math.min(Math.max(0, bottom), maxBottom);
    };

    let baseBottomWhenControlsHidden = clampBaseBottom(
      player.clientHeight * positionRatio
    );
    let lastControlBarHiddenState = null;

    const syncPaperElBottom = ({ force = false } = {}) => {
      // Preserve the dragged bottom until onDragEnd reads and saves it.
      if (this.#isDragging) return;
      // Freeze only the control-bar offset; explicit resizing and dragging still work.
      // 无桌面控制栏时（手机版）不读取 ytp-autohide，与上方注释一致；
      // 手机版按控制栏可见处理底部偏移。
      const isHidden =
        this.#captionHovered && lastControlBarHiddenState !== null
          ? lastControlBarHiddenState
          : controlBar
            ? player.classList.contains("ytp-autohide")
            : false;
      if (!force && isHidden === lastControlBarHiddenState) return;
      lastControlBarHiddenState = isHidden;

      if (rememberPosition) {
        baseBottomWhenControlsHidden = clampBaseBottom(
          player.clientHeight * positionRatio
        );
      } else {
        baseBottomWhenControlsHidden = clampBaseBottom(
          baseBottomWhenControlsHidden
        );
      }

      const shouldFloatAboveControlBar =
        baseBottomWhenControlsHidden < controlBarHeight * 2;
      const bottom = clampBaseBottom(
        !isHidden && shouldFloatAboveControlBar
          ? baseBottomWhenControlsHidden + controlBarHeight
          : baseBottomWhenControlsHidden
      );

      this.#paperEl.style.bottom = `${bottom}px`;
    };

    this.#syncPaperBottomAfterDrag = (draggedBottom) => {
      baseBottomWhenControlsHidden = clampBaseBottom(draggedBottom);
      if (rememberPosition && player.clientHeight > 0) {
        positionRatio = baseBottomWhenControlsHidden / player.clientHeight;
        this.#setting.positionRatio = positionRatio;
        this.#setting.onSubtitlePositionChange?.(positionRatio);
      }
      syncPaperElBottom({ force: true });
    };
    this.#syncPaperPosition = () => syncPaperElBottom({ force: true });

    syncPaperElBottom({ force: true });

    // 只有桌面版需要监听 autohide 类变化；手机版无此控制栏，避免无意义监听。
    if (controlBar) {
      const observer = new MutationObserver(() => syncPaperElBottom());
      observer.observe(player, {
        attributes: true,
        attributeFilter: ["class"],
      });
      this.#playerControlBarObserver = observer;
    }

    // 旋转屏幕/进出全屏都会改变播放器尺寸：无论是否记住位置都监听，
    // 记住位置时按比例还原，否则至少把拖过的位置钳制回画面内，
    // 避免横屏拖到高处、切回竖屏后字幕跑出可视区。
    if (typeof ResizeObserver === "function") {
      this.#playerResizeObserver = new ResizeObserver(() => {
        syncPaperElBottom({ force: true });
      });
      this.#playerResizeObserver.observe(player);
    }
  }

  /**
   * 创建用于渲染双语字幕的 DOM 层次结构，并附加拖拽和查词动作监听器
   */
  #createCaptionWindow() {
    // 1. 最外层全屏透明容器，用于做拖拽的边界范围
    const container = document.createElement("div");
    container.className = `kiss-caption-container notranslate`;
    Object.assign(container.style, {
      position: "absolute",
      width: "100%",
      height: "100%",
      left: "0",
      top: "0",
      zIndex: "55",
      pointerEvents: "none", // 允许穿透，不阻碍原生播放器点击
    });

    // 2. 字幕承载背景板 (paper)
    const paper = document.createElement("div");
    paper.className = `kiss-caption-paper`;
    Object.assign(paper.style, {
      position: "absolute",
      width: "80%",
      left: "50%",
      // 默认贴近底部（原字幕位置）；桌面版随后由控制栏监听按比例修正，
      // 手机版没有该监听时靠此默认值定位，避免浮层跑到视频顶部。
      bottom: "48px",
      transform: "translateX(-50%)",
      textAlign: "center",
      containerType: "inline-size",
      zIndex: "50",
      pointerEvents: "auto", // 自身拦截点击，用来做拖拽操作
      display: "none", // 缺省隐藏，有字幕时显示
    });
    this.#paperEl = paper;

    // 3. 字幕文字展示窗口
    this.#captionWindowEl = document.createElement("div");
    this.#captionWindowEl.className = `kiss-caption-window`;
    // 读取并注入用户自定义的字幕窗口 CSS 样式参数
    this.#captionWindowEl.style.cssText = this.#setting.windowStyle;
    this.#captionWindowEl.style.pointerEvents = "auto";
    this.#captionWindowEl.style.cursor = "grab";
    this.#captionWindowEl.style.opacity = "1";
    // 触摸拖动时禁止浏览器把手势接管为滚动/缩放，否则 pointermove
    // 会被取消（pointercancel），手机版表现为字幕拖不动。
    this.#captionWindowEl.style.touchAction = "none";

    this.#paperEl.appendChild(this.#captionWindowEl);
    container.appendChild(this.#paperEl);

    // 寻找到 YouTube 原生的视频包裹容器节点，以将其挂载进去。
    // 桌面版 video 上两级即播放器；手机版结构不同，优先找播放器容器，
    // 找不到再退回上两级，保证浮层覆盖整个视频区域（含全屏）。
    const videoContainer =
      this.#videoEl.closest(".html5-video-player, ytm-player, #player") ||
      this.#videoEl.parentElement?.parentElement ||
      this.#videoEl.parentElement;
    if (!videoContainer) {
      logger.child("subtitle").debug("could not find videoContainer");
      return;
    }

    // 手机版真机结构：控制栏 #player-control-container 与播放器
    // .html5-video-player 在 #player-container-id 下互为兄弟，控制栏
    // 整层透明手势区盖在播放器之上。浮层若挂在播放器内部，触摸
    // 永远先被控制栏手势层吃掉，字幕拖不动（真机反馈）。故有此
    // 兄弟结构时把浮层挂到共同祖先并拉满层级（仍低于菜单宿主），
    // 容器本身 pointerEvents:none，只有字幕框拦截触摸。
    // 逐级上溯找同时含播放器与控制栏的共同祖先（真机为
    // #player-container-id，播放器中间还隔着 #player 一层）。
    let mountContainer = videoContainer;
    let controlSibling = null;
    for (
      let node = videoContainer.parentElement;
      node && node !== document.body;
      node = node.parentElement
    ) {
      controlSibling = node.querySelector(":scope > #player-control-container");
      if (controlSibling) {
        mountContainer = node;
        break;
      }
    }
    if (controlSibling) container.style.zIndex = "2147483646";
    if (getComputedStyle(mountContainer).position === "static")
      mountContainer.style.position = "relative";
    mountContainer.appendChild(container);

    const isHoverLookupEnabled = this.#isHoverLookupEnabled();

    // 4. 为字幕框启用拖拽交互
    this.#enableDragging(
      this.#paperEl,
      container,
      this.#captionWindowEl,
      (draggedBottom) => this.#syncPaperBottomAfterDrag?.(draggedBottom)
    );

    // Keep our hover pause while the lookup panel is open or awaiting dismissal.
    if (isHoverLookupEnabled) {
      this.#captionWindowEl.addEventListener("pointerenter", () => {
        this.#captionHovered = true;
        if (this.#videoEl && !this.#videoEl.paused) {
          this.#wasPlayingBeforeHover = true;
          this.#videoEl.pause();
        }
      });
      this.#captionWindowEl.addEventListener("pointerleave", (event) => {
        this.#captionHovered = false;
        this.#syncPaperPosition?.();
        this.#hoverTarget = null;
        // 划选短语途中离开字幕框不提前启动关闭计时，待手势结束后统一处理；
        // 其余情况（含在字幕框空白处松手后移出）补齐关闭计时，防止气泡常驻与视频永久暂停
        if (!this.#isPhraseGestureActive) {
          this.#wordTooltipController?.scheduleClose(event.relatedTarget);
        }
        this.#restoreHoverPlayback();
      });
    }

    // 6. 开启底部控制栏显隐监听
    this.#observePlayerControlBar();
  }

  /**
   * 为翻译分词后产生的每一个单词标签绑 hover 移入/移出事件
   */
  #restoreHoverPlayback(relatedTarget = null) {
    // 划选短语途中 pointerleave 不应恢复播放，待手势结束后再统一判断
    if (
      this.#captionHovered ||
      this.#isPhraseGestureActive ||
      this.#wordTooltipController?.isOpen ||
      (relatedTarget instanceof Node &&
        this.#captionWindowEl?.contains(relatedTarget))
    )
      return;
    const resume = this.#wasPlayingBeforeHover;
    this.#wasPlayingBeforeHover = false;
    if (resume && this.#videoEl?.paused) {
      this.#videoEl.play()?.catch(() => {});
    }
  }

  #hideCaptionWindow({ notifyHoverLeave = true } = {}) {
    this.#lastRenderSignature = null;
    this.#renderedSubtitle = null;
    this.#paperEl.style.display = "none";
    // 字幕框隐藏后不会再收到 pointerleave，同步复位悬浮态以避免后续状态卡死
    if (this.#captionHovered) {
      this.#captionHovered = false;
      if (notifyHoverLeave) {
        this.#wordTooltipController?.scheduleClose();
        this.#restoreHoverPlayback();
      }
    }
  }

  #flushPendingCaptionRender({ notifyHoverLeave = true } = {}) {
    if (!this.#hasPendingCaptionRender) return;
    const pendingSubtitle = this.#pendingCaptionSubtitle;
    this.#hasPendingCaptionRender = false;
    this.#pendingCaptionSubtitle = undefined;
    this.#updateCaptionDisplay(pendingSubtitle, { notifyHoverLeave });
  }

  #attachSpanListeners() {
    this.#wordTooltipController?.attachSpanListeners(this.#captionWindowEl);
  }

  /**
   * 为指定的 DOM 元素实现垂直物理边界拖拽算法
   *
   * @param {HTMLElement} dragElement - 被移动的目标节点 (即 paperEl 背景板)
   * @param {HTMLElement} boundaryContainer - 拖拽的绝对视口容器 (限制其不滑出边界)
   * @param {HTMLElement} handleElement - 触发拖拽的鼠标把手区域 (即字面框区域本身)
   * @param {Function} dragEndCallback - 拖拽完成时的通知回调
   */
  #enableDragging(
    dragElement,
    boundaryContainer,
    handleElement,
    dragEndCallback
  ) {
    let hasDragged = false;
    let startX;
    let startY;
    let initialBottom;
    let dragElementHeight;
    let syncTimeout = null;
    let activePointerId = null;
    // 移动阈值：小于此位移视为点击（查词/选词），不算拖动，
    // 避免轻点字幕就把位置改掉或把点击吞掉。
    const DRAG_THRESHOLD = 4;
    let gestureMode = "drag"; // "drag" | "pending" | "phrase"
    let phraseStartWord = null;
    let phraseEndWord = null;
    let phraseParagraph = null;
    let phraseSubtitleRef = null;
    let phraseSubtitleSnapshot = null;
    let phraseTimestampSnapshot = null;

    const eventX = (e) =>
      e.type.startsWith("touch")
        ? (e.touches[0]?.clientX ?? e.changedTouches?.[0]?.clientX)
        : e.clientX;

    const eventY = (e) =>
      e.type.startsWith("touch")
        ? (e.touches[0]?.clientY ?? e.changedTouches?.[0]?.clientY)
        : e.clientY;

    const isMouseStartEvent = (e) =>
      e.type === "mousedown" ||
      (e.type === "pointerdown" && e.pointerType === "mouse");

    const clearPhraseSelection = () => {
      handleElement
        .querySelectorAll(".kiss-word-phrase-select")
        .forEach((el) => el.classList.remove("kiss-word-phrase-select"));
      phraseStartWord = null;
      phraseEndWord = null;
      phraseParagraph = null;
      phraseSubtitleRef = null;
      phraseSubtitleSnapshot = null;
      phraseTimestampSnapshot = null;
      this.#wordTooltipController?.setPhraseSelecting(false);
    };

    const getOrderedPhraseRange = () => {
      if (!phraseParagraph || !phraseStartWord || !phraseEndWord) return null;
      const spans = Array.from(
        phraseParagraph.querySelectorAll(".kiss-subtitle-word")
      );
      const startIdx = spans.indexOf(phraseStartWord);
      const endIdx = spans.indexOf(phraseEndWord);
      if (startIdx === -1 || endIdx === -1) return null;
      const [from, to] =
        startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
      return {
        spans: spans.slice(from, to + 1),
        firstEl: spans[from],
        lastEl: spans[to],
      };
    };

    const highlightPhraseSelection = () => {
      handleElement
        .querySelectorAll(".kiss-word-phrase-select")
        .forEach((el) => el.classList.remove("kiss-word-phrase-select"));
      const rangeInfo = getOrderedPhraseRange();
      if (!rangeInfo) return;
      rangeInfo.spans.forEach((span) =>
        span.classList.add("kiss-word-phrase-select")
      );
    };

    const extractSelectedPhraseText = () => {
      const rangeInfo = getOrderedPhraseRange();
      if (!rangeInfo || rangeInfo.spans.length < 2) return "";
      if (typeof document.createRange === "function") {
        try {
          const range = document.createRange();
          range.setStartBefore(rangeInfo.firstEl);
          range.setEndAfter(rangeInfo.lastEl);
          const text = range.toString();
          if (text) return text;
        } catch {
          // fallback to joining spans
        }
      }
      return rangeInfo.spans.map((span) => span.textContent || "").join(" ");
    };

    const resolveWordUnderPointer = (e) => {
      if (e.target instanceof Element) {
        const direct = e.target.closest(".kiss-subtitle-word");
        if (direct && phraseParagraph?.contains(direct)) return direct;
      }
      if (typeof document.elementFromPoint === "function") {
        const hit = document.elementFromPoint(e.clientX, e.clientY);
        const wordEl = hit?.closest?.(".kiss-subtitle-word");
        if (wordEl && phraseParagraph?.contains(wordEl)) return wordEl;
      }
      return null;
    };

    const stopDragging = () => {
      this.#isDragging = false;
      this.#isPhraseGestureActive = false;
      activePointerId = null;
      gestureMode = "drag";
      clearPhraseSelection();
      handleElement.style.cursor = "grab";
      document.removeEventListener("mousemove", onDragMove, { capture: true });
      document.removeEventListener("touchmove", onDragMove, { capture: true });
      document.removeEventListener("pointermove", onDragMove, {
        capture: true,
      });
      document.removeEventListener("mouseup", onDragEnd, { capture: true });
      document.removeEventListener("touchend", onDragEnd, { capture: true });
      document.removeEventListener("touchcancel", onDragEnd, { capture: true });
      document.removeEventListener("pointerup", onDragEnd, { capture: true });
      document.removeEventListener("pointercancel", onDragEnd, {
        capture: true,
      });
      window.removeEventListener("blur", onDragEnd);
      clearTimeout(syncTimeout);
      syncTimeout = null;
    };

    const onDragStart = (e) => {
      // 限制仅允许鼠标左键拖拽
      if (
        (e.type === "mousedown" || e.pointerType === "mouse") &&
        e.button !== undefined &&
        e.button !== 0
      )
        return;
      // pointerdown/touchstart/mousedown 会连发：后到事件虽不重置拖拽
      // 起点，也必须拦住冒泡/默认行为，否则会穿透播放器手势层或选中文本。
      // 右键已在上方返回，不拦截其菜单行为。
      e.stopPropagation?.();
      if (e.type === "mousedown") e.preventDefault();
      if (this.#isDragging) return;

      this.#isDragging = true;
      hasDragged = false;
      activePointerId = e.pointerId ?? null;
      startX = eventX(e);
      startY = eventY(e);

      // 仅桌面鼠标在字幕单词上按下时进入短语划选待定态；
      // 触屏手势（touchstart / pointerType !== "mouse"）保持原有垂直拖拽行为，避免影响手机端播放器手势。
      const startWord =
        isMouseStartEvent(e) &&
        this.#isHoverLookupEnabled() &&
        e.target instanceof Element
          ? e.target.closest(".kiss-subtitle-word")
          : null;
      if (startWord && handleElement.contains(startWord)) {
        gestureMode = "pending";
        this.#isPhraseGestureActive = true;
        phraseStartWord = startWord;
        phraseEndWord = startWord;
        phraseParagraph = startWord.closest("p") || handleElement;
        // 按下即快照当前字幕上下文与时间戳，避免划选途中切句导致错绑
        phraseSubtitleRef = this.#getCurrentSubtitle();
        phraseSubtitleSnapshot = this.#buildSubtitleContext(phraseSubtitleRef);
        phraseTimestampSnapshot = this.#getCurrentSubtitleStartTime();
      } else {
        gestureMode = "drag";
        handleElement.style.cursor = "grabbing";
      }

      // 记录开始拖动时，字幕框底部与包裹容器底部的绝对间距数值 (bottom)
      initialBottom =
        boundaryContainer.getBoundingClientRect().bottom -
        dragElement.getBoundingClientRect().bottom;

      dragElementHeight = dragElement.offsetHeight;

      // 全局捕获移动与结束事件，防止拖拽过快导致指针移出把手时中断；
      // capture 阶段拦截并 stopPropagation，拖动不穿透到播放器手势层
      // （暂停/上滑推荐）。pointer 事件统一鼠标与触摸，mouse/touch
      // 保留兼容桌面版与无 pointer 事件的环境。
      document.addEventListener("mousemove", onDragMove, { capture: true });
      document.addEventListener("touchmove", onDragMove, {
        capture: true,
        passive: false,
      });
      document.addEventListener("pointermove", onDragMove, {
        capture: true,
        passive: false,
      });
      document.addEventListener("mouseup", onDragEnd, { capture: true });
      document.addEventListener("touchend", onDragEnd, { capture: true });
      document.addEventListener("touchcancel", onDragEnd, { capture: true });
      document.addEventListener("pointerup", onDragEnd, { capture: true });
      document.addEventListener("pointercancel", onDragEnd, {
        capture: true,
      });
      window.addEventListener("blur", onDragEnd);
    };

    const onDragMove = (e) => {
      if (!this.#isDragging) return;
      if (
        activePointerId !== null &&
        e.pointerId !== undefined &&
        e.pointerId !== activePointerId
      )
        return;

      if (gestureMode === "pending") {
        const currentX = eventX(e);
        const currentY = eventY(e);
        const hoveredWord = resolveWordUnderPointer(e);
        const dx =
          currentX !== undefined && startX !== undefined
            ? Math.abs(currentX - startX)
            : 0;
        const dy =
          currentY !== undefined && startY !== undefined
            ? Math.abs(currentY - startY)
            : 0;
        // 先比较位移主方向，避免多行字幕上快速垂直拖动被误判为划选短语
        if (dy >= 6 && dy >= dx) {
          gestureMode = "drag";
          this.#isPhraseGestureActive = false;
          clearPhraseSelection();
          this.#flushPendingCaptionRender();
          handleElement.style.cursor = "grabbing";
        } else if (
          (dx >= 6 && dx > dy) ||
          (hoveredWord && hoveredWord !== phraseStartWord && dx > dy)
        ) {
          gestureMode = "phrase";
          handleElement.style.cursor = "text";
          this.#wordTooltipController?.setPhraseSelecting(true);
          if (hoveredWord) phraseEndWord = hoveredWord;
          highlightPhraseSelection();
          e.preventDefault();
          e.stopPropagation?.();
          return;
        } else {
          return;
        }
      }

      if (gestureMode === "phrase") {
        e.preventDefault();
        e.stopPropagation?.();
        const hoveredWord = resolveWordUnderPointer(e);
        if (hoveredWord) {
          phraseEndWord = hoveredWord;
          highlightPhraseSelection();
        }
        return;
      }

      const currentY = eventY(e);
      if (currentY === undefined) return;
      const deltaY = currentY - startY; // 垂直位移差值
      if (!hasDragged && Math.abs(deltaY) <= DRAG_THRESHOLD) return;

      e.preventDefault();
      e.stopPropagation?.();
      let newBottom = initialBottom - deltaY;

      // 进行物理视口边界约束计算，防止将字幕框拉出视频范围之外
      const containerHeight = boundaryContainer.clientHeight;
      newBottom = Math.max(0, newBottom);
      newBottom = Math.min(containerHeight - dragElementHeight, newBottom);
      if (dragElementHeight > containerHeight) {
        newBottom = Math.max(0, newBottom);
      }

      hasDragged = true;
      dragElement.style.bottom = `${newBottom}px`;
    };

    const onDragEnd = (e) => {
      if (!this.#isDragging) return;
      if (
        activePointerId !== null &&
        e.pointerId !== undefined &&
        e.pointerId !== activePointerId
      )
        return;

      const endedMode = gestureMode;
      const isMouseEndEvent =
        e.type === "mouseup" ||
        (e.type === "pointerup" && e.pointerType === "mouse");
      const selectedPhrase =
        endedMode === "phrase" && isMouseEndEvent
          ? extractSelectedPhraseText()
          : "";
      const phraseAnchorEl =
        endedMode === "phrase"
          ? getOrderedPhraseRange()?.firstEl || phraseStartWord
          : null;
      const phraseLineRole =
        endedMode === "phrase"
          ? phraseParagraph?.dataset?.kissLine || null
          : null;
      let snapshotTimestamp = phraseTimestampSnapshot;
      let snapshotContext = phraseSubtitleSnapshot;
      if (
        endedMode === "phrase" &&
        phraseSubtitleRef &&
        snapshotContext &&
        phraseSubtitleRef.text === snapshotContext.text &&
        (phraseSubtitleRef.start ?? 0) === snapshotContext.start
      ) {
        snapshotContext = {
          ...snapshotContext,
          translation: phraseSubtitleRef.translation || "",
          isTranslating: Boolean(
            phraseSubtitleRef.isTranslating ||
              phraseSubtitleRef._isDraftTranslation
          ),
        };
      }

      if (hasDragged || (endedMode === "phrase" && selectedPhrase)) {
        e.preventDefault();
        e.stopPropagation?.();
        // 拖完或划选短语后紧随的 click 要吞掉，避免误触发查词/播放器点击；
        // 但允许直接点击已弹出的短语查词浮窗。
        const suppressClick = (clickEvent) => {
          if (
            endedMode === "phrase" &&
            clickEvent.target instanceof Element &&
            clickEvent.target.closest(".kiss-word-tooltip")
          ) {
            return;
          }
          clickEvent.preventDefault();
          clickEvent.stopPropagation();
        };
        document.addEventListener("click", suppressClick, {
          capture: true,
          once: true,
        });
        setTimeout(
          () =>
            document.removeEventListener("click", suppressClick, {
              capture: true,
            }),
          350
        );
      }

      // 卸载全局移动监听，避免内存泄漏与事件漂移
      stopDragging();

      if (endedMode === "phrase") {
        const openedPhraseTooltip = Boolean(
          selectedPhrase &&
            this.#wordTooltipController?.lookupPhrase(selectedPhrase, {
              timestamp:
                snapshotTimestamp ?? this.#getCurrentSubtitleStartTime(),
              subtitleContext: snapshotContext,
              sourceEl: phraseAnchorEl,
              lineRole: phraseLineRole,
              showInvalidHint: true,
            })
        );
        this.#flushPendingCaptionRender({ notifyHoverLeave: false });
        if (e.type === "blur") {
          this.#captionHovered = false;
          this.#syncPaperPosition?.();
        } else if (e.type === "pointercancel") {
          this.#syncPaperPosition?.();
        }
        if (!this.#captionHovered && this.#wordTooltipController?.isOpen) {
          this.#wordTooltipController.scheduleClose(null, {
            // 在字幕框外松手刚弹出短语气泡时，即便关闭延时设为 0 也保留 2s 宽限期，
            // 防止气泡在松手瞬间同步关闭并中止查词请求
            fallbackDelayMs: openedPhraseTooltip ? 2000 : 0,
          });
        }
        this.#restoreHoverPlayback();
        return;
      }

      this.#flushPendingCaptionRender({ notifyHoverLeave: false });

      // A cancelled gesture restores the saved position without persisting the drag.
      if (
        e.type === "touchcancel" ||
        e.type === "pointercancel" ||
        e.type === "blur"
      ) {
        if (e.type === "blur") this.#captionHovered = false;
        this.#syncPaperPosition?.();
        if (!this.#captionHovered && this.#wordTooltipController?.isOpen) {
          this.#wordTooltipController.scheduleClose();
        }
        this.#restoreHoverPlayback();
        return;
      }

      if (
        hasDragged &&
        dragEndCallback &&
        typeof dragEndCallback === "function"
      )
        dragEndCallback(parseFloat(dragElement.style.bottom) || 0);
      if (!this.#captionHovered && this.#wordTooltipController?.isOpen) {
        this.#wordTooltipController.scheduleClose();
      }
      this.#restoreHoverPlayback();
      syncTimeout = setTimeout(() => {
        syncTimeout = null;
        this.#syncPaperPosition?.();
      }, 50);
    };

    handleElement.addEventListener("mousedown", onDragStart);
    handleElement.addEventListener("touchstart", onDragStart, {
      passive: false,
    });
    handleElement.addEventListener("pointerdown", onDragStart);
    this.#cleanupDragging = () => {
      stopDragging();
      handleElement.removeEventListener("mousedown", onDragStart);
      handleElement.removeEventListener("touchstart", onDragStart);
      handleElement.removeEventListener("pointerdown", onDragStart);
    };
  }

  /**
   * 绑定原生视频事件
   */
  #attachEventListeners() {
    this.#videoEl.addEventListener("play", this.#clearHoverPlaybackOwnership);
    this.#videoEl.addEventListener("timeupdate", this.onTimeUpdate);
    this.#videoEl.addEventListener("seeking", this.onSeeking);
    this.#videoEl.addEventListener("seeked", this.onSeek);
  }

  /**
   * 卸载原生视频事件
   */
  #removeEventListeners() {
    this.#videoEl.removeEventListener(
      "play",
      this.#clearHoverPlaybackOwnership
    );
    this.#videoEl.removeEventListener("timeupdate", this.onTimeUpdate);
    this.#videoEl.removeEventListener("seeking", this.onSeeking);
    this.#videoEl.removeEventListener("seeked", this.onSeek);
  }

  /**
   * 视频播放进度时间点前进回调，促使更新字幕与预翻译抓取
   */
  onTimeUpdate() {
    this.#syncToCurrentTime();
  }

  /**
   * 视频正在被拖拽进度条过程中触发
   */
  onSeeking() {
    this.#throttledTriggerTranslations.cancel(); // 暂停预翻译，防止产生大量断续的无效预翻译网络请求
    // 强制高亮展示对应处的字幕，且不在此触发翻译
    this.#syncToCurrentTime({ forceRender: true, triggerTranslations: false });
  }

  /**
   * 进度条拖动完毕，落定后触发
   */
  onSeek() {
    this.#throttledTriggerTranslations.cancel();
    this.#syncToCurrentTime({ forceRender: true });
    this.#scheduleSeekSettledSync(); // 调度下一帧做一次确认位置同步
  }

  // 通过两轮 requestAnimationFrame 确认视频底层解码已经落定，执行再次字幕位置校正，防止偶发性的字幕延迟错位
  #scheduleSeekSettledSync() {
    if (typeof requestAnimationFrame !== "function") return;
    if (this.#seekSyncRafId !== null) {
      cancelAnimationFrame(this.#seekSyncRafId);
    }
    this.#seekSyncRafId = requestAnimationFrame(() => {
      this.#seekSyncRafId = requestAnimationFrame(() => {
        this.#seekSyncRafId = null;
        this.#syncToCurrentTime({ forceRender: true });
      });
    });
  }

  /**
   * 同步当前视频时间，计算出应当渲染的那条字幕块
   */
  #syncToCurrentTime({
    forceRender = false,
    triggerTranslations = true,
    forceTriggerTranslations = false,
  } = {}) {
    const currentTimeMs = this.#videoEl.currentTime * 1000;
    const subtitleIndex = this.#findSubtitleIndexForTime(currentTimeMs);

    // 如果强制重绘，或者是当前计算出的字幕索引与窗口上展示的字幕行不匹配，执行重画 DOM
    if (forceRender || subtitleIndex !== this.#currentSubtitleIndex) {
      this.#currentSubtitleIndex = subtitleIndex;
      this.#updateCaptionDisplay(
        subtitleIndex !== -1 ? this.#formattedSubtitles[subtitleIndex] : null
      );
    }

    // 触发预翻译加载
    if (triggerTranslations) {
      // 将播放前瞻窗口同步给上层 provider，用于按需触发后续 AI 断句 chunk。
      // 这里跟随预翻译触发路径，避免 seeking 过程中产生无效的 AI 断句请求。
      this.#setting.onSubtitleTimeWindow?.({
        currentTimeMs,
        preTrans: this.#setting.preTrans ?? 90,
      });

      if (forceTriggerTranslations) {
        this.#triggerTranslations(currentTimeMs);
      } else {
        this.#throttledTriggerTranslations(currentTimeMs);
      }
    }
  }

  /**
   * 根据时间（毫秒）查找对应的字幕索引。
   * 使用二分查找算法，复杂度为 O(log n)，替代原先 findIndex 的 O(n)，大幅降低了播放器 timeupdate 高频回调下的 CPU 耗能。
   *
   * @param {number} currentTimeMs - 视频当前播放的毫秒数
   * @returns {number} 匹配到的字幕元素在有序数组中的索引。-1 表示该时刻无任何字幕。
   */
  #findSubtitleIndexForTime(currentTimeMs) {
    const arr = this.#formattedSubtitles;
    const len = arr.length;
    if (len === 0) return -1;

    // 快速边界截断，防止无谓的二分检索
    if (currentTimeMs < arr[0].start || currentTimeMs > arr[len - 1].end) {
      return -1;
    }

    let left = 0;
    let right = len - 1;
    while (left <= right) {
      const mid = Math.floor((left + right) / 2);
      const sub = arr[mid];
      if (currentTimeMs >= sub.start && currentTimeMs <= sub.end) {
        return mid;
      } else if (currentTimeMs < sub.start) {
        right = mid - 1;
      } else {
        left = mid + 1;
      }
    }

    return -1;
  }

  /**
   * 更新字幕展示 DOM 树
   *
   * @param {object | null} subtitle - 字幕条目对象，若为 null 则隐藏字幕窗口
   */
  #updateCaptionDisplay(subtitle, { notifyHoverLeave = true } = {}) {
    if (!this.#paperEl || !this.#captionWindowEl) return;

    // 播放广告时隐去我们的双语字幕框，避免遮挡广告
    if (this.#isAdPlaying) {
      this.#hideCaptionWindow({ notifyHoverLeave });
      return;
    }

    // 划选短语期间推迟字幕 DOM 重绘，防止流式译文更新或切句打断正在进行的选区
    if (this.#isPhraseGestureActive) {
      this.#hasPendingCaptionRender = true;
      this.#pendingCaptionSubtitle = subtitle;
      if (subtitle) {
        this.#wordTooltipController?.updateActiveSubtitleContext(
          this.#buildSubtitleContext(subtitle)
        );
      }
      return;
    }

    if (subtitle) {
      const isHoverLookupEnabled = this.#isHoverLookupEnabled();
      const renderSignature = JSON.stringify([
        subtitle.text || "",
        isHoverLookupEnabled,
        Boolean(this.#setting.isBilingual),
        this.#setting.displayOrder || "",
        this.#setting.originStyle || "",
        this.#setting.translationStyle || "",
        Boolean(this.#setting.blurTranslation),
      ]);

      // 仅译文变化时原地更新译文节点，保留原文节点与已打开气泡的关联状态
      if (this.#lastRenderSignature === renderSignature) {
        const existingTranslationEl = this.#captionWindowEl.querySelector(
          'p[data-kiss-line="translation"]'
        );
        if (existingTranslationEl) {
          if (isHoverLookupEnabled) {
            existingTranslationEl.innerHTML = trustedTypesHelper.createHTML(
              wrapWordsWithSpans(subtitle.translation || "...")
            );
            this.#wordTooltipController?.attachSpanListeners(
              existingTranslationEl
            );
          } else {
            existingTranslationEl.textContent =
              truncateWords(subtitle.translation) || "...";
          }
          this.#renderedSubtitle = subtitle;
          this.#paperEl.style.display = "block";
          this.#syncPaperPosition?.();
          this.#wordTooltipController?.updateActiveSubtitleContext(
            this.#buildSubtitleContext(subtitle)
          );
          return;
        }
      }

      // 1. 创建字幕原文 (text) 显示节点
      const p1 = document.createElement("p");
      p1.dataset.kissLine = "origin";
      p1.dir = "auto";
      p1.style.cssText = this.#setting.originStyle;
      p1.style.margin = "0";
      p1.style.unicodeBidi = "plaintext";

      if (isHoverLookupEnabled) {
        // 如果开启划词查词，用 span 标记每个单词
        p1.innerHTML = trustedTypesHelper.createHTML(
          wrapWordsWithSpans(subtitle.text)
        );
      } else {
        // 没有查词需要时，只做常规安全截断后展示 text 文本内容
        p1.textContent = truncateWords(subtitle.text);
      }

      // 2. 创建字幕译文 (translation) 显示节点
      const p2 = document.createElement("p");
      p2.dataset.kissLine = "translation";
      p2.dir = "auto";
      p2.style.cssText = this.#setting.translationStyle;
      p2.style.margin = "0";
      p2.style.unicodeBidi = "plaintext";
      if (isHoverLookupEnabled) {
        p2.innerHTML = trustedTypesHelper.createHTML(
          wrapWordsWithSpans(subtitle.translation || "...")
        );
      } else {
        p2.textContent = truncateWords(subtitle.translation) || "...";
      }

      // 3. 根据用户设置，决定显示双语对照还是仅显示翻译
      if (this.#setting.isBilingual) {
        const children =
          this.#setting.displayOrder === "translation-first"
            ? [p2, p1]
            : [p1, p2];
        this.#captionWindowEl.replaceChildren(...children);
      } else {
        this.#captionWindowEl.replaceChildren(p2);
      }

      // 4. 背词背句模式（模糊译文，鼠标悬停时才显现翻译）
      if (this.#setting.blurTranslation) {
        const blurValue = "blur(6px)";
        p2.style.setProperty("filter", blurValue);
        p2.addEventListener("pointerenter", () => {
          p2.style.removeProperty("filter");
        });
        p2.addEventListener("pointerleave", () => {
          p2.style.setProperty("filter", blurValue);
        });
      }

      // 5. 重新为新生成的 span 单词绑定 hover 查词动作
      if (isHoverLookupEnabled) {
        this.#attachSpanListeners();
      }

      this.#lastRenderSignature = renderSignature;
      this.#renderedSubtitle = subtitle;
      this.#paperEl.style.display = "block";
      this.#syncPaperPosition?.();
      this.#wordTooltipController?.updateActiveSubtitleContext(
        this.#buildSubtitleContext(subtitle)
      );
    } else {
      this.#hideCaptionWindow({ notifyHoverLeave });
    }
  }

  /**
   * 主动预测性翻译：提前翻译并缓存未来一定时间内 (preTrans 默认90秒) 视频将播放到的字幕
   *
   * @param {number} currentTimeMs - 当前视频播放毫秒
   */
  #triggerTranslations(currentTimeMs) {
    if (this.#setting.managedTranslations) return;
    const { preTrans = 90 } = this.#setting;
    const endTimeMs = currentTimeMs + preTrans * 1000;
    const subs = this.#formattedSubtitles;

    // 使用二分法定位到当前播放时间对应的起始字幕索引，避免在长字幕列表中进行全量 for 检索
    let lo = 0,
      hi = subs.length - 1,
      startIdx = subs.length;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (subs[mid].end >= currentTimeMs) {
        startIdx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    // 从当前索引开始往后扫描，将未来 90 秒内尚未发起翻译的字幕抛入异步队列执行翻译与缓存
    for (let i = startIdx; i < subs.length; i++) {
      const sub = subs[i];
      if (sub.start > endTimeMs) break; // 超出了预翻译时间窗口，退出扫描
      if ((!sub.translation || sub._isDraftTranslation) && !sub.isTranslating) {
        this.#translateAndStore(sub);
      }
    }
  }

  #needsRepairTranslation(subtitle) {
    return subtitle?.translation === "[Translation failed]";
  }

  /**
   * 调用大模型或常规翻译 API 对单个字幕进行翻译，并将翻译成功的译文缓存到字幕对象上。
   *
   * // REVIEW: 视频进度 Seek 导致的在途预翻译请求资源浪费与字幕回刷隐患。
   * //    当用户频繁拖拽视频进度条（Seeking / Seeked）时，代码仅仅取消了防抖触发定时器 `#throttledTriggerTranslations.cancel()`，
   * //    但并没有更新 `#translationSessionId` 或中止（Abort）先前已发起的在途异步翻译网络请求。
   * //    由于 `#translationSessionId` 只在实例销毁 `destroy()` 时递增，导致 seek 发生前已经在途的那些不再需要的预翻译请求在返回时，
   * //    其 `sessionId !== this.#translationSessionId` 校验仍然会通过。
   * //    这不仅会浪费 API 请求额度和网络带宽，还会在翻译完成后，如果用户已 seek 到其他地方，
   * //    因为 subtitle 引用被错误改写而导致未来再次播放到该处时字幕显示不准，或是在 seek 到位后突然被过期请求回调触发重新渲染导致屏幕闪烁。
   * //    推荐在 `onSeeking` 阶段也将 `this.#translationSessionId += 1` 并重置 `AbortController` 中止上一段进度的所有未决请求。
   *
   * @param {object} subtitle - 待翻译的目标字幕数据条目
   */
  async #translateAndStore(subtitle) {
    const sessionId = this.#translationSessionId;
    const signal = this.#abortController?.signal;
    if (signal?.aborted) return;

    const normalizeStreamText = (text) =>
      Array.isArray(text) ? text[0] || "" : text || "";

    const updateSubtitleTranslation = (translation) => {
      if (!translation || sessionId !== this.#translationSessionId) return;
      if (signal?.aborted) return;
      if (!this.#formattedSubtitles.includes(subtitle)) return;

      // 字幕以纯文本渲染，开启后将模型输出的行内 LaTeX 转成可读的 Unicode。
      const decoded = decodeHTMLEntities(translation);
      subtitle.translation = this.#setting.parseLatex
        ? parseMathInText(decoded)
        : decoded;
      subtitle._isDraftTranslation = false;

      const currentSubtitleIndexNow = this.#findSubtitleIndexForTime(
        this.#videoEl.currentTime * 1000
      );
      if (this.#formattedSubtitles[currentSubtitleIndexNow] === subtitle) {
        this.#updateCaptionDisplay(subtitle);
      }

      if (this.onSubtitleUpdate) {
        this.onSubtitleUpdate({
          start: subtitle.start,
          end: subtitle.end,
          text: subtitle.text,
          translation: subtitle.translation,
        });
      }
    };

    subtitle.isTranslating = true;
    try {
      if (this.#setting.beforeTranslate) await this.#setting.beforeTranslate();
      if (signal?.aborted || sessionId !== this.#translationSessionId) return;
      if (!this.#formattedSubtitles.includes(subtitle)) return;
      const {
        fromLang,
        toLang,
        docInfo,
        translateVariants = true,
      } = this.#setting;

      const apiSetting = resolveSubtitleTranslateApi(this.#setting);
      if (!apiSetting) throw new Error("没有可用的字幕翻译接口");
      const response = await apiTranslate({
        text: subtitle.text,
        scene: this.#setting,
        onTerminologyWarning: this.#setting.onTerminologyWarning,
        terminologyTables: this.#setting.terminologyTables,
        fromLang,
        toLang,
        apiSetting,
        docInfo,
        translateVariants,
        signal,
        onStreamChunk: ({ text }) => {
          updateSubtitleTranslation(normalizeStreamText(text));
        },
      });
      const trText = response?.trText;
      if (!trText) throw new Error("字幕翻译返回空结果");
      if (!this.#formattedSubtitles.includes(subtitle)) return;
      // 竞态校验：如翻译异步返回时会话 ID 已过时，丢弃结果防止脏数据覆盖
      if (sessionId !== this.#translationSessionId) return;
      subtitle._translationFailed = false;
      subtitle.isTranslating = false;
      updateSubtitleTranslation(trText);
      subtitle._finalTranslation = subtitle.translation;
      this.#setting.onTranslationComplete?.({
        start: subtitle.start,
        end: subtitle.end,
        text: subtitle.text,
        translation: subtitle.translation,
      });
    } catch (error) {
      if (sessionId !== this.#translationSessionId) return;
      if (error?.name === "AbortError") return; // 属于 Abort 中止，静默退出
      logger.child("subtitle").error("Subtitle translation failed");
      this.#setting.onTranslationError?.();
      subtitle._translationFailed = true;
      if (
        !subtitle.translation ||
        subtitle.translation === "[Translation failed]"
      ) {
        subtitle.translation = "[Translation failed]";
      }
      subtitle._isDraftTranslation = false;
    } finally {
      if (sessionId !== this.#translationSessionId) return;
      subtitle.isTranslating = false;

      // 发布最终状态更新事件；流式阶段已经推送过部分译文，这里保证失败态或最终态也同步给侧栏。
      updateSubtitleTranslation(subtitle.translation);
    }
  }

  /**
   * 增量追加新的分段字幕（用于流式加载或 AI 异步分块翻译追加）
   *
   * @param {Array<object>} newSubtitlesChunk - 待追加的字幕段块
   */
  appendSubtitles(newSubtitlesChunk) {
    if (!newSubtitlesChunk || newSubtitlesChunk.length === 0) {
      return;
    }

    logger
      .child("subtitle")
      .info(
        "Bilingual Subtitle Manager: appending new subtitles; count:",
        newSubtitlesChunk.length
      );

    // 由于上层 provider 在 processRemainingChunksAsync 时直接 push 了全局 subtitles 数组，
    // 这里指向的是同一个底层数组引用，无需重复 push 和 sort 排序，直接将当前索引置 -1 强制触发一次 timeupdate 重刷即可。
    this.#currentSubtitleIndex = -1;
    this.#syncToCurrentTime({
      forceRender: true,
      forceTriggerTranslations: true,
    });
  }

  retryFailedTranslations() {
    for (const subtitle of this.#formattedSubtitles) {
      if (
        !subtitle.isTranslating &&
        (subtitle._translationFailed ||
          subtitle.translation === "[Translation failed]")
      ) {
        subtitle.translation = "";
        this.#translateAndStore(subtitle);
      }
    }
  }

  repairChunkTranslations(subtitles) {
    for (const subtitle of subtitles || []) {
      if (!this.#needsRepairTranslation(subtitle) || subtitle.isTranslating) {
        continue;
      }

      this.#translateAndStore(subtitle);
    }
  }

  // 更新配置项
  updateSetting(obj) {
    this.#setting = { ...this.#setting, ...obj };
    const currentSubtitle =
      this.#formattedSubtitles[this.#currentSubtitleIndex];
    if (currentSubtitle) {
      this.#updateCaptionDisplay(currentSubtitle);
    }
  }

  // 翻译短语（当在线词典无释义时的回退方案）
  async translatePhrase(phrase, _subtitleContext = null, { signal } = {}) {
    const text = String(phrase || "").trim();
    if (!text || signal?.aborted) return "";
    try {
      const hoverConfig = this.#setting.getTranslationConfig?.();
      const apiSetting =
        hoverConfig?.apiSetting || resolveSubtitleTranslateApi(this.#setting);
      if (!apiSetting) return "";
      const fromLang = hoverConfig?.fromLang || this.#setting.fromLang;
      const toLang = hoverConfig?.toLang || this.#setting.toLang;
      const translateVariants =
        hoverConfig?.translateVariants ??
        this.#setting.translateVariants ??
        true;
      const response = await apiTranslate({
        text,
        scene: this.#setting,
        terminologyTables: this.#setting.terminologyTables,
        fromLang,
        toLang,
        apiSetting,
        docInfo: this.#setting.docInfo,
        translateVariants,
        // 合并管理器生命周期与单次查词取消信号，确保销毁或切换查词时都能中止在途请求
        signal: mergeAbortSignals([this.#abortController?.signal, signal]),
      });
      return decodeHTMLEntities(response?.trText || "").trim();
    } catch {
      return "";
    }
  }

  // 获取当前实际显示在字幕窗口中的字幕条目；
  // 优先读取已渲染的字幕引用，避免播放时间已进入下一句但尚未收到 timeupdate 时
  // 悬停或划选错绑到下一句的例句、译文、时间戳与跳转链接。
  #getCurrentSubtitle() {
    if (this.#renderedSubtitle) {
      return this.#renderedSubtitle;
    }
    const renderedFallback =
      this.#formattedSubtitles[this.#currentSubtitleIndex];
    if (renderedFallback) {
      return renderedFallback;
    }
    const currentTimeMs = this.#videoEl.currentTime * 1000;
    const idx = this.#findSubtitleIndexForTime(currentTimeMs);
    return idx !== -1 ? this.#formattedSubtitles[idx] : null;
  }

  // 根据指定字幕条目构造查词上下文（包含是否仍在流式翻译的状态标记）
  #buildSubtitleContext(sub) {
    if (!sub) return null;
    const videoId = new URLSearchParams(window.location?.search || "").get("v");
    const seconds = Math.floor((sub.start || 0) / 1000);
    const url = videoId
      ? seconds > 0
        ? `https://www.youtube.com/watch?v=${videoId}&t=${seconds}s`
        : `https://www.youtube.com/watch?v=${videoId}`
      : window.location?.href || "";
    return {
      text: sub.text || "",
      translation: sub.translation || "",
      start: sub.start ?? 0,
      url,
      isTranslating: Boolean(sub.isTranslating || sub._isDraftTranslation),
    };
  }

  // 获取当前字幕的上下文（原句、译文、起始时间、视频链接）
  #getCurrentSubtitleContext() {
    return this.#buildSubtitleContext(this.#getCurrentSubtitle());
  }

  // 获取当前显示字幕的开始时间（以实际渲染字幕为准，避免与播放时间错位）
  #getCurrentSubtitleStartTime() {
    const currentSubtitle = this.#getCurrentSubtitle();
    if (currentSubtitle && Number.isFinite(currentSubtitle.start)) {
      return currentSubtitle.start;
    }
    return this.#videoEl.currentTime * 1000;
  }
}
