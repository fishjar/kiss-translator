import { ACTION_STYLES } from "./styles";
import { getCssAtRuleBodies } from "../../styles/testUtils";

describe("content FAB Material 3 shape", () => {
  test("uses regular FAB geometry without morphing between states", () => {
    const baseRule = ACTION_STYLES.match(
      /\.kt-content-fab\.MuiFab-root\s*\{([^}]*)\}/
    )?.[1];
    const hoverRule = ACTION_STYLES.match(
      /\.kt-content-fab\.MuiFab-root:hover\s*\{([^}]*)\}/
    )?.[1];
    const activeStateRule = ACTION_STYLES.match(
      /\.kt-content-fab\.MuiFab-root:focus-visible,[\s\S]*?\.kt-content-fab\.MuiFab-root:active\s*\{([^}]*)\}/
    )?.[1];

    expect(baseRule).toContain("width: var(--kt-fab-size, 56px)");
    expect(baseRule).toContain("height: var(--kt-fab-size, 56px)");
    expect(baseRule).toContain("min-width: var(--kt-fab-size, 56px)");
    expect(baseRule).toContain("min-height: var(--kt-fab-size, 56px)");
    expect(baseRule).toContain("border-radius: var(--kt-fab-radius, 16px)");
    expect(baseRule).toContain("background-color: var(--kt-pric)");
    expect(baseRule).not.toMatch(/transition:[^;]*border-radius/);
    expect(hoverRule).toContain("var(--kt-onpric) 8%");
    expect(hoverRule).not.toContain("border-radius");
    expect(activeStateRule).not.toContain("border-radius");
    expect(ACTION_STYLES).not.toContain("border-radius: 999px");
    expect(ACTION_STYLES).toContain("@media (hover: hover)");
    expect(ACTION_STYLES).toMatch(
      /\.kt-content-fab\.MuiFab-root:focus-visible\s*\{[^}]*outline:\s*none;[^}]*inset 0 0 0 3px var\(--kt-pri\);/
    );
    expect(ACTION_STYLES).not.toContain("--kt-shadow-4");
    expect(ACTION_STYLES).not.toMatch(
      /\.kt-content-fab\.MuiFab-root(?:\[[^\]]+\]|\.[\w-]+|:[\w-]+)[^{]*\{[^}]*border-radius/
    );
  });

  test("overrides MUI state colors while keeping compact menu shapes", () => {
    expect(ACTION_STYLES).toMatch(
      /\.kt-content-fab\.MuiFab-root:focus-visible,[\s\S]*?\.kt-content-fab\.MuiFab-root:active\s*\{[^}]*var\(--kt-onpric\) 10%/
    );
    expect(ACTION_STYLES).toMatch(
      /\.kt-content-fab-menu\s*\{[^}]*border-radius:\s*4px;/
    );
    expect(ACTION_STYLES).toMatch(
      /\.kt-content-fab-menu\s*\{[^}]*overflow-x:\s*hidden;/
    );
    expect(ACTION_STYLES).toMatch(
      /\.kt-content-fab-menu__item\s*\{[^}]*border-radius:\s*4px;/
    );
    const menuItemRule = ACTION_STYLES.match(
      /\.kt-content-fab-menu__item\s*\{([^}]*)\}/
    )?.[1];
    expect(menuItemRule).not.toContain("animation:");
    const menuStart = ACTION_STYLES.indexOf(".kt-content-fab-menu {");
    expect(menuStart).toBeGreaterThanOrEqual(0);
    const menuRules = ACTION_STYLES.slice(menuStart);
    expect(menuRules).not.toContain("var(--kt-sf1)");
    const hoverBodies = getCssAtRuleBodies(
      ACTION_STYLES,
      "@media (hover: hover)"
    );
    expect(
      hoverBodies.some((body) =>
        /\.kt-content-fab-menu__item:hover \.kt-state-layer\s*\{/.test(body)
      )
    ).toBe(true);
  });
});
