import { logger } from "../log";
/**
 * @file imageHoverDetector.js
 * @description 网页图片悬停检测器：负责悬停识别合格 <img>并在图片外上方展示操作条，支持布局分析、线框点选与按需翻译。
 */

import {
  automaticLayoutRegions,
  isStaleAutomaticLayout,
  layoutDimensions,
  manualLayoutRegions,
  readLayoutBlob,
  watchImageSource,
} from "./layoutSelection";
import React from "react";
import ReactDOM from "react-dom/client";
import DualActionButton from "../../views/ImageTranslate/DualActionButton";
import ImageLayoutOverlay from "../../views/ImageTranslate/ImageLayoutOverlay";
import { sendBgMsg } from "../msg";
import {
  MSG_IMAGE_TRANSLATE_EXECUTE,
  MSG_IMAGE_TRANSLATE_CANCEL,
} from "../../config";
import { readImageAsBlob, blobToDataUrl } from "./imageReader";
import { downloadImageBlob } from "./downloadImage";
import { createImageTaskId } from "./taskId";
import { InlineImages } from "./inlineImage";
import {
  isApiConfigured,
  supportsApiCapability,
} from "../../config/serviceSelection";

export class ImageHoverDetector {
  #setting;
  #rule;
  #onOpenBox;
  #onToggleBox;
  #onToggleLayoutOverlay;
  #onActivateImage;
  #suspended = false;
  #isIframe;
  #i18n;

  #activeImage = null;
  #sourceWatcher = null;
  #hoverTimer = null;
  #hideTimer = null;
  #container = null;
  #reactRoot = null;
  #isPointerOnButtons = false;
  #layoutCache = new WeakMap();
  #managedLayout = false;
  #openRequest = null;
  #downloadVersion = 0;
  #inline = new InlineImages((image) => {
    if (this.#inline.get(image)?.status === "translated") {
      const cached = this.#layoutCache.get(image);
      if (cached) cached.visible = false;
      if (image === this.#activeImage) this.#showLayoutOverlay = false;
    }
    if (image === this.#activeImage) {
      // 节点换图后不能将旧线框按新地址重新缓存。
      this.#getCachedLayout(image);
      this.#renderButtons();
    }
  });

  // 布局分析状态
  #layoutState = "idle"; // "idle" | "loading" | "active"
  #layoutRegions = [];
  #showLayoutOverlay = true;
  #isPinned = false;
  #layoutTaskId = null;

  #handleMouseOver = null;
  #handleMouseOut = null;
  #handleScrollOrResize = null;
  #handleDocumentClick = null;
  #handleKeyDown = null;
  #mutationObserver = null;

  constructor({
    setting,
    rule,
    onOpenBox,
    onToggleBox,
    onToggleLayoutOverlay,
    onActivateImage,
    isIframe = false,
    i18n,
  }) {
    this.#setting = setting;
    this.#rule = rule;
    this.#onOpenBox = onOpenBox;
    this.#onToggleBox = onToggleBox;
    this.#onToggleLayoutOverlay = onToggleLayoutOverlay;
    this.#onActivateImage = onActivateImage;
    this.#isIframe = isIframe;
    this.#i18n = i18n || ((k, d) => d || k);

    if (this.#isIframe) return;

    this.#initContainer();
    this.#bindEvents();
  }

  get #enabled() {
    return this.#rule?.imageTransOpen !== "false";
  }

  get #minWidth() {
    const w = Number(this.#rule?.imageMinWidth);
    return Number.isFinite(w) && w > 0 ? w : 120;
  }

  get #minHeight() {
    const h = Number(this.#rule?.imageMinHeight);
    return Number.isFinite(h) && h > 0 ? h : 80;
  }

  #getActiveLayoutApi() {
    const apis = this.#setting?.transApis || [];
    const layoutApiSlug = this.#setting?.imageTranslateSetting?.layoutApiSlug;
    if (layoutApiSlug) {
      const match = apis.find(
        (a) =>
          !a.isDisabled &&
          isApiConfigured(a) &&
          supportsApiCapability(a, "analyzeLayout") &&
          a.apiSlug === layoutApiSlug
      );
      if (match) return match;
    }
    return undefined;
  }

  #initContainer() {
    this.#container = document.createElement("div");
    this.#container.className = "kt-image-hover-root notranslate";
    this.#container.style.cssText =
      "position: absolute; top: 0; left: 0; width: 0; height: 0; pointer-events: none; z-index: 2147483640;";
    document.body.appendChild(this.#container);
    this.#reactRoot = ReactDOM.createRoot(this.#container);
  }

  #bindEvents() {
    this.#handleMouseOver = (e) => {
      if (!this.#enabled || this.#suspended) return;
      const target = e.target;
      if (this.#isEligibleImage(target)) {
        this.#getCachedLayout(target);
        if (this.#activeImage === target && this.#isButtonsVisible()) {
          clearTimeout(this.#hideTimer);
          return;
        }

        clearTimeout(this.#hoverTimer);
        clearTimeout(this.#hideTimer);
        // 鼠标移入合格图片立即展示按钮组，消除延迟感
        this.#showButtonsForImage(target);
      }
    };

    this.#handleMouseOut = (e) => {
      const target = e.target;
      if (target === this.#activeImage && !this.#isPinned) {
        clearTimeout(this.#hoverTimer);
        this.#hideTimer = setTimeout(() => {
          if (!this.#isPointerOnButtons && !this.#isPinned) {
            this.#hideButtons();
          }
        }, 300);
      }
    };

    this.#handleScrollOrResize = () => {
      this.#inline.prune();
      if (this.#activeImage) {
        if (!this.#activeImage.isConnected) {
          this.#hideButtons(true);
        } else {
          this.#updateButtonPosition();
        }
      }
    };

    this.#handleDocumentClick = (e) => {
      if (!this.#isPinned || !this.#activeImage) return;
      if (
        e.target.closest?.(
          ".kt-image-hover-root, .kt-image-dual-btn-container, .kt-image-layout-overlay"
        )
      ) {
        return;
      }
      this.#hideButtons(true);
    };

    this.#handleKeyDown = (e) => {
      if (e.key === "Escape" && this.#isPinned) {
        this.#hideButtons(true);
      }
    };

    document.addEventListener("mouseover", this.#handleMouseOver, true);
    document.addEventListener("mouseout", this.#handleMouseOut, true);
    document.addEventListener("click", this.#handleDocumentClick, true);
    window.addEventListener("keydown", this.#handleKeyDown, true);
    window.addEventListener("scroll", this.#handleScrollOrResize, {
      passive: true,
      capture: true,
    });
    window.addEventListener("resize", this.#handleScrollOrResize, {
      passive: true,
    });

    this.#mutationObserver = new MutationObserver(() => {
      this.#inline.prune();
      if (this.#activeImage && !this.#activeImage.isConnected) {
        this.#hideButtons(true);
      }
    });
    this.#mutationObserver.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  #isEligibleImage(el) {
    if (!el || el.tagName !== "IMG") return false;
    if (el.closest?.(".notranslate, [translate='no'], .kt-image-hover-root"))
      return false;

    // 排除未完成加载或天然尺寸为 0 的图片
    if (!el.complete || el.naturalWidth === 0 || el.naturalHeight === 0)
      return false;

    // 检查排除选择器
    const ignoreSelector =
      this.#rule?.imageIgnoreSelector ||
      "[class*='logo'], [id*='logo'], [class*='icon'], [id*='icon'], [class*='avatar']";
    try {
      if (ignoreSelector && el.matches(ignoreSelector)) return false;
    } catch {}

    // 检查自定义匹配选择器
    const customSelector = this.#rule?.imageSelector;
    if (customSelector && customSelector !== "img") {
      try {
        if (!el.matches(customSelector)) return false;
      } catch {}
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < this.#minWidth || rect.height < this.#minHeight) {
      return false;
    }

    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      (parseFloat(style.opacity) === 0 &&
        this.#inline.get(el)?.status !== "translated" &&
        style.getPropertyValue("--kt-image-hover").trim() !== "1")
    ) {
      return false;
    }

    return true;
  }

  #showButtonsForImage(img) {
    // 右键打开翻译也会恢复悬停检测，按钮显示仍须遵守站点规则。
    if (!this.#enabled || !this.#isEligibleImage(img)) return;
    if (this.#activeImage !== img) {
      this.#hideButtons(true);
      const onSourceChange = () => {
        // 只重置选区和旧任务。重建工具栏会丢失鼠标移出时已安排的隐藏操作。
        this.#downloadVersion++;
        this.setLayoutState("idle");
        if (!img.complete || this.#activeImage !== img) return;
        if (!this.#isEligibleImage(img)) {
          this.#hideButtons(true);
          return;
        }
        this.#sourceWatcher.disconnect();
        this.#sourceWatcher = watchImageSource(img, onSourceChange);
      };
      this.#sourceWatcher = watchImageSource(img, onSourceChange);
      const cached = this.#getCachedLayout(img);
      if (cached) {
        this.#layoutState = "active";
        this.#layoutRegions = cached.regions;
        this.#showLayoutOverlay = cached.visible;
        this.#managedLayout = cached.managed;
        this.#isPinned = true;
      }
    }
    this.#activeImage = img;
    this.#renderButtons();
  }

  #getCachedLayout(image) {
    const cached = this.#layoutCache.get(image);
    if (
      cached &&
      (cached.source !== (image.currentSrc || image.src) ||
        isStaleAutomaticLayout(
          cached.regions,
          this.#setting?.imageTranslateSetting?.recognitionService
        ))
    ) {
      this.setLayoutState("idle", [], true, image);
      return undefined;
    }
    return cached;
  }

  #updateButtonPosition() {
    if (!this.#activeImage || !this.#isButtonsVisible()) return;
    this.#renderButtons();
  }

  async #downloadImage() {
    const image = this.#activeImage;
    const source = image?.currentSrc || image?.src;
    const version = this.#downloadVersion;
    const isCurrent = () =>
      image === this.#activeImage &&
      version === this.#downloadVersion &&
      source === (image?.currentSrc || image?.src);
    try {
      const { blob } = await readImageAsBlob(image, { maxEdge: Infinity });
      if (isCurrent()) downloadImageBlob(blob);
    } catch (err) {
      if (isCurrent()) throw err;
    }
  }

  async #handleLayoutClick(action) {
    if (this.#suspended || !this.#sourceWatcher?.isCurrent()) return;
    this.#onActivateImage?.(this.#activeImage);
    if (action === "cancel") {
      this.setLayoutState("idle");
      return;
    }

    if (action === "toggle") {
      this.#showLayoutOverlay = !this.#showLayoutOverlay;
      this.#onToggleLayoutOverlay?.(this.#showLayoutOverlay, this.#activeImage);
      this.#renderButtons();
      return;
    }

    if (action === "start") {
      this.#inline.clear(this.#activeImage);
      const activeApi = this.#getActiveLayoutApi();
      if (!activeApi) {
        // 未配置布局服务，弹窗提示并引导
        alert(
          this.#i18n(
            "image_no_layout_service_tip",
            "未配置界面分析服务，请在上方选择或前往设置"
          )
        );
        this.#openBox("menu");
        return;
      }

      this.#layoutState = "loading";
      this.#isPinned = true;
      this.#renderButtons();

      const taskId = createImageTaskId();
      this.#layoutTaskId = taskId;
      const isCurrent = () =>
        this.#layoutTaskId === taskId && this.#sourceWatcher?.isCurrent();
      try {
        const blob = await readLayoutBlob(this.#activeImage);
        if (!isCurrent()) return;
        const dataUrl = await blobToDataUrl(blob);
        if (!isCurrent()) return;
        const res = await sendBgMsg(MSG_IMAGE_TRANSLATE_EXECUTE, {
          taskId,
          action: "layout",
          dataUrl,
          scene: this.#setting?.imageTranslateSetting,
        });

        if (!isCurrent()) return;
        this.#layoutRegions = manualLayoutRegions(res, this.#i18n);
        this.#layoutState = "active";
        this.#showLayoutOverlay = true;
      } catch (err) {
        if (isCurrent()) {
          logger
            .child("image-translate")
            .warn("[ImageHoverDetector] Layout analysis error:", err);
          alert(
            err?.message ||
              this.#i18n("image_process_failed", "分析布局失败，请重试")
          );
          this.#layoutState = "idle";
          this.#isPinned = false;
        }
      } finally {
        if (this.#layoutTaskId === taskId) {
          this.#layoutTaskId = null;
          this.#renderButtons();
        }
      }
    }
  }

  #toggleRegion(index) {
    if (!this.#layoutRegions[index]) return;
    this.#inline.clear(this.#activeImage);
    automaticLayoutRegions.delete(this.#layoutRegions);
    this.#layoutRegions[index] = {
      ...this.#layoutRegions[index],
      enabled: this.#layoutRegions[index].enabled === false,
    };
    this.#renderButtons();
  }

  #cacheLayout() {
    if (this.#layoutState === "active" && this.#sourceWatcher?.isCurrent()) {
      this.#layoutCache.set(this.#activeImage, {
        source: this.#activeImage.currentSrc || this.#activeImage.src,
        regions: this.#layoutRegions,
        visible: this.#showLayoutOverlay,
        managed: this.#managedLayout,
      });
    }
  }

  #translateInline() {
    const image = this.#activeImage;
    if (
      this.#suspended ||
      !this.#sourceWatcher?.isCurrent() ||
      this.#layoutState === "loading"
    )
      return;
    const previous = this.#inline.get(image);
    if (previous) {
      this.#inline.clear(image);
      if (previous.status !== "error") return;
    }
    // 收回面板管理的线框，原位翻译期间仍可通过菜单查看完整面板。
    this.#onActivateImage?.(image, { inline: true });
    const regions =
      this.#layoutState === "active" ? this.#layoutRegions : undefined;
    return this.#inline.translate(
      image,
      this.#setting?.imageTranslateSetting,
      regions,
      this.#i18n
    );
  }

  async #openBox(action) {
    if (this.#suspended || !this.#sourceWatcher?.isCurrent()) return;
    if (action === "menu" && this.#onToggleBox?.(this.#activeImage)) return;
    if (this.#openRequest) return;
    const imageElement = this.#activeImage;
    this.#inline.clear(imageElement);
    const selectedRegions =
      this.#layoutState === "active" ? this.#layoutRegions : null;
    const request = {};
    this.#openRequest = request;
    this.#isPinned = true;
    try {
      await this.#onOpenBox?.({
        imageElement,
        action,
        selectedRegions,
        showLayoutOverlay: this.#showLayoutOverlay,
        isCurrent: () =>
          this.#openRequest === request && this.#activeImage === imageElement,
      });
    } finally {
      if (this.#openRequest === request) this.#openRequest = null;
    }
  }

  #renderButtons() {
    if (!this.#activeImage || !this.#reactRoot) return;
    this.#cacheLayout();

    const rect = this.#activeImage.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      this.#hideButtons(true);
      return;
    }

    // 按钮组移到图片外上方（留 6px 间隙）
    const btnHeight = 30;
    let top = rect.top + window.scrollY - btnHeight - 6;
    const left = rect.right + window.scrollX;

    // 如果图片贴近顶端，上方不足 36px，则降级放置在图片下方外部
    if (rect.top < btnHeight + 8) {
      top = rect.bottom + window.scrollY + 6;
    }

    const hasLayoutService = Boolean(this.#getActiveLayoutApi());
    const inline = this.#inline.get(this.#activeImage);

    this.#reactRoot.render(
      <>
        {/* 原图交互式线框层 */}
        {this.#layoutState === "active" && !this.#managedLayout && (
          <ImageLayoutOverlay
            regions={this.#layoutRegions}
            imageRect={rect}
            {...layoutDimensions(this.#activeImage)}
            visible={this.#showLayoutOverlay}
            onToggleRegion={(idx) => this.#toggleRegion(idx)}
          />
        )}

        {/* 外置悬浮操作栏 */}
        <DualActionButton
          style={{
            top: `${Math.max(0, top)}px`,
            left: `${Math.max(0, left)}px`,
            transform: "translateX(-100%)",
          }}
          visible={true}
          i18n={this.#i18n}
          layoutState={this.#layoutState}
          showLayoutOverlay={this.#showLayoutOverlay}
          hasLayoutService={hasLayoutService}
          onMouseEnter={() => {
            this.#isPointerOnButtons = true;
            clearTimeout(this.#hideTimer);
          }}
          onMouseLeave={() => {
            this.#isPointerOnButtons = false;
            if (!this.#isPinned) {
              this.#hideTimer = setTimeout(() => {
                if (!this.#isPinned) {
                  this.#hideButtons();
                }
              }, 300);
            }
          }}
          onMenuClick={() => this.#openBox("menu")}
          onLayoutClick={(action) => this.#handleLayoutClick(action)}
          onTranslateClick={() => this.#translateInline()}
          translateState={inline?.status}
          translateError={inline?.error}
          onDismissError={() => {
            if (inline) inline.error = "";
            this.#renderButtons();
          }}
          onDownloadClick={() => this.#downloadImage()}
        />
      </>
    );
  }

  #isButtonsVisible() {
    return Boolean(this.#activeImage);
  }

  suspend() {
    this.#suspended = true;
    this.#hideButtons(true);
    this.#inline.clearAll({ pendingOnly: true });
  }

  resume(imageElement = null) {
    this.#suspended = false;
    if (imageElement) this.#showButtonsForImage(imageElement);
  }

  #hideButtons(force = false) {
    if (this.#isPinned && !force) return;
    this.#downloadVersion++;
    clearTimeout(this.#hoverTimer);
    clearTimeout(this.#hideTimer);
    if (this.#layoutTaskId) {
      sendBgMsg(MSG_IMAGE_TRANSLATE_CANCEL, { taskId: this.#layoutTaskId });
      this.#layoutTaskId = null;
    }
    this.#cacheLayout();
    this.#sourceWatcher?.disconnect();
    this.#sourceWatcher = null;
    this.#openRequest = null;
    this.#managedLayout = false;
    this.#activeImage = null;
    this.#isPointerOnButtons = false;
    this.#isPinned = false;
    this.#layoutState = "idle";
    this.#layoutRegions = [];
    this.#showLayoutOverlay = true;
    this.#reactRoot?.render(null);
  }

  setLayoutState(
    state,
    regions = [],
    showOverlay = true,
    imageElement = this.#activeImage,
    managed = false
  ) {
    if (imageElement) {
      if (state === "active") {
        this.#layoutCache.set(imageElement, {
          source: imageElement.currentSrc || imageElement.src,
          regions,
          visible: showOverlay,
          managed,
        });
      } else {
        this.#layoutCache.delete(imageElement);
      }
    }
    if (imageElement !== this.#activeImage) return;
    if (state === "idle") {
      this.#openRequest = null;
      if (this.#layoutTaskId) {
        sendBgMsg(MSG_IMAGE_TRANSLATE_CANCEL, { taskId: this.#layoutTaskId });
        this.#layoutTaskId = null;
      }
    }
    this.#layoutState = state;
    this.#layoutRegions = regions;
    this.#showLayoutOverlay = showOverlay;
    this.#managedLayout = managed;
    this.#isPinned = state === "active";
    if (this.#isButtonsVisible()) {
      this.#renderButtons();
    }
  }

  updateConfig(setting, rule) {
    const sceneChanged =
      JSON.stringify(this.#setting?.imageTranslateSetting) !==
      JSON.stringify(setting?.imageTranslateSetting);
    const previousLayout = JSON.stringify([
      this.#setting?.imageTranslateSetting?.layoutApiSlug,
      this.#getActiveLayoutApi(),
    ]);
    this.#setting = setting;
    this.#rule = rule;
    if (sceneChanged || !this.#enabled) this.#inline.clearAll();
    const layoutChanged =
      previousLayout !==
      JSON.stringify([
        setting?.imageTranslateSetting?.layoutApiSlug,
        this.#getActiveLayoutApi(),
      ]);
    if (layoutChanged) {
      this.#layoutCache = new WeakMap();
      this.setLayoutState("idle");
    } else if (this.#activeImage) {
      this.#getCachedLayout(this.#activeImage);
    }
    if (!this.#enabled) {
      this.#hideButtons(true);
    }
    return layoutChanged;
  }

  destroy() {
    this.#hideButtons(true);
    this.#inline.clearAll();
    if (this.#handleMouseOver) {
      document.removeEventListener("mouseover", this.#handleMouseOver, true);
      document.removeEventListener("mouseout", this.#handleMouseOut, true);
      document.removeEventListener("click", this.#handleDocumentClick, true);
      window.removeEventListener("keydown", this.#handleKeyDown, true);
      window.removeEventListener("scroll", this.#handleScrollOrResize, true);
      window.removeEventListener("resize", this.#handleScrollOrResize);
    }
    this.#mutationObserver?.disconnect();
    this.#reactRoot?.unmount();
    this.#container?.remove();
    this.#container = null;
    this.#reactRoot = null;
  }
}
