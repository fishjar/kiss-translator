import { ThemeProvider, createTheme } from "@mui/material/styles";
jest.mock("../libs/msg", () => ({ sendTabMsg: jest.fn() }));
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { Simulate } from "react-dom/test-utils";
import TouchTranslateControl from "./TouchTranslateControl";
import {
  EVENT_KISS_INNER,
  MSG_TOUCH_TRANSLATE_MODE_SET,
  MSG_TOUCH_TRANSLATE_STATE,
} from "../config";

const mockSave = jest.fn();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../hooks/MouseHover", () => ({
  useMouseHoverSetting: () => ({ updateMouseHoverSetting: mockSave }),
}));
jest.mock("../hooks/I18n", () => ({ useI18n: () => (key) => key }));

describe("touch mode controls", () => {
  let root, container, dispatch;
  beforeEach(() => {
    window.PointerEvent = MouseEvent;
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: 2,
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    dispatch = jest.fn(({ args }) => ({
      touchTranslate: {
        mode: args?.mode || "off",
        direction: args?.direction || "left",
        supported: true,
      },
    }));
    mockSave.mockReset();
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });
  const render = async () => {
    await act(async () => {
      root.render(<TouchTranslateControl processActions={dispatch} />);
    });
  };
  const select = async (mode) => {
    act(() =>
      Simulate.mouseDown(container.querySelector('[role="combobox"]'), {
        button: 0,
      })
    );
    await act(async () => {
      document.querySelector(`[data-value="${mode}"]`).click();
    });
  };

  test("reads page state without saving defaults; saves only explicitly selected preference", async () => {
    await render();
    expect(dispatch).toHaveBeenCalledWith({
      action: MSG_TOUCH_TRANSLATE_STATE,
      args: undefined,
    });
    expect(mockSave).not.toHaveBeenCalled();
    await select("swipe-left");
    expect(dispatch).toHaveBeenLastCalledWith({
      action: MSG_TOUCH_TRANSLATE_MODE_SET,
      args: { mode: "swipe", direction: "left" },
    });
    expect(mockSave).toHaveBeenCalledWith({
      touchMode: "swipe",
      touchDirection: "left",
    });
    expect(container.textContent).toContain("touch_left");
    await select("off");
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(mockSave).toHaveBeenLastCalledWith({ touchMode: "off" });
  });

  test("switches both swipe directions and rejects an unconfirmed direction", async () => {
    await render();
    await select("swipe-right");
    expect(mockSave).toHaveBeenLastCalledWith({
      touchMode: "swipe",
      touchDirection: "right",
    });
    expect(container.querySelector('[role="combobox"]').textContent).toBe(
      "touch_right"
    );
    await select("swipe-left");
    expect(mockSave).toHaveBeenLastCalledWith({
      touchMode: "swipe",
      touchDirection: "left",
    });
    expect(container.querySelector('[role="combobox"]').textContent).toBe(
      "touch_left"
    );
    mockSave.mockClear();
    dispatch.mockReturnValue({
      touchTranslate: { mode: "swipe", direction: "left", supported: true },
    });
    await select("swipe-right");
    expect(mockSave).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]').textContent).toBe(
      "touch_failed"
    );
  });

  test("compact control overrides the filled theme minimum height", async () => {
    const theme = createTheme({
      components: {
        MuiTextField: { defaultProps: { variant: "filled" } },
        MuiFilledInput: { styleOverrides: { root: { minHeight: 48 } } },
      },
    });
    await act(async () =>
      root.render(
        <ThemeProvider theme={theme}>
          <TouchTranslateControl processActions={dispatch} compact />
        </ThemeProvider>
      )
    );
    const input = container.querySelector(".MuiFilledInput-root");
    expect(getComputedStyle(input).minHeight).toBe("40px");
    expect(getComputedStyle(input).height).toBe("40px");
    expect(container.querySelector("label")).toBeNull();
  });

  test("opens the menu in the document body when no theme root exists", async () => {
    await render();
    act(() =>
      Simulate.mouseDown(container.querySelector('[role="combobox"]'), {
        button: 0,
      })
    );
    const list = document.querySelector('[role="listbox"]');
    expect(list).not.toBeNull();
    expect(container.contains(list)).toBe(false);
    expect(list.closest(".MuiModal-root").parentElement).toBe(document.body);
    await act(async () => list.querySelector('[data-value="tap"]').click());
    expect(container.querySelector('[role="combobox"]').textContent).toBe(
      "touch_tap"
    );
  });

  test("updates mounted controls from an authoritative state hint without persisting runtime state", async () => {
    dispatch
      .mockResolvedValueOnce({
        touchTranslate: { mode: "off", supported: true },
      })
      .mockResolvedValueOnce({
        touchTranslate: { mode: "tap", direction: "right", supported: true },
      });
    await render();
    expect(container.querySelector('[role="combobox"]').textContent).toBe(
      "touch_off"
    );

    await act(async () => {
      document.dispatchEvent(
        new CustomEvent(EVENT_KISS_INNER, {
          detail: { action: MSG_TOUCH_TRANSLATE_STATE },
        })
      );
    });

    expect(container.querySelector('[role="combobox"]').textContent).toBe(
      "touch_tap"
    );
    expect(mockSave).not.toHaveBeenCalled();
  });

  test("hides on a mouse-only desktop", async () => {
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: 0,
    });
    await render();
    expect(container.innerHTML).toBe("");
    expect(dispatch).not.toHaveBeenCalled();
  });

  test("silently hides when the initial query has no receiver", async () => {
    dispatch.mockResolvedValue(undefined);
    await render();
    expect(container.innerHTML).toBe("");
  });

  test("shows operation failure while retaining confirmed mode", async () => {
    await render();
    await select("tap");
    dispatch.mockRejectedValue(new Error("No receiver"));
    await select("swipe-left");
    expect(container.querySelector('[role="combobox"]').textContent).toBe(
      "touch_tap"
    );
    expect(container.querySelector('[role="alert"]').textContent).toBe(
      "touch_failed"
    );
  });

  test("allows exit on a blacklisted page with an active mode", async () => {
    dispatch.mockImplementation(({ args }) => ({
      touchTranslate: {
        mode: args?.mode || "tap",
        supported: true,
        blocked: true,
        direction: "right",
      },
    }));
    await render();
    await select("off");
    expect(container.querySelector('[role="combobox"]').textContent).toBe(
      "touch_off"
    );
    expect(container.querySelector('[role="alert"]').textContent).toBe(
      "touch_blocked"
    );
  });

  test("does not persist a mode rejected by the page", async () => {
    await render();
    dispatch.mockImplementation(() => ({
      touchTranslate: { mode: "off", supported: true, direction: "right" },
    }));
    await select("tap");
    expect(mockSave).not.toHaveBeenCalled();
  });

  test("keeps the applied mode and reports a persistence failure", async () => {
    mockSave.mockRejectedValueOnce(new Error("Storage unavailable"));
    await render();
    await select("swipe-left");
    expect(container.querySelector('[role="combobox"]').textContent).toBe(
      "touch_left"
    );
    expect(container.querySelector('[role="alert"]').textContent).toBe(
      "touch_save_failed"
    );
  });
});
