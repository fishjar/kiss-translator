import { useEffect, useMemo, useRef, useState } from "react";
import { useRevealSearchTarget } from "./SettingsSearchTarget";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import CodeField from "./CodeField";
import Button from "@mui/material/Button";
import { useI18n } from "../../hooks/I18n";
import Typography from "@mui/material/Typography";
import Accordion from "@mui/material/Accordion";
import AccordionSummary from "@mui/material/AccordionSummary";
import AccordionDetails from "@mui/material/AccordionDetails";
import { AddIcon, ExpandMoreIcon, TuneIcon } from "../../components/icons";
import { useConfirm } from "../../hooks/Confirm";
import Box from "@mui/material/Box";
import {
  getCompactStylePreviewCode,
  toPersistedCustomStyle,
  useAllTextStyles,
  useStyleList,
} from "../../hooks/CustomStyles";
import { css } from "@emotion/css";
import { getRandomQuote } from "../../config/quotes";
import { useSetting } from "../../hooks/Setting";
import Slider from "@mui/material/Slider";
import { useSystemDarkPreference } from "../../hooks/SystemColorScheme";
import {
  calculateAdaptiveIconColor,
  encodeIconColor,
  ICON_COLOR_PRESETS,
  ICON_SATURATION_LEVELS,
  resolveIconColorSettings,
  resolveIconHue,
  resolveM3ThemeMode,
} from "../../styles/m3";
import { resolveIconStyle } from "../../styles/iconStyleStore";
import { GripGlyph } from "../../components/TextareaResizeGrip";
import { TEXTAREA_GRIP_STYLE_KEYS } from "../../config/textareaGripStyles";
import { useTextareaGripStyle } from "../../hooks/useTextareaHeightLock";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsSelect,
} from "./SettingsCard";

/**
 * 单个自定义 CSS 样式编辑表单区域
 *
 * @param {Object} props
 * @param {Object} props.customStyle - 样式对象配置
 * @param {Function} props.deleteStyle - 删除样式回调
 * @param {Function} props.updateStyle - 保存/更新样式回调
 * @param {boolean} props.isBuiltin - 是否是系统内置的只读样式 (内置样式不允许修改和删除)
 */
function StyleFields({ customStyle, deleteStyle, updateStyle, isBuiltin }) {
  const i18n = useI18n();
  const {
    setting: { uiLang },
  } = useSetting();
  const [formData, setFormData] = useState(() => customStyle || {});
  const lastSyncedStyleRef = useRef(JSON.stringify(customStyle || {}));
  const confirm = useConfirm();

  // useAllTextStyles rebuilds style objects whenever customStyles changes.
  // Equivalent objects must not reset the active form.
  // Preserve unsaved edits when another style is added or changed.
  // Reset the draft only when the persisted style content changes.
  useEffect(() => {
    const nextSnapshot = JSON.stringify(customStyle || {});
    if (lastSyncedStyleRef.current === nextSnapshot) {
      return;
    }
    lastSyncedStyleRef.current = nextSnapshot;
    setFormData(customStyle || {});
  }, [customStyle]);

  const isModified = useMemo(
    () => JSON.stringify(customStyle || {}) !== JSON.stringify(formData),
    [customStyle, formData]
  );

  // 表单字段输入改变处理
  const handleChange = (e) => {
    e.preventDefault();
    let { name, value } = e.target;

    setFormData((prevData) => ({
      ...prevData,
      [name]: value,
    }));
  };

  // 触发样式规则更新
  const handleSave = () => {
    updateStyle(customStyle.styleSlug, toPersistedCustomStyle(formData));
  };

  // 二次确认删除自定义样式
  const handleDelete = async () => {
    const isConfirmed = await confirm({
      confirmText: i18n("delete"),
      cancelText: i18n("cancel"),
    });

    if (isConfirmed) {
      deleteStyle(customStyle.styleSlug);
    }
  };

  const { styleName = "", styleCode = "" } = formData;

  // 使用 @emotion/css 动态把用户手写的 CSS 转换为随机类名挂载到预览框上展示样式效果
  const textClass = useMemo(
    () => css`
      ${styleCode}
    `,
    [styleCode]
  );

  // 动态生成一句预览文字
  const quote = useMemo(() => {
    const q = getRandomQuote();
    if (uiLang === "en") {
      return [q.zh, q.en];
    }
    // 该语言暂无示例句时回退到英文示例，避免预览为空
    return [q.en, q[uiLang] || q.en];
  }, [uiLang]);

  return (
    <Stack spacing={3}>
      {/* 实时 CSS 渲染预览展示区 */}
      <Box>
        {quote[0]}
        <br />
        <span className={textClass}>{quote[1]}</span>
      </Box>

      {/* 样式名称输入框 */}
      <TextField
        size="small"
        label={i18n("style_name")}
        name="styleName"
        value={styleName}
        onChange={handleChange}
        disabled={isBuiltin}
      />
      {/* CSS 源码编辑器 */}
      <CodeField
        size="small"
        label={i18n("style_code")}
        name="styleCode"
        value={styleCode}
        onChange={handleChange}
        maxRows={10}
        disabled={isBuiltin}
      />

      {/* 非只读的自定义样式，提供保存和删除动作按钮 */}
      {!isBuiltin && (
        <Stack
          direction="row"
          alignItems="center"
          spacing={2}
          useFlexGap
          flexWrap="wrap"
        >
          <Button
            size="small"
            variant="contained"
            onClick={handleSave}
            disabled={!isModified}
          >
            {i18n("save")}
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="error"
            onClick={handleDelete}
          >
            {i18n("delete")}
          </Button>
        </Stack>
      )}
    </Stack>
  );
}

/**
 * 样式的折叠手风琴壳组件
 */
export function StyleAccordion({ customStyle, deleteStyle, updateStyle }) {
  const [expanded, setExpanded] = useState(false);
  useRevealSearchTarget(setExpanded, ["style_name", "style_code"]);
  const i18n = useI18n();
  const { isBuiltin } = customStyle;
  const previewCode = getCompactStylePreviewCode(customStyle);
  const previewClass = useMemo(
    () =>
      previewCode
        ? css`
            ${previewCode}
          `
        : undefined,
    [previewCode]
  );

  const handleChange = (e) => {
    setExpanded((pre) => !pre);
  };

  return (
    <Accordion
      className="kt-style-card"
      expanded={expanded}
      onChange={handleChange}
    >
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Box className="kt-style-card__summary">
          <span>{i18n("style_preview_source")}</span>
          <span className={previewClass}>
            {i18n("style_preview_translation")}
          </span>
          <Typography sx={{ overflowWrap: "anywhere" }}>
            {customStyle.styleName}
          </Typography>
        </Box>
      </AccordionSummary>
      <AccordionDetails>
        {expanded && (
          <StyleFields
            customStyle={customStyle}
            deleteStyle={deleteStyle}
            updateStyle={updateStyle}
            isBuiltin={isBuiltin}
          />
        )}
      </AccordionDetails>
    </Accordion>
  );
}

/**
 * 下拉选项图标 + 文案的内联排布（参照 Apis.js MenuItem 内联图标先例；
 * SettingsSelect 的 label 天然接受 React 节点，SettingsSelect 自身零改造）。
 * 图标由 GripGlyph 纯展示渲染；hidden 项不渲染手柄，textarea 回退原生 resize。
 *
 * @param {string} variant 手柄样式 key。
 * @param {string} text 选项文案。
 * @returns {JSX.Element}
 */
function gripOptionLabel(variant, text) {
  return (
    <Box
      component="span"
      sx={{ display: "inline-flex", alignItems: "center", gap: 1 }}
    >
      <GripGlyph variant={variant} />
      {text}
    </Box>
  );
}

// The original soft ring has the coarsest hex quantization. For example,
// 191° round-trips to 191.43°. Keep its preset highlighted after a write.
export const HUE_PRESET_SNAP_TOLERANCE = 0.5;
export const matchPresetId = (hue) => {
  const matched = ICON_COLOR_PRESETS.find(
    (preset) => Math.abs(preset.hue - hue) <= HUE_PRESET_SNAP_TOLERANCE
  );
  return matched ? matched.id : null;
};

// Keep the right endpoint distinct from red after rounding to 8-bit RGB.
export const ICON_HUE_SLIDER_MAX = 359;

// 色相滑轨样式（导出供测试锁定）：forced-colors 域丢弃 background 渐变且
// track 永久隐藏，MUI 默认 rail 的 currentColor 兜底被渐变覆盖而失效——
// 该域改用系统色 CanvasText 保持轨道可见（中性轨道语义；Highlight 属
// 选中语义不用）。
export function buildHueSliderSx(trackStops) {
  return {
    "& .MuiSlider-track": { visibility: "hidden" },
    "& .MuiSlider-rail": {
      height: 14,
      borderRadius: 7,
      // MUI's default 38% opacity washes out the saturation preview.
      opacity: 1,
      background: `linear-gradient(90deg, ${trackStops})`,
    },
    "& .MuiSlider-thumb": {
      width: 24,
      height: 24,
      backgroundColor: "var(--kt-sf0)",
      border: "3.5px solid var(--kt-on)",
      boxShadow: "0 2px 8px rgba(0, 0, 0, .3)",
    },
    "@media (forced-colors: active)": {
      "& .MuiSlider-rail": { background: "CanvasText", opacity: 1 },
    },
  };
}

// Dragging previews the hue locally until release. Presets and saturation
// changes commit immediately, each preserving the other dimension.
function IconColorSlider({
  label,
  description,
  presetsTitle,
  iconColor,
  dotColorMode,
  onChange,
}) {
  const i18n = useI18n();
  const { hue, level } = resolveIconColorSettings(iconColor);
  const value = Math.min(hue, ICON_HUE_SLIDER_MAX);
  const [draft, setDraft] = useState(value);
  const [activePresetId, setActivePresetId] = useState(() =>
    matchPresetId(value)
  );
  // 会话终止兜底的强卸载代际：TouchEvent/Touch 构造器缺失或合成派发抛错
  // 的旧引擎上无法合成会话终止 touchend，递增 key 强制 Slider 重挂——
  // 卸载 effect 摘除 ownerDocument 上的拖动会话监听，新实例 touchId
  // 归零，残留会话终止。重挂发生在 touchcancel 之后（系统已终结手势），
  // 无打断进行中手势的语义问题。
  const [sliderEpoch, setSliderEpoch] = useState(0);

  const draggingRef = useRef(false);
  // touchcancel 派发合成 touchend 与受控提交的互斥标记：置真窗口覆盖
  // 同步派发全程，finally 复位（见 handleSliderCommitted/handleSliderCancel）。
  const cancelingRef = useRef(false);

  useEffect(() => {
    // 拖动进行中外部 value 变化（存储回写等）不同步：此刻回灌会把滑轨
    // 从拖动位置打回，造成跳动；onChangeCommitted 在指针释放与键盘变更
    // 两条链路必然触发，拖动标记保证复位，拖动结束后外部同步照常生效。
    if (draggingRef.current) return;
    setDraft(value);
    // 外部 value 变化（存储回写/重挂载）时同步预设高亮；滑轨交互内的
    // 清除/吸附行为不变——拖动仍显式清高亮，提交不吸附。
    setActivePresetId(matchPresetId(value));
  }, [value, level]);
  const saturationLabel = i18n("settings_icon_saturation");

  // A preset or level switch rounds the hue to the chosen ring's RGB grid.
  // Preview that exact color so a click never changes the swatch by a shade.
  const previewColor = (hue, option) =>
    calculateAdaptiveIconColor(
      resolveIconHue(encodeIconColor(hue, option.storage)),
      dotColorMode,
      option.strength
    );
  // Only clamp the slider. The stored hue may be just above 359° after
  // quantization, and the badge must still match the applied theme.
  const displayHex =
    draft === value
      ? calculateAdaptiveIconColor(hue, dotColorMode, level.strength)
      : previewColor(draft, level);

  const trackStops = useMemo(() => {
    const stops = [];
    for (let h = 0; h <= 360; h += 15) {
      stops.push(
        `${calculateAdaptiveIconColor(h, dotColorMode, level.strength)} ${((h / 360) * 100).toFixed(1)}%`
      );
    }
    return stops.join(", ");
  }, [dotColorMode, level.strength]);

  const handleSliderChange = (_event, next) => {
    draggingRef.current = true;
    setDraft(Number(next));
    setActivePresetId(null);
  };

  const handleSliderCommitted = (_event, next) => {
    // touchcancel 派发的合成 touchend 会走 useSlider 的正常释放分支并触发
    // onChangeCommitted：见取消标记直接 return，不把中断时的拖动位置当
    // 提交写回存储。标记由 handleSliderCancel 的 finally 统一复位。
    if (cancelingRef.current) return;
    draggingRef.current = false;
    const hue = Number(next);
    const hex = encodeIconColor(hue, level.storage);
    setDraft(hue);
    // 与外部 useEffect 的 matchPresetId(value) 同语义：提交 Hex 经同色相反解
    // 后若命中预设窗则保留高亮，避免"提交同值预设高亮被清空"的回归。
    setActivePresetId(matchPresetId(resolveIconHue(hex)));
    onChange(hex);
  };

  const handleSliderCancel = (event) => {
    // touchcancel（来电/手势劫持等系统中断）不经 onChangeCommitted：不处理
    // 会有两重残留——组件侧拖动标记钉死拦截外部回灌；useSlider 侧挂在
    // ownerDocument 上的 touchmove/touchend 监听与 touchId 不摘，后续其他
    // 区域手势复用同一 identifier 时继续驱动 onChange 并在 touchend 提交。
    // 终止内部会话：以每个被中断触点的 identifier 与末次坐标合成 touchend
    // 派发到挂载域文档，让 useSlider 走正常释放分支；该释放会附带触发
    // onChangeCommitted，由 cancelingRef 拦截（取消不提交草稿）。派发后
    // 的 setDraft 双写无害。useSlider 的 touchId 持末次触点，多点同时取消
    // 时只派 changedTouches[0] 不命中 touchId，必须逐触点派发。
    draggingRef.current = false;
    setDraft(value);
    setActivePresetId(matchPresetId(value));
    const cancelledTouches = event?.changedTouches
      ? Array.from(event.changedTouches)
      : [];
    if (
      typeof TouchEvent !== "function" ||
      typeof Touch !== "function" ||
      cancelledTouches.length === 0
    ) {
      // 构造器不可用的旧引擎（无会话终止派发通道）：递增 key 重挂 Slider，
      // 卸载 effect 摘文档级会话监听、新实例 touchId 归零，兜底终止残留
      // 会话。草稿复位已由上方双写完成。
      setSliderEpoch((epoch) => epoch + 1);
      return;
    }
    cancelingRef.current = true;
    try {
      const doc = event.currentTarget.ownerDocument || document;
      // 构造器存在但不可构造的旧引擎上 new 会抛错：转入重挂兜底，
      // 不吞 cancelingRef 复位。
      for (const touch of cancelledTouches) {
        doc.dispatchEvent(
          new TouchEvent("touchend", {
            bubbles: true,
            cancelable: true,
            touches: [],
            targetTouches: [],
            changedTouches: [
              new Touch({
                identifier: touch.identifier,
                target: event.currentTarget,
                clientX: touch.clientX,
                clientY: touch.clientY,
              }),
            ],
          })
        );
      }
    } catch {
      // 构造失败仅放弃会话终止派发，转重挂兜底。
      setSliderEpoch((epoch) => epoch + 1);
    } finally {
      cancelingRef.current = false;
    }
  };

  const handlePresetClick = (preset) => {
    setActivePresetId(preset.id);
    setDraft(preset.hue);
    onChange(encodeIconColor(preset.hue, level.storage));
  };

  return (
    <Box className="kt-settings-icon-color">
      <Box className="kt-settings-color-header">
        <Box className="kt-settings-row__copy">
          <strong>{label}</strong>
          <span>{description}</span>
        </Box>
        <Box className="kt-settings-color-badge">
          <Box
            aria-hidden="true"
            className="kt-settings-color-badge__swatch"
            sx={{ backgroundColor: displayHex }}
          />
          <Box component="span">{`${displayHex.toUpperCase()} · `}</Box>
          <Box
            component="span"
            sx={{ color: "var(--kt-onv)", fontWeight: 400 }}
          >
            {`${draft.toFixed(1)}°`}
          </Box>
        </Box>
      </Box>
      <Box sx={{ py: "16px" }}>
        <Slider
          key={sliderEpoch}
          value={draft}
          min={0}
          max={ICON_HUE_SLIDER_MAX}
          step={0.5}
          aria-label={label}
          onChange={handleSliderChange}
          onChangeCommitted={handleSliderCommitted}
          onTouchCancel={handleSliderCancel}
          sx={buildHueSliderSx(trackStops)}
        />
      </Box>
      <Box className="kt-settings-color-options">
        <Box className="kt-settings-color-label">{saturationLabel}</Box>
        <SettingsSegmented
          size="small"
          value={level.storage}
          label={saturationLabel}
          onChange={(storage) => onChange(encodeIconColor(value, storage))}
          items={ICON_SATURATION_LEVELS.map((option) => ({
            value: option.storage,
            label: (
              <>
                <span
                  aria-hidden="true"
                  className="kt-settings-preset-chip__dot"
                  style={{ backgroundColor: previewColor(draft, option) }}
                />
                <span>{i18n(`settings_icon_saturation_${option.id}`)}</span>
              </>
            ),
          }))}
        />
        <Box className="kt-settings-color-label">{presetsTitle}</Box>
        <Box className="kt-settings-icon-presets">
          {ICON_COLOR_PRESETS.map((preset) => {
            // 预设名随界面语言本地化：键含主题模式后缀，双名制对齐
            // m3.js ICON_COLOR_PRESETS 的 darkName/lightName 语义。
            const presetName = i18n(
              `settings_icon_preset_${preset.id}_${dotColorMode}`
            );
            return (
              <button
                key={preset.id}
                type="button"
                className="kt-settings-preset-chip"
                aria-pressed={preset.id === activePresetId}
                onClick={() => handlePresetClick(preset)}
              >
                <span
                  aria-hidden="true"
                  className="kt-settings-preset-chip__dot"
                  style={{ backgroundColor: previewColor(preset.hue, level) }}
                />
                <span className="kt-settings-preset-chip__name">
                  {presetName}
                </span>
              </button>
            );
          })}
        </Box>
      </Box>
    </Box>
  );
}

/**
 * 译文展现样式设置主页面组件 (StylesSetting)
 */
export default function StylesSetting() {
  const i18n = useI18n();
  const { setting, updateSetting } = useSetting();
  const [showStyleManager, setShowStyleManager] = useState(false);
  const [hasOpenedStyleManager, setHasOpenedStyleManager] = useState(false);
  useRevealSearchTarget(setShowStyleManager, [
    "settings_style_library",
    "style_name",
    "style_code",
  ]);
  useRevealSearchTarget(setHasOpenedStyleManager, [
    "settings_style_library",
    "style_name",
    "style_code",
  ]);
  // 自定义 CSS 列表 Hook
  const { addStyle, deleteStyle, updateStyle } = useStyleList();
  // 系统内置的只读样式配置列表
  const { builtinStyles, customStyles, allTextStyles } = useAllTextStyles();
  const styleNames = new Map(
    allTextStyles.map(({ styleSlug, styleName }) => [styleSlug, styleName])
  );

  const handleStyleCycleChange = (nextCycle) => {
    const added = nextCycle.find((slug) => !setting.styleCycle.includes(slug));
    const removed = setting.styleCycle.find(
      (slug) => !nextCycle.includes(slug)
    );
    updateSetting(({ styleCycle }) => ({
      styleCycle: added
        ? [...styleCycle, added]
        : styleCycle.filter((slug) => slug !== removed),
    }));
  };

  // 添加新 CSS 样式
  const handleClick = (e) => {
    e.preventDefault();
    addStyle();
  };

  const setStyleManagerVisibility = (visible) => {
    if (visible) setHasOpenedStyleManager(true);
    setShowStyleManager(visible);
  };

  const darkMode = setting.darkMode || "auto";
  const systemPrefersDark = useSystemDarkPreference();
  // 与 M3Theme 消费同一解析单源，预设色点与读数徽章跟随同一模式口径。
  const resolvedThemeMode = resolveM3ThemeMode(darkMode, systemPrefersDark);
  const iconStyle = resolveIconStyle(setting?.iconStyle);
  const gripStyle = useTextareaGripStyle();

  return (
    <Box>
      <SettingsSection title={i18n("settings_interface_theme")}>
        <SettingsCard>
          <SettingsRow
            label={i18n("settings_appearance_mode")}
            description={i18n("settings_appearance_mode_desc")}
          >
            <SettingsSegmented
              size="small"
              value={darkMode}
              label={i18n("settings_appearance_mode")}
              onChange={(value) => updateSetting({ darkMode: value })}
              items={[
                { value: "light", label: i18n("settings_theme_light") },
                { value: "dark", label: i18n("settings_theme_dark") },
                { value: "auto", label: i18n("settings_theme_system") },
              ]}
            />
          </SettingsRow>
          <SettingsRow
            className="kt-settings-row--inline"
            label={i18n("settings_icon_style")}
            description={i18n("settings_icon_style_desc")}
          >
            <Box
              className="icon-style-control"
              sx={{
                display: "inline-flex",
                alignItems: "center",
                gap: 2,
                color: "var(--kt-icon)",
              }}
            >
              <TuneIcon fontSize="small" />
              <SettingsSegmented
                size="small"
                value={iconStyle}
                label={i18n("settings_icon_style")}
                onChange={(value) => updateSetting({ iconStyle: value })}
                items={[
                  {
                    value: "lucide",
                    label: i18n("settings_icon_style_lucide"),
                  },
                  { value: "mui", label: i18n("settings_icon_style_mui") },
                ]}
              />
            </Box>
          </SettingsRow>
          <li className="kt-settings-row kt-settings-row--stacked">
            <IconColorSlider
              label={i18n("settings_icon_color")}
              description={i18n("settings_icon_color_desc")}
              presetsTitle={i18n("settings_icon_color_presets")}
              iconColor={setting.iconColor}
              dotColorMode={resolvedThemeMode}
              onChange={(hex) => updateSetting({ iconColor: hex })}
            />
          </li>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={i18n("settings_textarea_grip_style")}>
        <SettingsCard>
          <SettingsRow
            label={i18n("settings_textarea_grip_style")}
            description={i18n("settings_textarea_grip_style_desc")}
          >
            <SettingsSelect
              value={gripStyle}
              label={i18n("settings_textarea_grip_style")}
              onChange={(value) => updateSetting({ textareaGripStyle: value })}
              options={TEXTAREA_GRIP_STYLE_KEYS.map((key) => ({
                value: key,
                label: gripOptionLabel(
                  key,
                  i18n(`grip_style_${key.replace(/-/g, "_")}`)
                ),
              }))}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={i18n("settings_translation_styles")}>
        <SettingsCard>
          <SettingsRow
            label={i18n("settings_style_cycle")}
            description={i18n("settings_style_cycle_description")}
            stacked
          >
            <SettingsSelect
              label={i18n("settings_style_cycle")}
              value={setting.styleCycle}
              onChange={handleStyleCycleChange}
              options={[...styleNames].map(([value, label]) => ({
                value,
                label,
              }))}
              renderValue={(selected) =>
                selected.map((slug) => styleNames.get(slug)).join(" → ") || "—"
              }
              multiple
              fullWidth
              hiddenLabel
              data-settings-search-id="settings_style_cycle"
            />
          </SettingsRow>
          <SettingsRow
            label={i18n("settings_style_library")}
            description={i18n("settings_style_library_description")
              .replace("{0}", String(customStyles.length))
              .replace("{1}", String(builtinStyles.length))}
          >
            <Button
              size="small"
              variant="outlined"
              onClick={() => setStyleManagerVisibility(!showStyleManager)}
            >
              {showStyleManager ? i18n("hide") : i18n("edit")}
            </Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      {hasOpenedStyleManager && (
        <Stack
          className="kt-style-manager"
          spacing={3}
          hidden={!showStyleManager}
          aria-hidden={!showStyleManager}
          sx={{ display: showStyleManager ? "flex" : "none" }}
        >
          <Box>
            <Button
              size="small"
              id="add-style-button"
              variant="contained"
              onClick={handleClick}
              startIcon={<AddIcon />}
            >
              {i18n("add")}
            </Button>
          </Box>

          <section>
            <Typography component="h2" className="kt-options-section-title">
              {i18n("custom_styles")}
            </Typography>
            <Box className="kt-style-grid">
              {customStyles.map((customStyle) => (
                <StyleAccordion
                  key={customStyle.styleSlug}
                  customStyle={customStyle}
                  deleteStyle={deleteStyle}
                  updateStyle={updateStyle}
                />
              ))}
            </Box>
          </section>
          <section>
            <Typography component="h2" className="kt-options-section-title">
              {i18n("builtin_styles")}
            </Typography>
            <Box className="kt-style-grid">
              {builtinStyles.map((customStyle) => (
                <StyleAccordion
                  key={customStyle.styleSlug}
                  customStyle={customStyle}
                  deleteStyle={deleteStyle}
                  updateStyle={updateStyle}
                />
              ))}
            </Box>
          </section>
        </Stack>
      )}
    </Box>
  );
}
