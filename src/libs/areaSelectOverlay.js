/**
 * @file areaSelectOverlay.js
 * @description PixPin 风格的网页局部框选双语翻译浮层：支持悬停智能探测块级区域、自由矩形拉框、
 * 8 向手柄微调与移动，直接对命中段落触发 KISS 原生双语对照翻译或还原原文。
 */

import { newI18n } from "../config/i18n";
import { RuleElementPicker } from "./ruleEditorPicker";
import {
  clampSelectionRect,
  collectNodeVisualRects,
  computeToolbarPosition,
  normalizeSelectionRect,
  pickHoverElement,
  rectsOverlap,
} from "./areaSelectGeometry";

export const AREA_SELECT_OVERLAY_ID = "kiss-area-select-overlay";

const DRAG_THRESHOLD_PX = 6;
const MIN_SELECTION_PX = 12;
const HANDLE_DIRS = ["nw", "n", "ne", "w", "e", "sw", "s", "se"];

const OVERLAY_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  user-select: none;
  -webkit-user-select: none;
}

.kt-area-root {
  position: fixed;
  inset: 0;
  pointer-events: auto;
  cursor: crosshair;
  outline: none;
}

.kt-area-canvas {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.kt-area-hint {
  position: fixed;
  left: 50%;
  top: 14px;
  transform: translateX(-50%);
  max-width: calc(100vw - 24px);
  padding: 7px 14px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.86);
  color: #f8fafc;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.4;
  letter-spacing: 0.01em;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.28);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  pointer-events: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: top 0.15s ease, bottom 0.15s ease;
}

.kt-area-hint--bottom {
  top: auto;
  bottom: 16px;
}

.kt-area-selection {
  position: fixed;
  box-sizing: border-box;
  cursor: move;
  pointer-events: auto;
}

.kt-area-handle {
  position: absolute;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  background: #ffffff;
  border: 2px solid #209cee;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.35);
  box-sizing: border-box;
  transform: translate(-50%, -50%);
}

.kt-area-handle--nw { left: 0%; top: 0%; cursor: nwse-resize; }
.kt-area-handle--n  { left: 50%; top: 0%; cursor: ns-resize; }
.kt-area-handle--ne { left: 100%; top: 0%; cursor: nesw-resize; }
.kt-area-handle--w  { left: 0%; top: 50%; cursor: ew-resize; }
.kt-area-handle--e  { left: 100%; top: 50%; cursor: ew-resize; }
.kt-area-handle--sw { left: 0%; top: 100%; cursor: nesw-resize; }
.kt-area-handle--s  { left: 50%; top: 100%; cursor: ns-resize; }
.kt-area-handle--se { left: 100%; top: 100%; cursor: nwse-resize; }

.kt-area-toolbar {
  position: fixed;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px;
  border-radius: 12px;
  background: rgba(15, 23, 42, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.38);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  pointer-events: auto;
  z-index: 2;
}

.kt-area-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.1);
  color: #f8fafc;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, opacity 0.15s ease;
}

.kt-area-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.2);
}

.kt-area-btn:focus-visible {
  outline: 2px solid #38bdf8;
  outline-offset: 1px;
}

.kt-area-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.kt-area-btn--primary {
  background: #209cee;
  color: #ffffff;
}

.kt-area-btn--primary:hover:not(:disabled) {
  background: #1a8cd8;
}

.kt-area-btn--restore {
  background: rgba(22, 163, 74, 0.24);
  color: #bbf7d0;
}

.kt-area-btn--restore:hover:not(:disabled) {
  background: rgba(22, 163, 74, 0.36);
}

.kt-area-btn--icon {
  width: 28px;
  padding: 0;
  font-size: 15px;
}

.kt-area-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  font-size: 11px;
  font-weight: 700;
}
`;

export class AreaSelectOverlay {
  #translator = null;
  #i18n = null;
  #onOpen = null;
  #onClose = null;

  #host = null;
  #root = null;
  #canvas = null;
  #hintEl = null;
  #selectionEl = null;
  #toolbarEl = null;
  #translateBtn = null;
  #restoreBtn = null;

  #picker = null;
  #candidateNodes = [];
  #candidateSet = new Set();
  #candidateEntries = null;
  #fallbackEntries = null;

  #state = "idle"; // "idle" | "hover" | "selecting" | "locked"
  #hoverElement = null;
  #hoverElementBox = null;
  #hoverMatches = [];
  #hoverMatchBoxes = new Map();
  #hoverTranslatedSet = new Set();
  #hoverPointer = null;
  #selection = null;
  #matchedNodes = [];
  #matchedNodeBoxes = new Map();
  #matchedTranslatedSet = new Set();
  #stats = { total: 0, translated: 0, untranslated: 0 };

  #paintFrame = null;
  #hoverFrame = null;
  #dragFrame = null;
  #viewportFrame = null;
  #pendingSelection = null;
  #cleanupGesture = null;
  #windowListeners = [];
  #isBusy = false;

  constructor({ translator, i18n, onOpen, onClose } = {}) {
    this.#translator = translator;
    this.#i18n = i18n || newI18n(translator?.setting?.uiLang || "zh");
    this.#onOpen = onOpen;
    this.#onClose = onClose;
  }

  get isOpen() {
    return Boolean(this.#host?.isConnected);
  }

  updateTranslator(translator) {
    this.#translator = translator;
    if (translator?.setting?.uiLang) {
      this.#i18n = newI18n(translator.setting.uiLang);
    }
  }

  start() {
    if (
      !this.#translator ||
      document.hidden ||
      document.visibilityState !== "visible"
    ) {
      return false;
    }

    if (this.isOpen) {
      this.close();
      return false;
    }

    // 清理页面中可能遗留的同名浮层，避免重复挂载。
    document
      .querySelectorAll(`#${AREA_SELECT_OVERLAY_ID}`)
      .forEach((node) => node.remove());

    this.#candidateEntries = null;
    this.#fallbackEntries = null;
    this.#ensureCandidateCache();
    this.#picker = new RuleElementPicker();
    this.#state = "hover";
    this.#hoverElement = null;
    this.#hoverElementBox = null;
    this.#hoverMatches = [];
    this.#hoverMatchBoxes.clear();
    this.#hoverTranslatedSet.clear();
    this.#hoverPointer = null;
    this.#selection = null;
    this.#matchedNodes = [];
    this.#matchedNodeBoxes.clear();
    this.#matchedTranslatedSet.clear();
    this.#stats = { total: 0, translated: 0, untranslated: 0 };
    this.#isBusy = false;

    this.#onOpen?.();
    this.#mountDom();
    this.#bindEvents();
    this.#renderAll();
    return true;
  }

  close() {
    const wasOpen = this.isOpen || this.#state !== "idle";
    this.destroy();
    if (wasOpen) {
      this.#onClose?.();
    }
  }

  destroy() {
    this.#cleanupGesture?.();
    this.#cleanupGesture = null;

    this.#cancelDragFrame();
    if (this.#paintFrame !== null) {
      cancelAnimationFrame(this.#paintFrame);
      this.#paintFrame = null;
    }
    if (this.#hoverFrame !== null) {
      cancelAnimationFrame(this.#hoverFrame);
      this.#hoverFrame = null;
    }
    if (this.#viewportFrame !== null) {
      cancelAnimationFrame(this.#viewportFrame);
      this.#viewportFrame = null;
    }

    this.#windowListeners.splice(0).forEach((remove) => remove());
    this.#picker?.invalidate();
    this.#picker = null;
    this.#invalidateCandidateCache();
    this.#candidateNodes = [];
    this.#candidateSet.clear();
    this.#hoverElement = null;
    this.#hoverElementBox = null;
    this.#hoverMatches = [];
    this.#hoverMatchBoxes.clear();
    this.#hoverTranslatedSet.clear();
    this.#selection = null;
    this.#matchedNodes = [];
    this.#matchedNodeBoxes.clear();
    this.#matchedTranslatedSet.clear();
    this.#state = "idle";
    this.#isBusy = false;

    this.#host?.remove();
    this.#host = null;
    this.#root = null;
    this.#canvas = null;
    this.#hintEl = null;
    this.#selectionEl = null;
    this.#toolbarEl = null;
    this.#translateBtn = null;
    this.#restoreBtn = null;
  }

  #mountDom() {
    const host = document.createElement("div");
    host.id = AREA_SELECT_OVERLAY_ID;
    host.className = "notranslate";
    host.setAttribute("data-kiss-ui", "");
    host.setAttribute("translate", "no");

    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = OVERLAY_STYLES;

    const root = document.createElement("div");
    root.className = "kt-area-root";
    root.tabIndex = -1;

    const canvas = document.createElement("canvas");
    canvas.className = "kt-area-canvas";

    const hintEl = document.createElement("div");
    hintEl.className = "kt-area-hint";
    hintEl.setAttribute("role", "status");

    const selectionEl = document.createElement("div");
    selectionEl.className = "kt-area-selection";
    selectionEl.hidden = true;
    for (const dir of HANDLE_DIRS) {
      const handle = document.createElement("div");
      handle.className = `kt-area-handle kt-area-handle--${dir}`;
      handle.dataset.dir = dir;
      handle.addEventListener("pointerdown", (e) => this.#startResize(dir, e));
      selectionEl.appendChild(handle);
    }

    const toolbarEl = document.createElement("div");
    toolbarEl.className = "kt-area-toolbar";
    toolbarEl.setAttribute("role", "toolbar");
    toolbarEl.hidden = true;

    const translateBtn = document.createElement("button");
    translateBtn.type = "button";
    translateBtn.className = "kt-area-btn kt-area-btn--primary";
    translateBtn.dataset.action = "translate";
    translateBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void this.#confirmTranslate();
    });

    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "kt-area-btn kt-area-btn--restore";
    restoreBtn.dataset.action = "restore";
    restoreBtn.hidden = true;
    restoreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.#confirmRestore();
    });

    const reselectBtn = document.createElement("button");
    reselectBtn.type = "button";
    reselectBtn.className = "kt-area-btn";
    reselectBtn.dataset.action = "reselect";
    reselectBtn.textContent = this.#i18n("area_select_reselect", "重选");
    reselectBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.#resetToHover();
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "kt-area-btn kt-area-btn--icon";
    closeBtn.dataset.action = "close";
    closeBtn.setAttribute("aria-label", this.#i18n("close", "关闭"));
    closeBtn.title = this.#i18n("close", "关闭");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.close();
    });

    toolbarEl.append(translateBtn, restoreBtn, reselectBtn, closeBtn);
    root.append(canvas, selectionEl, toolbarEl, hintEl);
    shadow.append(style, root);

    (document.body || document.documentElement).appendChild(host);
    root.focus({ preventScroll: true });

    this.#host = host;
    this.#root = root;
    this.#canvas = canvas;
    this.#hintEl = hintEl;
    this.#selectionEl = selectionEl;
    this.#toolbarEl = toolbarEl;
    this.#translateBtn = translateBtn;
    this.#restoreBtn = restoreBtn;
  }

  #bindEvents() {
    const listen = (target, type, handler, options) => {
      target.addEventListener(type, handler, options);
      this.#windowListeners.push(() =>
        target.removeEventListener(type, handler, options)
      );
    };

    listen(this.#root, "pointerdown", this.#handlePointerDown);
    listen(this.#root, "pointermove", this.#handleHoverMove);
    listen(this.#root, "dblclick", this.#handleDoubleClick);
    listen(this.#root, "contextmenu", this.#handleContextMenu);
    listen(window, "keydown", this.#handleKeyDown, true);
    listen(window, "scroll", this.#handleViewportChange, {
      capture: true,
      passive: true,
    });
    listen(window, "resize", this.#handleViewportChange, { passive: true });
    listen(document, "visibilitychange", this.#handleVisibilityChange);
  }

  #handleVisibilityChange = () => {
    if (document.hidden) {
      this.close();
    }
  };

  #invalidateCandidateCache() {
    this.#candidateEntries = null;
    this.#fallbackEntries = null;
  }

  #buildEntriesFromNodes(nodes) {
    const entries = [];
    for (const node of nodes || []) {
      if (!node?.isConnected) continue;
      const rects = collectNodeVisualRects(node);
      if (!rects.length) continue;
      entries.push({
        node,
        rects,
        box: node.getBoundingClientRect?.() || null,
      });
    }
    return entries;
  }

  #ensureCandidateCache() {
    if (this.#candidateEntries !== null) {
      return this.#candidateEntries;
    }
    if (!this.#translator) {
      this.#candidateEntries = [];
      return this.#candidateEntries;
    }
    if (typeof this.#translator.collectRegionTargetEntries === "function") {
      const entries = this.#translator
        .collectRegionTargetEntries()
        .filter((entry) => entry?.node?.isConnected && entry.rects?.length);
      this.#candidateEntries = entries;
      this.#candidateNodes = entries.map((entry) => entry.node);
      this.#candidateSet = new Set(this.#candidateNodes);
      return entries;
    }
    const nodes = this.#translator.collectRegionTargets?.() || [];
    this.#candidateNodes = nodes;
    this.#candidateSet = new Set(nodes);
    this.#candidateEntries = this.#buildEntriesFromNodes(nodes);
    return this.#candidateEntries;
  }

  #matchEntriesInRect(rect) {
    if (!rect || rect.w <= 0 || rect.h <= 0) return [];
    const matches = (entries) =>
      entries.filter(
        (entry) =>
          entry.node?.isConnected &&
          entry.rects.some((r) => rectsOverlap(r, rect, 2))
      );

    let hits = matches(this.#ensureCandidateCache());
    if (!hits.length && this.#translator?.rule?.autoScan === "false") {
      if (this.#fallbackEntries === null) {
        this.#fallbackEntries =
          typeof this.#translator.collectRegionTargetEntries === "function"
            ? this.#translator
                .collectRegionTargetEntries({ forceAutoScan: true })
                .filter(
                  (entry) => entry?.node?.isConnected && entry.rects?.length
                )
            : [];
      }
      hits = matches(this.#fallbackEntries);
    }
    return hits;
  }

  #computeSelectionState(nodes, stats) {
    if (!nodes.length || stats.translated === 0) {
      return new Set();
    }
    if (stats.translated === stats.total) {
      return new Set(nodes);
    }
    return new Set(
      nodes.filter(
        (node) =>
          this.#translator?.getRegionSelectionStats([node]).translated > 0
      )
    );
  }

  #cancelDragFrame() {
    if (this.#dragFrame !== null) {
      cancelAnimationFrame(this.#dragFrame);
      this.#dragFrame = null;
    }
    this.#pendingSelection = null;
  }

  #scheduleDragUpdate(nextSelection) {
    this.#pendingSelection = nextSelection;
    if (this.#dragFrame !== null) return;
    this.#dragFrame = requestAnimationFrame(() => {
      this.#dragFrame = null;
      const selection = this.#pendingSelection;
      this.#pendingSelection = null;
      if (!selection || !this.isOpen) return;
      this.#selection = selection;
      this.#refreshSelectionMatches({ useCache: true });
      this.#updateDomControls();
      this.#paintCanvas();
    });
  }

  #handleViewportChange = () => {
    if (!this.isOpen) return;
    this.#picker?.invalidate();
    this.#invalidateCandidateCache();
    if (this.#viewportFrame !== null) return;
    this.#viewportFrame = requestAnimationFrame(() => {
      this.#viewportFrame = null;
      if (!this.isOpen) return;
      if (this.#selection) {
        this.#selection = clampSelectionRect(this.#selection);
        this.#refreshSelectionMatches({ useCache: false });
        this.#updateDomControls();
        this.#paintCanvas();
        return;
      }
      if (this.#hoverPointer) {
        this.#hoverElement = null;
        this.#hoverElementBox = null;
        this.#detectHoverAt(this.#hoverPointer.x, this.#hoverPointer.y);
      }
      this.#updateDomControls();
      this.#paintCanvas();
    });
  };

  #handleKeyDown = (event) => {
    if (!this.isOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      return;
    }
    if (event.key === "Enter" && this.#state === "locked") {
      event.preventDefault();
      event.stopPropagation();
      void this.#confirmTranslate();
      return;
    }
    if (
      (event.key === "Backspace" || event.key === "Delete") &&
      this.#state === "locked"
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.#resetToHover();
    }
  };

  #handleContextMenu = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (this.#state === "locked") {
      this.#resetToHover();
      return;
    }
    this.close();
  };

  #handleHoverMove = (event) => {
    if (this.#state !== "hover" || this.#cleanupGesture) return;
    this.#hoverPointer = { x: event.clientX, y: event.clientY };
    this.#scheduleHoverDetect();
  };

  #scheduleHoverDetect() {
    if (this.#hoverFrame !== null) return;
    this.#hoverFrame = requestAnimationFrame(() => {
      this.#hoverFrame = null;
      if (this.#state !== "hover" || !this.#hoverPointer) return;
      this.#detectHoverAt(this.#hoverPointer.x, this.#hoverPointer.y);
      this.#renderAll();
    });
  }

  #detectHoverAt(x, y) {
    if (!this.#picker || !this.#translator) return;
    const element = pickHoverElement(x, y, {
      picker: this.#picker,
      candidateSet: this.#candidateSet,
    });
    if (element === this.#hoverElement) return;
    this.#hoverElement = element;
    this.#hoverMatchBoxes.clear();
    this.#hoverTranslatedSet.clear();
    if (!element) {
      this.#hoverElementBox = null;
      this.#hoverMatches = [];
      return;
    }
    const box = element.getBoundingClientRect?.();
    if (!box || box.width <= 0 || box.height <= 0) {
      this.#hoverElementBox = null;
      this.#hoverMatches = [];
      return;
    }
    this.#hoverElementBox = box;
    const rect = normalizeSelectionRect(
      box.left,
      box.top,
      box.right,
      box.bottom
    );
    const entries = this.#matchEntriesInRect(rect);
    this.#hoverMatches = entries.map((entry) => entry.node);
    for (const entry of entries) {
      if (entry.box) this.#hoverMatchBoxes.set(entry.node, entry.box);
    }
    const stats = this.#translator.getRegionSelectionStats(this.#hoverMatches);
    this.#hoverTranslatedSet = this.#computeSelectionState(
      this.#hoverMatches,
      stats
    );
  }

  #isInSelection(x, y) {
    if (!this.#selection) return false;
    const { left, top, right, bottom } = this.#selection;
    return x >= left && x <= right && y >= top && y <= bottom;
  }

  #isControlTarget(target) {
    return Boolean(
      target?.closest?.(".kt-area-toolbar, .kt-area-handle, button")
    );
  }

  #handlePointerDown = (event) => {
    if (
      event.button !== 0 ||
      event.isPrimary === false ||
      this.#cleanupGesture ||
      this.#isBusy
    ) {
      return;
    }
    const pathTarget = event.composedPath?.()[0] || event.target;
    if (this.#isControlTarget(pathTarget)) return;

    event.preventDefault();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const startedInLocked =
      this.#state === "locked" && this.#isInSelection(startX, startY);
    const initialSelection = startedInLocked ? { ...this.#selection } : null;
    this.#ensureCandidateCache();
    let dragged = false;

    const computeNextSelection = (clientX, clientY) => {
      if (startedInLocked && initialSelection) {
        return clampSelectionRect({
          x: initialSelection.x + (clientX - startX),
          y: initialSelection.y + (clientY - startY),
          w: initialSelection.w,
          h: initialSelection.h,
        });
      }
      return normalizeSelectionRect(startX, startY, clientX, clientY);
    };

    const onPointerMove = (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      if (!dragged && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        dragged = true;
        if (!startedInLocked) {
          this.#state = "selecting";
          this.#hoverElement = null;
          this.#hoverElementBox = null;
          this.#hoverMatches = [];
          this.#hoverMatchBoxes.clear();
          this.#hoverTranslatedSet.clear();
        }
      }
      if (!dragged) return;

      this.#scheduleDragUpdate(
        computeNextSelection(moveEvent.clientX, moveEvent.clientY)
      );
    };

    const onPointerUp = (upEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      this.#cancelDragFrame();
      this.#cleanupGesture?.();
      this.#cleanupGesture = null;

      if (upEvent.type === "pointercancel") {
        if (!this.#selection) this.#resetToHover();
        return;
      }

      if (!dragged) {
        // 单击（未拖拽）：若点击在已有选区外或处于悬停探测，则锁定指针下的高亮区块。
        if (!startedInLocked) {
          this.#lockHoveredAt(startX, startY);
        }
        return;
      }

      const finalSelection = computeNextSelection(
        upEvent.clientX,
        upEvent.clientY
      );
      if (
        !finalSelection ||
        finalSelection.w < MIN_SELECTION_PX ||
        finalSelection.h < MIN_SELECTION_PX
      ) {
        this.#lockHoveredAt(startX, startY);
        return;
      }

      this.#selection = finalSelection;
      this.#state = "locked";
      this.#refreshSelectionMatches({ useCache: false });
      this.#renderAll();
    };

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerUp, true);
    this.#cleanupGesture = () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerUp, true);
    };
  };

  #startResize(dir, event) {
    event.stopPropagation();
    event.preventDefault();
    if (
      event.button !== 0 ||
      event.isPrimary === false ||
      this.#cleanupGesture ||
      this.#isBusy ||
      !this.#selection
    ) {
      return;
    }

    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const init = { ...this.#selection };
    this.#ensureCandidateCache();

    const computeResizedSelection = (clientX, clientY) => {
      const dx = clientX - startX;
      const dy = clientY - startY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      let left = init.left;
      let top = init.top;
      let right = init.right;
      let bottom = init.bottom;

      if (dir.includes("w")) {
        left = Math.max(
          0,
          Math.min(init.right - MIN_SELECTION_PX, init.left + dx)
        );
      }
      if (dir.includes("e")) {
        right = Math.min(
          vw,
          Math.max(init.left + MIN_SELECTION_PX, init.right + dx)
        );
      }
      if (dir.includes("n")) {
        top = Math.max(
          0,
          Math.min(init.bottom - MIN_SELECTION_PX, init.top + dy)
        );
      }
      if (dir.includes("s")) {
        bottom = Math.min(
          vh,
          Math.max(init.top + MIN_SELECTION_PX, init.bottom + dy)
        );
      }

      return normalizeSelectionRect(left, top, right, bottom);
    };

    const onPointerMove = (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      this.#scheduleDragUpdate(
        computeResizedSelection(moveEvent.clientX, moveEvent.clientY)
      );
    };

    const onPointerUp = (upEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      this.#cancelDragFrame();
      this.#cleanupGesture?.();
      this.#cleanupGesture = null;
      this.#selection = computeResizedSelection(
        upEvent.clientX,
        upEvent.clientY
      );
      this.#state = "locked";
      this.#refreshSelectionMatches({ useCache: false });
      this.#renderAll();
    };

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerUp, true);
    this.#cleanupGesture = () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerUp, true);
    };
  }

  #lockHoveredAt(x, y) {
    this.#detectHoverAt(x, y);
    if (!this.#hoverElement) {
      this.#resetToHover();
      return;
    }
    const box = this.#hoverElement.getBoundingClientRect?.();
    if (!box || box.width < 4 || box.height < 4) {
      this.#resetToHover();
      return;
    }
    this.#selection = normalizeSelectionRect(
      box.left,
      box.top,
      box.right,
      box.bottom
    );
    this.#state = "locked";
    this.#refreshSelectionMatches();
    this.#renderAll();
  }

  #handleDoubleClick = (event) => {
    if (this.#isBusy) return;
    const pathTarget = event.composedPath?.()[0] || event.target;
    if (this.#isControlTarget(pathTarget)) return;

    event.preventDefault();
    event.stopPropagation();

    if (
      this.#state === "locked" &&
      this.#isInSelection(event.clientX, event.clientY)
    ) {
      void this.#confirmTranslate();
      return;
    }

    this.#lockHoveredAt(event.clientX, event.clientY);
    if (this.#state === "locked" && this.#stats.total > 0) {
      void this.#confirmTranslate();
    }
  };

  #resetToHover() {
    this.#cancelDragFrame();
    this.#invalidateCandidateCache();
    this.#state = "hover";
    this.#selection = null;
    this.#matchedNodes = [];
    this.#matchedNodeBoxes.clear();
    this.#matchedTranslatedSet.clear();
    this.#stats = { total: 0, translated: 0, untranslated: 0 };
    this.#hoverElement = null;
    this.#hoverElementBox = null;
    this.#hoverMatches = [];
    this.#hoverMatchBoxes.clear();
    this.#hoverTranslatedSet.clear();
    this.#renderAll();
  }

  #refreshSelectionMatches({ useCache = false } = {}) {
    this.#matchedNodeBoxes.clear();
    this.#matchedTranslatedSet.clear();
    if (!this.#translator || !this.#selection) {
      this.#matchedNodes = [];
      this.#stats = { total: 0, translated: 0, untranslated: 0 };
      return;
    }
    if (useCache) {
      const entries = this.#matchEntriesInRect(this.#selection);
      this.#matchedNodes = entries.map((entry) => entry.node);
      for (const entry of entries) {
        if (entry.box) this.#matchedNodeBoxes.set(entry.node, entry.box);
      }
    } else {
      this.#matchedNodes = this.#translator.collectTargetsInRect(
        this.#selection
      );
      for (const node of this.#matchedNodes) {
        if (!node?.isConnected) continue;
        const box = node.getBoundingClientRect?.();
        if (box) this.#matchedNodeBoxes.set(node, box);
      }
    }
    this.#stats = this.#translator.getRegionSelectionStats(this.#matchedNodes);
    this.#matchedTranslatedSet = this.#computeSelectionState(
      this.#matchedNodes,
      this.#stats
    );
  }

  async #confirmTranslate() {
    if (this.#isBusy || !this.#translator) return;
    if (!this.#translator.hasApiConfigured()) return;

    const nodes = [...this.#matchedNodes];
    if (!nodes.length) return;

    const retranslate =
      this.#stats.untranslated === 0 && this.#stats.translated > 0;
    this.#isBusy = true;
    this.close();
    await this.#translator.translateRegionNodes(nodes, { retranslate });
  }

  #confirmRestore() {
    if (this.#isBusy || !this.#translator) return;
    const nodes = [...this.#matchedNodes];
    if (!nodes.length) return;

    this.#translator.restoreRegionNodes(nodes);
    this.close();
  }

  #renderAll() {
    this.#updateDomControls();
    this.#schedulePaint();
  }

  #updateDomControls() {
    if (!this.#hintEl || !this.#selectionEl || !this.#toolbarEl) return;

    const hasApi = this.#translator?.hasApiConfigured?.() ?? true;
    const { total, translated, untranslated } = this.#stats;

    // 选区/悬停在顶部 72px 范围内时，把提示条挪到底部，防止遮挡待选内容。
    const activeTop =
      this.#selection?.top ??
      this.#hoverElementBox?.top ??
      this.#hoverPointer?.y ??
      999;
    this.#hintEl.classList.toggle("kt-area-hint--bottom", activeTop < 72);

    if (this.#state === "hover") {
      this.#hintEl.textContent = hasApi
        ? this.#i18n(
            "area_select_hint_hover",
            "拖拽框选网页区域或点击高亮块 · 双击直接翻译 · 右键 / Esc 取消"
          )
        : this.#i18n("area_select_no_api", "请先启用至少一个翻译服务");
      this.#selectionEl.hidden = true;
      this.#toolbarEl.hidden = true;
      return;
    }

    if (!hasApi) {
      this.#hintEl.textContent = this.#i18n(
        "area_select_no_api",
        "请先启用至少一个翻译服务"
      );
    } else if (total > 0) {
      this.#hintEl.textContent = this.#i18n(
        "area_select_hint_selected",
        "已命中 {total} 个段落（未译 {untranslated} · 已译 {translated}）· Enter / 双击确认"
      )
        .replace("{total}", String(total))
        .replace("{untranslated}", String(untranslated))
        .replace("{translated}", String(translated));
    } else {
      this.#hintEl.textContent = this.#i18n(
        "area_select_hint_empty",
        "当前选区未命中可翻译文本，可拖动选框调整范围"
      );
    }

    const sel = this.#selection;
    if (!sel || sel.w < 4 || sel.h < 4) {
      this.#selectionEl.hidden = true;
      this.#toolbarEl.hidden = true;
      return;
    }

    this.#selectionEl.hidden = false;
    Object.assign(this.#selectionEl.style, {
      left: `${sel.x}px`,
      top: `${sel.y}px`,
      width: `${sel.w}px`,
      height: `${sel.h}px`,
    });

    if (this.#state !== "locked") {
      this.#toolbarEl.hidden = true;
      return;
    }

    this.#toolbarEl.hidden = false;
    const isRetranslate = untranslated === 0 && translated > 0;
    const isTransOnly = this.#translator?.rule?.transOnly === "true";
    const translateLabel = isRetranslate
      ? this.#i18n("area_select_retranslate", "重新翻译")
      : isTransOnly
        ? this.#i18n("area_select_action_translate", "翻译区域")
        : this.#i18n("area_select_bilingual", "双语翻译");

    this.#translateBtn.replaceChildren();
    this.#translateBtn.append(document.createTextNode(translateLabel));
    if (total > 0) {
      const badge = document.createElement("span");
      badge.className = "kt-area-badge";
      badge.textContent = String(total);
      this.#translateBtn.appendChild(badge);
    }
    this.#translateBtn.disabled = !hasApi || total === 0;

    if (translated > 0) {
      this.#restoreBtn.hidden = false;
      this.#restoreBtn.textContent = this.#i18n(
        "area_select_restore",
        "还原原文"
      );
    } else {
      this.#restoreBtn.hidden = true;
    }

    const toolbarRect = this.#toolbarEl.getBoundingClientRect?.();
    const pos = computeToolbarPosition(sel, {
      width: toolbarRect?.width || (translated > 0 ? 290 : 200),
      height: toolbarRect?.height || 40,
    });
    Object.assign(this.#toolbarEl.style, {
      left: `${pos.left}px`,
      top: `${pos.top}px`,
    });
  }

  #schedulePaint() {
    if (this.#paintFrame !== null) return;
    this.#paintFrame = requestAnimationFrame(() => {
      this.#paintFrame = null;
      this.#paintCanvas();
    });
  }

  #paintCanvas() {
    const canvas = this.#canvas;
    if (!canvas) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== vw * dpr || canvas.height !== vh * dpr) {
      canvas.width = vw * dpr;
      canvas.height = vh * dpr;
    }
    const ctx = canvas.getContext?.("2d");
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);

    if (this.#selection && this.#selection.w > 0 && this.#selection.h > 0) {
      const sel = this.#selection;
      // PixPin 风格暗色周围蒙版：选区内保持 100% 原网页亮度与清晰度。
      ctx.fillStyle = "rgba(15, 23, 42, 0.42)";
      ctx.beginPath();
      ctx.rect(0, 0, vw, vh);
      ctx.rect(sel.x, sel.y, sel.w, sel.h);
      ctx.fill("evenodd");

      this.#drawMatchedNodes(
        ctx,
        this.#matchedNodes,
        this.#matchedNodeBoxes,
        this.#matchedTranslatedSet
      );

      ctx.strokeStyle = "#209cee";
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.strokeRect(sel.x, sel.y, sel.w, sel.h);
    } else {
      ctx.fillStyle = "rgba(15, 23, 42, 0.08)";
      ctx.fillRect(0, 0, vw, vh);

      if (this.#hoverElement?.isConnected) {
        const box = this.#hoverElementBox;
        if (box && box.width > 0 && box.height > 0) {
          this.#drawMatchedNodes(
            ctx,
            this.#hoverMatches,
            this.#hoverMatchBoxes,
            this.#hoverTranslatedSet
          );
          ctx.fillStyle = "rgba(32, 156, 238, 0.08)";
          ctx.fillRect(box.left, box.top, box.width, box.height);
          ctx.strokeStyle = "#209cee";
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(box.left, box.top, box.width, box.height);
        }
      }
    }

    ctx.restore();
  }

  #drawMatchedNodes(ctx, nodes, boxesMap, translatedSet) {
    if (!nodes?.length) return;
    for (const node of nodes) {
      if (!node?.isConnected) continue;
      const box = boxesMap?.get(node);
      if (!box || box.width <= 0 || box.height <= 0) continue;
      const translated = translatedSet?.has(node) ?? false;
      ctx.fillStyle = translated
        ? "rgba(22, 163, 74, 0.1)"
        : "rgba(14, 165, 233, 0.1)";
      ctx.strokeStyle = translated ? "#16a34a" : "#0ea5e9";
      ctx.lineWidth = 1.5;
      ctx.setLineDash(translated ? [4, 3] : []);
      ctx.fillRect(box.left, box.top, box.width, box.height);
      ctx.strokeRect(box.left, box.top, box.width, box.height);
    }
  }
}

export function isAreaSelectElement(element) {
  return Boolean(element?.closest?.(`#${AREA_SELECT_OVERLAY_ID}`));
}
