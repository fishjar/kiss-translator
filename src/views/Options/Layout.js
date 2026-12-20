import { SDK_VERSION } from "../../providers/sdk/version";
import { logger } from "../../libs/log";
import { isGm } from "../../libs/client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import Button from "@mui/material/Button";
import Header from "./Header";
import Navigator from "./Navigator";
import { useI18n } from "../../hooks/I18n";
import { useMediaQueryMatch } from "../../hooks/MediaQuery";
import { useSetting } from "../../hooks/Setting";
import { OPTIONS_STYLES } from "./styles";
import { normalizeOptionsPath } from "./paths";
import {
  getSettingsSearchTarget,
  getSettingsSearchLabel,
  getSettingsSearchPrerequisite,
} from "./search";
import SettingsSearchTarget from "./SettingsSearchTarget";

const WIDE_PAGE_PATHS = new Set([
  "/apis",
  "/plugins",
  "/playground",
  "/diagnostics",
  "/prompts",
  "/terms",
]);
const FULL_WIDTH_PAGE_PATHS = new Set(["/file-translate"]);

export const isWideOptionsPage = (pathname) =>
  WIDE_PAGE_PATHS.has(normalizeOptionsPath(pathname));

export const isFullWidthOptionsPage = (pathname) =>
  FULL_WIDTH_PAGE_PATHS.has(normalizeOptionsPath(pathname));

export const VERSION_REGEX = /^(\d+)\.(\d+)\.(\d+)$/;

/**
 * 校验版本号字符串是否为合法的纯数字三段式 (X.Y.Z) 格式
 */
export function isValidVersion(version) {
  if (typeof version !== "string") return false;
  return VERSION_REGEX.test(version.trim());
}

/**
 * 解析版本号为数字数组 [major, minor, patch]
 */
export function parseVersion(version) {
  if (!isValidVersion(version)) return null;
  const match = version.trim().match(VERSION_REGEX);
  if (!match) return null;
  return [
    parseInt(match[1], 10),
    parseInt(match[2], 10),
    parseInt(match[3], 10),
  ];
}

/**
 * 比较远端版本与当前版本，仅当远端版本严格大于当前版本时返回 true
 */
export function isNewerVersion(remoteVersion, currentVersion) {
  const remote = parseVersion(remoteVersion);
  const current = parseVersion(currentVersion);
  if (!remote || !current) return false;

  for (let i = 0; i < 3; i++) {
    if (remote[i] !== current[i]) {
      return remote[i] > current[i];
    }
  }
  return false;
}

export async function fetchLatestVersion({ signal, now = Date.now } = {}) {
  const versionUrls = [
    process.env.REACT_APP_VERSION_URL,
    process.env.REACT_APP_VERSION_URL_GITHUB,
  ].filter(Boolean);
  let lastError;

  for (const versionUrl of versionUrls) {
    try {
      const response = await fetch(`${versionUrl}?t=${now()}`, { signal });
      if (!response.ok) {
        throw new Error(`Version request failed: ${response.status}`);
      }
      const text = (await response.text()).trim();
      // 防御网络拦截返回 HTML 登录页或拦截文案
      if (!isValidVersion(text)) {
        throw new Error(`Invalid version format from ${versionUrl}`);
      }
      return text;
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      lastError = error;
    }
  }

  throw lastError || new Error("No version URL configured");
}

export default function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const pathname = normalizeOptionsPath(location.pathname);
  const i18n = useI18n();
  const { setting } = useSetting();
  const checkUpdate = setting?.checkUpdate ?? true;
  const currentVersion = isGm
    ? window.APP_INFO?.version
    : process.env.REACT_APP_VERSION;
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [liteDialogOpen, setLiteDialogOpen] = useState(false);
  const showLiteDialog = useCallback(() => {
    setNavigationOpen(false);
    setLiteDialogOpen(true);
  }, []);
  const navigationTriggerRef = useRef(null);
  const backgroundRef = useRef(null);
  const mainRef = useRef(null);
  const [latestVersion, setLatestVersion] = useState("");
  const isMobile = useMediaQueryMatch("(max-width: 1179px)");
  const isWidePage = isWideOptionsPage(pathname);
  const isFullWidthPage = isFullWidthOptionsPage(pathname);
  const searchTarget = getSettingsSearchTarget(pathname, location.search);
  const prerequisite = getSettingsSearchPrerequisite(pathname, searchTarget);

  useEffect(() => {
    if (process.env.REACT_APP_LITE === "true" && pathname === "/local-ai") {
      // 旧链接仍可解释这个入口，但不保留空白的本地 AI 设置路由。
      navigate("/", { replace: true });
      setLiteDialogOpen(true);
    }
  }, [navigate, pathname]);

  useEffect(() => {
    if (process.env.NODE_ENV === "test") return undefined;
    if (!checkUpdate || !isValidVersion(currentVersion)) {
      setLatestVersion("");
      return undefined;
    }
    let active = true;
    const controller = new AbortController();
    fetchLatestVersion({ signal: controller.signal })
      .then((version) => {
        if (active) {
          setLatestVersion(
            isNewerVersion(version, currentVersion) ? version : ""
          );
        }
      })
      .catch((error) => {
        if (error.name !== "AbortError") {
          logger.child("options").error("fetch version error:", error);
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [checkUpdate, currentVersion]);

  useEffect(() => {
    setNavigationOpen(false);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [location.pathname]);

  useEffect(() => {
    const main = mainRef.current;
    // Chromium can focus a nearby input when a slight drag or triple-click
    // starts in the margin. Cancel selection only, so mousedown still blurs.
    const preventMarginSelection = (event) => {
      if (event.target !== main) return;
      event.preventDefault();
      main.ownerDocument.getSelection()?.removeAllRanges();
    };
    main.addEventListener("selectstart", preventMarginSelection);
    return () =>
      main.removeEventListener("selectstart", preventMarginSelection);
  }, []);

  useLayoutEffect(() => {
    if (!isMobile || !navigationOpen) return undefined;
    const navigation = document.getElementById("kt-options-navigation");
    if (!navigation) return undefined;
    const scrollStyles = [
      document.documentElement.style,
      document.body.style,
    ].map((style) => {
      const overflowProperties = ["overflow", "overflow-x", "overflow-y"].map(
        (property) => [
          property,
          style.getPropertyValue(property),
          style.getPropertyPriority(property),
        ]
      );
      style.setProperty("overflow", "hidden", "important");
      return { style, overflowProperties };
    });
    const background = backgroundRef.current;
    const backgroundFocusTargets = getNavigationFocusTargets(background).map(
      (element) => [element, element.getAttribute("tabindex")]
    );
    backgroundFocusTargets.forEach(([element]) => {
      element.setAttribute("tabindex", "-1");
    });

    const focusNavigation = (last = false) => {
      const focusTargets = getNavigationFocusTargets(navigation);
      const target = last
        ? focusTargets[focusTargets.length - 1]
        : focusTargets[0];
      (target || navigation).focus();
    };
    focusNavigation();
    background?.setAttribute("aria-hidden", "true");
    background?.setAttribute("inert", "");

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setNavigationOpen(false);
        return;
      }
      const focusTargets = getNavigationFocusTargets(navigation);
      if (event.key !== "Tab") return;
      if (focusTargets.length === 0) {
        event.preventDefault();
        navigation.focus();
        return;
      }
      const first = focusTargets[0];
      const last = focusTargets[focusTargets.length - 1];
      if (!navigation.contains(document.activeElement)) {
        event.preventDefault();
        focusNavigation(event.shiftKey);
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        focusNavigation(true);
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        focusNavigation();
      }
    };

    const handleFocusIn = (event) => {
      if (!navigation.contains(event.target)) focusNavigation();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn);
      background?.removeAttribute("aria-hidden");
      background?.removeAttribute("inert");
      backgroundFocusTargets.forEach(([element, tabIndex]) => {
        if (tabIndex === null) element.removeAttribute("tabindex");
        else element.setAttribute("tabindex", tabIndex);
      });
      scrollStyles.forEach(({ style, overflowProperties }) => {
        overflowProperties.forEach(([property]) => {
          style.removeProperty(property);
        });
        overflowProperties.forEach(([property, value, priority]) => {
          if (value) style.setProperty(property, value, priority);
        });
      });
      navigationTriggerRef.current?.focus({ preventScroll: true });
    };
  }, [isMobile, navigationOpen]);

  const page = useMemo(() => {
    const pages = {
      "/": [i18n("options_overview"), i18n("options_overview_description")],
      "/styles": [
        i18n("options_appearance"),
        i18n("options_appearance_description"),
      ],
      "/rules": [
        i18n("options_web_translation"),
        i18n("options_web_description"),
      ],
      "/tranbox": [
        i18n("selection_translate"),
        i18n("options_selection_description"),
      ],
      "/mousehover": [
        i18n("touch_paragraph"),
        i18n("touch_settings_description"),
      ],
      "/input": [i18n("input_translate"), i18n("options_input_description")],
      "/subtitle": [
        i18n("subtitle_translate"),
        i18n("options_subtitle_description"),
      ],
      "/image-translate": [
        i18n("image_translate", "图片翻译"),
        i18n(
          "options_image_translate_description",
          "网页图片悬停识别、截图框选翻译与模型配置"
        ),
      ],
      "/apis": [
        i18n("options_service_config", "服务配置"),
        i18n("options_services_description"),
      ],
      "/terms": [
        i18n("terminology_tables"),
        i18n("terminology_description_help"),
      ],
      "/prompts": [
        i18n("prompt_management"),
        i18n("options_prompts_description"),
      ],
      "/plugins": [
        i18n("provider_plugins", "接口插件"),
        `${i18n("provider_plugins_description")} · ${i18n(
          "provider_plugins_current_api"
        )} ${SDK_VERSION}`,
      ],
      "/sync": [i18n("options_data_sync"), i18n("options_sync_description")],
      "/words": [i18n("favorite_words"), i18n("options_words_description")],
      "/local-ai": [
        i18n("local_ai_title", "本地 AI"),
        i18n(
          "local_ai_desc",
          "在浏览器本地运行轻量 AI 模型，无需上传网络，兼顾隐私与离线体验"
        ),
      ],
      "/file-translate": [
        i18n("file_translate_title", "文件翻译"),
        i18n("file_translate_desc", "本地文档与图片翻译"),
      ],
      "/playground": ["Playground", ""],
      "/about": [i18n("about"), ""],
      "/diagnostics": [i18n("diagnostics_title"), ""],
    };
    return pages[pathname] || pages["/"];
  }, [i18n, pathname]);

  return (
    <div className="kt-options-shell">
      <style>{OPTIONS_STYLES}</style>
      <div className="kt-options-background" ref={backgroundRef}>
        <Header
          navigationOpen={navigationOpen}
          onDrawerToggle={(event) => {
            navigationTriggerRef.current = event.currentTarget;
            setNavigationOpen(true);
          }}
        />
        <div className="kt-options-layout">
          {!isMobile && (
            <Navigator
              open={false}
              isMobile={false}
              onLocalAiUnavailable={showLiteDialog}
            />
          )}
          <main className="kt-options-main" ref={mainRef}>
            <div
              className={`kt-options-main__inner ${
                isFullWidthPage
                  ? "kt-options-main__inner--full"
                  : isWidePage
                    ? "kt-options-main__inner--wide"
                    : ""
              }`.trim()}
            >
              <header className="kt-options-page-header">
                <h1>{page[0]}</h1>
                {page[1] && <p>{page[1]}</p>}
              </header>
              {latestVersion && (
                <div className="kt-options-version-alert" role="status">
                  <span>
                    {i18n("version_warning")
                      .replace("{0}", currentVersion)
                      .replace("{1}", latestVersion)}
                  </span>
                  <a
                    href={
                      isGm
                        ? process.env.REACT_APP_USERSCRIPT_DOWNLOADURL
                        : process.env.REACT_APP_RELEASES_URL
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    {i18n("download_update")}
                  </a>
                  {isGm && (
                    <>
                      {" · "}
                      <a
                        href={process.env.REACT_APP_USERSCRIPT_IOS_DOWNLOADURL}
                        target="_blank"
                        rel="noreferrer"
                      >
                        iOS Safari
                      </a>
                    </>
                  )}
                </div>
              )}
              <SettingsSearchTarget
                target={searchTarget}
                label={
                  searchTarget ? getSettingsSearchLabel(searchTarget, i18n) : ""
                }
                navigationKey={location.key}
                fallbackLabel={prerequisite ? i18n(prerequisite) : ""}
              >
                <Outlet />
              </SettingsSearchTarget>
            </div>
          </main>
        </div>
      </div>
      {process.env.REACT_APP_LITE === "true" && liteDialogOpen && (
        <Dialog
          open
          onClose={() => setLiteDialogOpen(false)}
          aria-labelledby="lite-local-ai-title"
          aria-describedby="lite-local-ai-message"
        >
          <DialogTitle id="lite-local-ai-title">
            {i18n("local_ai_title", "Local AI")}
          </DialogTitle>
          <DialogContent>
            <DialogContentText id="lite-local-ai-message">
              {i18n(
                "lite_local_ai_unavailable",
                "Local AI is unavailable in the Lite edition. Install the full edition to use it."
              )}
            </DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button autoFocus onClick={() => setLiteDialogOpen(false)}>
              {i18n("close", "Close")}
            </Button>
            <Button
              href={process.env.REACT_APP_RELEASES_URL}
              target="_blank"
              rel="noreferrer"
            >
              {i18n("lite_view_downloads", "View downloads")}
            </Button>
          </DialogActions>
        </Dialog>
      )}
      {isMobile && navigationOpen && (
        <>
          <button
            type="button"
            className="kt-options-overlay kt-options-overlay--open"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => setNavigationOpen(false)}
          />
          <Navigator
            open
            isMobile
            onClose={() => setNavigationOpen(false)}
            onLocalAiUnavailable={showLiteDialog}
          />
        </>
      )}
    </div>
  );
}

export function getNavigationFocusTargets(navigation) {
  if (!navigation) return [];
  return Array.from(
    navigation.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((element) => !element.hasAttribute("hidden"));
}
