import { supportsTouch } from "../../libs/touchCapability";
import { useTouchState } from "../../hooks/touchStateMachine";
import Alert from "@mui/material/Alert";
import {
  AdsClickIcon,
  ChevronLeftIcon,
  CropRoundedIcon,
  PaletteRoundedIcon,
  SelectAllRoundedIcon,
  SettingsRoundedIcon,
  TranslateRoundedIcon,
  TuneRoundedIcon,
  VisibilityRoundedIcon,
  VisibilityOffRoundedIcon,
} from "../../components/icons";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Paper from "@mui/material/Paper";
import Popper from "@mui/material/Popper";
import {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import ThemeProvider from "../../hooks/M3Theme";
import Draggable from "./Draggable";
import { SettingProvider } from "../../hooks/Setting";
import {
  EVENT_KISS_INNER,
  MSG_OPEN_OPTIONS,
  MSG_OPEN_TRANBOX,
  MSG_POPUP_TOGGLE,
  MSG_TRANS_TOGGLE,
  MSG_TRANS_TOGGLE_STYLE,
  MSG_TRANSBOX_TOGGLE,
  MSG_IMAGE_SCREENSHOT,
} from "../../config";
import { useI18n } from "../../hooks/I18n";
import { useFab } from "../../hooks/Fab";
import { isExt } from "../../libs/client";
import { sendBgMsg } from "../../libs/msg";
import {
  createMenuKeyDownHandler,
  getMenuActiveElement,
} from "../../libs/menuFocus";
import { scriptFocus } from "../../hooks/focusModality";
import { isFabHiddenOnPage } from "../../libs/fabVisibility";
import useWindowSize from "../../hooks/WindowSize";
import { useFullscreenDetect } from "../../hooks/useFullscreenDetect";
import { ACTION_STYLES } from "./styles";
import {
  FAB_CLICK_ACTION_MENU,
  FAB_CLICK_ACTION_TRANSLATE,
  FAB_CLICK_ACTION_POPUP,
  normalizeFabAppearance,
} from "../../config/fab";
import FloatingButton from "../../components/FloatingButton";

const selectionUnavailable = () => false;

const isCompositionKeyEvent = (event) =>
  event.isComposing === true ||
  event.nativeEvent?.isComposing === true ||
  event.nativeEvent?.nativeEvent?.isComposing === true ||
  event.keyCode === 229;

// The selected row is the single source for the sequential tab stop, so the
// roving focus and the selection state cannot disagree.
function gestureSelectedMode(state) {
  if (state?.mode === "off" || state?.mode === "tap") return state.mode;
  if (state?.mode !== "swipe") return "";
  return state.direction === "left" || state.direction === "right"
    ? `swipe-${state.direction}`
    : "";
}

// A disabled row must never be the tab entry; "off" stays available in every
// state, so it is the fallback whenever the selected row cannot be used.
function gestureTabStopMode(state) {
  const selected = gestureSelectedMode(state);
  if (selected === "off") return "off";
  const usable = Boolean(state?.supported) && !state?.blocked;
  return usable && selected ? selected : "off";
}

function subscribeSelectionEnabled(onChange) {
  const handleChange = (event) => {
    if (event.detail?.action === MSG_TRANSBOX_TOGGLE) onChange();
  };
  document.addEventListener(EVENT_KISS_INNER, handleChange);
  return () => document.removeEventListener(EVENT_KISS_INNER, handleChange);
}

// Flip and shift the menu near viewport edges. The FAB can reach any corner,
// so fallback placements cover all sides to prevent clipping.
export const FAB_POPPER_MODIFIERS = [
  {
    name: "flip",
    enabled: true,
    options: {
      fallbackPlacements: [
        "top-start",
        "bottom-end",
        "bottom-start",
        "right",
        "left",
      ],
    },
  },
  {
    name: "preventOverflow",
    enabled: true,
    options: { padding: 12 },
  },
  { name: "offset", options: { offset: [0, 10] } },
];

/**
 * Floating translation action button for content pages.
 * Supports dragging, edge snapping, and a Material 3 action menu.
 */
export function ContentFabContent({
  fabConfig = {},
  processActions,
  getSelectionEnabled = selectionUnavailable,
  onClose,
  onVisibilityChange,
}) {
  const i18n = useI18n();
  const { fab, updateFab } = useFab();
  const hideOnPage = isFabHiddenOnPage(fab, window.location.href);
  const {
    x: fabX,
    y: fabY,
    edge: fabEdge,
    fabClickAction = FAB_CLICK_ACTION_MENU,
  } = fabConfig || {};
  const {
    halfHide,
    opacity,
    size: fabSize,
  } = normalizeFabAppearance(fabConfig);
  // Use the current tab's runtime state, which can differ from stored settings.
  const selectionEnabled = useSyncExternalStore(
    subscribeSelectionEnabled,
    getSelectionEnabled
  );
  const opensPopup = fabClickAction === FAB_CLICK_ACTION_POPUP;
  const opensMenu =
    fabClickAction !== FAB_CLICK_ACTION_TRANSLATE && !opensPopup;
  const enabledTouchState = supportsTouch() && opensMenu;
  const windowSize = useWindowSize();
  const [moved, setMoved] = useState(false); // Track whether a drag occurred.
  const [showFab, setShowFab] = useState(true);
  const [open, setOpen] = useState(false); // Action menu visibility.
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [notice, setNotice] = useState("");
  // 影子容器判据：FAB 锚点挂在 shadow root 内时 MUI focus trap 会把宿主当
  // activeElement 抢焦，需禁 enforceFocus；document 容器保持默认。
  const [isShadowMenu, setIsShadowMenu] = useState(false);
  const [gestureViewOpen, setGestureViewOpen] = useState(false);
  const [gestureTabStop, setGestureTabStop] = useState(null);
  const gestureReturnRef = useRef(false);
  const gesturePendingRef = useRef(false);
  const activationSuppressionRef = useRef(null);
  const gestureListboxRef = useRef(null);
  const anchorRef = useRef(null);
  // 稳定 ref 回调：卸载回调（node 为 null）只清锚点（Popper/Dialog 定位依赖），
  // 不触发 isShadowMenu 状态更新；仅真实挂载时按节点的 shadow root 判定。
  const handleFabRef = useCallback((node) => {
    anchorRef.current = node;
    if (!node) return;
    setIsShadowMenu(Boolean(node.getRootNode?.()?.host));
  }, []);
  const menuRef = useRef(null);
  const popperRef = useRef(null);
  // Own menu navigation in both topologies so host pages never receive the
  // navigation keys and both roots share one roving implementation.
  const handleMenuNavigation = useMemo(
    () =>
      createMenuKeyDownHandler({
        shadowOnly: false,
        focusItem: (item) => scriptFocus(item, { preventScroll: true }),
      }),
    []
  );
  const handleGestureNavigation = useMemo(
    () =>
      createMenuKeyDownHandler({
        shadowOnly: false,
        focusItem: (item) => scriptFocus(item, { preventScroll: true }),
        preventWhenEmpty: true,
      }),
    []
  );
  const {
    state: touchState,
    failed: touchFailed,
    saveFailed: touchSaveFailed,
    pending: touchPending,
    change: changeTouchGesture,
    refresh: refreshTouchState,
  } = useTouchState(processActions, { enabled: enabledTouchState });
  const selectedGestureMode = gestureSelectedMode(touchState);
  useEffect(() => {
    if (touchPending) gesturePendingRef.current = true;
  }, [touchPending]);
  // While a save is in flight every option is disabled, so none of them may
  // hold the tab stop; it resumes on the usable row once the save settles.
  const gestureTabValue = touchPending
    ? null
    : (gestureTabStop ?? gestureTabStopMode(touchState));
  const gestureSummary = selectedGestureMode
    ? i18n(
        selectedGestureMode === "off"
          ? "touch_summary_off"
          : selectedGestureMode === "tap"
            ? "touch_summary_tap"
            : selectedGestureMode === "swipe-left"
              ? "touch_summary_left"
              : "touch_summary_right"
      )
    : "";
  // 提交失败反馈优先于静默：状态未到达只代表尚未拿到页面回报，
  // 但已发生的提交失败必须给出明确反馈；两者皆无才保持静默。
  const gestureFeedback = touchSaveFailed
    ? i18n("touch_save_failed")
    : touchFailed
      ? i18n("touch_failed")
      : !touchState
        ? ""
        : touchState.blocked
          ? i18n("touch_blocked")
          : touchState.supported
            ? ""
            : i18n("touch_unsupported");
  const { isVideoFullscreen } = useFullscreenDetect();

  const endActivationSuppression = useCallback(() => {
    activationSuppressionRef.current = null;
  }, []);

  const closeMenu = useCallback(
    (restoreFocus = false) => {
      gestureReturnRef.current = false;
      setGestureViewOpen(false);
      setGestureTabStop(null);
      gesturePendingRef.current = false;
      endActivationSuppression();
      setOpen(false);
      if (restoreFocus) scriptFocus(anchorRef.current);
    },
    [endActivationSuppression]
  );

  useEffect(() => {
    setShowFab(!isVideoFullscreen);
    // Close the menu when video fullscreen hides the FAB,
    // preventing an orphaned panel that cannot be reached or dismissed.
    if (isVideoFullscreen) {
      closeMenu();
    }
  }, [closeMenu, isVideoFullscreen]);

  useEffect(() => {
    if (!opensMenu) closeMenu();
  }, [closeMenu, opensMenu]);

  // 焦点照旧进入首项（方向键可用），但环只在键盘模态出现：MenuList 的
  // autoFocusItem 会在鼠标打开时也画环，故关掉它并在此按模态聚焦。
  // 执行口径为同步 effect（与 MenuList autoFocusItem 的 useEnhancedEffect
  // 同时机层级），不用 requestAnimationFrame：焦点归属不得晚于本次提交。
  useLayoutEffect(() => {
    if (!open) return undefined;
    const items = menuRef.current?.querySelectorAll(
      '.MuiMenuItem-root:not(.Mui-disabled), [role="menuitem"]:not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([aria-disabled="true"])'
    );
    scriptFocus(items?.[0] ?? null);
    return undefined;
  }, [open]);

  // Every panel opening starts at the level 1 action menu.
  useEffect(() => {
    if (open && enabledTouchState) {
      gestureReturnRef.current = false;
      setGestureViewOpen(false);
      setGestureTabStop(null);
      gesturePendingRef.current = false;
      refreshTouchState();
    }
  }, [open, enabledTouchState, refreshTouchState]);

  // Leaving level 2 only toggles `hidden` on the wrapper div, so the listbox
  // element keeps its identity while the 500ms typeahead timeout is still
  // running; without this reset the stale prefix would leak into the next
  // visit. Clear it on the way out; a single open session keeps continuous
  // character search intact.
  useEffect(() => {
    if (!gestureViewOpen) handleGestureNavigation.resetTypeahead?.();
  }, [gestureViewOpen, handleGestureNavigation]);

  useEffect(() => {
    if (!opensMenu || !open) return;

    const ownerDocument = anchorRef.current.ownerDocument;
    let touchMoved = false;
    // Draggable surfaces stop bubbling events. Capture native events and use
    // their composed paths to identify the menu and FAB across shadow roots.
    const handleClickAway = (event) => {
      const path = event.composedPath();
      if (
        path.includes(menuRef.current) ||
        path.includes(anchorRef.current) ||
        path.some((node) => node.hasAttribute?.("data-kiss-touch-ui"))
      ) {
        return;
      }
      closeMenu();
    };
    const handleTouchStart = () => {
      touchMoved = false;
    };
    const handleTouchMove = () => {
      touchMoved = true;
    };
    const handleTouchEnd = (event) => {
      if (!touchMoved) handleClickAway(event);
      touchMoved = false;
    };

    ownerDocument.addEventListener("click", handleClickAway, true);
    ownerDocument.addEventListener("touchstart", handleTouchStart, true);
    ownerDocument.addEventListener("touchmove", handleTouchMove, true);
    ownerDocument.addEventListener("touchend", handleTouchEnd, true);
    return () => {
      ownerDocument.removeEventListener("click", handleClickAway, true);
      ownerDocument.removeEventListener("touchstart", handleTouchStart, true);
      ownerDocument.removeEventListener("touchmove", handleTouchMove, true);
      ownerDocument.removeEventListener("touchend", handleTouchEnd, true);
    };
  }, [closeMenu, open, opensMenu]);

  const syncContainerScroll = useCallback((element) => {
    const scroller = menuRef.current;
    if (!scroller || !element) return;
    const bounds = scroller.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    // 焦点环 outline(2px)+offset(2px) 共向外 4px，需整体滚入可视区，避免贴边被裁。
    const ring = 4;
    if (rect.top - ring < bounds.top)
      scroller.scrollTop += rect.top - ring - bounds.top;
    else if (rect.bottom + ring > bounds.bottom)
      scroller.scrollTop += rect.bottom + ring - bounds.bottom;
  }, []);

  // Level 2 opens on the selected or first usable option; returning hands
  // focus back to the entry row. Rows are focused, containers never are.
  useEffect(() => {
    if (!gestureViewOpen) {
      if (!gestureReturnRef.current) return;
      gestureReturnRef.current = false;
      const entry = menuRef.current?.querySelector("#kt-fab-gesture-entry");
      if (!entry) return;
      scriptFocus(entry);
      if (getMenuActiveElement(entry) === entry) syncContainerScroll(entry);
      return;
    }
    const listbox = gestureListboxRef.current;
    if (!listbox) return;
    setGestureTabStop(null);
    const options = Array.from(
      listbox.querySelectorAll('[role="option"]')
    ).filter((option) => option.getAttribute("aria-disabled") !== "true");
    const target =
      options.find(
        (option) => option.getAttribute("aria-selected") === "true"
      ) || options[0];
    if (!target) {
      // 全部选项不可用（如保存 pending）时焦点不能掉回 body：交给返回按钮，
      // 保持键盘可继续退出本视图。找不到返回钮则不聚焦（宁缺勿错）。
      const back = listbox.parentElement?.querySelector(
        ".kt-content-fab-menu__back"
      );
      scriptFocus(back);
      if (back && getMenuActiveElement(back) === back) {
        syncContainerScroll(back);
      }
      return;
    }
    scriptFocus(target);
    if (getMenuActiveElement(target) === target) syncContainerScroll(target);
    setGestureTabStop(target.dataset.mode ?? null);
  }, [gestureViewOpen, syncContainerScroll]);

  // A state pushed while the listbox is open can disable the current stop;
  // repair the stop back to "off" without stealing focus.
  useEffect(() => {
    if (!gestureViewOpen || !gestureTabStop || touchPending) return;
    const listbox = gestureListboxRef.current;
    const option = listbox?.querySelector(
      `[role="option"][data-mode="${gestureTabStop}"]`
    );
    if (option?.getAttribute("aria-disabled") === "true") {
      setGestureTabStop("off");
    }
  }, [gestureTabStop, gestureViewOpen, touchPending, touchState]);

  useEffect(() => {
    if (!gestureViewOpen || touchPending || !gesturePendingRef.current) return;
    gesturePendingRef.current = false;
    setGestureTabStop(gestureTabStopMode(touchState));
  }, [gestureViewOpen, touchPending, touchState]);

  const closeGestureView = () => {
    gestureReturnRef.current = true;
    endActivationSuppression();
    setGestureViewOpen(false);
  };

  // Record which element a modified or repeated activation belongs to, so the
  // synthetic click it produces on that same element can be swallowed.
  const beginActivationSuppression = useCallback((event) => {
    activationSuppressionRef.current = {
      target: event.target,
      key: event.key,
    };
  }, []);

  const consumeActivationSuppression = useCallback(
    (event) => {
      const recorded = activationSuppressionRef.current;
      if (!recorded) return false;
      const target =
        event?.currentTarget || event?.composedPath?.()[0] || event?.target;
      if (recorded.target !== target) return false;
      // A key event that arrives through the click path is the activation a
      // non-button row produces on key release. It belongs to the suppressed
      // press only when it carries the recorded key; any other key keeps the
      // sequence pending.
      if (
        event?.type !== "click" &&
        event?.keyCode !== 229 &&
        recorded.key !== event.key
      ) {
        return true;
      }
      endActivationSuppression();
      return true;
    },
    [endActivationSuppression]
  );

  const isModifiedActivation = (event) =>
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    isCompositionKeyEvent(event);

  const suppressModifiedActivation = (event) => {
    if (!isModifiedActivation(event)) return false;
    if (
      [
        "Enter",
        " ",
        "ArrowRight",
        "ArrowLeft",
        "ArrowUp",
        "ArrowDown",
        "PageDown",
        "PageUp",
        "Home",
        "End",
      ].includes(event.key)
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter" || event.key === " ") {
        beginActivationSuppression(event);
      }
    }
    return true;
  };

  const selectGestureOption = (value) => {
    // Disabled options stay unselectable from every path: pointer, keyboard
    // and programmatic clicks all funnel through here. A pending save gates
    // every option including off; the view stays open while a click is
    // rejected. Off remains selectable after a save finishes even when the
    // page is unsupported or blocked.
    if (
      touchPending ||
      (value !== "off" && (!touchState?.supported || touchState?.blocked))
    ) {
      return;
    }
    if (
      value !== "off" &&
      value === selectedGestureMode &&
      !touchFailed &&
      !touchSaveFailed
    ) {
      closeGestureView();
      return;
    }
    const [mode, direction] = value.split("-");
    changeTouchGesture(mode, direction);
    closeGestureView();
  };

  useEffect(() => {
    const ownerDocument = anchorRef.current?.ownerDocument || document;
    const focusRoot =
      anchorRef.current?.getRootNode?.() === ownerDocument
        ? ownerDocument
        : anchorRef.current?.getRootNode?.();
    const activationRoots = [ownerDocument, focusRoot].filter(
      (root, index, roots) => root && roots.indexOf(root) === index
    );
    const endOnKeyup = (event) => {
      const recorded = activationSuppressionRef.current;
      if (!recorded) return;
      if (event.keyCode === 229) {
        endActivationSuppression();
        return;
      }
      // A Space release is the moment a non-button row produces its click, so
      // only the path that swallows that activation may end the sequence.
      if (recorded.key === event.key && event.key !== " ") {
        endActivationSuppression();
      }
    };
    const endOnComposition = () => endActivationSuppression();
    const endOnBlur = () => endActivationSuppression();
    for (const root of activationRoots) {
      root.addEventListener("keyup", endOnKeyup, true);
      root.addEventListener("compositionend", endOnComposition, true);
      root.addEventListener("blur", endOnBlur, true);
    }
    return () => {
      for (const root of activationRoots) {
        root.removeEventListener("keyup", endOnKeyup, true);
        root.removeEventListener("compositionend", endOnComposition, true);
        root.removeEventListener("blur", endOnBlur, true);
      }
    };
  }, [endActivationSuppression]);

  // Clear a stale activation suppression: any other key releases it, and an
  // ordinary unmodified press of the recorded key does too.
  const releaseSuppressionForKey = (event, keys) => {
    const recorded = activationSuppressionRef.current;
    if (!recorded) return;
    if (!keys.includes(event.key)) {
      endActivationSuppression();
      return;
    }
    if (
      recorded.target === event.target &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.repeat &&
      !isCompositionKeyEvent(event) &&
      recorded.key === event.key
    ) {
      endActivationSuppression();
    }
  };

  const handleMenuKeyDownCapture = (event) => {
    releaseSuppressionForKey(event, ["Enter", " ", "Escape"]);
    if (event.key === "Escape" && isCompositionKeyEvent(event)) return;
    if (suppressModifiedActivation(event)) return;
    handleMenuNavigation(event);
    if (event.defaultPrevented) {
      syncContainerScroll(getMenuActiveElement(menuRef.current));
      return;
    }
    if (event.repeat && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      event.stopPropagation();
      beginActivationSuppression(event);
      return;
    }
    if (
      event.target?.closest?.("#kt-fab-gesture-entry") &&
      (event.key === "Enter" || event.key === " " || event.key === "ArrowRight")
    ) {
      event.preventDefault();
      event.stopPropagation();
      setGestureViewOpen(true);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      const item = event.target?.closest?.('[role^="menuitem"]');
      if (!item) return;
      event.preventDefault();
      event.stopPropagation();
      // Disabled items swallow the key, mirroring the gesture option branch.
      if (item.getAttribute("aria-disabled") !== "true") {
        item.click();
      }
    }
  };

  const handleGestureKeyDownCapture = (event) => {
    releaseSuppressionForKey(event, ["Enter", " "]);
    if (suppressModifiedActivation(event)) return;
    const { key } = event;
    if (event.repeat && (key === "Enter" || key === " ")) {
      event.preventDefault();
      event.stopPropagation();
      beginActivationSuppression(event);
      return;
    }
    if (key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (key === "Escape" || key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      closeGestureView();
      return;
    }
    if (key === "Enter" || key === " ") {
      const option = event.target?.closest?.('[role="option"]');
      if (option?.dataset?.mode) {
        event.preventDefault();
        event.stopPropagation();
        if (option.getAttribute("aria-disabled") !== "true") {
          selectGestureOption(option.dataset.mode);
        }
        return;
      }
      if (event.target?.closest?.(".kt-content-fab-menu__back")) {
        event.preventDefault();
        event.stopPropagation();
        closeGestureView();
        return;
      }
      return;
    }
    const movesForward =
      key === "ArrowDown" || key === "ArrowRight" || key === "PageDown";
    const movesBackward = key === "ArrowUp" || key === "PageUp";
    if (movesForward || movesBackward) {
      // The back button is a plain button, not a listbox option. Keep it in
      // the same roving ring symmetrically: from the first option up, or from
      // the last option down, focus it; from it, a forward key resumes at the
      // first option and a backward key at the last. A single usable option
      // keeps the plain listbox wrap, where both keys stay on that option.
      // Horizontal and paging keys share this ring so none of them escape to
      // the host page while the listbox holds focus.
      const listbox = gestureListboxRef.current;
      const active = getMenuActiveElement(listbox);
      const options = Array.from(
        listbox?.querySelectorAll('[role="option"]') || []
      ).filter((option) => option.getAttribute("aria-disabled") !== "true");
      const back = event.currentTarget.querySelector(
        ".kt-content-fab-menu__back"
      );
      const moveTo = (target) => {
        event.preventDefault();
        event.stopPropagation();
        scriptFocus(target);
        if (!target) return;
        syncContainerScroll(target);
        if (target.dataset.mode) setGestureTabStop(target.dataset.mode);
      };
      if (options.length >= 1) {
        if (active === back) {
          moveTo(movesForward ? options[0] : options[options.length - 1]);
          return;
        }
        const index = options.indexOf(active);
        if (options.length > 1) {
          if (index === 0 && movesBackward) {
            moveTo(back);
            return;
          }
          if (index === options.length - 1 && movesForward) {
            moveTo(back);
            return;
          }
        }
        if (index !== -1) {
          const nextIndex = movesForward
            ? (index + 1) % options.length
            : (index - 1 + options.length) % options.length;
          moveTo(options[nextIndex]);
          return;
        }
        // 焦点不在任一可用选项上（后台读数把当前焦点项置为禁用）：前进键落首个
        // 可用项、后退键落末个可用项，避免键盘用户被困在禁用项上。
        moveTo(movesForward ? options[0] : options[options.length - 1]);
        return;
      }
      // 没有任何可用选项（如保存期间全部禁用）：焦点交给返回钮，保持键盘可退出。
      moveTo(back);
      return;
    }
    handleGestureNavigation(event);
    if (event.defaultPrevented) {
      const active = getMenuActiveElement(gestureListboxRef.current);
      syncContainerScroll(active);
      if (active?.dataset?.mode) setGestureTabStop(active.dataset.mode);
    }
  };

  // Popper does not observe the anchor's edge-reveal transform animation.
  const updateMenuPosition = useCallback(() => {
    popperRef.current?.update();
  }, []);

  // Handle the start of a drag without changing ordinary click behavior.
  const handleStart = useCallback(() => {
    setMoved(false);
  }, []);

  // Close the menu before its transformed anchor moves away from it.
  const handleMove = useCallback(() => {
    setMoved(true);
    closeMenu(true);
  }, [closeMenu]);

  // Run an action and close the menu.
  const runAction = useCallback(
    (action) => {
      processActions({ action });
      closeMenu(true);
    },
    [closeMenu, processActions]
  );

  const runItemAction = useCallback(
    (action) => (event) => {
      if (consumeActivationSuppression(event)) return;
      action();
    },
    [consumeActivationSuppression]
  );

  // Open the extension options page in a new browser tab.
  const openSettings = useCallback(() => {
    // Navigation can synchronously deactivate this page. Do not restore focus
    // afterward, which would reveal the FAB again when returning to this tab.
    closeMenu();
    if (isExt) {
      sendBgMsg(MSG_OPEN_OPTIONS);
    } else {
      window.open(
        process.env.REACT_APP_OPTIONSPAGE,
        "_blank",
        "noopener,noreferrer"
      );
    }
  }, [closeMenu]);

  const toggleVisibility = async () => {
    // Matching exceptions invert this global preference on the current page.
    const isHide = !fab?.isHide;
    const nextHideOnPage = !hideOnPage;
    setSavingVisibility(true);
    try {
      await updateFab({ isHide });
      onVisibilityChange?.(nextHideOnPage);
      closeMenu();
      if (nextHideOnPage) {
        setNotice("fab_hidden_shortcut_hint");
      }
    } catch (_error) {
      setNotice("popup_save_failed");
    } finally {
      setSavingVisibility(false);
    }
  };

  const closeNotice = () => {
    setNotice("");
    // Keep the host visible until its shortcut reminder has been dismissed.
    if (notice === "fab_hidden_shortcut_hint") onClose?.();
  };

  // Ignore clicks after dragging to prevent accidental activation.
  const handleClick = useCallback(() => {
    if (moved) {
      return;
    }
    if (opensPopup) {
      // Let the panel manage focus when it opens and closes.
      closeMenu();
      processActions({ action: MSG_POPUP_TOGGLE });
      return;
    }
    if (!opensMenu) {
      runAction(MSG_TRANS_TOGGLE);
      return;
    }
    if (open) {
      closeMenu();
    } else {
      setOpen(true);
    }
  }, [
    closeMenu,
    moved,
    open,
    opensMenu,
    opensPopup,
    processActions,
    runAction,
  ]);

  // Close the menu and return focus to the FAB before menu items unmount.
  const handleMenuKeyDown = useCallback(
    (event) => {
      if (event.key !== "Escape" && event.key !== "Tab") return;
      if (event.key === "Escape" && isCompositionKeyEvent(event)) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    },
    [closeMenu]
  );

  // Position the FAB at the viewport edge and vertical center on first load.
  const fabProps = useMemo(
    () => ({
      windowSize,
      width: fabSize,
      height: fabSize,
      left: fabX ?? -fabSize,
      top: fabY ?? windowSize.h / 2,
      edge: fabEdge,
    }),
    [windowSize, fabSize, fabX, fabY, fabEdge]
  );

  const items = [
    {
      label: i18n("popup_translate_page"),
      icon: TranslateRoundedIcon,
      action: () => runAction(MSG_TRANS_TOGGLE),
    },
    {
      label: i18n("fab_toggle_style"),
      icon: PaletteRoundedIcon,
      action: () => runAction(MSG_TRANS_TOGGLE_STYLE),
    },
    {
      label: i18n("fab_open_translation"),
      icon: SelectAllRoundedIcon,
      action: () => runAction(MSG_OPEN_TRANBOX),
      disabled: !selectionEnabled,
    },
    {
      label: i18n("image_screenshot_translate", "截图翻译"),
      icon: CropRoundedIcon,
      action: () => runAction(MSG_IMAGE_SCREENSHOT),
    },
    {
      label: i18n("open_menu"),
      icon: TuneRoundedIcon,
      action: () => runAction(MSG_POPUP_TOGGLE),
    },
    {
      label: i18n("open_setting"),
      icon: SettingsRoundedIcon,
      action: openSettings,
    },
  ].filter((item) => !item.hidden);

  return (
    <Draggable
      key="fab"
      snapEdge // Keep edge snapping independent of the half-hide preference.
      halfHide={halfHide}
      idleOpacity={opacity}
      fitContent // The fixed menu must not be constrained by the FAB wrapper.
      expanded={opensMenu && open} // Keep the anchor fully revealed while the menu is open.
      {...fabProps}
      show={showFab}
      onStart={handleStart}
      onMove={handleMove}
      onDeactivate={closeMenu}
      onPositionTransitionEnd={updateMenuPosition}
      handler={
        <FloatingButton
          id="kt-content-fab-button"
          ref={handleFabRef}
          size={fabSize}
          opensMenu={opensMenu}
          open={open}
          aria-expanded={opensMenu ? open : undefined}
          type="button"
          className={open ? "kt-content-fab--x" : ""}
          aria-haspopup={opensMenu ? "menu" : opensPopup ? "dialog" : undefined}
          aria-controls={
            opensMenu && open ? "kt-content-fab-menu-panel" : undefined
          }
          aria-label={i18n(opensPopup ? "fab_click_popup" : "translate")}
          onClick={(event) => {
            if (consumeActivationSuppression(event)) return;
            handleClick();
          }}
          onPointerDownCapture={() => {
            endActivationSuppression();
          }}
        />
      }
    >
      <Popper
        popperRef={popperRef}
        open={opensMenu && open && Boolean(anchorRef.current)}
        anchorEl={anchorRef.current}
        placement="top-end"
        // Render inside the content page's shadow root to retain M3Theme styles;
        // a portal to document.body would escape that root.
        disablePortal
        popperOptions={{ strategy: "fixed" }}
        modifiers={FAB_POPPER_MODIFIERS}
      >
        <Paper
          ref={menuRef}
          id="kt-content-fab-menu-panel"
          data-kt-fab-menu-panel=""
          className="kt-content-fab-menu"
          elevation={6}
          onPointerDownCapture={() => {
            endActivationSuppression();
          }}
        >
          <MenuList
            id="kt-content-fab-menu"
            aria-labelledby="kt-content-fab-button"
            hidden={gestureViewOpen}
            onKeyDownCapture={handleMenuKeyDownCapture}
            onKeyDown={handleMenuKeyDown}
          >
            {items.map(({ label, icon: Icon, action, disabled }) => (
              <MenuItem
                className="kt-content-fab-menu__item"
                disabled={disabled}
                onClick={disabled ? undefined : runItemAction(action)}
                key={label}
              >
                <span className="kt-state-layer" aria-hidden="true" />
                <ListItemIcon>
                  <Icon />
                </ListItemIcon>
                <ListItemText>{label}</ListItemText>
              </MenuItem>
            ))}
            {supportsTouch() && (
              <MenuItem
                id="kt-fab-gesture-entry"
                className="kt-content-fab-menu__item"
                aria-haspopup="listbox"
                aria-expanded={gestureViewOpen}
                aria-controls="kt-fab-gesture-listbox"
                onClick={(event) => {
                  if (consumeActivationSuppression(event)) return;
                  setGestureViewOpen(true);
                }}
              >
                <span className="kt-state-layer" aria-hidden="true" />
                <ListItemIcon>
                  <AdsClickIcon />
                </ListItemIcon>
                <ListItemText>{i18n("touch_mode_short")}</ListItemText>
                <span className="kt-content-fab-menu__entry-summary">
                  {gestureSummary}
                </span>
              </MenuItem>
            )}
            {!supportsTouch() && (
              <MenuItem
                className="kt-content-fab-menu__item"
                role="menuitemcheckbox"
                aria-checked={!hideOnPage}
                disabled={savingVisibility}
                onClick={(event) => {
                  if (consumeActivationSuppression(event)) return;
                  toggleVisibility();
                }}
              >
                <span className="kt-state-layer" aria-hidden="true" />
                <ListItemIcon>
                  {hideOnPage ? (
                    <VisibilityRoundedIcon />
                  ) : (
                    <VisibilityOffRoundedIcon />
                  )}
                </ListItemIcon>
                <ListItemText>
                  {i18n(hideOnPage ? "fab_always_show" : "fab_turn_off")}
                </ListItemText>
              </MenuItem>
            )}
          </MenuList>
          {supportsTouch() && (
            <div
              className="kt-content-fab-menu__gesture"
              hidden={!gestureViewOpen}
              onKeyDownCapture={handleGestureKeyDownCapture}
            >
              <button
                type="button"
                className="kt-content-fab-menu__item kt-content-fab-menu__back"
                onClick={(event) => {
                  if (consumeActivationSuppression(event)) return;
                  closeGestureView();
                }}
              >
                <span className="kt-state-layer" aria-hidden="true" />
                <ListItemIcon>
                  <ChevronLeftIcon />
                </ListItemIcon>
                <ListItemText>{i18n("touch_gesture_back")}</ListItemText>
              </button>
              <div
                id="kt-fab-gesture-listbox"
                ref={gestureListboxRef}
                role="listbox"
                aria-label={i18n("touch_mode")}
                aria-busy={touchPending || undefined}
                className="kt-content-fab-menu__listbox"
              >
                <button
                  type="button"
                  role="option"
                  className="kt-content-fab-menu__option"
                  aria-selected={selectedGestureMode === "off"}
                  aria-disabled={touchPending || undefined}
                  tabIndex={gestureTabValue === "off" ? 0 : -1}
                  data-mode="off"
                  onClick={(event) => {
                    if (consumeActivationSuppression(event)) return;
                    selectGestureOption("off");
                  }}
                >
                  <span className="kt-state-layer" aria-hidden="true" />
                  <span className="kt-content-fab-menu__option-label">
                    {i18n("touch_off")}
                  </span>
                </button>
                <button
                  type="button"
                  role="option"
                  className="kt-content-fab-menu__option"
                  aria-selected={selectedGestureMode === "tap"}
                  aria-disabled={
                    touchPending ||
                    !touchState?.supported ||
                    touchState?.blocked
                  }
                  tabIndex={gestureTabValue === "tap" ? 0 : -1}
                  data-mode="tap"
                  onClick={(event) => {
                    if (consumeActivationSuppression(event)) return;
                    selectGestureOption("tap");
                  }}
                >
                  <span className="kt-state-layer" aria-hidden="true" />
                  <span className="kt-content-fab-menu__option-label">
                    {i18n("touch_tap")}
                  </span>
                </button>
                {["right", "left"].map((direction) => {
                  const value = `swipe-${direction}`;
                  const selected = selectedGestureMode === value;
                  return (
                    <button
                      key={direction}
                      type="button"
                      role="option"
                      className="kt-content-fab-menu__option"
                      aria-selected={selected}
                      aria-disabled={
                        touchPending ||
                        !touchState?.supported ||
                        touchState?.blocked
                      }
                      tabIndex={gestureTabValue === value ? 0 : -1}
                      data-mode={value}
                      onClick={(event) => {
                        if (consumeActivationSuppression(event)) return;
                        selectGestureOption(value);
                      }}
                    >
                      <span className="kt-state-layer" aria-hidden="true" />
                      <span className="kt-content-fab-menu__option-label">
                        {i18n(
                          direction === "left" ? "touch_left" : "touch_right"
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {supportsTouch() && gestureFeedback && (
            <Alert role="status" severity="info">
              {gestureFeedback}
            </Alert>
          )}
        </Paper>
      </Popper>
      <Dialog
        open={Boolean(notice)}
        // Retain shadow-root styles without inheriting the draggable transform.
        container={() => anchorRef.current?.closest(".kt-m3-root")}
        disableEnforceFocus={isShadowMenu}
        disableRestoreFocus
        disableScrollLock
        onClose={closeNotice}
        aria-labelledby="kt-content-fab-notice-title"
        aria-describedby="kt-content-fab-notice-message"
        maxWidth="xs"
        fullWidth
        sx={{ zIndex: 2147483647 }}
      >
        <DialogTitle id="kt-content-fab-notice-title">
          {i18n("hide_fab_button")}
        </DialogTitle>
        <DialogContent>
          <DialogContentText id="kt-content-fab-notice-message">
            {i18n(notice)}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={closeNotice}>
            {i18n("close")}
          </Button>
        </DialogActions>
      </Dialog>
    </Draggable>
  );
}

export default function ContentFab(props) {
  return (
    <SettingProvider context="fab">
      <ThemeProvider>
        <style>{ACTION_STYLES}</style>
        <ContentFabContent {...props} />
      </ThemeProvider>
    </SettingProvider>
  );
}
