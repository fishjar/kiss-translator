import { apiMicrosoftDict, apiTranslate } from "../apis/index.js";
import { normalizeHoverLookupCloseDelay } from "./modes";
import { logger } from "../libs/log.js";
import { trustedTypesHelper } from "../libs/trustedTypes.js";
import {
  createFavoriteButton,
  saveFavoriteWordIfMissing,
} from "./favoriteWords.js";
import {
  buildSubtitleExample,
  buildSubtitleSource,
  extractSubtitlePhrase,
  isIncompleteSubtitleTranslation,
  mergeVocabularyExamples,
  SUBTITLE_WORD_CHAR,
  SUBTITLE_WORD_INNER_JOINER,
} from "./vocabularyUtils.js";
import { normalizePhrase } from "../libs/utils.js";

// 短语查询未返回时自动关闭的等待上限：取关闭延迟设置的最大值 30 秒，足够覆盖较慢的大模型接口；
// 不沿用默认 120 秒的 HTTP 超时，避免请求卡死时视频长时间停在暂停状态
const PHRASE_LOOKUP_MAX_WAIT_MS = 30000;
// 关闭延迟为 0 时，等待后才显示的短语结果仍保留的可读时间
const PHRASE_RESULT_MIN_VISIBLE_MS = 2000;

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * 动态向网页 document.head 中注入生词 hover 及详情气泡弹窗所需的 CSS 样式
 */
export const addWordHoverStyles = () => {
  // 如果已经注入过该样式表，直接返回，避免重复创建
  if (document.getElementById("kiss-word-hover-styles")) return;

  const style = document.createElement("style");
  style.id = "kiss-word-hover-styles";
  style.textContent = `
    /* 鼠标 hover 的单词样式：呈现下划线，指示可点击查词 */
    .kiss-word-hover {
      cursor: pointer;
      text-decoration: underline;
      text-decoration-color: #4fc3f7;
      text-decoration-thickness: 2px;
    }

    /* 字幕上拖拽划选短语时的高亮样式 */
    .kiss-word-phrase-select {
      background: rgba(79, 195, 247, 0.35);
      border-radius: 3px;
    }

    /* 查词气泡弹窗主体样式 */
    .kiss-word-tooltip {
      position: fixed;
      user-select: text;
      -webkit-user-select: text;
      pointer-events: auto;
      background: rgba(0, 0, 0, 0.9);
      color: white;
      border-radius: 6px;
      padding: 12px;
      font-size: 14px;
      z-index: 2147483647;
      max-width: 300px;
      word-wrap: break-word;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
      backdrop-filter: blur(4px);
      border: 1px solid rgba(255, 255, 255, 0.1);
      font-family: Arial, sans-serif;
    }

    /* 气泡弹窗头部（包含单词名和关闭按钮） */
    .kiss-word-tooltip-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
      font-weight: bold;
      font-size: 16px;
      color: #4fc3f7;
    }

    /* 关闭气泡弹窗的 X 按钮 */
    .kiss-word-tooltip-close {
      background: none;
      border: none;
      color: #aaa;
      cursor: pointer;
      font-size: 18px;
      padding: 0;
      margin-left: 10px;
      width: 24px;
      height: 24px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .kiss-word-tooltip-close:hover {
      color: white;
      background: rgba(255, 255, 255, 0.1);
      border-radius: 50%;
    }

    /* 释义加载中状态文案 */
    .kiss-word-loading {
      color: #bbb;
      font-style: italic;
    }

    /* 单词词性释义行 */
    .kiss-word-definition {
      margin: 4px 0;
    }

    /* 词性前缀标记（如 n. / v. 等） */
    .kiss-word-pos {
      color: #4fc3f7;
      font-weight: bold;
    }

    /* 音标字符样式 */
    .kiss-word-phonetic {
      color: #bbb;
      font-style: italic;
      margin-right: 10px;
    }

    /* 例句包裹区 */
    .kiss-word-example {
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px solid #444;
    }

    .kiss-word-example-title {
      font-weight: bold;
      margin-bottom: 5px;
    }

    /* 例句英文正文 */
    .kiss-word-example-sentence {
      margin-bottom: 3px;
    }

    /* 例句中文翻译 */
    .kiss-word-example-translation {
      color: #bbb;
      font-style: italic;
    }

    .kiss-word-lang-badge {
      font-size: 11px;
      font-weight: 500;
      color: #bbb;
      margin-left: 6px;
      text-transform: uppercase;
    }

    .kiss-word-translation {
      font-size: 15px;
      line-height: 1.5;
      unicode-bidi: plaintext;
    }

    /* 无效划选短语时的轻量提示条 */
    .kiss-word-selection-hint {
      position: fixed;
      pointer-events: none;
      background: rgba(0, 0, 0, 0.88);
      color: #fff;
      border-radius: 6px;
      padding: 6px 10px;
      font-size: 12px;
      line-height: 1.4;
      z-index: 2147483647;
      max-width: 280px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
      border: 1px solid rgba(255, 255, 255, 0.12);
      font-family: Arial, sans-serif;
    }
  `;
  document.head.appendChild(style);
};

/**
 * 使用正则表达式，将字幕文本中的独立非 CJK 词元（保留词内撇号与 ZWNJ/ZWJ/中点）用 span 包裹，
 * 并对所有文本片段逐段 HTML 转义，防止 `</`、`<!--` 等字符丢失或产生注入风险。
 *
 * @param {string} text - 原文字幕字符串
 * @returns {string} 替换为带 span 标签的安全 HTML 字符串
 */
const WORD_SPAN_RE = new RegExp(
  `((?:${SUBTITLE_WORD_CHAR})+(?:${SUBTITLE_WORD_INNER_JOINER}(?:${SUBTITLE_WORD_CHAR})+)*)`,
  "gu"
);

export function wrapWordsWithSpans(text) {
  const input = String(text || "");
  WORD_SPAN_RE.lastIndex = 0;
  let result = "";
  let lastIndex = 0;
  let match;
  while ((match = WORD_SPAN_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(input.slice(lastIndex, match.index));
    }
    const escapedWord = escapeHtml(match[0]);
    result += `<span class="kiss-subtitle-word" data-word="${escapedWord}">${escapedWord}</span>`;
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < input.length) {
    result += escapeHtml(input.slice(lastIndex));
  }
  return result;
}

const isChineseLang = (lang) =>
  typeof lang === "string" && /^zh(?:-|$)/i.test(lang.trim());

export class WordTooltipController {
  constructor({
    getVideoContainer,
    getTimestamp,
    getTranslationConfig = null,
    getSubtitleContext = null,
    translatePhrase = null,
    autoFavWord = false,
    i18n = (key, defaultText = key) => defaultText,
    closeDelay = 2,
    onClose = () => {},
  }) {
    this.getVideoContainer = getVideoContainer;
    this.getTimestamp = getTimestamp;
    this.getTranslationConfig = getTranslationConfig;
    this.getSubtitleContext = getSubtitleContext;
    this.translatePhrase = translatePhrase;
    this.autoFavWord = autoFavWord;
    this.i18n = i18n;
    this.closeDelayMs = normalizeHoverLookupCloseDelay(closeDelay) * 1000;
    this.onClose = onClose;
    this.tooltipEl = null;
    this.openTimeout = null;
    this.closeTimeout = null;
    this.activeWordEl = null;
    this.currentWord = null;
    this.currentContextKey = null;
    this.currentLineRole = null;
    this.currentSubtitleContext = null;
    this.activeSourceEl = null;
    this.activeWordData = null;
    this.hintEl = null;
    this.hintTimeout = null;
    this.lookupAbortController = null;
    this.isPhraseLookup = false;
    this.inTooltip = false;
    this.isSelectingPhrase = false;
    this.destroyed = false;
    this.listeners = new AbortController();
    this.attachedSpans = new WeakSet();
    this.attachedRoots = new WeakSet();
    document.addEventListener(
      "fullscreenchange",
      () => {
        const host = document.fullscreenElement || document.body;
        if (this.isOpen) host.appendChild(this.tooltipEl);
        if (this.hintEl?.isConnected) host.appendChild(this.hintEl);
      },
      { signal: this.listeners.signal }
    );
  }

  get isOpen() {
    return !!this.tooltipEl?.isConnected;
  }

  get isPanelInteractionActive() {
    return this.isOpen && (this.inTooltip || this.closeTimeout !== null);
  }

  setPhraseSelecting(selecting) {
    this.isSelectingPhrase = Boolean(selecting);
    if (this.isSelectingPhrase) {
      this.#cancelTimers();
      this.activeWordEl?.classList.remove("kiss-word-hover");
      this.activeWordEl = null;
    }
  }

  attachSpanListeners(
    root,
    getTimestamp = this.getTimestamp,
    getSubtitleContext = this.getSubtitleContext
  ) {
    if (!root || this.destroyed) return;
    root.querySelectorAll(".kiss-subtitle-word").forEach((span) => {
      if (this.attachedSpans.has(span)) return;
      span.addEventListener(
        "pointerenter",
        (event) =>
          this.#handleWordHover(event, getTimestamp, getSubtitleContext),
        { signal: this.listeners.signal }
      );
      span.addEventListener(
        "pointerleave",
        (event) => this.#handleWordHoverOut(event),
        { signal: this.listeners.signal }
      );
      this.attachedSpans.add(span);
    });

    if (!this.attachedRoots.has(root)) {
      root.addEventListener(
        "mouseup",
        () =>
          this.#handleSelectionLookup(root, getTimestamp, getSubtitleContext),
        { signal: this.listeners.signal }
      );
      this.attachedRoots.add(root);
    }
  }

  #hideSelectionHint() {
    clearTimeout(this.hintTimeout);
    this.hintTimeout = null;
    this.hintEl?.remove();
    this.hintEl = null;
  }

  showSelectionHint(message, { sourceEl = null, duration = 2000 } = {}) {
    if (this.destroyed || !message) return;
    this.#hideSelectionHint();
    const hint = document.createElement("div");
    hint.className = "kiss-word-selection-hint";
    hint.setAttribute("role", "status");
    hint.setAttribute("aria-live", "polite");
    hint.textContent = message;
    this.hintEl = hint;
    (document.fullscreenElement || document.body).appendChild(hint);
    this.#positionFloatingEl(hint, sourceEl);
    this.hintTimeout = setTimeout(() => {
      if (this.hintEl === hint) this.#hideSelectionHint();
    }, duration);
  }

  lookupPhrase(
    rawPhrase,
    {
      timestamp = 0,
      subtitleContext = null,
      sourceEl = null,
      lineRole = null,
      showInvalidHint = false,
    } = {}
  ) {
    if (this.destroyed) return false;
    const phrase = extractSubtitlePhrase(rawPhrase);
    if (!phrase) {
      if (showInvalidHint) {
        this.showSelectionHint(
          this.i18n(
            "subtitle_phrase_invalid_hint",
            "Select a phrase of 2–8 words without punctuation or digits, or a hyphenated word."
          ),
          { sourceEl }
        );
      }
      return false;
    }
    this.#cancelTimers();
    this.activeWordEl?.classList.remove("kiss-word-hover");
    this.activeWordEl = null;
    void this.showWordTooltip(phrase, {
      timestamp,
      subtitleContext,
      isPhrase: true,
      sourceEl,
      lineRole,
    });
    return true;
  }

  destroy() {
    this.destroyed = true;
    this.listeners.abort();
    this.#hideSelectionHint();
    this.clearHoverState();
  }

  #cancelTimers() {
    clearTimeout(this.openTimeout);
    clearTimeout(this.closeTimeout);
    this.openTimeout = this.closeTimeout = null;
  }

  clearHoverState() {
    this.activeWordEl?.classList.remove("kiss-word-hover");
    this.activeWordEl = null;
    this.hideWordTooltip();
  }

  #handleSelectionLookup(root, getTimestamp, getSubtitleContext) {
    if (this.destroyed || typeof window.getSelection !== "function") return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;
    const { anchorNode, focusNode } = selection;
    if (
      !(anchorNode instanceof Node) ||
      !(focusNode instanceof Node) ||
      !root.contains(anchorNode) ||
      !root.contains(focusNode)
    ) {
      return;
    }

    const rawText = selection.toString();
    const phrase = extractSubtitlePhrase(rawText);
    const anchorEl =
      anchorNode instanceof Element ? anchorNode : anchorNode.parentElement;
    const sourceEl = anchorEl?.closest?.(".kiss-subtitle-word") || anchorEl;
    const lineRole =
      (sourceEl || root).closest?.("[data-kiss-line]")?.dataset.kissLine ||
      null;
    if (!phrase) {
      if (normalizePhrase(rawText).includes(" ")) {
        this.showSelectionHint(
          this.i18n(
            "subtitle_phrase_invalid_hint",
            "Select a phrase of 2–8 words without punctuation or digits, or a hyphenated word."
          ),
          { sourceEl }
        );
      }
      return;
    }

    const subtitleContext = getSubtitleContext?.() ?? null;
    const timestamp = getTimestamp?.() ?? subtitleContext?.start ?? 0;
    this.lookupPhrase(phrase, {
      timestamp,
      subtitleContext,
      sourceEl,
      lineRole,
    });
  }

  /**
   * 构造当前查词对应的字幕上下文键，用于判断是否可复用已打开气泡。
   * 刻意排除译文（translation），使流式译文更新时仅原地刷新例句而不反复重建或重查；
   * 仍保留 lineRole、start、text 与 url，确保跨字幕行或切换原文/译文行时重新查词。
   */
  #buildContextKey(subtitleContext, lineRole) {
    const role = lineRole || "";
    if (!subtitleContext || typeof subtitleContext !== "object") {
      return role;
    }
    return JSON.stringify([
      role,
      subtitleContext.start ?? null,
      subtitleContext.text || "",
      subtitleContext.url || "",
    ]);
  }

  /**
   * 当前气泡仍对应同一条字幕行时，原地更新例句译文而不重新请求或重建气泡 DOM。
   */
  updateActiveSubtitleContext(
    subtitleContext,
    lineRole = this.currentLineRole
  ) {
    if (
      this.destroyed ||
      !this.isOpen ||
      !subtitleContext ||
      typeof subtitleContext !== "object"
    ) {
      return;
    }
    if (
      this.#buildContextKey(subtitleContext, lineRole) !==
      this.currentContextKey
    ) {
      return;
    }
    this.currentSubtitleContext = { ...subtitleContext };
    const displayExample = buildSubtitleExample(subtitleContext);
    if (
      this.activeWordData &&
      !isIncompleteSubtitleTranslation(subtitleContext) &&
      displayExample?.chs
    ) {
      this.activeWordData.examples = mergeVocabularyExamples(
        [displayExample],
        this.activeWordData.examples
      );
    }

    const exampleEl = this.tooltipEl?.querySelector(
      '[data-kiss-subtitle-example="true"]'
    );
    if (!exampleEl) return;
    let translationEl = exampleEl.querySelector(
      ".kiss-word-example-translation"
    );
    if (displayExample?.chs) {
      if (!translationEl) {
        translationEl = document.createElement("div");
        translationEl.className = "kiss-word-example-translation";
        translationEl.dir = "auto";
        exampleEl.appendChild(translationEl);
      }
      translationEl.textContent = displayExample.chs;
    } else if (translationEl) {
      translationEl.remove();
    }
  }

  #handleWordHover(event, getTimestamp, getSubtitleContext) {
    if (this.isSelectingPhrase || (event.buttons && event.buttons & 1)) {
      return;
    }
    const target = event.currentTarget;
    this.#cancelTimers();
    this.activeWordEl?.classList.remove("kiss-word-hover");
    target.classList.add("kiss-word-hover");
    this.activeWordEl = target;
    const lineRole =
      target.closest?.("[data-kiss-line]")?.dataset.kissLine || null;
    // 在 pointerenter 时刻即固化字幕快照，防止 300ms 等待期内字幕切换导致错绑例句与时间戳
    const rawContext = getSubtitleContext?.() ?? null;
    const snapshotContext = rawContext ? { ...rawContext } : null;
    const snapshotTimestamp = getTimestamp?.() ?? snapshotContext?.start ?? 0;
    const hoverContextKey = this.#buildContextKey(snapshotContext, lineRole);
    if (
      this.isOpen &&
      this.currentWord === target.dataset.word &&
      this.currentContextKey === hoverContextKey
    ) {
      this.updateActiveSubtitleContext(snapshotContext, lineRole);
      return;
    }
    this.openTimeout = setTimeout(() => {
      this.openTimeout = null;
      const latestContext = getSubtitleContext?.() ?? null;
      const resolvedContext =
        latestContext &&
        this.#buildContextKey(latestContext, lineRole) === hoverContextKey
          ? { ...latestContext }
          : snapshotContext;
      void this.showWordTooltip(target.dataset.word, {
        timestamp: snapshotTimestamp,
        subtitleContext: resolvedContext,
        sourceEl: target,
        lineRole,
      });
    }, 300);
  }

  // 在指针已不在单词/字幕框或气泡内时按延时安排关闭；
  // fallbackDelayMs 仅用于 closeDelayMs 为 0 且刚弹出短语气泡时，避免松手瞬间同步关闭。
  // 短语查询未完成时只按等待上限计时，结果显示后由 showWordTooltip 换成正常的关闭延时
  scheduleClose(relatedTarget = null, { fallbackDelayMs = 0 } = {}) {
    if (
      this.destroyed ||
      !this.isOpen ||
      this.inTooltip ||
      (relatedTarget instanceof Node && this.tooltipEl?.contains(relatedTarget))
    ) {
      return;
    }
    const isPhrasePending =
      this.isPhraseLookup && this.lookupAbortController !== null;
    const delayMs = isPhrasePending
      ? PHRASE_LOOKUP_MAX_WAIT_MS
      : this.closeDelayMs || fallbackDelayMs;
    if (delayMs === 0) {
      this.hideWordTooltip(relatedTarget);
      return;
    }
    if (this.closeTimeout !== null) return;
    this.closeTimeout = setTimeout(() => {
      this.closeTimeout = null;
      this.hideWordTooltip();
    }, delayMs);
  }

  #handleWordHoverOut(event) {
    const target = event.currentTarget;
    target.classList.remove("kiss-word-hover");
    if (this.activeWordEl === target) this.activeWordEl = null;
    this.#cancelTimers();
    this.scheduleClose(event.relatedTarget);
  }

  async #resolveFallbackPhraseDefinition(word, subtitleContext, signal) {
    if (typeof this.translatePhrase !== "function" || signal?.aborted) {
      return "";
    }
    try {
      const translated = await this.translatePhrase(word, subtitleContext, {
        signal,
      });
      if (signal?.aborted) return "";
      return typeof translated === "string" ? translated.trim() : "";
    } catch (err) {
      // 查词气泡关闭或切换新词触发的主动中止属于正常流程，静默返回不打告警日志
      if (signal?.aborted || err?.name === "AbortError") return "";
      logger
        .child("subtitle")
        .warn("Phrase translation fallback failed:", word, err);
      return "";
    }
  }

  async showWordTooltip(
    word,
    {
      timestamp = 0,
      subtitleContext = null,
      isPhrase = false,
      sourceEl = null,
      lineRole = null,
    } = {}
  ) {
    if (this.destroyed) return;
    this.#hideSelectionHint();
    this.#cancelTimers();
    this.lookupAbortController?.abort();
    const lookupController = new AbortController();
    this.lookupAbortController = lookupController;
    this.isPhraseLookup = isPhrase;
    this.tooltipEl?.remove();
    this.inTooltip = false;
    this.currentWord = word;
    this.currentLineRole = lineRole;
    this.currentSubtitleContext = subtitleContext
      ? { ...subtitleContext }
      : null;
    this.currentContextKey = this.#buildContextKey(subtitleContext, lineRole);
    this.activeSourceEl = sourceEl;
    this.activeWordData = null;
    this.tooltipEl = document.createElement("div");
    const tooltip = this.tooltipEl;
    const current = () =>
      !this.destroyed && this.tooltipEl === tooltip && tooltip.isConnected;
    tooltip.addEventListener(
      "pointerenter",
      () => {
        this.inTooltip = true;
        clearTimeout(this.closeTimeout);
        this.closeTimeout = null;
      },
      { signal: this.listeners.signal }
    );
    tooltip.addEventListener(
      "pointerleave",
      (event) => this.hideWordTooltip(event.relatedTarget),
      { signal: this.listeners.signal }
    );
    tooltip.addEventListener(
      "click",
      (event) => {
        if (event.target.closest(".kiss-word-tooltip-close")) {
          event.stopPropagation();
          this.hideWordTooltip();
        }
      },
      { signal: this.listeners.signal }
    );
    this.tooltipEl.className = "kiss-word-tooltip";
    {
      const header = document.createElement("div");
      header.className = "kiss-word-tooltip-header";
      const title = document.createElement("span");
      title.dir = "auto";
      title.textContent = word;
      const closeBtn = document.createElement("button");
      closeBtn.className = "kiss-word-tooltip-close";
      closeBtn.type = "button";
      closeBtn.textContent = "×";
      header.appendChild(title);
      header.appendChild(closeBtn);
      const loading = document.createElement("div");
      loading.className = "kiss-word-loading";
      loading.textContent = "Looking up...";
      this.tooltipEl.replaceChildren(header, loading);
    }

    this.tooltipEl.style.maxWidth = "300px";
    this.tooltipEl.style.maxHeight = "400px";
    this.tooltipEl.style.overflow = "auto";
    (document.fullscreenElement || document.body).appendChild(this.tooltipEl);
    this.#positionTooltip(sourceEl);

    const getSubtitleMeta = () => {
      const effectiveContext = this.currentSubtitleContext || subtitleContext;
      return {
        displaySubtitleExample: buildSubtitleExample(effectiveContext),
        persistableSubtitleExample: buildSubtitleExample(effectiveContext, {
          omitIncompleteTranslation: true,
        }),
        source: buildSubtitleSource(effectiveContext),
      };
    };
    let hasNonChineseTarget = false;

    try {
      const transConfig = this.getTranslationConfig?.();
      hasNonChineseTarget = Boolean(
        transConfig?.toLang && !isChineseLang(transConfig.toLang)
      );

      if (hasNonChineseTarget) {
        if (!transConfig.apiSetting) {
          const { displaySubtitleExample, persistableSubtitleExample, source } =
            getSubtitleMeta();
          const wordData = {
            timestamp,
            phonetic: "",
            definition: "",
            examples: persistableSubtitleExample
              ? [persistableSubtitleExample]
              : [],
            ...(source ? { source } : {}),
          };
          this.activeWordData = wordData;
          this.#renderTranslationResult(
            word,
            "",
            transConfig.fromLang,
            transConfig.toLang,
            wordData,
            "Translation service unavailable",
            { subtitleExample: displaySubtitleExample }
          );
          return;
        }

        const knownFromLang =
          transConfig.fromLang && transConfig.fromLang !== "auto"
            ? transConfig.fromLang
            : "";
        const isFromTranslation = lineRole === "translation";

        if (isFromTranslation && !knownFromLang) {
          const { displaySubtitleExample, persistableSubtitleExample, source } =
            getSubtitleMeta();
          const wordData = {
            timestamp,
            phonetic: "",
            definition: "",
            examples: persistableSubtitleExample
              ? [persistableSubtitleExample]
              : [],
            ...(source ? { source } : {}),
          };
          this.activeWordData = wordData;
          this.#renderTranslationResult(
            word,
            "",
            "auto",
            transConfig.toLang,
            wordData,
            "Source language unavailable for reverse lookup",
            { subtitleExample: displaySubtitleExample }
          );
          return;
        }

        const effectiveFrom = isFromTranslation
          ? transConfig.toLang
          : knownFromLang || "auto";
        const effectiveTo = isFromTranslation
          ? knownFromLang
          : transConfig.toLang;

        const res = await apiTranslate({
          text: word,
          fromLang: effectiveFrom,
          toLang: effectiveTo,
          apiSetting: transConfig.apiSetting,
          useCache: true,
          translateVariants: transConfig.translateVariants ?? true,
          signal: lookupController.signal,
        });
        if (!current()) return;

        const translated = res?.trText?.trim() || "";
        const { displaySubtitleExample, persistableSubtitleExample, source } =
          getSubtitleMeta();
        const wordData = {
          timestamp,
          phonetic: "",
          definition: translated,
          examples: persistableSubtitleExample
            ? [persistableSubtitleExample]
            : [],
          ...(source ? { source } : {}),
        };
        this.activeWordData = wordData;
        this.#dispatchAddWord({
          word,
          ...wordData,
        });
        // 短语与单词一致：仅在查词得到有效释义时自动收藏
        if (this.autoFavWord && Boolean(translated)) {
          await saveFavoriteWordIfMissing(word, wordData);
        }
        if (!current()) return;
        this.#renderTranslationResult(
          word,
          translated,
          effectiveFrom,
          effectiveTo,
          wordData,
          "No translation found",
          { subtitleExample: displaySubtitleExample }
        );
        return;
      }

      const dictResult = await apiMicrosoftDict(word);
      if (!current()) return;
      const extracted = this.#extractDictionaryData(dictResult);
      let { phonetic, definition } = extracted;
      if (!definition && isPhrase) {
        definition = await this.#resolveFallbackPhraseDefinition(
          word,
          this.currentSubtitleContext || subtitleContext,
          lookupController.signal
        );
        if (!current() || lookupController.signal.aborted) return;
      }

      const { displaySubtitleExample, persistableSubtitleExample, source } =
        getSubtitleMeta();
      const examples = mergeVocabularyExamples(
        persistableSubtitleExample ? [persistableSubtitleExample] : [],
        extracted.examples
      );

      const wordData = {
        timestamp,
        phonetic,
        definition,
        examples,
        ...(source ? { source } : {}),
      };
      this.activeWordData = wordData;
      this.#dispatchAddWord({
        word,
        ...wordData,
      });

      const hasDictionaryResult = Boolean(
        dictResult &&
          (dictResult.trs?.length ||
            dictResult.aus?.length ||
            dictResult.sentences?.length)
      );
      if (
        this.autoFavWord &&
        (isPhrase
          ? Boolean(definition)
          : hasDictionaryResult || Boolean(definition))
      ) {
        await saveFavoriteWordIfMissing(word, wordData);
      }
      if (!current()) return;
      this.#renderDictionaryResult(word, dictResult, wordData, {
        subtitleExample: displaySubtitleExample,
      });
    } catch (error) {
      if (!current() || error?.name === "AbortError") return;
      logger
        .child("subtitle")
        .warn("Dictionary lookup failed for word:", word, error);

      // 非中文目标语言下已直接走 apiTranslate（且译文行可能反转语言方向），失败时不应再回退到固定方向的 translatePhrase，避免方向反转或发出无法取消的重复请求。
      const fallbackDefinition =
        isPhrase && !hasNonChineseTarget
          ? await this.#resolveFallbackPhraseDefinition(
              word,
              this.currentSubtitleContext || subtitleContext,
              lookupController.signal
            )
          : "";
      if (!current() || lookupController.signal.aborted) return;

      const { displaySubtitleExample, persistableSubtitleExample, source } =
        getSubtitleMeta();
      const examples = persistableSubtitleExample
        ? [persistableSubtitleExample]
        : [];
      const wordData = {
        timestamp,
        phonetic: "",
        definition: fallbackDefinition,
        examples,
        ...(source ? { source } : {}),
      };
      this.activeWordData = wordData;

      this.#dispatchAddWord({
        word,
        ...wordData,
      });

      if (this.autoFavWord && Boolean(fallbackDefinition)) {
        await saveFavoriteWordIfMissing(word, wordData);
      }
      if (!current()) return;

      if (this.tooltipEl) {
        const header = document.createElement("div");
        header.className = "kiss-word-tooltip-header";
        const title = document.createElement("span");
        title.dir = "auto";
        title.textContent = word;
        const closeBtn = document.createElement("button");
        closeBtn.className = "kiss-word-tooltip-close";
        closeBtn.type = "button";
        closeBtn.textContent = "×";
        header.appendChild(title);
        header.appendChild(closeBtn);
        const body = document.createElement("div");
        body.dir = "auto";
        body.className = "kiss-word-definition";
        body.textContent = fallbackDefinition || "Failed to load definition";
        const exampleEl = this.#createSubtitleExampleEl(displaySubtitleExample);
        this.tooltipEl.replaceChildren(
          header,
          body,
          ...(exampleEl ? [exampleEl] : [])
        );
        this.#addFavoriteButton(word, wordData);
      }
    } finally {
      if (this.lookupAbortController === lookupController) {
        this.lookupAbortController = null;
        // 等待期间已安排关闭（且未因移入气泡等操作取消）时，从结果显示这一刻重新计时
        if (isPhrase && this.closeTimeout !== null) {
          clearTimeout(this.closeTimeout);
          this.closeTimeout = null;
          this.scheduleClose(null, {
            fallbackDelayMs: PHRASE_RESULT_MIN_VISIBLE_MS,
          });
        }
      }
      if (current()) {
        this.#positionTooltip(sourceEl);
      }
    }
  }

  #positionFloatingEl(el, sourceEl) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = rect.width || 240;
    const height = rect.height || 64;
    const gap = 10;
    const margin = 10;

    if (sourceEl?.isConnected) {
      const wordRect = sourceEl.getBoundingClientRect();
      const centeredLeft = wordRect.left + wordRect.width / 2 - width / 2;
      const maxLeft = window.innerWidth - width - margin;
      const left = Math.min(maxLeft, Math.max(margin, centeredLeft));

      let top = wordRect.top - height - gap;
      if (top < margin) {
        top = Math.min(
          window.innerHeight - height - margin,
          wordRect.bottom + gap
        );
      }
      el.style.left = `${left}px`;
      el.style.top = `${Math.max(margin, top)}px`;
      return;
    }

    const videoContainer = this.getVideoContainer?.();
    if (videoContainer) {
      const containerRect = videoContainer.getBoundingClientRect();
      const left = containerRect.right - width - 45;
      const top = containerRect.top + 20;
      const maxLeft = window.innerWidth - width - margin;
      el.style.left = `${Math.min(maxLeft, Math.max(margin, left))}px`;
      el.style.top = `${Math.max(margin, top)}px`;
    }
  }

  #positionTooltip(sourceEl) {
    this.#positionFloatingEl(this.tooltipEl, sourceEl);
  }

  #renderTranslationResult(
    word,
    translated,
    fromLang,
    toLang,
    wordData,
    emptyText = "No translation found",
    { subtitleExample = null } = {}
  ) {
    if (!this.tooltipEl) return;
    const header = document.createElement("div");
    header.className = "kiss-word-tooltip-header";

    const titleWrap = document.createElement("span");
    const wordSpan = document.createElement("span");
    wordSpan.dir = "auto";
    wordSpan.textContent = word;
    titleWrap.appendChild(wordSpan);

    if (fromLang && toLang && fromLang !== "auto") {
      const badge = document.createElement("span");
      badge.className = "kiss-word-lang-badge";
      badge.textContent = `${fromLang} → ${toLang}`;
      titleWrap.appendChild(badge);
    }

    const closeBtn = document.createElement("button");
    closeBtn.className = "kiss-word-tooltip-close";
    closeBtn.type = "button";
    closeBtn.textContent = "×";

    header.appendChild(titleWrap);
    header.appendChild(closeBtn);

    const body = document.createElement("div");
    body.dir = "auto";
    body.className = translated
      ? "kiss-word-translation"
      : "kiss-word-definition";
    body.textContent = translated || emptyText;

    const exampleEl = this.#createSubtitleExampleEl(subtitleExample);
    this.tooltipEl.replaceChildren(
      header,
      body,
      ...(exampleEl ? [exampleEl] : [])
    );
    this.#addFavoriteButton(word, wordData);
  }

  hideWordTooltip(relatedTarget = null) {
    this.#cancelTimers();
    this.lookupAbortController?.abort();
    this.lookupAbortController = null;
    const wasOpen = !!this.tooltipEl;
    this.tooltipEl?.remove();
    this.tooltipEl = null;
    this.currentWord = null;
    this.currentContextKey = null;
    this.currentLineRole = null;
    this.currentSubtitleContext = null;
    this.activeSourceEl = null;
    this.activeWordData = null;
    this.inTooltip = false;
    if (wasOpen && !this.destroyed) this.onClose({ relatedTarget });
  }

  #extractDictionaryData(dictResult) {
    let phonetic = "";
    if (dictResult && dictResult.aus) {
      const usPhonetic = dictResult.aus.find((au) => au.key === "美");
      if (usPhonetic && usPhonetic.phonetic) {
        phonetic = usPhonetic.phonetic;
      } else if (dictResult.aus.length > 0 && dictResult.aus[0].phonetic) {
        phonetic = dictResult.aus[0].phonetic;
      }
    }

    let definition = "";
    if (dictResult && dictResult.trs) {
      definition = dictResult.trs
        .slice(0, 3)
        .map((tr) => `${tr.pos ? tr.pos + " " : ""}${tr.def}`)
        .join("; ");
    }

    let examples = [];
    if (dictResult && dictResult.sentences) {
      examples = dictResult.sentences.slice(0, 2).map((sentence) => ({
        eng: sentence.eng,
        chs: sentence.chs,
      }));
    }

    return { phonetic, definition, examples };
  }

  #dispatchAddWord(detail) {
    document.dispatchEvent(new CustomEvent("kiss-add-word", { detail }));
  }

  #addFavoriteButton(word, data) {
    const header = this.tooltipEl?.querySelector(".kiss-word-tooltip-header");
    const closeButton = header?.querySelector(".kiss-word-tooltip-close");
    if (!header || !closeButton) return;

    header.insertBefore(
      createFavoriteButton({ word, data, i18n: this.i18n }),
      closeButton
    );
  }

  #createSubtitleExampleEl(subtitleExample) {
    if (!subtitleExample?.eng) return null;
    const container = document.createElement("div");
    container.className = "kiss-word-example";
    container.dataset.kissSubtitleExample = "true";

    const title = document.createElement("div");
    title.className = "kiss-word-example-title";
    title.textContent = this.i18n("subtitle_example", "字幕例句");
    container.appendChild(title);

    const sentence = document.createElement("div");
    sentence.className = "kiss-word-example-sentence";
    sentence.dir = "auto";
    sentence.textContent = subtitleExample.eng;
    container.appendChild(sentence);

    if (subtitleExample.chs) {
      const translation = document.createElement("div");
      translation.className = "kiss-word-example-translation";
      translation.dir = "auto";
      translation.textContent = subtitleExample.chs;
      container.appendChild(translation);
    }
    return container;
  }

  #renderSubtitleExampleHtml(subtitleExample) {
    if (!subtitleExample?.eng) return "";
    const title = escapeHtml(this.i18n("subtitle_example", "字幕例句"));
    let html = `<div class="kiss-word-example" data-kiss-subtitle-example="true">
      <div class="kiss-word-example-title">${title}</div>
      <div class="kiss-word-example-sentence" dir="auto">${escapeHtml(subtitleExample.eng)}</div>`;
    if (subtitleExample.chs) {
      html += `<div class="kiss-word-example-translation" dir="auto">${escapeHtml(subtitleExample.chs)}</div>`;
    }
    html += "</div>";
    return html;
  }

  #renderDictionaryResult(
    word,
    dictResult,
    wordData,
    { subtitleExample = null } = {}
  ) {
    const hasDict = Boolean(
      dictResult && (dictResult.trs || dictResult.aus || dictResult.sentences)
    );
    const subtitleExampleKey = subtitleExample?.eng
      ? subtitleExample.eng.replace(/\s+/g, " ").toLowerCase()
      : "";
    const dictSentences = (dictResult?.sentences || [])
      .slice(0, 2)
      .filter((sentence) => {
        if (!subtitleExampleKey) return true;
        return (
          String(sentence?.eng || "")
            .replace(/\s+/g, " ")
            .trim()
            .toLowerCase() !== subtitleExampleKey
        );
      });

    let content = `<div class="kiss-word-tooltip-header">
        <span dir="auto">${escapeHtml(word)}</span>
        <button class="kiss-word-tooltip-close" type="button">×</button>
      </div>`;

    if (hasDict) {
      if (dictResult.aus && dictResult.aus.length > 0) {
        content += "<div>";
        dictResult.aus.forEach((au) => {
          if (au.phonetic) {
            content += `<span class="kiss-word-phonetic">${escapeHtml(au.phonetic)}</span>`;
          }
        });
        content += "</div>";
      }

      if (dictResult.trs && dictResult.trs.length > 0) {
        dictResult.trs.slice(0, 3).forEach((tr) => {
          content += `<div class="kiss-word-definition">${tr.pos ? '<span class="kiss-word-pos">' + escapeHtml(tr.pos) + "</span> " : ""}${escapeHtml(tr.def)}</div>`;
        });
      } else if (wordData.definition) {
        content += `<div class="kiss-word-definition">${escapeHtml(wordData.definition)}</div>`;
      }
    } else if (wordData.definition) {
      content += `<div class="kiss-word-definition">${escapeHtml(wordData.definition)}</div>`;
    } else {
      content += `<div class="kiss-word-definition">No definition found</div>`;
    }

    content += this.#renderSubtitleExampleHtml(subtitleExample);

    if (dictSentences.length > 0) {
      content += `<div class="kiss-word-example">
          <div class="kiss-word-example-title">${escapeHtml(this.i18n("favorite_word_examples", "例句"))}</div>`;
      dictSentences.forEach((sentence) => {
        content += `<div class="kiss-word-example-sentence">${escapeHtml(sentence.eng)}</div>
            <div class="kiss-word-example-translation">${escapeHtml(sentence.chs)}</div>`;
      });
      content += "</div>";
    }

    if (this.tooltipEl) {
      this.tooltipEl.innerHTML = trustedTypesHelper.createHTML(content);
      this.#addFavoriteButton(word, wordData);
    }
  }
}
