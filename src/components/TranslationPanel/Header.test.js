/**
 * 图钉消歧契约：划词弹窗头部「固定弹窗」按钮独家使用 PushPin/Outlined，
 * 「跟随选中文本」菜单项使用 MyLocation/Outlined。期望值由契约推导
 * （两控件图标在 hideClickAway × followSelection 全部四种组合下互不相同，
 * 且「跟随」开启=实心、关闭=空心），非抄录当前实现。
 */
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import TranslationPanelHeader from "./Header";
import { TRANBOX_FONT_COARSE_TOUCH_TARGET } from "./tranboxTouchTarget";
import {
  PushPinIcon as LucidePushPinIcon,
  PushPinOutlinedIcon as LucidePushPinOutlinedIcon,
  MyLocationIcon as LucideMyLocationIcon,
  MyLocationOutlinedIcon as LucideMyLocationOutlinedIcon,
} from "../icons/lucide";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../hooks/I18n", () => ({ useI18n: () => (key) => key }));
jest.mock("../../hooks/ColorMode", () => ({
  useDarkMode: () => ({ darkMode: "light", toggleDarkMode: jest.fn() }),
}));
jest.mock("../Logo", () => () => null);

// 签名序列化优先取 <g> 子树 outerHTML（容纳同字形不同 fill：Lucide 用
// fill 属性区分 Favorite/FavoriteBorder、PushPin/PushPinOutlined）；
// 无 <g>（MUI 经典裸 path）回落 path d 拼接，path 亦为空时退到子树序列化，
// 使仅含 rect/circle 的合法字形仍能产出可比较且互异的签名。
// 有效性防护两步前置：无 <svg> 直接抛错；<svg> 内无任何可绘制标签（含空 <g>
// 与仅 defs/title 两种"骨架在、字形丢"形态）直接抛错，令图标缺体炸红，
// 而不是靠非空 outerHTML 蒙过数量与互异断言。
const DRAWABLE_SELECTOR =
  "path,circle,line,polyline,polygon,rect,ellipse,image,use";

const iconSignature = (element) => {
  const svg =
    element?.tagName === "svg" ? element : element?.querySelector("svg");
  if (!svg) throw new Error("no svg found in element");
  // 空签名防护的前置半环：outerHTML 对空 <g></g> 同样非空，只判 !sig 无法察觉
  // "骨架在、字形丢"，图标缺体会把数量断言与互异断言一起带成假绿。
  // defs 子树不渲染：可绘制标签须落在 defs 之外（closest 排除 defs 后代），
  // 否则 defs 内骨架会被误判为有效字形。
  const drawable = [...svg.querySelectorAll(DRAWABLE_SELECTOR)].find(
    (el) => !el.closest("defs")
  );
  if (!drawable) {
    throw new Error("icon has no drawable element");
  }
  // 提取侧与防护侧同口径排除 defs：首个可作签名的 g 须在 defs 之外，
  // 否则 defs 内骨架 g 会顶替真实字形 g 返回骨架 outerHTML 假绿。
  const group = [...svg.querySelectorAll("g")].find(
    (el) => !el.closest("defs")
  );
  if (group) return group.outerHTML;
  // 无 <g>（MUI 经典裸 path）保持原 path-d 口径不变；path 缺失或 d 全空时退到
  // 子树序列化，避免"只含 rect/circle 的合法字形"被空串误杀成红（值域见行为契约 #15）。
  // path 腿与 g 腿同口径排除 defs 后代，defs 内骨架 path 不得进入签名。
  const pathD = [...svg.querySelectorAll("path")]
    .filter((el) => !el.closest("defs"))
    .map((path) => path.getAttribute("d"))
    .join("|");
  const sig = pathD || svg.innerHTML;
  return sig;
};

describe("TranslationPanelHeader pin/follow icon exclusivity", () => {
  let host;
  let container;
  let root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    container = document.createElement("div");
    host.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const renderHeader = ({ hideClickAway, followSelection }) => {
    act(() => {
      root.render(
        <TranslationPanelHeader
          hideClickAway={hideClickAway}
          setHideClickAway={() => {}}
          followSelection={followSelection}
          setFollowSelection={() => {}}
        />
      );
    });
    act(() => container.querySelector('button[title="more"]').click());
  };

  test.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    "pin and follow controls never share an icon (hideClickAway=%p, followSelection=%p)",
    (hideClickAway, followSelection) => {
      renderHeader({ hideClickAway, followSelection });

      const pin = container.querySelector('button[title="btn_tip_click_away"]');
      const follow = container.querySelector('[role="menuitemcheckbox"]');
      expect(pin).not.toBeNull();
      expect(follow).not.toBeNull();
      expect(follow.getAttribute("aria-checked")).toBe(String(followSelection));
      // 勾标恒占首位字形位，互异性须比状态字形而非按钮首个 svg。
      const followStatus = follow.querySelector(
        'svg[data-testid^="MyLocation"]'
      );
      expect(followStatus).not.toBeNull();
      expect(iconSignature(followStatus)).not.toBe("");
      expect(iconSignature(pin)).not.toBe("");
      expect(iconSignature(followStatus)).not.toBe(iconSignature(pin));
    }
  );
});

test("adjusts reading size repeatedly without closing the menu and preserves keyboard dismissal", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(22);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    const trigger = host.querySelector('button[title="more"]');
    act(() => trigger.click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');
    act(() =>
      increase.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    );
    act(() => jest.advanceTimersByTime(400));
    expect(host.querySelector("output").textContent).toBe("23px");
    act(() => jest.advanceTimersByTime(150));
    expect(host.querySelector("output").textContent).toBe("24px");
    expect(increase.disabled).toBe(true);
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
    act(() => decrease.focus());
    act(() => {
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click, "pointerId", { value: undefined });
      decrease.dispatchEvent(click);
    });
    expect(host.querySelector("output").textContent).toBe("23px");
    act(() => {
      increase.focus();
      increase.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Home", bubbles: true })
      );
    });
    expect(document.activeElement).toBe(
      host.querySelector('[role="menuitem"]')
    );
    act(() =>
      host
        .querySelector('[role="menu"]')
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        )
    );
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

describe("TranslationPanelHeader renders lucide glyphs", () => {
  let host;
  let container;
  let root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    container = document.createElement("div");
    host.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const renderHeader = ({ hideClickAway, followSelection }) => {
    act(() => {
      root.render(
        <TranslationPanelHeader
          hideClickAway={hideClickAway}
          setHideClickAway={() => {}}
          followSelection={followSelection}
          setFollowSelection={() => {}}
        />
      );
    });
    act(() => container.querySelector('button[title="more"]').click());
  };

  const glyphSignature = (Icon) => {
    const holder = document.createElement("div");
    document.body.appendChild(holder);
    const iconRoot = createRoot(holder);
    act(() => {
      iconRoot.render(<Icon />);
    });
    // React 18 并发 root 的 DOM 提交发生在 act() 退出时，须在回调外查询。
    const signature = iconSignature(holder);
    act(() => iconRoot.unmount());
    holder.remove();
    return signature;
  };

  test.each([false, true])(
    "pin button uses the lucide push_pin glyph pair (hideClickAway=%p)",
    (hideClickAway) => {
      renderHeader({ hideClickAway, followSelection: false });
      const pin = container.querySelector('button[title="btn_tip_click_away"]');
      const expected = hideClickAway
        ? glyphSignature(LucidePushPinOutlinedIcon)
        : glyphSignature(LucidePushPinIcon);
      expect(iconSignature(pin)).toBe(expected);
      // displayName 沿用 MUI 名 → testid 迁移前后稳定（回归锁）。
      expect(pin.querySelector("svg").getAttribute("data-testid")).toBe(
        hideClickAway ? "PushPinOutlinedIcon" : "PushPinIcon"
      );
    }
  );

  test.each([false, true])(
    "follow menu item uses the lucide my_location glyph pair (followSelection=%p)",
    (followSelection) => {
      renderHeader({ hideClickAway: false, followSelection });
      const follow = container.querySelector('[role="menuitemcheckbox"]');
      // 前置勾标（M3 菜单结构规范）占据按钮首个字形位：状态字形按
      // data-testid 定位；勾恒渲染恒占位，选中与否只翻 visibility。
      const statusGlyph = follow.querySelector(
        'svg[data-testid^="MyLocation"]'
      );
      const expected = followSelection
        ? glyphSignature(LucideMyLocationIcon)
        : glyphSignature(LucideMyLocationOutlinedIcon);
      expect(iconSignature(statusGlyph)).toBe(expected);
      expect(statusGlyph.getAttribute("data-testid")).toBe(
        followSelection ? "MyLocationIcon" : "MyLocationOutlinedIcon"
      );
      // 伪下拉对勾已移除：菜单行内不存在 CheckIcon SVG。
      expect(follow.querySelector('svg[data-testid="CheckIcon"]')).toBeNull();
    }
  );

  test("pin and follow glyphs stay mutually distinct across all four combinations", () => {
    // 反自证：pin≠locate、locate≠locate-fixed、PushPin(实心)≠PushPinOutlined(描边)，
    // 四组合的 pin/follow 签名须两两互异。
    const pinSigs = new Set();
    const followSigs = new Set();
    for (const hideClickAway of [false, true]) {
      for (const followSelection of [false, true]) {
        act(() => root.unmount());
        root = createRoot(container);
        renderHeader({ hideClickAway, followSelection });
        const pin = container.querySelector(
          'button[title="btn_tip_click_away"]'
        );
        const follow = container.querySelector('[role="menuitemcheckbox"]');
        expect(pin).not.toBeNull();
        expect(follow).not.toBeNull();
        const pinSig = iconSignature(pin);
        // 勾标常驻按钮首位，互异性取「跟随」状态字形对（MyLocation/Outlined）。
        const followStatus = follow.querySelector(
          'svg[data-testid^="MyLocation"]'
        );
        expect(followStatus).not.toBeNull();
        const followSig = iconSignature(followStatus);
        expect(pinSig).not.toBe(followSig);
        pinSigs.add(pinSig);
        followSigs.add(followSig);
      }
    }
    expect(pinSigs.size).toBe(2);
    expect(followSigs.size).toBe(2);
  });
});

describe("TranslationPanelHeader menu labels are wrapped for ellipsis", () => {
  let host;
  let container;
  let root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    container = document.createElement("div");
    host.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const renderHeader = () => {
    act(() => {
      root.render(
        <TranslationPanelHeader
          hideClickAway={false}
          setHideClickAway={() => {}}
          followSelection={false}
          setFollowSelection={() => {}}
          onOpenSeparateWindow={() => {}}
        />
      );
    });
    act(() => container.querySelector('button[title="more"]').click());
  };

  // 溢出省略样式挂在 .kt-tranbox-header__menu-label 包装类上，裸文本节点
  // 承载不了 ellipsis：两个动作菜单项的标签必须包进该 span。
  test("separate-window menu item wraps its label in the menu-label span", () => {
    renderHeader();
    const item = container.querySelector('[role="menuitem"]');
    expect(item).not.toBeNull();
    expect(item.textContent).toContain("open_separate_window");
    const label = item.querySelector("span.kt-tranbox-header__menu-label");
    expect(label).not.toBeNull();
    expect(label.textContent).toBe("open_separate_window");
  });

  test("dark-mode menu item wraps its label in the menu-label span", () => {
    renderHeader();
    const items = Array.from(
      container.querySelectorAll('button[role="menuitem"]')
    );
    const darkItem = items.find((el) =>
      el.textContent.includes("btn_tip_dark_mode")
    );
    expect(darkItem).not.toBeUndefined();
    const label = darkItem.querySelector("span.kt-tranbox-header__menu-label");
    expect(label).not.toBeNull();
    expect(label.textContent).toBe("btn_tip_dark_mode");
  });
});

describe("iconSignature guard", () => {
  test("a group with no drawable child is not a valid signature", () => {
    // 契约：图标缺体必须炸红。空 <g></g> 的 outerHTML 非空，只判 !sig 会把
    // "有骨架无字形"当作有效签名，令数量断言与互异断言一起假绿。
    const box = document.createElement("div");
    box.innerHTML = '<svg viewBox="0 0 24 24"><g fill="none"></g></svg>';
    expect(() => iconSignature(box.firstChild)).toThrow(
      "icon has no drawable element"
    );
  });

  test("a defs-only svg is not a valid signature", () => {
    const box = document.createElement("div");
    box.innerHTML =
      '<svg viewBox="0 0 24 24"><defs><linearGradient id="x"/></defs></svg>';
    expect(() => iconSignature(box.firstChild)).toThrow(
      "icon has no drawable element"
    );
  });

  test("a drawable element inside defs does not pass the no-glyph guard", () => {
    // defs 子树不渲染：defs 内的 path 不构成有效字形，须与空 defs 同判
    // 炸红（querySelector 会命中 defs 后代，须按 closest("defs") 排除）。
    const box = document.createElement("div");
    box.innerHTML =
      "<svg viewBox=\"0 0 24 24\"><defs><path d='M0 0'/></defs></svg>";
    expect(() => iconSignature(box.firstChild)).toThrow(
      "icon has no drawable element"
    );
  });

  test("a stroked path still yields a signature", () => {
    // 防误伤：合格字形不得被新守卫误杀（否则互异性用例整体塌红）。
    const box = document.createElement("div");
    box.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>';
    expect(iconSignature(box.firstChild)).toContain("M5 12h14");
  });

  test("a defs-only g does not hijack the group signature", () => {
    // 签名提取侧与防护侧同口径排除 defs：svg.querySelector("g") 不区分
    // defs 内外，defs 内骨架 g 会顶替真实字形 g 返回骨架 outerHTML 假绿。
    const box = document.createElement("div");
    box.innerHTML =
      '<svg viewBox="0 0 24 24"><defs><g fill="none"><rect width="2" height="2"/></g></defs><g fill="none"><path d="M5 12h14"/></g></svg>';
    expect(iconSignature(box.firstChild)).toContain("M5 12h14");
    // 仅 defs 内 g（无外层 g）：签名退到 path-d 口径，不得返回骨架 g。
    const defsOnly = document.createElement("div");
    defsOnly.innerHTML =
      '<svg viewBox="0 0 24 24"><defs><g fill="none"><rect width="2" height="2"/></g></defs><path d="M7 9h2"/></svg>';
    expect(iconSignature(defsOnly.firstChild)).toBe("M7 9h2");
  });

  test("a defs-only path does not hijack the path-d signature", () => {
    // path-d 回退腿与 g 提取腿同口径排除 defs：defs 内 path 的 d 不得顶替
    // 真实字形进入签名（g 腿已修，path 腿为同族遗漏）。
    const box = document.createElement("div");
    box.innerHTML =
      '<svg viewBox="0 0 24 24"><defs><path d=\'M0 0L1 1\'/></defs><rect width="3" height="3"/></svg>';
    // 仅 defs 内 path（外部是 rect）：path-d 腿排空后走 innerHTML 兜底，
    // 签名须反映真实字形（rect 在场）；defs 噪音不构成假绿矢量——
    // "骨架在、字形丢"形态已由 drawable 守卫炸红兜住。
    expect(iconSignature(box.firstChild)).toContain("<rect");
    const withPath = document.createElement("div");
    withPath.innerHTML =
      '<svg viewBox="0 0 24 24"><defs><path d=\'M0 0L1 1\'/></defs><path d="M7 9h2"/></svg>';
    expect(iconSignature(withPath.firstChild)).toBe("M7 9h2");
  });

  test("a path-free drawable glyph yields a signature, not an error", () => {
    // 值域第 ③ 类：只有 rect 的合法字形不得因"path-d 为空"被误杀成红。
    const box = document.createElement("div");
    box.innerHTML =
      '<svg viewBox="0 0 24 24"><rect width="10" height="4"/></svg>';
    expect(() => iconSignature(box.firstChild)).not.toThrow();
    expect(iconSignature(box.firstChild)).not.toBe("");
  });

  test("two rects of different geometry do not collapse to one signature", () => {
    // 防签名塌缩：若不同几何产出同一串，"缺体蒙混"就能借相等断言过关。
    const a = document.createElement("div");
    a.innerHTML =
      '<svg viewBox="0 0 24 24"><rect width="10" height="4"/></svg>';
    const b = document.createElement("div");
    b.innerHTML =
      '<svg viewBox="0 0 24 24"><rect width="20" height="4"/></svg>';
    expect(iconSignature(a.firstChild)).not.toBe(iconSignature(b.firstChild));
  });

  test("a group wrapping a rect is still a valid signature", () => {
    const box = document.createElement("div");
    box.innerHTML =
      '<svg viewBox="0 0 24 24"><g fill="none"><rect width="8" height="8"/></g></svg>';
    expect(iconSignature(box.firstChild)).toContain("rect");
  });
});

test("renders the font-size row as a plain action row with a leading icon and a split capsule", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() => {
      root.render(
        <TranslationPanelHeader fontSize={16} onFontSizeChange={() => {}} />
      );
    });
    act(() => host.querySelector('button[title="more"]').click());

    const row = host.querySelector(".kt-tranbox-header__font-size");
    expect(row).not.toBeNull();
    // 行首前置图标与其他菜单行的图标槽同构。
    expect(row.firstElementChild.tagName.toLowerCase()).toBe("svg");

    // 字号胶囊是成组控件：组壳承载组语义，成员承载动作语义。
    const capsule = row.querySelector(".kt-tranbox-header__font-size-capsule");
    expect(capsule).not.toBeNull();
    expect(capsule.getAttribute("role")).toBe("group");
    expect(capsule.getAttribute("aria-label")).toBe("tranbox_font_size");

    // 行尾分体式胶囊：−/数值/＋ 三段一体，DOM 序为 −、output、＋。
    expect(capsule.children).toHaveLength(3);
    expect(capsule.children[1].tagName.toLowerCase()).toBe("output");
    const decrease = capsule.querySelector(
      '[aria-label="tranbox_font_decrease"]'
    );
    const increase = capsule.querySelector(
      '[aria-label="tranbox_font_increase"]'
    );
    expect(decrease).not.toBeNull();
    expect(increase).not.toBeNull();
    expect(capsule.firstElementChild).toBe(decrease);
    expect(capsule.lastElementChild).toBe(increase);
    expect(decrease.getAttribute("role")).toBe("menuitem");
    expect(increase.getAttribute("role")).toBe("menuitem");
    expect(decrease.classList.contains("MuiButtonBase-root")).toBe(true);
    expect(increase.classList.contains("MuiButtonBase-root")).toBe(true);
    expect(decrease.querySelector("svg")).not.toBeNull();
    expect(increase.querySelector("svg")).not.toBeNull();
    expect(capsule.querySelector("output").textContent).toBe("16px");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

test("repeats font size stepping while a capsule button is held and suppresses the trailing click", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');

    // 短点在阈值内抬起：仅 click 一步 16→17。
    act(() => {
      const down = new Event("pointerdown", { bubbles: true, detail: 0 });
      Object.defineProperty(down, "pointerId", { value: 1 });
      increase.dispatchEvent(down);
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      Object.defineProperty(up, "pointerId", { value: 1 });
      increase.dispatchEvent(up);
    });
    act(() => {
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click, "pointerId", {
        get() {
          return this.__pointerId;
        },
      });
      Object.defineProperty(click, "__pointerId", {
        value: 1,
        writable: true,
      });
      increase.dispatchEvent(click);
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(host.querySelector("output").textContent).toBe("17px");

    // 长按越过阈值起振：第一格 17→18，连发 18→19；抬起后连发停止。
    act(() => {
      const down = new Event("pointerdown", { bubbles: true, detail: 0 });
      Object.defineProperty(down, "pointerId", { value: 1 });
      increase.dispatchEvent(down);
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(3);
    act(() => {
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      Object.defineProperty(up, "pointerId", { value: 1 });
      increase.dispatchEvent(up);
    });
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(3);

    // 长按释放后的同指针尾随 click 必须被抑制，不能追加一步。
    act(() => {
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click, "pointerId", {
        get() {
          return this.__pointerId;
        },
      });
      Object.defineProperty(click, "__pointerId", {
        value: 1,
        writable: true,
      });
      increase.dispatchEvent(click);
    });
    expect(onChange).toHaveBeenCalledTimes(3);

    // 抑制标记已被消费后，下一次独立激活正常步进。
    act(() => increase.click());
    expect(onChange).toHaveBeenCalledTimes(4);
    act(() => increase.click());
    expect(onChange).toHaveBeenCalledTimes(5);

    // 到界自停：步进至 24 后长按不再步进。
    act(() => increase.click());
    act(() => increase.click());
    act(() => increase.click());
    act(() => increase.click());
    expect(onChange).toHaveBeenCalledTimes(8);
    expect(increase.disabled).toBe(true);
    act(() => {
      increase.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(8);

    // 到界长按结束（按钮禁用、无尾随 click）后，下一次独立激活仍能步进。
    act(() => decrease.click());
    expect(onChange).toHaveBeenCalledTimes(9);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("a release-generated pointerleave does not add an extra step after a long press", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    const trigger = host.querySelector('button[title="more"]');
    act(() => trigger.click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');

    // 长按越过阈值：首步 16→17，节拍 17→18。
    const pointerDown = new Event("pointerdown", { bubbles: true, detail: 0 });
    Object.assign(pointerDown, {
      pointerId: 11,
      pointerType: "touch",
      button: 0,
      buttons: 1,
    });
    act(() => {
      increase.dispatchEvent(pointerDown);
    });
    act(() => jest.advanceTimersByTime(400));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 触屏释放真实事件序：pointerup → pointerout → click。React 的
    // onPointerLeave 由 pointerout 派生，测试派发真实所属指针的 out。
    act(() => {
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      Object.assign(up, { pointerId: 11, pointerType: "touch" });
      increase.dispatchEvent(up);
      const out = new Event("pointerout", { bubbles: true });
      out.relatedTarget = trigger;
      out.pointerId = 11;
      increase.dispatchEvent(out);
    });
    act(() => {
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click, "pointerId", { value: 11 });
      increase.dispatchEvent(click);
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(host.querySelector("output").textContent).toBe("18px");

    // 标记已被该 click 消费：下一次独立激活恢复单步 18→19。
    act(() => increase.click());
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(host.querySelector("output").textContent).toBe("19px");
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("mouse fallback release handlers are removed when the repeat stops", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  const remove = jest.spyOn(document, "removeEventListener");
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const down = new MouseEvent("mousedown", { bubbles: true, button: 0 });
    Object.defineProperty(down, "buttons", { value: 3 });
    act(() => increase.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    remove.mockClear();
    act(() => {
      const up = new MouseEvent("mouseup", { bubbles: true, button: 0 });
      Object.defineProperty(up, "buttons", { value: 2 });
      increase.dispatchEvent(up);
    });
    expect(remove).toHaveBeenCalledWith("mouseup", expect.any(Function), {
      capture: true,
    });
    expect(remove).toHaveBeenCalledWith("mousemove", expect.any(Function));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    remove.mockRestore();
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("ignores non-primary pointer buttons when starting the font size repeat", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');

    // 中键按下不进入长按会话：越过起振阈值也不步进。
    act(() => {
      const middleDown = new Event("pointerdown", { bubbles: true });
      middleDown.button = 1;
      increase.dispatchEvent(middleDown);
    });
    act(() => jest.advanceTimersByTime(700));
    expect(onChange).not.toHaveBeenCalled();

    // 主键长按仍起振步进；抬起后连发停止（现有行为保持）。
    act(() => {
      increase.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => {
      increase.dispatchEvent(new Event("pointerup", { bubbles: true }));
    });
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("reaches the max during the repeat interval and still steps on the first release-time activation", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(22);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');

    // 400ms 首步 22→23；150ms 首个节拍 23→24 触顶停表。
    act(() => {
      const down = new Event("pointerdown", { bubbles: true, detail: 0 });
      down.pointerId = 1;
      increase.dispatchEvent(down);
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(host.querySelector("output").textContent).toBe("23px");
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(host.querySelector("output").textContent).toBe("24px");
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => {
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      up.pointerId = 1;
      increase.dispatchEvent(up);
    });

    // 释放后的首次独立激活不得被残留抑制标记吞掉；真实浏览器中 Enter 对
    // 聚焦按钮原生合成 click，jsdom 不模拟，按该契约直接派发 click。
    act(() => decrease.focus());
    act(() => {
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click, "pointerId", {
        get() {
          return this.__pointerId;
        },
      });
      Object.defineProperty(click, "__pointerId", {
        value: undefined,
        writable: true,
      });
      decrease.dispatchEvent(click);
    });
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(host.querySelector("output").textContent).toBe("23px");
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("reaches the upper bound and still allows an independent reverse adjustment", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(23);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');

    // 长按首步 23→24 即触顶；在 150ms 下一节拍到来前释放。
    act(() => {
      increase.dispatchEvent(
        new Event("pointerdown", { bubbles: true, detail: 0 })
      );
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => {
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      up.pointerId = undefined;
      increase.dispatchEvent(up);
    });

    // 到顶后反向按钮仍可独立激活，字号回到 23px。
    act(() => decrease.focus());
    act(() => decrease.click());
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(host.querySelector("output").textContent).toBe("23px");
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("moves focus to the other button when a long-press reaches the boundary", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(23);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');

    act(() => increase.focus());
    act(() => {
      increase.dispatchEvent(
        new Event("pointerdown", { bubbles: true, detail: 0 })
      );
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(increase.disabled).toBe(true);
    // 当前按钮禁用后焦点交给另一侧可用按钮，不掉出菜单。
    expect(document.activeElement).toBe(decrease);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("stops the font size repeat when the menu closes while the button is held", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');

    act(() => {
      increase.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    act(() => jest.advanceTimersByTime(400));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 按住期间菜单收起（Escape 路径）：连发立即停止，隐藏菜单不得继续步进。
    act(() => {
      host
        .querySelector(".kt-tranbox-header__menu")
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        );
    });
    act(() => jest.advanceTimersByTime(1000));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(host.querySelector(".kt-tranbox-header__menu")).toBeNull();
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("a foreign pointer's document-level release does not stop another pointer's repeat", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');

    // 指针 1 按住起振：16→17。
    const withPointerId = (type) => {
      const event = new Event(type, { bubbles: true, detail: 0 });
      event.pointerId = 1;
      return event;
    };
    act(() => {
      increase.dispatchEvent(withPointerId("pointerdown"));
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 指针 2 在文档任意处抬起：不得替指针 1 收尾，连发继续 17→18。
    const foreignUp = new Event("pointerup", { bubbles: true, detail: 0 });
    foreignUp.pointerId = 2;
    act(() => {
      document.dispatchEvent(foreignUp);
    });
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 指针 2 的 pointercancel 同样不中止指针 1 的会话：继续 18→19。
    const foreignCancel = new Event("pointercancel", {
      bubbles: true,
      detail: 0,
    });
    foreignCancel.pointerId = 2;
    act(() => {
      document.dispatchEvent(foreignCancel);
    });
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(3);

    // 同指针抬起经 document 到达：验证文档级释放监听真实收尾。
    act(() => {
      document.dispatchEvent(withPointerId("pointerup"));
    });
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(3);
    act(() => {
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click, "pointerId", {
        get() {
          return this.__pointerId;
        },
      });
      Object.defineProperty(click, "__pointerId", { value: 1, writable: true });
      increase.dispatchEvent(click);
    });
    expect(onChange).toHaveBeenCalledTimes(3);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("button-level pointerup, pointerleave, and pointercancel only respond to the owning pointer", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');

    const withPointerId = (type, pointerId) => {
      const event = new Event(type, { bubbles: true, detail: 0 });
      event.pointerId = pointerId;
      return event;
    };

    act(() => {
      increase.dispatchEvent(withPointerId("pointerdown", 1));
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 指针 2 在按钮上抬起/滑离/取消：均不中止指针 1 的连发，17→18。
    // React 18 的 onPointerLeave 由 pointerout 推导（simple event 表不含
    // pointerleave）：滑离段派发 pointerout(pid=2)＋relatedTarget 落在
    // 按钮外，使离开门控路径真实可达。
    const trigger = host.querySelector('button[title="more"]');
    act(() => {
      increase.dispatchEvent(withPointerId("pointerup", 2));
      const foreignOut = withPointerId("pointerout", 2);
      foreignOut.relatedTarget = trigger;
      increase.dispatchEvent(foreignOut);
      increase.dispatchEvent(withPointerId("pointercancel", 2));
    });
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 同指针拖离按钮：只停连发节拍、保留 held 与释放监听（与文档级 pointermove
    // 移出路径同语义）。释放后同指针尾随 click 仍被吞，不追加额外步进（保持 18px）。
    // pointerleave 在 React 18 下不被合成，改派 pointerout(pid=1)＋
    // relatedTarget 落在按钮外以真实触发离开路径。
    act(() => {
      const ownOut = withPointerId("pointerout", 1);
      ownOut.relatedTarget = trigger;
      increase.dispatchEvent(ownOut);
    });
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => {
      increase.dispatchEvent(withPointerId("pointerup", 1));
    });
    act(() => {
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click, "pointerId", {
        get() {
          return this.__pointerId;
        },
      });
      Object.defineProperty(click, "__pointerId", { value: 1, writable: true });
      increase.dispatchEvent(click);
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(host.querySelector("output").textContent).toBe("18px");
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("owning pointercancel fully resets the repeat session", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const withPointerId = (type, pointerId) => {
      const event = new Event(type, { bubbles: true, detail: 0 });
      event.pointerId = pointerId;
      return event;
    };

    // 归属指针长按起振：首步 16→17，节拍 17→18。
    act(() => {
      increase.dispatchEvent(withPointerId("pointerdown", 3));
    });
    act(() => jest.advanceTimersByTime(400));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 归属指针 pointercancel：真实中止，会话彻底重置，后续不再步进。
    act(() => {
      increase.dispatchEvent(withPointerId("pointercancel", 3));
    });
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 会话已重置：下一次独立激活正常单步 18→19。
    act(() => increase.click());
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(host.querySelector("output").textContent).toBe("19px");
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("held suppression is consumed only by the owning pointer's trailing click", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const clickWithPointerId = (button, id, detail) => {
      const click = new MouseEvent("click", { bubbles: true, detail });
      Object.defineProperty(click, "pointerId", {
        get() {
          return this.__pointerId;
        },
      });
      Object.defineProperty(click, "__pointerId", {
        value: id,
        writable: true,
      });
      button.dispatchEvent(click);
    };
    const start = () => {
      const down = new Event("pointerdown", { bubbles: true, detail: 0 });
      down.pointerId = 7;
      increase.dispatchEvent(down);
      act(() => jest.advanceTimersByTime(400));
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      up.pointerId = 7;
      document.dispatchEvent(up);
    };
    start();
    act(() => clickWithPointerId(increase, undefined, 0));
    expect(onChange).toHaveBeenCalledTimes(2);

    start();
    act(() => clickWithPointerId(increase, 8, 1));
    expect(onChange).toHaveBeenCalledTimes(4);
    act(() => clickWithPointerId(increase, 7, 1));
    expect(onChange).toHaveBeenCalledTimes(4);

    start();
    const otherButton = host.querySelector(
      '[aria-label="tranbox_font_decrease"]'
    );
    act(() => clickWithPointerId(otherButton, 7, 1));
    expect(onChange).toHaveBeenCalledTimes(6);

    start();
    const keyboardClick = new MouseEvent("click", { bubbles: true, detail: 0 });
    act(() => increase.dispatchEvent(keyboardClick));
    expect(onChange).toHaveBeenCalledTimes(8);
    act(() => clickWithPointerId(increase, 7, 1));
    expect(onChange).toHaveBeenCalledTimes(8);

    start();
    act(() => clickWithPointerId(increase, 7, 0));
    expect(onChange).toHaveBeenCalledTimes(10);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("mouse primary-bit release stops repeat even when another button stays held", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const mouse = (type, buttons) => {
      const event = new Event(type, { bubbles: true, detail: 0 });
      event.pointerId = 3;
      event.pointerType = "mouse";
      event.buttons = buttons;
      return event;
    };
    act(() => {
      const down = mouse("pointerdown", 1);
      down.button = 0;
      increase.dispatchEvent(down);
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => {
      const move = mouse("pointermove", 2);
      move.button = 2;
      document.dispatchEvent(move);
    });
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("touch pointer leaving the capsule after releasing capture stops repeat on the main path", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest.spyOn(increase, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 100,
      right: 148,
      bottom: 148,
      width: 48,
      height: 48,
    });
    const touchEvent = (type, x, y) => {
      const event = new Event(type, { bubbles: true, detail: 0 });
      event.pointerId = 5;
      event.pointerType = "touch";
      event.clientX = x;
      event.clientY = y;
      return event;
    };

    act(() => increase.dispatchEvent(touchEvent("pointerdown", 124, 124)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    const leave = touchEvent("pointerout", 400, 400);
    leave.relatedTarget = null;
    act(() => increase.dispatchEvent(leave));
    const leaveEnd = touchEvent("pointerleave", 400, 400);
    leaveEnd.relatedTarget = null;
    act(() => increase.dispatchEvent(leaveEnd));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("pen pointer leaving the capsule stops repeat", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest.spyOn(increase, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 100,
      right: 148,
      bottom: 148,
      width: 48,
      height: 48,
    });
    const penEvent = (type, x, y) => {
      const event = new Event(type, { bubbles: true, detail: 0 });
      event.pointerId = 4;
      event.pointerType = "pen";
      event.clientX = x;
      event.clientY = y;
      return event;
    };

    act(() => increase.dispatchEvent(penEvent("pointerdown", 124, 124)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => document.dispatchEvent(penEvent("pointermove", 400, 400)));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("touch pointer moving outside the capsule stops repeat without adding a release step", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const touchEvent = (type, x, y, id) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    event.pointerId = id;
    event.pointerType = "touch";
    event.clientX = x;
    event.clientY = y;
    return event;
  };
  const trailingClick = (button, id) => {
    const click = new MouseEvent("click", { bubbles: true, detail: 1 });
    Object.defineProperty(click, "pointerId", {
      get() {
        return this.__pointerId;
      },
    });
    Object.defineProperty(click, "__pointerId", { value: id, writable: true });
    button.dispatchEvent(click);
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest.spyOn(increase, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 100,
      right: 148,
      bottom: 148,
      width: 48,
      height: 48,
    });

    act(() => increase.dispatchEvent(touchEvent("pointerdown", 124, 124, 1)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => document.dispatchEvent(touchEvent("pointermove", 124, 124, 1)));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    act(() => document.dispatchEvent(touchEvent("pointermove", 400, 400, 1)));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => increase.dispatchEvent(touchEvent("pointerup", 400, 400, 1)));
    act(() => trailingClick(increase, 1));
    expect(onChange).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("a second pointer cannot steal an active font size repeat session", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const pointer = (type, id) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    event.pointerId = id;
    event.pointerType = "touch";
    return event;
  };
  const trailingClick = (button, id) => {
    const click = new MouseEvent("click", { bubbles: true, detail: 1 });
    Object.defineProperty(click, "pointerId", {
      get() {
        return this.__pointerId;
      },
    });
    Object.defineProperty(click, "__pointerId", { value: id, writable: true });
    button.dispatchEvent(click);
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');

    act(() => increase.dispatchEvent(pointer("pointerdown", 1)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 首触点仍按住时，第二触点在另一按钮（decrease）的 pointerdown 不得接管会话。
    act(() => decrease.dispatchEvent(pointer("pointerdown", 2)));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);
    // 第二触点快速抬起不得替首触点收尾；普通尾随 click 仍可单步调整。
    act(() => document.dispatchEvent(pointer("pointerup", 2)));
    act(() => trailingClick(decrease, 2));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(4);

    // 首触点释放后，新触点可正常起振。
    act(() => document.dispatchEvent(pointer("pointerup", 1)));
    act(() => increase.dispatchEvent(pointer("pointerdown", 3)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(5);
    act(() => document.dispatchEvent(pointer("pointerup", 3)));
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("touch hit area follows the current button rect after the menu is repositioned", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const touchEvent = (type, x, y) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    event.pointerId = 9;
    event.pointerType = "touch";
    event.clientX = x;
    event.clientY = y;
    return event;
  };
  let rect = {
    left: 100,
    top: 100,
    right: 148,
    bottom: 148,
    width: 48,
    height: 48,
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest
      .spyOn(increase, "getBoundingClientRect")
      .mockImplementation(() => rect);

    act(() => increase.dispatchEvent(touchEvent("pointerdown", 124, 124)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 菜单重定位：按钮矩形平移 200px，旧缓存与新位置不再重叠。
    rect = {
      left: 300,
      top: 100,
      right: 348,
      bottom: 148,
      width: 48,
      height: 48,
    };
    act(() => window.dispatchEvent(new Event("resize")));

    // 新矩形中心仍在区内：连发必须继续。
    act(() => document.dispatchEvent(touchEvent("pointermove", 324, 124)));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 从新矩形移出：连发必须停止。
    act(() => document.dispatchEvent(touchEvent("pointermove", 600, 600)));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => document.dispatchEvent(touchEvent("pointerup", 600, 600)));
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("invalid current rect falls back to the cached hit area without stopping repeat", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const touchEvent = (type, x, y) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    event.pointerId = 11;
    event.pointerType = "touch";
    event.clientX = x;
    event.clientY = y;
    return event;
  };
  let rect = {
    left: 100,
    top: 100,
    right: 148,
    bottom: 148,
    width: 48,
    height: 48,
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest
      .spyOn(increase, "getBoundingClientRect")
      .mockImplementation(() => rect);

    act(() => increase.dispatchEvent(touchEvent("pointerdown", 124, 124)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 布局重排瞬间零尺寸：应回落 pointerdown 时缓存的矩形，触点仍在缓存内继续连发。
    rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    act(() => window.dispatchEvent(new Event("resize")));
    act(() => document.dispatchEvent(touchEvent("pointermove", 124, 124)));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => document.dispatchEvent(touchEvent("pointerup", 124, 124)));
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("coarse touch pad edge outside the css box keeps the repeat alive", () => {
  jest.useFakeTimers();
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: jest.fn((query) => ({
      matches: query === "(pointer: coarse)",
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })),
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const touchEvent = (type, x, y) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    event.pointerId = 13;
    event.pointerType = "touch";
    event.clientX = x;
    event.clientY = y;
    return event;
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest.spyOn(increase, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 114,
      right: 148,
      bottom: 134,
      width: 48,
      height: 20,
    });

    const rect = increase.getBoundingClientRect();
    expect(124).toBeGreaterThan(rect.left);
    expect(124).toBeLessThan(rect.right);
    expect(145).toBeGreaterThan(rect.bottom);
    expect(145).toBeLessThanOrEqual(
      rect.bottom + TRANBOX_FONT_COARSE_TOUCH_TARGET / 2
    );

    act(() => increase.dispatchEvent(touchEvent("pointerdown", 124, 124)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // CSS 盒外但距中心 (124,124) 为 21px，仍在 48px 扩展垫片内：不得误停。
    act(() => document.dispatchEvent(touchEvent("pointermove", 124, 145)));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 远在垫片之外：必须停表。
    act(() => document.dispatchEvent(touchEvent("pointermove", 400, 400)));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => document.dispatchEvent(touchEvent("pointerup", 400, 400)));
  } finally {
    jest.useRealTimers();
    if (originalMatchMedia) {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    } else {
      delete window.matchMedia;
    }
    act(() => root.unmount());
    host.remove();
  }
});

test("decrease coarse hit pad extends outward from the button box", () => {
  jest.useFakeTimers();
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: jest.fn((query) => ({
      matches: query === "(pointer: coarse)",
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })),
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const touchEvent = (type, x, y) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    event.pointerId = 14;
    event.pointerType = "touch";
    event.clientX = x;
    event.clientY = y;
    return event;
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');
    jest.spyOn(decrease, "getBoundingClientRect").mockReturnValue({
      left: 104,
      top: 104,
      right: 128,
      bottom: 128,
      width: 24,
      height: 24,
    });

    act(() => decrease.dispatchEvent(touchEvent("pointerdown", 116, 116)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 左侧外扩垫片内、右侧按钮边外：同指针仍在 − 的触控区时继续。
    act(() => document.dispatchEvent(touchEvent("pointermove", 88, 116)));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 越过外扩垫片：必须停表。
    act(() => document.dispatchEvent(touchEvent("pointermove", 70, 116)));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => document.dispatchEvent(touchEvent("pointerup", 70, 116)));
  } finally {
    jest.useRealTimers();
    if (originalMatchMedia) {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    } else {
      delete window.matchMedia;
    }
    act(() => root.unmount());
    host.remove();
  }
});

test("mouse hit area stays inside the visible button when coarse pointers are unavailable", () => {
  jest.useFakeTimers();
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: jest.fn(() => ({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })),
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const mouseEvent = (type, x, y) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    Object.assign(event, {
      pointerId: 17,
      pointerType: "mouse",
      clientX: x,
      clientY: y,
    });
    return event;
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest.spyOn(increase, "getBoundingClientRect").mockReturnValue({
      left: 104,
      top: 104,
      right: 128,
      bottom: 128,
      width: 24,
      height: 24,
    });

    act(() => increase.dispatchEvent(mouseEvent("pointerdown", 116, 116)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    act(() => document.dispatchEvent(mouseEvent("pointermove", 116, 116)));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    act(() => document.dispatchEvent(mouseEvent("pointermove", 146, 116)));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => document.dispatchEvent(mouseEvent("pointerup", 146, 116)));
  } finally {
    jest.useRealTimers();
    if (originalMatchMedia) {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    } else {
      delete window.matchMedia;
    }
    act(() => root.unmount());
    host.remove();
  }
});

test("increase coarse hit pad extends outward from the button box", () => {
  jest.useFakeTimers();
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: jest.fn((query) => ({
      matches: query === "(pointer: coarse)",
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })),
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const touchEvent = (type, x, y) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    event.pointerId = 15;
    event.pointerType = "touch";
    event.clientX = x;
    event.clientY = y;
    return event;
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest.spyOn(increase, "getBoundingClientRect").mockReturnValue({
      left: 104,
      top: 104,
      right: 128,
      bottom: 128,
      width: 24,
      height: 24,
    });

    act(() => increase.dispatchEvent(touchEvent("pointerdown", 116, 116)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 右侧外扩垫片内、左侧按钮边内：同指针仍在 + 的触控区时继续。
    act(() => document.dispatchEvent(touchEvent("pointermove", 146, 116)));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 越过外扩垫片：必须停表。
    act(() => document.dispatchEvent(touchEvent("pointermove", 170, 116)));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => document.dispatchEvent(touchEvent("pointerup", 170, 116)));
  } finally {
    jest.useRealTimers();
    if (originalMatchMedia) {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    } else {
      delete window.matchMedia;
    }
    act(() => root.unmount());
    host.remove();
  }
});

test("boundary focus transfer leaves focus untouched when the trigger has lost focus", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(23);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const menuButton = host.querySelector('button[title="more"]');
    act(() => menuButton.focus());

    act(() =>
      increase.dispatchEvent(
        new Event("pointerdown", { bubbles: true, detail: 0 })
      )
    );
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(increase.disabled).toBe(true);
    expect(host.ownerDocument.activeElement).toBe(menuButton);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("boundary focus transfer does not move focus when the button root has no active element", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(23);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const menuButton = host.querySelector('button[title="more"]');
    act(() => menuButton.focus());
    jest
      .spyOn(increase, "getRootNode")
      .mockReturnValue({ activeElement: null });

    act(() =>
      increase.dispatchEvent(
        new Event("pointerdown", { bubbles: true, detail: 0 })
      )
    );
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(increase.disabled).toBe(true);
    expect(host.ownerDocument.activeElement).toBe(menuButton);
  } finally {
    jest.restoreAllMocks();
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("repeat advances once per tick inside one act", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const down = new Event("pointerdown", { bubbles: true, detail: 0 });
    Object.assign(down, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      buttons: 1,
      clientX: 124,
      clientY: 124,
    });
    act(() => increase.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(550));
    expect(onChange.mock.calls.map(([value]) => value)).toEqual([17, 18]);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("pen primary release stops repeat while staying inside the button", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const pen = (type, buttons) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    Object.assign(event, {
      pointerId: 31,
      pointerType: "pen",
      button: 0,
      buttons,
      clientX: 124,
      clientY: 124,
    });
    return event;
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest.spyOn(increase, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 100,
      right: 148,
      bottom: 148,
      width: 48,
      height: 48,
    });
    act(() => increase.dispatchEvent(pen("pointerdown", 1)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => document.dispatchEvent(pen("pointermove", 0)));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("touch capture is released from the element that actually holds it", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const icon = increase.querySelector("svg");
    const iconRelease = jest.fn();
    const buttonRelease = jest.fn();
    Object.defineProperty(icon, "hasPointerCapture", {
      value: jest.fn(() => true),
      configurable: true,
    });
    Object.defineProperty(icon, "releasePointerCapture", {
      value: iconRelease,
      configurable: true,
    });
    Object.defineProperty(increase, "hasPointerCapture", {
      value: jest.fn(() => false),
      configurable: true,
    });
    Object.defineProperty(increase, "releasePointerCapture", {
      value: buttonRelease,
      configurable: true,
    });
    const down = new Event("pointerdown", { bubbles: true, detail: 0 });
    Object.assign(down, {
      pointerId: 21,
      pointerType: "touch",
      button: 0,
      buttons: 1,
      clientX: 124,
      clientY: 124,
    });
    act(() => icon.dispatchEvent(down));
    expect(iconRelease).toHaveBeenCalledWith(21);
    expect(buttonRelease).not.toHaveBeenCalled();
    act(() => {
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      Object.assign(up, { pointerId: 21, pointerType: "touch" });
      document.dispatchEvent(up);
    });
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("chorded mousedown starts a repeat and mouseup ends it", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const down = new MouseEvent("mousedown", { bubbles: true, button: 0 });
    Object.defineProperty(down, "buttons", { value: 3 });
    act(() => increase.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    const foreignPointerUp = new Event("pointerup", {
      bubbles: true,
      detail: 0,
    });
    Object.assign(foreignPointerUp, { pointerId: 99, pointerType: "mouse" });
    act(() => document.dispatchEvent(foreignPointerUp));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);
    const up = new MouseEvent("mouseup", { bubbles: true, button: 0 });
    Object.defineProperty(up, "buttons", { value: 2 });
    act(() => document.dispatchEvent(up));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);
    const click = new MouseEvent("click", { bubbles: true, detail: 1 });
    Object.defineProperty(click, "pointerId", { value: undefined });
    act(() => increase.dispatchEvent(click));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => increase.click());
    expect(onChange).toHaveBeenCalledTimes(3);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("pointerdown followed by primary mousedown does not double-start repeat", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const down = new Event("pointerdown", { bubbles: true, detail: 0 });
    Object.assign(down, {
      pointerId: 51,
      pointerType: "mouse",
      button: 0,
      buttons: 1,
    });
    act(() => increase.dispatchEvent(down));
    const mouseDown = new MouseEvent("mousedown", { bubbles: true, button: 0 });
    Object.defineProperty(mouseDown, "buttons", { value: 1 });
    act(() => increase.dispatchEvent(mouseDown));
    act(() => jest.advanceTimersByTime(550));
    expect(onChange.mock.calls.map(([value]) => value)).toEqual([17, 18]);
    act(() => {
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      Object.assign(up, { pointerId: 51, pointerType: "mouse" });
      document.dispatchEvent(up);
    });
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("external font size updates override the internal repeat baseline", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function HeaderWithSize({ size }) {
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          root.render(<HeaderWithSize size={value} />);
        }}
      />
    );
  }
  try {
    act(() => root.render(<HeaderWithSize size={16} />));
    act(() => host.querySelector('button[title="more"]').click());
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');
    const down = new Event("pointerdown", { bubbles: true, detail: 0 });
    Object.assign(down, {
      pointerId: 61,
      pointerType: "mouse",
      button: 0,
      buttons: 1,
    });
    act(() => decrease.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenLastCalledWith(15);
    act(() => root.render(<HeaderWithSize size={22} />));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenLastCalledWith(21);
    act(() => {
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      Object.assign(up, { pointerId: 61, pointerType: "mouse" });
      document.dispatchEvent(up);
    });
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("fallback long press suppresses a real pointer click with a positive pointerId", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const down = new MouseEvent("mousedown", { bubbles: true, button: 0 });
    Object.defineProperty(down, "buttons", { value: 3 });
    act(() => increase.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    const up = new MouseEvent("mouseup", { bubbles: true, button: 0 });
    Object.defineProperty(up, "buttons", { value: 2 });
    act(() => document.dispatchEvent(up));

    const click = new MouseEvent("click", { bubbles: true, detail: 1 });
    Object.defineProperty(click, "pointerId", { value: 1 });
    Object.defineProperty(click, "pointerType", { value: "mouse" });
    act(() => increase.dispatchEvent(click));
    expect(onChange).toHaveBeenCalledTimes(1);

    act(() => increase.click());
    expect(onChange).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

function clickWithPointerType(button, pointerType, pointerId = 1) {
  const click = new MouseEvent("click", { bubbles: true, detail: 1 });
  Object.defineProperty(click, "pointerId", { value: pointerId });
  Object.defineProperty(click, "pointerType", { value: pointerType });
  button.dispatchEvent(click);
}

test("fallback long press suppresses only a mouse trailing click", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const releaseFallback = () => {
    const up = new MouseEvent("mouseup", { bubbles: true, button: 0 });
    Object.defineProperty(up, "buttons", { value: 2 });
    act(() => document.dispatchEvent(up));
  };
  const startFallback = (button) => {
    const down = new MouseEvent("mousedown", { bubbles: true, button: 0 });
    Object.defineProperty(down, "buttons", { value: 3 });
    act(() => button.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(400));
    releaseFallback();
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');

    startFallback(increase);
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => clickWithPointerType(increase, "touch", 2));
    expect(onChange).toHaveBeenCalledTimes(2);

    startFallback(increase);
    act(() => clickWithPointerType(increase, "pen", 3));
    expect(onChange).toHaveBeenCalledTimes(4);

    startFallback(increase);
    act(() => clickWithPointerType(increase, "mouse", 4));
    expect(onChange).toHaveBeenCalledTimes(5);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("fallback mouse repeat stops only after leaving the button hit area", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const move = (x) => {
    const event = new MouseEvent("mousemove", {
      bubbles: true,
      clientX: x,
      clientY: 116,
    });
    Object.defineProperty(event, "buttons", { value: 3 });
    act(() => document.dispatchEvent(event));
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest.spyOn(increase, "getBoundingClientRect").mockReturnValue({
      left: 104,
      top: 104,
      right: 128,
      bottom: 128,
      width: 24,
      height: 24,
    });
    const down = new MouseEvent("mousedown", { bubbles: true, button: 0 });
    Object.defineProperty(down, "buttons", { value: 3 });
    act(() => increase.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    move(120);
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    move(170);
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);

    const up = new MouseEvent("mouseup", { bubbles: true, button: 0 });
    Object.defineProperty(up, "buttons", { value: 2 });
    act(() => document.dispatchEvent(up));
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("fallback mouse repeat stops when the primary button is released mid-move", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    jest.spyOn(increase, "getBoundingClientRect").mockReturnValue({
      left: 104,
      top: 104,
      right: 128,
      bottom: 128,
      width: 24,
      height: 24,
    });
    const down = new MouseEvent("mousedown", { bubbles: true, button: 0 });
    Object.defineProperty(down, "buttons", { value: 3 });
    act(() => increase.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 主键位清除（buttons=2）但触点仍在按钮内：连发节拍必须停止。
    const move = new MouseEvent("mousemove", {
      bubbles: true,
      clientX: 120,
      clientY: 116,
    });
    Object.defineProperty(move, "buttons", { value: 2 });
    act(() => document.dispatchEvent(move));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("boundary long-press suppresses its trailing click and a later independent press steps", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function HeaderWithSize({ size }) {
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          root.render(<HeaderWithSize size={value} />);
        }}
      />
    );
  }
  try {
    act(() => root.render(<HeaderWithSize size={23} />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');

    // 长按首步 23→24 触顶（按钮随即禁用）。
    const down = new Event("pointerdown", { bubbles: true, detail: 0 });
    Object.assign(down, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      buttons: 1,
    });
    act(() => increase.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(24);

    // 触顶后把父字号调回 23 使 increase 恢复可用（受控外部更新）。
    act(() => root.render(<HeaderWithSize size={23} />));

    // 归属指针释放后，其尾随 click 必须被触顶保留的 held 吞掉：字号仍为 23px。
    act(() => {
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      up.pointerId = 1;
      document.dispatchEvent(up);
    });
    act(() => {
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click, "pointerId", { value: 1 });
      increase.dispatchEvent(click);
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(host.querySelector("output").textContent).toBe("23px");

    // 之后一组全新的独立按压正常步进 23→24。
    act(() => {
      const down2 = new Event("pointerdown", { bubbles: true, detail: 0 });
      Object.assign(down2, {
        pointerId: 2,
        pointerType: "touch",
        button: 0,
        buttons: 1,
      });
      increase.dispatchEvent(down2);
      const up2 = new Event("pointerup", { bubbles: true, detail: 0 });
      up2.pointerId = 2;
      increase.dispatchEvent(up2);
    });
    act(() => {
      const click2 = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click2, "pointerId", { value: 2 });
      increase.dispatchEvent(click2);
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith(24);
    expect(host.querySelector("output").textContent).toBe("24px");
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("moves focus to the increase button when a long-press reaches the minimum", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(13);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');

    act(() => decrease.focus());
    act(() => {
      decrease.dispatchEvent(
        new Event("pointerdown", { bubbles: true, detail: 0 })
      );
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(host.querySelector("output").textContent).toBe("12px");
    expect(decrease.disabled).toBe(true);
    // 触底禁用后焦点交给另一侧可用的 increase，不掉出菜单。
    expect(document.activeElement).toBe(increase);

    // 已到最小值：再一个节拍不再步进。
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("boundary focus transfer uses the button root's active element", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(23);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const decrease = host.querySelector('[aria-label="tranbox_font_decrease"]');
    const menuButton = host.querySelector('button[title="more"]');
    act(() => menuButton.focus());
    // 按钮所在根报告触发按钮为活动元素（shadow 面板内根与文档非同一）：
    // 焦点应据此转移，而非依据 ownerDocument 的活动元素。
    jest
      .spyOn(increase, "getRootNode")
      .mockReturnValue({ activeElement: increase });

    act(() =>
      increase.dispatchEvent(
        new Event("pointerdown", { bubbles: true, detail: 0 })
      )
    );
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(increase.disabled).toBe(true);
    expect(document.activeElement).toBe(decrease);
  } finally {
    jest.restoreAllMocks();
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("font size repeat resets when the control becomes unavailable but survives callback identity changes", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header({ enabled }) {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={
          enabled
            ? (value) => {
                onChange(value);
                setSize(value);
              }
            : undefined
        }
      />
    );
  }
  try {
    act(() => root.render(<Header enabled />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');

    // 长按起振：16→17。
    act(() => {
      const down = new Event("pointerdown", { bubbles: true, detail: 0 });
      down.pointerId = 1;
      increase.dispatchEvent(down);
    });
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 普通重渲染、回调引用变化（仍可用）：不得中断有效长按，节拍继续 17→18。
    act(() => root.render(<Header enabled />));
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 回调由可用变不可用（字号行移除）：重置会话、取消后续步进。
    act(() => root.render(<Header enabled={false} />));
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("a second pointer cannot start a repeat while the owning pointer is paused off the button", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function Header() {
    const [size, setSize] = useState(16);
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          setSize(value);
        }}
      />
    );
  }
  const pointer = (type, id) => {
    const event = new Event(type, { bubbles: true, detail: 0 });
    event.pointerId = id;
    event.pointerType = "touch";
    return event;
  };
  try {
    act(() => root.render(<Header />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');
    const trigger = host.querySelector('button[title="more"]');

    // 归属指针长按起振：16→17。
    act(() => increase.dispatchEvent(pointer("pointerdown", 1)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 归属指针滑离按钮（pointerout）：只停连发节拍，保留会话所有权。
    act(() => {
      const out = pointer("pointerout", 1);
      out.relatedTarget = trigger;
      increase.dispatchEvent(out);
    });
    act(() => jest.advanceTimersByTime(600));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 归属指针仍按住时，第二触点的 pointerdown 不得接管/覆盖该会话。
    act(() => increase.dispatchEvent(pointer("pointerdown", 2)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);

    // 归属指针释放后，新触点方可正常起振：17→18。
    act(() => document.dispatchEvent(pointer("pointerup", 1)));
    act(() => increase.dispatchEvent(pointer("pointerdown", 3)));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(2);
    act(() => document.dispatchEvent(pointer("pointerup", 3)));
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});

test("a repeat that reaches the max on a tick also suppresses its trailing click", () => {
  jest.useFakeTimers();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  function HeaderWithSize({ size }) {
    return (
      <TranslationPanelHeader
        fontSize={size}
        onFontSizeChange={(value) => {
          onChange(value);
          root.render(<HeaderWithSize size={value} />);
        }}
      />
    );
  }
  try {
    act(() => root.render(<HeaderWithSize size={22} />));
    act(() => host.querySelector('button[title="more"]').click());
    const increase = host.querySelector('[aria-label="tranbox_font_increase"]');

    // 400ms 首步 22→23，150ms 节拍 23→24：到界发生在连发中途。
    const down = new Event("pointerdown", { bubbles: true, detail: 0 });
    Object.assign(down, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      buttons: 1,
    });
    act(() => increase.dispatchEvent(down));
    act(() => jest.advanceTimersByTime(400));
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => jest.advanceTimersByTime(150));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 到界后把父字号调回 22 使 increase 恢复可用（受控外部更新）。
    act(() => root.render(<HeaderWithSize size={22} />));

    // 归属指针释放：按钮收尾路径（pointerup 上的 stopPropagation 阻断冒泡，
    // 文档级 release 路径由既有测试单独覆盖）。
    act(() => {
      const up = new Event("pointerup", { bubbles: true, detail: 0 });
      up.pointerId = 1;
      increase.dispatchEvent(up);
    });
    // 节拍触界保留的 held 必须吞掉同归属指针的尾随 click：字号仍 22px。
    act(() => {
      const click = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click, "pointerId", { value: 1 });
      increase.dispatchEvent(click);
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(host.querySelector("output").textContent).toBe("22px");

    // 之后一组全新的独立按压正常步进 22→23。
    act(() => {
      const down2 = new Event("pointerdown", { bubbles: true, detail: 0 });
      Object.assign(down2, {
        pointerId: 2,
        pointerType: "touch",
        button: 0,
        buttons: 1,
      });
      increase.dispatchEvent(down2);
      const up2 = new Event("pointerup", { bubbles: true, detail: 0 });
      up2.pointerId = 2;
      increase.dispatchEvent(up2);
    });
    act(() => {
      const click2 = new MouseEvent("click", { bubbles: true, detail: 1 });
      Object.defineProperty(click2, "pointerId", { value: 2 });
      increase.dispatchEvent(click2);
    });
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(host.querySelector("output").textContent).toBe("23px");
  } finally {
    jest.useRealTimers();
    act(() => root.unmount());
    host.remove();
  }
});
