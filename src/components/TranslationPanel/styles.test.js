import { readFileSync } from "fs";
import path from "path";
import { TRANSLATION_PANEL_STYLES } from "./styles";
import { TRANBOX_FONT_COARSE_TOUCH_TARGET } from "./tranboxTouchTarget";

const STYLES_SOURCE = readFileSync(path.join(__dirname, "styles.js"), "utf8");

// 选中/按下/hover 态统一走 secondary-container 族令牌。
describe("TranslationPanel pressed/checked states use the secondary-container tokens", () => {
  // 嵌套感知提取：@media/@container 块只收内层独立规则，外层前缀不与
  // 内层规则拼接，状态选择器规则不因嵌套结构调整而漏检。
  const extractCssRules = (css) => {
    const rules = [];
    for (const m of css.matchAll(
      /([^{}]+)\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g
    )) {
      if (m[1].trim().startsWith("@")) {
        for (const inner of m[2].matchAll(/[^{}]+\{[^{}]*\}/g)) {
          rules.push(inner[0].trim());
        }
      } else {
        rules.push(`${m[1].trim()} { ${m[2].trim()} }`);
      }
    }
    return rules;
  };
  const stateRules = extractCssRules(TRANSLATION_PANEL_STYLES).filter((rule) =>
    /aria-pressed="true"|aria-checked="true"|button:hover/.test(rule)
  );
  // 伪下拉对勾已移除：__menu-check 规则不再存在，stateRules 无需额外过滤。

  test("menu styles no longer contain any __menu-check rules", () => {
    const glyphRules = TRANSLATION_PANEL_STYLES.split("\n").filter(
      (line) => line.includes("{") && line.includes("__menu-check")
    );
    expect(glyphRules.length).toBe(0);
  });

  test("state rules consume the secondary-container tokens", () => {
    // aria-pressed="true"（按压图标钮）走 secc 族；aria-checked="true" 菜单行
    // 持久零底色（状态由成对图标承载）；hover 走 State Layer 叠色。
    const seccRules = stateRules.filter((rule) =>
      /aria-pressed="true"/.test(rule)
    );
    // 空集会让下方遍历空转：按压态规则被整体删除时必须在此失败。
    expect(seccRules.length).toBeGreaterThan(0);
    for (const rule of seccRules) {
      expect(rule).toContain("var(--kt-secc)");
      expect(rule).toContain("var(--kt-onsecc)");
    }
    const checkedRules = stateRules.filter((rule) =>
      /aria-checked="true"/.test(rule)
    );
    expect(checkedRules).toHaveLength(1);
    expect(checkedRules[0]).toContain("background: transparent");
    expect(checkedRules[0]).not.toContain("--kt-secc");
    // hover 规则走 State Layer 叠色（color-mix currentColor 8%）。
    const hoverRules = stateRules.filter((rule) => /button:hover/.test(rule));
    for (const rule of hoverRules) {
      expect(rule).toContain(
        "color-mix(in srgb, currentColor 8%, transparent)"
      );
    }
  });

  test("state rules no longer consume the primary tokens for selected states", () => {
    for (const rule of stateRules) {
      expect(rule).not.toContain("--kt-pri");
      expect(rule).not.toContain("--kt-onpri");
    }
  });
});

// 菜单结构规范对齐的静态契约（容器 4dp/8px 0/边框；条目 48px/0 16px/无圆角；前置勾标）。
describe("tranbox header menu follows the M3 structural spec", () => {
  const menuRule = TRANSLATION_PANEL_STYLES.match(
    /\.kt-tranbox-header__menu\s*\{([^}]*)\}/
  )?.[1];
  const buttonRule = TRANSLATION_PANEL_STYLES.match(
    /\.kt-tranbox-header__menu button\s*\{([^}]*)\}/
  )?.[1];

  test("menu container uses the 4dp corner with 8px vertical padding and a hairline border", () => {
    expect(menuRule).toContain("border-radius: 4px");
    expect(menuRule).toContain("padding: 8px 0");
    expect(menuRule).toContain("border: 1px solid var(--kt-linev)");
  });

  test("menu buttons are 48px tall with 16px inline padding and no corner radius", () => {
    expect(buttonRule).toContain("min-height: 48px");
    expect(buttonRule).toContain("padding: 0 16px");
    expect(buttonRule).not.toContain("border-radius");
    // 菜单行内间距统一 12dp 几何口径。
    expect(buttonRule).toContain("gap: 12px");
  });

  test("font-size capsule is visible and compact in the idle state", () => {
    const styles = TRANSLATION_PANEL_STYLES;
    const capsuleRule = styles.match(
      /\.kt-tranbox-header__font-size-capsule\s*\{([^}]*)\}/
    )?.[1];
    const capsuleButtonRule = styles.match(
      /\.kt-tranbox-header__font-size-capsule button\s*\{([^}]*)\}/
    )?.[1];
    expect(capsuleRule).toBeDefined();
    expect(capsuleButtonRule).toBeDefined();

    // 组壳承载静止态表面与描边；状态反馈只作用于成员按钮，
    // 成员可见尺寸为 24×24。
    expect(capsuleRule).toContain("gap: 2px");
    expect(capsuleRule).toContain("min-height: 24px");
    expect(capsuleRule).toContain("border-radius: 9999px");
    expect(capsuleRule).toContain("border: 1px solid var(--kt-linev)");
    expect(capsuleRule).toContain("background: var(--kt-sf1)");
    expect(capsuleRule).not.toMatch(/outline|box-shadow|:hover|:active|:focus/);

    const valueOf = (rule, key) =>
      rule.match(new RegExp(`(?:^|;)\\s*${key}:\\s*([^;]+);`))?.[1];
    expect(valueOf(capsuleButtonRule, "position")).toBe("relative");
    expect(valueOf(capsuleButtonRule, "width")).toBe("24px");
    expect(valueOf(capsuleButtonRule, "height")).toBe("24px");
    expect(valueOf(capsuleButtonRule, "min-width")).toBe("24px");
    expect(valueOf(capsuleButtonRule, "min-height")).toBe("24px");
    expect(valueOf(capsuleButtonRule, "padding")).toBe("0");

    expect(styles).toContain(
      ".kt-tranbox-header__font-size-capsule button:first-child { border-radius: 9999px 4px 4px 9999px; }"
    );
    expect(styles).toContain(
      ".kt-tranbox-header__font-size-capsule button:last-child { border-radius: 4px 9999px 9999px 4px; }"
    );
    expect(styles).toContain(
      ".kt-tranbox-header__font-size-capsule button:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--kt-pri); }"
    );
    const capsuleForcedFocus = styles.match(
      /@media \(forced-colors: active\) \{\s*\.kt-tranbox-header__font-size-capsule button:focus-visible\s*\{([^}]*)\}/
    )?.[1];
    expect(capsuleForcedFocus).toBeDefined();
    expect(capsuleForcedFocus).toContain("outline: 2px solid CanvasText");
    expect(capsuleForcedFocus).toContain("outline-offset: -2px");
    expect(capsuleForcedFocus).toContain("box-shadow: none");
    const capsuleForcedIndex = styles.indexOf(
      "@media (forced-colors: active) {\n  .kt-tranbox-header__font-size-capsule button:focus-visible"
    );
    const capsulePlainIndex = styles.indexOf(
      ".kt-tranbox-header__font-size-capsule button:focus-visible { outline: none"
    );
    expect(capsuleForcedIndex).toBeGreaterThan(capsulePlainIndex);
    expect(styles).not.toContain(
      ".kt-tranbox-header__font-size-capsule button:focus-visible { outline: 2px solid; outline-offset: -2px; box-shadow: none; }\n.kt-tranbox-header__font-size-capsule button:first-child"
    );
    expect(styles).not.toMatch(
      /\.kt-tranbox-header__font-size-capsule button:last-child \{[^}]*border-left: 1px solid var\(--kt-linev\);[^}]*\}/
    );
  });

  test("menu check glyph rules have been removed (fake dropdown check eliminated)", () => {
    expect(TRANSLATION_PANEL_STYLES).not.toContain("__menu-check");
  });

  test("coarse touch pad follows m3 pointer coarse contract", () => {
    expect(STYLES_SOURCE).toContain(
      'import { TRANBOX_FONT_COARSE_TOUCH_TARGET } from "./tranboxTouchTarget";'
    );
    expect(STYLES_SOURCE).toContain(
      "min-width: ${TRANBOX_FONT_COARSE_TOUCH_TARGET}px"
    );
    expect(STYLES_SOURCE).toContain(
      "min-height: ${TRANBOX_FONT_COARSE_TOUCH_TARGET}px"
    );
    expect(TRANSLATION_PANEL_STYLES).toContain("@media (pointer: coarse)");
    expect(TRANSLATION_PANEL_STYLES).not.toContain(
      "@media (any-pointer: coarse)"
    );
    const coarseRule = TRANSLATION_PANEL_STYLES.match(
      /@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/
    )?.[1];
    expect(coarseRule).toBeDefined();
    expect(coarseRule).toContain(
      `min-width: ${TRANBOX_FONT_COARSE_TOUCH_TARGET}px`
    );
    expect(coarseRule).toContain(
      `min-height: ${TRANBOX_FONT_COARSE_TOUCH_TARGET}px`
    );
    expect(coarseRule).toContain("width: 100%");
    expect(coarseRule).toContain("height: 100%");
    expect(coarseRule).toContain("border-radius: inherit");
    expect(coarseRule).toContain("pointer-events: auto");
    expect(coarseRule).toContain("z-index: 0");
    expect(coarseRule).toContain(
      ".kt-tranbox-header__font-size-capsule button:first-child::after { left: auto; right: 0; transform: translate(0, -50%); }"
    );
    expect(coarseRule).toContain(
      ".kt-tranbox-header__font-size-capsule button:last-child::after { left: 0; right: auto; transform: translate(0, -50%); }"
    );
    expect(TRANSLATION_PANEL_STYLES).toMatch(
      /\.kt-tranbox-header__font-size \{[^}]*padding: 0 24px 0 16px;[^}]*\}/
    );
    expect(TRANSLATION_PANEL_STYLES).not.toContain(
      `.kt-tranbox-header__font-size-capsule button { width: ${TRANBOX_FONT_COARSE_TOUCH_TARGET}px; }`
    );
  });
});

describe("disabled font-size capsule buttons have no hover background", () => {
  const styles = TRANSLATION_PANEL_STYLES;

  test("generic menu hover excludes disabled buttons", () => {
    expect(styles).toContain(
      ".kt-tranbox-header__menu button:not(:disabled):hover"
    );
    expect(styles).not.toMatch(/\.kt-tranbox-header__menu button:hover/);
  });

  test("capsule hover keeps enabled feedback and a disabled fallback", () => {
    expect(styles).toContain(
      ".kt-tranbox-header__menu .kt-tranbox-header__font-size-capsule button:not(:disabled):hover"
    );
    expect(styles).toContain(
      ".kt-tranbox-header__menu .kt-tranbox-header__font-size-capsule button:disabled:hover { background: transparent; }"
    );
  });
});
