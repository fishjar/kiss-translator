export const M3_COLORS = {
  light: {
    primary: "#0B57D0",
    onPrimary: "#FFFFFF",
    primaryContainer: "#D3E3FD",
    onPrimaryContainer: "#041E49",
    secondaryContainer: "#C2E7FF",
    onSecondaryContainer: "#001D35",
    tertiaryContainer: "#C4EED0",
    onTertiaryContainer: "#072711",
    error: "#B3261E",
    errorContainer: "#F9DEDC",
    onErrorContainer: "#8C1D18",
    success: "#146C2E",
    background: "#F8FAFD",
    surface: "#FFFFFF",
    surfaceLow: "#F3F6FB",
    surfaceContainer: "#F0F4F9",
    surfaceHigh: "#E9EEF6",
    surfaceHighest: "#DDE3EA",
    onSurface: "#1F1F1F",
    onSurfaceVariant: "#444746",
    outline: "#747775",
    outlineVariant: "#C9CDD3",
    inverseSurface: "#2F3033",
    onInverseSurface: "#F1F1F1",
  },
  dark: {
    primary: "#A8C7FA",
    onPrimary: "#062E6F",
    primaryContainer: "#0842A0",
    onPrimaryContainer: "#D3E3FD",
    secondaryContainer: "#004A77",
    onSecondaryContainer: "#C2E7FF",
    tertiaryContainer: "#0F5223",
    onTertiaryContainer: "#C4EED0",
    error: "#F2B8B5",
    errorContainer: "#601410",
    onErrorContainer: "#F9DEDC",
    success: "#6DD58C",
    background: "#131314",
    surface: "#1E1F20",
    surfaceLow: "#232426",
    surfaceContainer: "#282A2C",
    surfaceHigh: "#2D2F31",
    surfaceHighest: "#37393B",
    onSurface: "#E3E3E3",
    onSurfaceVariant: "#C4C7C5",
    outline: "#8E918F",
    outlineVariant: "#3F4245",
    inverseSurface: "#E3E3E3",
    onInverseSurface: "#303030",
  },
};

export const M3_BRAND_COLORS = {
  blue: { light: {}, dark: {} },
  cyan: {
    light: {
      primary: "#006874",
      onPrimary: "#FFFFFF",
      primaryContainer: "#97F0FF",
      onPrimaryContainer: "#001F24",
      secondaryContainer: "#CDE7EC",
      onSecondaryContainer: "#051F23",
    },
    dark: {
      primary: "#4FD8EB",
      onPrimary: "#00363D",
      primaryContainer: "#004F58",
      onPrimaryContainer: "#97F0FF",
      secondaryContainer: "#334B4F",
      onSecondaryContainer: "#CDE7EC",
    },
  },
  violet: {
    light: {
      primary: "#6750A4",
      onPrimary: "#FFFFFF",
      primaryContainer: "#EADDFF",
      onPrimaryContainer: "#21005D",
      secondaryContainer: "#E8DEF8",
      onSecondaryContainer: "#1D192B",
    },
    dark: {
      primary: "#D0BCFF",
      onPrimary: "#381E72",
      primaryContainer: "#4F378B",
      onPrimaryContainer: "#EADDFF",
      secondaryContainer: "#4A4458",
      onSecondaryContainer: "#E8DEF8",
    },
  },
};

export const ICON_RING_S = 23.3;
export const ICON_RING_L = 64.7;
const ICON_VIVID_S = ICON_RING_S * 3;

// 取自工具栏图标和应用内 Logo。沿用原有色环编码，兼容已保存的简约蓝。
const KISS_BLUE_LOGO = "#209cee";
const KISS_BLUE_HSL = hexToHsl(KISS_BLUE_LOGO);
const KISS_BLUE = encodeIconColor(KISS_BLUE_HSL.h, ICON_RING_S);
const KISS_BLUE_HUE = hexToHsl(KISS_BLUE).h;
export const DEFAULT_ICON_COLOR = encodeIconColor(KISS_BLUE_HUE, ICON_VIVID_S);

// 预设选取当前饱和度档位的色相。参考值分别记录柔和档的色环编码和浅色显示色。
export const ICON_COLOR_PRESETS = [
  {
    id: "red",
    hue: 0.0,
    darkName: "红",
    lightName: "砖红",
    darkHex: "#ba9090",
    lightHex: "#723b3b",
  },
  {
    id: "apricot",
    hue: 44.3,
    darkName: "暖杏",
    lightName: "琥珀",
    darkHex: "#baaf90",
    lightHex: "#72643b",
  },
  {
    id: "sage",
    hue: 92.9,
    darkName: "鼠尾绿",
    lightName: "苔藓绿",
    darkHex: "#a3ba90",
    lightHex: "#54723b",
  },
  {
    id: "jade",
    hue: 151.4,
    darkName: "薄荷绿",
    lightName: "翡翠绿",
    darkHex: "#90baa6",
    lightHex: "#3b7258",
  },
  {
    id: "lake",
    hue: 191.4,
    darkName: "灰湖蓝",
    lightName: "墨湖蓝",
    darkHex: "#90b2ba",
    lightHex: "#3b6872",
  },
  {
    id: "kiss",
    hue: KISS_BLUE_HUE,
    darkName: "简约蓝",
    lightName: "简约蓝",
    darkHex: KISS_BLUE,
    lightHex: "#3199dd",
  },
  {
    id: "blue",
    hue: 220,
    darkName: "晴空蓝",
    lightName: "海蓝",
    darkHex: "#909eba",
    lightHex: "#3b4d72",
  },
  {
    id: "lavender",
    hue: 270.0,
    darkName: "薰衣草",
    lightName: "罗兰紫",
    darkHex: "#a590ba",
    lightHex: "#573b72",
  },
  {
    id: "rose",
    hue: 337.1,
    darkName: "干玫瑰",
    lightName: "浆果红",
    darkHex: "#ba90a0",
    lightHex: "#723b50",
  },
];

// Keep the existing theme-independent hex format. Multiples of the original
// chroma preserve every soft hue on the finer 8-bit grids (42, 84, 126 steps).
export const ICON_SATURATION_LEVELS = [
  { id: "soft", storage: ICON_RING_S, strength: 0 },
  { id: "balanced", storage: ICON_RING_S * 2, strength: 0.5 },
  { id: "vivid", storage: ICON_VIVID_S, strength: 1 },
];

export function encodeIconColor(hue, saturation) {
  return hslToHex(hue, saturation, ICON_RING_L);
}

export function hslToHex(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (x) => (x + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (x) =>
    l - a * Math.max(-1, Math.min(k(x) - 3, Math.min(9 - k(x), 1)));
  const to = (v) =>
    Math.round(255 * v)
      .toString(16)
      .padStart(2, "0");
  return "#" + to(f(0)) + to(f(8)) + to(f(4));
}

export function hexToHsl(hex) {
  // 契约：入参为 resolveIconColorHex 归一后的 6 位小写 Hex。
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) {
      h = ((g - b) / d) % 6;
    } else if (max === g) {
      h = (b - r) / d + 2;
    } else {
      h = (r - g) / d + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: s * 100, l: l * 100 };
}

function adaptiveDarkLightness(hue) {
  const rad = (hue * Math.PI) / 180;
  return 69.0 - 2.5 * Math.sin(rad) + 1.5 * Math.cos(2 * rad);
}

// At higher saturation, yellow needs less lightness on white and blue needs
// more on dark panels. Interpolate between the six HSL primaries/secondaries
// so the slider stays continuous and the original palette is unchanged.
const VIVID_LIGHTNESS = {
  light: [44, 26, 29, 28, 49, 42, 44],
  dark: [74, 64, 65, 66, 79, 73, 74],
};

function primaryLightness(hue, theme, strength) {
  const base = theme === "light" ? 34 : adaptiveDarkLightness(hue);
  if (strength === 0) return base;
  const stops = VIVID_LIGHTNESS[theme];
  const index = Math.floor(hue / 60);
  const fraction = hue / 60 - index;
  const target = stops[index] * (1 - fraction) + stops[index + 1] * fraction;
  return base + (target - base) * strength;
}

export function calculateAdaptiveIconColor(hue, theme = "dark", strength = 0) {
  const h = ((hue % 360) + 360) % 360;
  const light = theme === "light";
  return hslToHex(
    h,
    light ? 32 + 34 * strength : 21.5 + 34.5 * strength,
    primaryLightness(h, light ? "light" : "dark", strength)
  );
}

let iconColorSnapshot = DEFAULT_ICON_COLOR;
const iconColorListeners = new Set();

export function setIconColorSnapshot(value) {
  const next = resolveIconColorHex(value);
  if (next === iconColorSnapshot) {
    return;
  }
  iconColorSnapshot = next;
  iconColorListeners.forEach((listener) => listener(next));
}

export function subscribeIconColor(listener) {
  iconColorListeners.add(listener);
  return () => {
    iconColorListeners.delete(listener);
  };
}

export function getIconColorSnapshot() {
  return iconColorSnapshot;
}

export function resolveIconColorHex(value) {
  // Accept imported hexes, except grays which would be interpreted as red
  // because hexToHsl returns zero for an undefined hue.
  const key = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!/^#[0-9a-f]{6}$/.test(key)) return DEFAULT_ICON_COLOR;
  const [r, g, b] = [key.slice(1, 3), key.slice(3, 5), key.slice(5, 7)];
  return r === g && g === b ? DEFAULT_ICON_COLOR : key;
}

// Recognize only colors generated on the new rings. Other imported hexes
// retain the previous hue-only rendering, even if highly saturated.
export function resolveIconColorSettings(value) {
  const hex = resolveIconColorHex(value);
  const { h: hue } = hexToHsl(hex);
  const level = ICON_SATURATION_LEVELS.find(
    ({ storage }) => encodeIconColor(hue, storage) === hex
  );
  // 仅匹配简约蓝三档的存储值，避免把附近的自定义色相也切成固定配色。
  let fixedColor;
  if (level && hex === encodeIconColor(KISS_BLUE_HUE, level.storage)) {
    const { h, s, l } = KISS_BLUE_HSL;
    fixedColor =
      level.strength === 1
        ? KISS_BLUE_LOGO
        : hslToHex(h, s - 14 * (1 - level.strength), l);
  }
  return { hue, level: level || ICON_SATURATION_LEVELS[0], fixedColor };
}

export function resolveIconHue(value) {
  return hexToHsl(resolveIconColorHex(value)).h;
}

export function resolveIconColor(value, mode = "dark") {
  const { hue, level, fixedColor } = resolveIconColorSettings(value);
  return fixedColor ?? calculateAdaptiveIconColor(hue, mode, level.strength);
}

export function calculateAdaptivePrimaryFamily(
  hue,
  theme = "dark",
  strength = 0
) {
  const normalized = ((hue % 360) + 360) % 360;
  const primary = calculateAdaptiveIconColor(normalized, theme, strength);
  if (theme === "light") {
    return {
      primary,
      onPrimary: "#FFFFFF",
      primaryContainer: hslToHex(normalized, 30 + 30 * strength, 90),
      onPrimaryContainer: hslToHex(normalized, 32 + 28 * strength, 20),
    };
  }
  return {
    primary,
    onPrimary: hslToHex(normalized, 30 + 20 * strength, 16),
    primaryContainer: hslToHex(normalized, 14 + 16 * strength, 24),
    onPrimaryContainer: primary,
  };
}

// 三级强调色体系：secondary 与 primary 同色相、饱和度降一档；tertiary 取
// 邻近色相 h+60°、饱和度再降一档——强调强度沿 primary → secondary →
// tertiary 递减。选中态底色全族统一 secondaryContainer：M3Theme 的
// MuiTab / MuiMenuItem / MuiToggleButton 之 &.Mui-selected 与自定义选中
// 控件（aria-pressed 预设卡、aria-checked segmented 选项，经 --kt-secc/
// --kt-onsecc）均取容器档，primary 不承担选中底色（焦点环等强调线仍用
// primary）；--kt-sec/--kt-onsec 实色键保留暴露但当前零消费。
// Keep tertiary tags subdued. Darken the light selection fill slightly as
// saturation increases to keep yellow selections distinct from neutral tracks.
export function calculateAdaptiveAccentFamilies(
  hue,
  theme = "dark",
  strength = 0
) {
  const normalized = ((hue % 360) + 360) % 360;
  const tertiaryHue = (normalized + 60) % 360;
  if (theme === "light") {
    const saturation = 18 + 22 * strength;
    return {
      secondary: hslToHex(normalized, saturation, 34 - 3 * strength),
      onSecondary: "#FFFFFF",
      secondaryContainer: hslToHex(normalized, saturation, 86 - 4 * strength),
      onSecondaryContainer: hslToHex(normalized, saturation, 20),
      tertiaryContainer: hslToHex(tertiaryHue, 10.0, 90.0),
      onTertiaryContainer: hslToHex(tertiaryHue, 12.0, 20.0),
    };
  }
  const secondary = hslToHex(
    normalized,
    13 + 18 * strength,
    adaptiveDarkLightness(normalized)
  );
  const lTertiary = adaptiveDarkLightness(tertiaryHue);
  return {
    secondary,
    onSecondary: hslToHex(normalized, 20 + 16 * strength, 16),
    // The selected hover state mixes in 8% onSurface. Keep enough headroom
    // for that lighter background to retain 6:1 contrast on yellow hues.
    secondaryContainer: hslToHex(normalized, 9 + 9 * strength, 24),
    onSecondaryContainer: secondary,
    tertiaryContainer: hslToHex(tertiaryHue, 6.0, 24.0),
    onTertiaryContainer: hslToHex(tertiaryHue, 9.0, lTertiary),
  };
}

export function resolveM3Colors(mode = "light", brand = "blue", iconColor) {
  const { hue, level, fixedColor } = resolveIconColorSettings(iconColor);
  const family = calculateAdaptivePrimaryFamily(hue, mode, level.strength);
  const primary = fixedColor ?? family.primary;
  return {
    ...M3_COLORS[mode],
    ...(M3_BRAND_COLORS[brand]?.[mode] || {}),
    ...family,
    ...calculateAdaptiveAccentFamilies(hue, mode, level.strength),
    primary,
    onPrimary:
      fixedColor && mode === "dark"
        ? M3_COLORS.light.onSurface
        : family.onPrimary,
    icon: primary,
  };
}

export function resolveM3ThemeMode(mode = "auto", prefersDark = false) {
  return mode === "dark" || (mode === "auto" && prefersDark) ? "dark" : "light";
}

export function createM3CssVariables(colors) {
  return {
    "--kt-pri": colors.primary,
    "--kt-onpri": colors.onPrimary,
    "--kt-pric": colors.primaryContainer,
    "--kt-onpric": colors.onPrimaryContainer,
    "--kt-sec": colors.secondary,
    "--kt-onsec": colors.onSecondary,
    "--kt-secc": colors.secondaryContainer,
    "--kt-onsecc": colors.onSecondaryContainer,
    "--kt-terc": colors.tertiaryContainer,
    "--kt-onterc": colors.onTertiaryContainer,
    "--kt-grn": colors.success,
    "--kt-err": colors.error,
    "--kt-errc": colors.errorContainer,
    "--kt-onerrc": colors.onErrorContainer,
    "--kt-bg": colors.background,
    "--kt-sf0": colors.surface,
    "--kt-sf1": colors.surfaceLow,
    "--kt-sf2": colors.surfaceContainer,
    "--kt-sf3": colors.surfaceHigh,
    "--kt-sf4": colors.surfaceHighest,
    "--kt-on": colors.onSurface,
    "--kt-onv": colors.onSurfaceVariant,
    "--kt-line": colors.outline,
    "--kt-linev": colors.outlineVariant,
    "--kt-inv": colors.inverseSurface,
    "--kt-oninv": colors.onInverseSurface,
    "--kt-icon": colors.icon,
  };
}

export function createM3CssVariableDeclarations(colors) {
  return Object.entries(createM3CssVariables(colors))
    .map(([name, value]) => `${name}: ${value};`)
    .join("\n");
}

export const M3_FONT_FAMILY =
  '"Google Sans Flex", "Google Sans", "Noto Sans SC", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

/* 焦点静默抑制规则（单源）：M3Theme 域经 M3_GLOBAL_CSS 注入；
   FileTranslate 等自建 ThemeProvider 域直接注入本导出。 */
export const FOCUS_SILENT_CSS = String.raw`
[data-kt-focus-silent="true"]:focus-visible { outline: none !important; }
[data-kt-focus-silent="true"][role="button"]:focus-visible,
[data-kt-focus-silent="true"][role="option"]:focus-visible,
[data-kt-focus-silent="true"][role="menuitem"]:focus-visible,
[data-kt-focus-silent="true"][role="menuitemcheckbox"]:focus-visible,
[data-kt-focus-silent="true"][role="menuitemradio"]:focus-visible,
[data-kt-focus-silent="true"][role="switch"]:focus-visible,
[data-kt-focus-silent="true"][role="tab"]:focus-visible,
[data-kt-focus-silent="true"].MuiToggleButton-root:focus-visible,
[data-kt-focus-silent="true"].MuiAccordionSummary-root:focus-visible,
[data-kt-focus-silent="true"].MuiMenuItem-root:focus-visible {
  outline: none !important;
  box-shadow: none !important;
}
/* 旧内核回退：不支持 :focus-visible 的引擎会整条丢弃上述含该伪类的
   选择器列表，标记元素须以 standalone :focus 规则兜底（不与
   :focus-visible 混排）。现代内核指针模态下标记属性由静默机制挂上、
   键盘跃迁时移除，本段不产生额外可见变化。 */
[data-kt-focus-silent="true"]:focus { outline: none !important; }
[data-kt-focus-silent="true"][role="button"]:focus,
[data-kt-focus-silent="true"][role="option"]:focus,
[data-kt-focus-silent="true"][role="menuitem"]:focus,
[data-kt-focus-silent="true"][role="menuitemcheckbox"]:focus,
[data-kt-focus-silent="true"][role="menuitemradio"]:focus,
[data-kt-focus-silent="true"][role="switch"]:focus,
/* ToggleButton/AccordionSummary/tab 的键盘环为 box-shadow 形态，须入清单。 */
[data-kt-focus-silent="true"][role="tab"]:focus,
[data-kt-focus-silent="true"].MuiToggleButton-root:focus,
[data-kt-focus-silent="true"].MuiAccordionSummary-root:focus,
[data-kt-focus-silent="true"].MuiMenuItem-root:focus {
  outline: none !important;
  box-shadow: none !important;
}
`;

export const M3_GLOBAL_CSS = String.raw`
:host,
.kt-m3-root {
  --kt-spring: cubic-bezier(.3, 1.4, .4, 1);
  --kt-shadow-1: 0 1px 2px rgba(0, 0, 0, .14), 0 1px 6px 1px rgba(0, 0, 0, .08);
  --kt-shadow-2: 0 4px 8px 3px rgba(0, 0, 0, .1), 0 1px 3px rgba(0, 0, 0, .18);
  color: var(--kt-on);
  font-family: "Google Sans Flex", "Google Sans", "Noto Sans SC", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

.kt-m3-root[data-theme="dark"] {
  --kt-shadow-1: 0 1px 2px rgba(0, 0, 0, .5), 0 1px 6px 1px rgba(0, 0, 0, .35);
  --kt-shadow-2: 0 4px 10px 3px rgba(0, 0, 0, .45), 0 1px 3px rgba(0, 0, 0, .5);
}

.kt-m3-root,
.kt-m3-root *,
.kt-m3-root *::before,
.kt-m3-root *::after {
  box-sizing: border-box;
}

:where(.kt-m3-root button:not(.MuiButtonBase-root)),
.kt-m3-root input,
.kt-m3-root select,
.kt-m3-root textarea {
  font: inherit;
}

.kt-m3-root input,
.kt-m3-root select,
.kt-m3-root textarea { color: inherit; }

.kt-m3-root .MuiInputBase-input {
  box-sizing: content-box;
}

.kt-m3-root button {
  -webkit-tap-highlight-color: transparent;
}

.kt-m3-root :focus {
  outline: 3px solid var(--kt-pri);
  outline-offset: 2px;
}

@supports selector(:focus-visible) {
  .kt-m3-root :focus { outline: none; }
  .kt-m3-root :focus-visible {
    outline: 3px solid var(--kt-pri);
    outline-offset: 2px;
  }
}

/* MUI 脚本化焦点管理（开菜单聚焦选中项、关菜单回焦触发器）令 :focus-visible
   在鼠标路径命中；唯一命中全局环的 ButtonBase 场景＝MenuItem（其余家族成员
   由 M3Theme 各组件自带的 :focus-visible 内嵌环承担键盘指示）。
   MuiSelect-select（combobox 触发元）不豁免：其键盘指示由下方"Select 触发元
   焦点环"三段配对承担。特异性 0,3,0 > 全局 0,2,0，与书写顺序无关。 */
.kt-m3-root .MuiMenuItem-root:focus {
  outline: none;
}

@supports selector(:focus-visible) {
  .kt-m3-root .MuiMenuItem-root:focus { outline: none; }
  .kt-m3-root .MuiMenuItem-root:focus-visible { outline: none; }
}

/* MUI focusVisible 的键盘指示走 boxShadow，强制颜色域会丢弃之；上述豁免又把
   outline 双双清零——键盘聚焦的 MenuItem 将无任何可见指示。本块只覆盖
   :focus-visible（键盘语境），描边色交强制引擎（不写颜色），指针模态零变化。 */
@media (forced-colors: active) {
  .kt-m3-root .MuiMenuItem-root:focus-visible {
    outline: 3px solid;
    outline-offset: -3px;
  }
  .MuiMenu-paper .MuiMenuItem-root:focus-visible {
    outline: 3px solid;
    outline-offset: -3px;
  }
}

/* 旧内核兜底（焦点环配对：有语义必有环）：不支持 :focus-visible 的内核
   整块跳过上方 @supports 与 HC 块，而 MenuItem 豁免（上方 outline:none）
   无条件生效——旧内核键盘聚焦 MenuItem 零指示（HC 域更因 boxShadow 被
   引擎丢弃而全盲）。本块现代内核整块跳过（鼠标姿态零变化），仅旧内核
   生效；内缩形态随 HC 先例，描边色交强制引擎。 */
@supports not selector(:focus-visible) {
  .kt-m3-root .MuiMenuItem-root:focus {
    outline: 3px solid;
    outline-offset: -3px;
  }
}

.kt-m3-root .MuiInputBase-input:focus {
  outline: none;
}

.kt-m3-root .MuiButtonBase-root input:focus,
.kt-m3-root .MuiSlider-input:focus {
  outline: none;
}

@supports selector(:focus-visible) {
  .kt-m3-root .MuiInputBase-input:focus-visible { outline: none; }
  .kt-m3-root .MuiButtonBase-root input:focus-visible,
  .kt-m3-root .MuiSlider-input:focus-visible { outline: none; }
}

/* Select 触发元焦点环恢复（焦点环配对：有语义必有环）：div.MuiSelect-select
   （role=combobox 触发元）class 链含 MuiInputBase-input，被上方 input
   豁免规则误伤（豁免本意是文本输入的容器焦点渲染口径），键盘聚焦零环。
   恢复规则必须排在豁免块之后（同特异性 0,3,0 靠后者胜；顺序错位即环被
   outline:none 级联压死）；形态对齐全局基格外扩 2px。 */
@supports selector(:focus-visible) {
  .kt-m3-root .MuiSelect-select:focus-visible {
    outline: 3px solid var(--kt-pri);
    outline-offset: 2px;
  }
}

@media (forced-colors: active) {
  .kt-m3-root .MuiSelect-select:focus-visible {
    outline: 3px solid;
    outline-offset: 2px;
  }
}

/* 旧内核兜底（焦点环配对：有语义必有环）：不支持 :focus-visible/selector() 的
   内核（Safari ≤15.4 等）整块跳过上方 @supports，且全局姿态鼠标 :focus
   零指示、键盘指示全走 :focus-visible → 旧内核键盘聚焦 Select 触发元零
   环。必须用 @supports not 包裹：裸 :focus 规则会破坏现代内核"鼠标 :focus
   零指示"姿态（鼠标点击 Select 也画环）；@supports not 块现代内核整块
   跳过，行为零变化。形态对齐上方现代环（3px 主色外扩 2px）。旧内核
   forced-colors 场景由系统配色天然提供焦点指示，不另加同构兜底块。 */
@supports not selector(:focus-visible) {
  .kt-m3-root .MuiSelect-select:focus {
    outline: 3px solid var(--kt-pri);
    outline-offset: 2px;
  }
}

.kt-m3-root ::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.kt-m3-root ::-webkit-scrollbar-thumb {
  background: var(--kt-sf4);
  background-clip: content-box;
  border: 3px solid transparent;
  border-radius: 999px;
}

.kt-m3-root ::-webkit-scrollbar-track {
  background: transparent;
}

/* 类语义备忘：kt-resizable-textarea 现仅承载 16px 滚动条样式钩子；
   原生 resizer 已由自绘手柄（TextareaResizeGrip）替代，视图侧不再依赖
   原生 resize 行为。该类的 8 处消费见各视图 inputProps.className。 */
.kt-m3-root textarea.kt-resizable-textarea:not([aria-hidden="true"])::-webkit-scrollbar {
  width: 16px;
  height: 16px;
}

.kt-m3-root .kt-height-locked.MuiInputBase-root {
  min-height: 0 !important;
}

/* 手柄焦点环显式规则：不静默依赖 m3 全局级联——Shadow DOM 场景
   或后续全局 :focus/:focus-visible 规则调整（如新增 input 类豁免）不会
   静默丢失焦点指示。口径：现代内核鼠标 :focus 零指示，键盘 :focus-visible
   画 3px 主色内嵌环（inset box-shadow，不外扩）。内嵌而非外扩：手柄盒紧贴
   字段右下角并与右下角操作簇共边，外扩环会越盒伸入按钮实心圆的绘制区，
   被其 z-index: 1 叠成缺角；内嵌环不越盒，叠序无从生效。旧内核无
   :focus-visible 与 selector() 支持，走基格兜底：:focus 直接画同一内嵌环，
   与全局级联基格同口径。 */
.kt-m3-root .kt-resize-grip:focus {
  outline: none;
  box-shadow: inset 0 0 0 3px var(--kt-pri);
}

@supports selector(:focus-visible) {
  .kt-m3-root .kt-resize-grip:focus {
    outline: none;
    box-shadow: none;
  }
  .kt-m3-root .kt-resize-grip:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 3px var(--kt-pri);
  }
}

/* 脚本化聚焦抑制：指针模态下由 scriptFocus() 落焦的元素不得长出焦点框。
   模态判定见 hooks/focusModality.js——浏览器对脚本化聚焦沿用上一次交互的
   :focus-visible 结果，故"鼠标开菜单→焦点移到选中项"也会画环，历次只改
   画法（outline→inset）不改触发域的修法必然复发。规则本体单源于
   FOCUS_SILENT_CSS（含选择器与排序约束说明），此处插值注入；
   必须排在本文件最后一个 @supports selector(:focus-visible) 块之后：
   同特异性靠源码顺序压过各块的 outline 处置。 */
${FOCUS_SILENT_CSS}

/* forced-colors 域 UA 忽略 box-shadow，上方内嵌环失效而 outline:none 仍生效
   → 该域换系统色描边（不写颜色，outline-color 由强制引擎接管）。必须排在
   @supports 块之后：同特异性靠源码顺序压过其 outline:none。用 :focus 兜底
   无 :focus-visible 的旧内核。上方环若改回描边，本块须一并删除。 */
@media (forced-colors: active) {
  .kt-m3-root .kt-resize-grip:focus {
    outline: 3px solid;
    outline-offset: -3px;
  }
}

.kt-m3-root .kt-height-locked textarea:not([aria-hidden="true"]) {
  height: 100% !important;
  min-height: 0 !important;
  max-height: none !important;
  overflow: auto !important;
  /* 锁定态底部预留 24px 手柄热区：border-box 使 padding 计入 100% 高度
     盒内（覆盖 .MuiInputBase-input 的 content-box 规则），内容最低行不
     被角部浮层遮挡，边框盒也不溢出锁定 root。 */
  box-sizing: border-box !important;
  padding-bottom: 24px !important;
}

@keyframes kt-m3-pop {
  0% { opacity: 0; transform: scale(.5); }
  65% { opacity: 1; transform: scale(1.05); }
  100% { transform: scale(1); }
}

@keyframes kt-m3-rise {
  from { opacity: 0; transform: translateY(14px) scale(.97); }
  to { opacity: 1; transform: none; }
}

@keyframes kt-m3-spin { to { transform: rotate(360deg); } }

@keyframes kt-m3-sweep {
  0% { left: -40%; width: 40%; }
  55%, 100% { left: 100%; width: 55%; }
}

@keyframes kt-m3-glow {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.08); }
}

@media (prefers-reduced-motion: reduce) {
  .kt-m3-root *,
  .kt-m3-root *::before,
  .kt-m3-root *::after {
    scroll-behavior: auto !important;
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
}
`;
