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
  mergeVocabularyExamples,
  SUBTITLE_WORD_CHAR,
} from "./vocabularyUtils.js";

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
  `;
  document.head.appendChild(style);
};

/**
 * 使用正则表达式，将英文字幕文本中的每一个独立英文单词（包括带单引号/撇号的如 it's）使用 span 标签包裹。
 *
 * @param {string} text - 原文字幕字符串
 * @returns {string} 替换为带 span 标签的 HTML 字符串
 */
const WORD_SPAN_RE = new RegExp(
  `((?:${SUBTITLE_WORD_CHAR})+(?:['’](?:${SUBTITLE_WORD_CHAR})+)*)`,
  "gu"
);

export function wrapWordsWithSpans(text) {
  return String(text || "").replace(
    WORD_SPAN_RE,
    '<span class="kiss-subtitle-word" data-word="$1">$1</span>'
  );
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
    this.lookupAbortController = null;
    this.inTooltip = false;
    this.isSelectingPhrase = false;
    this.destroyed = false;
    this.listeners = new AbortController();
    this.attachedSpans = new WeakSet();
    this.attachedRoots = new WeakSet();
    document.addEventListener(
      "fullscreenchange",
      () => {
        if (this.isOpen)
          (document.fullscreenElement || document.body).appendChild(
            this.tooltipEl
          );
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

  lookupPhrase(
    rawPhrase,
    {
      timestamp = 0,
      subtitleContext = null,
      sourceEl = null,
      lineRole = null,
    } = {}
  ) {
    if (this.destroyed) return false;
    const phrase = extractSubtitlePhrase(rawPhrase);
    if (!phrase) return false;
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

    const phrase = extractSubtitlePhrase(selection.toString());
    if (!phrase) return;

    const subtitleContext = getSubtitleContext?.() ?? null;
    const timestamp = getTimestamp?.() ?? subtitleContext?.start ?? 0;
    const anchorEl =
      anchorNode instanceof Element ? anchorNode : anchorNode.parentElement;
    const sourceEl = anchorEl?.closest?.(".kiss-subtitle-word") || anchorEl;
    const lineRole =
      (sourceEl || root).closest?.("[data-kiss-line]")?.dataset.kissLine ||
      null;
    this.lookupPhrase(phrase, {
      timestamp,
      subtitleContext,
      sourceEl,
      lineRole,
    });
  }

  /**
   * 构造当前查词对应的字幕上下文键，用于判断是否可复用已打开气泡。
   * 无字幕上下文时仅使用 lineRole，不纳入实时递增的播放时间戳，避免同一单词重复触发查词。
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
      subtitleContext.translation || "",
      subtitleContext.url || "",
    ]);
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
    const hoverContextKey = this.#buildContextKey(
      getSubtitleContext?.() ?? null,
      lineRole
    );
    if (
      this.isOpen &&
      this.currentWord === target.dataset.word &&
      this.currentContextKey === hoverContextKey
    ) {
      return;
    }
    this.openTimeout = setTimeout(() => {
      this.openTimeout = null;
      const subtitleContext = getSubtitleContext?.() ?? null;
      void this.showWordTooltip(target.dataset.word, {
        timestamp: getTimestamp?.() ?? subtitleContext?.start ?? 0,
        subtitleContext,
        sourceEl: target,
        lineRole,
      });
    }, 300);
  }

  #handleWordHoverOut(event) {
    const target = event.currentTarget;
    target.classList.remove("kiss-word-hover");
    if (this.activeWordEl === target) this.activeWordEl = null;
    this.#cancelTimers();
    if (
      event.relatedTarget instanceof Node &&
      this.tooltipEl?.contains(event.relatedTarget)
    )
      return;
    if (!this.isOpen || this.inTooltip) return;
    if (this.closeDelayMs === 0) this.hideWordTooltip(event.relatedTarget);
    else
      this.closeTimeout = setTimeout(
        () => this.hideWordTooltip(),
        this.closeDelayMs
      );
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
    this.#cancelTimers();
    this.lookupAbortController?.abort();
    const lookupController = new AbortController();
    this.lookupAbortController = lookupController;
    this.tooltipEl?.remove();
    this.inTooltip = false;
    this.currentWord = word;
    this.currentContextKey = this.#buildContextKey(subtitleContext, lineRole);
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

    const subtitleExample = buildSubtitleExample(subtitleContext);
    const source = buildSubtitleSource(subtitleContext);
    let hasNonChineseTarget = false;

    try {
      const transConfig = this.getTranslationConfig?.();
      hasNonChineseTarget = Boolean(
        transConfig?.toLang && !isChineseLang(transConfig.toLang)
      );

      if (hasNonChineseTarget) {
        const subtitleExamples = subtitleExample ? [subtitleExample] : [];
        if (!transConfig.apiSetting) {
          this.#renderTranslationResult(
            word,
            "",
            transConfig.fromLang,
            transConfig.toLang,
            {
              timestamp,
              phonetic: "",
              definition: "",
              examples: subtitleExamples,
              ...(source ? { source } : {}),
            },
            "Translation service unavailable",
            { subtitleExample }
          );
          return;
        }

        const knownFromLang =
          transConfig.fromLang && transConfig.fromLang !== "auto"
            ? transConfig.fromLang
            : "";
        const isFromTranslation = lineRole === "translation";

        if (isFromTranslation && !knownFromLang) {
          this.#renderTranslationResult(
            word,
            "",
            "auto",
            transConfig.toLang,
            {
              timestamp,
              phonetic: "",
              definition: "",
              examples: subtitleExamples,
              ...(source ? { source } : {}),
            },
            "Source language unavailable for reverse lookup",
            { subtitleExample }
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
        const wordData = {
          timestamp,
          phonetic: "",
          definition: translated,
          examples: subtitleExamples,
          ...(source ? { source } : {}),
        };
        this.#dispatchAddWord({
          word,
          ...wordData,
        });
        if (
          this.autoFavWord &&
          (translated || (isPhrase && subtitleExamples.length > 0))
        ) {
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
          { subtitleExample }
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
          subtitleContext,
          lookupController.signal
        );
        if (!current() || lookupController.signal.aborted) return;
      }

      const examples = mergeVocabularyExamples(
        subtitleExample ? [subtitleExample] : [],
        extracted.examples
      );

      const wordData = {
        timestamp,
        phonetic,
        definition,
        examples,
        ...(source ? { source } : {}),
      };
      this.#dispatchAddWord({
        word,
        ...wordData,
      });

      const hasDictionaryResult = Boolean(
        dictResult && (dictResult.trs || dictResult.aus || dictResult.sentences)
      );
      if (
        this.autoFavWord &&
        (hasDictionaryResult ||
          Boolean(definition) ||
          (isPhrase && examples.length > 0))
      ) {
        await saveFavoriteWordIfMissing(word, wordData);
      }
      if (!current()) return;
      this.#renderDictionaryResult(word, dictResult, wordData, {
        subtitleExample,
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
              subtitleContext,
              lookupController.signal
            )
          : "";
      if (!current() || lookupController.signal.aborted) return;

      const examples = subtitleExample ? [subtitleExample] : [];
      const wordData = {
        timestamp,
        phonetic: "",
        definition: fallbackDefinition,
        examples,
        ...(source ? { source } : {}),
      };

      this.#dispatchAddWord({
        word,
        ...wordData,
      });

      if (
        this.autoFavWord &&
        (Boolean(fallbackDefinition) || (isPhrase && examples.length > 0))
      ) {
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
        const exampleEl = this.#createSubtitleExampleEl(subtitleExample);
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
      }
      if (current()) {
        this.#positionTooltip(sourceEl);
      }
    }
  }

  #positionTooltip(sourceEl) {
    if (!this.tooltipEl) return;
    const tooltipRect = this.tooltipEl.getBoundingClientRect();
    const tooltipWidth = tooltipRect.width || 240;
    const tooltipHeight = tooltipRect.height || 64;
    const gap = 10;
    const margin = 10;

    if (sourceEl?.isConnected) {
      const wordRect = sourceEl.getBoundingClientRect();
      const centeredLeft =
        wordRect.left + wordRect.width / 2 - tooltipWidth / 2;
      const maxLeft = window.innerWidth - tooltipWidth - margin;
      const left = Math.min(maxLeft, Math.max(margin, centeredLeft));

      let top = wordRect.top - tooltipHeight - gap;
      if (top < margin) {
        top = Math.min(
          window.innerHeight - tooltipHeight - margin,
          wordRect.bottom + gap
        );
      }
      this.tooltipEl.style.left = `${left}px`;
      this.tooltipEl.style.top = `${Math.max(margin, top)}px`;
      return;
    }

    const videoContainer = this.getVideoContainer?.();
    if (videoContainer) {
      const containerRect = videoContainer.getBoundingClientRect();
      const left = containerRect.right - tooltipWidth - 45;
      const top = containerRect.top + 20;
      const maxLeft = window.innerWidth - tooltipWidth - margin;
      this.tooltipEl.style.left = `${Math.min(maxLeft, Math.max(margin, left))}px`;
      this.tooltipEl.style.top = `${Math.max(margin, top)}px`;
    }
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
    let html = `<div class="kiss-word-example">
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
