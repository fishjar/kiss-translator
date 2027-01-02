import { logger } from "../libs/log.js";
import { subscribeStorageInvalidation } from "../libs/storageEvents";
import {
  readTableDirectory,
  loadTerminologySnapshot,
  TERMINOLOGY_INDEX,
} from "../libs/terminologyStorage";
import {
  apiSubtitle,
  apiSummarizeContext,
  apiSummarizeContextAndVideo,
} from "../apis/index.js";
import {
  BilingualSubtitleManager,
  buildHoverTranslationConfig,
} from "./BilingualSubtitleManager.js";
import { YouTubeSubtitleList } from "./YouTubeSubtitleList.js";
import { API_SPE_TYPES } from "../config";
import { DEFAULT_SUMMARY_PROMPT } from "../config/prompt.js";
import {
  supportsApiCapability,
  supportsCombinedContextSummaryStream,
} from "../config/serviceSelection";
import { downloadBlobFile, parseAITerms } from "../libs/utils.js";
import { parseTerms } from "../libs/terms.js";
import { newI18n } from "../config";
import { buildBilingualVtt } from "./vtt.js";
import { getDocInfo } from "../libs/docInfo.js";
import { isSubtitleModeEnabled } from "./modes.js";
import { clearMsgHistory } from "../apis/history.js";
import {
  captionCacheRequest,
  captionSegmentationSignature,
  captionTranslationSignature,
  captionCueKey,
} from "./captionCache";
import { isSameLang } from "./youtubeCaptionTracks.js";
import { YoutubeAsrController, youtubeAsrSupported } from "./asr/controller";
import {
  activeYoutubePlayer,
  isMobileYoutube,
  youtubeVideoId,
  captionTrackId,
  selectCaptionTrack,
  captionUrl,
  parseTimedText,
} from "./youtubeCaptionSource";
import {
  YouTubeCaptionBridgeClient,
  YouTubeCaptionAcquirer,
} from "./youtubeAcquisition";
import { eventsToSubtitles } from "./youtubeAiSegmentation.js";
import {
  builtinSegment,
  formatSubtitles,
  getFromLang,
  isAsrCaptionTrack,
  prepareTimedTextEvents,
} from "./youtubeSubtitleProcessing.js";
import {
  CONTROLS_SELECTOR,
  YT_AD_SELECTOR,
  findYoutubeCcButton,
  YouTubePlayerUi,
} from "./youtubePlayerUi.js";

const AI_CONTEXT_TRANSCRIPT_MAX_LENGTH = 60000;
const AI_CONTEXT_TRANSCRIPT_SEPARATOR = "\n...\n";

function sampleTranscriptForContext(
  transcript,
  maxLength = AI_CONTEXT_TRANSCRIPT_MAX_LENGTH
) {
  if (transcript.length <= maxLength) {
    return transcript;
  }

  const budget = maxLength - AI_CONTEXT_TRANSCRIPT_SEPARATOR.length * 2;
  const headLength = Math.floor(budget / 3);
  const middleLength = Math.floor(budget / 3);
  const tailLength = budget - headLength - middleLength;
  const middleStart = Math.floor((transcript.length - middleLength) / 2);

  return [
    transcript.slice(0, headLength),
    transcript.slice(middleStart, middleStart + middleLength),
    transcript.slice(-tailLength),
  ].join(AI_CONTEXT_TRANSCRIPT_SEPARATOR);
}

/**
 * YouTube 字幕翻译与双语渲染入口。
 * 负责页面生命周期、字幕轨处理调度、异步竞态保护，并把结果交给播放器渲染器。
 */
export class YouTubeCaptionProvider {
  // 扩展配置选项对象
  #setting = {};
  #captionCacheContext = null;
  #captionCacheGeneration = null;
  #captionFinalCues = new Map();
  #captionCacheTimer = null;
  #captionContextPromise = null;
  #captionContextEnriched = false;
  #bridge;
  #acquirer;
  #asr;
  #asrState = { phase: "off" };
  #asrDisabled = false;
  #asrWanted = false;
  #nativeCaptionSnapshot = null;
  #captionCooldownUntil = 0;
  #seekCleanup;
  #acquisitionState = { phase: "idle" };
  #translationError = false;
  #ccBlocked = false;
  #boundPlayer = null;
  #boundCc = null;
  #lastCc = null;
  #observedVideoId = null;
  #observedCacheMode = null;
  #watchTimer;
  #pendingSnapshotVersion = null;
  #disposed = false;
  #domObserver;
  #checkScheduled = false;
  #cleanups = [];
  #adObserver;
  #acquisitionVersion = 0;
  #ccIntentAt = 0;
  #ccIntentCleanup;
  #pendingCcOff = null;
  #navigating = false;
  #waitingForContent = false;
  // 每次进入新视频时恢复的持久化自动翻译偏好
  #defaultAutoTranslate = true;
  // 当前页面是否由字幕快捷菜单显式覆盖了翻译服务
  #hasRuntimeApiOverride = false;
  // 可用术语表目录列表
  #terminologyDirectory = [];
  // 临时术语表多选防抖定时器
  #termsUpdateTimer = null;
  #terminologyLoading = null;
  // 当前视频默认术语表 ID 列表快照，切换新视频时用于恢复
  #defaultTermsList = [];

  // 最终处理合并、翻译好的双语字幕数组（包含开始/结束时间、原文、翻译）
  #subtitles = [];
  #canAppendByStart = true;
  // YouTube 返回的原生字幕事件流数据，直接保存以备重处理/降级使用
  #events = [];
  #rawSubtitleEvents = [];
  // 展平并排好序的细粒度单词级别字幕流
  #flatEvents = [];
  // 当前字幕轨是否为自动生成字幕（ASR）
  #isAsrTrack = false;
  // 翻译处理进度百分比 (0-100)
  #progressedNum = 0;
  // 视频原字幕的源语言编码，默认 auto
  #fromLang = "auto";
  // 网页上下文及大模型提炼的大纲信息，辅助提高翻译专有名词与句式准确率
  #docInfo = {};
  // 原生视频的完整 shortDescription 描述文本
  #fullDescription = "";

  // 当前正在处理的字幕轨唯一标识 Key
  #processingId = null;
  // 递增的版本号，用于避免前一视频异步翻译返回污染当前新视频的竞态条件
  #processingVersion = 0;
  // 当前已成功激活并运行的字幕轨唯一标识 Key
  #activeTrackKey = null;
  // AI 断句后续 chunk 的按需调度器；为 null 表示当前使用内置断句或尚未生成后续 chunk。
  #aiChunkScheduler = null;
  // 当前字幕断句/分块处理的取消控制器，用于视频或字幕轨切换时中止旧流式请求
  #subtitleAbortController = null;
  // 视频级智能上下文与合并视频总结专用取消控制器：与分块字幕重译（#subtitleAbortController）解耦，
  // 避免切换翻译接口/断句/术语表时误杀后台流，并在开启 ASR 时保持并行复用，仅在切换视频或销毁时中止。
  #contextAbortController = null;

  // 控制双语字幕渲染、显示和位置计算的管理器实例
  #managerInstance = null;
  // 国际化文案翻译辅助函数
  #i18n = () => "";
  // YouTube 播放器按钮、菜单、通知等 DOM 操作管理器
  #playerUi = null;
  // YouTube 底部控制条原生字幕激活状态的 DOM 监听器
  #ytSubtitleStateObserver = null;

  // 挂载在视频右侧/下方的双语字幕列表面板管理器实例
  #subtitleListManager = null;
  // Keep the user's list visibility choice across video navigation until page reload.
  #subtitleListOverride = null;
  #asrTabSuggested = false;

  /**
   * 创建 YouTube 字幕处理器实例，并初始化用户配置、国际化和播放器 UI 管理器。
   *
   * @param {object} [setting={}] 字幕模块运行配置。
   */
  constructor(setting = {}) {
    this.#defaultAutoTranslate = setting.autoTranslate ?? true;
    this.#defaultTermsList = [...(setting.termsList || [])];
    this.#setting = {
      ...setting,
      autoTranslate: this.#defaultAutoTranslate,
      onSubtitlePositionChange: (positionRatio) => {
        this.#setting.positionRatio = positionRatio;
        setting.onSubtitlePositionChange?.(positionRatio);
      },
    };
    this.#i18n = newI18n(setting.uiLang || "zh");
    this.#playerUi = new YouTubePlayerUi({
      getSetting: () => this.#setting,
      getMenuProps: () => this.#getMenuProps(),
      getVideoEl: () => this.#videoEl,
    });
    Promise.resolve(readTableDirectory?.())
      .then((tables) => {
        if (this.#disposed) return;
        this.#terminologyDirectory = tables || [];
        this.#playerUi.updateMenuProps();
      })
      .catch((err) => {
        logger.child("subtitle").debug("Read terminology directory error", err);
      });
  }

  /**
   * 当前 YouTube 播放页 URL 中的视频 ID。
   *
   * @returns {string|null} URL 查询参数 v 的值；非视频页返回 null。
   */
  get #videoId() {
    return youtubeVideoId();
  }

  /**
   * 当前页面中 YouTube 原生 video 播放器节点。
   *
   * @returns {HTMLVideoElement|null} 匹配到的播放器 DOM 节点。
   */
  get #videoEl() {
    return activeYoutubePlayer()?.querySelector("video") || null;
  }

  /**
   * 更新字幕处理进度，并同步刷新已展开的菜单状态。
   *
   * @param {number} num 新的处理进度百分比。
   */
  set #progressed(num) {
    this.#progressedNum = num;
    this.#playerUi.updateMenuProps();
  }

  /**
   * 当前字幕处理进度百分比。
   *
   * @returns {number} 处理进度，取值通常为 0-100。
   */
  get #progressed() {
    return this.#progressedNum;
  }

  /**
   * 初始化 YouTube 页面监听器和字幕按钮注入流程。
   * 只注册事件与 DOM 观察器，真正的字幕处理由拦截到 timedtext 请求后触发。
   *
   * @public
   * @returns {void}
   */
  initialize() {
    if (
      youtubeAsrSupported &&
      this.#setting.asrApiSlug &&
      this.#setting.asrApiSlug !== "-"
    )
      this.#asr = new YoutubeAsrController({
        getSetting: () => this.#setting,
        getVideo: () => ({
          videoId: this.#videoId,
          element: this.#videoEl,
          cacheMode: window.location.pathname.startsWith("/shorts/")
            ? "session"
            : "persistent",
        }),
        getAsrContext: (signal) => this.#getAsrContext(signal),
        onTasks: (update) => this.#subtitleListManager?.updateAsrTasks(update),
        onState: (state) => {
          const previousTarget = this.#asrState.translationLanguage;
          this.#asrState = state;
          if (
            state.translationLanguage &&
            state.translationLanguage !== previousTarget
          )
            this.#managerInstance?.updateSetting?.({
              toLang: state.translationLanguage,
            });
          this.#playerUi.updateAsrFeedback(state, this.#i18n);
          this.#playerUi.updateMenuProps();
          this.#subtitleListManager?.updateAsrState({
            ...state,
            active: !!this.#asr?.active,
            available: !!this.#asr?.service(),
          });
        },
        onSubtitles: (cues, state) => {
          if (!this.#asr?.active || this.#disposed) return;
          this.#subtitles.splice(0, this.#subtitles.length, ...cues);
          this.#progressed = Math.floor(state.recognition?.percent || 0);
          if (!cues.length) {
            this.#destroyManager();
            this.#playerUi.hideYtCaption();
            this.#subtitleListManager?.setBilingualSubtitles(
              [],
              this.#progressed
            );
            return;
          }
          this.#fromLang = getFromLang(
            this.#asrState.effectiveLanguage ||
              this.#asrState.sourceLanguage ||
              "auto"
          );
          this.#startManager();
          this.#managerInstance?.appendSubtitles(cues);
          this.#subtitleListManager?.setBilingualSubtitles(
            this.#subtitles,
            this.#progressed
          );
        },
      });
    this.#bridge = new YouTubeCaptionBridgeClient((capture) => {
      if (
        this.#disposed ||
        this.#navigating ||
        !this.#setting.autoTranslate ||
        this.#ccBlocked ||
        capture.videoId !== this.#videoId ||
        this.#acquisitionState.phase !== "error" ||
        this.#acquirer.inFlight ||
        this.#acquisitionState.cooldownUntil > Date.now()
      )
        return;
      const url = captionUrl(capture.url, this.#videoId);
      if (!url || url.searchParams.has("tlang")) return;
      try {
        // Only a new usable source body can recover a finished attempt.
        // URL-only Resource Timing notifications must not start request loops.
        parseTimedText(capture.response);
      } catch {
        return;
      }
      void this.#acquire();
    });
    this.#acquirer = new YouTubeCaptionAcquirer(this.#bridge, (patch) => {
      // ASR 激活期间 #getAsrContext() 可能静默拉取原生字幕以提炼上下文，
      // 此时不得污染 #acquisitionState 或弹出原生字幕加载提示。
      if (this.#asr?.active) return;
      this.#acquisitionState = { ...this.#acquisitionState, ...patch };
      this.#captionCooldownUntil = Math.max(
        this.#captionCooldownUntil,
        patch.cooldownUntil || 0
      );
      this.#playerUi.updateCaptionFeedback(this.#acquisitionState, this.#i18n);
      this.#subtitleListManager?.updateCaptionState?.(this.#acquisitionState);
      this.#playerUi.updateMenuProps();
    });
    const check = () => this.#checkPlayer();
    const resume = () => {
      this.#navigating = false;
      check();
    };
    const leave = () => {
      this.#navigating = true;
      this.#resetVideo();
    };
    const captionShortcut = (event) => {
      if (
        event.key?.toLowerCase() === "c" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.target?.closest?.("input, textarea, [contenteditable=true]")
      )
        this.#ccIntentAt = Date.now();
    };
    const pagehide = (event) => {
      if (!event.persisted) this.destroy();
      else leave();
    };
    for (const [name, handler] of [
      ["yt-navigate-start", leave],
      ["yt-navigate-finish", resume],
      ["popstate", resume],
      ["pagehide", pagehide],
      ["pageshow", resume],
      ["keydown", captionShortcut],
    ]) {
      window.addEventListener(name, handler);
      this.#cleanups.push(() => window.removeEventListener(name, handler));
    }
    const handleTerminologyChange = () => {
      Promise.resolve(readTableDirectory?.())
        .then((tables) => {
          if (this.#disposed) return;
          this.#terminologyDirectory = tables || [];
          this.#playerUi.updateMenuProps();
        })
        .catch(() => {});
    };
    this.#cleanups.push(
      subscribeStorageInvalidation(TERMINOLOGY_INDEX, handleTerminologyChange)
    );
    window.addEventListener(
      "kiss-terminology-changed",
      handleTerminologyChange
    );
    this.#cleanups.push(() =>
      window.removeEventListener(
        "kiss-terminology-changed",
        handleTerminologyChange
      )
    );
    this.#domObserver = new MutationObserver(() => {
      if (this.#checkScheduled) return;
      this.#checkScheduled = true;
      queueMicrotask(() => {
        this.#checkScheduled = false;
        if (!this.#disposed) check();
      });
    });
    this.#domObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["is-active", "active"],
    });
    this.#watchTimer = setInterval(check, 1000);
    check();
  }

  #resetVideo({ clearBridge = true } = {}) {
    clearTimeout(this.#termsUpdateTimer);
    this.#termsUpdateTimer = null;
    this.#setting.termsList = [...this.#defaultTermsList];
    this.#invalidateTerminology();
    this.#persistCaptionCache(true);
    clearTimeout(this.#captionCacheTimer);
    this.#captionCacheTimer = null;
    this.#captionFinalCues.clear();
    this.#captionContextPromise = null;
    this.#captionContextEnriched = false;
    this.#contextAbortController?.abort();
    this.#contextAbortController = null;
    this.#captionCacheContext = null;
    this.#captionCacheGeneration = null;
    this.#nativeCaptionSnapshot = null;
    void this.#asr?.stop();
    this.#asrDisabled = false;
    this.#asrWanted = false;
    this.#asrTabSuggested = false;
    this.#captionCooldownUntil = 0;
    this.#seekCleanup?.();
    this.#acquisitionVersion++;
    this.#acquirer?.cancel();
    this.#subtitleAbortController?.abort();
    this.#abortContextController();
    this.#processingVersion++;
    this.#destroyManager({ destroyList: true });
    this.#playerUi.removeToggleButton();
    this.#unbindCc();
    this.#adObserver?.disconnect();
    clearMsgHistory(this.#setting.apiSlug);
    this.#subtitles = [];
    this.#events = [];
    this.#rawSubtitleEvents = [];
    this.#flatEvents = [];
    this.#isAsrTrack = false;
    this.#progressed = 0;
    this.#fromLang = "auto";
    this.#docInfo = {};
    this.#fullDescription = "";
    this.#processingId = null;
    this.#activeTrackKey = null;
    this.#aiChunkScheduler = null;
    this.#boundPlayer = null;
    this.#observedVideoId = null;
    this.#ccBlocked = false;
    this.#waitingForContent = false;
    this.#translationError = false;
    this.#acquisitionState = { phase: "idle" };
    this.#setting.autoTranslate = this.#defaultAutoTranslate;
    if (clearBridge) this.#bridge?.clear();
  }

  #isCurrentAcquisition(videoId, version) {
    return (
      !this.#disposed &&
      version === this.#acquisitionVersion &&
      videoId === this.#videoId &&
      this.#setting.autoTranslate &&
      !this.#ccBlocked
    );
  }

  async #requestTrackSnapshot(videoId) {
    const snapshot = await this.#bridge.request("snapshot", videoId, {
      lightweight: true,
    });
    return snapshot?.videoId === videoId ? snapshot : null;
  }

  #checkPlayer() {
    if (this.#disposed || this.#navigating) return;
    const videoId = this.#videoId;
    const player = activeYoutubePlayer();
    const cacheMode = window.location.pathname.startsWith("/shorts/")
      ? "session"
      : "persistent";
    if (
      videoId !== this.#observedVideoId ||
      cacheMode !== this.#observedCacheMode
    ) {
      this.#resetVideo({ clearBridge: this.#observedVideoId !== null });
      this.#observedVideoId = videoId;
      this.#observedCacheMode = cacheMode;
    }
    if (!videoId || !player) return;
    const playerChanged = player !== this.#boundPlayer;
    if (playerChanged) {
      this.#seekCleanup?.();
      this.#acquirer.cancel();
      this.#acquisitionVersion++;
      this.#subtitleAbortController?.abort();
      this.#abortContextController();
      this.#processingVersion++;
      this.#processingId = null;
      this.#destroyManager();
      this.#subtitleListManager?.destroy();
      this.#subtitleListManager = null;
      this.#playerUi.removeToggleButton();
      this.#adObserver?.disconnect();
      this.#boundPlayer = player;
      const video = this.#videoEl;
      const seeking = () => this.#asr?.beginSeek();
      const seeked = () => this.#asr?.seek();
      video?.addEventListener("seeking", seeking);
      video?.addEventListener("seeked", seeked);
      this.#seekCleanup = () => {
        video?.removeEventListener("seeking", seeking);
        video?.removeEventListener("seeked", seeked);
      };
      this.#acquisitionState = { phase: "idle" };
      const ads = player.querySelector(YT_AD_SELECTOR);
      if (ads) this.#moAds(ads);
    }
    // 手机版和桌面 Shorts 都没有桌面版右侧控制栏；UI 会再按 hostname
    // 判断哪些是移动端、哪些是桌面 Shorts，避免 Shorts 走移动端查找。
    const controls =
      player.querySelector(CONTROLS_SELECTOR) ||
      (window.location.pathname.startsWith("/shorts/") || isMobileYoutube()
        ? player
        : null);
    this.#playerUi.injectToggleButton(controls);
    // 手机版 CC 按钮位于播放器的兄弟控制栏内，必须跨节点查找；
    // 播放器切换时即使按钮节点相同，也要解除旧绑定后重新观察。
    const cc = findYoutubeCcButton(player);
    if (playerChanged || cc !== this.#boundCc) {
      this.#unbindCc();
      this.#boundCc = cc;
      this.#lastCc = this.#readCcPressed(cc);
      // 原生字幕开关首次出现或控件被重建时，如果 CC 处于关闭状态且没有可用的
      // ASR 服务，就停止正在进行的抓取/渲染，等用户打开 CC 后再开始，否则
      // CC 关闭的视频也会显示译文（#1450）。配置了 ASR 服务时保持原行为，
      // 字幕源仍需抓取供 ASR 等待期间展示。
      if (this.#lastCc === false && !this.#asr?.service()) {
        this.#applyInitialDisabledCc();
      }
      if (cc) this.#observeYtSubtitleState(cc);
    }
    if (this.#setting.autoTranslate && !this.#ccBlocked)
      this.#ensureSubtitleList();
    if (this.#asr?.active) {
      void this.#asr.tick();
      this.#startManager();
      return;
    }
    if (
      this.#setting.autoTranslate &&
      !this.#ccBlocked &&
      this.#acquisitionState.phase === "idle"
    )
      void this.#acquire();
    const version = this.#acquisitionVersion;
    if (
      !this.#setting.autoTranslate ||
      this.#ccBlocked ||
      this.#pendingSnapshotVersion === version
    )
      return;
    // A previous video may still have a pending request when the new player is ready.
    this.#pendingSnapshotVersion = version;
    this.#requestTrackSnapshot(videoId)
      .then((snapshot) => {
        if (!snapshot || !this.#isCurrentAcquisition(videoId, version)) return;
        if (snapshot.isAd) {
          this.#waitingForContent = true;
          return;
        }
        if (this.#waitingForContent) {
          this.#waitingForContent = false;
          if (
            ["error", "loading", "waiting", "waiting_playback"].includes(
              this.#acquisitionState.phase
            )
          ) {
            // Give content its own budget even when the ad ends near the deadline.
            this.#acquirer.cancel();
            void this.#acquire();
          }
        }
        const track = selectCaptionTrack(snapshot);
        const expected =
          this.#activeTrackKey ||
          (this.#acquisitionState.track &&
            captionTrackId(this.#acquisitionState.track));
        if (track && expected && captionTrackId(track) !== expected) {
          this.#acquirer.cancel();
          this.#acquisitionVersion++;
          this.#subtitleAbortController?.abort();
          this.#abortContextController();
          this.#processingVersion++;
          this.#processingId = null;
          this.#destroyManager();
          this.#subtitles = [];
          this.#flatEvents = [];
          this.#isAsrTrack = false;
          this.#events = [];
          this.#activeTrackKey = null;
          this.#rawSubtitleEvents = [];
          this.#translationError = false;
          this.#progressed = 0;
          void this.#acquire();
        }
      })
      .catch(() => {})
      .finally(() => {
        if (this.#pendingSnapshotVersion === version)
          this.#pendingSnapshotVersion = null;
      });
  }

  /**
   * 判断当前是否允许在无原生字幕时自动推荐并打开 ASR 面板。
   * Shorts 页面上下滑切换频繁，无字幕时自动弹出悬浮面板会遮挡视频，仅保留手动入口。
   *
   * @private
   * @returns {boolean}
   */
  #canAutoRecommendAsr() {
    return (
      youtubeAsrSupported &&
      !this.#asrDisabled &&
      Boolean(this.#asr?.service()) &&
      !window.location.pathname.startsWith("/shorts/")
    );
  }

  #suggestAsrTab() {
    if (this.#asrTabSuggested || !this.#canAutoRecommendAsr()) return;
    this.#ensureSubtitleList();
    if (!this.#subtitleListManager) return;
    this.#asrTabSuggested = true;
    this.#subtitleListManager.selectAsrTab();
  }

  #startAsr() {
    if (!this.#asr || !this.#setting.autoTranslate) return;
    if (this.#asr.active) return;
    this.#asrWanted = true;
    if (
      !this.#setting.terminologyTables &&
      this.#terminologySources().some((source) => source.termsList?.length)
    ) {
      const version = this.#processingVersion;
      void this.#prepareTerminology()
        .then((ready) => {
          if (ready && !this.#isStaleProcessing(version) && !this.#asrDisabled)
            this.#startAsr();
        })
        .catch((error) =>
          logger.child("subtitle").warn("Unable to load terminology", error)
        );
      return;
    }
    if (this.#subtitles.length || this.#flatEvents.length) {
      this.#nativeCaptionSnapshot = {
        videoId: this.#videoId,
        subtitles: this.#subtitles.map((cue) =>
          cue.isTranslating ? { ...cue, isTranslating: false } : { ...cue }
        ),
        events: this.#events,
        rawEvents: this.#rawSubtitleEvents,
        flatEvents: this.#flatEvents,
        isAsrTrack: this.#isAsrTrack,
        fromLang: this.#fromLang,
        progressed: this.#progressed,
        trackKey: this.#activeTrackKey,
        acquisition: this.#acquisitionState,
        translationError: this.#translationError,
      };
    }
    this.#playerUi.resetTaskFeedback();
    this.#acquisitionVersion++;
    this.#acquirer?.cancel();
    this.#processingVersion++;
    this.#subtitleAbortController?.abort();
    this.#subtitleAbortController = new AbortController();
    this.#aiChunkScheduler = null;
    this.#processingId = null;
    this.#activeTrackKey = null;
    this.#ccBlocked = false;
    this.#destroyManager();
    this.#subtitles = [];
    this.#events = [];
    this.#flatEvents = [];
    this.#isAsrTrack = false;
    this.#rawSubtitleEvents = [];
    this.#acquisitionState = { phase: "off" };
    this.#progressed = 0;
    this.#subtitleListManager?.setBilingualSubtitles([], 0);
    this.#playerUi.hideYtCaption();
    if (!this.#contextAbortController) {
      this.#contextAbortController = new AbortController();
    }
    this.#asr.start();
    void this.#getAsrContext(this.#contextAbortController.signal).catch(
      () => {}
    );
  }

  #restoreNativeCaptions() {
    const snapshot = this.#nativeCaptionSnapshot;
    if (!snapshot || snapshot.videoId !== this.#videoId) return false;
    this.#subtitles = snapshot.subtitles.map((cue) => ({ ...cue }));
    this.#events = snapshot.events;
    this.#rawSubtitleEvents = snapshot.rawEvents;
    this.#flatEvents = snapshot.flatEvents;
    this.#isAsrTrack = Boolean(snapshot.isAsrTrack);
    this.#fromLang = snapshot.fromLang;
    this.#progressed = snapshot.progressed;
    this.#activeTrackKey = snapshot.trackKey;
    this.#acquisitionState = snapshot.acquisition;
    this.#translationError = snapshot.translationError;
    this.#processingId = null;
    const processingVersion = (this.#processingVersion += 1);
    this.#subtitleAbortController?.abort();
    this.#subtitleAbortController = new AbortController();
    this.#abortContextController();
    this.#captionContextPromise = null;
    this.#captionContextEnriched = false;
    this.#contextAbortController?.abort();
    this.#contextAbortController = null;
    this.#startManager();
    this.#subtitleListManager?.setBilingualSubtitles(
      this.#subtitles,
      this.#progressed
    );
    this.#subtitleListManager?.updateRawSubtitleEvents?.(
      this.#rawSubtitleEvents
    );
    this.#playerUi.updateCaptionFeedback(this.#acquisitionState, this.#i18n);
    this.#subtitleListManager?.updateCaptionState?.(this.#acquisitionState);
    this.#playerUi.updateMenuProps();
    if (snapshot.progressed < 100) {
      void this.#processEvents({
        videoId: snapshot.videoId,
        flatEvents: this.#flatEvents,
        fromLang: this.#fromLang,
        processingVersion,
        signal: this.#subtitleAbortController.signal,
      });
    }
    return true;
  }

  #asrActions() {
    return {
      start: () => {
        this.#asrDisabled = false;
        this.#startAsr();
      },
      stop: () => {
        this.#asrDisabled = true;
        this.#asrWanted = false;
        void this.#asr.stop();
        this.#destroyManager();
        this.#subtitles = [];
        this.#progressed = 0;
        if (!this.#restoreNativeCaptions()) {
          this.#processingId = null;
          this.#activeTrackKey = null;
          this.#subtitleListManager?.setBilingualSubtitles([], 0);
          this.#acquisitionState = { phase: "idle" };
          void this.#acquire();
        }
      },
      retryIncomplete: () => this.#asr.retryIncomplete(),
      retryRecognition: (taskId) => this.#asr.retryRecognition(taskId),
      setLanguage: (language) => this.#asr.setLanguage(language),
      setTranslationLanguage: (language) =>
        this.#asr.setTranslationLanguage(language),
      pause: () => this.#asr.pause(),
      resume: () => this.#asr.resume(),
      retryTranslation: (taskId) => this.#asr.retryTranslation(taskId),
      retrySave: () => {
        void this.#asr.session?.retrySave().catch(() => {});
      },
      reRecognize: () => this.#asr.deleteCache(true),
      deleteCache: () => {
        this.#asrDisabled = true;
        this.#asrWanted = false;
        this.#destroyManager();
        this.#subtitles = [];
        this.#progressed = 0;
        this.#subtitleListManager?.setBilingualSubtitles([], 0);
        return this.#asr.deleteCache();
      },
      deleteAudio: () => {
        this.#asrDisabled = true;
        this.#asrWanted = false;
        return this.#asr.deleteAudio();
      },
      exportSegment: (segment) => this.#asr.exportSegment(segment),
      prepareSegmentAudio: (segment) => this.#asr.prepareSegmentAudio(segment),
      setPlaybackError: (segment, code) =>
        this.#asr.setPlaybackError(segment, code),
      getVideo: () => this.#videoEl,
      exportSentence: (cue) => this.#asr.exportSentence(cue),
      exportFull: () => this.#asr.exportFull(),
      cancelExport: () => this.#asr.session?.cancelFullExport(),
    };
  }

  async #acquire({ enableCc = false, refresh = false } = {}) {
    if (!this.#videoId || !this.#setting.autoTranslate || this.#disposed)
      return;
    if (this.#acquirer.inFlight) return;
    if (this.#captionCooldownUntil > Date.now()) {
      this.#acquisitionState = {
        phase: "cooldown",
        cooldownUntil: this.#captionCooldownUntil,
      };
      this.#playerUi.updateCaptionFeedback(this.#acquisitionState, this.#i18n);
      this.#subtitleListManager?.updateCaptionState?.(this.#acquisitionState);
      return;
    }
    this.#playerUi.resetTaskFeedback();
    this.#ccBlocked = false;
    if (enableCc) {
      findYoutubeCcButton(this.#boundPlayer)?.click();
    }
    const version = ++this.#acquisitionVersion;
    const videoId = this.#videoId;
    this.#acquisitionState = { phase: "loading" };
    try {
      let cacheEntry;
      if (
        !window.location.pathname.startsWith("/shorts/") &&
        (this.#setting.captionCacheLimit ?? 100) > 0
      ) {
        const cached = await captionCacheRequest("lookup", { videoId }).catch(
          () => null
        );
        if (!this.#isCurrentAcquisition(videoId, version)) return;
        this.#captionCacheGeneration = cached?.generation ?? null;
        if (!refresh) cacheEntry = cached?.entry;
        if (!refresh && cached?.entry) {
          const snapshot = await this.#requestTrackSnapshot(videoId).catch(
            () => null
          );
          if (!this.#isCurrentAcquisition(videoId, version)) return;
          const track = snapshot && selectCaptionTrack(snapshot);
          if (
            snapshot?.ready &&
            !snapshot.isAd &&
            track &&
            captionTrackId(track) === cached.entry.trackKey
          ) {
            this.#acquisitionState = { phase: "ready", track, source: "cache" };
            this.#playerUi.updateCaptionFeedback(
              this.#acquisitionState,
              this.#i18n
            );
            this.#subtitleListManager?.updateCaptionState?.(
              this.#acquisitionState
            );
            await this.#handleAcquiredCaption(
              { ...cached.entry, track, videoId },
              cached.entry.bilingual
            );
            return;
          }
        }
      }
      const result = await this.#acquirer.acquire(this.#videoId, cacheEntry);
      if (
        this.#disposed ||
        version !== this.#acquisitionVersion ||
        result.videoId !== this.#videoId ||
        !this.#setting.autoTranslate ||
        this.#ccBlocked
      )
        return;
      this.#acquisitionState = {
        phase: "ready",
        track: result.track,
        source: result.source,
      };
      this.#playerUi.updateCaptionFeedback(this.#acquisitionState, this.#i18n);
      this.#subtitleListManager?.updateCaptionState?.(this.#acquisitionState);
      this.#playerUi.updateMenuProps();
      await this.#handleAcquiredCaption(
        result,
        result.source === "cache" ? result.bilingual : undefined
      );
    } catch (error) {
      if (version !== this.#acquisitionVersion || error.name === "AbortError")
        return;
      this.#acquisitionState = {
        ...this.#acquisitionState,
        phase: error.code === "NO_SUBTITLES" ? "empty" : "error",
        code: error.code || "NETWORK",
        cooldownUntil:
          error.cooldownUntil || this.#acquisitionState.cooldownUntil || 0,
      };
      if (
        error.code === "NO_SUBTITLES" &&
        youtubeAsrSupported &&
        !this.#asrDisabled
      ) {
        this.#suggestAsrTab();
      }
      this.#playerUi.updateMenuProps();
      this.#captionCooldownUntil = Math.max(
        this.#captionCooldownUntil,
        this.#acquisitionState.cooldownUntil || 0
      );
      this.#playerUi.updateCaptionFeedback(this.#acquisitionState, this.#i18n);
      this.#subtitleListManager?.updateCaptionState?.(this.#acquisitionState);
    }
  }

  destroy() {
    if (this.#disposed) return;
    this.#persistCaptionCache(true);
    this.#disposed = true;
    this.#resetVideo();
    clearInterval(this.#watchTimer);
    this.#domObserver?.disconnect();
    this.#cleanups.splice(0).forEach((cleanup) => cleanup());
    this.#bridge?.dispose();
    void this.#asr?.dispose();
  }

  #unbindCc() {
    this.#ytSubtitleStateObserver?.disconnect();
    this.#ytSubtitleStateObserver = null;
    this.#ccIntentCleanup?.();
    this.#ccIntentCleanup = null;
    this.#ccIntentAt = 0;
    this.#boundCc = null;
    this.#lastCc = null;
    this.#cancelCcOff();
  }

  /**
   * 建立对 YouTube 原生字幕按钮状态的 MutationObserver 观察器。
   *
   * @private
   * @param {HTMLButtonElement} ytSubtitleBtn YouTube 原生控制栏中的字幕切换按钮 DOM。
   * @returns {void}
   */
  #observeYtSubtitleState(ytSubtitleBtn) {
    const intent = () => {
      this.#ccIntentAt = Date.now();
    };
    ytSubtitleBtn.addEventListener("pointerdown", intent);
    ytSubtitleBtn.addEventListener("keydown", intent);
    this.#ccIntentCleanup = () => {
      ytSubtitleBtn.removeEventListener("pointerdown", intent);
      ytSubtitleBtn.removeEventListener("keydown", intent);
    };
    this.#ytSubtitleStateObserver = new MutationObserver(() => {
      this.#syncYtSubtitleState(ytSubtitleBtn);
    });
    this.#ytSubtitleStateObserver.observe(ytSubtitleBtn, {
      attributes: true,
      attributeFilter: ["aria-pressed"],
    });
    this.#syncYtSubtitleState(ytSubtitleBtn);
  }

  #readCcPressed(btn) {
    const pressed = btn?.getAttribute("aria-pressed");
    if (pressed === "true") return true;
    if (pressed === "false") return false;
    return null;
  }

  #applyInitialDisabledCc() {
    // 覆盖缓存查询/快照请求等早期抓取阶段（此时 inFlight 尚未置为 true），避免状态停留在 loading。
    const active =
      this.#acquirer?.inFlight ||
      this.#processingId ||
      this.#managerInstance ||
      this.#subtitleListManager ||
      this.#subtitles.length ||
      ["loading", "waiting", "waiting_playback", "ready"].includes(
        this.#acquisitionState.phase
      );
    if (active) this.#stopForDisabledCc();
    else this.#ccBlocked = true;
  }

  #cancelCcOff() {
    clearTimeout(this.#pendingCcOff?.timer);
    this.#pendingCcOff = null;
  }

  #confirmCcOff(btn) {
    // 字幕轨初始化时 CC 可能短暂关闭。只延迟停止操作，不延迟记录按钮状态，
    // 避免用户手动重启翻译后，重复写入 false 又被当作一次新的关闭。
    if (this.#pendingCcOff?.timer != null) return;
    const videoId = this.#observedVideoId;
    const timer = setTimeout(() => {
      this.#pendingCcOff = null;
      const player = activeYoutubePlayer();
      // 手机版 CC 在兄弟控制栏内，只查 player 内部会恒为 null，
      // 导致关 CC 的延迟确认误判并停不下翻译。
      if (findYoutubeCcButton(player) !== btn) {
        // 控件暂时离开页面后，即使重新挂载同一节点也要重新读取初始状态。
        this.#unbindCc();
        return;
      }
      if (
        videoId !== this.#videoId ||
        this.#readCcPressed(btn) !== false ||
        this.#asr?.active ||
        this.#asr?.service()
      )
        return;
      this.#stopForDisabledCc();
      this.#playerUi.updateMenuProps();
    }, 1000);
    this.#pendingCcOff = { timer };
  }

  /**
   * 同步本插件的双语字幕状态至原生的字幕开关属性。
   *
   * @private
   * @param {HTMLButtonElement} ytSubtitleBtn YouTube 原生字幕按钮 DOM。
   * @returns {void}
   */
  #syncYtSubtitleState(ytSubtitleBtn) {
    const on = this.#readCcPressed(ytSubtitleBtn);
    // 属性缺失时中断计时，保留上次明确状态和待确认的开关变化。
    if (on === null) {
      if (this.#pendingCcOff) {
        clearTimeout(this.#pendingCcOff.timer);
        this.#pendingCcOff.timer = null;
      }
      return;
    }
    const wasOn = this.#lastCc;
    this.#lastCc = on;
    if (this.#asr?.active) {
      this.#cancelCcOff();
      return;
    }
    const pending = this.#pendingCcOff;
    const userIntent = this.#ccIntentAt && Date.now() - this.#ccIntentAt < 1500;
    this.#ccIntentAt = 0;
    if (
      (wasOn || pending) &&
      !on &&
      !userIntent &&
      this.#setting.autoTranslate &&
      !this.#asr?.service()
    ) {
      this.#confirmCcOff(ytSubtitleBtn);
      return;
    }
    this.#cancelCcOff();
    if (on === true) {
      // 短暂关闭不打断已有字幕或进行中的抓取；上次未取得字幕时仍允许重新获取，
      // 由 #acquire 统一处理冷却时间。
      const retry = ["empty", "error", "cooldown"].includes(
        this.#acquisitionState.phase
      );
      if (this.#ccBlocked || (wasOn === false && (!pending || retry))) {
        this.#ccBlocked = false;
        this.#acquisitionState = { phase: "idle" };
        void this.#acquire();
      } else this.#startManager();
    } else if (on === false) {
      if (wasOn === null && !this.#asr?.service()) {
        // 同一 CC 按钮绑定时未带 aria-pressed，首次写入明确的关闭状态时同样走初始关闭路径。
        this.#applyInitialDisabledCc();
      } else if ((wasOn || pending) && userIntent) {
        this.#stopForDisabledCc();
      }
    }
    this.#playerUi.updateMenuProps();
  }

  /**
   * 检测当前 YouTube 视频上原生字幕按钮是否处于开启状态。
   *
   * @private
   * @returns {boolean} 开启返回 true，未开启或找不到按钮返回 false。
   */
  #isYtSubtitleEnabled() {
    const ytSubtitleBtn = findYoutubeCcButton(this.#boundPlayer);
    return (
      !this.#ccBlocked &&
      (!ytSubtitleBtn ||
        ytSubtitleBtn.getAttribute("aria-pressed") === "true" ||
        this.#acquisitionState.phase === "ready")
    );
  }

  /**
   * 监听 YouTube 广告 DOM 状态，并在广告开始/结束时同步字幕渲染器状态。
   *
   * @private
   * @param {HTMLElement} adContainer YouTube 广告容器 DOM 节点。
   * @returns {void}
   */
  #moAds(adContainer) {
    const adLayoutSelector = ".ytp-ad-player-overlay-layout";
    const skipBtnSelector =
      ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern";
    const observer = new MutationObserver((mutations) => {
      const { skipAd = false } = this.#setting;
      for (const mutation of mutations) {
        if (mutation.type !== "childList") continue;

        const videoEl = this.#videoEl;
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType !== Node.ELEMENT_NODE) return;

          if (node.matches(adLayoutSelector)) {
            logger
              .child("subtitle")
              .debug("Youtube Provider: AD start playing!", node);
            if (videoEl && skipAd) {
              // REVIEW: 沿用原有直接 16 倍速并跳到广告末尾的行为，可能触发 YouTube 风控。
              // REVIEW: 广告结束时仍会重置到 1 倍速，可能覆盖用户自定义倍速；后续应单独修复。
              videoEl.playbackRate = 16;
              videoEl.currentTime = videoEl.duration;
            }
            this.#managerInstance?.setIsAdPlaying(true);
          } else if (node.matches(skipBtnSelector) && skipAd) {
            logger
              .child("subtitle")
              .debug("Youtube Provider: AD skip button!", node);
            node.click();
          }

          if (skipAd) {
            const skipBtn = node?.querySelector(skipBtnSelector);
            if (skipBtn) {
              logger
                .child("subtitle")
                .debug("Youtube Provider: AD skip button!!", skipBtn);
              skipBtn.click();
            }
          }
        });

        mutation.removedNodes.forEach((node) => {
          if (node.nodeType !== Node.ELEMENT_NODE) return;

          if (node.matches(adLayoutSelector)) {
            logger.child("subtitle").debug("Youtube Provider: Ad ends!");
            if (
              this.#setting.autoTranslate &&
              (this.#managerInstance || this.#asr?.active)
            ) {
              this.#playerUi.hideYtCaption();
            }
            if (videoEl && skipAd) {
              videoEl.playbackRate = 1;
            }
            this.#managerInstance?.setIsAdPlaying(false);
          }
        });
      }
    });

    this.#adObserver?.disconnect();
    this.#adObserver = observer;
    observer.observe(adContainer, {
      childList: true,
      subtree: true,
    });
  }

  #terminologySources() {
    return [
      this.#setting,
      this.#setting.apiSetting,
      this.#setting.transApis?.find(
        (api) => api.apiSlug === this.#setting.segSlug
      ),
    ].filter(Boolean);
  }

  #invalidateTerminology() {
    this.#terminologyLoading = null;
    this.#setting.terminologyTables = undefined;
  }

  async #prepareTerminology() {
    if (this.#setting.terminologyTables) return true;
    if (!this.#terminologyLoading) {
      const sources = this.#terminologySources();
      this.#terminologyLoading = sources.some(
        (source) => source.termsList?.length
      )
        ? loadTerminologySnapshot(sources)
        : Promise.resolve([]);
    }
    const pending = this.#terminologyLoading;
    let tables;
    try {
      tables = await pending;
    } catch (error) {
      if (this.#disposed || pending !== this.#terminologyLoading) return false;
      this.#terminologyLoading = null;
      throw error;
    }
    if (this.#disposed || pending !== this.#terminologyLoading) return false;
    this.#setting.terminologyTables = tables;
    return true;
  }

  async #restartWithTerminology(previousApiSlug = null) {
    const version = ++this.#processingVersion;
    this.#processingId = null;
    this.#subtitleAbortController?.abort();
    const restartAsr =
      !!this.#asr &&
      (this.#asr.active || (this.#asrWanted && !this.#asrDisabled));
    const stopping = restartAsr ? this.#asr.stop() : undefined;
    try {
      const [ready] = await Promise.all([this.#prepareTerminology(), stopping]);
      if (!ready || this.#isStaleProcessing(version)) return;
      if (restartAsr) {
        if (this.#setting.autoTranslate && !this.#asrDisabled) this.#startAsr();
      } else this.#reProcessEvents({ previousApiSlug });
    } catch (error) {
      logger.child("subtitle").warn("Unable to load terminology", error);
    }
  }

  /**
   * 外部 UI 设置变更响应总入口。
   *
   * @public
   * @param {object} param0 参数对象。
   * @param {string} param0.name 设置项属性键名。
   * @param {*} param0.value 设置项的新值。
   * @returns {void}
   */
  updateSetting({ name, value }) {
    if (this.#setting[name] === value) return;
    if (
      [
        "apiSlug",
        "toLang",
        "toLang2",
        "segSlug",
        "forceSubtitleRetranslate",
        "aiContextSlug",
      ].includes(name)
    )
      this.#nativeCaptionSnapshot = null;

    if (name === "apiSlug") {
      const apiSetting = this.#setting.transApis?.find(
        (api) => api.apiSlug === value && !api.isDisabled
      );
      if (!apiSetting) return;

      const previousApiSlug = this.#setting.apiSlug;
      logger
        .child("subtitle")
        .debug("Youtube Provider: update setting", name, value);
      this.#setting.apiSlug = value;
      this.#setting.apiSetting = apiSetting;
      clearTimeout(this.#termsUpdateTimer);
      this.#termsUpdateTimer = null;
      this.#invalidateTerminology();
      this.#hasRuntimeApiOverride = true;
      this.#playerUi.updateMenuProps();

      void this.#restartWithTerminology(previousApiSlug);
      return;
    }

    if (name === "termsList") {
      this.#setting.termsList = value;
      this.#invalidateTerminology();
      this.#hasRuntimeApiOverride = true;
      this.#playerUi.updateMenuProps();
      clearTimeout(this.#termsUpdateTimer);
      this.#termsUpdateTimer = setTimeout(() => {
        this.#termsUpdateTimer = null;
        logger
          .child("subtitle")
          .debug("Youtube Provider: update temporary termsList", value);
        this.#nativeCaptionSnapshot = null;
        void this.#restartWithTerminology();
      }, 600);
      return;
    }

    logger
      .child("subtitle")
      .debug("Youtube Provider: update setting", name, value);
    this.#setting[name] = value;

    this.#playerUi.updateMenuProps();

    if (name === "segSlug") {
      clearTimeout(this.#termsUpdateTimer);
      this.#termsUpdateTimer = null;
      this.#invalidateTerminology();
      void this.#restartWithTerminology();
      return;
    }

    if (
      this.#asr?.active &&
      ["forceSubtitleRetranslate", "aiContextSlug"].includes(name)
    ) {
      if (name === "aiContextSlug") {
        // 切换或关闭智能上下文时重置已缓存的上下文状态，避免重启 ASR 后继续沿用旧总结。
        this.#docInfo = getDocInfo();
        this.#captionContextPromise = null;
        this.#captionContextEnriched = false;
        this.#contextAbortController?.abort();
        this.#contextAbortController = null;
      }
      void this.#asr.restart();
      return;
    }

    if (
      name === "isBilingual" ||
      name === "blurTranslation" ||
      name === "displayOrder"
    ) {
      this.#managerInstance?.updateSetting({ [name]: value });
    } else if (name === "forceSubtitleRetranslate") {
      this.#reProcessEvents();
    } else if (name === "autoTranslate") {
      this.#toggleTranslation();
    } else if (name === "aiContextSlug") {
      this.#reProcessEventsWithContext();
    } else if (name === "showLoadNotification" && value === false) {
      this.#playerUi.hideNotification();
    } else if (name === "hideSubtitleButton") {
      if (value === true) {
        this.#playerUi.removeToggleButton();
      } else {
        this.#playerUi.injectToggleButton(
          document.querySelector(CONTROLS_SELECTOR) ||
            (isMobileYoutube() ||
            window.location.pathname.startsWith("/shorts/")
              ? activeYoutubePlayer()
              : null)
        );
      }
    }
  }

  /**
   * 根据当前视频翻译开关启动或停止字幕翻译。
   *
   * @private
   * @returns {void}
   */
  #toggleTranslation() {
    this.#cancelCcOff();
    if (!this.#setting.autoTranslate) {
      this.#asrWanted = this.#asrWanted || !!this.#asr?.active;
      void this.#asr?.stop();
      this.#playerUi.resetTaskFeedback();
      this.#acquisitionVersion++;
      this.#acquirer?.cancel();
      this.#abortContextController();
      this.#bridge?.clear();
      this.#contextAbortController?.abort();
      this.#contextAbortController = null;
      this.#acquisitionState = { ...this.#acquisitionState, phase: "off" };
      if (this.#flatEvents.length) {
        this.#processingVersion += 1;
        this.#subtitleAbortController?.abort();
        this.#subtitleAbortController = null;
        this.#aiChunkScheduler = null;
        this.#processingId = null;
        this.#subtitles = [];
        this.#progressed = 0;
        clearMsgHistory(this.#setting.apiSlug);
      }
      this.#destroyManager();
    } else {
      this.#ccBlocked = false;
      this.#acquisitionState = {
        phase: "idle",
        cooldownUntil: this.#captionCooldownUntil,
      };
      this.#processingId = null;
      this.#ensureSubtitleList();
      if (this.#asrWanted && !this.#asrDisabled) this.#startAsr();
      else void this.#acquire();
    }
    this.#playerUi.updateMenuProps();
  }

  /**
   * 使用已经获取并标准化的字幕缓存启动翻译流程。
   *
   * @private
   * @returns {Promise<void>}
   */
  async #translateCachedEvents() {
    const videoId = this.#videoId;
    if (!this.#setting.autoTranslate || !videoId || !this.#flatEvents.length) {
      return;
    }

    const processingVersion = (this.#processingVersion += 1);
    this.#subtitleAbortController?.abort();
    this.#subtitleAbortController = new AbortController();
    this.#aiChunkScheduler = null;
    this.#subtitles = [];
    this.#progressed = 0;
    this.#destroyManager();
    clearMsgHistory(this.#setting.apiSlug);
    this.#docInfo = getDocInfo();
    this.#captionContextPromise = null;
    this.#captionContextEnriched = false;
    this.#contextAbortController?.abort();
    this.#contextAbortController = null;

    await this.#ensureCaptionContext(processingVersion);
    if (this.#isStaleProcessing(processingVersion)) return;

    this.#processEvents({
      videoId,
      flatEvents: this.#flatEvents,
      fromLang: this.#fromLang,
      processingVersion,
      signal: this.#subtitleAbortController.signal,
    });
  }

  /**
   * 将当前翻译组装完毕的双语字幕打包为 VTT 格式文件，并唤起浏览器下载。
   *
   * @public
   * @returns {void}
   */
  downloadSubtitle() {
    if (!this.#subtitles.length) {
      logger
        .child("subtitle")
        .debug("Youtube Provider: The subtitle is not yet ready.");
      return;
    }

    try {
      const vtt = buildBilingualVtt(this.#subtitles);
      downloadBlobFile(
        vtt,
        `kiss-subtitles-${this.#videoId}_${Date.now()}.vtt`
      );
    } catch (error) {
      logger
        .child("subtitle")
        .info("Youtube Provider: download subtitles:", error);
    }
  }

  /**
   * 获取字幕菜单 React 组件的 props。
   *
   * @private
   * @returns {object} 传给字幕菜单 React 组件的 props。
   */
  #getMenuProps() {
    const {
      transApis,
      apiSlug,
      segSlug,
      skipAd,
      isBilingual,
      blurTranslation,
      autoTranslate,
      aiContextSlug,
      termsList = [],
    } = this.#setting;
    return {
      i18n: this.#i18n,
      asr: youtubeAsrSupported
        ? {
            ...this.#asrState,
            available: !!this.#asr?.service(),
            active: !!this.#asr?.active,
          }
        : null,
      asrActions: youtubeAsrSupported && this.#asr ? this.#asrActions() : null,
      updateSetting: this.updateSetting.bind(this),
      downloadSubtitle: this.downloadSubtitle.bind(this),
      acquisition: this.#setting.autoTranslate
        ? { ...this.#acquisitionState }
        : { phase: "off" },
      translationError: this.#translationError,
      retryAcquisition: () =>
        this.#acquire({ enableCc: this.#ccBlocked, refresh: true }),
      retryTranslation: () => {
        this.#translationError = false;
        if (this.#managerInstance && this.#subtitles.length)
          this.#managerInstance.retryFailedTranslations?.();
        else this.#reProcessEvents();
        this.#playerUi.updateMenuProps();
      },
      subtitleListVisible: !!this.#subtitleListManager?.container,
      onSubtitleListToggle: (visible) => {
        this.#subtitleListOverride = visible;
        if (visible) this.#ensureSubtitleList();
        else {
          this.#subtitleListManager?.destroy();
          this.#subtitleListManager = null;
        }
        this.#playerUi.updateMenuProps();
      },
      canDownload: this.#subtitles.length > 0,
      transApis,
      progressed: this.#progressedNum,
      terminologyDirectory: this.#terminologyDirectory,
      formData: {
        apiSlug,
        segSlug,
        skipAd,
        isBilingual,
        blurTranslation,
        autoTranslate,
        aiContextSlug,
        termsList,
      },
    };
  }

  /**
   * 检查异步处理版本是否已经过期。
   *
   * @private
   * @param {number} version 异步任务创建时捕获的版本号。
   * @returns {boolean} 当前实例版本已变化时返回 true。
   */
  #isStaleProcessing(version) {
    return version !== this.#processingVersion;
  }

  /**
   * 处理页面注入脚本拦截到的 YouTube timedtext 请求。
   * 该方法会校验视频与字幕轨、拉取原始字幕事件，并启动后续断句翻译流程。
   *
   * @private
   * @param {string} url 被拦截到的 timedtext 请求 URL。
   * @param {string} responseText 被拦截请求的响应文本。
   * @returns {Promise<void>}
   */
  async #handleAcquiredCaption(
    { videoId, track, events, fullDescription },
    cachedBilingual
  ) {
    if (videoId !== this.#videoId) return;
    const trackKey = captionTrackId(track);
    const fromLang = getFromLang(track.languageCode);
    if (
      this.#flatEvents.length &&
      trackKey === this.#activeTrackKey &&
      this.#managerInstance
    ) {
      logger
        .child("subtitle")
        .debug("Youtube Provider: track was processed:", trackKey);
      return;
    }

    if (this.#processingId === trackKey) {
      logger
        .child("subtitle")
        .debug("Youtube Provider: track is processing:", trackKey);
      return;
    }

    const processingVersion = (this.#processingVersion += 1);
    this.#processingId = trackKey;
    this.#subtitleAbortController?.abort();
    this.#subtitleAbortController = new AbortController();
    this.#abortContextController();
    this.#aiChunkScheduler = null;

    if (this.#flatEvents.length) {
      this.#destroyManager();
      clearMsgHistory(this.#setting.apiSlug);
      this.#subtitles = [];
      this.#events = [];
      this.#rawSubtitleEvents = [];
      this.#flatEvents = [];
      this.#isAsrTrack = false;
      this.#progressed = 0;
      this.#activeTrackKey = null;
      this.#aiChunkScheduler = null;
    }

    try {
      const effectiveSetting = this.#effectiveSetting(fromLang);
      const { toLang } = effectiveSetting;
      this.#fullDescription = fullDescription || "";
      this.#rawSubtitleEvents = events;
      this.#subtitleListManager?.updateRawSubtitleEvents?.(events);

      logger
        .child("subtitle")
        .debug(
          "Youtube Provider: subtitle language:",
          fromLang,
          "target:",
          toLang
        );
      if (
        isSameLang(fromLang, toLang, this.#setting.translateVariants ?? true)
      ) {
        logger
          .child("subtitle")
          .debug("Youtube Provider: skip same lang", fromLang, toLang);
        this.#playerUi.showNotification(this.#i18n("subtitle_same_lang"));
        return;
      }

      const isAsr = isAsrCaptionTrack(track);
      const { events: subtitleEvents, flatEvents } = prepareTimedTextEvents(
        events,
        fromLang,
        { isAsr }
      );
      if (!flatEvents?.length) {
        logger
          .child("subtitle")
          .debug("Youtube Provider: flatEvents not got:", videoId);
        return;
      }
      if (this.#isStaleProcessing(processingVersion)) return;

      this.#events = subtitleEvents;
      this.#flatEvents = flatEvents;
      this.#isAsrTrack = isAsr;
      this.#fromLang = fromLang;
      this.#activeTrackKey = trackKey;
      this.#docInfo = getDocInfo();
      if (!this.#setting.autoTranslate) {
        this.#playerUi.updateMenuProps();
        return;
      }
      if (
        !(await this.#prepareTerminology()) ||
        this.#isStaleProcessing(processingVersion)
      )
        return;
      const [segmentationSignature, translationSignature] = await Promise.all([
        captionSegmentationSignature(effectiveSetting),
        captionTranslationSignature(effectiveSetting),
      ]).catch(() => [null, null]);
      if (this.#isStaleProcessing(processingVersion)) return;
      this.#captionFinalCues.clear();
      this.#captionContextPromise = null;
      this.#captionContextEnriched = false;
      this.#captionCacheContext = {
        videoId,
        track,
        events,
        fullDescription,
        segmentationSignature,
        translationSignature,
        complete: false,
        hasFallback: false,
        generation: this.#captionCacheGeneration,
      };
      if (
        segmentationSignature &&
        cachedBilingual?.segmentationSignature === segmentationSignature
      ) {
        const sameTranslation =
          cachedBilingual.translationSignature === translationSignature;
        for (const cue of cachedBilingual.cues || []) {
          const restored = {
            ...cue,
            translation: sameTranslation ? cue.translation : "",
          };
          this.#captionFinalCues.set(captionCueKey(cue), restored);
        }
        this.#captionCacheContext.complete = cachedBilingual.complete === true;
        this.#appendProcessedSubtitles(
          [...this.#captionFinalCues.values()],
          cachedBilingual.complete ? 100 : 0
        );
        if (cachedBilingual.complete) {
          this.#persistCaptionCache();
          return;
        }
      }
      this.#persistCaptionCache(true);
      await this.#ensureCaptionContext(processingVersion);
      if (this.#isStaleProcessing(processingVersion)) return;

      await this.#processEvents({
        videoId,
        flatEvents,
        fromLang,
        processingVersion,
        signal: this.#subtitleAbortController.signal,
      });
    } catch (error) {
      this.#translationError = true;
      this.#playerUi.updateMenuProps();
      logger
        .child("subtitle")
        .warn("Youtube Provider: subtitle processing failed");
      this.#playerUi.notifyOnce(
        "translation-error",
        this.#i18n("subtitle_load_failed"),
        true
      );
    } finally {
      if (
        !this.#isStaleProcessing(processingVersion) &&
        this.#processingId === trackKey
      ) {
        this.#processingId = null;
      }
    }
  }

  /**
   * Resolve the effective target language for a subtitle source language,
   * falling back to `toLang2` when the caption language matches `toLang`.
   *
   * @private
   * @param {string} [fromLang=this.#fromLang] Subtitle source language code.
   * @returns {string} Effective target language code.
   */
  #resolveTargetLang(fromLang = this.#fromLang) {
    const { toLang, toLang2, translateVariants = true } = this.#setting;
    if (
      fromLang &&
      fromLang !== "auto" &&
      toLang2 &&
      isSameLang(fromLang, toLang, translateVariants) &&
      !isSameLang(fromLang, toLang2, translateVariants)
    ) {
      return toLang2;
    }
    return toLang;
  }

  /**
   * Build a shallow setting copy with the resolved target language for a source track.
   *
   * @private
   * @param {string} [fromLang=this.#fromLang] Subtitle source language code.
   * @returns {object} Setting snapshot with effective `toLang`.
   */
  #effectiveSetting(fromLang = this.#fromLang) {
    return { ...this.#setting, toLang: this.#resolveTargetLang(fromLang) };
  }

  /**
   * 核心断句分句渲染调度器。
   * 负责将展平后的 flatEvents 传递给断句流程，并启动 BilingualSubtitleManager 实例。
   *
   * @private
   * @param {object} param0 参数对象。
   * @param {string} param0.videoId 当前视频 ID。
   * @param {Array<object>} param0.flatEvents 展平清洗后的单词节点流。
   * @param {string} param0.fromLang 字幕源语言代码。
   * @param {number} param0.processingVersion 当前异步任务的版本号快照。
   * @param {AbortSignal} param0.signal 当前字幕处理生命周期的取消信号。
   * @returns {Promise<void>}
   */
  async #processEvents({
    videoId,
    flatEvents,
    fromLang,
    processingVersion,
    signal,
  }) {
    try {
      const effectiveSetting = this.#effectiveSetting(fromLang);
      if (
        !(await this.#prepareTerminology()) ||
        this.#isStaleProcessing(processingVersion)
      )
        return;
      if (this.#captionCacheContext) {
        const [segmentationSignature, translationSignature] = await Promise.all(
          [
            captionSegmentationSignature(effectiveSetting),
            captionTranslationSignature(effectiveSetting),
          ]
        ).catch(() => [null, null]);
        if (this.#isStaleProcessing(processingVersion)) return;
        const context = this.#captionCacheContext;
        if (context.segmentationSignature !== segmentationSignature) {
          this.#captionFinalCues.clear();
          context.complete = false;
          context.hasFallback = false;
        } else if (context.translationSignature !== translationSignature) {
          for (const cue of this.#captionFinalCues.values())
            cue.translation = "";
          context.complete = false;
        }
        this.#captionCacheContext = {
          ...context,
          segmentationSignature,
          translationSignature,
        };
        if (context.complete) {
          this.#appendProcessedSubtitles(
            [...this.#captionFinalCues.values()],
            100
          );
          this.#persistCaptionCache();
          return;
        }
      }
      const processingSetting = this.#hasRuntimeApiOverride
        ? {
            ...effectiveSetting,
            forceSubtitleRetranslate: true,
            isAsrTrack: this.#isAsrTrack,
          }
        : { ...effectiveSetting, isAsrTrack: this.#isAsrTrack };
      const [subtitles, progressed, aiChunkScheduler] = await eventsToSubtitles(
        {
          videoId,
          events: this.#events,
          flatEvents,
          fromLang,
          setting: processingSetting,
          processingVersion,
          isStaleProcessing: (version) => this.#isStaleProcessing(version),
          showNotification: (message, duration) =>
            this.#playerUi.showNotification(message, duration),
          i18n: this.#i18n,
          apiSubtitle,
          docInfo: this.#docInfo,
          builtinSegment,
          formatSubtitles: (events, lang) =>
            formatSubtitles(events, lang, {
              longSentenceThreshold: this.#setting.longSentenceThreshold,
            }),
          onAppendSubtitles: ({ subtitles, progressed }) => {
            if (!this.#isStaleProcessing(processingVersion))
              this.#appendProcessedSubtitles(subtitles, progressed, {
                incremental: true,
              });
          },
          onChunkComplete: (chunk) => {
            if (!this.#isStaleProcessing(processingVersion))
              this.#recordCaptionChunk(chunk);
          },
          getCurrentVideoId: () => this.#videoId,
          signal,
        }
      );
      if (this.#isStaleProcessing(processingVersion)) return;
      this.#aiChunkScheduler = aiChunkScheduler || null;
      if (this.#aiChunkScheduler && this.#videoEl) {
        // 首块完整返回后立即按当前播放点补一次调度，避免暂停或低频 timeupdate 时后续 chunk 不启动。
        this.#scheduleAiChunks(
          this.#videoEl.currentTime * 1000,
          this.#setting.preTrans ?? 90
        );
      }

      if (!subtitles?.length && !this.#subtitles.length) {
        logger
          .child("subtitle")
          .debug("Youtube Provider: events to subtitles got empty", videoId);
        return;
      }

      if (videoId !== this.#videoId) {
        logger
          .child("subtitle")
          .debug("Youtube Provider: videoId changed!", videoId, this.#videoId);
        return;
      }

      this.#appendProcessedSubtitles(subtitles, progressed);
      if (!aiChunkScheduler)
        this.#recordCaptionChunk({
          subtitles,
          progressed,
          start: 0,
          end: Infinity,
        });
    } catch (error) {
      if (error?.name === "AbortError") return;
      this.#translationError = true;
      this.#playerUi.updateMenuProps();
      logger
        .child("subtitle")
        .warn("Youtube Provider: subtitle processing failed");
      this.#playerUi.notifyOnce(
        "translation-error",
        this.#i18n("subtitle_load_failed"),
        true
      );
    }
  }

  #ensureCaptionContext(processingVersion) {
    if (this.#captionContextEnriched) return Promise.resolve();
    if (!this.#captionContextPromise) {
      this.#captionContextPromise = this.#enrichDocInfoWithAI(
        this.#flatEvents,
        processingVersion
      );
    }
    return this.#captionContextPromise;
  }

  async #getAsrContext(signal) {
    const createAbortError = () =>
      signal?.reason || new DOMException("Cancelled", "AbortError");
    const raceWithAbort = (promise) => {
      if (!signal) return promise;
      if (signal.aborted) return Promise.reject(createAbortError());
      return new Promise((resolve, reject) => {
        const onAbort = () => reject(createAbortError());
        signal.addEventListener("abort", onAbort, { once: true });
        Promise.resolve(promise).then(
          (value) => {
            signal.removeEventListener("abort", onAbort);
            resolve(value);
          },
          (err) => {
            signal.removeEventListener("abort", onAbort);
            reject(err);
          }
        );
      });
    };

    const videoId = this.#videoId;
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (!videoId || this.#disposed) {
      return { basePrompt: "", summary: "" };
    }
    if (!this.#docInfo || !Object.keys(this.#docInfo).length) {
      this.#docInfo = getDocInfo();
    }
    const { aiContextSlug } = this.#setting;
    const hasAiContext = Boolean(aiContextSlug && aiContextSlug !== "-");
    if (hasAiContext && !this.#captionContextEnriched) {
      if (this.#captionContextPromise) {
        await raceWithAbort(this.#captionContextPromise.catch(() => {}));
      } else {
        let flatEvents =
          this.#flatEvents.length > 0
            ? this.#flatEvents
            : this.#nativeCaptionSnapshot?.videoId === videoId &&
                this.#nativeCaptionSnapshot.flatEvents?.length > 0
              ? this.#nativeCaptionSnapshot.flatEvents
              : null;
        if (!flatEvents && this.#acquirer && !signal?.aborted) {
          const onAbortAcquire = () => {
            this.#acquirer?.cancel();
          };
          signal?.addEventListener?.("abort", onAbortAcquire, { once: true });
          try {
            const acquired = await raceWithAbort(
              this.#acquirer.acquire(videoId)
            );
            if (
              !signal?.aborted &&
              !this.#disposed &&
              acquired?.videoId === videoId &&
              acquired?.events?.length
            ) {
              if (acquired.fullDescription && !this.#fullDescription) {
                this.#fullDescription = acquired.fullDescription;
              }
              flatEvents = prepareTimedTextEvents(acquired.events).flatEvents;
            }
          } catch (err) {
            if (signal?.aborted || err?.name === "AbortError") throw err;
            // No YouTube caption track available; fall back to title/description/terms.
          } finally {
            signal?.removeEventListener?.("abort", onAbortAcquire);
          }
        }
        if (
          flatEvents?.length &&
          !signal?.aborted &&
          !this.#disposed &&
          videoId === this.#videoId
        ) {
          if (!this.#captionContextPromise) {
            const processingVersion = this.#processingVersion;
            this.#captionContextPromise = this.#enrichDocInfoWithAI(
              flatEvents,
              processingVersion
            );
          }
          await raceWithAbort(this.#captionContextPromise.catch(() => {}));
        }
      }
    }
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (this.#disposed || videoId !== this.#videoId) {
      return { basePrompt: "", summary: "" };
    }
    const parts = [];
    const title = (this.#docInfo?.title || document.title || "").trim();
    if (title) parts.push(`Title: ${title}`);
    // 仅在真正通过 AI 完成智能上下文增强后才返回 summary；
    // 无原生字幕视频下 docInfo.summary 仅为 DOM 兜底简介，不能传给 textProcessor.setContextSummary 误跳过 ASR 总结。
    const summary =
      hasAiContext &&
      this.#captionContextEnriched &&
      typeof this.#docInfo?.summary === "string"
        ? this.#docInfo.summary.trim()
        : "";
    if (summary) {
      parts.push(`Context:\n${summary}`);
    } else {
      const desc = (
        this.#fullDescription ||
        this.#docInfo?.description ||
        ""
      ).trim();
      if (desc) parts.push(`Description: ${desc.slice(0, 2000)}`);
    }
    const terms = [];
    const tables = this.#setting.terminologyTables;
    if (tables && typeof tables === "object") {
      const seen = new Set();
      let totalChars = 0;
      const MAX_TERMS = 100;
      const MAX_TERM_CHARS = 1000;
      const addTerm = (rawTerm) => {
        const term = String(rawTerm || "").trim();
        if (!term || seen.has(term)) return false;
        const nextChars = totalChars + term.length + (terms.length ? 2 : 0);
        if (terms.length >= MAX_TERMS || nextChars > MAX_TERM_CHARS) {
          return true;
        }
        seen.add(term);
        terms.push(term);
        totalChars = nextChars;
        return false;
      };
      const tableList = Array.isArray(tables) ? tables : Object.values(tables);
      outer: for (const table of tableList) {
        if (!table || typeof table !== "object") continue;
        // 真实术语表快照结构：{ id, name, terms: string, aiTerms: string, normalMatchMode }
        if (typeof table.terms === "string" && table.terms.trim()) {
          const parsed = parseTerms(table.terms, { fullDiagnostics: false });
          for (const entry of parsed.originalOrder || parsed.terms || []) {
            if (addTerm(entry?.key)) break outer;
          }
        }
        if (typeof table.aiTerms === "string" && table.aiTerms.trim()) {
          for (const src of Object.keys(parseAITerms(table.aiTerms))) {
            if (addTerm(src)) break outer;
          }
        }
        // 兼容旧测试或数组/entries 形态
        const entries = Array.isArray(table)
          ? table
          : Array.isArray(table?.entries)
            ? table.entries
            : [];
        for (const entry of entries) {
          const term = entry?.source ?? entry?.src ?? entry?.term ?? "";
          if (addTerm(term)) break outer;
        }
      }
    }
    if (terms.length) {
      parts.push(`Terms: ${terms.join(", ")}`);
    }
    return {
      basePrompt: parts.join("\n").trim(),
      summary,
    };
  }

  // Only finalized source chunks and successful translations enter this map.
  #recordCaptionChunk({
    subtitles,
    progressed,
    start,
    end,
    isFallback = false,
    fallback = false,
  }) {
    if (!this.#captionCacheContext) return;
    if (isFallback || fallback) {
      // 任意分块降级为规则断句时，禁止在 AI segmentationSignature 下把缓存标记为完整，
      // 以便短暂故障恢复后重新打开视频仍可重新触发 AI 断句。
      this.#captionCacheContext.hasFallback = true;
    }
    const previous = new Map(this.#captionFinalCues);
    const rendered = new Map(
      this.#subtitles.map((cue) => [captionCueKey(cue), cue])
    );
    for (const [key, cue] of this.#captionFinalCues) {
      if (cue.start < end && cue.end > start)
        this.#captionFinalCues.delete(key);
    }
    for (const cue of subtitles || []) {
      const key = captionCueKey(cue);
      const current = rendered.get(key);
      const translation =
        previous.get(key)?.translation ||
        current?._finalTranslation ||
        (!cue._isDraftTranslation ? cue.translation : "") ||
        "";
      this.#captionFinalCues.set(key, {
        start: cue.start,
        end: cue.end,
        text: cue.text,
        translation,
      });
    }
    // Remove superseded structure, retaining identical cues with in-flight translations.
    const finalKeys = new Set((subtitles || []).map(captionCueKey));
    for (let i = this.#subtitles.length - 1; i >= 0; i--) {
      if (
        this.#subtitles[i].start < end &&
        this.#subtitles[i].end > start &&
        !finalKeys.has(captionCueKey(this.#subtitles[i]))
      )
        this.#subtitles.splice(i, 1);
    }
    this.#captionCacheContext.complete =
      progressed === 100 && !this.#captionCacheContext.hasFallback;
    this.#appendProcessedSubtitles(
      (subtitles || []).map((cue) => ({
        ...cue,
        translation:
          this.#captionFinalCues.get(captionCueKey(cue))?.translation ||
          cue.translation ||
          "",
      })),
      progressed
    );
    this.#persistCaptionCache();
  }

  #persistCaptionCache(immediate = false) {
    if (window.location.pathname.startsWith("/shorts/")) return;
    const context = this.#captionCacheContext;
    if (
      !context ||
      context.videoId !== this.#videoId ||
      context.generation === null ||
      !context.segmentationSignature ||
      !context.translationSignature ||
      this.#disposed ||
      (this.#setting.captionCacheLimit ?? 100) === 0
    )
      return;
    const write = () => {
      this.#captionCacheTimer = null;
      if (window.location.pathname.startsWith("/shorts/")) return;
      const latest = this.#captionCacheContext;
      if (
        !latest ||
        latest.videoId !== this.#videoId ||
        this.#disposed ||
        (this.#setting.captionCacheLimit ?? 100) === 0
      )
        return;
      const {
        generation,
        segmentationSignature,
        translationSignature,
        complete,
        ...rest
      } = latest;
      const entry = { ...rest };
      delete entry.hasFallback;
      if (this.#captionFinalCues.size)
        entry.bilingual = {
          segmentationSignature,
          translationSignature,
          complete,
          toLang: this.#resolveTargetLang(),
          cues: [...this.#captionFinalCues.values()].sort(
            (a, b) => a.start - b.start
          ),
        };
      void captionCacheRequest("put", { entry, generation }).catch(() => {});
    };
    if (immediate) {
      clearTimeout(this.#captionCacheTimer);
      write();
    } else if (!this.#captionCacheTimer)
      this.#captionCacheTimer = setTimeout(write, 1000);
  }

  /**
   * 按时间轴合并已经处理出的字幕句子，并同步进度。
   *
   * @private
   * @param {Array<object>} subtitles 新返回的字幕条目。
   * @param {number} progressed 后台处理进度百分比。
   * @param {boolean} incremental Whether the cues came from an incremental callback.
   * @returns {Array<object>} Cues added or updated, in input order.
   */
  #upsertProcessedSubtitles(subtitles, progressed, incremental) {
    if (!subtitles?.length) {
      this.#progressed = progressed;
      return [];
    }

    if (!this.#subtitles.length) this.#canAppendByStart = true;
    if (incremental && this.#canAppendByStart && subtitles.length === 1) {
      const cue = subtitles[0];
      const last = this.#subtitles.at(-1);
      // A strictly later start rules out any existing start:end key.
      if (Number.isFinite(cue.start) && (!last || cue.start > last.start)) {
        this.#subtitles.push(cue);
        this.#progressed = progressed;
        return subtitles;
      }
    }

    const existed = new Map(
      this.#subtitles.map((sub, index) => [`${sub.start}:${sub.end}`, index])
    );
    const changed = [];

    for (const subtitle of subtitles) {
      // A non-finite start can leave even the finite cues out of order after
      // sorting. Use the full index until this timeline is cleared.
      if (!Number.isFinite(subtitle.start)) this.#canAppendByStart = false;
      const key = `${subtitle.start}:${subtitle.end}`;
      const index = existed.get(key);
      if (index !== undefined) {
        // Keep the same cue object while its translation request is in flight.
        if (this.#subtitles[index].text === subtitle.text)
          Object.assign(this.#subtitles[index], subtitle);
        else this.#subtitles[index] = subtitle;
        changed.push(this.#subtitles[index]);
      } else {
        existed.set(key, this.#subtitles.length);
        this.#subtitles.push(subtitle);
        changed.push(subtitle);
      }
    }

    this.#subtitles.sort((a, b) => a.start - b.start);
    this.#progressed = progressed;
    return changed;
  }

  /**
   * 合并后台 AI 分块返回的字幕，并同步增量渲染到播放器与字幕列表。
   *
   * @private
   * @param {Array<object>} subtitles 当前分块生成的字幕条目。
   * @param {number} progressed 后台处理进度百分比。
   * @param {object} [options] Only incremental callbacks may bypass the full merge.
   * @param {boolean} [options.incremental=false]
   * @returns {void}
   */
  #appendProcessedSubtitles(
    subtitles,
    progressed,
    { incremental = false } = {}
  ) {
    if (!this.#asr?.active)
      subtitles = subtitles?.map((cue) => {
        const translation = this.#captionFinalCues.get(
          captionCueKey(cue)
        )?.translation;
        return translation
          ? { ...cue, translation, _isDraftTranslation: false }
          : cue;
      });
    const managedSubtitles = this.#upsertProcessedSubtitles(
      subtitles,
      progressed,
      incremental
    );

    if (!this.#managerInstance && this.#subtitles.length) {
      // 首个流式句子到达时立即启动字幕管理器，不再等待整个 AI chunk 返回。
      this.#startManager();
    }

    this.#managerInstance?.appendSubtitles(managedSubtitles);
    this.#subtitleListManager?.setBilingualSubtitles(
      this.#subtitles,
      this.#progressed
    );
    this.#managerInstance?.repairChunkTranslations(managedSubtitles);
  }

  /**
   * 当用户更改了断句设置或主动切换翻译服务时，重新处理并渲染现有字幕。
   *
   * @private
   * @param {object} [options] 重处理选项。
   * @param {string|null} [options.previousApiSlug=null] 切换前的翻译服务标识。
   * @returns {void}
   */
  #reProcessEvents({ previousApiSlug = null } = {}) {
    if (!this.#setting.autoTranslate) return;

    this.#progressed = 0;
    this.#subtitles = [];

    const videoId = this.#videoId;
    const flatEvents = this.#flatEvents;
    const fromLang = this.#fromLang;
    if (!videoId || !flatEvents.length) {
      return;
    }

    this.#playerUi.showNotification(this.#i18n("starting_reprocess_events"));

    const processingVersion = (this.#processingVersion += 1);
    this.#processingId = null;
    this.#subtitleAbortController?.abort();
    this.#subtitleAbortController = new AbortController();
    this.#aiChunkScheduler = null;
    this.#destroyManager();
    if (previousApiSlug && previousApiSlug !== this.#setting.apiSlug) {
      clearMsgHistory(previousApiSlug);
    }
    clearMsgHistory(this.#setting.apiSlug);

    this.#captionContextPromise = null;
    this.#processEvents({
      videoId,
      flatEvents,
      fromLang,
      processingVersion,
      signal: this.#subtitleAbortController.signal,
    });
  }

  #abortContextController() {
    this.#contextAbortController?.abort();
    this.#contextAbortController = null;
  }

  #shouldCombineContextAndVideoSummary(contextApiSetting) {
    const {
      combineContextAndVideoSummary = false,
      aiContextSlug,
      summaryApiSlug,
    } = this.#setting;
    return Boolean(
      combineContextAndVideoSummary &&
        aiContextSlug &&
        aiContextSlug !== "-" &&
        summaryApiSlug &&
        summaryApiSlug !== "-" &&
        aiContextSlug === summaryApiSlug &&
        supportsCombinedContextSummaryStream(contextApiSetting)
    );
  }

  /**
   * 异步调用 AI 总结 API，提取视频的专有名词、主要大意及语境背景。
   * 提取的信息会保存在 docInfo.summary 中，为之后的翻译步骤提供上下文提示。
   * 开启合并单次请求时，会在同一次流式调用中同时生成并缓存侧栏视频总结。
   *
   * @private
   * @param {Array<object>} flatEvents 展平后的原始字幕单词节点流。
   * @param {number} processingVersion 当前异步生命周期版本号。
   * @returns {Promise<void>}
   */
  async #enrichDocInfoWithAI(flatEvents, processingVersion) {
    const {
      aiContextSlug,
      summaryApiSlug,
      summaryPromptSlug = "default_video_summary",
      transApis = [],
      prompts = [],
      to,
    } = this.#setting;

    if (!aiContextSlug || aiContextSlug === "-") return;
    if (this.#disposed) return;

    const contextApiSetting = transApis?.find(
      (api) => api.apiSlug === aiContextSlug
    );
    if (!contextApiSetting) return;
    if (
      !API_SPE_TYPES.ai.has(contextApiSetting.apiType) &&
      !supportsApiCapability(contextApiSetting, "summarize")
    )
      return;

    const fullTranscript = flatEvents
      .map((e) => e.text)
      .filter(Boolean)
      .join(" ");

    if (fullTranscript.length < 200) return;

    // 超长视频上下文会抽样截断，跳过合并以避免把抽样版总结当成完整原稿缓存给侧栏。
    const isSampled = fullTranscript.length > AI_CONTEXT_TRANSCRIPT_MAX_LENGTH;
    const combineSummary =
      !isSampled &&
      this.#shouldCombineContextAndVideoSummary(contextApiSetting);
    const transcript = sampleTranscriptForContext(fullTranscript);

    const videoId = this.#videoId;
    if (!this.#docInfo || !Object.keys(this.#docInfo).length) {
      this.#docInfo = getDocInfo();
    }
    const docInfo = this.#docInfo;
    if (!this.#contextAbortController) {
      this.#contextAbortController = new AbortController();
    }
    const contextSignal = this.#contextAbortController.signal;
    const title = docInfo.title || document.title;
    const description = this.#fullDescription || docInfo.description || "";

    try {
      this.#playerUi.showNotification(this.#i18n("ai_context_analyzing"));

      let summary = "";
      if (combineSummary) {
        const videoSummaryApiSetting =
          transApis.find((api) => api.apiSlug === summaryApiSlug) ||
          contextApiSetting;
        const summaryPrompt =
          prompts.find((p) => p.slug === summaryPromptSlug) ||
          DEFAULT_SUMMARY_PROMPT;
        let resolveContextReady;
        const contextReadyPromise = new Promise((resolve) => {
          resolveContextReady = resolve;
        });
        const applyContext = (ctx) => {
          if (
            ctx &&
            videoId === this.#videoId &&
            !this.#disposed &&
            !contextSignal.aborted
          ) {
            docInfo.summary = ctx;
            this.#captionContextEnriched = true;
          }
          resolveContextReady(ctx || "");
        };
        const combinedPromise = apiSummarizeContextAndVideo({
          videoId,
          title,
          description,
          transcript,
          summaryTranscript: fullTranscript,
          apiSetting: contextApiSetting,
          videoSummaryApiSetting,
          summaryPrompt,
          // 复用解析后的有效目标语言，确保 toLang2 自动互译时合并总结与侧栏缓存键一致。
          to: this.#resolveTargetLang() || to || "zh-CN",
          signal: contextSignal,
          onContextReady: (ctx) => {
            // 流式收到完整 </context> 后立即放行翻译，不再等待后面的 <summary> 生成完毕。
            applyContext(ctx);
          },
        });
        void combinedPromise
          .then((combined) => {
            applyContext(combined?.context || "");
          })
          .catch((err) => {
            resolveContextReady("");
            if (err?.name === "AbortError") return;
            logger
              .child("subtitle")
              .warn("Youtube Provider: AI context enrichment failed", err);
          });
        summary = await contextReadyPromise;
      } else {
        summary = await apiSummarizeContext({
          videoId,
          title,
          description,
          transcript,
          apiSetting: contextApiSetting,
          signal: contextSignal,
        });
      }

      if (
        summary &&
        videoId === this.#videoId &&
        !this.#disposed &&
        !contextSignal.aborted
      ) {
        if (!this.#docInfo) this.#docInfo = {};
        this.#docInfo.summary = summary;
        this.#captionContextEnriched = true;
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
      logger
        .child("subtitle")
        .warn("Youtube Provider: AI context enrichment failed", err);
    } finally {
      // 不能仅判断 docInfo.summary（DOM 简介可能已填充该字段），应以 AI 上下文是否真正完成为准。
      if (!this.#captionContextEnriched && videoId === this.#videoId) {
        this.#captionContextPromise = null;
      }
    }
  }

  /**
   * 当用户更改了 AI 上下文引擎配置时，清空当前大纲记忆，并带上新上下文重新处理字幕事件。
   *
   * @private
   * @returns {Promise<void>}
   */
  async #reProcessEventsWithContext() {
    if (!this.#setting.autoTranslate) return;

    this.#progressed = 0;
    this.#subtitles = [];

    const videoId = this.#videoId;
    const flatEvents = this.#flatEvents;
    if (!videoId || !flatEvents.length) return;

    const processingVersion = (this.#processingVersion += 1);
    this.#processingId = null;
    this.#subtitleAbortController?.abort();
    this.#subtitleAbortController = new AbortController();
    this.#abortContextController();
    this.#aiChunkScheduler = null;
    this.#destroyManager();
    clearMsgHistory(this.#setting.apiSlug);
    this.#docInfo = getDocInfo();
    this.#captionContextPromise = null;
    this.#captionContextEnriched = false;
    this.#contextAbortController?.abort();
    this.#contextAbortController = null;
    await this.#ensureCaptionContext(processingVersion);
    if (this.#isStaleProcessing(processingVersion)) return;
    this.#processEvents({
      videoId,
      flatEvents,
      fromLang: this.#fromLang,
      processingVersion,
      signal: this.#subtitleAbortController.signal,
    });
  }

  /**
   * 将播放器播放窗口转发给 AI chunk 懒调度器。
   *
   * @private
   * @param {number} currentTimeMs 播放器当前时间，单位毫秒。
   * @param {number} preTrans 复用字幕“提前翻译时长”的前瞻秒数。
   * @returns {void}
   */
  #scheduleAiChunks(currentTimeMs, preTrans) {
    this.#aiChunkScheduler?.scheduleUntil(currentTimeMs, preTrans);
  }

  /**
   * 实例化双语字幕渲染管理器，并在页面和侧边栏初始化显示。
   *
   * @private
   * @returns {void}
   */
  #startManager() {
    if (
      !this.#asr?.active &&
      (this.#ccBlocked || !this.#isYtSubtitleEnabled())
    ) {
      return;
    }

    if (this.#managerInstance) {
      return;
    }

    if (!this.#setting.autoTranslate) {
      return;
    }

    if (!this.#subtitles.length) return;

    const videoEl = this.#videoEl;
    if (!videoEl) {
      logger
        .child("subtitle")
        .debug("Youtube Provider: No video element found");
      return;
    }

    logger.child("subtitle").debug("Youtube Provider: Starting manager...");

    const processingVersion = this.#processingVersion;
    const toLang = this.#resolveTargetLang();
    this.#managerInstance = new BilingualSubtitleManager({
      videoEl,
      formattedSubtitles: this.#subtitles,
      setting: {
        ...this.#setting,
        toLang,
        managedTranslations: !!this.#asr?.active,
        ...(this.#asr?.active && {
          toLang: this.#asrState.translationLanguage || toLang,
        }),
        fromLang: this.#fromLang,
        getTranslationConfig: () => this.#getHoverTranslationConfig(),
        docInfo: this.#docInfo,
        i18n: this.#i18n,
        beforeTranslate: () => this.#ensureCaptionContext(processingVersion),
        onTranslationComplete: (cue) => {
          if (this.#asr?.active || this.#isStaleProcessing(processingVersion))
            return;
          const key = captionCueKey(cue);
          if (!this.#captionFinalCues.has(key)) return;
          this.#captionFinalCues.set(key, cue);
          this.#persistCaptionCache();
        },
        // 由渲染管理器按 timeupdate/seeked 上报播放窗口，provider 再决定是否触发后续 AI chunk。
        onTranslationError: () => {
          this.#translationError = true;
          this.#playerUi.updateMenuProps();
        },
        onSubtitleTimeWindow: ({ currentTimeMs, preTrans }) =>
          this.#scheduleAiChunks(currentTimeMs, preTrans),
      },
    });

    this.#ensureSubtitleList();
    this.#managerInstance.onSubtitleUpdate = (update) =>
      this.#subtitleListManager?.updateSingleSubtitle(update);

    this.#managerInstance.start();

    this.#playerUi.hideYtCaption();
  }

  #getHoverTranslationConfig() {
    // 复用解析后的有效目标语言（包含 toLang2 自动互译结果），避免悬停查词回退到未切换的 toLang。
    const resolvedToLang = this.#resolveTargetLang();
    const toLang = this.#asr?.active
      ? this.#asrState.translationLanguage || resolvedToLang
      : resolvedToLang;
    return buildHoverTranslationConfig({
      ...this.#setting,
      fromLang: this.#fromLang,
      toLang,
    });
  }

  #ensureSubtitleList() {
    const videoEl = this.#videoEl;
    if (!videoEl || this.#subtitleListManager || !this.#setting.autoTranslate)
      return;
    if (
      !(
        this.#subtitleListOverride ??
        isSubtitleModeEnabled(this.#setting.showList, this.#setting.enhanceMode)
      )
    )
      return;
    // 与 #suggestAsrTab 共用判定，避免轮询/DOM 变化触发的 #ensureSubtitleList 在 Shorts 无字幕时自动弹出悬浮面板。
    const canRecommendAsr =
      this.#acquisitionState.phase === "empty" && this.#canAutoRecommendAsr();
    // Only explicit opens may show an empty list before captions or an ASR recommendation.
    if (
      this.#subtitleListOverride !== true &&
      !this.#subtitles.length &&
      !canRecommendAsr
    )
      return;
    this.#subtitleListManager = new YouTubeSubtitleList(videoEl, this.#i18n, {
      asrActions: youtubeAsrSupported ? this.#asrActions() : null,
      retryCaptions: () =>
        this.#acquire({ enableCc: this.#ccBlocked, refresh: true }),
      onClose: () => {
        this.#subtitleListOverride = false;
        this.#subtitleListManager = null;
        this.#playerUi.updateMenuProps();
      },
      enableHoverLookup: isSubtitleModeEnabled(
        this.#setting.hoverLookupMode,
        this.#setting.enhanceMode
      ),
      autoFavWord: this.#setting.autoFavWord === true,
      hoverLookupCloseDelay: this.#setting.hoverLookupCloseDelay,
      getTranslationConfig: () => this.#getHoverTranslationConfig(),
      translatePhrase: (phrase, subtitleContext, options) =>
        this.#managerInstance?.translatePhrase?.(
          phrase,
          subtitleContext,
          options
        ) || "",
      getSummaryConfig: () => ({
        summaryApiSlug: this.#setting.summaryApiSlug,
        summaryPromptSlug: this.#setting.summaryPromptSlug,
        to: this.#resolveTargetLang() || this.#setting.to || "zh-CN",
        transApis: this.#setting.transApis || [],
        prompts: this.#setting.prompts || [],
      }),
      getVideoMetadata: () => ({
        videoId: this.#videoId,
        title: this.#docInfo?.title || document.title,
        description: this.#fullDescription || this.#docInfo?.description || "",
        transcript:
          this.#flatEvents
            ?.map((e) => e.text)
            .filter(Boolean)
            .join(" ") ||
          this.#subtitles
            ?.map((s) => s.text)
            .filter(Boolean)
            .join(" "),
      }),
    });
    this.#subtitleListManager.updateAsrState({
      ...this.#asrState,
      active: !!this.#asr?.active,
      available: !!this.#asr?.service(),
    });
    this.#subtitleListManager.initialize(
      this.#subtitles,
      this.#rawSubtitleEvents,
      this.#progressed
    );
    if (this.#asr?.active) {
      this.#subtitleListManager.updateAsrTasks({
        reset: true,
        tasks: this.#asr?.tasks?.snapshot() || [],
      });
    }

    this.#subtitleListManager.updateCaptionState?.(this.#acquisitionState);
    this.#subtitleListManager.turnOnAutoSub();
    this.#playerUi.updateMenuProps();
  }

  /**
   * 原生 CC 已关闭且不应继续翻译时，统一取消抓取/处理并销毁渲染器。
   *
   * @private
   * @returns {void}
   */
  #stopForDisabledCc() {
    this.#ccBlocked = true;
    this.#playerUi.resetTaskFeedback();
    this.#acquisitionVersion++;
    this.#acquirer?.cancel();
    this.#bridge?.clear();
    this.#processingVersion++;
    this.#processingId = null;
    this.#subtitleAbortController?.abort();
    this.#abortContextController();
    this.#aiChunkScheduler = null;
    this.#destroyManager();
    this.#acquisitionState = {
      ...this.#acquisitionState,
      phase: "cc_off",
      code: null,
      cooldownUntil: this.#captionCooldownUntil,
    };
  }

  /**
   * 销毁双语字幕管理器以及字幕侧边栏，恢复网页原生字幕展示状态。
   *
   * @private
   * @returns {void}
   */
  #destroyManager({ destroyList = false } = {}) {
    this.#playerUi.showYtCaption();

    if (this.#managerInstance) {
      this.#managerInstance.onSubtitleUpdate = null;
      this.#managerInstance.destroy();
      this.#managerInstance = null;
    }

    if (
      this.#subtitleListManager &&
      (destroyList ||
        !this.#setting.autoTranslate ||
        this.#ccBlocked ||
        !this.#subtitleListManager.asrActions)
    ) {
      this.#subtitleListManager.destroy();
      this.#subtitleListManager = null;
    }
  }
}

/**
 * YouTube 字幕模块的单例初始化入口。
 * 多次调用只会创建一个 provider，避免重复注册页面监听器和重复注入控制按钮。
 *
 * @param {object} setting 字幕模块运行配置。
 * @returns {Promise<void>}
 */
export const YouTubeInitializer = (() => {
  let initialized = false;

  return async (setting) => {
    if (initialized) {
      return;
    }
    initialized = true;

    logger
      .child("subtitle")
      .debug("Bilingual Subtitle Extension: Initializing...");
    const provider = new YouTubeCaptionProvider(setting);
    provider.initialize();
  };
})();
