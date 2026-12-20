import { isSteamInternalDocument } from "./steamClient";

const createMockEnv = ({
  href = "https://example.com/",
  hostname = "",
  userAgent = "Mozilla/5.0 Chrome/126.0.0.0",
  referrer = "",
  isIframe = false,
  topHref = "https://example.com/",
  topHostname = "",
  topCrossOrigin = false,
  openerHostname = "",
  steamClient = undefined,
} = {}) => {
  const parseHost = (url) => {
    try {
      return new URL(url).hostname;
    } catch (err) {
      return "";
    }
  };
  const resolvedHost = hostname || parseHost(href);
  const resolvedTopHost = topHostname || parseHost(topHref);

  const doc = {
    location: { href, hostname: resolvedHost },
    referrer,
  };
  const topWin = topCrossOrigin
    ? {
        get location() {
          throw new DOMException("Blocked cross-origin frame", "SecurityError");
        },
      }
    : {
        location: { href: topHref, hostname: resolvedTopHost },
      };

  const win = {
    location: doc.location,
    navigator: { userAgent },
    SteamClient: steamClient,
    opener: openerHostname ? { location: { hostname: openerHostname } } : null,
  };
  win.self = win;
  win.top = isIframe ? topWin : win;

  return { doc, win };
};

describe("isSteamInternalDocument", () => {
  const steamUA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Valve Steam Client/1794536281";

  test("skips steamloopback.host regardless of user agent", () => {
    const { doc, win } = createMockEnv({
      href: "https://steamloopback.host/index.html",
    });
    expect(isSteamInternalDocument(doc, win)).toBe(true);
  });

  test("skips Steam CEF top-level about:blank popups (menus, friends, main shell)", () => {
    const urls = [
      "about:blank",
      "about:blank?createflags=498&pid=0&browser=-1&useragent=Valve%20Steam%20Client",
      "about:blank?createflags=5529866&pid=0&browser=-1&openerid=3",
      "about:blank?createflags=18&minwidth=226&minheight=400&pid=0&browser=-1",
    ];
    for (const href of urls) {
      const { doc, win } = createMockEnv({ href, userAgent: steamUA });
      expect(isSteamInternalDocument(doc, win)).toBe(true);
    }
  });

  test("skips Steam placeholder data:text/html views and internal error pages", () => {
    const placeholder = createMockEnv({
      href: "data:text/html,%3Cbody%3E%3C%2Fbody%3E",
      userAgent: steamUA,
    });
    expect(isSteamInternalDocument(placeholder.doc, placeholder.win)).toBe(
      true
    );

    const errorPage = createMockEnv({
      href: "http://error/",
      hostname: "error",
      userAgent: steamUA,
    });
    expect(isSteamInternalDocument(errorPage.doc, errorPage.win)).toBe(true);
  });

  test("skips iframes nested inside Steam internal shell windows", () => {
    const { doc, win } = createMockEnv({
      href: "about:blank",
      userAgent: steamUA,
      isIframe: true,
      topHref: "about:blank?createflags=498",
    });
    expect(isSteamInternalDocument(doc, win)).toBe(true);
  });

  test("allows real Steam store, community, and external webviews", () => {
    const urls = [
      "https://store.steampowered.com/",
      "https://store.steampowered.com/app/1771300/",
      "https://steamcommunity.com/app/553850/discussions/",
      "https://help.steampowered.com/en/",
      "https://github.com/fishjar/kiss-translator",
    ];
    for (const href of urls) {
      const { doc, win } = createMockEnv({ href, userAgent: steamUA });
      expect(isSteamInternalDocument(doc, win)).toBe(false);
    }
  });

  test("allows about:srcdoc and about:blank iframes inside Steam store pages", () => {
    const { doc, win } = createMockEnv({
      href: "about:srcdoc",
      userAgent: steamUA,
      isIframe: true,
      topHref: "https://store.steampowered.com/app/1771300/",
    });
    expect(isSteamInternalDocument(doc, win)).toBe(false);
  });

  test("does not affect normal non-Steam browsers", () => {
    const normalBlank = createMockEnv({ href: "about:blank" });
    expect(isSteamInternalDocument(normalBlank.doc, normalBlank.win)).toBe(
      false
    );

    const normalData = createMockEnv({ href: "data:text/html,<p>hello</p>" });
    expect(isSteamInternalDocument(normalData.doc, normalData.win)).toBe(false);
  });
});
