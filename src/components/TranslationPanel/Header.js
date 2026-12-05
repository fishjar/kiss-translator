import {
  normalizeTranboxFontSize,
  TRANBOX_MIN_FONT_SIZE,
  TRANBOX_MAX_FONT_SIZE,
} from "../../config/tranboxFont";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import {
  AddIcon,
  BrightnessAutoIcon,
  CloseIcon,
  DarkModeIcon,
  DragIndicatorRoundedIcon,
  FormatSizeRoundedIcon,
  LightModeIcon,
  MoreVertIcon,
  MyLocationIcon,
  MyLocationOutlinedIcon,
  OpenInNewIcon,
  PushPinIcon,
  PushPinOutlinedIcon,
  RemoveIcon,
  UnfoldLessIcon,
  UnfoldMoreIcon,
} from "../icons";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../hooks/I18n";
import { useDarkMode } from "../../hooks/ColorMode";
import { createMenuKeyDownHandler } from "../../libs/menuFocus";
import { scriptFocus } from "../../hooks/focusModality";
import Logo from "../Logo";
import { TRANBOX_FONT_COARSE_TOUCH_TARGET } from "./tranboxTouchTarget";

export function getOverflowMenuPosition(anchor, menu, viewport) {
  const margin = 8;
  const gap = 4;
  const maxWidth = Math.max(0, viewport.width - margin * 2);
  const maxHeight = Math.max(0, viewport.height - margin * 2);
  const width = Math.min(menu.width, maxWidth);
  const height = Math.min(menu.height, maxHeight);
  const below = viewport.height - margin - anchor.bottom - gap;
  const above = anchor.top - gap - margin;
  const preferredTop =
    height > below && above > below
      ? anchor.top - gap - height
      : anchor.bottom + gap;
  const clamp = (value, max) => Math.max(margin, Math.min(value, max));

  return {
    left: clamp(anchor.right - width, viewport.width - margin - width),
    top: clamp(preferredTop, viewport.height - margin - height),
    maxWidth,
    maxHeight,
  };
}

/**
 * Shared panel header. Optional callbacks expose only actions supported by its host.
 */
export default function TranslationPanelHeader({
  onClose,
  onOpenSeparateWindow,
  draggable = false,
  compact = false,
  simpleStyleDisabled = false,
  simpleStyle,
  setSimpleStyle,
  hideClickAway,
  setHideClickAway,
  followSelection,
  setFollowSelection,
  fontSize,
  onFontSizeChange,
}) {
  const i18n = useI18n();
  const readingFontSize = normalizeTranboxFontSize(fontSize);
  const { darkMode, toggleDarkMode } = useDarkMode();
  const [showMore, setShowMore] = useState(false);
  const menuId = useId();
  const menuButtonId = `${menuId}-button`;
  const menuRef = useRef(null);
  const menuButtonRef = useRef(null);
  const focusLastItemRef = useRef(false);
  const [menuPosition, setMenuPosition] = useState(null);
  const navigateMenu = useMemo(() => createMenuKeyDownHandler(), []);

  const updateMenuPosition = useCallback(() => {
    const menu = menuRef.current;
    const button = menuButtonRef.current;
    if (!menu || !button) return;
    const header = button.closest(".kt-tranbox-header").getBoundingClientRect();
    const ownerWindow = button.ownerDocument.defaultView;
    const position = getOverflowMenuPosition(
      button.getBoundingClientRect(),
      menu.getBoundingClientRect(),
      { width: ownerWindow.innerWidth, height: ownerWindow.innerHeight }
    );
    position.left -= header.left;
    position.top -= header.top;
    setMenuPosition((previous) =>
      previous &&
      Object.keys(position).every((key) => previous[key] === position[key])
        ? previous
        : position
    );
  }, []);

  // Refit after panel moves, resizes, or changes between full and minimal mode.
  useLayoutEffect(() => {
    if (showMore) updateMenuPosition();
  });

  useEffect(() => {
    if (!showMore) return;
    const items = menuRef.current?.querySelectorAll(
      '[role^="menuitem"]:not(:disabled)'
    );
    scriptFocus(
      items?.[focusLastItemRef.current ? items.length - 1 : 0] ?? null
    );
  }, [showMore]);

  useEffect(() => {
    if (!showMore) return;
    const ownerWindow = menuButtonRef.current.ownerDocument.defaultView;
    ownerWindow.addEventListener("resize", updateMenuPosition);
    return () => ownerWindow.removeEventListener("resize", updateMenuPosition);
  }, [showMore, updateMenuPosition]);

  useEffect(() => {
    if (!showMore) return;
    const ownerDocument = menuButtonRef.current.ownerDocument;
    const handleOutsideClick = (event) => {
      const path = event.composedPath();
      if (
        path.includes(menuRef.current) ||
        path.includes(menuButtonRef.current)
      ) {
        return;
      }
      setShowMore(false);
    };

    // Capture clicks before the panel isolates them from the host page. The
    // composed path retains the original target across the selection shadow root.
    ownerDocument.addEventListener("click", handleOutsideClick, true);
    return () =>
      ownerDocument.removeEventListener("click", handleOutsideClick, true);
  }, [showMore]);

  // 到达字号边界并禁用当前按钮时，把焦点交给另一侧仍可用的按钮，避免焦点
  // 掉出菜单。仅当触发按钮仍有焦点时才转移，保留用户已移走的焦点。
  const focusOtherFontSizeButton = (button, delta) => {
    if (!button) return;
    const root = button.getRootNode?.() ?? button.ownerDocument;
    if (root?.activeElement !== button) return;
    const buttons = button.parentElement?.querySelectorAll("button");
    scriptFocus(buttons?.[delta < 0 ? 1 : 0] ?? null);
  };
  const changeFontSize = (event, delta) => {
    const nextSize = normalizeTranboxFontSize(readingFontSize + delta);
    if (
      nextSize === TRANBOX_MIN_FONT_SIZE ||
      nextSize === TRANBOX_MAX_FONT_SIZE
    ) {
      // Keep keyboard navigation inside the menu when this button becomes disabled.
      focusOtherFontSizeButton(event.currentTarget, delta);
    }
    onFontSizeChange(nextSize);
  };

  // 长按连发：阈值 400ms 起振并步进一格，之后按 150ms 节奏连发；
  // 步进到界即停，抬起后的 click 不再重复步进。
  const fontSizeRepeatRef = useRef({
    timer: null,
    interval: null,
    release: null,
    held: false,
    trigger: null,
    pointerId: null,
    releasedPointerId: null,
    pointerType: "",
    delta: 0,
    startMode: "pointer",
    originRect: null,
  });
  const readingFontSizeRef = useRef(readingFontSize);
  useEffect(() => {
    readingFontSizeRef.current = readingFontSize;
  }, [readingFontSize]);
  const clearRepeatTimers = useCallback(() => {
    const repeat = fontSizeRepeatRef.current;
    if (repeat.timer) {
      clearTimeout(repeat.timer);
      repeat.timer = null;
    }
    if (repeat.interval) {
      clearInterval(repeat.interval);
      repeat.interval = null;
    }
  }, []);
  const stopFontSizeRepeat = useCallback(() => {
    const repeat = fontSizeRepeatRef.current;
    clearRepeatTimers();
    if (repeat.release) {
      for (const entry of repeat.release.listeners) {
        if (entry.options) {
          repeat.release.target.removeEventListener(
            entry.type,
            repeat.release.handler,
            entry.options
          );
        } else {
          repeat.release.target.removeEventListener(
            entry.type,
            repeat.release.handler
          );
        }
      }
      repeat.release = null;
    }
  }, [clearRepeatTimers]);
  const resetFontSizeRepeat = useCallback(() => {
    stopFontSizeRepeat();
    Object.assign(fontSizeRepeatRef.current, {
      held: false,
      trigger: null,
      pointerId: null,
      releasedPointerId: null,
      pointerType: "",
      delta: 0,
      startMode: "pointer",
      originRect: null,
    });
  }, [stopFontSizeRepeat]);
  // 卸载与菜单收起都停掉残留的连发定时器：菜单经 Escape 或外点收起后，
  // 按住中的连发不得在隐藏的菜单里继续步进。
  useEffect(() => stopFontSizeRepeat, [stopFontSizeRepeat]);
  const fontSizeControlEnabled = Boolean(onFontSizeChange);
  useEffect(() => {
    if (showMore && fontSizeControlEnabled) return;
    resetFontSizeRepeat();
  }, [showMore, fontSizeControlEnabled, resetFontSizeRepeat]);
  const stepFontSize = (delta) => {
    const current = readingFontSizeRef.current;
    const nextSize = normalizeTranboxFontSize(current + delta);
    if (nextSize === current) {
      // 已到界：只停连发节拍，保留释放监听与 held 抑制；归属指针释放后的尾随
      // click 消费抑制、手势取消或同一指针再次按下才结束本次长按会话。
      clearRepeatTimers();
      return false;
    }
    readingFontSizeRef.current = nextSize;
    onFontSizeChange(nextSize);
    if (
      nextSize === TRANBOX_MIN_FONT_SIZE ||
      nextSize === TRANBOX_MAX_FONT_SIZE
    ) {
      // 本步刚触顶/触底：停连发节拍并把焦点交给另一侧按钮，使长按与单击的边界
      // 落点一致；释放监听与 held 抑制保留至归属指针释放后的尾随 click 消费。
      clearRepeatTimers();
      focusOtherFontSizeButton(fontSizeRepeatRef.current.trigger, delta);
      return false;
    }
    return true;
  };
  const getFontSizeHitRect = (repeat) => {
    const element = repeat.trigger;
    const current = element?.getBoundingClientRect?.();
    if (
      current &&
      Number.isFinite(current.width) &&
      Number.isFinite(current.height) &&
      current.width > 0 &&
      current.height > 0 &&
      Number.isFinite(current.left) &&
      Number.isFinite(current.top) &&
      Number.isFinite(current.right) &&
      Number.isFinite(current.bottom)
    ) {
      return {
        left: current.left,
        top: current.top,
        right: current.right,
        bottom: current.bottom,
        centerX: (current.left + current.right) / 2,
        centerY: (current.top + current.bottom) / 2,
      };
    }
    return repeat.originRect;
  };
  const isOutsideFontSizeHitArea = (event, repeat) => {
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY))
      return false;
    const rect = getFontSizeHitRect(repeat);
    if (!rect) return false;
    const withinButton =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    let coarseMatches = true;
    if (typeof window !== "undefined" && window.matchMedia) {
      coarseMatches = window.matchMedia("(pointer: coarse)").matches;
    }
    if (!coarseMatches) return !withinButton;
    const coarseHalf = TRANBOX_FONT_COARSE_TOUCH_TARGET / 2;
    const padCenterX =
      repeat.delta < 0 ? rect.right - coarseHalf : rect.left + coarseHalf;
    const withinCoarse =
      Math.abs(event.clientX - padCenterX) <= coarseHalf &&
      Math.abs(event.clientY - rect.centerY) <= coarseHalf;
    return !withinCoarse && !withinButton;
  };
  const getPointerCaptureHolder = (event, pointerId) => {
    const candidates = [];
    const addCandidate = (node) => {
      if (node && node.nodeType === 1 && !candidates.includes(node))
        candidates.push(node);
    };
    addCandidate(event.nativeEvent?.target ?? event.target);
    const composedPath =
      event.nativeEvent?.composedPath?.() ?? event.composedPath?.();
    if (Array.isArray(composedPath))
      for (const node of composedPath) addCandidate(node);
    addCandidate(event.currentTarget);
    for (const candidate of candidates) {
      try {
        if (
          typeof candidate.hasPointerCapture === "function" &&
          candidate.hasPointerCapture(pointerId)
        ) {
          return candidate;
        }
      } catch {
        // 捕获查询失败时继续检查后续候选。
      }
    }
    return null;
  };
  const isFontSizeReleaseOwner = (event) => {
    const repeat = fontSizeRepeatRef.current;
    if (repeat.startMode === "mouse-fallback") {
      return (
        (event.type === "mouseup" || event.type === "mousemove") &&
        event.pointerId === undefined
      );
    }
    if (repeat.startMode !== "pointer") return false;
    return (event.pointerId ?? null) === repeat.pointerId;
  };
  const finishFontSizeRelease = () => {
    const repeat = fontSizeRepeatRef.current;
    repeat.releasedPointerId = repeat.pointerId;
    stopFontSizeRepeat();
  };
  const startFontSizeRepeat = (event, delta, options = {}) => {
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    // 仅主键按下进入长按会话：中键与右键不启动字号连发。
    if (event.button > 0) return;
    const repeat = fontSizeRepeatRef.current;
    const activeSession =
      repeat.release !== null ||
      repeat.timer !== null ||
      repeat.interval !== null;
    if (activeSession) return;
    stopFontSizeRepeat();
    repeat.held = false;
    repeat.trigger = event.currentTarget;
    // 会话归属发起指针：其他指针的抬起/滑离/取消不得替它收尾。合成事件
    // 缺 pointerId 时归一为 null，与同为缺失的释放互相匹配（jsdom 兼容）。
    repeat.pointerId = event.pointerId ?? null;
    repeat.releasedPointerId = null;
    repeat.startMode = options.startMode ?? "pointer";
    const ownerDoc = event.currentTarget.ownerDocument;
    const rect = event.currentTarget.getBoundingClientRect();
    repeat.originRect =
      rect &&
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width > 0 &&
      rect.height > 0
        ? {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            centerX: (rect.left + rect.right) / 2,
            centerY: (rect.top + rect.bottom) / 2,
          }
        : null;
    repeat.pointerType = event.pointerType ?? "";
    repeat.delta = delta;
    if (repeat.pointerType !== "mouse" && event.pointerId !== undefined) {
      const holder = getPointerCaptureHolder(event, event.pointerId);
      try {
        holder?.releasePointerCapture?.(event.pointerId);
      } catch {
        // 捕获已由浏览器解除或目标不支持该指针。
      }
    }
    const release = (releaseEvent) => {
      if (!isFontSizeReleaseOwner(releaseEvent)) return;
      const type = releaseEvent.type;
      if (type === "pointerup") {
        finishFontSizeRelease();
        return;
      }
      if (type === "mouseup") {
        if (
          releaseEvent.button === 0 ||
          (Number.isFinite(releaseEvent.buttons) &&
            (releaseEvent.buttons & 1) === 0)
        ) {
          finishFontSizeRelease();
        }
        return;
      }
      if (type === "pointercancel") {
        resetFontSizeRepeat();
        return;
      }
      if (type === "pointermove" || type === "mousemove") {
        if (isOutsideFontSizeHitArea(releaseEvent, repeat)) {
          clearRepeatTimers();
          return;
        }
        const tracksPrimary =
          repeat.pointerType === "mouse" ||
          (repeat.startMode === "pointer" && repeat.pointerType === "pen") ||
          repeat.startMode === "mouse-fallback";
        if (
          tracksPrimary &&
          Number.isFinite(releaseEvent.buttons) &&
          (releaseEvent.buttons & 1) === 0
        ) {
          clearRepeatTimers();
        }
      }
    };
    const releaseListeners = ["pointerup", "pointercancel", "pointermove"].map(
      (type) => ({ type })
    );
    if (repeat.startMode === "mouse-fallback") {
      releaseListeners.push(
        { type: "mouseup", options: { capture: true } },
        { type: "mousemove" }
      );
    }
    for (const entry of releaseListeners) {
      if (entry.options) {
        ownerDoc.addEventListener(entry.type, release, entry.options);
      } else {
        ownerDoc.addEventListener(entry.type, release);
      }
    }
    repeat.release = {
      target: ownerDoc,
      handler: release,
      listeners: releaseListeners,
    };
    repeat.timer = setTimeout(() => {
      repeat.timer = null;
      repeat.held = true;
      if (stepFontSize(delta)) {
        repeat.interval = setInterval(() => {
          if (!stepFontSize(delta)) {
            clearRepeatTimers();
          }
        }, 150);
      }
    }, 400);
  };
  const startFontSizeRepeatFromMouse = (event, delta) => {
    if (event.button !== 0) return;
    if (Number.isFinite(event.buttons) && (event.buttons & 1) === 0) return;
    if (event.pointerId !== undefined) return;
    const repeat = fontSizeRepeatRef.current;
    if (repeat.timer !== null || repeat.interval !== null) return;
    startFontSizeRepeat(
      {
        button: 0,
        pointerId: undefined,
        pointerType: "mouse",
        currentTarget: event.currentTarget,
        target: event.target,
        nativeEvent: event.nativeEvent ?? event,
      },
      delta,
      { startMode: "mouse-fallback" }
    );
  };
  const handleFontSizePointerUp = (event) => {
    event.stopPropagation();
    const repeat = fontSizeRepeatRef.current;
    if ((event.pointerId ?? null) !== repeat.pointerId) return;
    finishFontSizeRelease();
  };
  const cancelFontSizeRepeat = (event) => {
    event.stopPropagation();
    const repeat = fontSizeRepeatRef.current;
    // 其他指针滑过按钮产生的 pointerleave/pointercancel 不得中止本会话。
    if ((event.pointerId ?? null) !== repeat.pointerId) return;
    // pointercancel 是真实中止：无尾随 click，彻底结束会话（清 held、拆监听）。
    if (event.type === "pointercancel") {
      resetFontSizeRepeat();
      return;
    }
    // pointerleave（含 pointerout 派生）＝按住拖离：只停连发节拍，保留释放监听与
    // held 抑制，继续跟踪原指针直到其释放；与文档级 pointermove 移出路径同语义——
    // 释放后的同指针尾随 click 仍被吞，不追加额外步进。
    clearRepeatTimers();
  };
  const handleFontSizeActivate = (event, delta) => {
    const repeat = fontSizeRepeatRef.current;
    const eventPointerId =
      event.pointerId !== undefined
        ? event.pointerId
        : event.nativeEvent?.pointerId;
    const eventDetail = event.nativeEvent?.detail ?? event.detail ?? 0;
    const eventPointerType =
      event.pointerType ?? event.nativeEvent?.pointerType ?? "";
    const explicitNonMouseClick =
      eventPointerType === "touch" || eventPointerType === "pen";
    const sameReleaseOwner =
      (repeat.startMode === "mouse-fallback" && !explicitNonMouseClick) ||
      eventPointerId === repeat.releasedPointerId;
    if (
      repeat.held &&
      sameReleaseOwner &&
      event.currentTarget === repeat.trigger &&
      eventDetail > 0
    ) {
      repeat.held = false;
      return;
    }
    changeFontSize(event, delta);
  };

  const handleMenuKeyDown = (event) => {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      event.stopPropagation();
      setShowMore(false);
      // For Tab, let the browser continue from the trigger in either direction.
      // 键盘关闭：模态此时为真，scriptFocus 不留静默标记，环照常出现。
      scriptFocus(menuButtonRef.current ?? null);
      return;
    }
    navigateMenu(event);
  };

  return (
    // Keep stopPropagation on mouseup: the header also starts drags, and bubbling
    // the release event would interfere with the page's selection handling.
    <div
      className={`kt-tranbox-header${compact ? " kt-tranbox-header--compact" : ""}`}
      onMouseUp={(e) => e.stopPropagation()}
    >
      {draggable && (
        <span className="kt-tranbox-header__drag" aria-hidden="true">
          <DragIndicatorRoundedIcon />
        </span>
      )}

      {/* Left: logo and version. */}
      {!compact && (
        <span className="kt-tranbox-header__brand">
          <span className="kt-tranbox-header__logo">
            <Logo size={16} />
          </span>
          <span className="kt-tranbox-header__title">
            {`${process.env.REACT_APP_NAME} v${process.env.REACT_APP_VERSION}`}
          </span>
        </span>
      )}

      {/* Right: always-visible actions. */}
      <span className="kt-tranbox-header__actions">
        {/* Pinning keeps the panel visible when focus moves outside it. */}
        {setHideClickAway && (
          <IconButton
            title={i18n("btn_tip_click_away")}
            aria-label={i18n("btn_tip_click_away")}
            aria-pressed={!hideClickAway}
            color={hideClickAway ? "default" : "primary"}
            onClick={() => setHideClickAway((pre) => !pre)}
          >
            {hideClickAway ? <PushPinOutlinedIcon /> : <PushPinIcon />}
          </IconButton>
        )}

        {/* Keep less frequent controls in the overflow menu. */}
        <IconButton
          id={menuButtonId}
          ref={menuButtonRef}
          title={i18n("more")}
          aria-expanded={showMore}
          aria-haspopup="menu"
          aria-controls={showMore ? menuId : undefined}
          onClick={() => {
            focusLastItemRef.current = false;
            setShowMore((pre) => !pre);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            event.stopPropagation();
            focusLastItemRef.current = event.key === "ArrowUp";
            setShowMore(true);
          }}
        >
          <MoreVertIcon />
        </IconButton>

        {/* Close the translation panel. */}
        {onClose && (
          <IconButton title={i18n("close")} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        )}
      </span>

      {showMore && (
        <div
          ref={menuRef}
          id={menuId}
          className="kt-tranbox-header__menu"
          style={menuPosition ? { ...menuPosition, right: "auto" } : undefined}
          role="menu"
          aria-labelledby={menuButtonId}
          onKeyDown={handleMenuKeyDown}
        >
          {/* Open in a separate window. */}
          {onOpenSeparateWindow && (
            <button
              type="button"
              tabIndex={-1}
              role="menuitem"
              onClick={onOpenSeparateWindow}
            >
              <OpenInNewIcon />
              <span className="kt-tranbox-header__menu-label">
                {i18n("open_separate_window")}
              </span>
            </button>
          )}

          {/* Toggle the minimal collapsed style. */}
          {setSimpleStyle && (
            <button
              type="button"
              tabIndex={-1}
              role="menuitemcheckbox"
              aria-checked={simpleStyle}
              disabled={simpleStyleDisabled}
              onClick={() => {
                setShowMore(false);
                // Collapsing removes the input; expansion will focus it again.
                // 点击关闭＝指针模态，静默回焦，不在触发器上留下焦点框。
                scriptFocus(menuButtonRef.current ?? null);
                setSimpleStyle((pre) => !pre);
              }}
            >
              {simpleStyle ? <UnfoldMoreIcon /> : <UnfoldLessIcon />}
              <span className="kt-tranbox-header__menu-label">
                {i18n("btn_tip_simple_style")}
              </span>
            </button>
          )}

          {/* Toggle between a fixed position and following the selection. */}
          {setFollowSelection && (
            <button
              type="button"
              tabIndex={-1}
              role="menuitemcheckbox"
              aria-checked={followSelection}
              onClick={() => setFollowSelection((pre) => !pre)}
            >
              {followSelection ? (
                <MyLocationIcon />
              ) : (
                <MyLocationOutlinedIcon />
              )}
              <span className="kt-tranbox-header__menu-label">
                {i18n("btn_tip_follow_selection")}
              </span>
            </button>
          )}

          {/* Cycle through dark, light, and automatic themes. */}
          <button
            type="button"
            tabIndex={-1}
            role="menuitem"
            onClick={toggleDarkMode}
          >
            {darkMode === "dark" ? (
              <DarkModeIcon />
            ) : darkMode === "auto" ? (
              <BrightnessAutoIcon />
            ) : (
              <LightModeIcon />
            )}
            <span className="kt-tranbox-header__menu-label">
              {i18n("btn_tip_dark_mode")}
            </span>
          </button>
          {onFontSizeChange && (
            <div className="kt-tranbox-header__font-size">
              <FormatSizeRoundedIcon />
              <span>{i18n("tranbox_font_size")}</span>
              <div
                className="kt-tranbox-header__font-size-capsule"
                role="group"
                aria-label={i18n("tranbox_font_size")}
              >
                <Button
                  type="button"
                  size="small"
                  role="menuitem"
                  tabIndex={-1}
                  aria-label={i18n("tranbox_font_decrease")}
                  disabled={readingFontSize <= TRANBOX_MIN_FONT_SIZE}
                  onClick={(event) => handleFontSizeActivate(event, -1)}
                  onPointerDown={(event) => startFontSizeRepeat(event, -1)}
                  onMouseDown={(event) =>
                    startFontSizeRepeatFromMouse(event, -1)
                  }
                  onPointerUp={handleFontSizePointerUp}
                  onPointerLeave={cancelFontSizeRepeat}
                  onPointerCancel={cancelFontSizeRepeat}
                >
                  <RemoveIcon />
                </Button>
                <output aria-live="polite">{readingFontSize}px</output>
                <Button
                  type="button"
                  size="small"
                  role="menuitem"
                  tabIndex={-1}
                  aria-label={i18n("tranbox_font_increase")}
                  disabled={readingFontSize >= TRANBOX_MAX_FONT_SIZE}
                  onClick={(event) => handleFontSizeActivate(event, 1)}
                  onPointerDown={(event) => startFontSizeRepeat(event, 1)}
                  onMouseDown={(event) =>
                    startFontSizeRepeatFromMouse(event, 1)
                  }
                  onPointerUp={handleFontSizePointerUp}
                  onPointerLeave={cancelFontSizeRepeat}
                  onPointerCancel={cancelFontSizeRepeat}
                >
                  <AddIcon />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
