import {
  activeYoutubePlayer,
  isMobileYoutube,
  youtubeVideoId,
} from "./youtubeCaptionSource.js";
import { providers } from "./subtitle.js";
import { isMatch } from "../libs/utils.js";
import { YouTubePlayerUi, findYoutubeCcButton } from "./youtubePlayerUi.js";
import { BilingualSubtitleManager } from "./BilingualSubtitleManager.js";
import DomManager from "../libs/domManager.js";

jest.mock("../apis/index.js", () => ({
  apiTranslate: jest.fn(),
  apiMicrosoftDict: jest.fn(),
}));
jest.mock("../libs/storage.js", () => ({
  saveEdit: jest.fn(),
  getWordsWithDefault: jest.fn().mockResolvedValue({}),
}));
jest.mock("../injectors/index.js", () => ({
  injectJs: jest.fn(),
  INJECTOR: { subtitle: "subtitle" },
}));
jest.mock("./YouTubeCaptionProvider.js", () => ({
  YouTubeInitializer: jest.fn(),
}));
jest.mock("../libs/domManager.js", () => jest.fn());
jest.mock("./Menus.js", () => ({ Menus: () => null }));
jest.mock("../hooks/focusModality", () => ({
  scriptFocus: jest.fn(),
  retainFocusModality: jest.fn(() => 1),
  releaseFocusModality: jest.fn(() => 0),
}));

const MOBILE_WATCH = "https://m.youtube.com/watch?v=abcdefghijk";
const DESKTOP_WATCH = "https://www.youtube.com/watch?v=abcdefghijk";
const DESKTOP_SHORTS = "https://www.youtube.com/shorts/abcdefghijk";
const ORIGINAL_LOCATION = window.location;
const setLocation = (href) => {
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: new URL(href),
  });
};
const restoreLocation = () => {
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: ORIGINAL_LOCATION,
  });
};

describe("mobile youtube matching", () => {
  test("providers match desktop and mobile watch pages only", () => {
    const matches = (href) =>
      providers.some((item) => isMatch(href, item.pattern));
    expect(matches(DESKTOP_WATCH)).toBe(true);
    expect(matches(MOBILE_WATCH)).toBe(true);
    expect(matches("https://music.youtube.com/watch?v=abcdefghijk")).toBe(
      false
    );
    expect(matches("https://example.com/watch?v=abcdefghijk")).toBe(false);
  });

  test("isMobileYoutube and video id work for mobile urls", () => {
    expect(isMobileYoutube(MOBILE_WATCH)).toBe(true);
    expect(isMobileYoutube(DESKTOP_WATCH)).toBe(false);
    expect(youtubeVideoId(MOBILE_WATCH)).toBe("abcdefghijk");
  });
});

describe("activeYoutubePlayer on mobile DOM", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  test("finds ytm player containing video, ignoring preview players", () => {
    document.body.innerHTML = `
      <div class="preview"><video></video></div>
      <ytm-watch><div id="player"><div class="player-container">
        <video class="video-stream"></video>
        <div class="caption-window"></div>
      </div></div></ytm-watch>`;
    const player = activeYoutubePlayer(document, MOBILE_WATCH);
    expect(player.id).toBe("player");
    expect(player.querySelector("video")).not.toBeNull();
  });

  test("falls back to video parent when no known container exists", () => {
    document.body.innerHTML = `<main><section><video></video></section></main>`;
    const player = activeYoutubePlayer(document, MOBILE_WATCH);
    expect(player.tagName).toBe("SECTION");
  });

  test("desktop player selection is unchanged", () => {
    document.body.innerHTML = `
      <div id="movie_player"><video></video></div>
      <ytm-watch><div id="player"><video></video></div></ytm-watch>`;
    expect(activeYoutubePlayer(document, DESKTOP_WATCH).id).toBe(
      "movie_player"
    );
    // 桌面版 URL 下不启用手机版兜底，避免误绑。
    document.body.innerHTML = `<ytm-watch><div id="player"><video></video></div></ytm-watch>`;
    expect(activeYoutubePlayer(document, DESKTOP_WATCH)).toBeNull();
  });
});

describe("mobile player UI overlay", () => {
  beforeAll(() => setLocation(MOBILE_WATCH));
  afterAll(restoreLocation);
  beforeEach(() => {
    document.body.innerHTML = "";
    DomManager.mockImplementation(({ rootElement }) => ({
      // 与真 DomManager 一致：销毁时移除宿主节点（无论它被移到哪）
      destroy: jest.fn(() =>
        document.getElementById("kiss-subtitle-menus")?.remove()
      ),
      hide: jest.fn(),
      // 模拟 React 菜单挂载：带开关的 dialog 渲染进按钮容器
      show: jest.fn(() => {
        if (!rootElement.querySelector("[role=dialog]")) {
          const wrap = document.createElement("div");
          wrap.id = "kiss-subtitle-menus";
          const dialog = document.createElement("div");
          dialog.setAttribute("role", "dialog");
          dialog.innerHTML =
            '<button role="switch" aria-checked="false" tabindex="0">开关</button>';
          const sw = dialog.querySelector("[role=switch]");
          sw.onclick = () =>
            sw.setAttribute(
              "aria-checked",
              sw.getAttribute("aria-checked") === "true" ? "false" : "true"
            );
          wrap.appendChild(dialog);
          rootElement.appendChild(wrap);
        }
      }),
      updateProps: jest.fn(),
    }));
  });

  const makeUi = (player) =>
    new YouTubePlayerUi({
      getSetting: () => ({ hideSubtitleButton: false }),
      getMenuProps: () => ({}),
      getVideoEl: () => player.querySelector("video"),
    });

  test("inserts KISS button beside CC in mobile top bar, menu opens downward and switch is tappable", async () => {
    document.body.innerHTML = `
      <ytm-watch><div id="player">
        <video></video>
        <div class="top-controls">
          <button aria-label="自动播放"></button>
          <button aria-label="字幕">CC</button>
          <button aria-label="设置"></button>
        </div>
        <div class="caption-window">native</div>
      </div></ytm-watch>`;
    const player = document.getElementById("player");
    const ui = makeUi(player);
    ui.injectToggleButton(player);
    const button = player.querySelector(".kiss-subtitle-button");
    const cc = player.querySelector('button[aria-label="字幕"]');
    // KISS 按钮在 CC 左侧同排，不是右下角浮动
    expect(button.closest(".kiss-subtitle-controls").nextSibling).toBe(cc);
    expect(button.closest(".kiss-subtitle-controls").style.position).not.toBe(
      "absolute"
    );
    expect(button.style.width).toBe("40px");
    // 与同排 CC/齿轮对齐：border-box 保证圆圈真 40px（否则
    // padding 撑到约 52px 顶部更高），容器/按钮 alignSelf 居中，
    // logo 24px block 不按文字基线排版偏上
    expect(button.style.boxSizing).toBe("border-box");
    expect(button.style.height).toBe("40px");
    expect(button.style.alignSelf).toBe("center");
    const controls = button.closest(".kiss-subtitle-controls");
    expect(controls.style.display).toBe("inline-flex");
    expect(controls.style.alignItems).toBe("center");
    expect(controls.style.alignSelf).toBe("center");
    expect(controls.style.verticalAlign).toBe("middle");
    const logo = button.querySelector("svg");
    expect(logo.style.display).toBe("block");
    expect(logo.style.width).toBe("24px");
    expect(logo.style.height).toBe("24px");

    // 点击按钮弹出菜单：菜单宿主移到 body 顶层（脱离控制栏层叠
    // 上下文），fixed 定位、层级最高、可触控可滚动
    button.click();
    await new Promise((r) => setTimeout(r, 80));
    const host = document.getElementById("kiss-subtitle-menus");
    expect(host.parentElement).toBe(document.body);
    expect(host.style.position).toBe("fixed");
    expect(host.style.zIndex).toBe("2147483647");
    expect(host.style.overscrollBehavior).toBe("contain");
    const dialog = host.querySelector("[role=dialog]");
    expect(dialog).not.toBeNull();
    expect(dialog.style.position).toBe("relative");
    expect(dialog.style.pointerEvents).toBe("auto");
    expect(dialog.style.zIndex).toBe("2147483647");
    expect(dialog.style.overflowY).toBe("auto");
    expect(dialog.style.touchAction).toBe("pan-y");
    expect(dialog.style.overscrollBehavior).toBe("contain");
    // 菜单内开关可点
    const sw = dialog.querySelector("[role=switch]");
    sw.click();
    expect(sw.getAttribute("aria-checked")).toBe("true");
    // 菜单内点击/滑动不冒泡到 document 级播放器手势处理
    const docTouch = jest.fn();
    const docClick = jest.fn();
    document.addEventListener("touchmove", docTouch);
    document.addEventListener("click", docClick);
    dialog.dispatchEvent(new Event("touchmove", { bubbles: true }));
    dialog.dispatchEvent(new Event("click", { bubbles: true }));
    expect(docTouch).not.toHaveBeenCalled();
    expect(docClick).not.toHaveBeenCalled();
    document.removeEventListener("touchmove", docTouch);
    document.removeEventListener("click", docClick);
    // 触摸事件不冒泡到播放器整层点击区
    const playerTouch = jest.fn();
    player.addEventListener("touchstart", playerTouch);
    button.dispatchEvent(new Event("touchstart", { bubbles: true }));
    expect(playerTouch).not.toHaveBeenCalled();
    ui.removeToggleButton();
    expect(document.getElementById("kiss-subtitle-menus")).toBeNull();
  });

  test("menu migrates into fullscreen element and back to body", async () => {
    document.body.innerHTML = `
      <ytm-watch><div id="player">
        <video></video>
        <div class="top-controls">
          <button aria-label="字幕">CC</button>
          <button aria-label="设置"></button>
        </div>
      </div></ytm-watch>`;
    const player = document.getElementById("player");
    const ui = makeUi(player);
    ui.injectToggleButton(player);
    player.querySelector(".kiss-subtitle-button").click();
    await new Promise((r) => setTimeout(r, 80));
    const host = document.getElementById("kiss-subtitle-menus");
    expect(host.parentElement).toBe(document.body);
    // 进入全屏：菜单必须迁入全屏元素内部才可见
    Object.defineProperty(document, "fullscreenElement", {
      value: player,
      configurable: true,
    });
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(host.parentElement).toBe(player);
    // 退出全屏：迁回 body 顶层
    Object.defineProperty(document, "fullscreenElement", {
      value: null,
      configurable: true,
    });
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(host.parentElement).toBe(document.body);
    ui.removeToggleButton();
  });

  test("menu closes on outside tap, toggle button does not fight it", async () => {
    document.body.innerHTML = `
      <ytm-watch><div id="player">
        <video></video>
        <div class="top-controls">
          <button aria-label="字幕">CC</button>
          <button aria-label="设置"></button>
        </div>
      </div></ytm-watch><div id="blank">空白</div>`;
    const player = document.getElementById("player");
    const ui = makeUi(player);
    ui.injectToggleButton(player);
    const button = player.querySelector(".kiss-subtitle-button");
    button.click();
    await new Promise((r) => setTimeout(r, 80));
    expect(button.getAttribute("aria-expanded")).toBe("true");
    // 点菜单内部不关闭
    const dialog = document.querySelector("#kiss-subtitle-menus [role=dialog]");
    dialog.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true })
    );
    expect(button.getAttribute("aria-expanded")).toBe("true");
    // 点空白处关闭
    document
      .getElementById("blank")
      .dispatchEvent(
        new Event("pointerdown", { bubbles: true, cancelable: true })
      );
    expect(button.getAttribute("aria-expanded")).toBe("false");
    // 重新打开后点开关按钮本身关闭，不会被外点逻辑先关再开
    button.click();
    await new Promise((r) => setTimeout(r, 80));
    expect(button.getAttribute("aria-expanded")).toBe("true");
    button.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true })
    );
    expect(button.getAttribute("aria-expanded")).toBe("true");
    button.click();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    ui.removeToggleButton();
  });

  test("falls back to floating button, then migrates to top bar when CC appears", () => {
    document.body.innerHTML = `
      <ytm-watch><div id="player"><video></video></div></ytm-watch>`;
    const player = document.getElementById("player");
    const ui = makeUi(player);
    ui.injectToggleButton(player);
    let controls = player.querySelector(".kiss-subtitle-controls");
    expect(controls.style.position).toBe("absolute");
    expect(controls.style.bottom).toBe("48px");
    // 顶部控制栏后出现时迁移到 CC 旁，不重复添加
    const bar = document.createElement("div");
    bar.innerHTML = '<button aria-label="Captions">CC</button>';
    player.appendChild(bar);
    const cc = bar.firstChild;
    ui.injectToggleButton(player);
    controls = player.querySelector(".kiss-subtitle-controls");
    expect(player.querySelectorAll(".kiss-subtitle-button")).toHaveLength(1);
    expect(controls.nextSibling).toBe(cc);
    expect(controls.style.position).toBe("relative");
    ui.removeToggleButton();
  });

  // 真机结构（m.youtube.com 实测 DOM）：控制栏 #player-control-container
  // 与 .html5-video-player 互为兄弟，CC aria-label 为
  // "Subtitles/CC turned off"，齿轮为 button.player-settings-icon。
  const REAL_MOBILE_DOM = `
    <div id="player-container-id" class="player-container">
      <div id="player"><div class="html5-video-player">
        <video></video>
        <div class="ytp-caption-window-container" id="ytp-caption-window-container"></div>
      </div></div>
      <div id="player-control-container">
        <ytm-custom-control><ytm-watch-player-controls>
          <button id="player-controls-a11y-toggle" aria-label="Show player controls"></button>
          <div id="player-control-overlay"><div class="player-controls-content">
            <div><player-top-controls class="ytwPlayerTopControlsHost">
              <div class="player-controls-top">
                <player-autonav-toggle><button class="ytm-autonav-toggle-button-container" aria-label="Autoplay is on"></button></player-autonav-toggle>
                <yt-closed-captions-toggle-button><ytm-closed-captioning-button class="ytmClosedCaptioningButtonHost"><button class="ytmClosedCaptioningButtonButton" title="Subtitles/CC turned off" aria-label="Subtitles/CC turned off" aria-pressed="false"></button></ytm-closed-captioning-button></yt-closed-captions-toggle-button>
                <div><button class="icon-button player-settings-icon" aria-label="Playback Settings"></button></div>
              </div>
            </player-top-controls></div>
          </div></div>
        </ytm-watch-player-controls></ytm-custom-control>
      </div>
    </div>`;

  test("finds the native CC button in the sibling mobile control bar", () => {
    document.body.innerHTML = REAL_MOBILE_DOM;
    const player = document.querySelector(".html5-video-player");
    const cc = document.querySelector(".ytmClosedCaptioningButtonButton");
    cc.setAttribute("aria-pressed", "true");
    expect(findYoutubeCcButton(player, MOBILE_WATCH)).toBe(cc);
    // 桌面 URL 不会越出播放器去兄弟控制栏查找，避免误绑其他播放器
    expect(findYoutubeCcButton(player, DESKTOP_WATCH)).toBeNull();
  });

  test("real mobile DOM: button lands in top bar left of CC wrapper, no duplicates on resync", () => {
    document.body.innerHTML = REAL_MOBILE_DOM;
    const player = document.querySelector(".html5-video-player");
    const ui = makeUi(player);
    ui.injectToggleButton(player);
    const topBar = document.querySelector(".player-controls-top");
    const controls = topBar.querySelector(".kiss-subtitle-controls");
    expect(controls).not.toBeNull();
    expect(controls.nextSibling.tagName).toBe(
      "YT-CLOSED-CAPTIONS-TOGGLE-BUTTON"
    );
    expect(controls.style.position).toBe("relative");
    // 每秒同步重复调用不重复创建（按钮在播放器外层也要认得）
    ui.injectToggleButton(player);
    ui.injectToggleButton(player);
    expect(document.querySelectorAll(".kiss-subtitle-button")).toHaveLength(1);
    ui.removeToggleButton();
    expect(document.querySelector(".kiss-subtitle-button")).toBeNull();
  });

  test("real mobile DOM: top bar rebuilt by player, button reinserted into new bar", () => {
    document.body.innerHTML = REAL_MOBILE_DOM;
    const player = document.querySelector(".html5-video-player");
    const ui = makeUi(player);
    ui.injectToggleButton(player);
    expect(
      document.querySelector(".player-controls-top .kiss-subtitle-button")
    ).not.toBeNull();
    // 模拟播放器重建控制栏：旧顶部栏整体被替换，按钮节点被冲掉
    const oldTop = document.querySelector("player-top-controls");
    const fresh = document.createElement("player-top-controls");
    fresh.innerHTML = `
      <div class="player-controls-top">
        <player-autonav-toggle><button class="ytm-autonav-toggle-button-container" aria-label="Autoplay is on"></button></player-autonav-toggle>
        <yt-closed-captions-toggle-button><ytm-closed-captioning-button><button class="ytmClosedCaptioningButtonButton" aria-label="Subtitles/CC turned on" aria-pressed="true"></button></ytm-closed-captioning-button></yt-closed-captions-toggle-button>
        <div><button class="icon-button player-settings-icon" aria-label="Playback Settings"></button></div>
      </div>`;
    oldTop.replaceWith(fresh);
    expect(document.querySelector(".kiss-subtitle-button")).toBeNull();
    ui.injectToggleButton(player);
    const controls = fresh.querySelector(".kiss-subtitle-controls");
    expect(controls).not.toBeNull();
    expect(controls.nextSibling.tagName).toBe(
      "YT-CLOSED-CAPTIONS-TOGGLE-BUTTON"
    );
    expect(document.querySelectorAll(".kiss-subtitle-button")).toHaveLength(1);
    ui.removeToggleButton();
  });

  test("hold-to-2x hides control layer dimming, badge only, restores on release", () => {
    document.body.innerHTML = REAL_MOBILE_DOM;
    const player = document.querySelector(".html5-video-player");
    const video = player.querySelector("video");
    const ui = new YouTubePlayerUi({
      getSetting: () => ({ hideSubtitleButton: false, hold2xNoDim: true }),
      getMenuProps: () => ({}),
      getVideoEl: () => video,
    });
    ui.injectToggleButton(player);
    const overlay = document.getElementById("player-control-overlay");
    overlay.classList.add("fadein");
    // 按住期间倍速跳到 2x：控制层内容隐藏、只留自绘 2x 标志
    overlay.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true })
    );
    video.playbackRate = 2;
    video.dispatchEvent(new Event("ratechange"));
    expect(document.documentElement.classList.contains("kiss-yt-hold-2x")).toBe(
      true
    );
    const style = document.getElementById("kiss-youtube-hold-2x-style");
    expect(style.textContent).toContain("#player-control-overlay > *");
    expect(style.textContent).toContain("background: transparent");
    const badge = document.querySelector(".kiss-yt-hold-2x-badge");
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain("2x");
    expect(badge.parentElement.id).toBe("player-container-id");
    expect(badge.style.pointerEvents).toBe("none");
    // 松手恢复
    document.dispatchEvent(
      new Event("pointerup", { bubbles: true, cancelable: true })
    );
    expect(document.documentElement.classList.contains("kiss-yt-hold-2x")).toBe(
      false
    );
    expect(document.querySelector(".kiss-yt-hold-2x-badge")).toBeNull();
    ui.removeToggleButton();
    expect(document.getElementById("kiss-youtube-hold-2x-style")).toBeNull();
  });

  test("hold pre-hides control layer before 2x so no flash, tap/move cancel", () => {
    jest.useFakeTimers();
    try {
      document.body.innerHTML = REAL_MOBILE_DOM;
      const player = document.querySelector(".html5-video-player");
      const video = player.querySelector("video");
      const ui = new YouTubePlayerUi({
        getSetting: () => ({ hideSubtitleButton: false, hold2xNoDim: true }),
        getMenuProps: () => ({}),
        getVideoEl: () => video,
      });
      ui.injectToggleButton(player);
      const overlay = document.getElementById("player-control-overlay");
      const down = (target, x = 100, y = 100) =>
        target.dispatchEvent(
          new MouseEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
          })
        );
      const up = () =>
        document.dispatchEvent(
          new MouseEvent("pointerup", { bubbles: true, cancelable: true })
        );
      const prehide = () =>
        document.documentElement.classList.contains("kiss-yt-hold-prehide");

      // 按住静止满阈值、倍速还没变：控制层已预隐藏，无标志
      down(overlay);
      jest.advanceTimersByTime(319);
      expect(prehide()).toBe(false);
      jest.advanceTimersByTime(1);
      expect(prehide()).toBe(true);
      expect(document.querySelector(".kiss-yt-hold-2x-badge")).toBeNull();
      const style = document.getElementById("kiss-youtube-hold-2x-style");
      expect(style.textContent).toContain("kiss-yt-hold-prehide");
      expect(style.textContent).toContain("transition: none");
      // 随后进 2x：正式隐藏接管、预隐藏撤下、标志出现
      video.playbackRate = 2;
      video.dispatchEvent(new Event("ratechange"));
      expect(prehide()).toBe(false);
      expect(
        document.documentElement.classList.contains("kiss-yt-hold-2x")
      ).toBe(true);
      expect(document.querySelector(".kiss-yt-hold-2x-badge")).not.toBeNull();
      up();
      expect(
        document.documentElement.classList.contains("kiss-yt-hold-2x")
      ).toBe(false);
      video.playbackRate = 1;

      // 快速点按：阈值前松手，之后也不预隐藏
      down(overlay);
      jest.advanceTimersByTime(150);
      up();
      jest.advanceTimersByTime(500);
      expect(prehide()).toBe(false);

      // 按住后移动：取消预隐藏；预隐藏后移动也恢复
      down(overlay);
      document.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 160,
          clientY: 100,
        })
      );
      jest.advanceTimersByTime(500);
      expect(prehide()).toBe(false);
      up();
      down(overlay);
      jest.advanceTimersByTime(320);
      expect(prehide()).toBe(true);
      document.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 100,
          clientY: 160,
        })
      );
      expect(prehide()).toBe(false);
      up();

      // 按下点在按钮上（CC）：不预隐藏，拖进度/按按钮不受影响
      down(document.querySelector(".ytmClosedCaptioningButtonButton"));
      jest.advanceTimersByTime(500);
      expect(prehide()).toBe(false);
      up();
      ui.removeToggleButton();
      expect(document.getElementById("kiss-youtube-hold-2x-style")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test("resident no-dim plus release hold, no dim flash on release", async () => {
    jest.useFakeTimers();
    try {
      document.body.innerHTML = REAL_MOBILE_DOM;
      const player = document.querySelector(".html5-video-player");
      const video = player.querySelector("video");
      // 显式开启后才会进入常驻去压暗逻辑
      const ui = new YouTubePlayerUi({
        getSetting: () => ({ hideSubtitleButton: false, hold2xNoDim: true }),
        getMenuProps: () => ({}),
        getVideoEl: () => video,
      });
      ui.injectToggleButton(player);
      // 常驻去压暗：开关开即挂类，样式透明化各层背景，
      // 控制层何时显示都不压暗，松手时序不再决定闪不闪
      expect(
        document.documentElement.classList.contains("kiss-yt-no-dim")
      ).toBe(true);
      const noDimStyle = document.getElementById("kiss-youtube-hold-2x-style");
      expect(noDimStyle.textContent).toContain("kiss-yt-no-dim");
      expect(noDimStyle.textContent).toContain(".player-controls-content");
      expect(noDimStyle.textContent).toContain("background-image: none");
      const overlay = document.getElementById("player-control-overlay");
      const down = () =>
        overlay.dispatchEvent(
          new MouseEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            clientX: 100,
            clientY: 100,
          })
        );
      const up = () =>
        document.dispatchEvent(
          new MouseEvent("pointerup", { bubbles: true, cancelable: true })
        );
      const prehide = () =>
        document.documentElement.classList.contains("kiss-yt-hold-prehide");
      const enter2x = () => {
        overlay.classList.add("fadein");
        down();
        video.playbackRate = 2;
        video.dispatchEvent(new Event("ratechange"));
      };

      // 进 2x 后松手：标志撤下，但控制层仍 fadein 时继续隐藏，
      // 不让压暗渐变闪一下
      enter2x();
      up();
      expect(
        document.documentElement.classList.contains("kiss-yt-hold-2x")
      ).toBe(false);
      expect(document.querySelector(".kiss-yt-hold-2x-badge")).toBeNull();
      expect(prehide()).toBe(true);
      // fadein 移除也不立即恢复：固定保持满时长，覆盖松手后
      // YouTube 重新 fadein 显示再淡出的窗口
      overlay.classList.remove("fadein");
      await Promise.resolve();
      expect(prehide()).toBe(true);
      jest.advanceTimersByTime(800);
      expect(prehide()).toBe(false);

      // 松手保持隐藏期间新点按：立即恢复，点按能调出控制栏
      video.playbackRate = 1;
      enter2x();
      up();
      expect(prehide()).toBe(true);
      down();
      expect(prehide()).toBe(false);
      up();
      overlay.classList.remove("fadein");

      // 倍速先于松手恢复：已进入保持隐藏，随后 pointerup 不能
      // 把保持隐藏撤掉（旧版松手闪的时序漏洞）
      video.playbackRate = 1;
      enter2x();
      video.playbackRate = 1;
      video.dispatchEvent(new Event("ratechange"));
      expect(prehide()).toBe(true);
      up();
      expect(prehide()).toBe(true);
      jest.advanceTimersByTime(800);
      expect(prehide()).toBe(false);
      overlay.classList.remove("fadein");

      // 保持满 800ms 后恢复，不无限藏着
      video.playbackRate = 1;
      enter2x();
      up();
      expect(prehide()).toBe(true);
      jest.advanceTimersByTime(799);
      expect(prehide()).toBe(true);
      jest.advanceTimersByTime(1);
      expect(prehide()).toBe(false);

      ui.removeToggleButton();
      expect(prehide()).toBe(false);
      expect(
        document.documentElement.classList.contains("kiss-yt-no-dim")
      ).toBe(false);
      expect(document.getElementById("kiss-youtube-hold-2x-style")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test("hold-to-2x does nothing when switch off or rate already 2x", () => {
    document.body.innerHTML = REAL_MOBILE_DOM;
    const player = document.querySelector(".html5-video-player");
    const video = player.querySelector("video");
    // 开关手动关（存档 false）：长按到 2x 也不隐藏控制层
    let ui = new YouTubePlayerUi({
      getSetting: () => ({ hideSubtitleButton: false, hold2xNoDim: false }),
      getMenuProps: () => ({}),
      getVideoEl: () => video,
    });
    ui.injectToggleButton(player);
    // 开关关：常驻去压暗类不挂，完全恢复原生
    expect(document.documentElement.classList.contains("kiss-yt-no-dim")).toBe(
      false
    );
    const overlay = document.getElementById("player-control-overlay");
    overlay.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true })
    );
    video.playbackRate = 2;
    video.dispatchEvent(new Event("ratechange"));
    expect(document.documentElement.classList.contains("kiss-yt-hold-2x")).toBe(
      false
    );
    document.dispatchEvent(new Event("pointerup", { bubbles: true }));
    ui.removeToggleButton();
    // 开关开但常设 2x：点按调控制栏不受影响
    video.playbackRate = 2;
    ui = new YouTubePlayerUi({
      getSetting: () => ({ hideSubtitleButton: false, hold2xNoDim: true }),
      getMenuProps: () => ({}),
      getVideoEl: () => video,
    });
    ui.injectToggleButton(player);
    overlay.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true })
    );
    video.dispatchEvent(new Event("ratechange"));
    expect(document.documentElement.classList.contains("kiss-yt-hold-2x")).toBe(
      false
    );
    document.dispatchEvent(new Event("pointerup", { bubbles: true }));
    ui.removeToggleButton();
  });

  test("pressing on the subtitle overlay does not start hold-to-2x", () => {
    jest.useFakeTimers();
    try {
      document.body.innerHTML = REAL_MOBILE_DOM;
      const player = document.querySelector(".html5-video-player");
      const video = player.querySelector("video");
      const container = document.getElementById("player-container-id");
      container.insertAdjacentHTML(
        "beforeend",
        '<div class="kiss-caption-container"><div class="kiss-caption-window"></div></div>'
      );
      const ui = new YouTubePlayerUi({
        getSetting: () => ({ hideSubtitleButton: false, hold2xNoDim: true }),
        getMenuProps: () => ({}),
        getVideoEl: () => video,
      });
      ui.injectToggleButton(player);
      document.querySelector(".kiss-caption-window").dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          clientX: 120,
          clientY: 120,
        })
      );
      jest.advanceTimersByTime(320);
      expect(
        document.documentElement.classList.contains("kiss-yt-hold-prehide")
      ).toBe(false);
      video.playbackRate = 2;
      video.dispatchEvent(new Event("ratechange"));
      expect(
        document.documentElement.classList.contains("kiss-yt-hold-2x")
      ).toBe(false);
      document.dispatchEvent(
        new MouseEvent("pointerup", { bubbles: true, cancelable: true })
      );
      ui.removeToggleButton();
    } finally {
      jest.useRealTimers();
    }
  });

  test("a second finger cannot move or end an active hold-to-2x", () => {
    jest.useFakeTimers();
    try {
      document.body.innerHTML = REAL_MOBILE_DOM;
      const player = document.querySelector(".html5-video-player");
      const video = player.querySelector("video");
      const ui = new YouTubePlayerUi({
        getSetting: () => ({ hideSubtitleButton: false, hold2xNoDim: true }),
        getMenuProps: () => ({}),
        getVideoEl: () => video,
      });
      ui.injectToggleButton(player);
      const pointer = (target, type, id, x = 100, y = 100) => {
        const event = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
        });
        Object.defineProperty(event, "pointerId", { value: id });
        target.dispatchEvent(event);
      };
      const overlay = document.getElementById("player-control-overlay");
      const prehide = () =>
        document.documentElement.classList.contains("kiss-yt-hold-prehide");
      const hold2x = () =>
        document.documentElement.classList.contains("kiss-yt-hold-2x");

      pointer(overlay, "pointerdown", 11);
      jest.advanceTimersByTime(320);
      expect(prehide()).toBe(true);
      // 第二根手指按下、移动、抬起都不应取消或结束第一根手指的长按
      pointer(overlay, "pointerdown", 22);
      pointer(document, "pointermove", 22, 320, 320);
      pointer(document, "pointerup", 22);
      expect(prehide()).toBe(true);

      video.playbackRate = 2;
      video.dispatchEvent(new Event("ratechange"));
      expect(hold2x()).toBe(true);
      pointer(document, "pointerup", 22);
      expect(hold2x()).toBe(true);
      pointer(document, "pointerup", 11);
      expect(hold2x()).toBe(false);
      expect(document.querySelector(".kiss-yt-hold-2x-badge")).toBeNull();
      ui.removeToggleButton();
    } finally {
      jest.useRealTimers();
    }
  });

  test("touch events follow the starting touch identifier and ignore other fingers", () => {
    jest.useFakeTimers();
    try {
      document.body.innerHTML = REAL_MOBILE_DOM;
      const player = document.querySelector(".html5-video-player");
      const video = player.querySelector("video");
      const ui = new YouTubePlayerUi({
        getSetting: () => ({ hideSubtitleButton: false, hold2xNoDim: true }),
        getMenuProps: () => ({}),
        getVideoEl: () => video,
      });
      ui.injectToggleButton(player);
      const overlay = document.getElementById("player-control-overlay");
      const touch = (identifier, x = 100, y = 100) => ({
        identifier,
        clientX: x,
        clientY: y,
      });
      const fire = (target, type, touches, changed) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, "touches", { value: touches });
        Object.defineProperty(event, "changedTouches", {
          value: changed || touches,
        });
        target.dispatchEvent(event);
      };
      const prehide = () =>
        document.documentElement.classList.contains("kiss-yt-hold-prehide");
      const hold2x = () =>
        document.documentElement.classList.contains("kiss-yt-hold-2x");

      fire(overlay, "touchstart", [touch(11)], [touch(11)]);
      jest.advanceTimersByTime(320);
      expect(prehide()).toBe(true);
      // 第二根手指的 touchstart/move/end 都不影响第一根手指
      fire(overlay, "touchstart", [touch(11), touch(22)], [touch(22)]);
      fire(
        document,
        "touchmove",
        [touch(11), touch(22, 320, 320)],
        [touch(22, 320, 320)]
      );
      fire(document, "touchend", [touch(11)], [touch(22)]);
      expect(prehide()).toBe(true);
      video.playbackRate = 2;
      video.dispatchEvent(new Event("ratechange"));
      expect(hold2x()).toBe(true);
      fire(document, "touchend", [], [touch(11)]);
      expect(hold2x()).toBe(false);
      ui.removeToggleButton();
    } finally {
      jest.useRealTimers();
    }
  });

  test("hiding the toggle button does not stop hold-to-2x", () => {
    jest.useFakeTimers();
    try {
      document.body.innerHTML = REAL_MOBILE_DOM;
      const player = document.querySelector(".html5-video-player");
      const video = player.querySelector("video");
      const overlay = document.getElementById("player-control-overlay");
      const makeUi = (hideSubtitleButton) =>
        new YouTubePlayerUi({
          getSetting: () => ({ hideSubtitleButton, hold2xNoDim: true }),
          getMenuProps: () => ({}),
          getVideoEl: () => video,
        });
      const press = () => {
        video.playbackRate = 1;
        overlay.dispatchEvent(
          new MouseEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            clientX: 100,
            clientY: 100,
          })
        );
        video.playbackRate = 2;
        video.dispatchEvent(new Event("ratechange"));
      };
      const release = () =>
        document.dispatchEvent(
          new MouseEvent("pointerup", { bubbles: true, cancelable: true })
        );
      const hold2x = () =>
        document.documentElement.classList.contains("kiss-yt-hold-2x");

      // 已显示按钮 -> 仅隐藏按钮：长按功能应继续存在
      let ui = makeUi(false);
      ui.injectToggleButton(player);
      expect(document.querySelector(".kiss-subtitle-button")).not.toBeNull();
      ui.removeToggleButton({ keepHold: true });
      expect(document.querySelector(".kiss-subtitle-button")).toBeNull();
      expect(
        document.documentElement.classList.contains("kiss-yt-no-dim")
      ).toBe(true);
      press();
      expect(hold2x()).toBe(true);
      release();
      expect(hold2x()).toBe(false);
      ui.removeToggleButton();

      // 从开始就隐藏按钮：也不能因此不挂长按监听
      ui = makeUi(true);
      ui.injectToggleButton(player);
      expect(document.querySelector(".kiss-subtitle-button")).toBeNull();
      expect(
        document.documentElement.classList.contains("kiss-yt-no-dim")
      ).toBe(true);
      press();
      expect(hold2x()).toBe(true);
      release();
      expect(hold2x()).toBe(false);
      ui.removeToggleButton();
    } finally {
      jest.useRealTimers();
    }
  });

  test("hold2xNoDim is off by default when the setting is missing", () => {
    document.body.innerHTML = REAL_MOBILE_DOM;
    const player = document.querySelector(".html5-video-player");
    const video = player.querySelector("video");
    // 旧存档/缺省未设置该键时按默认关闭处理，不挂常驻去压暗类
    const ui = new YouTubePlayerUi({
      getSetting: () => ({ hideSubtitleButton: false }),
      getMenuProps: () => ({}),
      getVideoEl: () => video,
    });
    ui.injectToggleButton(player);
    expect(document.documentElement.classList.contains("kiss-yt-no-dim")).toBe(
      false
    );
    const overlay = document.getElementById("player-control-overlay");
    overlay.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true })
    );
    video.playbackRate = 2;
    video.dispatchEvent(new Event("ratechange"));
    expect(document.documentElement.classList.contains("kiss-yt-hold-2x")).toBe(
      false
    );
    expect(document.querySelector(".kiss-yt-hold-2x-badge")).toBeNull();
    document.dispatchEvent(new Event("pointerup", { bubbles: true }));
    ui.removeToggleButton();
  });

  test("injects KISS button overlay on mobile player and hides native captions", () => {
    document.body.innerHTML = `
      <ytm-watch><div id="player">
        <video></video>
        <div class="caption-window">native</div>
      </div></ytm-watch>`;
    const player = document.getElementById("player");
    const video = player.querySelector("video");
    const ui = new YouTubePlayerUi({
      getSetting: () => ({ hideSubtitleButton: false }),
      getMenuProps: () => ({}),
      getVideoEl: () => video,
    });
    ui.injectToggleButton(player);
    const button = player.querySelector(".kiss-subtitle-button");
    expect(button).not.toBeNull();
    expect(button.style.width).toBe("40px");
    const controls = player.querySelector(".kiss-subtitle-controls");
    expect(controls.style.position).toBe("absolute");
    expect(controls.style.bottom).toBe("48px");
    // 重复注入不重复添加
    ui.injectToggleButton(player);
    expect(player.querySelectorAll(".kiss-subtitle-button")).toHaveLength(1);

    ui.hideYtCaption();
    expect(player.getAttribute("data-kiss-native-captions-hidden")).toBe(
      "true"
    );
    const style = document.getElementById("kiss-youtube-native-captions-style");
    expect(style.textContent).toContain(".caption-window");
    ui.showYtCaption();
    expect(player.hasAttribute("data-kiss-native-captions-hidden")).toBe(false);
    ui.removeToggleButton();
    expect(player.querySelector(".kiss-subtitle-button")).toBeNull();
  });
});

describe("desktop Shorts UI", () => {
  beforeAll(() => setLocation(DESKTOP_SHORTS));
  afterAll(restoreLocation);
  beforeEach(() => {
    DomManager.mockImplementation(() => ({
      destroy: jest.fn(() =>
        document.getElementById("kiss-subtitle-menus")?.remove()
      ),
      hide: jest.fn(),
      show: jest.fn(),
      updateProps: jest.fn(),
    }));
  });

  test("keeps the original 36px floating button and never applies mobile no-dim", () => {
    document.body.innerHTML = `
      <ytd-reel-video-renderer is-active>
        <div id="shorts-player" class="html5-video-player"><video></video></div>
      </ytd-reel-video-renderer>`;
    const player = document.querySelector(".html5-video-player");
    const ui = new YouTubePlayerUi({
      getSetting: () => ({ hold2xNoDim: true }),
      getMenuProps: () => ({}),
      getVideoEl: () => player.querySelector("video"),
    });
    ui.injectToggleButton(player);
    const controls = player.querySelector(".kiss-subtitle-controls");
    expect(controls).not.toBeNull();
    expect(controls.parentElement).toBe(player);
    expect(controls.style.position).toBe("absolute");
    expect(controls.style.bottom).toBe("48px");
    expect(controls.style.right).toBe("12px");
    expect(controls.style.height).toBe("36px");
    expect(controls.style.zIndex).toBe("60");
    // 桌面 Shorts 不应套用手机端的 40px 按钮和常驻去压暗
    expect(controls.querySelector(".kiss-subtitle-button").style.width).toBe(
      ""
    );
    expect(document.documentElement.classList.contains("kiss-yt-no-dim")).toBe(
      false
    );
    expect(document.getElementById("kiss-youtube-hold-2x-style")).toBeNull();
    ui.removeToggleButton();
    expect(player.querySelector(".kiss-subtitle-button")).toBeNull();
  });

  test("does not attach mobile hold or no-dim when the button is hidden", () => {
    document.body.innerHTML = `
      <ytd-reel-video-renderer is-active>
        <div id="shorts-player" class="html5-video-player"><video></video></div>
      </ytd-reel-video-renderer>`;
    const player = document.querySelector(".html5-video-player");
    const video = player.querySelector("video");
    const ui = new YouTubePlayerUi({
      getSetting: () => ({ hideSubtitleButton: true, hold2xNoDim: true }),
      getMenuProps: () => ({}),
      getVideoEl: () => video,
    });
    ui.injectToggleButton(player);
    expect(player.querySelector(".kiss-subtitle-button")).toBeNull();
    expect(document.documentElement.classList.contains("kiss-yt-no-dim")).toBe(
      false
    );
    expect(document.getElementById("kiss-youtube-hold-2x-style")).toBeNull();
    player.dispatchEvent(
      new MouseEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 100,
      })
    );
    video.playbackRate = 2;
    video.dispatchEvent(new Event("ratechange"));
    expect(document.documentElement.classList.contains("kiss-yt-hold-2x")).toBe(
      false
    );
    ui.removeToggleButton();
  });

  test("reuses the detached floating button instead of leaking the old menu", () => {
    document.body.innerHTML = `
      <ytd-reel-video-renderer is-active>
        <div id="shorts-player" class="html5-video-player"><video></video></div>
      </ytd-reel-video-renderer>`;
    const player = document.querySelector(".html5-video-player");
    const ui = new YouTubePlayerUi({
      getSetting: () => ({ hold2xNoDim: true }),
      getMenuProps: () => ({}),
      getVideoEl: () => player.querySelector("video"),
    });
    DomManager.mockClear();
    ui.injectToggleButton(player);
    const controls = player.querySelector(".kiss-subtitle-controls");
    const button = player.querySelector(".kiss-subtitle-button");
    expect(controls).not.toBeNull();
    expect(DomManager).toHaveBeenCalledTimes(1);
    controls.remove();
    ui.injectToggleButton(player);
    expect(player.querySelector(".kiss-subtitle-controls")).toBe(controls);
    expect(player.querySelector(".kiss-subtitle-button")).toBe(button);
    expect(DomManager).toHaveBeenCalledTimes(1);
    expect(controls.style.position).toBe("absolute");
    expect(controls.style.bottom).toBe("48px");
    expect(controls.style.right).toBe("12px");
    expect(controls.style.height).toBe("36px");
    expect(controls.style.zIndex).toBe("60");
    ui.removeToggleButton();
  });
});

describe("bilingual overlay on mobile DOM", () => {
  test("mounts caption container over mobile player with bottom position", () => {
    document.body.innerHTML = `
      <ytm-watch><div id="player"><div class="player-container">
        <video></video>
      </div></div></ytm-watch>`;
    const video = document.querySelector("video");
    Object.defineProperty(video, "currentTime", { value: 1, writable: true });
    const manager = new BilingualSubtitleManager({
      videoEl: video,
      formattedSubtitles: [
        { start: 0, end: 5000, text: "Hello", translation: "你好" },
      ],
      setting: { windowStyle: "", throttleTrans: 30 },
    });
    manager.start();
    const container = document.querySelector(".kiss-caption-container");
    expect(container).not.toBeNull();
    expect(container.parentElement.id).toBe("player");
    const paper = document.querySelector(".kiss-caption-paper");
    expect(paper.style.bottom).not.toBe("");
    expect(paper.style.bottom).not.toBe("auto");
    manager.destroy();
    expect(document.querySelector(".kiss-caption-container")).toBeNull();
  });

  test("real mobile DOM: overlay mounts above control layer and drags by pointer without bubbling", () => {
    document.body.innerHTML = `
      <div id="player-container-id" class="player-container">
        <div id="player"><div class="html5-video-player"><video></video></div></div>
        <div id="player-control-container"><div id="player-control-overlay"></div></div>
      </div>`;
    const video = document.querySelector("video");
    Object.defineProperty(video, "currentTime", { value: 1, writable: true });
    const player = document.querySelector(".html5-video-player");
    Object.defineProperty(player, "clientHeight", {
      value: 400,
      configurable: true,
    });
    const manager = new BilingualSubtitleManager({
      videoEl: video,
      formattedSubtitles: [
        { start: 0, end: 5000, text: "Hello", translation: "你好" },
      ],
      setting: { windowStyle: "", throttleTrans: 30 },
    });
    manager.start();
    const container = document.querySelector(".kiss-caption-container");
    // 浮层挂到共同祖先、层级高于控制栏手势层，触摸才落得到字幕上
    expect(container.parentElement.id).toBe("player-container-id");
    expect(container.style.zIndex).toBe("2147483646");
    const paper = document.querySelector(".kiss-caption-paper");
    const handle = document.querySelector(".kiss-caption-window");
    expect(handle.style.touchAction).toBe("none");
    Object.defineProperty(container, "clientHeight", {
      value: 400,
      configurable: true,
    });
    Object.defineProperty(paper, "offsetHeight", {
      value: 60,
      configurable: true,
    });
    container.getBoundingClientRect = () => ({ bottom: 400 });
    paper.getBoundingClientRect = () => ({
      bottom: 400 - parseFloat(paper.style.bottom || 0),
    });
    const before = parseFloat(paper.style.bottom);
    const playerPointer = jest.fn();
    document
      .getElementById("player-container-id")
      .addEventListener("pointermove", playerPointer);
    const pointer = (node, type, clientY) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clientY", { value: clientY });
      Object.defineProperty(event, "pointerId", { value: 1 });
      Object.defineProperty(event, "pointerType", { value: "touch" });
      node.dispatchEvent(event);
    };
    // 轻点（位移小于阈值）不改位置
    pointer(handle, "pointerdown", 300);
    pointer(document, "pointermove", 302);
    pointer(document, "pointerup", 302);
    expect(parseFloat(paper.style.bottom)).toBe(before);
    // 上拖 100px：字幕 bottom 增加 100，且不冒泡到播放器
    pointer(handle, "pointerdown", 300);
    pointer(document, "pointermove", 200);
    expect(parseFloat(paper.style.bottom)).toBe(before + 100);
    expect(playerPointer).not.toHaveBeenCalled();
    pointer(document, "pointerup", 200);
    expect(parseFloat(paper.style.bottom)).toBe(before + 100);
    manager.destroy();
    expect(document.querySelector(".kiss-caption-container")).toBeNull();
  });
});
