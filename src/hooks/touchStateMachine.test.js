/* eslint-disable testing-library/no-container, testing-library/no-unnecessary-act */
import { readFileSync } from "fs";
import { join } from "path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EVENT_KISS_INNER, MSG_TOUCH_TRANSLATE_STATE } from "../config";
import {
  isValidTouchReply,
  normalizeDirection,
  useTouchState,
} from "./touchStateMachine";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../libs/msg", () => ({ sendTabMsg: jest.fn() }));

const mockSave = jest.fn();
jest.mock("./MouseHover", () => ({
  useMouseHoverSetting: () => ({ updateMouseHoverSetting: mockSave }),
}));

const stateValue = (mode, direction, extra = {}) => ({
  mode,
  direction,
  supported: true,
  blocked: false,
  ...extra,
});

describe("touch state predicates", () => {
  test("normalizes direction only for swipe mode", () => {
    expect(normalizeDirection("swipe", "left")).toBe("left");
    expect(normalizeDirection("swipe", "right")).toBe("right");
    expect(normalizeDirection("swipe", "up")).toBeNull();
    expect(normalizeDirection("tap", "left")).toBeNull();
  });

  test("accepts any well-formed state reply for a plain query", () => {
    expect(
      isValidTouchReply("touch_translate_state", undefined, {
        touchTranslate: stateValue("off"),
      })
    ).toBe(true);
    expect(
      isValidTouchReply("touch_translate_state", undefined, undefined)
    ).toBe(false);
  });

  test("matches a mode-set reply against the requested target", () => {
    expect(
      isValidTouchReply(
        "touch_translate_mode_set",
        { mode: "swipe", direction: "left" },
        { touchTranslate: stateValue("swipe", "left") }
      )
    ).toBe(true);
    expect(
      isValidTouchReply(
        "touch_translate_mode_set",
        { mode: "swipe", direction: "left" },
        { touchTranslate: stateValue("tap") }
      )
    ).toBe(false);
    expect(
      isValidTouchReply(
        "touch_translate_mode_set",
        { mode: "swipe", direction: "left" },
        { touchTranslate: stateValue("swipe", "right") }
      )
    ).toBe(false);
  });

  test("keeps one touch state implementation file within the budget", () => {
    const source = readFileSync(
      join(__dirname, "touchStateMachine.js"),
      "utf8"
    );
    const codeLines = source
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("//")).length;
    expect(source).toContain("export function useTouchState");
    expect(source).toContain("export const normalizeDirection");
    expect(source).toContain("export function isValidTouchReply");
    expect(codeLines).toBeLessThanOrEqual(220);
  });
});

let latest;
let currentProcess;
let currentOptions;

function Probe() {
  latest = useTouchState(currentProcess, currentOptions);
  return null;
}

const stateReply = (mode, direction) => ({
  touchTranslate: {
    mode,
    direction,
    supported: true,
    blocked: false,
  },
});

const createDeferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("useTouchState settlement order contract", () => {
  let container;
  let root;
  let dispatch;

  beforeEach(() => {
    mockSave.mockReset();
    latest = undefined;
    currentOptions = undefined;
    dispatch = jest.fn(async ({ args }) =>
      stateReply(args?.mode || "off", args?.direction || "left")
    );
    currentProcess = dispatch;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.useRealTimers();
  });

  const mount = async (process = dispatch, options) => {
    currentProcess = process;
    currentOptions = options ?? { enabled: true };
    await act(async () => {
      root.render(<Probe />);
    });
  };

  test("adopts the mount query without persisting", async () => {
    dispatch.mockImplementation(({ action }) =>
      Promise.resolve(
        action === MSG_TOUCH_TRANSLATE_STATE
          ? stateReply("off", "left")
          : stateReply("tap")
      )
    );
    await mount();
    expect(latest.state).toMatchObject({ mode: "off" });
    expect(latest.failed).toBe(false);
    expect(latest.saveFailed).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
  });

  test("disabled state performs no transport queries", async () => {
    await mount(dispatch, { enabled: false });
    expect(dispatch).not.toHaveBeenCalled();
    expect(latest.state).toBeNull();
  });

  test("a disabled hook rejects a commit without transport or persistence", async () => {
    await mount(dispatch, { enabled: false });
    expect(dispatch).not.toHaveBeenCalled();
    await act(async () => {
      await latest.change("tap");
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(latest.pending).toBe(false);
    expect(latest.failed).toBe(false);
    expect(latest.saveFailed).toBe(false);
    expect(latest.state).toBeNull();
  });

  test("drops the old generation query result when the hook re-runs", async () => {
    const oldQuery = createDeferred();
    const oldProcess = jest.fn(({ action }) =>
      action !== MSG_TOUCH_TRANSLATE_STATE
        ? Promise.resolve(stateReply("tap"))
        : oldQuery.promise
    );
    const newProcess = jest.fn(({ action }) =>
      Promise.resolve(
        action === MSG_TOUCH_TRANSLATE_STATE
          ? stateReply("swipe", "right")
          : stateReply("tap")
      )
    );
    await mount(oldProcess, { enabled: true });
    expect(latest.state).toBeNull();
    await act(async () => {
      currentProcess = newProcess;
      root.render(<Probe />);
      await Promise.resolve();
    });
    expect(latest.state).toMatchObject({ mode: "swipe", direction: "right" });
    await act(async () => {
      oldQuery.resolve(stateReply("tap"));
      await Promise.resolve();
    });
    expect(latest.state).toMatchObject({ mode: "swipe", direction: "right" });
  });

  test("commit-first success holds pending until its transport settles", async () => {
    const initial = createDeferred();
    const refresh = createDeferred();
    const commit = createDeferred();
    let stateCalls = 0;
    dispatch.mockImplementation(({ action }) => {
      if (action === MSG_TOUCH_TRANSLATE_STATE) {
        stateCalls += 1;
        return stateCalls === 1 ? initial.promise : refresh.promise;
      }
      return commit.promise;
    });
    await mount();
    let changing;
    await act(async () => {
      changing = latest.change("tap");
      await Promise.resolve();
    });
    expect(latest.pending).toBe(true);
    expect(commit.resolve).toEqual(expect.any(Function));
    expect(mockSave).not.toHaveBeenCalled();
    await act(async () => {
      commit.resolve(stateReply("tap"));
      await Promise.resolve();
    });
    await act(async () => {
      await changing;
    });
    expect(latest.pending).toBe(false);
    expect(latest.state.mode).toBe("tap");
    expect(mockSave).toHaveBeenCalledWith({ touchMode: "tap" });
    expect(stateCalls).toBe(1);
    await act(async () => {
      initial.resolve(stateReply("off", "left"));
      await Promise.resolve();
    });
    expect(latest.state.mode).toBe("tap");
    await act(async () => {
      latest.refresh();
      await Promise.resolve();
    });
    expect(stateCalls).toBe(2);
    expect(refresh.resolve).toEqual(expect.any(Function));
    await act(async () => {
      refresh.resolve(stateReply("off", "left"));
      await Promise.resolve();
    });
    expect(latest.state.mode).toBe("off");
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  test("commit cancels a stale pre-commit query", async () => {
    const stale = createDeferred();
    let stateCalls = 0;
    dispatch.mockImplementation(({ action }) => {
      if (action === MSG_TOUCH_TRANSLATE_STATE) {
        stateCalls += 1;
        return stateCalls === 1
          ? stale.promise
          : Promise.resolve(stateReply("tap"));
      }
      return Promise.resolve(stateReply("tap"));
    });
    await mount();
    let changing;
    await act(async () => {
      changing = latest.change("tap");
      await changing;
    });
    expect(latest.state).toMatchObject({ mode: "tap" });
    expect(latest.pending).toBe(false);
    expect(mockSave).toHaveBeenCalledWith({ touchMode: "tap" });
    await act(async () => {
      stale.resolve(stateReply("off", "left"));
      await Promise.resolve();
    });
    expect(latest.state).toMatchObject({ mode: "tap" });
  });

  test("a stale pre-commit query cannot clear a commit failure", async () => {
    const stale = createDeferred();
    dispatch.mockImplementation(({ action }) =>
      action === MSG_TOUCH_TRANSLATE_STATE
        ? stale.promise
        : Promise.resolve({ touchTranslate: null })
    );
    await mount();
    await act(async () => {
      await latest.change("tap");
    });
    expect(latest.failed).toBe(true);
    await act(async () => {
      stale.resolve(stateReply("tap"));
      await Promise.resolve();
    });
    expect(latest.failed).toBe(true);
  });

  test("a failed commit releases pending, records failure, and allows retry", async () => {
    let commitCalls = 0;
    dispatch.mockImplementation(({ action }) => {
      if (action === MSG_TOUCH_TRANSLATE_STATE)
        return Promise.resolve(stateReply("off", "left"));
      commitCalls += 1;
      return commitCalls === 1
        ? Promise.reject(new Error("transport unavailable"))
        : Promise.resolve(stateReply("tap"));
    });
    await mount();
    expect(latest.state).toMatchObject({ mode: "off" });
    await act(async () => {
      await latest.change("tap");
    });
    expect(latest.pending).toBe(false);
    expect(latest.failed).toBe(true);
    expect(mockSave).not.toHaveBeenCalled();
    await act(async () => {
      await latest.change("tap");
    });
    expect(latest.failed).toBe(false);
    expect(latest.state).toMatchObject({ mode: "tap" });
    expect(mockSave).toHaveBeenCalledWith({ touchMode: "tap" });
  });

  test("a mismatched mode-set reply is treated as failure and does not persist", async () => {
    dispatch.mockImplementation(({ action }) =>
      Promise.resolve(
        action === MSG_TOUCH_TRANSLATE_STATE
          ? stateReply("tap")
          : stateReply("swipe", "right")
      )
    );
    await mount();
    await act(async () => {
      await latest.change("swipe", "left");
    });
    expect(latest.state).toMatchObject({ mode: "tap" });
    expect(latest.failed).toBe(true);
    expect(mockSave).not.toHaveBeenCalled();
  });

  test("a hanging commit times out and releases pending", async () => {
    jest.useFakeTimers({ doNotFake: ["queueMicrotask"] });
    const unbounded = createDeferred();
    dispatch.mockImplementation(({ action }) =>
      action === MSG_TOUCH_TRANSLATE_STATE
        ? Promise.resolve(stateReply("off", "left"))
        : unbounded.promise
    );
    await mount();
    let changing;
    await act(async () => {
      changing = latest.change("tap");
      await Promise.resolve();
    });
    expect(latest.pending).toBe(true);
    await act(async () => {
      await Promise.resolve();
      jest.advanceTimersByTime(30000);
      await changing;
    });
    expect(latest.pending).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
  });

  test("a hanging save times out, releases pending, and flags save failure", async () => {
    jest.useFakeTimers({ doNotFake: ["queueMicrotask"] });
    const unboundedSave = createDeferred();
    mockSave.mockImplementation(() => unboundedSave.promise);
    dispatch.mockImplementation(({ action }) =>
      Promise.resolve(
        action === MSG_TOUCH_TRANSLATE_STATE
          ? stateReply("off", "left")
          : stateReply("tap")
      )
    );
    await mount();
    let changing;
    await act(async () => {
      changing = latest.change("tap");
      await Promise.resolve();
    });
    expect(latest.pending).toBe(true);
    expect(mockSave).toHaveBeenCalled();
    await act(async () => {
      await Promise.resolve();
      jest.advanceTimersByTime(30000);
    });
    expect(latest.pending).toBe(false);
    expect(latest.saveFailed).toBe(true);
    expect(latest.state.mode).toBe("tap");
    await act(async () => {
      await changing;
    });
    expect(jest.getTimerCount()).toBe(0);
  });

  test("a successful save leaves no timeout timer behind", async () => {
    jest.useFakeTimers({ doNotFake: ["queueMicrotask"] });
    mockSave.mockResolvedValue(undefined);
    dispatch.mockImplementation(({ action }) =>
      Promise.resolve(
        action === MSG_TOUCH_TRANSLATE_STATE
          ? stateReply("off", "left")
          : stateReply("tap")
      )
    );
    await mount();
    await act(async () => {
      await latest.change("tap");
    });
    expect(mockSave).toHaveBeenCalledWith({ touchMode: "tap" });
    expect(latest.saveFailed).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("a synchronous transport leaves no timeout timer behind", async () => {
    jest.useFakeTimers({ doNotFake: ["queueMicrotask"] });
    const syncProcess = jest.fn(({ action }) =>
      action === MSG_TOUCH_TRANSLATE_STATE
        ? stateReply("off", "left")
        : stateReply("tap")
    );
    await mount(syncProcess);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest.state).toMatchObject({ mode: "off" });
    expect(jest.getTimerCount()).toBe(0);
  });

  test("a synchronously throwing transport is normalized to failure and releases pending", async () => {
    jest.useFakeTimers({ doNotFake: ["queueMicrotask"] });
    const throwProcess = jest.fn(({ action }) => {
      throw new Error("transport threw synchronously");
    });
    await mount(throwProcess);
    expect(jest.getTimerCount()).toBe(0);
    await act(async () => {
      await latest.change("tap");
    });
    expect(latest.pending).toBe(false);
    expect(latest.failed).toBe(true);
    expect(latest.state).toBeNull();
    expect(mockSave).not.toHaveBeenCalled();
  });

  test("a generation switch drops the old save failure", async () => {
    const save = createDeferred();
    mockSave.mockImplementation(() => save.promise);
    await mount();
    let changing;
    await act(async () => {
      changing = latest.change("tap");
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await Promise.resolve();
      }
    });
    expect(mockSave).toHaveBeenCalled();
    expect(latest.pending).toBe(true);
    await act(async () => {
      currentOptions = { enabled: false };
      root.render(<Probe />);
      await Promise.resolve();
    });
    expect(latest.pending).toBe(false);
    await act(async () => {
      save.reject(new Error("storage unavailable"));
      await changing;
    });
    expect(latest.saveFailed).toBe(false);
  });

  test("a query requested during a commit is deferred until commit completion", async () => {
    const initial = createDeferred();
    const commit = createDeferred();
    const followUp = createDeferred();
    let stateCalls = 0;
    dispatch.mockImplementation(({ action }) => {
      if (action === MSG_TOUCH_TRANSLATE_STATE) {
        stateCalls += 1;
        if (stateCalls === 1) return initial.promise;
        if (stateCalls === 2) return followUp.promise;
        return Promise.resolve(stateReply("off", "left"));
      }
      return commit.promise;
    });
    await mount();
    await act(async () => {
      initial.resolve(stateReply("off", "left"));
      await Promise.resolve();
    });
    let changing;
    await act(async () => {
      changing = latest.change("tap");
      await Promise.resolve();
    });
    expect(latest.pending).toBe(true);
    expect(stateCalls).toBe(1);
    await act(async () => {
      latest.refresh();
      await Promise.resolve();
    });
    expect(stateCalls).toBe(1);
    await act(async () => {
      commit.resolve(stateReply("tap"));
      await Promise.resolve();
    });
    await act(async () => {
      await changing;
    });
    expect(latest.pending).toBe(false);
    expect(stateCalls).toBe(2);
    expect(followUp.resolve).toEqual(expect.any(Function));
    await act(async () => {
      followUp.resolve(stateReply("off", "left"));
      await Promise.resolve();
    });
    expect(latest.state).toMatchObject({ mode: "off" });
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  test("a hint queued during a commit after an in-flight query runs exactly one follow-up", async () => {
    const initial = createDeferred();
    const commit = createDeferred();
    const followUp = createDeferred();
    let stateCalls = 0;
    dispatch.mockImplementation(({ action }) => {
      if (action === MSG_TOUCH_TRANSLATE_STATE) {
        stateCalls += 1;
        if (stateCalls === 1) return initial.promise;
        if (stateCalls === 2) return followUp.promise;
        return Promise.resolve(stateReply("off", "left"));
      }
      return commit.promise;
    });
    await mount();
    let changing;
    await act(async () => {
      changing = latest.change("tap");
      await Promise.resolve();
    });
    await act(async () => {
      document.dispatchEvent(
        new CustomEvent(EVENT_KISS_INNER, {
          detail: { action: MSG_TOUCH_TRANSLATE_STATE },
        })
      );
      await Promise.resolve();
    });
    expect(stateCalls).toBe(1);
    await act(async () => {
      initial.resolve(stateReply("off", "left"));
      await Promise.resolve();
    });
    await act(async () => {
      commit.resolve(stateReply("tap"));
      await Promise.resolve();
    });
    await act(async () => {
      await changing;
    });
    expect(stateCalls).toBe(2);
    expect(latest.pending).toBe(false);
    await act(async () => {
      followUp.resolve(stateReply("off", "left"));
      await Promise.resolve();
    });
    await act(async () => {
      latest.refresh();
      await Promise.resolve();
    });
    expect(stateCalls).toBe(3);
  });

  test("a hint during a commit runs exactly one follow-up refresh", async () => {
    const initial = createDeferred();
    const followUp = createDeferred();
    let stateCalls = 0;
    dispatch.mockImplementation(({ action }) => {
      if (action === MSG_TOUCH_TRANSLATE_STATE) {
        stateCalls += 1;
        if (stateCalls === 1) return initial.promise;
        if (stateCalls === 2) return followUp.promise;
        return Promise.resolve(stateReply("off", "left"));
      }
      return Promise.resolve(stateReply("tap"));
    });
    await mount();
    await act(async () => {
      initial.resolve(stateReply("off", "left"));
      await Promise.resolve();
    });
    await act(async () => {
      await latest.change("tap");
    });
    expect(latest.pending).toBe(false);
    await act(async () => {
      document.dispatchEvent(
        new CustomEvent(EVENT_KISS_INNER, {
          detail: { action: MSG_TOUCH_TRANSLATE_STATE },
        })
      );
      await Promise.resolve();
    });
    expect(stateCalls).toBe(2);
    await act(async () => {
      followUp.resolve(stateReply("off", "left"));
      await Promise.resolve();
    });
    expect(latest.state).toMatchObject({ mode: "off" });
  });

  test("drops the page listener registered on mount", async () => {
    let registered;
    let removed;
    const addListener = jest
      .spyOn(document, "addEventListener")
      .mockImplementation((type, callback) => {
        if (type === EVENT_KISS_INNER) registered = callback;
      });
    const removeListener = jest
      .spyOn(document, "removeEventListener")
      .mockImplementation((type, callback) => {
        if (type === EVENT_KISS_INNER) removed = callback;
      });
    try {
      await mount();
      expect(registered).toEqual(expect.any(Function));
      act(() => root.render(null));
      expect(removed).toBe(registered);
    } finally {
      addListener.mockRestore();
      removeListener.mockRestore();
    }
  });

  test("a successful change to a different mode clears the failed hint", async () => {
    let commitCalls = 0;
    dispatch.mockImplementation(({ action }) => {
      if (action === MSG_TOUCH_TRANSLATE_STATE)
        return Promise.resolve(stateReply("off", "left"));
      commitCalls += 1;
      return commitCalls === 1
        ? Promise.resolve({ touchTranslate: null })
        : Promise.resolve(stateReply("off"));
    });
    await mount();
    await act(async () => {
      await latest.change("tap");
    });
    expect(latest.failed).toBe(true);
    await act(async () => {
      await latest.change("off");
    });
    expect(latest.failed).toBe(false);
  });

  test("an unrelated query keeps a failure while a matching query clears it", async () => {
    let stateMode = "off";
    dispatch.mockImplementation(({ action }) => {
      if (action === MSG_TOUCH_TRANSLATE_STATE)
        return Promise.resolve(stateReply(stateMode));
      return Promise.resolve({ touchTranslate: null });
    });
    await mount();
    await act(async () => {
      await latest.change("tap");
    });
    expect(latest.failed).toBe(true);
    await act(async () => {
      latest.refresh();
      await Promise.resolve();
    });
    expect(latest.failed).toBe(true);
    stateMode = "tap";
    await act(async () => {
      latest.refresh();
      await Promise.resolve();
    });
    expect(latest.failed).toBe(false);
  });

  test("a generation switch during an in-flight commit skips adopt, failure and persistence", async () => {
    const commit = createDeferred();
    dispatch.mockImplementation(({ action }) =>
      action === MSG_TOUCH_TRANSLATE_STATE
        ? Promise.resolve(stateReply("off", "left"))
        : commit.promise
    );
    await mount();
    let changing;
    await act(async () => {
      changing = latest.change("tap");
      await Promise.resolve();
    });
    expect(latest.pending).toBe(true);
    await act(async () => {
      currentOptions = { enabled: false };
      root.render(<Probe />);
      await Promise.resolve();
    });
    expect(latest.pending).toBe(false);
    await act(async () => {
      commit.resolve(stateReply("tap"));
      await changing;
    });
    expect(latest.state).toMatchObject({ mode: "off" });
    expect(latest.failed).toBe(false);
    expect(latest.saveFailed).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
  });

  test("re-enabling starts a fresh mount query", async () => {
    let stateCalls = 0;
    dispatch.mockImplementation(({ action }) => {
      if (action === MSG_TOUCH_TRANSLATE_STATE) {
        stateCalls += 1;
        return Promise.resolve(stateReply("off", "left"));
      }
      return Promise.resolve(stateReply("tap"));
    });
    await mount(dispatch, { enabled: false });
    expect(stateCalls).toBe(0);
    await act(async () => {
      currentOptions = { enabled: true };
      root.render(<Probe />);
      await Promise.resolve();
    });
    expect(stateCalls).toBe(1);
    expect(latest.state).toMatchObject({ mode: "off" });
  });

  test("unmounting during an in-flight commit prevents persistence", async () => {
    const commit = createDeferred();
    dispatch.mockImplementation(({ action }) =>
      action === MSG_TOUCH_TRANSLATE_STATE
        ? Promise.resolve(stateReply("off", "left"))
        : commit.promise
    );
    await mount();
    let changing;
    await act(async () => {
      changing = latest.change("tap");
      await Promise.resolve();
    });
    act(() => root.unmount());
    await act(async () => {
      commit.resolve(stateReply("tap"));
      await changing;
    });
    expect(mockSave).not.toHaveBeenCalled();
  });

  test("a change invoked after unmount sends no transport and does not persist", async () => {
    await mount();
    act(() => root.unmount());
    dispatch.mockClear();
    await act(async () => {
      await latest.change("tap");
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
  });
});
