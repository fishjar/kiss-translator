import { supportsTouch } from "../../libs/touchCapability";
import TouchTranslateControl from "../../components/TouchTranslateControl";
import {
  PaletteRoundedIcon,
  SelectAllRoundedIcon,
  SettingsRoundedIcon,
  TranslateRoundedIcon,
  TuneRoundedIcon,
  VisibilityRoundedIcon,
  VisibilityOffRoundedIcon,
  CropRoundedIcon,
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
import { createMenuKeyDownHandler } from "../../libs/menuFocus";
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

// Steam 客户端内嵌浏览器（CEF）窗口尺寸与普通浏览器差异很大，沿用浏览器里
// 保存的悬浮球坐标容易落到窗口外或遮挡内容，因此在 Steam 环境下固定贴右居中，
// 窗口过小时先隐藏，等窗口恢复到可用尺寸再显示。
export function isSteamClient(
  userAgent = navigator.userAgent,
  hostname = window.location.hostname
) {
  return (
    userAgent.includes("Valve Steam") ||
    /(^|\.)steamloopback\.host$/.test(hostname) ||
    /(^|\.)steampowered\.com$/.test(hostname) ||
    /(^|\.)steamcommunity\.com$/.test(hostname)
  );
}

export function resolveFabPosition({
  windowSize,
  fabSize,
  fabX,
  fabY,
  fabEdge,
  steam,
}) {
  if (steam) {
    return {
      left: windowSize.w - fabSize,
      top: Math.max(0, (windowSize.h - fabSize) / 2),
      edge: "right",
      steamWait: windowSize.w < 500 || windowSize.h < 300,
    };
  }
  return {
    left: fabX ?? -fabSize,
    top: fabY ?? windowSize.h / 2,
    edge: fabEdge,
    steamWait: false,
  };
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
  const windowSize = useWindowSize();
  const [moved, setMoved] = useState(false); // Track whether a drag occurred.
  const [showFab, setShowFab] = useState(true);
  const [open, setOpen] = useState(false); // Action menu visibility.
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [notice, setNotice] = useState("");
  // 影子容器判据：FAB 锚点挂在 shadow root 内时 MUI focus trap 会把宿主当
  // activeElement 抢焦，需禁 enforceFocus；document 容器保持默认。
  const [isShadowMenu, setIsShadowMenu] = useState(false);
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
  const handleMenuNavigation = useMemo(
    () => createMenuKeyDownHandler({ shadowOnly: true }),
    []
  );
  const { isVideoFullscreen } = useFullscreenDetect();

  useEffect(() => {
    setShowFab(!isVideoFullscreen);
    // Close the menu when video fullscreen hides the FAB,
    // preventing an orphaned panel that cannot be reached or dismissed.
    if (isVideoFullscreen) {
      setOpen(false);
    }
  }, [isVideoFullscreen]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) scriptFocus(anchorRef.current);
  }, []);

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

  useEffect(() => {
    if (!opensMenu || !open) return;

    const ownerDocument = anchorRef.current.ownerDocument;
    let touchMoved = false;
    // Draggable surfaces stop bubbling events. Capture native events and use
    // their composed paths to identify the menu and FAB across shadow roots.
    const handleClickAway = (event) => {
      const path = event.composedPath();
      const themeRoot = menuRef.current?.closest(".kt-m3-root");
      if (
        path.includes(menuRef.current) ||
        path.includes(anchorRef.current) ||
        path.some((node) => node.hasAttribute?.("data-kiss-touch-ui")) ||
        // Select opens on mousedown; release over its portaled backdrop can
        // retarget the click to the common theme root.
        (path[0] === themeRoot &&
          themeRoot?.querySelector(".MuiMenu-root[data-kiss-touch-ui]"))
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
    setOpen((current) => !current);
  }, [closeMenu, moved, opensMenu, opensPopup, processActions, runAction]);

  // Close the menu and return focus to the FAB before menu items unmount.
  const handleMenuKeyDown = useCallback(
    (event) => {
      if (event.key !== "Escape" && event.key !== "Tab") return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    },
    [closeMenu]
  );

  // Position the FAB at the viewport edge and vertical center on first load.
  const fabProps = useMemo(() => {
    const { steamWait, ...position } = resolveFabPosition({
      windowSize,
      fabSize,
      fabX,
      fabY,
      fabEdge,
      steam: isSteamClient(),
    });
    return {
      windowSize,
      width: fabSize,
      height: fabSize,
      ...position,
      steamWait,
    };
  }, [windowSize, fabSize, fabX, fabY, fabEdge]);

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

  const { steamWait, ...draggableProps } = fabProps;
  if (steamWait) return null;

  return (
    <Draggable
      key="fab"
      snapEdge // Keep edge snapping independent of the half-hide preference.
      halfHide={halfHide}
      idleOpacity={opacity}
      fitContent // The fixed menu must not be constrained by the FAB wrapper.
      expanded={opensMenu && open} // Keep the anchor fully revealed while the menu is open.
      {...draggableProps}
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
          aria-controls={opensMenu && open ? "kt-content-fab-menu" : undefined}
          aria-label={i18n(opensPopup ? "fab_click_popup" : "translate")}
          onClick={handleClick}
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
        <Paper ref={menuRef} className="kt-content-fab-menu" elevation={6}>
          <MenuList
            id="kt-content-fab-menu"
            aria-labelledby="kt-content-fab-button"
            onKeyDownCapture={handleMenuNavigation}
            onKeyDown={handleMenuKeyDown}
          >
            {items.map(({ label, icon: Icon, action, disabled }) => (
              <MenuItem
                className="kt-content-fab-menu__item"
                disabled={disabled}
                onClick={disabled ? undefined : action}
                key={label}
              >
                <ListItemIcon>
                  <Icon />
                </ListItemIcon>
                <ListItemText>{label}</ListItemText>
              </MenuItem>
            ))}
            {!supportsTouch() && (
              <MenuItem
                className="kt-content-fab-menu__item"
                role="menuitemcheckbox"
                aria-checked={!hideOnPage}
                disabled={savingVisibility}
                onClick={toggleVisibility}
              >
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
            <div style={{ padding: "4px" }}>
              <TouchTranslateControl processActions={processActions} compact />
            </div>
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
