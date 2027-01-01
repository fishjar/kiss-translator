import { shortcutListener, shortcutRegister } from "./shortcut";

const keydown = (code, init = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { code, ...init }));
const keyup = (code, init = {}) =>
  window.dispatchEvent(new KeyboardEvent("keyup", { code, ...init }));
const clipboard = (type) => window.dispatchEvent(new Event(type));

// 模拟 macOS Firefox：Command 组合键只派发修饰键的 keyup，
// 普通键（如 ⌘C 的 KeyC）的 keyup 永远不到达页面（Mozilla Bug 1299553）。
const pressCommandChordWithoutKeyUp = (
  plainKey = "KeyC",
  metaKey = "MetaLeft"
) => {
  keydown(metaKey);
  keydown(plainKey);
  keyup(metaKey);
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

  test("releasing Meta clears orphaned non-modifiers while keeping held modifiers", () => {
    const held = [];
    const resynced = [];
    const unregister = shortcutListener(
      () => {},
      (pressedKeys, event) => {
        if (event.code === "AltLeft") {
          held.push([...pressedKeys].sort());
        }
      },
      window,
      {
        onResync: (remaining) => resynced.push([...remaining].sort()),
      }
    );

    keydown("AltLeft");
    pressCommandChordWithoutKeyUp("KeyC", "MetaLeft");
    keyup("AltLeft");

    // 正常的 KeyC -> MetaRight 释放序列没有残留键，不应触发 onResync。
    keydown("MetaRight");
    keydown("KeyZ");
    keyup("KeyZ");
    keyup("MetaRight");
    unregister();

    expect(resynced).toEqual([["AltLeft"]]);
    expect(held).toEqual([["AltLeft"]]);
  });

  test("ignores repeat keydown events after Meta release", () => {
    const pressed = [];
    const releases = [];
    const unregister = shortcutListener(
      (pressedKeys, event) => pressed.push(event.code),
      (pressedKeys, event) => releases.push([...pressedKeys, event.code])
    );

    keydown("MetaLeft");
    keydown("KeyC");
    keyup("MetaLeft");
    keydown("KeyC", { repeat: true });
    keydown("AltLeft");
    keyup("AltLeft");
    keyup("KeyC");
    unregister();

    expect(pressed).toEqual(["MetaLeft", "KeyC", "AltLeft"]);
    expect(releases).toContainEqual(["AltLeft", "AltLeft"]);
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

  test("releasing Meta keeps single-key shortcuts working across Command chords", () => {
    const fn = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fn);

    pressCommandChordWithoutKeyUp("KeyC", "MetaLeft");
    keydown("AltLeft");
    keyup("AltLeft");

    pressCommandChordWithoutKeyUp("KeyX", "MetaRight");
    keydown("AltLeft");
    keyup("AltLeft");

    pressCommandChordWithoutKeyUp("KeyV", "MetaLeft");
    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fn).toHaveBeenCalledTimes(3);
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
    keydown("AltLeft");
    keyup("AltLeft");

    expect(fn).not.toHaveBeenCalled();
  });
});

// 复现 issue #1545 报告的事件序列（macOS Firefox：⌘C 等 Command 组合键缺失普通键 keyup）
describe("issue #1545 reproduction", () => {
  test("hover shortcut still fires after a ⌘C copy", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fire);

    keydown("AltLeft");
    keyup("AltLeft");

    keydown("MetaLeft");
    keydown("KeyC");
    clipboard("copy");
    keyup("MetaLeft");

    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(2);
  });

  test('pressing and releasing AltLeft while MetaLeft is still held does not fire ["AltLeft"]', () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fire);

    keydown("MetaLeft");
    keydown("KeyC");
    clipboard("copy");
    keydown("AltLeft");
    keyup("AltLeft");
    keyup("MetaLeft");
    unregister();

    expect(fire).not.toHaveBeenCalled();
  });

  test('AltLeft held across a ⌘C chord does not misfire ["AltLeft"] on release', () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fire);

    keydown("AltLeft");
    keydown("MetaLeft");
    keydown("KeyC");
    clipboard("copy");
    keyup("MetaLeft");
    keyup("AltLeft");

    expect(fire).not.toHaveBeenCalled();

    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(1);
  });

  test("a second copy still works after the first one", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["MetaLeft", "KeyC"], fire);

    keydown("MetaLeft");
    keydown("KeyC");
    clipboard("copy");
    keyup("MetaLeft");
    expect(fire).toHaveBeenCalledTimes(1);

    // 之后单按 MetaLeft 不应误触发 ["MetaLeft", "KeyC"]
    keydown("MetaLeft");
    keyup("MetaLeft");
    expect(fire).toHaveBeenCalledTimes(1);

    keydown("MetaLeft");
    keydown("KeyC");
    clipboard("copy");
    keyup("MetaLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(2);
  });

  test('["AltLeft", "KeyC"] works cleanly after a ⌘C copy without misfiring on AltLeft alone', () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft", "KeyC"], fire);

    keydown("MetaLeft");
    keydown("KeyC");
    clipboard("copy");
    keyup("MetaLeft");

    // 单独按左 Alt 不应因残留 KeyC 而误触发 ["AltLeft", "KeyC"]
    keydown("AltLeft");
    keyup("AltLeft");
    expect(fire).not.toHaveBeenCalled();

    keydown("AltLeft");
    keydown("KeyC");
    keyup("KeyC");
    keyup("AltLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(1);
  });

  test("non-clipboard Command chord such as ⌘A keeps shortcuts working", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fire);

    pressCommandChordWithoutKeyUp("KeyA");

    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(1);
  });

  test("ignores e.repeat after Meta release so Windows/Linux plain-key holds do not re-stick", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft"], fire);

    keydown("MetaLeft");
    keydown("KeyC");
    keyup("MetaLeft");
    keydown("KeyC", { repeat: true });

    keydown("AltLeft");
    keyup("AltLeft");
    expect(fire).toHaveBeenCalledTimes(1);

    keyup("KeyC");
    keydown("AltLeft");
    keyup("AltLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(2);
  });
});

// 复现 issue #1610：Windows 中文输入法下，普通键的 keyup 可能不到达页面
describe("issue #1610 reproduction", () => {
  const pressAltI = () => {
    keydown("AltLeft");
    keydown("KeyI");
    keyup("KeyI");
    keyup("AltLeft");
  };

  test("chord still fires on every press after letter keys lost their keyup", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft", "KeyI"], fire);

    keydown("KeyO");
    keydown("KeyA");
    pressAltI();
    expect(fire).toHaveBeenCalledTimes(1);

    pressAltI();
    unregister();

    expect(fire).toHaveBeenCalledTimes(2);
  });

  test("single modifier shortcut still fires after a letter key lost its keyup", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["ControlLeft"], fire);

    keydown("KeyO");
    keydown("ControlLeft");
    keyup("ControlLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(1);
  });

  test("a stuck shortcut letter does not misfire on the modifier alone", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft", "KeyI"], fire);

    keydown("KeyI");
    keydown("AltLeft");
    keyup("AltLeft");
    expect(fire).not.toHaveBeenCalled();

    pressAltI();
    unregister();

    expect(fire).toHaveBeenCalledTimes(1);
  });

  test("first press after blur fires even if a key was stuck before", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft", "KeyI"], fire);

    keydown("KeyO");
    window.dispatchEvent(new Event("blur"));
    pressAltI();
    unregister();

    expect(fire).toHaveBeenCalledTimes(1);
  });

  test("a letter released after the modifier went down still counts as interference", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["ShiftLeft"], fire);

    // 快速打字：KeyA 尚未松开就按下 Shift
    keydown("KeyA");
    keydown("ShiftLeft");
    keyup("KeyA");
    keyup("ShiftLeft");
    expect(fire).not.toHaveBeenCalled();

    keydown("ShiftLeft");
    keyup("ShiftLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(1);
  });

  test("pressing the letter before the modifier still fires the chord", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft", "KeyI"], fire);

    keydown("KeyI");
    keydown("AltLeft");
    keyup("KeyI");
    keyup("AltLeft");
    unregister();

    expect(fire).toHaveBeenCalledTimes(1);
  });

  test("another letter pressed inside the chord still blocks it", () => {
    const fire = jest.fn();
    const unregister = shortcutRegister(["AltLeft", "KeyI"], fire);

    keydown("AltLeft");
    keydown("KeyO");
    keydown("KeyI");
    keyup("KeyO");
    keyup("KeyI");
    keyup("AltLeft");
    unregister();

    expect(fire).not.toHaveBeenCalled();
  });
});
