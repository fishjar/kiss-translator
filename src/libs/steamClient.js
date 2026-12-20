/**
 * 判断当前文档是否属于 Steam 客户端（CEF）内部 UI 壳或弹窗窗口。
 *
 * Steam 客户端主框架（SP Desktop_uid0）、登录框、好友/聊天窗口、顶部下拉栏、
 * 托盘菜单、通知弹窗、游戏覆盖层等均运行在 steamloopback.host 或其打开的
 * 顶层 about:blank?createflags=... / data:text/html 占位视图中；
 * 而商店、社区、创意工坊等网页运行在独立的 HTTPS BrowserView 中。
 *
 * 注意：本文件在 src/content.js 入口阶段调用，不要引入其他模块，以免提前求值依赖。
 */
const STEAM_LOOPBACK_HOST = "steamloopback.host";
const STEAM_UA_RE = /\bValve Steam\b/i;
const ABOUT_BLANK_RE = /^about:blank(?:$|[?#])/i;
const DATA_HTML_RE = /^data:text\/html\b/i;

const readLocation = (win, doc) => {
  try {
    const loc = doc?.location || win?.location;
    return {
      href: String(loc?.href || ""),
      hostname: String(loc?.hostname || "").toLowerCase(),
    };
  } catch (err) {
    return { href: "", hostname: "" };
  }
};

const hasSteamLoopbackOpener = (win) => {
  try {
    return (
      String(win?.opener?.location?.hostname || "").toLowerCase() ===
      STEAM_LOOPBACK_HOST
    );
  } catch (err) {
    return false;
  }
};

const isSteamClientEnv = (doc, win, hostname) => {
  if (hostname === STEAM_LOOPBACK_HOST) {
    return true;
  }
  try {
    if (STEAM_UA_RE.test(String(win?.navigator?.userAgent || ""))) {
      return true;
    }
    if (
      String(doc?.referrer || "").startsWith(`https://${STEAM_LOOPBACK_HOST}`)
    ) {
      return true;
    }
    if (typeof win?.SteamClient === "object" && win.SteamClient !== null) {
      return true;
    }
    return hasSteamLoopbackOpener(win);
  } catch (err) {
    return false;
  }
};

export const isSteamInternalDocument = (
  doc = globalThis.document,
  win = globalThis.window
) => {
  try {
    const { href, hostname } = readLocation(win, doc);
    // 1. Steam SharedJSContext / SteamUI 宿主本身
    if (hostname === STEAM_LOOPBACK_HOST) {
      return true;
    }

    if (!isSteamClientEnv(doc, win, hostname)) {
      return false;
    }

    const isTop = !win || win.self === win.top;
    // 2. Steam 内部顶层壳、下拉栏、托盘菜单、好友窗、占位视图及错误页
    if (isTop) {
      return (
        ABOUT_BLANK_RE.test(href) ||
        DATA_HTML_RE.test(href) ||
        hostname === "error"
      );
    }

    // 3. 嵌套在 Steam 内部壳中的子 iframe 一并跳过；真实商店/社区页内 iframe 放行
    try {
      const topLoc = win.top?.location;
      const topHref = String(topLoc?.href || "");
      const topHost = String(topLoc?.hostname || "").toLowerCase();
      return (
        topHost === STEAM_LOOPBACK_HOST ||
        ABOUT_BLANK_RE.test(topHref) ||
        DATA_HTML_RE.test(topHref)
      );
    } catch (err) {
      // 跨域顶层窗口属于真实外部站点，不视为 Steam 内部壳
      return false;
    }
  } catch (err) {
    return false;
  }
};
