import { panelCursor } from "../../styles/cursors";
import { TRANBOX_FONT_COARSE_TOUCH_TARGET } from "./tranboxTouchTarget";

export const TRANSLATION_PANEL_STYLES = String.raw`
.kt-translation-panel { overflow: visible; border: 1px solid var(--kt-linev); border-radius: 16px !important; background: var(--kt-sf0) !important; color: var(--kt-on); box-shadow: var(--kt-shadow-2); }
.kt-translation-panel__body { min-width: 0; border-radius: 0 0 16px 16px; background: var(--kt-sf0); overflow-x: hidden; word-break: break-word; scrollbar-width: thin; scrollbar-color: var(--kt-onv) var(--kt-sf0); }
.kt-translation-panel__body::-webkit-scrollbar { width: 10px; height: 10px; }
.kt-translation-panel__body::-webkit-scrollbar-track { background: var(--kt-sf0); }
.kt-translation-panel__body::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--kt-on) 24%, transparent); border-radius: 999px; border: 2px solid var(--kt-sf0); }
.kt-translation-panel__body::-webkit-scrollbar-thumb:hover { background: color-mix(in srgb, var(--kt-on) 36%, transparent); }
.kt-translation-panel--embedded { border: 0; border-radius: 0 !important; box-shadow: none; }
.kt-translation-panel--embedded .kt-translation-panel__body { border-radius: 0; }
.KT-draggable-body { padding-bottom: 8px; }
.KT-draggable-body > .kt-translation-panel__body { border-radius: 0 0 8px 8px; clip-path: inset(0 round 0 0 8px 8px); }
.kt-tranbox-header { box-sizing: border-box; min-height: 42px; display: flex; align-items: center; gap: 6px; position: relative; padding: 3px 8px 4px 10px; border-bottom: 1px solid var(--kt-linev); border-radius: 16px 16px 0 0; background: var(--kt-sf0); color: var(--kt-on); }
.kt-tranbox-header__drag { display: flex; color: var(--kt-onv); cursor: ${panelCursor("move")}; }
.kt-tranbox-header__drag svg { width: 19px; height: 19px; }
.kt-tranbox-header__brand { min-width: 0; flex: 1; display: flex; align-items: center; gap: 7px; overflow: hidden; }
.kt-tranbox-header__logo { width: 22px; height: 22px; flex: none; display: grid; place-items: center; border-radius: 7px; background: var(--kt-sf1); }
.kt-tranbox-header__title { min-width: 0; overflow: hidden; color: var(--kt-onv); font-size: 14px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.kt-tranbox-header__actions { display: flex; flex: none; align-items: center; gap: 1px; }
.kt-tranbox-header .MuiIconButton-root { width: 34px; height: 34px; }
.kt-tranbox-header .MuiIconButton-root svg { width: 18px; height: 18px; }
.kt-tranbox-header--compact { flex: none; min-height: 0; padding: 8px 0; border: 0; border-radius: 0; }
.kt-tranbox-header--compact .MuiIconButton-root { width: 40px; height: 40px; }
.kt-tranbox-header .MuiIconButton-root[aria-pressed="true"] { background: var(--kt-secc); color: var(--kt-onsecc); }
@media (hover: hover) {
  .kt-tranbox-header .MuiIconButton-root[aria-pressed="true"]:hover { background: color-mix(in srgb, var(--kt-onsecc) 8%, var(--kt-secc)); }
}
.kt-tranbox-header .MuiIconButton-root[aria-pressed="true"]:focus-visible,
.kt-tranbox-header .MuiIconButton-root[aria-pressed="true"]:active { background: color-mix(in srgb, var(--kt-onsecc) 10%, var(--kt-secc)); }
.kt-tranbox-header__menu { box-sizing: border-box; min-width: min(206px, calc(100vw - 16px)); max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); display: flex; flex-direction: column; position: absolute; top: 48px; right: 42px; z-index: 4; overflow-x: hidden; overflow-y: auto; padding: 8px 0; border: 1px solid var(--kt-linev); border-radius: 4px; background: var(--kt-sf0); box-shadow: var(--kt-shadow-2); }
.kt-tranbox-header__menu button { min-height: 48px; flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 0 16px; border: 0; background: transparent; color: var(--kt-on); cursor: pointer; font: inherit; font-size: 11.5px; text-align: left; }
/* 本菜单 overflow-x: hidden：外扩 outline（offset 2px）会被切掉左右只余上下，
   故手写项统一改内嵌环；forced-colors 域 box-shadow 被忽略，回落系统色内描边。 */
.kt-tranbox-header__menu button:focus-visible { outline: none; box-shadow: inset 0 0 0 3px var(--kt-pri); }
@media (forced-colors: active) {
  .kt-tranbox-header__menu button:focus-visible { outline: 3px solid; outline-offset: -3px; box-shadow: none; }
}
.kt-tranbox-header__menu button[aria-checked="true"] { background: transparent; }
.kt-tranbox-header__menu button:disabled { opacity: .5; cursor: default; }
@media (hover: hover) {
  .kt-tranbox-header__menu button:not(:disabled):hover { background: color-mix(in srgb, currentColor 8%, transparent); }
}
.kt-tranbox-header__menu svg { width: 18px; height: 18px; flex: none; }
.kt-tranbox-header__menu-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 字号行几何与 .kt-tranbox-header__menu button 基线逐值同步（行高、字号、间距、左内距），
   基线演进时两处需同改；左内距对齐决定前置图标与标题的起始列。
   右内距承接粗指针 48px 垫片自按钮左缘外扩的余量，菜单 overflow-x: hidden 下不足即被裁切。 */
.kt-tranbox-header__font-size { display: flex; align-items: center; flex-shrink: 0; gap: 12px; padding: 0 24px 0 16px; min-height: 48px; font-size: 11.5px; }
.kt-tranbox-header__font-size > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.kt-tranbox-header__font-size-capsule { flex: none; display: flex; align-items: center; gap: 2px; min-height: 24px; border-radius: 9999px; border: 1px solid var(--kt-linev); background: var(--kt-sf1); }
.kt-tranbox-header__font-size-capsule button { position: relative; justify-content: center; width: 24px; height: 24px; min-width: 24px; min-height: 24px; padding: 0; }
.kt-tranbox-header__font-size-capsule button:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--kt-pri); }
@media (forced-colors: active) {
  .kt-tranbox-header__font-size-capsule button:focus-visible { outline: 2px solid CanvasText; outline-offset: -2px; box-shadow: none; }
}
.kt-tranbox-header__font-size-capsule button:first-child { border-radius: 9999px 4px 4px 9999px; }
.kt-tranbox-header__font-size-capsule button:last-child { border-radius: 4px 9999px 9999px 4px; }
.kt-tranbox-header__font-size-capsule button svg { width: 16px; height: 16px; }
.kt-tranbox-header__font-size-capsule output { position: absolute; width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.kt-tranbox-header__menu .kt-tranbox-header__font-size-capsule button:disabled { opacity: .38; cursor: default; }
@media (hover: hover) {
  .kt-tranbox-header__menu .kt-tranbox-header__font-size-capsule button:not(:disabled):hover { background: color-mix(in srgb, currentColor 8%, transparent); color: var(--kt-on); }
  .kt-tranbox-header__menu .kt-tranbox-header__font-size-capsule button:disabled:hover { background: transparent; }
}
.kt-tranbox-header__menu .kt-tranbox-header__font-size-capsule button:not(:disabled):active { background: color-mix(in srgb, currentColor 12%, transparent); }
@media (pointer: coarse) {
  .kt-tranbox-header__font-size-capsule button::after {
    content: '';
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    min-width: ${TRANBOX_FONT_COARSE_TOUCH_TARGET}px;
    min-height: ${TRANBOX_FONT_COARSE_TOUCH_TARGET}px;
    width: 100%;
    height: 100%;
    border-radius: inherit;
    pointer-events: auto;
    z-index: 0;
  }
  .kt-tranbox-header__font-size-capsule button:first-child::after { left: auto; right: 0; transform: translate(0, -50%); }
  .kt-tranbox-header__font-size-capsule button:last-child::after { left: 0; right: auto; transform: translate(0, -50%); }
}

.kt-tranbox-content { container-type: inline-size; container-name: kt-translation-content; padding: 10px !important; background: var(--kt-sf0) !important; color: var(--kt-on) !important; }
.KT-draggable-body .kt-tranbox-content { padding-bottom: 2px !important; }
.kt-translation-config-row { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
.kt-translation-config-row > .kt-translation-config { flex: 1; min-width: 0; }
.kt-translation-config-actions { display: flex; justify-content: flex-end; }
.kt-translation-config-actions .kt-tranbox-header--compact,
.kt-translation-config-row .kt-tranbox-header--compact { padding: 0; }
.kt-translation-panel__body .kt-translation-config { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; width: 100%; margin: 0; padding: 0; background: transparent; }
.kt-translation-panel__body .kt-translation-config > .MuiGrid-item { min-width: 0; max-width: none; padding: 0 !important; }
/* Include the input's 1px border when aligning actions with dictionary controls. */
.kt-translation-panel__body .kt-translation-text-actions { gap: 0; right: -1px; }
.kt-translation-panel__body .kt-translation-text-actions > .MuiIconButton-root { margin-left: 0; }
@container kt-translation-content (width < 420px) {
  .kt-translation-panel__body .kt-translation-config { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kt-translation-config > .kt-translation-config__service { grid-column: 1 / -1; }
}
@container kt-translation-content (width < 480px) {
  .kt-translation-panel__body .kt-translation-config-row .kt-translation-config { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kt-translation-config-row .kt-translation-config__service { grid-column: 1 / -1; }
}
.kt-translation-panel__body .MuiFilledInput-root { border-radius: 12px; }
.kt-translation-panel__body .MuiInputLabel-root { font-size: 12px; }
.kt-translation-panel__body .MuiInputBase-input { font-size: 12.5px; }
.kt-translation-panel__body .MuiTabs-root { min-height: 40px; }
.kt-translation-panel__body .MuiTab-root { min-height: 32px; padding: 5px 13px; font-size: 11.5px; }
.kt-translation-panel__body .MuiFormHelperText-root { margin-inline: 8px; }
.kt-translation-panel__body .MuiAlert-root { border-radius: 12px; }
.kt-translation-panel__body .MuiCircularProgress-root { color: var(--kt-pri); }

/* Only hosts that opt into reading preferences receive these overrides. */
.kt-tranbox-content[data-reading-font-size] .kt-translation-config .MuiSelect-select,
.kt-tranbox-content[data-reading-font-size] .kt-translation-source textarea.MuiInputBase-input,
.kt-tranbox-content[data-reading-font-size] .kt-translation-result textarea.MuiInputBase-input,
.kt-tranbox-content[data-reading-font-size] .kt-translation-reading,
.kt-tranbox-content[data-reading-font-size] .kt-translation-reading .MuiTypography-root { font-size: var(--kt-reading-font-size); line-height: 1.5; }

`;
