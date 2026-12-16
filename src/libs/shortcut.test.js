import { shortcutListener, shortcutRegister } from "./shortcut";

const keydown = (code, init = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { code, ...init }));
const keyup = (code, init = {}) =>
  window.dispatchEvent(new KeyboardEvent("keyup", { code, ...init }));
const clipboard = (type) => window.dispatchEvent(new Event(type));

// 模拟 macOS Firefox：Command 组合键只派发修饰键的 keyup，
// 普通键（如 ⌘C 的 KeyC）的 keyup 永远不到达页面（Mozilla Bug 1299553）。
const pressCommandChordWithoutKeyUp = () => {
  keydown("MetaLeft");
  keydown("KeyC");
  keyup("MetaLeft");
};

describe("shortcutListener", () => {
  test("tracks pressed keys and reports the set before the key is released", () => {
    const releases = [];
    const unregister = shortcutListener(
      () => {},
      (pressedKeys, event) => releases.push([...pressedKeys, event.code])
    );

    keydown("AltLeft");
    keydown("KeyQ");
    keyup("KeyQ");
    keyup("AltLeft");
    unregister();

    expect(releases).toEqual([
      ["AltLeft", "KeyQ", "KeyQ"],
      ["AltLeft", "AltLeft"],
    ]);
  });

  test("blur clears keys whose keyup never arrives", () => {
    let releases = 0;
    const unregister = shortcutListener(
      () => {},
      () => {
        releases += 1;
      }
    );

    keydown("AltLeft");
    window.dispatchEvent(new Event("blur"));
    keyup("AltLeft");
    unregister();

    // blur 后集合已清空，松开的 AltLeft 不再构成按下状态。
    expect(releases).toBe(1);
  });
});

describe("shortcutRegister", () => {
  test("fires a single-key shortcut after a plain press and release", () => {
    const fn = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fn);

    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fn).toHaveBeenCalledTimes(1);
  });

  test("a completed copy chord keeps single-key shortcuts working", () => {
    const fn = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fn);

    pressCommandChordWithoutKeyUp();
    clipboard("copy");
    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fn).toHaveBeenCalledTimes(1);
  });

  test("cut and paste chords are handled the same way", () => {
    const fn = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fn);

    pressCommandChordWithoutKeyUp();
    clipboard("cut");
    keydown("AltLeft");
    keyup("AltLeft");
    clipboard("paste");
    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fn).toHaveBeenCalledTimes(2);
  });

  test("a clipboard event does not drop a modifier the user still holds", () => {
    const held = [];
    const unregister = shortcutListener(
      () => {},
      (pressedKeys) => held.push([...pressedKeys].sort())
    );

    keydown("AltLeft");
    clipboard("copy");
    keyup("AltLeft");
    unregister();

    expect(held).toEqual([["AltLeft"]]);
  });

  test("other chords still need every key to be released", () => {
    const fn = jest.fn();
    const unregister = shortcutRegister(["AltLeft", "KeyQ"], fn);

    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fn).not.toHaveBeenCalled();
  });

  test("unregister removes every listener", () => {
    const fn = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fn);
    unregister();

    pressCommandChordWithoutKeyUp();
    clipboard("copy");
    keydown("AltLeft");
    keyup("AltLeft");

    expect(fn).not.toHaveBeenCalled();
  });
});

// 复现 issue #1545 报告的事件序列（macOS Firefox：⌘C 后 KeyC 的 keyup 缺失）
describe("issue #1545 reproduction", () => {
  test("hover shortcut still fires after a ⌘C copy", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fire);

    keydown("AltLeft");
    keyup("AltLeft");

    keydown("MetaLeft");
    keydown("KeyC");
    clipboard("copy");

    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(2);
  });

  test("a second copy still works after the first one", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["MetaLeft", "KeyC"], fire);

    pressCommandChordWithoutKeyUp();
    clipboard("copy");
    keydown("KeyC");
    keyup("KeyC");
    keyup("MetaLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(1);
  });
});
