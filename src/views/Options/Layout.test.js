import { act } from "react";
import { createRoot } from "react-dom/client";
import { SDK_VERSION } from "../../providers/sdk/version";
import Layout, {
  fetchLatestVersion,
  isWideOptionsPage,
  isFullWidthOptionsPage,
  isValidVersion,
  isNewerVersion,
} from "./Layout";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let mockPathname = "/";
let mockCheckUpdate = true;
let mockIsGm = false;
const mockNavigate = jest.fn();

beforeEach(() => {
  mockPathname = "/";
  mockCheckUpdate = true;
  mockIsGm = false;
  mockNavigate.mockClear();
});

test("uses the wide content rail for dense workspace pages", () => {
  expect(isWideOptionsPage("/apis")).toBe(true);
  expect(isWideOptionsPage("/playground")).toBe(true);
  expect(isWideOptionsPage("/prompts")).toBe(true);
  expect(isWideOptionsPage("/apis/")).toBe(true);
  expect(isWideOptionsPage("/prompts///")).toBe(true);
  expect(isWideOptionsPage("/input")).toBe(false);
});

test("uses full-width rail for file translation page", () => {
  expect(isFullWidthOptionsPage("/file-translate")).toBe(true);
  expect(isFullWidthOptionsPage("/file-translate/")).toBe(true);
  expect(isFullWidthOptionsPage("/apis")).toBe(false);
});

test("blocks selection from the page margins without blocking blur or content selection", () => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const selection = document.getSelection();
  const isPrevented = (target, type) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    act(() => root.render(<Layout />));
    const main = container.querySelector("main");
    const heading = main.querySelector("h1");
    expect(isPrevented(heading, "selectstart")).toBe(false);
    selection.selectAllChildren(heading);
    expect(selection.toString()).toBe(heading.textContent);

    expect(isPrevented(main, "mousedown")).toBe(false);
    expect(isPrevented(main, "selectstart")).toBe(true);
    expect(selection.rangeCount).toBe(0);
  } finally {
    selection.removeAllRanges();
    act(() => root.unmount());
    container.remove();
  }
});

test("shows the current plugin API next to the plugin page description", () => {
  mockPathname = "/plugins";
  const container = document.createElement("div");
  const root = createRoot(container);

  act(() => root.render(<Layout />));

  expect(container.textContent).toContain(
    `provider_plugins_description · provider_plugins_current_api ${SDK_VERSION}`
  );

  act(() => root.unmount());
});

test("Lite redirects the old Local AI route and displays the availability dialog", () => {
  const previousLite = process.env.REACT_APP_LITE;
  process.env.REACT_APP_LITE = "true";
  mockPathname = "/local-ai";
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    act(() => root.render(<Layout />));
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
    mockPathname = "/";
    act(() => root.render(<Layout />));
    const dialog = document.getElementById("lite-local-ai-message");
    expect(dialog.closest('[role="dialog"]')).not.toBeNull();
    expect(dialog.textContent).toBe("lite_local_ai_unavailable");
  } finally {
    act(() => root.unmount());
    container.remove();
    if (previousLite === undefined) delete process.env.REACT_APP_LITE;
    else process.env.REACT_APP_LITE = previousLite;
  }
});

jest.mock("react-router-dom", () => ({
  Outlet: () => {
    const React = require("react");
    return React.createElement("a", { href: "#content" }, "content");
  },
  useLocation: () => ({ pathname: mockPathname }),
  useNavigate: () => mockNavigate,
}));
jest.mock("../../hooks/I18n", () => ({ useI18n: () => (key) => key }));
jest.mock("../../libs/client", () => ({
  get isGm() {
    return mockIsGm;
  },
}));
jest.mock("../../hooks/Setting", () => ({
  useSetting: () => ({ setting: { checkUpdate: mockCheckUpdate } }),
}));
jest.mock("./styles", () => ({ OPTIONS_STYLES: "" }));
jest.mock("./Header", () => {
  const React = require("react");
  return ({ onDrawerToggle, navigationOpen }) =>
    React.createElement(
      "button",
      {
        type: "button",
        "aria-expanded": navigationOpen,
        onClick: onDrawerToggle,
      },
      "menu"
    );
});
jest.mock("./Navigator", () => {
  const React = require("react");
  return ({ open, isMobile, onClose }) =>
    React.createElement(
      "aside",
      {
        id: "kt-options-navigation",
        role: isMobile ? "dialog" : undefined,
        "aria-modal": isMobile ? "true" : undefined,
        "aria-labelledby": isMobile ? "kt-options-navigation-title" : undefined,
        tabIndex: isMobile ? -1 : undefined,
      },
      React.createElement("input", { "aria-label": "search" }),
      React.createElement("a", { href: "#/" }, "overview"),
      isMobile
        ? React.createElement(
            "button",
            {
              type: "button",
              "aria-label": "options_close_navigation",
              onClick: onClose,
            },
            "close"
          )
        : null
    );
});

test.each([
  ["/apis/", "options_service_config", true],
  ["/prompts///", "prompt_management", true],
  ["/terms/", "terminology_tables", true],
  ["/playground/", "Playground", true],
  ["/rules/", "options_web_translation", false],
  ["/image-translate/", "image_translate", false],
])("uses the matching page metadata at %s", (pathname, title, wide) => {
  mockPathname = pathname;
  const container = document.createElement("div");
  const root = createRoot(container);

  act(() => root.render(<Layout />));

  expect(container.querySelector("h1").textContent).toBe(title);
  expect(
    container
      .querySelector(".kt-options-main__inner")
      .classList.contains("kt-options-main__inner--wide")
  ).toBe(wide);

  act(() => root.unmount());
});

describe("mobile settings navigation", () => {
  let mediaQuery;
  let mediaQueryListeners;
  let originalMatchMedia;
  let originalRootStyle;
  let originalBodyStyle;

  beforeEach(() => {
    originalMatchMedia = window.matchMedia;
    originalRootStyle = document.documentElement.style.cssText;
    originalBodyStyle = document.body.style.cssText;
    mediaQueryListeners = new Set();
    mediaQuery = {
      matches: true,
      addEventListener: jest.fn((event, listener) => {
        mediaQueryListeners.add(listener);
      }),
      removeEventListener: jest.fn((event, listener) => {
        mediaQueryListeners.delete(listener);
      }),
    };
    window.matchMedia = jest.fn(() => mediaQuery);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    document.documentElement.style.cssText = originalRootStyle;
    document.body.style.cssText = originalBodyStyle;
  });

  test("mounts a modal drawer, isolates the background, and restores focus", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<Layout />));
    expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 1179px)");

    const menuButton = container.querySelector("button");
    const restoreFocus = jest.spyOn(menuButton, "focus");
    const contentLink = container.querySelector('a[href="#content"]');
    expect(container.querySelector("#kt-options-navigation")).toBeNull();
    expect(menuButton.hasAttribute("tabindex")).toBe(false);
    expect(contentLink.hasAttribute("tabindex")).toBe(false);

    act(() => menuButton.click());
    const navigation = container.querySelector("#kt-options-navigation");
    const background = container.querySelector(".kt-options-background");
    expect(navigation.getAttribute("role")).toBe("dialog");
    expect(navigation.getAttribute("aria-modal")).toBe("true");
    expect(background.getAttribute("aria-hidden")).toBe("true");
    expect(background.hasAttribute("inert")).toBe(true);
    expect(menuButton.getAttribute("tabindex")).toBe("-1");
    expect(contentLink.getAttribute("tabindex")).toBe("-1");
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(
      container.querySelector('input[aria-label="search"]')
    );

    const closeButton = navigation.querySelector(
      'button[aria-label="options_close_navigation"]'
    );
    act(() => closeButton.focus());
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
      );
    });
    expect(document.activeElement).toBe(
      container.querySelector('input[aria-label="search"]')
    );

    act(() => closeButton.click());
    expect(container.querySelector("#kt-options-navigation")).toBeNull();
    expect(document.activeElement).toBe(menuButton);
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");
    expect(restoreFocus).toHaveBeenLastCalledWith({ preventScroll: true });

    act(() => menuButton.click());
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });
    expect(container.querySelector("#kt-options-navigation")).toBeNull();
    expect(menuButton.getAttribute("aria-expanded")).toBe("false");
    expect(background.hasAttribute("aria-hidden")).toBe(false);
    expect(background.hasAttribute("inert")).toBe(false);
    expect(menuButton.hasAttribute("tabindex")).toBe(false);
    expect(contentLink.hasAttribute("tabindex")).toBe(false);
    expect(document.activeElement).toBe(menuButton);

    act(() => root.unmount());
    container.remove();
  });

  test.each(["close", "unmount", "desktop", "route"])(
    "restores existing overflow declarations after %s",
    (cleanup) => {
      const rootStyle = document.documentElement.style;
      const bodyStyle = document.body.style;
      rootStyle.setProperty("overflow-x", "scroll", "important");
      bodyStyle.setProperty("overflow", "auto");
      bodyStyle.setProperty("overflow-y", "scroll", "important");
      const getOverflowStyles = () =>
        [rootStyle, bodyStyle].map((style) =>
          ["overflow", "overflow-x", "overflow-y"].map((property) => [
            style.getPropertyValue(property),
            style.getPropertyPriority(property),
          ])
        );
      const originalOverflow = getOverflowStyles();
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      let mounted = true;

      try {
        act(() => root.render(<Layout />));
        expect(getOverflowStyles()).toEqual(originalOverflow);
        act(() => container.querySelector("button").click());
        [rootStyle, bodyStyle].forEach((style) => {
          expect(style.overflow).toBe("hidden");
          expect(style.getPropertyPriority("overflow")).toBe("important");
        });
        bodyStyle.setProperty("color", "red");

        act(() => {
          if (cleanup === "unmount") {
            root.unmount();
            mounted = false;
          } else if (cleanup === "desktop") {
            mediaQuery.matches = false;
            mediaQueryListeners.forEach((listener) => listener(mediaQuery));
          } else if (cleanup === "route") {
            mockPathname = "/rules";
            root.render(<Layout />);
          } else {
            container
              .querySelector('button[aria-label="options_close_navigation"]')
              .click();
          }
        });

        expect(getOverflowStyles()).toEqual(originalOverflow);
        expect(bodyStyle.color).toBe("red");
      } finally {
        if (mounted) act(() => root.unmount());
        container.remove();
      }
    }
  );
});

describe("fetchLatestVersion", () => {
  const originalVersionUrl = process.env.REACT_APP_VERSION_URL;
  const originalGithubVersionUrl = process.env.REACT_APP_VERSION_URL_GITHUB;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.REACT_APP_VERSION_URL = "https://primary.example/version.txt";
    process.env.REACT_APP_VERSION_URL_GITHUB =
      "https://github.example/version.txt";
    global.fetch = jest.fn();
  });

  afterEach(() => {
    if (originalVersionUrl === undefined) {
      delete process.env.REACT_APP_VERSION_URL;
    } else {
      process.env.REACT_APP_VERSION_URL = originalVersionUrl;
    }
    if (originalGithubVersionUrl === undefined) {
      delete process.env.REACT_APP_VERSION_URL_GITHUB;
    } else {
      process.env.REACT_APP_VERSION_URL_GITHUB = originalGithubVersionUrl;
    }
    global.fetch = originalFetch;
  });

  test("retries the GitHub URL once when the primary URL fails", async () => {
    global.fetch
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({ ok: true, text: async () => " 2.0.29\n" });

    await expect(fetchLatestVersion()).resolves.toBe("2.0.29");
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch.mock.calls[0][0]).toMatch(
      /^https:\/\/primary\.example\/version\.txt\?t=/
    );
    expect(global.fetch.mock.calls[1][0]).toMatch(
      /^https:\/\/github\.example\/version\.txt\?t=/
    );
  });

  test("does not retry after an abort", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    global.fetch.mockRejectedValueOnce(abortError);

    await expect(fetchLatestVersion()).rejects.toBe(abortError);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test("retries the GitHub URL when primary URL returns an HTML block page with HTTP 200", async () => {
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          "<!DOCTYPE html><html><head><title>Network Blocked</title></head><body>Access Denied</body></html>",
      })
      .mockResolvedValueOnce({ ok: true, text: async () => " 2.0.33\n" });

    await expect(fetchLatestVersion()).resolves.toBe("2.0.33");
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test("rejects when both primary and GitHub URLs return invalid version text or HTML block page", async () => {
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        text: async () => "<html><body>Intercepted Portal</body></html>",
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => "Login Required: Please visit http://auth.campus.edu",
      });

    await expect(fetchLatestVersion()).rejects.toThrow(
      "Invalid version format"
    );
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});

describe("isValidVersion", () => {
  test("accepts valid X.Y.Z digit formats", () => {
    expect(isValidVersion("2.0.32")).toBe(true);
    expect(isValidVersion("0.0.1")).toBe(true);
    expect(isValidVersion(" 2.0.33 \n")).toBe(true);
  });

  test("rejects v prefix, prerelease, HTML block pages, and invalid strings", () => {
    expect(isValidVersion("v2.0.32")).toBe(false);
    expect(isValidVersion("1.0.0-beta.1")).toBe(false);
    expect(
      isValidVersion("<!DOCTYPE html><html><body>Blocked</body></html>")
    ).toBe(false);
    expect(isValidVersion("Access Denied")).toBe(false);
    expect(isValidVersion("")).toBe(false);
    expect(isValidVersion(null)).toBe(false);
    expect(isValidVersion(undefined)).toBe(false);
    expect(isValidVersion("2.0")).toBe(false);
    expect(isValidVersion("2.0.0.1")).toBe(false);
  });
});

describe("isNewerVersion", () => {
  test("returns true when remote is strictly newer", () => {
    expect(isNewerVersion("2.0.33", "2.0.32")).toBe(true);
    expect(isNewerVersion("2.1.0", "2.0.32")).toBe(true);
    expect(isNewerVersion("3.0.0", "2.0.32")).toBe(true);
  });

  test("returns false when remote is equal or older", () => {
    expect(isNewerVersion("2.0.32", "2.0.32")).toBe(false);
    expect(isNewerVersion("2.0.31", "2.0.32")).toBe(false);
    expect(isNewerVersion("1.9.99", "2.0.32")).toBe(false);
  });

  test("returns false for invalid versions, v prefix, prerelease, or HTML block content", () => {
    expect(isNewerVersion("v2.0.33", "2.0.32")).toBe(false);
    expect(isNewerVersion("2.0.33", "v2.0.32")).toBe(false);
    expect(isNewerVersion("2.0.32-beta.2", "2.0.32-beta.1")).toBe(false);
    expect(isNewerVersion("<html>blocked</html>", "2.0.32")).toBe(false);
    expect(isNewerVersion("2.0.33", "invalid")).toBe(false);
    expect(isNewerVersion(null, "2.0.32")).toBe(false);
  });
});

describe("Layout checkUpdate setting effect", () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: "development",
      REACT_APP_VERSION: "2.0.32",
      REACT_APP_VERSION_URL: "https://primary.example/version.txt",
      REACT_APP_VERSION_URL_GITHUB: "https://github.example/version.txt",
      REACT_APP_USERSCRIPT_DOWNLOADURL:
        "https://primary.example/script.user.js",
      REACT_APP_USERSCRIPT_IOS_DOWNLOADURL:
        "https://primary.example/script-ios.user.js",
    };
    global.fetch = jest.fn();
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    delete window.APP_INFO;
  });

  test("does not fetch latest version when checkUpdate is false", async () => {
    mockCheckUpdate = false;
    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () => {
      root.render(<Layout />);
      await Promise.resolve();
    });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(container.querySelector(".kt-options-version-alert")).toBeNull();

    act(() => root.unmount());
  });

  test("fetches and displays version alert when checkUpdate is true and a newer version exists", async () => {
    mockCheckUpdate = true;
    global.fetch.mockResolvedValueOnce({
      ok: true,
      text: async () => "2.0.35",
    });

    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () => {
      root.render(<Layout />);
      await Promise.resolve();
    });

    // Wait for promise resolution in useEffect
    await act(async () => {
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalled();
    const alertEl = container.querySelector(".kt-options-version-alert");
    expect(alertEl).not.toBeNull();

    act(() => root.unmount());
  });

  test("does not display version alert when remote returns an HTML block page", async () => {
    mockCheckUpdate = true;
    global.fetch.mockResolvedValue({
      ok: true,
      text: async () =>
        "<!DOCTYPE html><html><body>Access Denied</body></html>",
    });

    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () => {
      root.render(<Layout />);
      await Promise.resolve();
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector(".kt-options-version-alert")).toBeNull();

    act(() => root.unmount());
  });

  test.each([
    ["userscript", true, "2.2.0", true],
    ["current userscript", true, "2.2.1", false],
    ["extension", false, undefined, true],
    ["newer userscript", true, "2.2.2", false],
    ["userscript without bridge version", true, undefined, false],
    ["userscript with invalid bridge version", true, "invalid", false],
  ])(
    "checks the right version for %s",
    async (_, isGm, installed, showsAlert) => {
      mockIsGm = isGm;
      process.env.REACT_APP_VERSION = isGm ? "2.2.1" : "2.2.0";
      if (installed) window.APP_INFO = { version: installed };
      global.fetch.mockImplementation(async (url) => ({
        ok: !url.startsWith("https://primary.example/version.txt"),
        text: async () => "2.2.1",
      }));

      const container = document.createElement("div");
      const root = createRoot(container);
      await act(async () => root.render(<Layout />));

      const versionUrls = global.fetch.mock.calls.map(
        ([url]) => url.split("?")[0]
      );
      expect(versionUrls).toEqual(
        isGm && !isValidVersion(installed)
          ? []
          : [
              "https://primary.example/version.txt",
              "https://github.example/version.txt",
            ]
      );
      const alert = container.querySelector(".kt-options-version-alert");
      expect(Boolean(alert)).toBe(showsAlert);
      if (showsAlert && isGm) {
        expect(
          Array.from(alert.querySelectorAll("a"), ({ href }) => href)
        ).toEqual([
          "https://primary.example/script.user.js",
          "https://primary.example/script-ios.user.js",
        ]);
      }
      act(() => root.unmount());
    }
  );
});
