import { SELECTION_STYLES } from "./styles";
import { TRANSLATION_PANEL_STYLES } from "../../components/TranslationPanel/styles";
import { TRANBOX_FONT_COARSE_TOUCH_TARGET } from "../../components/TranslationPanel/tranboxTouchTarget";
import { getCssAtRuleBodies } from "../../styles/testUtils";

describe("selection Material 3 shapes", () => {
  test("bounds the overflow menu and keeps its items scrollable in short viewports", () => {
    const menuRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__menu\s*\{([^}]*)\}/
    )?.[1];
    const itemRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__menu button\s*\{([^}]*)\}/
    )?.[1];
    expect(menuRule).toContain("box-sizing: border-box");
    expect(menuRule).toContain("max-width: calc(100vw - 16px)");
    expect(menuRule).toContain("max-height: calc(100vh - 16px)");
    expect(menuRule).toContain("overflow-y: auto");
    expect(itemRule).toContain("flex-shrink: 0");
  });

  // 非 Windows 默认环境不变式：标题栏拖拽图标 cursor 仍为裸 move 关键字，
  // 与改动前逐字一致（改动前后都应通过）。
  test("keeps the plain move keyword cursor for the header drag glyph by default", () => {
    const dragRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__drag\s*\{([^}]*)\}/
    )?.[1];
    expect(dragRule).toContain("cursor: move");
  });

  // TRANSLATION_PANEL_STYLES 在模块加载期定型（平台不会在会话中途改变，
  // 模块加载期求值属可接受），Windows 分支须经 jest.isolateModules 先行
  // mock navigator 再重新求值模块后断言拖拽图标携带位图光标（同根因：
  // Windows Chromium 单色光标反白缺陷）。
  test("uses the shared bitmap cursor for the header drag glyph on Windows Chromium", () => {
    jest.isolateModules(() => {
      Object.defineProperty(window.navigator, "userAgentData", {
        configurable: true,
        value: { platform: "Windows" },
      });
      try {
        const {
          TRANSLATION_PANEL_STYLES: winStyles,
        } = require("../../components/TranslationPanel/styles");
        const dragRule = winStyles.match(
          /\.kt-tranbox-header__drag\s*\{([^}]*)\}/
        )?.[1];
        expect(dragRule).toContain("cursor: url(data:image/png;base64,");
        expect(dragRule).toContain(") 16 16, move");
      } finally {
        delete window.navigator.userAgentData;
      }
    });
  });

  test("uses restrained surface and menu radii", () => {
    expect(TRANSLATION_PANEL_STYLES).toMatch(
      /\.kt-translation-panel\s*\{[^}]*border-radius:\s*16px !important;/
    );
    expect(TRANSLATION_PANEL_STYLES).toMatch(
      /\.kt-tranbox-header__menu\s*\{[^}]*border-radius:\s*4px;/
    );
    expect(TRANSLATION_PANEL_STYLES).toMatch(
      /\.kt-tranbox-header__menu\s*\{[^}]*padding:\s*8px 0;/
    );
    const menuButtonRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__menu button\s*\{([^}]*)\}/
    )?.[1];
    expect(menuButtonRule).toContain("min-height: 48px");
    expect(menuButtonRule).toContain("padding: 0 16px");
    expect(menuButtonRule).not.toContain("border-radius");
    expect(TRANSLATION_PANEL_STYLES).toMatch(
      /\.kt-tranbox-header \.MuiIconButton-root\[aria-pressed="true"\]:hover\s*\{[^}]*var\(--kt-onsecc\) 8%/
    );
    expect(TRANSLATION_PANEL_STYLES).toMatch(
      /\.kt-tranbox-header \.MuiIconButton-root\[aria-pressed="true"\]:focus-visible,[\s\S]*?\[aria-pressed="true"\]:active\s*\{[^}]*var\(--kt-onsecc\) 10%/
    );
    expect(TRANSLATION_PANEL_STYLES).not.toContain(
      ".KT-draggable-container .MuiStack-root { gap: 12px; }"
    );
    const hoverBodies = getCssAtRuleBodies(
      TRANSLATION_PANEL_STYLES,
      "@media (hover: hover)"
    );
    expect(
      hoverBodies.some((body) =>
        /\.kt-tranbox-header__menu button:not\(:disabled\):hover/.test(body)
      )
    ).toBe(true);
  });

  test("keeps the small translation FAB shape stable on hover", () => {
    const baseRule = SELECTION_STYLES.match(/\.KT-tranbtn\s*\{([^}]*)\}/)?.[1];
    const hoverRule = SELECTION_STYLES.match(
      /\.KT-tranbtn:hover\s*\{([^}]*)\}/
    )?.[1];
    const activeRule = SELECTION_STYLES.match(
      /\.KT-tranbtn:active\s*\{([^}]*)\}/
    )?.[1];

    expect(baseRule).toContain(
      "border-radius: calc(var(--kt-tranbtn-size, 32px) * .16)"
    );
    expect(baseRule).toContain("width: var(--kt-tranbtn-size, 32px)");
    expect(baseRule).toContain("height: var(--kt-tranbtn-size, 32px)");
    expect(baseRule).toContain("border: 0");
    expect(baseRule).toContain("color: var(--kt-onpric)");
    expect(baseRule).not.toContain("animation:");
    expect(baseRule).not.toMatch(/transition:[^;]*border-radius/);
    expect(SELECTION_STYLES).toMatch(
      /@media\s*\(hover:\s*hover\)\s*\{\s*\.KT-tranbtn:hover/
    );
    expect(baseRule).toContain("background: transparent");
    expect(baseRule).toContain("box-shadow: none");
    expect(hoverRule).not.toContain("background:");
    expect(activeRule).not.toContain("background:");
    expect(hoverRule).not.toContain("border-radius");
    expect(activeRule).toContain("transform: scale(.94)");
    expect(baseRule).toContain("opacity: var(--kt-tranbtn-opacity, 1)");
    expect(hoverRule).toContain("opacity: 1");
    expect(SELECTION_STYLES).toMatch(/\.KT-tranbtn:focus\s*\{[^}]*opacity: 1/);
  });

  test("keeps a complete keyboard focus fallback", () => {
    const fallbackRule = SELECTION_STYLES.match(
      /\.KT-tranbtn:focus\s*\{([^}]*)\}/
    )?.[1];
    const visibleRule = SELECTION_STYLES.match(
      /\.KT-tranbtn:focus-visible\s*\{([^}]*)\}/
    )?.[1];

    expect(fallbackRule).toContain("outline: 2px solid var(--kt-pri)");
    expect(fallbackRule).toContain("outline-offset: 2px");
    expect(SELECTION_STYLES).toContain("@supports selector(:focus-visible)");
    expect(SELECTION_STYLES).toMatch(
      /@supports selector\(:focus-visible\)\s*\{[\s\S]*?\.KT-tranbtn:focus\s*\{[^}]*outline:\s*none;/
    );
    expect(visibleRule).toContain("outline: 2px solid var(--kt-pri)");
    expect(visibleRule).toContain("outline-offset: 2px");
  });

  test("keeps the font-size row on the menu row baseline and styles the split capsule", () => {
    const valueOf = (rule, key) =>
      rule.match(new RegExp(`(?:^|;)\\s*${key}:\\s*([^;]+);`))?.[1];
    const itemRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__menu button\s*\{([^}]*)\}/
    )?.[1];
    const rowRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__font-size\s*\{([^}]*)\}/
    )?.[1];
    const capsuleRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__font-size-capsule\s*\{([^}]*)\}/
    )?.[1];
    const capsuleButtonRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__font-size-capsule button\s*\{([^}]*)\}/
    )?.[1];
    const capsuleIconRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__font-size-capsule button svg\s*\{([^}]*)\}/
    )?.[1];
    const capsuleDividerRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__font-size-capsule button:last-child\s*\{([^}]*)\}/
    )?.[1];
    const capsuleOutputRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__font-size-capsule output\s*\{([^}]*)\}/
    )?.[1];
    const capsuleDisabledRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__menu \.kt-tranbox-header__font-size-capsule button:disabled\s*\{([^}]*)\}/
    )?.[1];
    const capsuleActiveRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__menu \.kt-tranbox-header__font-size-capsule button:not\(:disabled\):active\s*\{([^}]*)\}/
    )?.[1];

    // 行几何与 menu 行基线逐值同步：行高/字号/间距不脱离兄弟行的演进
    // 口径（行容器为 div，无法字面继承 button 规则，以逐值相等锁钉住）。
    expect(valueOf(rowRule, "min-height")).toBeDefined();
    expect(valueOf(itemRule, "min-height")).toBeDefined();
    expect(valueOf(rowRule, "min-height")).toBe(
      valueOf(itemRule, "min-height")
    );
    expect(valueOf(rowRule, "font-size")).toBeDefined();
    expect(valueOf(itemRule, "font-size")).toBeDefined();
    expect(valueOf(rowRule, "font-size")).toBe(valueOf(itemRule, "font-size"));
    expect(valueOf(rowRule, "gap")).toBeDefined();
    expect(valueOf(itemRule, "gap")).toBeDefined();
    expect(valueOf(rowRule, "gap")).toBe(valueOf(itemRule, "gap"));
    // 外扩触控垫片需要右侧留白承接，避免被菜单横向裁剪。
    expect(rowRule).toContain("padding: 0 24px 0 16px");

    // 垫片自按钮左缘铺满 48px，向右外扩量必须由行右内距承接；
    // 菜单容器 overflow-x: hidden，外扩越界即被裁切、有效触控目标缩水。
    const rowPaddingParts = valueOf(rowRule, "padding").trim().split(/\s+/);
    const rowPaddingRight =
      rowPaddingParts.length >= 4 ? rowPaddingParts[1] : rowPaddingParts[0];
    const padOverhang =
      TRANBOX_FONT_COARSE_TOUCH_TARGET -
      parseFloat(valueOf(capsuleButtonRule, "width"));
    expect(parseFloat(rowPaddingRight)).toBeGreaterThanOrEqual(padOverhang);

    // 胶囊容器提供静止态可见表面与描边；组壳不承担状态反馈。
    expect(capsuleRule).toContain("border: 1px solid var(--kt-linev)");
    expect(capsuleRule).toContain("background: var(--kt-sf1)");
    expect(capsuleRule).toContain("gap: 2px");
    expect(capsuleRule).toContain("min-height: 24px");
    expect(capsuleRule).toContain("border-radius: 9999px");
    expect(capsuleRule).not.toMatch(/outline|box-shadow|:hover|:active|:focus/);

    // −/＋ 钮：可见尺寸收为 24×24，触控垫片仍由 48px 常量扩展。
    expect(valueOf(capsuleButtonRule, "width")).toBe("24px");
    expect(valueOf(capsuleButtonRule, "height")).toBe("24px");
    expect(valueOf(capsuleButtonRule, "min-width")).toBe("24px");
    expect(valueOf(capsuleButtonRule, "min-height")).toBe("24px");
    expect(valueOf(capsuleButtonRule, "padding")).toBe("0");
    expect(valueOf(capsuleButtonRule, "position")).toBe("relative");
    expect(capsuleIconRule).toContain("width: 16px");
    expect(capsuleIconRule).toContain("height: 16px");

    // 分体式中缝由 gap: 2px 与内侧 4px 圆角表达，不使用 border-left。
    expect(capsuleDividerRule).toContain(
      "border-radius: 4px 9999px 9999px 4px"
    );
    expect(capsuleDividerRule).not.toContain("border-left");

    // 数值视觉隐藏、保留 aria-live 读屏播报：界面只给调节反馈，不展示像素值。
    expect(capsuleOutputRule).toContain("position: absolute");
    expect(capsuleOutputRule).toContain("width: 1px");
    expect(capsuleOutputRule).toContain("clip-path: inset(50%)");
    expect(valueOf(capsuleOutputRule, "min-width")).toBeUndefined();

    // 到界禁用＝M3 disabled content 口径（38% 不透明度）。
    expect(capsuleDisabledRule).toContain("opacity: .38");

    // hover/active 走 State Layer 且以 :not(:disabled) 守卫，禁用态不吃
    // 反馈层；胶囊作用域内不得被 menu 行实底 hover 击穿、不得自绘焦点环。
    const hoverBodies = getCssAtRuleBodies(
      TRANSLATION_PANEL_STYLES,
      "@media (hover: hover)"
    );
    const capsuleHover = hoverBodies.find((body) =>
      /\.kt-tranbox-header__menu \.kt-tranbox-header__font-size-capsule button:not\(:disabled\):hover/.test(
        body
      )
    );
    expect(capsuleHover).toBeDefined();
    expect(capsuleHover).toContain(
      "color-mix(in srgb, currentColor 8%, transparent)"
    );
    expect(capsuleHover).not.toContain("var(--kt-pric)");
    expect(capsuleActiveRule).toContain(
      "color-mix(in srgb, currentColor 12%, transparent)"
    );
    const capsuleRules = [
      rowRule,
      capsuleRule,
      capsuleButtonRule,
      capsuleIconRule,
      capsuleDividerRule,
      capsuleOutputRule,
      capsuleDisabledRule,
      capsuleHover,
      capsuleActiveRule,
    ].join("\n");
    expect(capsuleRules).not.toContain(".Mui-focusVisible");
    expect(capsuleRules).not.toContain("box-shadow");
    expect(capsuleRules).not.toContain("outline");
    const capsuleFocusRule = TRANSLATION_PANEL_STYLES.match(
      /\.kt-tranbox-header__font-size-capsule button:focus-visible\s*\{([^}]*)\}/
    )?.[1];
    expect(capsuleFocusRule).toBeDefined();
    expect(capsuleFocusRule).toContain("outline: none");
    expect(capsuleFocusRule).toContain(
      "box-shadow: inset 0 0 0 2px var(--kt-pri)"
    );
    expect(capsuleFocusRule).not.toContain("outline: 2px solid");
    const capsuleForcedFocus = TRANSLATION_PANEL_STYLES.match(
      /@media \(forced-colors: active\) \{\s*\.kt-tranbox-header__font-size-capsule button:focus-visible\s*\{([^}]*)\}/
    )?.[1];
    expect(capsuleForcedFocus).toBeDefined();
    expect(capsuleForcedFocus).toContain("outline: 2px solid CanvasText");
    expect(capsuleForcedFocus).toContain("outline-offset: -2px");
    expect(capsuleForcedFocus).toContain("box-shadow: none");

    // 粗指针下只扩展 48px 触控垫片，可见按钮几何保持 compact 尺寸。
    const coarseBodies = getCssAtRuleBodies(
      TRANSLATION_PANEL_STYLES,
      "@media (pointer: coarse)"
    );
    const touchPad = coarseBodies.find((body) =>
      /\.kt-tranbox-header__font-size-capsule button::after/.test(body)
    );
    expect(touchPad).toBeDefined();
    expect(touchPad).toContain(
      `min-width: ${TRANBOX_FONT_COARSE_TOUCH_TARGET}px`
    );
    expect(touchPad).toContain(
      `min-height: ${TRANBOX_FONT_COARSE_TOUCH_TARGET}px`
    );
    expect(touchPad).toContain("width: 100%");
    expect(touchPad).toContain("height: 100%");
    expect(touchPad).toContain("border-radius: inherit");
    expect(touchPad).toContain("pointer-events: auto");
    expect(touchPad).toContain("z-index: 0");
    expect(touchPad).toContain(
      ".kt-tranbox-header__font-size-capsule button:first-child::after { left: auto; right: 0; transform: translate(0, -50%); }"
    );
    expect(touchPad).toContain(
      ".kt-tranbox-header__font-size-capsule button:last-child::after { left: 0; right: auto; transform: translate(0, -50%); }"
    );
    expect(touchPad).not.toContain("width: 48px; height: 48px");
  });
});
