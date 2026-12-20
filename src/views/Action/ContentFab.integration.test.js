jest.mock("../../hooks/MouseHover", () => ({
  useMouseHoverSetting: () => ({ updateMouseHoverSetting: jest.fn() }),
}));
/* eslint-disable testing-library/no-container, testing-library/no-unnecessary-act */
import { act } from "react";
import { createRoot } from "react-dom/client";
import ContentFab from "./ContentFab";
import { MSG_OPEN_OPTIONS, MSG_TRANS_TOGGLE } from "../../config";
import { sendBgMsg } from "../../libs/msg";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let mockIsExt = true;

jest.mock("../../hooks/Setting", () => ({
  SettingProvider: ({ children }) => children,
}));
jest.mock("../../hooks/Fab", () => ({
  useFab: () => ({ fab: {}, updateFab: jest.fn() }),
}));
jest.mock("../../hooks/M3Theme", () => ({
  __esModule: true,
  default: ({ children }) =>
    require("react").createElement(
      "div",
      { className: "kt-m3-root" },
      children
    ),
}));
jest.mock("../../hooks/I18n", () => ({
  useI18n: () => (key) => key,
}));
jest.mock("../../hooks/WindowSize", () => ({
  __esModule: true,
  default: () => ({ w: 800, h: 600 }),
}));
jest.mock("../../hooks/useFullscreenDetect", () => ({
  useFullscreenDetect: () => ({ isVideoFullscreen: false }),
}));
jest.mock("../../libs/client", () => ({
  get isExt() {
    return mockIsExt;
  },
}));
jest.mock("../../libs/msg", () => ({ sendBgMsg: jest.fn() }));
jest.mock("../../libs/mobile", () => ({ isMobile: false }));
jest.mock("../../libs/storage", () => ({ putFab: jest.fn() }));

// Keep the actual Draggable and MUI components so event isolation is exercised.
describe.each(["document", "shadow root"])(
  "ContentFab outside interactions in %s",
  (context) => {
    let host;
    let contentRoot;
    let container;
    let root;
    let processActions;
    let outsideHost;

    beforeEach(() => {
      mockIsExt = true;
      sendBgMsg.mockReset();
      window.PointerEvent = MouseEvent;
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        value: 0,
      });
      jest.useFakeTimers();
      jest
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockReturnValue({
          x: 0,
          y: 100,
          left: 0,
          top: 100,
          right: 56,
          bottom: 156,
          width: 56,
          height: 56,
          toJSON: () => ({}),
        });
      host = document.createElement("div");
      document.body.appendChild(host);
      contentRoot =
        context === "shadow root" ? host.attachShadow({ mode: "open" }) : host;
      container = document.createElement("div");
      contentRoot.appendChild(container);
      root = createRoot(container);
      processActions = jest.fn();
      outsideHost = document.createElement("div");
      document.body.appendChild(outsideHost);
    });

    afterEach(() => {
      act(() => root.unmount());
      host.remove();
      outsideHost.remove();
      jest.clearAllTimers();
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    function render(fabConfig = {}) {
      act(() =>
        root.render(
          <ContentFab
            fabConfig={{ x: 0, y: 100, edge: "left", ...fabConfig }}
            processActions={processActions}
            getSelectionEnabled={() => false}
          />
        )
      );
    }

    const fab = () => container.querySelector(".kt-content-fab");
    const menu = () => container.querySelector(".kt-content-fab-menu");
    const draggable = () => fab().parentElement.parentElement.parentElement;
    const focusRoot = () =>
      context === "shadow root" ? contentRoot : document;
    const click = (target) => act(() => target.click());
    const openMenu = () => {
      click(fab());
      act(() => jest.runOnlyPendingTimers());
      expect(menu()).not.toBeNull();
    };
    const touch = (target, type) =>
      act(() =>
        target.dispatchEvent(new Event(type, { bubbles: true, composed: true }))
      );

    const wrapper = () => fab().closest('[style*="position: fixed"]');

    const clickWithMoves = (...moves) => {
      const button = fab();
      button.setPointerCapture = jest.fn();
      const pointer = (type, clientX, clientY) =>
        act(() =>
          button.dispatchEvent(
            new MouseEvent(type, {
              bubbles: true,
              composed: true,
              clientX,
              clientY,
            })
          )
        );
      pointer("pointerdown", 20, 120);
      for (const point of moves) pointer("pointermove", ...point);
      pointer("pointerup", ...moves.at(-1));
      click(button);
    };

    test("opens the menu on the first click despite small pointer movements", () => {
      render({ halfHide: false });

      clickWithMoves([20, 120], [22, 122], [20, 123]);

      expect(menu()).not.toBeNull();
      expect(wrapper().style.transform).toBe("translate(0px, 100px)");
    });

    test("keeps dragging when the pointer returns close to its starting point", () => {
      render({ halfHide: false });

      clickWithMoves([20, 124], [20, 121]);

      expect(menu()).toBeNull();
      expect(wrapper().style.transform).toBe("translate(0px, 101px)");
    });

    test("preserves the legacy appearance when preferences are missing", () => {
      render();

      expect(wrapper().style.transform).toBe("translate(-28px, 100px)");
      expect(wrapper().style.opacity).toBe("1");
    });

    test.each([
      ["left", 0, 100, [-12, 100], [-48, 100], [0, 100]],
      ["right", 772, 100, [788, 100], [752, 100], [704, 100]],
      ["top", 100, 0, [100, -12], [100, -48], [100, 0]],
      ["bottom", 100, 572, [100, 588], [100, 552], [100, 504]],
    ])(
      "keeps the %s edge aligned when the saved button size changes",
      (edge, x, y, small, large, full) => {
        const config = { edge, x, y, opacity: 0.35 };
        const transform = ([left, top]) => `translate(${left}px, ${top}px)`;
        render({ ...config, size: 24 });
        expect(wrapper().style.transform).toBe(transform(small));

        render({ ...config, size: 96 });
        expect(wrapper().style.transform).toBe(transform(large));
        expect(wrapper().style.opacity).toBe("0.35");

        render({ ...config, size: 96, halfHide: false });
        expect(wrapper().style.transform).toBe(transform(full));
        expect(wrapper().style.opacity).toBe("0.35");
      }
    );

    test.each([
      [null, -28],
      ["80", -28],
      [NaN, -28],
      [Infinity, -28],
      [0, -12],
      [200, -48],
    ])(
      "keeps an invalid stored size %p within supported bounds",
      (size, left) => {
        render({ size });
        expect(wrapper().style.transform).toBe(`translate(${left}px, 100px)`);
      }
    );

    test.each(["click", "touch"])(
      "restores appearance after an outside %s closes the menu",
      (interaction) => {
        render({ halfHide: false, opacity: 0.35 });

        expect(wrapper().style.transform).toBe("translate(0px, 100px)");
        expect(wrapper().style.opacity).toBe("0.35");

        openMenu();
        expect(wrapper().style.opacity).toBe("1");
        expect(wrapper().style.transform).toBe("translate(0px, 100px)");

        if (interaction === "touch") {
          touch(outsideHost, "touchstart");
          touch(outsideHost, "touchend");
        } else {
          click(outsideHost);
        }
        expect(menu()).toBeNull();
        expect(wrapper().style.opacity).toBe("0.35");

        render({ halfHide: true, opacity: 0.6 });
        expect(wrapper().style.transform).toBe("translate(-28px, 100px)");
        expect(wrapper().style.opacity).toBe("0.6");
      }
    );

    test("keeps direct translation available with customized appearance", () => {
      render({ halfHide: false, opacity: 0.25, size: 96, fabClickAction: 1 });
      click(fab());

      expect(processActions).toHaveBeenCalledWith({ action: MSG_TRANS_TOGGLE });
      expect(menu()).toBeNull();
    });

    test.each([
      [0, "0.1"],
      [2, "1"],
      [NaN, "1"],
      ["0.4", "1"],
      [null, "1"],
    ])("keeps an invalid stored opacity %p visible", (opacity, expected) => {
      render({ halfHide: null, opacity });

      expect(wrapper().style.opacity).toBe(expected);
      expect(wrapper().style.transform).toBe("translate(-28px, 100px)");
    });

    test.each([
      ["extension", false],
      ["userscript", true],
    ])(
      "opening settings in the %s retracts after leaving and returning to the tab",
      (client, synchronousBlur) => {
        mockIsExt = client === "extension";
        const leaveWindow = () => window.dispatchEvent(new Event("blur"));
        const openWindow = jest.spyOn(window, "open").mockImplementation(() => {
          if (synchronousBlur) leaveWindow();
          return null;
        });
        sendBgMsg.mockImplementation(() => {
          setTimeout(leaveWindow, 0);
        });
        render();
        act(() =>
          draggable().dispatchEvent(
            new MouseEvent("mouseover", { bubbles: true, composed: true })
          )
        );
        openMenu();
        const settingsItem = Array.from(
          menu().querySelectorAll('[role="menuitem"]')
        ).find((item) => item.textContent === "open_setting");
        act(() => settingsItem.focus());
        expect(focusRoot().activeElement).toBe(settingsItem);
        expect(draggable().style.transform).toBe("translate(0px, 100px)");
        const focusFab = jest.spyOn(fab(), "focus");

        // Tab activation can happen during window.open or after a background
        // message. Supply neither mouseleave nor an element blur event.
        click(settingsItem);
        act(() => jest.runOnlyPendingTimers());

        if (mockIsExt) {
          expect(sendBgMsg).toHaveBeenCalledWith(MSG_OPEN_OPTIONS);
          expect(openWindow).not.toHaveBeenCalled();
        } else {
          expect(openWindow).toHaveBeenCalledWith(
            process.env.REACT_APP_OPTIONSPAGE,
            "_blank",
            "noopener,noreferrer"
          );
          expect(sendBgMsg).not.toHaveBeenCalled();
        }
        expect(focusFab).not.toHaveBeenCalled();
        expect(menu()).toBeNull();
        expect(fab().getAttribute("aria-expanded")).toBe("false");
        expect(draggable().style.transform).toBe("translate(-28px, 100px)");

        act(() => window.dispatchEvent(new Event("focus")));

        expect(draggable().style.transform).toBe("translate(-28px, 100px)");
        expect(focusRoot().activeElement).not.toBe(fab());
        act(() => fab().focus());
        expect(draggable().style.transform).toBe("translate(0px, 100px)");
      }
    );

    test.each(["window blur", "hidden document"])(
      "%s dismisses the open menu and clears its retained focus",
      (departure) => {
        const hidden = jest.spyOn(document, "hidden", "get");
        const visibility = jest.spyOn(document, "visibilityState", "get");
        hidden.mockReturnValue(false);
        visibility.mockReturnValue("visible");
        render();
        openMenu();
        const focusedItem = focusRoot().activeElement;
        expect(menu().contains(focusedItem)).toBe(true);

        if (departure === "window blur") {
          act(() => window.dispatchEvent(new Event("blur")));
        } else {
          act(() => document.dispatchEvent(new Event("visibilitychange")));
          expect(menu()).not.toBeNull();
          hidden.mockReturnValue(true);
          visibility.mockReturnValue("hidden");
          act(() => document.dispatchEvent(new Event("visibilitychange")));
        }

        expect(menu()).toBeNull();
        expect(focusRoot().activeElement).not.toBe(focusedItem);
        expect(draggable().style.transform).toBe("translate(-28px, 100px)");
        hidden.mockReturnValue(false);
        visibility.mockReturnValue("visible");
        act(() => {
          document.dispatchEvent(new Event("visibilitychange"));
          window.dispatchEvent(new Event("focus"));
        });
        expect(menu()).toBeNull();
        expect(draggable().style.transform).toBe("translate(-28px, 100px)");
      }
    );

    test.each(["Escape", "Tab"])(
      "%s still returns keyboard focus to the revealed FAB",
      (key) => {
        render();
        openMenu();
        act(() =>
          focusRoot().activeElement.dispatchEvent(
            new KeyboardEvent("keydown", {
              key,
              bubbles: true,
              composed: true,
              cancelable: true,
            })
          )
        );

        expect(menu()).toBeNull();
        expect(focusRoot().activeElement).toBe(fab());
        expect(draggable().style.transform).toBe("translate(0px, 100px)");
      }
    );

    describe.each([true, false])(
      "page deactivation with halfHide=%s",
      (halfHide) => {
        test.each([
          ["window blur", null],
          ["window blur", 0],
          ["window blur", 16],
          ["hidden document", null],
          ["hidden document", 0],
          ["hidden document", 16],
        ])(
          "%s clears retained hover with a menu-close frame delay of %p",
          (departure, closeFrameDelay) => {
            const hidden = jest.spyOn(document, "hidden", "get");
            hidden.mockReturnValue(false);
            render({ halfHide, opacity: 0.35, size: 96 });
            act(() =>
              draggable().dispatchEvent(
                new MouseEvent("mouseover", { bubbles: true, composed: true })
              )
            );
            openMenu();
            jest.spyOn(draggable(), "matches").mockReturnValue(true);
            expect(draggable().style.opacity).toBe("1");

            if (closeFrameDelay !== null) {
              click(outsideHost);
              act(() => jest.advanceTimersByTime(closeFrameDelay));
            }
            if (departure === "window blur") {
              act(() => window.dispatchEvent(new Event("blur")));
            } else {
              hidden.mockReturnValue(true);
              act(() => document.dispatchEvent(new Event("visibilitychange")));
            }

            const idleTransform = halfHide
              ? "translate(-48px, 100px)"
              : "translate(0px, 100px)";
            expect(menu()).toBeNull();
            expect(draggable().style.opacity).toBe("0.35");
            expect(draggable().style.transform).toBe(idleTransform);

            // A background tab can resume queued frames only after reactivation.
            hidden.mockReturnValue(false);
            act(() => {
              document.dispatchEvent(new Event("visibilitychange"));
              window.dispatchEvent(new Event("focus"));
              jest.advanceTimersByTime(50);
            });

            expect(menu()).toBeNull();
            expect(draggable().style.opacity).toBe("0.35");
            expect(draggable().style.transform).toBe(idleTransform);
            act(() => fab().focus());
            expect(draggable().style.opacity).toBe("1");
            expect(draggable().style.transform).toBe("translate(0px, 100px)");
          }
        );
      }
    );

    test("real touch control survives Portal clicks and synchronizes on reopen", async () => {
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        value: 2,
      });
      let mode = "off";
      processActions.mockImplementation(({ args }) => {
        if (args?.mode) mode = args.mode;
        return {
          touchTranslate: { mode, supported: true, direction: "right" },
        };
      });
      render();
      openMenu();
      await act(async () => {
        await Promise.resolve();
      });
      expect(
        Array.from(menu().querySelectorAll('[role="menuitem"]')).some(
          (el) => el.textContent === "touch_paragraph"
        )
      ).toBe(false);
      const select = menu().querySelector('[role="combobox"]');
      act(() =>
        select.dispatchEvent(
          new MouseEvent("mousedown", {
            bubbles: true,
            composed: true,
            button: 0,
          })
        )
      );
      const list = contentRoot.querySelector('[role="listbox"]');
      expect(list.closest(".kt-m3-root")).toBe(
        container.querySelector(".kt-m3-root")
      );
      expect(list.closest(".kt-content-fab-menu")).toBeNull();
      // Opening the Select can retarget the release click to its modal root.
      click(list.closest(".MuiModal-root"));
      click(list.closest(".kt-m3-root"));
      expect(menu()).not.toBeNull();
      expect(document.querySelector('[role="listbox"]')).toBe(
        context === "shadow root" ? null : list
      );
      act(() =>
        list.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "End",
            bubbles: true,
            composed: true,
          })
        )
      );
      expect(list.getRootNode().activeElement).toBe(
        list.querySelector('[data-value="swipe-left"]')
      );
      await act(async () => {
        list.querySelector('[data-value="tap"]').click();
      });
      expect(menu()).not.toBeNull();
      expect(select.textContent).toBe("touch_tap");
      click(document.body);
      expect(menu()).toBeNull();
      openMenu();
      await act(async () => {
        await Promise.resolve();
      });
      expect(menu().querySelector('[role="combobox"]').textContent).toBe(
        "touch_tap"
      );
    });

    test.each(["menu surface", "disabled item"])(
      "the first outside click closes after clicking the %s",
      (target) => {
        render();
        openMenu();
        const onPageClick = jest.fn();
        window.addEventListener("click", onPageClick);
        try {
          click(
            target === "menu surface"
              ? menu()
              : menu().querySelector('[aria-disabled="true"]')
          );
          expect(menu()).not.toBeNull();
          expect(onPageClick).not.toHaveBeenCalled();
          expect(processActions).not.toHaveBeenCalled();

          click(document.body);

          expect(menu()).toBeNull();
          expect(fab().getAttribute("aria-expanded")).toBe("false");
        } finally {
          window.removeEventListener("click", onPageClick);
        }
      }
    );

    test("clicking the open FAB closes without reopening the menu", () => {
      render();
      openMenu();
      click(menu());

      click(fab());

      expect(menu()).toBeNull();
      expect(processActions).not.toHaveBeenCalled();
      openMenu();
    });

    test.each(["same root", "another shadow root"])(
      "an outside click in %s closes even when its propagation is stopped",
      (location) => {
        const outside = document.createElement("button");
        const outsideRoot =
          location === "same root"
            ? contentRoot
            : outsideHost.attachShadow({ mode: "open" });
        outsideRoot.appendChild(outside);
        outside.addEventListener("click", (event) => event.stopPropagation());
        render();
        openMenu();
        click(menu());

        click(outside);

        expect(menu()).toBeNull();
        expect(processActions).not.toHaveBeenCalled();
      }
    );

    test("a touch outside closes while menu touches and scrolling keep it open", () => {
      render();
      openMenu();
      touch(menu(), "touchstart");
      touch(menu(), "touchend");
      expect(menu()).not.toBeNull();
      touch(document.body, "touchstart");
      touch(document.body, "touchmove");
      touch(document.body, "touchend");
      expect(menu()).not.toBeNull();

      touch(document.body, "touchstart");
      touch(document.body, "touchend");

      expect(menu()).toBeNull();
      expect(processActions).not.toHaveBeenCalled();
    });

    test.each(["close", "unmount"])(
      "removes outside interaction listeners on %s",
      (operation) => {
        const addListener = jest.spyOn(document, "addEventListener");
        const removeListener = jest.spyOn(document, "removeEventListener");
        render();
        openMenu();
        const eventTypes = ["click", "touchstart", "touchmove", "touchend"];
        // MUI registers shared pointer listeners while mounting its buttons.
        // The menu effect runs afterward, so inspect the latest callbacks.
        const menuCalls = [...addListener.mock.calls].reverse();
        const listeners = eventTypes.map((type) =>
          menuCalls.find(
            ([eventType, , capture]) => eventType === type && capture === true
          )
        );
        expect(listeners.every(Boolean)).toBe(true);

        if (operation === "close") {
          click(fab());
        } else {
          act(() => root.render(null));
        }

        for (const listener of listeners) {
          expect(removeListener).toHaveBeenCalledWith(...listener);
        }
      }
    );
  }
);
