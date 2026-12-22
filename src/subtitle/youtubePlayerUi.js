import { APP_NAME } from "../config";
import DomManager from "../libs/domManager.js";
import { createLogoSVG } from "../libs/svg.js";
import { Menus } from "./Menus.js";
import { isMobileYoutube } from "./youtubeCaptionSource";
import {
  retainFocusModality,
  releaseFocusModality,
  scriptFocus,
} from "../hooks/focusModality";
import { asrFeedbackEvents } from "./asr/status";

/**
 * YouTube 播放器 UI 层。
 * 只负责按钮、菜单、通知气泡和原生字幕窗口的 DOM 操作，不处理字幕数据和翻译流程。
 */

export const VIDEO_SELECTOR = "#container video";
export const CONTROLS_SELECTOR = ".ytp-right-controls";
export const YT_CAPTION_SELECTOR = "#ytp-caption-window-container";
export const YT_AD_SELECTOR = ".video-ads";
// 桌面版 CC 按钮优先；手机版 CC 是 ytm-closed-captioning-button 内的
// button.ytmClosedCaptioningButtonButton，aria-label 实测为
// "Subtitles/CC turned off"（不含「字幕/Captions」），故按 class 与
// Subtitles/CC 字样兜底，找不到时 provider 按无 CC 按钮处理。
export const YT_SUBTITLE_BUTTON_SELECTOR =
  'button.ytp-subtitles-button, button.ytmClosedCaptioningButtonButton, button[aria-label*="Subtitles/CC" i], button[aria-label*="字幕"], button[aria-label*="Captions" i]';

/**
 * 查找原生 CC 按钮。桌面版 CC 在播放器内部；手机版的控制栏是播放器的
 * 兄弟节点，需上溯到 #player-container-id/.player-container/ytm-watch 后
 * 再到控制栏内查找，不能只在 player 内 querySelector。
 *
 * @param {Element|null} player YouTube 播放器节点。
 * @param {string} [href] 当前页面地址（测试可直接传入）。
 * @returns {HTMLElement|null}
 */
export function findYoutubeCcButton(player, href = window.location.href) {
  if (!player) return null;
  const own = player.querySelector(YT_SUBTITLE_BUTTON_SELECTOR);
  if (own) return own;
  if (!isMobileYoutube(href)) return null;
  for (let node = player.parentElement; node; node = node.parentElement) {
    if (node.matches?.("#player-container-id, .player-container, ytm-watch")) {
      return node.querySelector(YT_SUBTITLE_BUTTON_SELECTOR);
    }
  }
  return null;
}
// 手机版顶部控制栏实测结构（m.youtube.com，2025-08 前端）：
// #player-container-id > #player-control-container > ytm-custom-control >
// ytm-watch-player-controls > #player-control-overlay >
// .player-controls-content > player-top-controls > .player-controls-top >
// player-autonav-toggle / yt-closed-captions-toggle-button /
// div > button.icon-button.player-settings-icon[aria-label="Playback Settings"]
// 注意控制栏与 .html5-video-player 是兄弟节点，不在其内部，
// 定位时必须先上溯到播放器外层容器再向下找。
export const YT_MOBILE_TOP_BAR_SELECTOR =
  "player-top-controls .player-controls-top, .player-controls-top";
const YT_MOBILE_CC_WRAPPER_SELECTOR =
  "yt-closed-captions-toggle-button, ytm-closed-captioning-button";
const YT_MOBILE_SETTINGS_SELECTOR =
  'button.player-settings-icon, button[aria-label*="Playback Settings" i], button[aria-label*="设置"], button[aria-label*="Settings" i]';
export const YT_HOLD_2X_STYLE_ID = "kiss-youtube-hold-2x-style";
export const YT_HOLD_2X_CLASS = "kiss-yt-hold-2x";
// 常驻去压暗类：开关开启期间一直挂在 html 上，把控制层各层的
// 背景/渐变永久设透明（控件本身保留）。真机反馈松手仍闪压暗，
// 说明靠松手时序撤隐藏不可靠（fadein 可能松手后才被重新加上、
// 或压暗不在 overlay 本层）；常驻去掉压暗层后，无论控制层何时
// 显示都不压暗，松手自然不闪，同 App 式体验。
export const YT_NO_DIM_CLASS = "kiss-yt-no-dim";
// 预隐藏类：长按识别前先把控制层藏好，避免 YouTube 先 fadein
// 显示控制层、我们等 ratechange 才隐藏造成的闪烁（真机反馈）。
export const YT_HOLD_PREHIDE_CLASS = "kiss-yt-hold-prehide";
// 按住静止超过该时长即预隐藏：须早于 YouTube 长按倍速的识别
// 时机（约 500ms 量级），又要晚于正常点按/双击的按下时长，
// 320ms 是两者之间的折中；点按在阈值前松手不受影响。
export const YT_HOLD_PREHIDE_MS = 320;
// 松手后继续隐藏控制层的时长：松手后 YouTube 可能仍是 fadein
// 显示态、也可能在松手后才重新 fadein 显示再淡出（真机仍闪，
// 旧版等 fadein 移除的假设不成立）。故松手后固定保持隐藏满
// 该时长再恢复，覆盖重新显示的窗口；新点按立即取消恢复。
export const YT_HOLD_RELEASE_MS = 800;
// 按住期间移动超过该距离视为拖动/滑动手势，取消预隐藏，
// 避免拖进度条、上下滑推荐时控制层被藏掉。
const YT_HOLD_MOVE_CANCEL_PX = 12;
export const YT_CAPTION_STYLE_ID = "kiss-youtube-native-captions-style";
const YT_PLAYER_CAPTIONS_HIDDEN_ATTR = "data-kiss-native-captions-hidden";
const YT_CAPTION_HIDDEN_ATTR = "data-kiss-native-caption-hidden";

/**
 * 异步等待目标 DOM 元素挂载并执行回调。
 *
 * @param {string} selector CSS 选择器。
 * @param {function(HTMLElement): void} callback 找到元素后的回调函数。
 * @returns {void}
 */
export function waitForElement(selector, callback) {
  const element = document.querySelector(selector);
  if (element) {
    callback(element);
    return;
  }

  const observer = new MutationObserver((mutations, obs) => {
    const targetNode = document.querySelector(selector);
    if (targetNode) {
      obs.disconnect();
      callback(targetNode);
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });
}

/**
 * 管理 YouTube 播放器上的 Kiss Translator 按钮、菜单和通知。
 */
export class YouTubePlayerUi {
  #getSetting;
  #getMenuProps;
  #getVideoEl;
  #toggleButton = null;
  #isMenuShow = false;
  #menuManager = null;
  #notificationEl = null;
  #notificationTimeout = null;
  #topContainer = null;
  #progressEl = null;
  #progressLabel = null;
  #progressBar = null;
  #progressSignature;
  #feedbackEvents = new Set();
  #feedbackSession;
  #countdownTimer;
  #pendingNotification = null;
  #notificationErrorUntil = 0;
  #menuFrame;
  #resizeObserver;
  // 按钮落点：desktop=桌面控制栏，topbar=手机版顶部控制栏 CC 旁，
  // overlay=右下角浮动兜底。菜单弹出方向随落点调整。
  #placement = null;
  // 长按 2 倍速状态：手机版长按时 YouTube 会把整个控制层
  // （#player-control-overlay.fadein，含压暗背景、进度条、底部操作）
  // 一起调出，遮挡画面（真机反馈）。识别到「手指按住期间倍速跳到
  // 2x」后隐藏该层内容、只留自绘 2x 胶囊标志（同 App），松手恢复。
  #holdPointer = false;
  #holdPointerId = null;
  #holdPointerKind = null;
  #holdRateBefore = null;
  #holdPrehide = false;
  #holdPrehideTimer = null;
  #holdStartX = null;
  #holdStartY = null;
  #hold2xActive = false;
  #hold2xBadge = null;
  #holdReleaseTimer = null;
  #holdVideoEl = null;
  #holdWatching = false;

  // 手机版 logo 固定 24px 且 display:block，避免 SVG 作为 inline
  // 元素按文字基线排版时在按钮内偏上/留行高空隙，与 CC 图标
  // （约 24px 量级）视觉大小一致。桌面版保持原样不回归。
  #createLogo(isSelected = false) {
    const logo = createLogoSVG({ isSelected });
    if (this.#placement !== "desktop") {
      Object.assign(logo.style, {
        display: "block",
        width: "24px",
        height: "24px",
        flex: "none",
      });
    }
    return logo;
  }

  closeMenu = () => {
    this.#isMenuShow = false;
    this.#removeOutsideCloseListeners();
    this.#menuManager?.hide();
    this.#toggleButton?.setAttribute("aria-expanded", "false");
    this.#toggleButton?.replaceChildren(this.#createLogo());
    scriptFocus(this.#toggleButton ?? null);
    cancelAnimationFrame(this.#menuFrame);
  };

  // 菜单外点击关闭（真机反馈：原先只能再点一次开关关闭）。
  // capture 阶段监听 document 的 pointerdown/touchstart：点在菜单宿主
  // 与开关按钮之外即关闭。开关按钮本身要放行，否则点按钮关闭时
  // 会先被外点关闭、紧接着 click 又把菜单打开（打架）。
  // 不 preventDefault/stopPropagation，外点本身的操作照常生效。
  #onOutsidePointerDown = (event) => {
    if (!this.#isMenuShow) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("#kiss-subtitle-menus, .kiss-subtitle-controls")
    )
      return;
    if (this.#toggleButton?.contains(target)) return;
    this.closeMenu();
  };

  #addOutsideCloseListeners() {
    document.addEventListener("pointerdown", this.#onOutsidePointerDown, {
      capture: true,
    });
    document.addEventListener("touchstart", this.#onOutsidePointerDown, {
      capture: true,
      passive: true,
    });
  }

  #removeOutsideCloseListeners() {
    document.removeEventListener("pointerdown", this.#onOutsidePointerDown, {
      capture: true,
    });
    document.removeEventListener("touchstart", this.#onOutsidePointerDown, {
      capture: true,
    });
  }

  // 手机版菜单门户：菜单宿主原本挂在顶部栏按钮容器内，被控制栏的
  // 层叠上下文困住——z-index 拉满也盖不过播放器中央暂停/下一个图标，
  // 点击与滑动还会穿透到播放器手势层（真机反馈）。故打开时把宿主
  // 移到顶层：非全屏挂 document.body，全屏必须挂进全屏元素内部
  // （全屏顶层只渲染全屏元素子树，挂 body 会看不见）。
  #portalMenu = () => {
    const host = document.getElementById("kiss-subtitle-menus");
    if (!host || this.#placement === "desktop") return host;
    const fs = document.fullscreenElement;
    // 全屏元素若是 video 本身，其子节点不渲染，退回 body（此时按钮
    // 本身也不在全屏画面内，无可挽回）。
    const parent = fs && fs.tagName !== "VIDEO" ? fs : document.body;
    if (host.parentElement !== parent) parent.appendChild(host);
    if (!host.dataset.kissMenuGuard) {
      host.dataset.kissMenuGuard = "1";
      // 阻止菜单内点击/滑动冒泡到 YouTube 的 document 级手势处理：
      // 否则点菜单会先触发播放器、菜单内上滑会误推推荐视频。
      // 只 stopPropagation 不 preventDefault，菜单自身滚动照常；
      // React 根监听在宿主本身且注册更早，菜单内交互不受影响。
      for (const type of [
        "touchstart",
        "touchmove",
        "touchend",
        "pointerdown",
        "pointerup",
        "click",
        "wheel",
      ]) {
        host.addEventListener(type, (event) => event.stopPropagation(), {
          passive: true,
        });
      }
    }
    Object.assign(host.style, {
      position: "fixed",
      zIndex: "2147483647",
      pointerEvents: "auto",
      touchAction: "pan-y",
      overscrollBehavior: "contain",
    });
    return host;
  };

  #fitMenu = () => {
    if (!this.#isMenuShow) return;
    const host = this.#portalMenu();
    const menu = host?.querySelector("[role=dialog]");
    const player = this.#playerEl();
    if (menu) {
      menu.style.zIndex = "2147483647";
      menu.style.pointerEvents = "auto";
      if (this.#placement !== "desktop") {
        // 手机版：宿主 fixed 贴按钮下方，菜单本体改为普通流式布局，
        // 自身可纵向滚动且不把滚动链传给页面/播放器。
        const vw = window.innerWidth || 360;
        const vh = window.innerHeight || 640;
        const width = Math.min(250, vw - 16);
        const btn = this.#toggleButton?.getBoundingClientRect();
        const playerRect = player?.getBoundingClientRect();
        // 控制栏自动隐藏时按钮矩形仍在原位；矩形为零（未布局）时
        // 退到播放器顶部下方。
        const anchorBottom =
          btn?.height > 0 ? btn.bottom : (playerRect?.top ?? 0) + 48;
        const anchorRight =
          btn?.width > 0 ? btn.right : (playerRect?.right ?? vw) - 8;
        const top = Math.min(Math.max(anchorBottom + 8, 8), vh - 68);
        const left = Math.min(
          Math.max(anchorRight - width, 8),
          Math.max(8, vw - width - 8)
        );
        Object.assign(host.style, {
          top: `${top}px`,
          left: `${left}px`,
          width: `${width}px`,
        });
        Object.assign(menu.style, {
          position: "relative",
          left: "auto",
          right: "auto",
          top: "auto",
          bottom: "auto",
          transform: "none",
          boxSizing: "border-box",
          width: `${width}px`,
          maxWidth: `${vw - 16}px`,
          maxHeight: `${Math.max(60, vh - top - 8)}px`,
          overflowY: "auto",
          touchAction: "pan-y",
          overscrollBehavior: "contain",
        });
        return;
      }
      menu.style.touchAction = "manipulation";
    }
    if (menu && player) {
      const bounds = player.getBoundingClientRect();
      menu.style.maxHeight = `${Math.max(60, bounds.height - 80)}px`;
      menu.style.maxWidth = `${Math.max(100, bounds.width - 24)}px`;
      const rect = menu.getBoundingClientRect();
      let offset = Number(menu.dataset.offset || 0);
      if (rect.right > bounds.right - 8)
        offset -= rect.right - bounds.right + 8;
      if (rect.left < bounds.left + 8) offset += bounds.left + 8 - rect.left;
      menu.dataset.offset = String(offset);
      menu.style.transform = `translateX(${offset}px)`;
    }
  };

  /**
   * 创建播放器 UI 管理器。
   *
   * @param {object} param0 参数对象。
   * @param {Function} param0.getSetting 获取当前字幕设置的函数。
   * @param {Function} param0.getMenuProps 获取菜单 React props 的函数。
   * @param {Function} param0.getVideoEl 获取当前 video DOM 的函数。
   */
  constructor({ getSetting, getMenuProps, getVideoEl }) {
    this.#getSetting = getSetting;
    this.#getMenuProps = getMenuProps;
    this.#getVideoEl = getVideoEl;
  }

  // 播放器容器：桌面版是 .html5-video-player；手机版没有该结构时退到
  // video 的祖先容器（ytm-player/#player 等），保证菜单/通知有定位基准。
  #playerEl() {
    const video = this.#getVideoEl();
    return (
      video?.closest(".html5-video-player, ytm-player, #player") ||
      video?.parentElement?.parentElement ||
      video?.parentElement ||
      null
    );
  }

  /**
   * 更新菜单组件的 props。
   *
   * @returns {void}
   */
  updateMenuProps() {
    if (this.#menuManager && this.#isMenuShow) {
      this.#menuManager.updateProps({
        ...this.#getMenuProps(),
        onClose: this.closeMenu,
      });
    }
  }

  /**
   * 向 YouTube 右侧控制栏注入 Kiss Translator 字幕菜单按钮。
   *
   * @param {HTMLElement|null} ytControls YouTube 原生右侧控制栏容器。
   * @returns {void}
   */
  // 手机版定位搜索根：控制栏 #player-control-container 与
  // .html5-video-player 同在 #player-container-id 下互为兄弟，只在
  // ytControls（播放器）内部找永远找不到 CC/齿轮——真机回退右下角的
  // 根因。先上溯外层容器，再退到整个文档兜底。
  #mobileSearchRoot(ytControls) {
    // 不能用 closest(多选)：它取最近祖先，会先命中内层 #player 而非
    // 同时含播放器与控制栏的外层容器。逐级上溯，取第一个含顶部栏
    // 或 CC 按钮的祖先；都没有时退到最外层已知容器/文档。
    let fallback = null;
    for (let node = ytControls; node; node = node.parentElement) {
      if (node.matches?.("#player-container-id, .player-container, ytm-watch"))
        fallback ??= node;
      if (
        node.querySelector?.(
          `${YT_MOBILE_TOP_BAR_SELECTOR}, ${YT_MOBILE_CC_WRAPPER_SELECTOR}`
        )
      )
        return node;
    }
    return fallback || document;
  }

  // 锚点元素在顶部栏中的直接子级包装（CC 外层是
  // yt-closed-captions-toggle-button，齿轮外层是 div），按钮插到该
  // 包装左侧才与自动播放/CC/齿轮同排，而不是塞进包装内部。
  #topBarChild(topBar, element) {
    let node = element;
    while (node && node.parentElement !== topBar) node = node.parentElement;
    return node;
  }

  // 手机版顶部控制栏定位，按可靠性排序：
  // 1) .player-controls-top 内的 CC 包装左侧；
  // 2) 同栏设置齿轮包装左侧；3) 自动播放开关右侧；
  // 4) 顶部栏存在但按钮都不认识时追加到栏尾；
  // 5) 无顶部栏时按几何位置找播放器右上角按钮簇，插到其最左按钮前。
  // 都找不到返回 null 走右下角浮动兜底。
  #mobileTopBarAnchor(ytControls) {
    const root = this.#mobileSearchRoot(ytControls);
    const topBar = root.querySelector(YT_MOBILE_TOP_BAR_SELECTOR);
    if (topBar) {
      const cc =
        topBar.querySelector(YT_MOBILE_CC_WRAPPER_SELECTOR) ||
        topBar.querySelector(YT_SUBTITLE_BUTTON_SELECTOR);
      const ccChild = cc && this.#topBarChild(topBar, cc);
      if (ccChild) return { parent: topBar, before: ccChild };
      const gear = topBar.querySelector(YT_MOBILE_SETTINGS_SELECTOR);
      const gearChild = gear && this.#topBarChild(topBar, gear);
      if (gearChild) return { parent: topBar, before: gearChild };
      const autonav = topBar.querySelector(
        "player-autonav-toggle, button.ytm-autonav-toggle-button-container"
      );
      const autonavChild = autonav && this.#topBarChild(topBar, autonav);
      if (autonavChild)
        return { parent: topBar, before: autonavChild.nextSibling };
      return { parent: topBar, before: null };
    }
    // 无顶部栏容器时按 CC/齿轮按钮本身定位（DOM 变体兜底）：
    // 插到 CC 包装（或按钮）左侧，仍与原生按钮同排。
    const ccBtn = root.querySelector(YT_SUBTITLE_BUTTON_SELECTOR);
    const ccWrap = ccBtn?.closest(YT_MOBILE_CC_WRAPPER_SELECTOR) || ccBtn;
    if (ccWrap?.parentElement)
      return { parent: ccWrap.parentElement, before: ccWrap };
    const gearBtn = root.querySelector(YT_MOBILE_SETTINGS_SELECTOR);
    if (gearBtn?.parentElement)
      return { parent: gearBtn.parentElement, before: gearBtn };
    // 几何兜底：播放器顶部 64px 内、右半区的可见小按钮视为顶部栏按钮簇。
    const player = this.#playerEl() || ytControls;
    const bounds = player.getBoundingClientRect?.();
    if (bounds?.width > 0) {
      const cluster = [
        ...root.querySelectorAll("button, [role=button]"),
      ].filter((el) => {
        if (el.closest(".kiss-subtitle-controls")) return false;
        const rect = el.getBoundingClientRect();
        return (
          rect.width >= 20 &&
          rect.width <= 72 &&
          rect.height >= 20 &&
          rect.height <= 72 &&
          rect.top >= bounds.top - 4 &&
          rect.top <= bounds.top + 64 &&
          rect.left >= bounds.left + bounds.width / 2
        );
      });
      if (cluster.length) {
        cluster.sort(
          (a, b) =>
            a.getBoundingClientRect().left - b.getBoundingClientRect().left
        );
        const first = cluster[0];
        if (first.parentElement)
          return { parent: first.parentElement, before: first };
      }
    }
    return null;
  }

  // 把已创建的按钮容器放到指定落点（顶部栏或右下角浮动），
  // 迁移/重建后重插共用，避免重复创建菜单挂载。
  #placeKissControls(kissControls, ytControls, anchor) {
    if (anchor) {
      Object.assign(kissControls.style, {
        position: "relative",
        bottom: "",
        right: "",
        height: "40px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        // 顶栏比 40px 高时容器若顶对齐，图标中心会比同排
        // CC/齿轮高一截（真机截图偏上）；alignSelf 居中后
        // 与原生按钮同中心线。父栏非 flex 时靠 verticalAlign。
        alignSelf: "center",
        verticalAlign: "middle",
        lineHeight: "0",
        fontSize: "0",
        margin: "0",
        flex: "none",
        zIndex: 2147483647,
        pointerEvents: "auto",
      });
      anchor.parent.insertBefore(kissControls, anchor.before);
      this.#placement = "topbar";
    } else {
      if (getComputedStyle(ytControls).position === "static")
        ytControls.style.position = "relative";
      Object.assign(kissControls.style, {
        position: "absolute",
        bottom: "48px",
        right: "12px",
        height: "40px",
        display: "",
        zIndex: 2147483647,
        pointerEvents: "auto",
      });
      ytControls.prepend(kissControls);
      this.#placement = "overlay";
    }
  }

  // 当前手势对应的触点坐标：pointer 事件直接用事件本身，touch 事件按
  // 记录的 identifier 找对应触点，避免多指时取错手指。
  #holdPoint(event) {
    if (this.#holdPointerKind !== "touch") return event;
    for (const list of [event.changedTouches, event.touches]) {
      if (!list) continue;
      for (const touch of list) {
        if (
          this.#holdPointerId === null ||
          touch.identifier === this.#holdPointerId
        )
          return touch;
      }
    }
    return null;
  }

  // 只接受触发本次长按的那根手指的事件；第二根手指抬起/移动不能结束
  // 或取消第一根手指的长按状态。
  #holdEventMatches(event) {
    if (!this.#holdPointer) return false;
    if (this.#holdPointerKind === "pointer") {
      if (!event.type?.startsWith("pointer")) return false;
      if (this.#holdPointerId === null) return event.pointerId === undefined;
      return event.pointerId === this.#holdPointerId;
    }
    if (this.#holdPointerKind === "touch") {
      if (!event.type?.startsWith("touch")) return false;
      if (this.#holdPointerId === null) return true;
      const changed = event.changedTouches
        ? Array.from(event.changedTouches)
        : [];
      if (changed.length)
        return changed.some(
          (touch) => touch.identifier === this.#holdPointerId
        );
      const touches = event.touches ? Array.from(event.touches) : [];
      return touches.some((touch) => touch.identifier === this.#holdPointerId);
    }
    return false;
  }

  // 按住起点：只认播放器区域内、且不属于 KISS 浮层/控件的触摸；记录当前
  // 指针（pointerId 或 touch identifier）以便多指时只跟随真正触发长按的
  // 那根手指。记录按住前的倍速，用于区分长按临时 2x 与常设 2x。
  #onHoldPointerDown = (event) => {
    // 开关默认关（大设置「长按倍速不压暗」），只有用户明确开启才生效；
    // 旧存档缺少该键（undefined）按默认关闭处理。
    if (this.#getSetting().hold2xNoDim !== true) return;
    if (this.#placement === "desktop" || this.#holdPointer) return;
    // 松手保持隐藏期间用户新点按（想调出控制栏）：立即恢复，
    // 不能让保持隐藏挡住这次点按的控制栏显示。已有手势按住时不打断。
    if (this.#holdReleaseTimer) this.#endHoldRelease();
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (
      target.closest(
        ".kiss-subtitle-controls, #kiss-subtitle-menus, .kiss-caption-container, .kiss-caption-window"
      )
    )
      return;
    const container =
      document.getElementById("player-container-id") || this.#playerEl();
    if (!container?.contains(target)) return;
    const isTouch = event.type === "touchstart";
    const initialTouch = isTouch ? event.changedTouches?.[0] : null;
    this.#holdPointer = true;
    this.#holdPointerKind = isTouch ? "touch" : "pointer";
    this.#holdPointerId = isTouch
      ? (initialTouch?.identifier ?? null)
      : (event.pointerId ?? null);
    this.#holdRateBefore = this.#getVideoEl()?.playbackRate ?? null;
    // 预隐藏只针对视频画面区的长按：按下点落在按钮/进度条/顶部栏/
    // 底部操作区时不预隐藏，否则拖进度条、按住按钮时控制层会被
    // 藏掉。常设 2x 同样不预隐藏（点按调控制栏保持原样）。
    if (
      this.#holdRateBefore === null ||
      this.#holdRateBefore >= 1.9 ||
      target.closest(
        'button, a, input, [role="slider"], .player-controls-pb, .player-controls-bottom, .player-controls-top, player-top-controls'
      )
    )
      return;
    const point = this.#holdPoint(event);
    this.#holdStartX = point?.clientX ?? null;
    this.#holdStartY = point?.clientY ?? null;
    // 样式提前注入：预隐藏/正式隐藏时只需切 class，不再临时建
    // style 节点，少一帧样式重算。
    this.#ensureHoldStyle();
    clearTimeout(this.#holdPrehideTimer);
    this.#holdPrehideTimer = setTimeout(() => {
      this.#holdPrehideTimer = null;
      // 到点时仍按住且未进 2x：先藏控制层。之后 YouTube 长按
      // 识别时 fadein 的控制层从一开始就不可见，无闪烁；若最终
      // 没进倍速（提前松手等），松手时恢复。
      if (this.#holdPointer && !this.#hold2xActive) this.#setHoldPrehide(true);
    }, YT_HOLD_PREHIDE_MS);
  };

  // 按住期间移动：超过阈值视为拖动/滑动，取消预隐藏（已进 2x
  // 时不取消，YouTube 长按倍速中手指滑动仍保持倍速）。
  #onHoldPointerMove = (event) => {
    if (!this.#holdEventMatches(event) || this.#hold2xActive) return;
    if (this.#holdStartX === null || this.#holdStartY === null) return;
    const point = this.#holdPoint(event);
    if (!point || point.clientX === undefined || point.clientY === undefined)
      return;
    if (
      Math.hypot(
        point.clientX - this.#holdStartX,
        point.clientY - this.#holdStartY
      ) > YT_HOLD_MOVE_CANCEL_PX
    ) {
      clearTimeout(this.#holdPrehideTimer);
      this.#holdPrehideTimer = null;
      this.#setHoldPrehide(false);
    }
  };

  #onHoldPointerUp = (event) => {
    // 只允许触发本次长按的那根手指结束长按；其他手指抬起不改变状态。
    if (!this.#holdEventMatches(event)) return;
    const was2x = this.#hold2xActive;
    this.#holdPointer = false;
    this.#holdPointerId = null;
    this.#holdPointerKind = null;
    this.#holdRateBefore = null;
    this.#holdStartX = null;
    this.#holdStartY = null;
    clearTimeout(this.#holdPrehideTimer);
    this.#holdPrehideTimer = null;
    this.#setHold2x(false);
    // 真进过 2x 才走松手保持隐藏；仅预隐藏（没进倍速）立即恢复，
    // 否则控制层本要正常显示时会被多藏一截再弹出。倍速先于松手
    // 恢复时已进入保持隐藏（was2x 为 false），此时 pointerup 不能
    // 把保持隐藏撤掉，否则压暗正好在松手瞬间露出来闪一下。
    if (was2x || this.#holdReleaseTimer) this.#beginHoldRelease();
    else this.#setHoldPrehide(false);
  };

  // 松手保持隐藏：标志已撤，但控制层继续藏满固定时长再恢复。
  // 不再以 fadein 是否存在为恢复条件——真机仍闪说明 fadein 可能
  // 松手后才被重新加上、或压暗层与 fadein 不同步；固定时长覆盖
  // 重新显示窗口，常驻去压暗再兜底。保持期间新点按立即恢复。
  #beginHoldRelease() {
    this.#ensureHoldStyle();
    this.#setHoldPrehide(true);
    clearTimeout(this.#holdReleaseTimer);
    this.#holdReleaseTimer = setTimeout(
      () => this.#endHoldRelease(),
      YT_HOLD_RELEASE_MS
    );
  }

  #endHoldRelease() {
    clearTimeout(this.#holdReleaseTimer);
    this.#holdReleaseTimer = null;
    this.#setHoldPrehide(false);
  }

  #setHoldPrehide(active) {
    if (active === this.#holdPrehide) return;
    this.#holdPrehide = active;
    document.documentElement.classList.toggle(YT_HOLD_PREHIDE_CLASS, active);
  }

  #onRateChange = () => {
    const rate = this.#getVideoEl()?.playbackRate;
    if (
      this.#holdPointer &&
      rate >= 1.9 &&
      rate <= 2.1 &&
      this.#holdRateBefore !== null &&
      this.#holdRateBefore < 1.9
    ) {
      clearTimeout(this.#holdPrehideTimer);
      this.#holdPrehideTimer = null;
      this.#setHold2x(true);
    } else if (this.#hold2xActive && !(rate >= 1.9 && rate <= 2.1)) {
      // 倍速先于松手恢复（或被其他逻辑改掉）时同步退出标志状态；
      // 控制层同样走松手保持隐藏，等 fadein 移除再恢复不闪，
      // 超时兜底保证手指还按着时也不会一直藏着。
      this.#setHold2x(false);
      this.#beginHoldRelease();
    }
  };

  // 隐藏样式只注入一次；预隐藏与正式 2x 共用同一套选择器，
  // 两类同时存在时无缝衔接。transition: none 是防闪关键：
  // YouTube 控制层 fadein 带 opacity 过渡，不关掉的话即使我们
  // 同帧设 opacity 0，也会看到一截淡出动画（真机闪烁）。
  // 只改视觉不拆节点：控制层仍是手势层，display/visibility 隐藏
  // 可能让 YouTube 取消长按倍速；opacity 0 + 背景透明保留触摸
  // 目标，压暗渐变（overlay 背景/伪元素）与进度条/底部操作
  // （.player-controls-content 内）一并消失。原生 2x 标志若在
  // 控制层内也会被隐藏，故另绘胶囊标志替代。
  // 常驻去压暗同步：开关开时挂类并确保样式在，关时撤类完全
  // 恢复原生。provider 每秒同步调用 #watchHold2x 时一并同步，
  // 设置页改开关后最多约 1 秒生效，无需刷新。
  #syncNoDim() {
    const enabled = this.#getSetting().hold2xNoDim === true;
    if (enabled) this.#ensureHoldStyle();
    document.documentElement.classList.toggle(YT_NO_DIM_CLASS, enabled);
    if (!enabled) {
      this.#endHoldRelease();
      this.#setHoldPrehide(false);
      this.#setHold2x(false);
      // 关闭开关时如果正好按着，清掉手势状态，避免重新打开后沿用旧指针。
      clearTimeout(this.#holdPrehideTimer);
      this.#holdPrehideTimer = null;
      this.#holdPointer = false;
      this.#holdPointerId = null;
      this.#holdPointerKind = null;
      this.#holdRateBefore = null;
      this.#holdStartX = null;
      this.#holdStartY = null;
    }
  }

  #ensureHoldStyle() {
    if (document.getElementById(YT_HOLD_2X_STYLE_ID)) return;
    const scope = `html:is(.${YT_HOLD_2X_CLASS}, .${YT_HOLD_PREHIDE_CLASS})`;
    const noDim = `html.${YT_NO_DIM_CLASS}`;
    // 压暗渐变可能挂在控制层任一层级或其伪元素上（公开资料只
    // 证实 fadein 是可见标记，未给出压暗层位置），常驻规则把
    // 各层背景一并透明化；只动背景不动 opacity，控件照常显隐，
    // 亮画面下控件自带阴影/底衬可读性一般足够。
    const dimLayers = [
      "#player-control-container",
      "#player-control-overlay",
      ".player-controls-content",
      ".player-controls-top",
      ".player-controls-bottom",
      ".player-controls-pb",
      "ytm-watch-player-controls",
      "ytm-custom-control",
      "player-top-controls",
    ];
    const noDimRules = dimLayers
      .flatMap((sel) => [
        `${noDim} ${sel}`,
        `${noDim} ${sel}::before`,
        `${noDim} ${sel}::after`,
      ])
      .join(",\n");
    const style = document.createElement("style");
    style.id = YT_HOLD_2X_STYLE_ID;
    style.textContent = `
${noDimRules} {
  background: transparent !important;
  background-image: none !important;
  box-shadow: none !important;
}
${scope} #player-control-overlay,
${scope} #player-control-container {
  background: transparent !important;
  transition: none !important;
}
${scope} #player-control-overlay::before,
${scope} #player-control-overlay::after {
  background: transparent !important;
  opacity: 0 !important;
  transition: none !important;
}
${scope} #player-control-overlay > *,
${scope} #player-control-container .player-controls-bottom,
${scope} #player-control-container .player-controls-pb {
  opacity: 0 !important;
  transition: none !important;
}`;
    document.head.appendChild(style);
  }

  #setHold2x(active) {
    if (active === this.#hold2xActive) return;
    this.#hold2xActive = active;
    document.documentElement.classList.toggle(YT_HOLD_2X_CLASS, active);
    if (!active) {
      this.#hold2xBadge?.remove();
      this.#hold2xBadge = null;
      return;
    }
    // 先挂正式隐藏类再撤预隐藏类，两类选择器相同，中间无可见帧。
    this.#setHoldPrehide(false);
    this.#ensureHoldStyle();
    const container =
      document.getElementById("player-container-id") || this.#playerEl();
    if (!container) return;
    if (getComputedStyle(container).position === "static")
      container.style.position = "relative";
    const badge = document.createElement("div");
    badge.className = "notranslate kiss-yt-hold-2x-badge";
    badge.textContent = "2x »";
    Object.assign(badge.style, {
      position: "absolute",
      top: "12px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      pointerEvents: "none",
      background: "rgba(0,0,0,.65)",
      color: "#fff",
      padding: "6px 16px",
      borderRadius: "999px",
      fontSize: "15px",
      fontWeight: "600",
      lineHeight: "1.4",
      whiteSpace: "nowrap",
    });
    container.appendChild(badge);
    this.#hold2xBadge = badge;
  }

  // 监听按住/松手与倍速变化；provider 每秒同步会重复调用，
  // document 监听只装一次，video 元素变化（换视频）时重绑 ratechange。
  #watchHold2x() {
    this.#syncNoDim();
    if (!this.#holdWatching) {
      this.#holdWatching = true;
      document.addEventListener("pointerdown", this.#onHoldPointerDown, {
        capture: true,
        passive: true,
      });
      document.addEventListener("touchstart", this.#onHoldPointerDown, {
        capture: true,
        passive: true,
      });
      document.addEventListener("pointermove", this.#onHoldPointerMove, {
        capture: true,
        passive: true,
      });
      document.addEventListener("touchmove", this.#onHoldPointerMove, {
        capture: true,
        passive: true,
      });
      for (const type of [
        "pointerup",
        "pointercancel",
        "touchend",
        "touchcancel",
      ]) {
        document.addEventListener(type, this.#onHoldPointerUp, {
          capture: true,
          passive: true,
        });
      }
    }
    const video = this.#getVideoEl();
    if (video && video !== this.#holdVideoEl) {
      this.#holdVideoEl?.removeEventListener("ratechange", this.#onRateChange);
      this.#holdVideoEl = video;
      video.addEventListener("ratechange", this.#onRateChange);
    }
  }

  #unwatchHold2x() {
    if (this.#holdWatching) {
      this.#holdWatching = false;
      document.removeEventListener("pointerdown", this.#onHoldPointerDown, {
        capture: true,
      });
      document.removeEventListener("touchstart", this.#onHoldPointerDown, {
        capture: true,
      });
      document.removeEventListener("pointermove", this.#onHoldPointerMove, {
        capture: true,
      });
      document.removeEventListener("touchmove", this.#onHoldPointerMove, {
        capture: true,
      });
      for (const type of [
        "pointerup",
        "pointercancel",
        "touchend",
        "touchcancel",
      ]) {
        document.removeEventListener(type, this.#onHoldPointerUp, {
          capture: true,
        });
      }
    }
    this.#holdVideoEl?.removeEventListener("ratechange", this.#onRateChange);
    this.#holdVideoEl = null;
    this.#holdPointer = false;
    this.#holdPointerId = null;
    this.#holdPointerKind = null;
    this.#holdRateBefore = null;
    this.#holdStartX = null;
    this.#holdStartY = null;
    clearTimeout(this.#holdPrehideTimer);
    this.#holdPrehideTimer = null;
    this.#endHoldRelease();
    this.#setHold2x(false);
    document.documentElement.classList.remove(YT_NO_DIM_CLASS);
    document.getElementById(YT_HOLD_2X_STYLE_ID)?.remove();
  }

  injectToggleButton(ytControls) {
    // 长按 2 倍速不压暗属于播放器能力，必须独立于 KISS 按钮是否显示：
    // hideSubtitleButton=true 时仍要挂监听；只有手机版才启用，桌面 Shorts
    // 不能被误判为移动端。
    const mobile = isMobileYoutube();
    if (mobile) this.#watchHold2x();
    if (this.#getSetting().hideSubtitleButton === true || !ytControls) {
      return;
    }
    // 桌面 Shorts 传入的也是 .html5-video-player，但没有桌面右侧控制栏；
    // 它应走原来的桌面 Shorts 悬浮按钮路径，而不是移动端查找/去压暗逻辑。
    const desktopControls = ytControls.matches(CONTROLS_SELECTOR);
    const desktopShorts = !mobile && !desktopControls;
    // 已注入按钮可能在顶部栏里（播放器外层），不能只在 ytControls 内找，
    // 否则每秒同步都会重复创建。优先认本实例持有的按钮节点。
    const existing =
      (this.#toggleButton?.isConnected ? this.#toggleButton : null) ||
      ytControls.querySelector(".kiss-subtitle-button") ||
      (!mobile
        ? this.#mobileSearchRoot(ytControls).querySelector(
            ".kiss-subtitle-button"
          )
        : null);
    if (existing) {
      if (mobile) {
        const kissControls = existing.closest(".kiss-subtitle-controls");
        const anchor = this.#mobileTopBarAnchor(ytControls);
        // 浮动落位后顶部栏出现则迁移；顶部栏被播放器重建冲掉按钮
        // （节点仍连通但不在新顶部栏内）则重新插入同一节点。
        if (
          kissControls &&
          anchor &&
          kissControls.parentElement !== anchor.parent
        ) {
          this.#placeKissControls(kissControls, ytControls, anchor);
        }
      }
      return;
    }
    if (this.#toggleButton) {
      // 按钮节点已被播放器重建移除（isConnected=false）：复用原容器
      // 重新落位，保留菜单挂载与事件，不重复创建。桌面（含 Shorts）同样
      // 复用，避免重建时覆盖 #menuManager 导致旧菜单实例/React 根泄漏。
      const kissControls = this.#toggleButton.closest(
        ".kiss-subtitle-controls"
      );
      if (kissControls) {
        if (mobile) {
          this.#placeKissControls(
            kissControls,
            ytControls,
            this.#mobileTopBarAnchor(ytControls)
          );
        } else {
          // 桌面落点：普通控制栏高度撑满；Shorts 恢复 36px 右下悬浮。
          if (desktopShorts) {
            Object.assign(kissControls.style, {
              position: "absolute",
              bottom: "48px",
              right: "12px",
              height: "36px",
              zIndex: 60,
            });
          } else {
            Object.assign(kissControls.style, {
              height: "100%",
              position: "relative",
              bottom: "",
              right: "",
              zIndex: "",
            });
          }
          ytControls.prepend(kissControls);
        }
        return;
      }
    }

    const kissControls = document.createElement("div");
    kissControls.className = "notranslate kiss-subtitle-controls";
    Object.assign(kissControls.style, {
      height: "100%",
      position: "relative",
    });
    if (desktopShorts) {
      // 恢复基线桌面 Shorts 的右下角 36px 悬浮按钮行为。
      Object.assign(kissControls.style, {
        position: "absolute",
        bottom: "48px",
        right: "12px",
        height: "36px",
        zIndex: 60,
      });
    }
    // 手机版优先插到顶部控制栏 CC 左侧同排（跟随控制栏显隐、不遮字幕），
    // 找不到控制栏才浮右下角兜底；桌面 Shorts 直接在播放器右下角悬浮。
    const anchor = mobile ? this.#mobileTopBarAnchor(ytControls) : null;
    if (!mobile) this.#placement = "desktop";

    const toggleButton = document.createElement("button");
    toggleButton.className = "ytp-button kiss-subtitle-button";
    if (mobile) {
      // 手机触控目标 40px；顶部栏里用半透明底衬与 CC/齿轮同排协调，
      // 浮动兜底时同样加底衬避免与画面混在一起。
      Object.assign(toggleButton.style, {
        width: "40px",
        height: "40px",
        // 必须 border-box：否则 40px 内容区 + 两侧 padding
        // 实际圆圈约 52px，比同排 CC/齿轮大一圈且顶部更高。
        boxSizing: "border-box",
        padding: "8px",
        margin: "0",
        border: "none",
        borderRadius: "50%",
        background: "rgba(0,0,0,.35)",
        color: "#fff",
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        alignSelf: "center",
        verticalAlign: "middle",
        lineHeight: "0",
        fontSize: "0",
        pointerEvents: "auto",
        touchAction: "manipulation",
        WebkitTapHighlightColor: "transparent",
      });
    }
    // 阻止触摸冒泡到播放器整层点击区，否则点按钮/菜单会先触发
    // 播放器暂停或控制栏显隐，菜单开关表现为点不动。
    for (const type of ["touchstart", "touchend", "pointerdown", "click"]) {
      kissControls.addEventListener(type, (event) => event.stopPropagation(), {
        passive: true,
      });
    }
    toggleButton.title = APP_NAME;
    toggleButton.setAttribute("aria-label", APP_NAME);
    toggleButton.setAttribute("aria-haspopup", "dialog");
    toggleButton.setAttribute("aria-expanded", "false");

    toggleButton.appendChild(this.#createLogo());
    kissControls.appendChild(toggleButton);

    // 使用 DomManager 挂载 React 菜单，避免直接把菜单结构散落到 provider 编排层。
    // 焦点模态监听在此预装（同文档幂等）：scriptFocus 只在首次调用时惰性安装，
    // 首次键盘交互（如方向键落在开关按钮上）若先于任何 scriptFocus，keydown
    // 监听缺席会让键盘模态建立不起来、落点被静默标记吞环。
    retainFocusModality(document);
    this.#menuManager = new DomManager({
      id: "kiss-subtitle-menus",
      className: "notranslate",
      reactComponent: Menus,
      rootElement: kissControls,
      props: { ...this.#getMenuProps(), onClose: this.closeMenu },
    });

    toggleButton.onclick = () => {
      if (!this.#isMenuShow) {
        this.#isMenuShow = true;
        this.#toggleButton?.replaceChildren(this.#createLogo(true));
        this.#menuManager.show();
        this.#addOutsideCloseListeners();
        this.#fitMenu();
        this.updateMenuProps();
        toggleButton.setAttribute("aria-expanded", "true");
        this.#menuFrame = requestAnimationFrame(() => {
          scriptFocus(
            document.querySelector(
              "#kiss-subtitle-menus [role=button][tabindex='0'], #kiss-subtitle-menus [role=switch][tabindex='0']"
            ) ?? null
          );
          this.#fitMenu();
          // React 菜单可能晚一帧挂载，补一次定位/层级修正。
          setTimeout(this.#fitMenu, 50);
        });
      } else {
        this.closeMenu();
      }
    };
    this.#toggleButton = toggleButton;
    window.addEventListener("resize", this.#fitMenu);
    document.addEventListener("fullscreenchange", this.#fitMenu);
    if (typeof ResizeObserver !== "undefined") {
      this.#resizeObserver = new ResizeObserver(this.#fitMenu);
      const player = this.#playerEl();
      if (player) this.#resizeObserver.observe(player);
    }

    if (mobile) this.#placeKissControls(kissControls, ytControls, anchor);
    else ytControls.prepend(kissControls);
  }

  /**
   * 移除已注入的字幕菜单按钮并销毁对应菜单挂载实例。
   *
   * @param {object} [options] 移除选项。
   * @param {boolean} [options.keepHold=false] 仅隐藏按钮时保留长按 2x 的文档监听；
   * 只有导航/销毁等真正需要停止功能时传 false。
   * @returns {void}
   */
  removeToggleButton({ keepHold = false } = {}) {
    if (!keepHold) this.#unwatchHold2x();
    clearTimeout(this.#notificationTimeout);
    this.resetTaskFeedback();
    this.#topContainer?.remove();
    this.#topContainer = null;
    this.#progressEl = null;
    this.#progressSignature = undefined;
    this.#notificationEl = null;
    cancelAnimationFrame(this.#menuFrame);
    this.#resizeObserver?.disconnect();
    window.removeEventListener("resize", this.#fitMenu);
    document.removeEventListener("fullscreenchange", this.#fitMenu);
    this.#removeOutsideCloseListeners();
    this.#isMenuShow = false;
    // 仅在本次实例确曾挂载菜单时才销毁并释放焦点模态持有——retain 与
    // #menuManager 创建同址成对；未挂载/重复调用时 manager 为 null，
    // 不得再扣同 doc（M3Theme/FileTranslate 仍持有）的全局引用计数。
    if (this.#menuManager) {
      this.#menuManager.destroy();
      this.#menuManager = null;
      releaseFocusModality(document);
    }
    const kissControls =
      this.#toggleButton?.closest(".kiss-subtitle-controls") ||
      document.querySelector(".kiss-subtitle-controls");
    kissControls?.remove();
    this.#toggleButton = null;
  }

  /**
   * 将 YouTube 原生字幕窗口移出屏幕，避免与双语字幕重叠。
   *
   * @returns {void}
   */
  hideYtCaption() {
    const player = this.#playerEl();
    const ytCaption =
      player?.querySelector(YT_CAPTION_SELECTOR) ||
      document.querySelector(YT_CAPTION_SELECTOR);
    if (!player && !ytCaption) return;
    if (!document.getElementById(YT_CAPTION_STYLE_ID)) {
      const style = document.createElement("style");
      style.id = YT_CAPTION_STYLE_ID;
      // 手机版原生字幕窗口类名为 .caption-window，一并隐藏避免与双语浮层重叠；
      // 本扩展浮层类名 kiss-caption-container 不会被该选择器命中。
      style.textContent = `
[${YT_PLAYER_CAPTIONS_HIDDEN_ATTR}="true"] #ytp-caption-window-container,
[${YT_PLAYER_CAPTIONS_HIDDEN_ATTR}="true"] .ytp-caption-window-container,
[${YT_PLAYER_CAPTIONS_HIDDEN_ATTR}="true"] .caption-window,
[${YT_CAPTION_HIDDEN_ATTR}="true"] {
  display: none !important;
}`;
      document.head.appendChild(style);
    }
    if (player) player.setAttribute(YT_PLAYER_CAPTIONS_HIDDEN_ATTR, "true");
    else ytCaption.setAttribute(YT_CAPTION_HIDDEN_ATTR, "true");
  }

  /**
   * 恢复 YouTube 原生字幕窗口的位置。
   *
   * @returns {void}
   */
  showYtCaption() {
    document
      .querySelectorAll(
        `[${YT_PLAYER_CAPTIONS_HIDDEN_ATTR}], [${YT_CAPTION_HIDDEN_ATTR}]`
      )
      .forEach((element) => {
        element.removeAttribute(YT_PLAYER_CAPTIONS_HIDDEN_ATTR);
        element.removeAttribute(YT_CAPTION_HIDDEN_ATTR);
      });
    document.getElementById(YT_CAPTION_STYLE_ID)?.remove();
  }

  /**
   * 创建并插入播放器上方通知气泡。
   *
   * @returns {void}
   */
  createNotificationElement() {
    const player = this.#playerEl();
    if (!player) return;
    if (getComputedStyle(player).position === "static")
      player.style.position = "relative";
    const container = document.createElement("div");
    container.className = "kiss-player-feedback";
    Object.assign(container.style, {
      position: "absolute",
      top: "16px",
      left: "50%",
      transform: "translateX(-50%)",
      width: "max-content",
      maxWidth: "calc(100% - 32px)",
      zIndex: "2147483647",
      pointerEvents: "none",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "8px",
    });
    const progress = document.createElement("div");
    progress.className = "kiss-task-progress";
    progress.hidden = true;
    progress.style.cssText =
      "box-sizing:border-box;width:320px;max-width:100%;padding:8px 12px;border-radius:8px;background:rgba(0,0,0,.65);color:white;font:12px/1.5 sans-serif;";
    const label = document.createElement("div");
    const bar = document.createElement("progress");
    bar.max = 100;
    // accent-exempt: 容器直挂 YouTube 播放器 DOM（.html5-video-player），
    // 本仓 kt 令牌作用域不可达，var() 恒走 fallback＝死令牌，故保留字面量。
    bar.style.cssText =
      "display:block;width:100%;height:4px;margin-top:4px;accent-color:#209cee;";
    progress.append(label, bar);
    const notificationEl = document.createElement("div");
    notificationEl.className = "kiss-notification";
    notificationEl.setAttribute("role", "status");
    Object.assign(notificationEl.style, {
      background: "rgba(0,0,0,.65)",
      color: "#fff",
      padding: "8px 12px",
      borderRadius: "8px",
      opacity: "0",
      transition: "opacity 0.3s ease-in-out",
      pointerEvents: "none",
      fontSize: "14px",
      lineHeight: "1.4",
      maxWidth: "100%",
      boxSizing: "border-box",
      textAlign: "center",
      whiteSpace: "pre-line",
      overflowWrap: "anywhere",
    });
    container.append(progress, notificationEl);
    player.appendChild(container);
    this.#topContainer = container;
    this.#notificationEl = notificationEl;
    this.#progressEl = progress;
    this.#progressLabel = label;
    this.#progressBar = bar;
  }

  resetTaskFeedback() {
    clearInterval(this.#countdownTimer);
    this.#countdownTimer = undefined;
    this.#feedbackEvents.clear();
    this.#feedbackSession = undefined;
    this.#pendingNotification = null;
    this.#notificationErrorUntil = 0;
    this.hideNotification();
    this.setTaskProgress(null);
  }

  notifyOnce(key, message, error = false) {
    if (this.#feedbackEvents.has(key)) return;
    this.#feedbackEvents.add(key);
    this.showNotification(message, error ? 4000 : 2000);
  }

  setTaskProgress(progress) {
    const signature = JSON.stringify(progress);
    if (signature === this.#progressSignature) return;
    if (!progress && !this.#progressEl) return;
    if (!this.#notificationEl) this.createNotificationElement();
    if (!this.#progressEl) return;
    this.#progressSignature = signature;
    this.#progressEl.hidden = !progress;
    if (!progress) return;
    this.#progressLabel.textContent = progress.label;
    this.#progressBar.setAttribute("aria-label", progress.label);
    if (progress.percent === undefined)
      this.#progressBar.removeAttribute("value");
    else this.#progressBar.value = progress.percent;
  }

  updateCaptionFeedback(state, i18n) {
    clearInterval(this.#countdownTimer);
    this.#countdownTimer = undefined;
    const render = () => {
      this.setTaskProgress(
        state.cooldownUntil > Date.now()
          ? {
              label: `${i18n("youtube_caption_rate_limited")} (${Math.ceil((state.cooldownUntil - Date.now()) / 1000)}s)`,
            }
          : null
      );
      if (state.cooldownUntil <= Date.now()) {
        clearInterval(this.#countdownTimer);
        this.#countdownTimer = undefined;
      }
    };
    render();
    if (state.cooldownUntil > Date.now())
      this.#countdownTimer = setInterval(render, 250);
    const phase = state.phase;
    if (["off", "idle"].includes(phase)) return;
    const key = state.code
      ? `youtube_caption_${state.code.toLowerCase()}`
      : `youtube_caption_${phase}`;
    this.notifyOnce(
      `caption:${phase}:${state.code || ""}`,
      i18n(key),
      ["error", "empty", "cooldown"].includes(phase)
    );
  }

  updateAsrFeedback(state, i18n) {
    if (state.phase === "off") {
      const wasActive = this.#feedbackSession !== undefined;
      this.resetTaskFeedback();
      if (wasActive)
        this.notifyOnce("stopped", i18n("youtube_asr_task_stopped"));
      return;
    }
    if (
      state.feedbackSession !== undefined &&
      state.feedbackSession !== this.#feedbackSession
    ) {
      this.resetTaskFeedback();
      this.#feedbackSession = state.feedbackSession;
    }
    this.setTaskProgress(null);
    for (const event of asrFeedbackEvents(state, i18n)) {
      if (["start", "cached", "complete"].includes(event.key))
        this.notifyOnce(event.key, event.message);
    }
  }

  /**
   * 隐藏当前通知气泡。
   *
   * @returns {void}
   */
  hideNotification() {
    clearTimeout(this.#notificationTimeout);
    if (this.#notificationEl) {
      this.#notificationEl.style.opacity = "0";
    }
  }

  /**
   * 展现通知气泡，支持传入自定义停留展示时长。
   *
   * @param {string} message 通知文案。
   * @param {number} [duration=2000] 停留展示时长，单位毫秒。
   * @returns {void}
   */
  showNotification(message, duration = 2000) {
    if (this.#getSetting().showLoadNotification === false) {
      this.hideNotification();
      return;
    }

    if (duration < 4000 && this.#notificationErrorUntil > Date.now()) {
      this.#pendingNotification = message;
      return;
    }
    if (!this.#notificationEl) this.createNotificationElement();
    if (!this.#notificationEl) return;

    const sameMessage = this.#notificationEl.textContent === message;
    if (sameMessage && this.#notificationEl.style.opacity === "1") return;
    if (!sameMessage) this.#notificationEl.textContent = message;
    this.#notificationEl.style.opacity = "1";
    this.#notificationErrorUntil = duration >= 4000 ? Date.now() + duration : 0;
    clearTimeout(this.#notificationTimeout);
    this.#notificationTimeout = setTimeout(() => {
      const pending = this.#pendingNotification;
      this.#pendingNotification = null;
      this.#notificationErrorUntil = 0;
      this.hideNotification();
      if (pending) this.showNotification(pending);
    }, duration);
  }
}
