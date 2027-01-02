import { useLayoutEffect, useState } from "react";
import TranBtn from "./TranBtn";
import TranBox from "./TranBox";
import useTranBoxState from "../../hooks/useTranBoxState";
import useSelectionController from "../../hooks/useSelectionController";
import useTranboxShortcuts from "../../hooks/useTranboxShortcuts";
import ThemeProvider from "../../hooks/M3Theme";
import { SettingProvider } from "../../hooks/Setting";
import { SELECTION_STYLES } from "./styles";
import { newI18n } from "../../config";

/**
 * Entry point for selection translation interactions.
 *
 * @param {Object} props
 * @param {string} props.contextMenuType - Browser context menu type or configuration.
 * @param {Object} props.tranboxSetting - Selection translation panel settings.
 * @param {Array} props.transApis - Enabled translation API settings.
 * @param {string} props.uiLang - Extension UI language.
 * @param {Object} props.langDetector - Language detector settings.
 */
export default function Selection({
  onFirstShow,
  contextMenuType,
  tranboxSetting,
  transApis,
  prompts,
  uiLang,
  langDetector,
  translateVariants = true,
  parseLatex = false,
  extStyles,
  rule,
}) {
  // 1. Manage the panel's size, position, simple mode, and hide-on-blur setting.
  const {
    boxSize,
    setBoxSize,
    boxPosition,
    setBoxPosition,
    simpleStyle,
    setSimpleStyle,
    hideClickAway,
    setHideClickAway,
    followSelection,
    setFollowSelection,
    boxOffsetX,
    boxOffsetY,
  } = useTranBoxState(tranboxSetting);

  // 2. Listen for global selection changes to position and show the button and panel.
  const {
    showBox,
    setShowBox,
    showBtn,
    text,
    setText,
    textContext,
    selectionSource,
    position,
    handleOpenTranbox,
    handleToggleTranbox,
    btnEvent,
    triggerHoverDelay,
  } = useSelectionController({
    tranboxSetting,
    followSelection,
    hideClickAway,
    boxOffsetX,
    boxOffsetY,
    boxSize,
    setBoxPosition,
  });

  // 3. Register global panel shortcuts, including Escape to close.
  useTranboxShortcuts({
    showBox,
    setShowBox,
    handleOpenTranbox,
    handleToggleTranbox,
    contextMenuType,
    uiLang,
  });

  // Keep the selection and shortcut hooks live. Connect before rendering the
  // first button or panel so focus and style insertion see a live document.
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => {
    if (mounted || (!showBtn && !showBox)) return;
    onFirstShow?.();
    setMounted(true);
  }, [mounted, showBtn, showBox, onFirstShow]);
  if (!mounted) return null;

  const i18n = newI18n(uiLang || "zh");
  return (
    <SettingProvider context="tranbox">
      <ThemeProvider styles={extStyles}>
        <style>{SELECTION_STYLES}</style>
        {/* Render the draggable, resizable selection translation panel. */}
        {
          <TranBox
            showBox={showBox}
            text={text}
            setText={setText}
            boxSize={boxSize}
            setBoxSize={setBoxSize}
            boxPosition={boxPosition}
            setBoxPosition={setBoxPosition}
            tranboxSetting={tranboxSetting}
            transApis={transApis}
            prompts={prompts}
            setShowBox={setShowBox}
            simpleStyle={simpleStyle}
            setSimpleStyle={setSimpleStyle}
            hideClickAway={hideClickAway}
            setHideClickAway={setHideClickAway}
            followSelection={followSelection}
            setFollowSelection={setFollowSelection}
            // extStyles={extStyles}
            langDetector={langDetector}
            translateVariants={translateVariants}
            parseLatex={parseLatex}
            rule={rule}
            selectionContext={textContext}
            selectionSource={selectionSource}
          />
        }

        {/* Show the floating translation action beside the current selection. */}
        {showBtn && (
          <TranBtn
            btnSize={tranboxSetting?.btnSize}
            btnOpacity={tranboxSetting?.btnOpacity}
            position={position}
            btnEvent={btnEvent}
            hoverDelay={triggerHoverDelay}
            label={i18n("translate", "Translate selection")}
            onTrigger={(e) => {
              e.stopPropagation();
              handleOpenTranbox();
            }}
          />
        )}
      </ThemeProvider>
    </SettingProvider>
  );
}
