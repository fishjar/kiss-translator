import { SETTINGS_FONT_SIZE, SETTINGS_HELPER_FONT_SIZE } from "./typography";

const NARROW_OPTIONS_MAIN_STYLES = String.raw`
  .kt-overview-top { grid-template-columns: 1fr; }
  .kt-sync-methods { grid-template-columns: 1fr; }
  .kt-style-grid { flex-direction: column; align-items: stretch; }
  .kt-style-grid__column { display: contents; }
  .kt-overview-settings .MuiFormControl-root { grid-template-columns: 1fr; gap: 7px; padding-block: 11px; }
  .kt-overview-settings .MuiInputLabel-root,
  .kt-overview-settings .MuiInputBase-root { grid-column: 1; }
  .kt-overview-settings .MuiInputLabel-root { grid-row: 1; }
  .kt-overview-settings .MuiInputBase-root { grid-row: 2; width: 100%; }
  .kt-settings-row { align-items: flex-start; flex-direction: column; gap: 10px; padding: 14px 15px; }
  .kt-settings-row.kt-settings-row--inline-control { flex-direction: row; align-items: center; }
  .kt-settings-row.kt-settings-row--inline-control .kt-settings-row__control { width: auto; max-width: 58%; justify-content: flex-end; }
  .kt-style-split-group__label { display: none; }
  .kt-settings-card .kt-style-split-group__leading { min-width: 40px; padding-inline: 10px; }
  .kt-style-split-group__leading .MuiButton-startIcon { margin: 0; }
  .kt-style-card { margin-bottom: 0; }
  .kt-settings-row__control { width: 100%; max-width: none; justify-content: stretch; }
  .kt-settings-row__control .kt-settings-select,
  .kt-settings-segmented,
  .kt-settings-range { width: 100%; max-width: none; }
  .kt-settings-segmented > button { padding-inline: 8px; }
  .kt-settings-row--inline .kt-settings-row__control { width: 100%; flex-wrap: wrap; row-gap: 10px; }
  .kt-settings-row--inline .icon-style-control { flex-wrap: wrap; row-gap: 10px; width: 100%; }
  .kt-settings-segmented--trigger { grid-template-columns: repeat(2, minmax(0, 1fr)); display: grid; border-radius: 12px; }
`;

const NARROW_API_LAYOUT_STYLES = String.raw`
  .kt-api-master-detail { grid-template-columns: minmax(0, 1fr); }
`;

const NARROW_PLAYGROUND_STYLES = String.raw`
  .kt-playground-translator.MuiStack-root { grid-template-columns: minmax(0, 1fr); }
  .kt-playground-translator__source,
  .kt-playground-translator__results { grid-column: 1; }
  .kt-playground-config__header { align-items: flex-start; flex-direction: column; gap: 10px; }
  .kt-playground-config__normalize { max-width: 100%; }
`;

export const OPTIONS_STYLES = String.raw`
.kt-options-shell { --kt-settings-font-size: ${SETTINGS_FONT_SIZE}px; --kt-settings-helper-font-size: ${SETTINGS_HELPER_FONT_SIZE}px; --kt-settings-control-width: 260px; min-height: 100vh; background: var(--kt-bg); color: var(--kt-on); }
.kt-options-background { position: relative; z-index: 0; }
.kt-options-mobile-header { display: none; }
.kt-options-layout { min-height: 100vh; display: grid; grid-template-columns: 270px minmax(0, 1fr); }
.kt-options-sidebar {
  width: 270px;
  height: 100vh;
  display: flex;
  flex-direction: column;
  position: sticky;
  top: 0;
  z-index: 20;
  overflow: hidden;
  border-right: 1px solid var(--kt-linev);
  background: var(--kt-bg);
}
.kt-options-brand { min-height: 68px; display: flex; align-items: center; gap: 10px; padding: 14px 22px 10px; color: var(--kt-on); text-decoration: none; }
.kt-options-brand img { border-radius: 9px; }
.kt-options-brand__name { font-size: 14px; font-weight: 700; }
.kt-options-brand__name,
.kt-options-brand__version { display: block; }
.kt-options-brand__version { margin-top: 1px; color: var(--kt-onv); font-size: 10.5px; }
.kt-options-search { display: flex; align-items: center; gap: 10px; margin: 0 14px 12px; padding: 0 7px 0 15px; border-radius: 999px; background: var(--kt-sf3); color: var(--kt-onv); transition: outline-color .15s ease; }
.kt-options-search:focus-within { outline: 3px solid var(--kt-pri); outline-offset: 2px; }
.kt-options-search svg { width: 19px; height: 19px; flex: none; }
.kt-options-search input { width: 100%; min-width: 0; height: 46px; border: 0; outline: 0; background: transparent; font-size: 13px; }
.kt-options-search input::-webkit-search-cancel-button { display: none; }
.kt-options-search__clear { width: 32px; height: 32px; flex: none; display: grid; place-items: center; padding: 0; border: 0; border-radius: 999px; background: transparent; color: var(--kt-onv); cursor: pointer; }
@media (hover: hover) {
  .kt-options-search__clear:hover { background: var(--kt-sf2); color: var(--kt-on); }
}
.kt-m3-root .kt-options-search input:focus { outline: none; }
@supports selector(:focus-visible) {
  .kt-m3-root .kt-options-search input:focus-visible { outline: none; }
}
.kt-options-nav { flex: 1; overflow-y: auto; padding: 2px 14px 22px; }
.kt-options-nav__group { margin-top: 14px; }
.kt-options-nav__group:first-child { margin-top: 0; }
.kt-options-nav__label { margin: 0 14px 6px; color: var(--kt-onv); font-size: 10.5px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
.kt-options-nav__link { min-height: 44px; display: flex; align-items: center; gap: 13px; padding: 0 16px; border-radius: 999px; color: var(--kt-onv); text-decoration: none; font-size: 13px; font-weight: 550; transition: background .3s var(--kt-spring), color .3s, transform .15s; }
button.kt-options-nav__link { width: 100%; border: none; background: transparent; cursor: pointer; text-align: left; }
@media (hover: hover) {
  .kt-options-nav__link:hover { background: var(--kt-sf2); color: var(--kt-on); }
}
.kt-options-nav__link:active { transform: scale(.98); }
.kt-options-nav__link.active { background: var(--kt-pric); color: var(--kt-onpric); font-weight: 650; }
.kt-options-nav__link svg { width: 20px; height: 20px; flex: none; }
.kt-options-nav__empty { padding: 24px 16px; color: var(--kt-onv); font-size: 12px; text-align: center; }
.kt-options-nav__result { margin-bottom: 12px; }
.kt-options-nav__settings { margin: 4px 0 0 26px; padding: 0 0 0 12px; border-left: 1px solid var(--kt-linev); list-style: none; }
.kt-options-nav__setting { display: block; padding: 9px 10px; border-radius: 10px; color: var(--kt-onv); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; text-decoration: none; }
.kt-options-nav__setting:hover, .kt-options-nav__setting[aria-current] { background: var(--kt-sf2); color: var(--kt-on); }
.kt-options-nav__setting mark { border-radius: 3px; background: var(--kt-pric); color: var(--kt-onpric); font-weight: 700; }
.kt-options-nav__match-detail { display: block; margin-top: 3px; font-size: 11px; line-height: 1.5; }
.kt-options-page [data-settings-search-target] { outline: none; isolation: isolate; scroll-margin-block: 100px; }
[data-settings-search-positioned] { position: relative; }
.kt-options-page [data-settings-search-target]::after { content: ""; position: absolute; inset: 0; z-index: 1; border-radius: var(--kt-settings-search-radius, 12px); background: var(--kt-pri); opacity: 0; pointer-events: none; animation: kt-settings-search-highlight 6s ease-in-out; }
@keyframes kt-settings-search-highlight {
  0%, 25%, 100% { opacity: 0; }
  7.5%, 17.5%, 32.5%, 42.5% { opacity: .16; }
  50%, 60% { opacity: .045; }
}
@keyframes kt-settings-search-highlight-static {
  from { opacity: .1; }
  to { opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  /* Keep a temporary static cue instead of the global reduced-motion shortcut. */
  .kt-options-page [data-settings-search-target]::after { animation: kt-settings-search-highlight-static 6s step-end; animation-duration: 6s !important; }
}
.kt-options-sidebar__close { width: 40px; height: 40px; display: grid; place-items: center; position: absolute; top: 14px; right: 12px; z-index: 1; padding: 0; border: 0; border-radius: 999px; background: transparent; color: var(--kt-onv); cursor: pointer; }
@media (hover: hover) {
  .kt-options-sidebar__close:hover { background: var(--kt-sf2); color: var(--kt-on); }
}
.kt-options-sidebar__close svg { width: 22px; height: 22px; }
.kt-options-overlay { display: none; }

.kt-options-main { min-width: 0; padding: 38px clamp(24px, 5vw, 72px) 80px; container-name: options-main; container-type: inline-size; }
.kt-options-main__inner { width: min(790px, 100%); margin: 0 auto; }
.kt-options-main__inner--wide { width: min(1120px, 100%); }
.kt-options-main__inner--full { width: 100%; max-width: none; margin: 0; }
.kt-options-page-header { margin: 0 0 26px; }
.kt-options-page-header h1 { margin: 0; color: var(--kt-on); font-size: clamp(27px, 3vw, 31px); font-weight: 650; letter-spacing: -.035em; line-height: 1.2; }
.kt-options-page-header p { margin: 8px 0 0; color: var(--kt-onv); font-size: 13.5px; line-height: 1.5; }
.kt-options-version-alert { display: flex; align-items: center; gap: 10px; margin-bottom: 18px; padding: 12px 16px; border-radius: 12px; background: var(--kt-sf1); color: var(--kt-onv); font-size: 12px; }
.kt-options-version-alert a { color: inherit; font-weight: 700; }
.kt-options-page { min-width: 0; }

.kt-options-page .MuiAlert-root { border: 0; border-radius: 12px; background: var(--kt-sf1); color: var(--kt-onv); }
.kt-options-page .MuiTextField-root { min-width: 0; }
.kt-options-page .MuiInputLabel-root.MuiInputLabel-shrink { max-width: calc(125% - 24px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kt-options-page .kt-translation-text-field .MuiInputBase-root { min-height: 128px; align-items: flex-start; overflow: visible; padding: 0; border-radius: 16px; }
.kt-options-page .kt-translation-text-field .MuiInputBase-inputMultiline { box-sizing: border-box; padding: 30px 66px 62px 16px; border: 0; outline: 0; background: transparent; line-height: 1.55; }
.kt-options-page .kt-translation-text-field .MuiInputBase-inputMultiline:not([aria-hidden="true"]) { min-height: 128px; }
.kt-options-page .kt-translation-text-field .MuiInputLabel-root { transform: translate(16px, 16px) scale(1); }
.kt-options-page .kt-translation-text-field .MuiInputLabel-root.MuiInputLabel-shrink { transform: translate(16px, 7px) scale(.75); }
.kt-options-page .kt-translation-text-field__actions { position: absolute; right: 24px; bottom: 24px; z-index: 1; }
.kt-options-page .kt-translation-text-field__actions .MuiIconButton-root { width: 34px; height: 34px; background: var(--kt-secc); color: var(--kt-onsecc); }
@media (hover: hover) {
  .kt-options-page .kt-translation-text-field__actions .MuiIconButton-root:hover { background: color-mix(in srgb, var(--kt-onsecc) 8%, var(--kt-secc)); }
}
.kt-options-page .kt-translation-text-field__actions .MuiIconButton-root:focus-visible { background: color-mix(in srgb, var(--kt-onsecc) 10%, var(--kt-secc)); outline: none; box-shadow: inset 0 0 0 3px var(--kt-pri); }
/* forced-colors 域 UA 忽略上方 inset box-shadow，而 outline:none 仍生效
   → 该域键盘焦点零指示。换系统色描边（不写颜色，outline-color 由强制
   引擎接管）；offset -3px 内收，不出 34px 按钮圆外。必须排在其后：同特
   异性靠源码顺序压过 outline:none。上方环若改回描边，本块须一并删除。 */
@media (forced-colors: active) {
  .kt-options-page .kt-translation-text-field__actions .MuiIconButton-root:focus-visible { outline: 3px solid; outline-offset: -3px; }
}
.kt-options-page .kt-translation-text-field__actions .MuiIconButton-root.Mui-disabled { background: var(--kt-sf2); color: var(--kt-line); }
.kt-options-page .kt-translation-text-field--source textarea { caret-color: var(--kt-pri); }
.kt-options-page .kt-translation-text-field--result textarea { cursor: default; }
.kt-options-page .MuiFormControlLabel-root { min-height: 40px; gap: 8px; margin-inline: 0; }
.kt-options-page .MuiFormControlLabel-label { font-size: var(--kt-settings-font-size); font-weight: 550; }
.kt-options-page .MuiAccordion-root { border-radius: 12px !important; background: var(--kt-sf0); }
.kt-options-page .MuiAccordion-root.Mui-expanded { margin-block: 0; }
.kt-options-page .MuiAccordion-root:not(:last-child) { margin-bottom: 8px; }
.kt-options-page .kt-rule-accordion:not(:last-child) { margin-bottom: 8px; }
.kt-options-page .kt-rule-field--locked .MuiFilledInput-root.Mui-disabled { background-color: var(--kt-sf2); }
.kt-options-page .kt-rule-field--locked .MuiInputBase-input.Mui-disabled { -webkit-text-fill-color: var(--kt-onv); color: var(--kt-onv); }
.kt-options-page .kt-rule-field--locked .MuiInputLabel-root.Mui-disabled,
.kt-options-page .kt-rule-field--locked .MuiFormHelperText-root.Mui-disabled { color: var(--kt-onv); }
.kt-options-page .kt-rule-field--jump .MuiInputBase-root { cursor: pointer; }
.kt-options-page .kt-rule-field--jump .MuiInputBase-input.Mui-disabled { pointer-events: none; }
.kt-options-page .MuiAccordionSummary-root { min-height: 58px; padding-inline: 18px; }
.kt-options-page .MuiAccordionSummary-root.kt-rule-summary--with-switch { padding-inline-start: 76px; }
.kt-options-page .MuiButton-root { white-space: nowrap; }
.kt-options-page .MuiSwitch-root.MuiSwitch-sizeSmall { width: 52px; height: 32px; padding: 0; overflow: visible; }
.kt-options-page .MuiSwitch-root.MuiSwitch-sizeSmall .MuiSwitch-switchBase { width: 32px; height: 32px; display: grid; place-items: center; top: 0; left: 0; padding: 0; transform: none; }
.kt-options-page .MuiSwitch-root.MuiSwitch-sizeSmall .MuiSwitch-switchBase.Mui-checked { padding: 0; transform: translateX(20px); }
.kt-options-page .MuiSwitch-root.MuiSwitch-sizeSmall .MuiSwitch-thumb { width: 16px; height: 16px; }
.kt-options-page .MuiSwitch-root.MuiSwitch-sizeSmall .MuiSwitch-switchBase.Mui-checked .MuiSwitch-thumb { width: 24px; height: 24px; }
.kt-options-page .MuiTabs-root { width: fit-content; max-width: 100%; }
.kt-options-page img { max-width: 100%; height: auto; }
.kt-options-page pre,
.kt-options-page table { max-width: 100%; display: block; overflow: auto; }
.kt-options-page pre { padding: 14px; border-radius: 8px; background: var(--kt-sf1); }
.kt-options-page code,
.kt-options-page a { overflow-wrap: anywhere; }
.kt-about-markdown ul,
.kt-about-markdown ol { max-width: 100%; margin-inline: 0; padding-inline-start: 24px; }
.kt-about-markdown li { min-width: 0; overflow-wrap: anywhere; }
.kt-options-page pre > code { min-width: 100%; display: block; overflow-wrap: normal; }
.kt-playground { min-width: 0; container: playground / inline-size; }
.kt-playground__tabs { margin-bottom: 18px; }
.kt-playground-translator.MuiStack-root { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 14px; }
.kt-playground-config { min-width: 0; grid-column: 1 / -1; padding: 18px; border: 1px solid var(--kt-linev); border-radius: 16px; background: var(--kt-sf0); }
.kt-playground-config__header { display: flex; align-items: center; justify-content: space-between; gap: 18px; margin-bottom: 16px; }
.kt-playground-config__copy { min-width: 0; }
.kt-playground-config__copy h2 { margin: 0; color: var(--kt-on); font-size: 14px; font-weight: 700; letter-spacing: -.01em; }
.kt-playground-config__copy p { margin: 4px 0 0; color: var(--kt-onv); font-size: var(--kt-settings-helper-font-size); line-height: 1.45; }
.kt-playground-config__actions { max-width: 100%; flex: 0 0 auto; }
.kt-playground-config__actions .kt-playground-config__normalize { width: fit-content; min-width: 0; flex: 0 1 auto; margin-right: 0; }
.kt-playground-config__actions .MuiIconButton-root { flex: none; }
.kt-playground-config__grid.MuiGrid-container { width: 100%; display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; margin: 0; }
.kt-playground-config__grid.MuiGrid-container > .MuiGrid-item { width: auto; max-width: none; flex-basis: auto; padding: 0 !important; }
.kt-playground-config__grid .MuiSelect-select { text-overflow: ellipsis; }
.kt-playground-config__grid input[readonly] { color: var(--kt-onv); -webkit-text-fill-color: var(--kt-onv); }
.kt-playground-translator__source { min-width: 0; grid-column: 1; }
.kt-playground-translator__results { min-width: 0; grid-column: 2; }
.kt-playground-translator__result { min-width: 0; }
.kt-playground-translator__empty { min-height: 128px; display: grid; place-items: center; padding: 20px; border: 1px dashed var(--kt-linev); border-radius: 16px; background: var(--kt-sf1); color: var(--kt-onv); font-size: 12px; line-height: 1.5; text-align: center; }
.kt-playground-translator__auxiliary { min-width: 0; grid-column: 1 / -1; }
.kt-playground-translator__source .MuiFormControl-root,
.kt-playground-translator__result .MuiFormControl-root { width: 100%; }
.kt-options-section-title { margin: 0 0 10px !important; color: var(--kt-onv); font-size: 11px !important; font-weight: 700 !important; letter-spacing: .08em !important; text-transform: uppercase; }
.kt-settings-section { margin-top: 26px; }
.kt-settings-section:first-child { margin-top: 0; }
.kt-settings-section > h2 { margin: 0 4px 9px; color: var(--kt-on); font-size: 12px; font-weight: 700; letter-spacing: .02em; }
.kt-settings-card { margin: 0; overflow: hidden; padding: 0; border: 1px solid var(--kt-linev); border-radius: 12px; background: var(--kt-sf0); list-style: none; }
.kt-settings-row { min-height: 68px; display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 11px 18px 11px 20px; border-top: 1px solid var(--kt-linev); }
.kt-settings-row:first-child { border-top: 0; }
.kt-settings-row__copy { min-width: 0; flex: 1; }
.kt-settings-row__copy > strong { display: block; color: var(--kt-on); font-size: var(--kt-settings-font-size); font-weight: 650; line-height: 1.35; }
.kt-settings-row__copy > span { display: block; margin-top: 3px; color: var(--kt-onv); font-size: var(--kt-settings-helper-font-size); line-height: 1.4; }
.kt-settings-row__control { width: var(--kt-settings-control-width); min-width: 0; max-width: 58%; display: flex; flex: none; align-items: center; justify-content: flex-end; gap: 8px; }
.kt-settings-row__control > .MuiFormControl-root { width: 100%; }
.kt-settings-row__control .MuiInputBase-root { font-size: var(--kt-settings-font-size); }
.kt-settings-row__control .MuiFilledInput-root { min-height: 44px; }
.kt-settings-row__control .MuiFilledInput-input:not(textarea) { padding-block: 11px; }
.kt-settings-row--stacked { align-items: flex-start; flex-direction: column; gap: 10px; }
.kt-settings-row--stacked .kt-settings-row__control { width: 100%; max-width: none; justify-content: stretch; }
.kt-settings-row--trigger .kt-settings-segmented { width: 100%; }
.kt-settings-row__control .kt-settings-select { width: 100%; min-width: 0; max-width: 100%; }
.kt-settings-select { min-width: 112px; max-width: 260px; }
.kt-settings-select--full { width: 100%; min-width: 0; max-width: none; }
.kt-settings-select .MuiFilledInput-root { border-radius: 12px; }
.kt-settings-select:not(.kt-settings-select--with-label) .MuiFilledInput-root { min-height: 44px; }
.kt-settings-select .MuiSelect-select { color: var(--kt-on); font-size: var(--kt-settings-font-size); text-overflow: ellipsis; }
.kt-settings-select:not(.kt-settings-select--with-label) .MuiSelect-select { padding: 11px 34px 11px 14px; }
/* SettingsSelect 下游菜单几何（真下拉：行高 48 / padding 16 / 间距 12 /
   圆角 4dp，在仓先例 .kt-template-item）；间距 12 为行内间距（同
   .kt-template-item），菜单行彼此贴邻、容器无行间 gap。挂载标记经主题层
   MuiSelect MenuProps.MenuListProps 接线（实例 MenuProps 会整体覆写主题层，
   不得在组件实例挂）；ListSubheader 组头非数据行，不套行几何。 */
.kt-settings-select__menu { padding: 4px; display: flex; flex-direction: column; }
.kt-settings-select__menu .MuiMenuItem-root { min-height: 48px; gap: 12px; padding: 0 16px; border-radius: 4px; }
.kt-settings-segmented { width: 100%; min-width: 0; max-width: 100%; min-height: 44px; gap: 2px; overflow: hidden; padding: 3px; border: 1px solid color-mix(in srgb, var(--kt-linev) 72%, transparent); border-radius: 999px; background: var(--kt-sf0); box-shadow: inset 0 1px 2px rgba(0, 0, 0, .04); }
.kt-settings-segmented > button { min-width: 0; min-height: 36px; flex: 1 1 auto; overflow: hidden; padding: 6px 10px; border: 0 !important; border-radius: 999px !important; color: var(--kt-onv); font-size: var(--kt-settings-font-size); line-height: 20px; text-transform: none; transition: background-color .2s ease, color .2s ease, box-shadow .2s ease; white-space: normal; }
.kt-settings-segmented > button.Mui-selected { background: var(--kt-secc); color: var(--kt-onsecc); font-weight: 650; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--kt-onsecc) 24%, transparent); }
@media (hover: hover) {
  .kt-settings-segmented > button.Mui-selected:hover { background: color-mix(in srgb, var(--kt-onsecc) 8%, var(--kt-secc)); }
}
.kt-settings-segmented__label { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.kt-settings-segmented__checkmark { width: 15px; height: 15px; flex: none; max-width: 0; opacity: 0; transform: scale(.6); margin-right: 0; transition: max-width .2s ease, opacity .15s ease, transform .15s ease, margin-right .2s ease; }
.kt-settings-segmented > button.Mui-selected .kt-settings-segmented__checkmark { max-width: 15px; opacity: 1; transform: scale(1); margin-right: 4px; }
.kt-settings-segmented > button svg { width: 15px; height: 15px; flex: none; }
.kt-settings-segmented > button:focus { outline: none; box-shadow: inset 0 0 0 2px var(--kt-pri); }
.kt-settings-segmented > button.Mui-selected:focus { box-shadow: inset 0 0 0 2px var(--kt-onsecc); }
@supports selector(:focus-visible) {
  .kt-settings-segmented > button:focus { box-shadow: none; }
  .kt-settings-segmented > button.Mui-selected:focus { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--kt-onsecc) 24%, transparent); }
  .kt-settings-segmented > button:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--kt-pri); }
  .kt-settings-segmented > button.Mui-selected:focus-visible { box-shadow: inset 0 0 0 2px var(--kt-onsecc); }
}
@supports (box-shadow: inset 0 0 0 2px color-mix(in srgb, red 50%, transparent)) {
  .kt-settings-segmented > button:focus-visible { box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--kt-pri) 58%, transparent); }
  .kt-settings-segmented > button.Mui-selected:focus-visible { box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--kt-onsecc) 55%, transparent); }
}
/* forced-colors 域 UA 丢弃 box-shadow 焦点环：未选按钮走系统色 outline，
   选中按钮走 Highlight 描边（无论是否聚焦，UA 已接管底色故须显式描边方可辨），
   三者均关 box-shadow 防止与 outline 双显。必须排在默认 :focus-visible 之后。 */
@media (forced-colors: active) {
  .kt-settings-segmented > button.Mui-selected { outline: 2px solid Highlight; outline-offset: -2px; box-shadow: none; }
  .kt-settings-segmented > button:focus-visible { outline: 3px solid; outline-offset: -3px; box-shadow: none; }
  .kt-settings-segmented > button.Mui-selected:focus-visible { outline: 3px solid Highlight; outline-offset: -3px; box-shadow: none; }
}
.kt-settings-range { width: 100%; min-width: 0; display: grid; grid-template-columns: minmax(100px, 1fr) max-content; align-items: center; gap: 12px; }
.kt-settings-range .MuiSlider-root { color: var(--kt-pri); }
.kt-settings-range output { min-width: 72px; padding: 6px 9px; border-radius: 8px; background: var(--kt-sf2); color: var(--kt-onv); font-family: ui-monospace, monospace; font-size: var(--kt-settings-font-size); text-align: center; white-space: nowrap; }
.kt-settings-icon-color { width: 100%; min-width: 0; }
.kt-settings-color-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; width: 100%; }
.kt-settings-color-badge { display: inline-flex; flex: none; align-items: center; gap: 8px; padding: 5px 12px 5px 8px; border-radius: 999px; background: var(--kt-sf2); color: var(--kt-on); font-family: ui-monospace, Consolas, monospace; font-size: 12px; font-weight: 600; }
.kt-settings-color-badge__swatch { width: 16px; height: 16px; border-radius: 50%; flex: none; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .15); }
.kt-settings-presets-title { margin-bottom: 14px; color: var(--kt-onv); font-size: 12.5px; font-weight: 500; }
.kt-settings-icon-presets { display: flex; flex-wrap: wrap; gap: 10px; }
.kt-settings-preset-chip { display: inline-flex; align-items: center; gap: 8px; padding: 7px 14px; border: 1px solid color-mix(in srgb, var(--kt-linev) 72%, transparent); border-radius: 10px; background: var(--kt-sf2); color: var(--kt-on); font: inherit; white-space: nowrap; cursor: pointer; transition: background-color .15s ease, border-color .15s ease, transform .15s ease; }
.kt-settings-preset-chip:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--kt-pri); }
.kt-settings-preset-chip[aria-pressed="true"] { border-color: var(--kt-onsecc); background: var(--kt-secc); color: var(--kt-onsecc); }
/* forced-colors 域 UA 丢弃上方 box-shadow 环并接管自定义底色/描边：焦点与选中
   双双归零，故补 outline 兜底；焦点走 outline（不写颜色，描边色交强制
   引擎），选中正交地走 border＋系统 Highlight，focused+pressed 同时可见。
   必须排在默认 :focus-visible 之后：同特异度靠源码顺序压过 outline:none。
   与 translation-field actions 的 forced-colors 块同范式。 */
@media (forced-colors: active) {
  .kt-settings-preset-chip[aria-pressed="true"] { border: 2px solid Highlight; }
  .kt-settings-preset-chip:focus-visible { outline: 3px solid; outline-offset: -3px; box-shadow: none; }
}
@media (hover: hover) {
  .kt-settings-preset-chip:not([aria-pressed="true"]):hover { border-color: var(--kt-onv); }
  .kt-settings-preset-chip:hover { transform: translateY(-1px); }
}
.kt-settings-preset-chip__dot { width: 13px; height: 13px; border-radius: 50%; flex: none; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .15); }
.kt-settings-preset-chip__name { font-size: 12px; font-weight: 500; }
.kt-settings-segmented--small { min-height: 38px; }
.kt-settings-segmented--small > button { min-height: 28px; padding: 5px 14px; font-size: 12.5px; }
.kt-settings-segmented--small .kt-settings-segmented__label { white-space: nowrap; }
.kt-settings-row--inline .kt-settings-row__control { width: auto; max-width: 100%; }
.kt-settings-keys { display: inline-flex; align-items: center; gap: 5px; }
.kt-settings-keys kbd { min-width: 28px; padding: 3px 7px; border: 1px solid var(--kt-linev); border-bottom-width: 2px; border-radius: 7px; background: var(--kt-sf0); color: var(--kt-on); font-family: ui-monospace, monospace; font-size: var(--kt-settings-font-size); text-align: center; }
.kt-settings-keys--empty { color: var(--kt-onv); }
.kt-settings-advanced-shell { margin-top: 18px; }
.kt-settings-advanced.MuiAccordion-root,
.kt-settings-advanced.MuiAccordion-root.Mui-expanded { margin: 0; overflow: hidden; border: 1px solid var(--kt-linev); border-radius: 12px !important; background: var(--kt-sf0); }
.kt-settings-advanced .MuiAccordionSummary-root { min-height: 52px; padding: 0 18px; color: var(--kt-pri); font-size: var(--kt-settings-font-size); font-weight: 700; }
.kt-settings-advanced .MuiAccordionSummary-content { margin-block: 12px; }
.kt-settings-advanced .MuiAccordionSummary-expandIconWrapper { color: var(--kt-pri); }
.kt-settings-advanced .kt-settings-advanced__content { padding: 4px 12px 14px; border-top: 1px solid var(--kt-linev); animation: kt-m3-rise .3s var(--kt-spring); }
.kt-settings-advanced-shell--rows .kt-settings-advanced__content { padding: 0; }
.kt-settings-advanced__rows { margin: 0; padding: 0; list-style: none; }
.kt-settings-advanced__content > .MuiTextField-root { width: 100%; margin-top: 12px; }
.kt-settings-card .MuiButton-root { padding-inline: 15px; }
.kt-settings-card .MuiSwitch-root { margin-inline: 2px; }
.kt-shortcut-input--compact { width: 100%; min-width: 0; align-items: center; }
.kt-shortcut-input--compact .MuiTextField-root { min-width: 0; }
.kt-shortcut-input--compact .MuiFilledInput-root { min-height: 44px; border-radius: 12px; }
.kt-shortcut-input--compact .MuiFilledInput-input { padding-block: 11px; font-family: ui-monospace, monospace; font-size: var(--kt-settings-font-size); }
.kt-shortcut-input--compact .MuiIconButton-root { width: 44px; height: 44px; flex: none; }
.kt-style-manager { margin-top: 20px; }
/* 样式库操作簇：胶囊按钮组（假分体·两成员各扛恒定义）。M3 无一等分体
   按钮，此为官方替代「独立按钮成组」的胶囊收紧项目扩展组件（M3 分体按钮变体）。
   外 full 内 4px 收口；状态层/焦点环交成员 MUI Button，组壳不造环。 */
.kt-style-split-group { display: inline-flex; align-items: stretch; gap: 2px; }
.kt-style-split-group .MuiButton-root { min-height: 40px; }
.kt-style-split-group__leading { border-radius: 9999px 4px 4px 9999px; }
.kt-settings-card .kt-style-split-group__trailing { border-radius: 4px 9999px 9999px 4px; min-width: 40px; padding-inline: 10px; }
.kt-style-split-group__trailing svg { transition: transform .2s cubic-bezier(.4, 0, .2, 1); }
.kt-style-split-group__trailing[aria-expanded="true"] svg { transform: rotate(180deg); }
/* ── 确定性双列瀑布流：显式双列按数据序对半切分分布（左列前 ⌈n/2⌉、右列
   余下）——既杜绝 CSS 多列平衡在 ≤2 项时全堆左列的退化，又保证窄屏列容器
   display:contents 展平后 DOM 文档序＝数据序（视觉＝Tab＝读屏序）；
   窄屏交叉轴 stretch 满宽、卡宽恒不变（展开只变高） ── */
.kt-style-grid { display: flex; align-items: flex-start; gap: 16px; }
.kt-style-grid__column { min-width: 0; flex: 1 1 0; }
/* 卡片 */
.kt-style-card { width: 100%; margin-bottom: 14px; background: var(--kt-bg); border: 1px solid var(--kt-linev); border-radius: 12px; overflow: hidden; transition: border-color .15s; }
.kt-style-card.is-expanded { border-color: color-mix(in srgb, var(--kt-pri) 45%, var(--kt-linev)); }
/* header：收起态恒定 46px（名字区 + 「译文」演示 + 箭头钮）；展开态名称
   原地转为规范输入框（56px），header 放高容纳、不再溢出容器 */
.kt-style-card__header { height: 46px; padding: 0 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.kt-style-card.is-expanded .kt-style-card__header { height: auto; min-height: 46px; padding-block: 8px; border-bottom: 1px solid var(--kt-linev); }
.kt-style-card__name-text { min-width: 0; flex: 1; overflow: hidden; font-size: 13px; font-weight: 700; color: var(--kt-on); text-overflow: ellipsis; white-space: nowrap; }
/* 名称类字段：沿用项目既定家族（Apis apiName / Prompts prompt_name 同款
   TextField size="small" filled 形态），不做自定几何——手柄体系仅接
   多行代码框，名称框无手柄 */
/* 可收缩定形：flex-basis 160 承接原定宽上限语义（宽列几何零变化）+
   min-width:0——窄列下名称框 ellipsis 收缩让位，演示与箭头钮恒在场
   （demo flex-shrink:0，硬 min-width 下限会复现 overflow:hidden 裁切） */
.kt-style-card__name-input { flex: 0 1 160px; min-width: 0; }
/* 「译文」演示：唯一实时样式载体；固定块轴 32px（与共享预览同源，用户
   line-height/font-size 不得撑高演示、推动编辑区其他元素）；
   contain:paint 沙箱裁剪 position:fixed 类危险声明 */
.kt-style-card__demo { flex-shrink: 0; min-width: 0; max-width: 45%; height: 32px; padding: 2px 6px; margin: -2px -6px; overflow: hidden; font-size: 14px; white-space: nowrap; contain: paint; cursor: default; }
.kt-style-card__demo.is-invalid .kt-style-demo { color: var(--kt-err) !important; text-decoration: underline wavy var(--kt-err) !important; }
/* 箭头钮：180° 旋转与 aria-expanded 同步；State Layer 瞬时反馈（hover
   0.08 / active 0.12 半透明叠加）。图标着色消费 --kt-icon accent 体系
   （与 src/components/icons 组件库同口径，变量缺失时回退 --kt-onv）；焦点环对齐其自绘控件范式（outline:none +
   box-shadow 主色环，forced-colors 换 outline 不写色） */
.kt-style-card__toggle { position: relative; overflow: visible; display: flex; align-items: center; justify-content: center; flex-shrink: 0; padding: 4px; border: none; border-radius: 4px; background: transparent; color: var(--kt-icon, var(--kt-onv)); cursor: pointer; }
.kt-style-card__toggle .m3-state-layer { position: absolute; inset: 0; border-radius: inherit; pointer-events: none; overflow: hidden; }
.kt-style-card__toggle .m3-state-layer::before { content: ""; position: absolute; inset: 0; background-color: currentColor; opacity: 0; transition: opacity .15s var(--kt-spring, cubic-bezier(.3, 1.4, .4, 1)); }
.kt-style-card__toggle:hover .m3-state-layer::before { opacity: .08; }
.kt-style-card__toggle:active .m3-state-layer::before { opacity: .12; }
.kt-style-card__toggle:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--kt-pri); }
@media (forced-colors: active) { .kt-style-card__toggle:focus-visible { outline: 3px solid; outline-offset: -3px; box-shadow: none; } }
.kt-style-card__toggle svg { width: 18px; height: 18px; transform: rotate(0deg); transition: transform .2s cubic-bezier(.4, 0, .2, 1); }
.kt-style-card.is-expanded .kt-style-card__toggle svg { transform: rotate(180deg); }
/* body：代码框（CodeField 多行 + 通用拉伸手柄）+ 底部按钮行 */
.kt-style-card__body { padding: 10px 14px; }
.kt-style-card__code-field { width: 100%; }
.kt-style-card__footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
/* 模板选择模态：列表容器按长数据列表框纪律（N>5：max-height 280 +
   纵向滚动；overscroll contain 物理隔离滚动误关；横向溢出钳制——行内容
   收缩由 min-width:0 纪律承担，绝不出现横向滚动条） */
.kt-template-list { max-width: 100%; min-width: 0; max-height: 280px; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; }
/* 选项行：几何（行高 48 / padding 16 / 间距 12 / 圆角 4dp）。
   焦点环范式同箭头钮（自绘控件口径）；state-layer 过渡
   opacity .15s var(--kt-spring) 带字面回退——Portal 内 .kt-m3-root 变量不可解析 */
.kt-template-item { position: relative; min-width: 0; min-height: 48px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 16px; border-radius: 4px; cursor: pointer; }
.kt-template-item .m3-state-layer { position: absolute; inset: 0; border-radius: inherit; pointer-events: none; overflow: hidden; }
.kt-template-item .m3-state-layer::before { content: ""; position: absolute; inset: 0; background-color: currentColor; opacity: 0; transition: opacity .15s var(--kt-spring, cubic-bezier(.3, 1.4, .4, 1)); }
.kt-template-item:hover .m3-state-layer::before { opacity: .08; }
.kt-template-item:active .m3-state-layer::before { opacity: .12; }
/* 焦点环内嵌口径（同 m3.js 手柄注释的相邻盒论证）：模板行彼此贴邻且
   列表/Paper overflow 裁剪外扩环——外环上下被邻行压住、左右被容器缘裁掉
   （浏览器实测：上下缺角、左右几乎不可见）；inset 2px 主色环贴边完整可见。 */
.kt-template-item:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--kt-pri); }
@media (forced-colors: active) { .kt-template-item:focus-visible { outline: 3px solid; outline-offset: -3px; box-shadow: none; } }
/* ✕ 关闭钮：Dialog Portal 在 .kt-m3-root 之外（全局环规则不可达），Paper
   根已重定 --kt-pri；有语义必有环，范式对齐同文件自绘控件。 */
.kt-template-modal__close:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--kt-pri); }
@media (forced-colors: active) { .kt-template-modal__close:focus-visible { outline: 3px solid; outline-offset: -3px; box-shadow: none; } }
/* 旧内核兜底：模板行与 ✕ 关闭钮在 Dialog Portal 内（.kt-m3-root
   之外），旧内核既无基格 :focus 环可依赖、:focus-visible 规则又因未知伪类
   整条丢弃 → 零指示；@supports not 块现代内核整块跳过（行为零变化），形态
   各自对齐上方现代环（模板行内嵌、关闭钮外扩）。旧内核 forced-colors 场景
   由系统配色天然提供焦点指示，不另加同构块。 */
@supports not selector(:focus-visible) {
  .kt-template-item:focus { outline: none; box-shadow: inset 0 0 0 2px var(--kt-pri); }
  .kt-template-modal__close:focus { outline: none; box-shadow: 0 0 0 2px var(--kt-pri); }
}
.kt-template-item__name { min-width: 0; overflow: hidden; font-size: 13px; color: var(--kt-on); text-overflow: ellipsis; white-space: nowrap; }
.kt-overview-top { display: grid; grid-template-columns: 1.35fr 1fr; gap: 14px; margin-bottom: 20px; }
.kt-overview-hero { min-height: 200px; display: flex; flex-direction: column; position: relative; padding: 24px; border-radius: 16px; background: var(--kt-pric); color: var(--kt-onpric); overflow: hidden; }
.kt-overview-hero__header { display: flex; align-items: center; gap: 13px; }
.kt-overview-hero__icon { width: 48px; height: 48px; display: grid; place-items: center; border-radius: 16px; background: var(--kt-pri); color: var(--kt-onpri); }
.kt-overview-hero__icon svg { width: 26px; height: 26px; }
.kt-overview-hero__copy { min-width: 0; flex: 1; }
.kt-overview-hero__title { display: block; font-size: 17px; font-weight: 700; }
.kt-overview-hero__subtitle { display: block; margin-top: 3px; font-size: 11.5px; opacity: .75; }
.kt-overview-hero__summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: auto; padding-top: 20px; }
.kt-overview-hero__summary-item { min-width: 0; padding: 10px 12px; border-radius: 12px; background: color-mix(in srgb, var(--kt-sf0) 45%, transparent); }
.kt-overview-hero__summary-item span { display: block; overflow: hidden; font-size: 9.5px; opacity: .75; text-overflow: ellipsis; white-space: nowrap; }
.kt-overview-hero__summary-item strong { display: block; margin-top: 3px; overflow: hidden; font-size: 11.5px; text-overflow: ellipsis; white-space: nowrap; }
.kt-overview-shortcuts { padding: 20px; border-radius: 16px; background: var(--kt-sf1); }
.kt-overview-shortcuts h2 { margin: 0 0 12px; font-size: 13px; font-weight: 700; }
.kt-overview-shortcut { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 25px; color: var(--kt-onv); font-size: 11.5px; }
.kt-overview-shortcut__keys { display: flex; gap: 4px; }
.kt-overview-shortcut kbd { min-width: 24px; padding: 2px 5px; border: 1px solid var(--kt-linev); border-bottom-width: 2px; border-radius: 6px; background: var(--kt-sf0); color: var(--kt-on); font-family: ui-monospace, monospace; font-size: 9.5px; text-align: center; }
.kt-overview-settings > .MuiGrid-container { width: 100%; display: block; overflow: hidden; margin: 0; padding: 0; border: 1px solid var(--kt-linev); border-radius: 12px; background: var(--kt-sf0); }
.kt-overview-settings > .MuiGrid-container > .MuiGrid-item { width: 100%; max-width: none; min-height: 64px; display: flex; align-items: stretch; padding: 0 !important; border-bottom: 1px solid var(--kt-linev); }
.kt-overview-settings > .MuiGrid-container > .MuiGrid-item:last-child { border-bottom: 0; }
.kt-overview-settings .MuiFormControl-root { width: 100%; min-height: 63px; display: grid; grid-template-columns: minmax(0, 1fr) var(--kt-settings-control-width); align-items: center; column-gap: 18px; padding: 8px 12px 8px 16px; }
.kt-overview-settings .MuiInputLabel-root,
.kt-overview-settings .MuiInputLabel-root.MuiInputLabel-shrink { max-width: none; grid-column: 1; grid-row: 1; position: static; overflow: visible; transform: none; color: var(--kt-on); font-size: var(--kt-settings-font-size); font-weight: 600; white-space: normal; pointer-events: none; }
.kt-overview-settings .MuiInputBase-root { grid-column: 2; grid-row: 1; margin: 0; font-size: var(--kt-settings-font-size); }
.kt-overview-settings .MuiFilledInput-root { min-height: 44px; }
.kt-overview-settings .MuiFilledInput-input { padding-block: 11px; }
.kt-overview-settings .MuiFormHelperText-root { grid-column: 1 / -1; margin-inline: 0; }

.kt-api-master-detail { min-width: 0; }
.kt-api-list { margin: 0; padding: 0; list-style: none; scrollbar-gutter: stable; }
.kt-api-list__item,
.kt-api-list__card { min-width: 0; width: 100%; }
.kt-api-provider-icon { width: 38px !important; height: 38px !important; border: 1px solid var(--kt-linev); border-radius: 50%; background: #fff; }
.kt-api-detail { min-width: 0; animation: kt-m3-rise .35s var(--kt-spring); }
.kt-service-card { min-width: 0; padding: 22px; border: 1px solid var(--kt-linev); border-radius: 16px; background: var(--kt-sf0); }
.kt-service-test__actions { padding-top: 16px; border-top: 1px solid var(--kt-linev); }
.kt-api-detail__header { padding-bottom: 16px; border-bottom: 1px solid var(--kt-linev); }
.kt-api-detail__footer { padding-top: 16px; border-top: 1px solid var(--kt-linev); }
.kt-api-detail__footer > :last-child { margin-inline-start: auto !important; }
.kt-api-detail__primary-actions,
.kt-api-detail__secondary-actions,
.kt-api-detail__status-actions { flex-wrap: wrap; }
.kt-sync-methods { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.kt-sync-method { min-height: 116px; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 16px; border: 1px solid var(--kt-linev); border-radius: 12px; background: var(--kt-sf0); box-shadow: inset 0 0 0 0 transparent; color: var(--kt-on); cursor: pointer; text-align: left; transition: border-color .3s, background-color .3s, box-shadow .3s, color .3s, transform .15s; }
.kt-sync-method:active { transform: scale(.98); }
.kt-sync-method[aria-checked="true"] { border-color: var(--kt-secc); background: var(--kt-secc); box-shadow: inset 0 0 0 1px var(--kt-secc); color: var(--kt-onsecc); }
.kt-sync-method svg { width: 25px; height: 25px; color: var(--kt-pri); }
.kt-sync-method[aria-checked="true"] svg { color: currentColor; }
.kt-sync-method__name { font-size: var(--kt-settings-font-size); font-weight: 700; }
.kt-sync-method__description { color: var(--kt-onv); font-size: var(--kt-settings-helper-font-size); line-height: 1.4; transition: color .3s ease, opacity .3s ease; }
.kt-sync-method[aria-checked="true"] .kt-sync-method__description { color: inherit; }
.kt-word-card { margin-bottom: 9px !important; }
.kt-word-card .MuiAccordionSummary-content { min-width: 0; }
.kt-word-toolbar { padding: 10px 12px; border-radius: 12px; background: var(--kt-sf1); }
.kt-word-export-more { display: flex; flex-wrap: wrap; gap: 8px; margin-top: -14px; padding: 12px; border: 1px solid var(--kt-linev); border-radius: 12px; background: var(--kt-sf0); animation: kt-m3-rise .3s var(--kt-spring); }
.kt-word-card__summary { min-width: 0; display: flex; flex: 1; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.kt-word-card__copy { min-width: 0; flex: 1 1 180px; }
.kt-word-card__word-row { min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.kt-word-card__word-row > strong { min-width: 0; max-width: 100%; overflow: hidden; font-size: 15px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.kt-word-card.Mui-expanded .kt-word-card__word-row > strong { overflow: visible; text-overflow: clip; white-space: normal; overflow-wrap: anywhere; }
.kt-word-card__word-row > span { min-width: 0; max-width: 100%; color: var(--kt-onv); font-family: ui-monospace, monospace; font-size: 10.5px; overflow-wrap: anywhere; }
.kt-word-card__word-row > em { padding: 2px 7px; border-radius: 999px; background: var(--kt-terc); color: var(--kt-onterc); font-size: 9.5px; font-style: normal; font-weight: 700; }
.kt-word-card__copy > small { max-width: 540px; display: block; margin-top: 4px; overflow: hidden; color: var(--kt-onv); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.kt-word-card__summary > time { max-width: 100%; flex: none; color: var(--kt-onv); font-family: ui-monospace, monospace; font-size: 10px; overflow-wrap: anywhere; }
.kt-word-card__source { color: var(--kt-onv); }
.kt-word-card__source-title { margin-bottom: 6px !important; color: var(--kt-on); font-weight: 700 !important; }
.kt-word-card__source-content { padding: 12px 14px; border-radius: 10px; background: var(--kt-sf1); }
.kt-word-card__source-item { margin: 4px 0 0 !important; font-size: 12px !important; line-height: 1.5 !important; overflow-wrap: anywhere; }
.kt-word-card__source-item strong { color: var(--kt-on); font-weight: 650; }
.kt-word-card__source-item a { overflow-wrap: anywhere; }
.kt-word-empty { min-height: 220px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 28px; border: 1px dashed var(--kt-linev); border-radius: 16px; background: var(--kt-sf1); color: var(--kt-onv); text-align: center; }
.kt-word-empty svg { width: 34px; height: 34px; color: var(--kt-pri); }
.kt-word-empty strong { color: var(--kt-on); font-size: 14px; }
.kt-word-empty span { max-width: 360px; font-size: 12px; line-height: 1.5; }
.kt-about-hero { min-height: 390px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 42px 24px; text-align: center; }
.kt-about-hero__logo { border-radius: 16px; box-shadow: var(--kt-shadow-1); }
.kt-about-hero h2 { margin: 18px 0 0; color: var(--kt-on); font-size: 21px; font-weight: 750; letter-spacing: -.02em; }
.kt-about-hero h2 span { font-weight: 650; }
.kt-about-hero__version { margin-top: 7px; padding: 4px 10px; border-radius: 999px; background: var(--kt-sf2); color: var(--kt-onv); font-family: ui-monospace, monospace; font-size: 10px; font-weight: 700; }
.kt-about-hero p { max-width: 390px; margin: 13px 0 0; color: var(--kt-onv); font-size: 13px; line-height: 1.55; }
.kt-about-hero small { margin-top: 5px; color: var(--kt-onv); font-size: 11px; }
.kt-about-hero__actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 19px; }
.kt-about-details { margin-top: 0; }
.kt-about-details .kt-settings-advanced .kt-settings-advanced__content { padding: 0; }
.kt-about-loading { min-height: 120px; display: grid; place-items: center; }
.kt-about-markdown { padding: 20px; }

@media (min-width: 1180px) {
  /* A sticky sidebar can shift at the bottom of a fractional-height page. */
  .kt-options-sidebar { position: fixed; left: 0; }
  .kt-options-main { grid-column: 2; }
}

@media (max-width: 1179px) {
  .kt-options-layout { display: block; }
  .kt-options-mobile-header { min-height: 62px; display: flex; align-items: center; gap: 10px; position: sticky; top: 0; z-index: 30; padding: 8px 14px; border-bottom: 1px solid var(--kt-linev); background: var(--kt-bg); backdrop-filter: blur(14px); }
  .kt-options-mobile-header__name { flex: 1; font-size: 14px; font-weight: 700; }
  .kt-options-sidebar { position: fixed; left: 0; transform: translateX(-105%); transition: transform .35s var(--kt-spring); box-shadow: var(--kt-shadow-2); }
  .kt-options-sidebar--open { transform: translateX(0); }
  .kt-options-sidebar--open .kt-options-brand { padding-right: 60px; }
  .kt-options-overlay { display: block; position: fixed; inset: 0; z-index: 15; border: 0; background: rgba(0, 0, 0, .35); opacity: 0; pointer-events: none; transition: opacity .25s; }
  .kt-options-overlay--open { opacity: 1; pointer-events: auto; }
  .kt-options-main { padding: 26px 18px 60px; }
  @supports (background: color-mix(in srgb, white 92%, transparent)) {
    .kt-options-mobile-header { background: color-mix(in srgb, var(--kt-bg) 92%, transparent); }
  }
}

@media (max-width: 620px) {
  .kt-options-main { padding-inline: 14px; }
}

@container options-main (max-width: 620px) {
${NARROW_OPTIONS_MAIN_STYLES}
}

@container options-main (max-width: 720px) {
${NARROW_API_LAYOUT_STYLES}
}

@container playground (max-width: 760px) {
${NARROW_PLAYGROUND_STYLES}
}

@supports not (container-type: inline-size) {
  /* Add the mobile main's 36px horizontal padding to each content breakpoint.
     The desktop layout starts with 792px of content, above all three cutoffs. */
  @media (max-width: 656px) {
${NARROW_OPTIONS_MAIN_STYLES}
  }
  @media (max-width: 756px) {
${NARROW_API_LAYOUT_STYLES}
  }
  @media (max-width: 796px) {
${NARROW_PLAYGROUND_STYLES}
  }
}
`;
