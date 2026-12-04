import { supportsTouch } from "../../libs/touchCapability";
import TouchTranslateControl from "../../components/TouchTranslateControl";
import { scriptFocus } from "../../hooks/focusModality";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowDropDownRoundedIcon } from "../../components/icons";
import { BookmarkAddRoundedIcon } from "../../components/icons";
import { BlockRoundedIcon } from "../../components/icons";
import { CheckRoundedIcon } from "../../components/icons";
import { DoNotDisturbOnRoundedIcon } from "../../components/icons";
import { ErrorOutlineRoundedIcon } from "../../components/icons";
import { ExpandMoreRoundedIcon } from "../../components/icons";
import { HighlightAltRoundedIcon } from "../../components/icons";
import { LanguageRoundedIcon } from "../../components/icons";
import { OpenInNewRoundedIcon } from "../../components/icons";
import { RadioButtonCheckedIcon } from "../../components/icons";
import { RadioButtonUncheckedIcon } from "../../components/icons";
import { RestartAltRoundedIcon } from "../../components/icons";
import { SwapHorizRoundedIcon } from "../../components/icons";
import { TranslateRoundedIcon } from "../../components/icons";
import { UndoRoundedIcon } from "../../components/icons";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import {
  sendBgMsg,
  sendTabMsg,
  sendTopFrameMsg,
  getCurTab,
} from "../../libs/msg";
import { isExt } from "../../libs/client";
import { useI18n } from "../../hooks/I18n";
import {
  MSG_TRANS_TOGGLE,
  MSG_RULE_EDITOR,
  MSG_TRANS_PUTRULE,
  MSG_TRANS_GETRULE,
  MSG_SAVE_RULE,
  MSG_TOUCH_TRANSLATE_MODE_SET,
  MSG_TOUCH_TRANSLATE_STATE,
  OPT_LANGS_FROM_REVERSED as OPT_LANGS_FROM,
  OPT_LANGS_TO_REVERSED as OPT_LANGS_TO,
} from "../../config";
import { saveRule } from "../../libs/rules";
import { getRulesWithDefault } from "../../libs/storage";
import { logger } from "../../libs/log";
import { getDomainOptions } from "../../libs/url";
import { useAllTextStyles } from "../../hooks/CustomStyles";
import { useOverviewShortcuts } from "../../hooks/Commands";
import { isInBlacklist } from "../../libs/blacklist";
import { useSetting } from "../../hooks/Setting";
import ApiProviderIcon from "../../components/ApiProviderIcon";
import { COLLAPSED_SERVICE_LIMIT, getVisibleServices } from "./services";
import CompactLanguageSelect from "./CompactLanguageSelect";
import {
  textStyleEntryPreview,
  textStyleOptionLabel,
  textStylePreviewStatus,
} from "./textStylePreview";
import PopupMenu from "./PopupMenu";
import GlobalFeatures from "./GlobalFeatures";
import BottomActions from "./BottomActions";
import { queryPopupData } from "./loadData";
import { useConfirmedPopupUpdate } from "./useConfirmedPopupUpdate";
import { getEnabledApis, resolveApiSelection } from "../../libs/apiSelection";

const isTouchAction = (action) =>
  action === MSG_TOUCH_TRANSLATE_STATE ||
  action === MSG_TOUCH_TRANSLATE_MODE_SET;
export const POPUP_RULE_FIELDS = [
  "fromLang",
  "toLang",
  "apiSlug",
  "textStyle",
  "transOnly",
  "hasRichText",
  "scanAll",
  "isPlainText",
  "autoScan",
];
const enabledValue = (value) => value === true || value === "true";
const enabledApiSignature = (apis) =>
  JSON.stringify(getEnabledApis(apis).map((api) => api.apiSlug));
function handleRadioKeyDown(event) {
  if (
    ![
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
    ].includes(event.key)
  )
    return;
  const buttons = Array.from(
    event.currentTarget.querySelectorAll('button[role="radio"]:not(:disabled)')
  );
  const index = buttons.indexOf(event.target);
  if (index < 0 || !buttons.length) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (index +
            (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1) +
            buttons.length) %
          buttons.length;
  // 脚本聚焦路径不得裸调原生聚焦，统一经 scriptFocus 唯一入口。
  // radiogroup 方向键导航处模态必为键盘态（导航键刚按下），scriptFocus
  // 不挂静默标记、环照常出；preventScroll:false 允许弹窗文档滚动露出目标段。
  scriptFocus(buttons[next], { preventScroll: false });
  buttons[next].click();
}
const normalizedValue = (name, value) =>
  ["transOnly", "hasRichText", "scanAll", "isPlainText", "autoScan"].includes(
    name
  )
    ? enabledValue(value)
    : value;

export function resolvePopupTextStyles(
  allTextStyles,
  activeStyleSlug,
  expanded
) {
  if (expanded) return allTextStyles;
  const active = allTextStyles.find(
    (style) => style.styleSlug === activeStyleSlug
  );
  return [
    ...new Map(
      [active, ...allTextStyles]
        .filter(Boolean)
        .map((style) => [style.styleSlug, style])
    ).values(),
  ].slice(0, 5);
}

export default function PopupCont({
  rule,
  setting,
  setRule,
  processActions,
  targetTab,
  documentInfo,
  isVisible = true,
  onPageUnavailable,
  capabilities,
  isTopFrame = true,
  isContent = false,
  isDisabledPage = false,
}) {
  const i18n = useI18n();
  const { setting: contextSetting, updateSetting } = useSetting();
  const shortcutMap = useOverviewShortcuts(setting);
  const [domainOptions, setDomainOptions] = useState([]);
  const [selectedDomain, setSelectedDomain] = useState("");
  const [currentHref, setCurrentHref] = useState("");
  const [favicon, setFavicon] = useState("");
  const [baselineRule, setBaselineRule] = useState(() => ({ ...rule }));
  const [savedPatterns, setSavedPatterns] = useState([]);
  const [openMenu, setOpenMenu] = useState(null);
  // 样式 listbox 的 roving 激活项：方向键/脚本聚焦交接后随焦点翻转，
  // 菜单重开时复位（回落选中项，无选中回落首个可用项）——Tab 进入点恒
  // ＝当前激活项，打开的 listbox 内不留全 -1 的零停靠点形态
  const [styleRovingSlug, setStyleRovingSlug] = useState(null);
  const [saveStatus, setSaveStatus] = useState("idle");
  const [editorOpening, setEditorOpening] = useState(false);
  const [editorError, setEditorError] = useState(false);
  const [actionError, setActionError] = useState("");
  const [translationError, setTranslationError] = useState(false);
  const [blacklistPending, setBlacklistPending] = useState(false);
  const [ruleUpdatePending, setRuleUpdatePending] = useState(0);
  const [translationBusy, setTranslationBusy] = useState(false);
  const [translationTogglePending, setTranslationTogglePending] =
    useState(false);
  const busyTimerRef = useRef(null);
  // 样式菜单关闭回焦定时器：同一时刻至多一个在途，重新调度/开新菜单/卸载均
  // 取消，避免快速切换菜单时旧回焦抢回游离入口焦点
  const styleFocusTimerRef = useRef(null);
  const timersRef = useRef(new Map());
  const translationTogglePendingRef = useRef(false);
  const savePendingRef = useRef(false);
  const blacklistPendingRef = useRef(false);
  const editorPendingRef = useRef(false);
  const ruleUpdatePendingRef = useRef(0);
  const ruleRef = useRef(rule);
  const configuredApisRef = useRef(
    contextSetting?.transApis || setting?.transApis || []
  );
  const serviceFallbackAttemptRef = useRef(null);
  const activeRef = useRef(true);
  const visibleRef = useRef(isVisible);
  const touchActivityRef = useRef(0);
  const pageActionSequenceRef = useRef(0);
  const hasTargetTab = targetTab != null;
  const targetTabUrl = targetTab?.url;
  const targetFaviconUrl = targetTab?.favIconUrl;
  const canTranslatePage = capabilities?.pageTranslation !== false;
  const canEditRule = isTopFrame && capabilities?.ruleEditor !== false;
  const { allTextStyles } = useAllTextStyles();

  const resetLater = useCallback((key, reset) => {
    window.clearTimeout(timersRef.current.get(key));
    timersRef.current.set(
      key,
      window.setTimeout(() => {
        if (activeRef.current) reset();
        timersRef.current.delete(key);
      }, 2000)
    );
  }, []);
  useEffect(() => {
    activeRef.current = true;
    const timers = timersRef.current;
    return () => {
      activeRef.current = false;
      window.clearTimeout(busyTimerRef.current);
      window.clearTimeout(styleFocusTimerRef.current);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);
  useLayoutEffect(() => {
    ruleRef.current = rule;
  }, [rule]);
  useLayoutEffect(() => {
    visibleRef.current = isVisible;
    touchActivityRef.current += 1;
  }, [isVisible, targetTab?.id, documentInfo?.token]);

  useEffect(() => {
    let active = true;
    getRulesWithDefault()
      .then((rules) => {
        if (active)
          setSavedPatterns((previous) => [
            ...new Set([
              ...previous,
              ...rules
                .filter((item) => item.enabled !== false)
                .map((item) => item.pattern),
            ]),
          ]);
      })
      .catch((error) =>
        logger.child("popup").warn("read saved popup rules", error)
      );
    return () => {
      active = false;
    };
  }, []);

  const blacklistValue = contextSetting?.blacklist ?? setting?.blacklist ?? "";
  const isInCurrentBlacklist = useMemo(
    () =>
      Boolean(
        currentHref &&
          blacklistValue &&
          isInBlacklist(currentHref, blacklistValue)
      ),
    [blacklistValue, currentHref]
  );
  const matchingBlacklistEntries = blacklistValue
    .split(/\n|,/)
    .map((entry) => entry.trim())
    .filter(
      (entry) => entry && currentHref && isInBlacklist(currentHref, entry)
    );
  const restorePattern = matchingBlacklistEntries.includes(selectedDomain)
    ? selectedDomain
    : [...matchingBlacklistEntries].sort(
        (left, right) => right.length - left.length
      )[0];
  useEffect(() => {
    if (
      !isDisabledPage ||
      !currentHref ||
      isInCurrentBlacklist ||
      !Number.isInteger(targetTab?.id)
    )
      return undefined;
    let current = true;
    // Stored preferences can change in this popup or another extension page.
    // Wait for the existing content script to resume before exposing controls.
    void (async () => {
      for (let attempt = 0; attempt < 12 && current; attempt += 1) {
        const data = await queryPopupData(targetTab.id).catch(() => null);
        if (!current || !activeRef.current) return;
        if (data?.rule && data?.setting && !data.error) break;
        await new Promise((resolve) => window.setTimeout(resolve, 150));
      }
      if (current && activeRef.current) onPageUnavailable?.();
    })();
    return () => {
      current = false;
    };
  }, [
    isDisabledPage,
    currentHref,
    isInCurrentBlacklist,
    targetTab?.id,
    onPageUnavailable,
  ]);
  const showActionError = useCallback(
    (error) => {
      logger.child("popup").info("update popup page state", error);
      if (!activeRef.current) return;
      setActionError(i18n("popup_action_failed"));
      resetLater("action", () => setActionError(""));
    },
    [i18n, resetLater]
  );
  const updateBlacklist = useCallback(
    async (remove) => {
      if (!selectedDomain || blacklistPendingRef.current) return;
      blacklistPendingRef.current = true;
      setBlacklistPending(true);
      try {
        await updateSetting((previous) => {
          const entries = (previous?.blacklist || "")
            .split(/\n|,/)
            .map((entry) => entry.trim())
            .filter(Boolean);
          return {
            ...previous,
            blacklist: remove
              ? entries.filter((entry) => entry !== restorePattern).join("\n")
              : [...new Set([...entries, selectedDomain])].join("\n"),
          };
        });
      } catch (error) {
        showActionError(error);
      } finally {
        blacklistPendingRef.current = false;
        if (activeRef.current) setBlacklistPending(false);
      }
    },
    [selectedDomain, restorePattern, updateSetting, showActionError]
  );
  const handleAddToBlacklist = useCallback(
    () => updateBlacklist(false),
    [updateBlacklist]
  );
  const handleRemoveFromBlacklist = useCallback(
    () => updateBlacklist(true),
    [updateBlacklist]
  );

  const sendPageMessage = useCallback(
    (action, args, topFrame = false) => {
      if (targetTab?.id !== undefined) {
        if (isTouchAction(action) && documentInfo?.token) {
          return sendTabMsg(
            action,
            args,
            { frameId: documentInfo.frameId },
            targetTab.id,
            documentInfo.token
          );
        }
        return topFrame
          ? documentInfo?.frameId === 0
            ? sendTopFrameMsg(action, args, targetTab.id, documentInfo.token)
            : sendTopFrameMsg(action, args, targetTab.id)
          : documentInfo?.token
            ? sendTabMsg(
                action,
                args,
                undefined,
                targetTab.id,
                undefined,
                documentInfo.token
              )
            : sendTabMsg(action, args, undefined, targetTab.id);
      }
      return topFrame
        ? args === undefined
          ? sendTopFrameMsg(action)
          : sendTopFrameMsg(action, args)
        : sendTabMsg(action, args);
    },
    [targetTab?.id, documentInfo]
  );

  const dispatchPageAction = useCallback(
    async (action, args) => {
      if (processActions) {
        const response = await processActions({ action, args });
        if (response?.error) throw new Error(response.error);
        return response;
      }
      const sequence = ++pageActionSequenceRef.current;
      let result;
      try {
        result = await sendPageMessage(action, args);
      } catch (error) {
        if (documentInfo) {
          // A frame can disappear after receiving the command. A separate
          // availability check may recover the panel, but cannot confirm it.
          const current = await queryPopupData(
            targetTab?.id,
            documentInfo
          ).catch(() => undefined);
          if (current == null && sequence === pageActionSequenceRef.current) {
            onPageUnavailable?.();
          }
        }
        throw error;
      }
      if (result?.error) {
        if (
          result.code === "STALE_DOCUMENT" &&
          sequence === pageActionSequenceRef.current
        ) {
          onPageUnavailable?.();
        }
        throw new Error(result.error);
      }
      // Only the selected document acknowledges a broadcast. Verify that it
      // is still current before accepting its resulting state.
      const response = await queryPopupData(targetTab?.id, documentInfo);
      if (response == null && sequence === pageActionSequenceRef.current) {
        onPageUnavailable?.();
      }
      if (response?.error) throw new Error(response.error);
      // Touch state is returned by its own command, after verifying that the
      // document which produced it still owns this popup's page controls.
      return isTouchAction(action) && response != null ? result : response;
    },
    [
      onPageUnavailable,
      processActions,
      sendPageMessage,
      targetTab?.id,
      documentInfo,
    ]
  );

  const dispatchTouchAction = useCallback(
    async ({ action, args }) => {
      if (
        !processActions &&
        (!Number.isInteger(targetTab?.id) || !documentInfo?.token)
      ) {
        throw new Error("The popup document is not ready.");
      }
      if (!isVisible || !activeRef.current || !visibleRef.current) {
        throw new Error("The popup page controls are no longer active.");
      }
      const activity = touchActivityRef.current;
      const response = await dispatchPageAction(action, args);
      // A late reply must not persist a preference after navigation or unmount.
      if (
        !activeRef.current ||
        !visibleRef.current ||
        activity !== touchActivityRef.current
      ) {
        throw new Error("The popup page controls are no longer active.");
      }
      return response;
    },
    [
      dispatchPageAction,
      documentInfo?.token,
      isVisible,
      processActions,
      targetTab?.id,
    ]
  );

  const updateRule = useConfirmedPopupUpdate({
    value: rule,
    setValue: setRule,
    onError: showActionError,
  });
  const putRuleValues = useCallback(
    async (values, { automatic = false } = {}) => {
      if (!canTranslatePage || isInCurrentBlacklist) return;
      ruleRef.current = { ...ruleRef.current, ...values };
      ruleUpdatePendingRef.current += 1;
      setRuleUpdatePending(ruleUpdatePendingRef.current);
      setSaveStatus("idle");
      try {
        await updateRule(values, async () => {
          let response = await dispatchPageAction(MSG_TRANS_PUTRULE, values);
          // Storage notifications and popup commands can reach separate
          // renderers in a different order. Wait for the API list before
          // treating an old receiver's normalized choice as a rejection.
          if (Object.prototype.hasOwnProperty.call(values, "apiSlug")) {
            for (let attempt = 0; attempt < 12; attempt += 1) {
              if (
                response?.rule?.apiSlug === values.apiSlug ||
                !Array.isArray(response?.setting?.transApis)
              )
                break;
              const expected = enabledApiSignature(configuredApisRef.current);
              const received = enabledApiSignature(response.setting.transApis);
              if (expected === received) break;
              await new Promise((resolve) => window.setTimeout(resolve, 75));
              if (
                !activeRef.current ||
                ruleRef.current?.apiSlug !== values.apiSlug
              )
                return response?.rule;
              response = await dispatchPageAction(MSG_TRANS_GETRULE);
              if (response?.rule?.apiSlug === values.apiSlug) break;
              if (
                Array.isArray(response?.setting?.transApis) &&
                enabledApiSignature(response.setting.transApis) === expected
              ) {
                if (
                  automatic &&
                  resolveApiSelection(
                    configuredApisRef.current,
                    response?.rule?.apiSlug
                  )?.apiSlug === response?.rule?.apiSlug
                )
                  break;
                response = await dispatchPageAction(MSG_TRANS_PUTRULE, values);
                break;
              }
            }
          }
          return response?.rule;
        });
      } finally {
        ruleUpdatePendingRef.current -= 1;
        if (activeRef.current)
          setRuleUpdatePending(ruleUpdatePendingRef.current);
      }
    },
    [canTranslatePage, isInCurrentBlacklist, dispatchPageAction, updateRule]
  );
  const putRuleValue = useCallback(
    (name, value, options) => putRuleValues({ [name]: value }, options),
    [putRuleValues]
  );
  const handleSwapLanguages = useCallback(() => {
    const { fromLang, toLang } = ruleRef.current;
    void putRuleValues({ fromLang: toLang, toLang: fromLang });
  }, [putRuleValues]);

  const handleTransToggle = useCallback(
    async (enabled) => {
      if (
        !canTranslatePage ||
        isInCurrentBlacklist ||
        !resolveApiSelection(
          configuredApisRef.current,
          ruleRef.current?.apiSlug
        ) ||
        translationTogglePendingRef.current
      )
        return;
      translationTogglePendingRef.current = true;
      setTranslationTogglePending(true);
      setTranslationError(false);
      const previousTransOpen = ruleRef.current?.transOpen;
      window.clearTimeout(busyTimerRef.current);
      setRule((previous) => ({
        ...previous,
        transOpen: enabled ? "true" : "false",
      }));
      setTranslationBusy(enabled);
      try {
        const response = await dispatchPageAction(MSG_TRANS_TOGGLE, {
          enabled,
        });
        if (!activeRef.current) return;
        const confirmed = response?.rule?.transOpen;
        if (
          ![true, false, "true", "false"].includes(confirmed) ||
          enabledValue(confirmed) !== enabled
        )
          throw new Error("Page translation state was not confirmed");
        setRule((previous) => ({
          ...previous,
          transOpen: enabled ? "true" : "false",
        }));
        busyTimerRef.current = window.setTimeout(
          () => setTranslationBusy(false),
          enabled ? 900 : 0
        );
      } catch (error) {
        if (!activeRef.current) return;
        logger.child("popup").error("toggle translation", error);
        setRule((previous) => ({ ...previous, transOpen: previousTransOpen }));
        setTranslationBusy(false);
        setTranslationError(true);
        resetLater("translation", () => setTranslationError(false));
      } finally {
        if (activeRef.current) {
          translationTogglePendingRef.current = false;
          setTranslationTogglePending(false);
        }
      }
    },
    [
      canTranslatePage,
      isInCurrentBlacklist,
      dispatchPageAction,
      setRule,
      resetLater,
    ]
  );

  const handleOpenRuleEditor = useCallback(async () => {
    if (!canEditRule || editorPendingRef.current) return;
    editorPendingRef.current = true;
    setEditorOpening(true);
    setEditorError(false);
    try {
      const response = processActions
        ? await processActions({ action: MSG_RULE_EDITOR })
        : await sendPageMessage(MSG_RULE_EDITOR, undefined, true);
      if (!activeRef.current || !visibleRef.current) return;
      if (response?.error || response?.ruleEditorOpened !== true)
        throw new Error(response?.error || "Rule editor did not open");
      if (!processActions) window.close();
    } catch (error) {
      if (activeRef.current) {
        setEditorError(true);
        logger.child("popup").error("open popup rule editor", error);
        resetLater("editor", () => setEditorError(false));
      }
    } finally {
      editorPendingRef.current = false;
      if (activeRef.current) setEditorOpening(false);
    }
  }, [canEditRule, processActions, sendPageMessage, resetLater]);
  const handleSaveRule = useCallback(async () => {
    if (
      !selectedDomain ||
      savePendingRef.current ||
      ruleUpdatePendingRef.current ||
      translationTogglePendingRef.current
    )
      return;
    savePendingRef.current = true;
    setSaveStatus("saving");
    const savedRule = { ...ruleRef.current, pattern: selectedDomain };
    try {
      const response =
        isExt && isContent
          ? await sendBgMsg(MSG_SAVE_RULE, savedRule)
          : await saveRule(savedRule);
      if (response?.error) throw new Error(response.error);
      if (!activeRef.current) return;
      setBaselineRule(savedRule);
      setSavedPatterns((previous) => [
        ...new Set([...previous, savedRule.pattern]),
      ]);
      setSaveStatus("saved");
    } catch (error) {
      logger.child("popup").error("save popup rule", error);
      if (activeRef.current) setSaveStatus("error");
    } finally {
      savePendingRef.current = false;
    }
  }, [selectedDomain, isContent]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const tab = isContent
          ? { url: window.location?.href }
          : hasTargetTab
            ? { url: targetTabUrl, favIconUrl: targetFaviconUrl }
            : await getCurTab();
        if (!active || !tab?.url) return;
        const options = getDomainOptions(tab.url);
        setCurrentHref(tab.url);
        setDomainOptions(options);
        setSelectedDomain(options[0] || "");
        setFavicon(tab.favIconUrl || "");
      } catch (error) {
        logger.child("popup").info("get popup domain options", error);
      }
    })();
    return () => {
      active = false;
    };
  }, [isContent, hasTargetTab, targetTabUrl, targetFaviconUrl]);

  const configuredApis = useMemo(
    () =>
      Array.isArray(contextSetting?.transApis)
        ? contextSetting.transApis
        : setting?.transApis || [],
    [contextSetting?.transApis, setting?.transApis]
  );
  useLayoutEffect(() => {
    configuredApisRef.current = configuredApis;
  }, [configuredApis]);
  const services = useMemo(
    () =>
      getEnabledApis(configuredApis).map((api) => ({
        key: api.apiSlug,
        type: api.apiType || api.apiSlug,
        name: api.apiName || api.apiSlug,
      })),
    [configuredApis]
  );
  const { transOpen, apiSlug, fromLang, toLang, textStyle, transOnly } =
    rule || {};
  useEffect(() => {
    if (!isVisible) return;
    const resolved = resolveApiSelection(configuredApis, apiSlug);
    if (!resolved || resolved.apiSlug === apiSlug) return;
    const attempt = JSON.stringify([
      targetTab?.id,
      documentInfo?.token,
      apiSlug,
      resolved.apiSlug,
      enabledApiSignature(configuredApis),
    ]);
    if (serviceFallbackAttemptRef.current === attempt) return;
    serviceFallbackAttemptRef.current = attempt;
    // Correct the effective page selection without persisting its site rule.
    if (isDisabledPage || !canTranslatePage || isInCurrentBlacklist) {
      setRule((previous) => ({ ...previous, apiSlug: resolved.apiSlug }));
    } else {
      void putRuleValue("apiSlug", resolved.apiSlug, { automatic: true });
    }
  }, [
    configuredApis,
    apiSlug,
    isVisible,
    isDisabledPage,
    canTranslatePage,
    isInCurrentBlacklist,
    setRule,
    putRuleValue,
    targetTab?.id,
    documentInfo?.token,
  ]);
  const hasEnabledServices = services.length > 0;
  const translationEnabled =
    canTranslatePage && hasEnabledServices && enabledValue(transOpen);
  const translationUnavailable = !hasEnabledServices && !isInCurrentBlacklist;
  const translationInProgress =
    hasEnabledServices && (translationTogglePending || translationBusy);
  useEffect(() => {
    if (!hasEnabledServices) {
      setOpenMenu((previous) =>
        previous?.name === "service" ? null : previous
      );
    }
  }, [hasEnabledServices]);
  const isAutoSource =
    !fromLang || fromLang === "auto" || fromLang === "$global";
  const visibleServices = useMemo(
    () => getVisibleServices(services, apiSlug, false),
    [services, apiSlug]
  );
  const serviceIndex = visibleServices.findIndex(
    (service) => service.key === apiSlug
  );
  const hiddenServiceCount = services.length - visibleServices.length;
  const activeStyle = allTextStyles.find(
    (style) => style.styleSlug === textStyle
  );
  // roving 激活项解析：显式交接项须仍在列表中，否则回退选中项、无选中回落
  // 首个可用项（移除焦点成员后不要让陈旧 slug 落在已删项上，导致零停靠点）
  const styleRovingActive = allTextStyles.some(
    (item) => item.styleSlug === styleRovingSlug
  )
    ? styleRovingSlug
    : (activeStyle?.styleSlug ?? allTextStyles[0]?.styleSlug);
  // 活动样式编译失败态：入口按钮经 aria-describedby 关联失败提示——
  // aria-label 只有样式名，读屏须能感知 css_unsupported/css_invalid
  const activeStyleStatus = activeStyle
    ? textStylePreviewStatus(activeStyle)
    : null;
  const dirtyFields = POPUP_RULE_FIELDS.filter(
    (name) =>
      normalizedValue(name, rule?.[name]) !==
      normalizedValue(name, baselineRule?.[name])
  );
  const isDirty = (name) => dirtyFields.includes(name);
  const hasSavedRule = savedPatterns.includes(selectedDomain);
  const saved = hasSavedRule && !dirtyFields.length;
  const blockedControls = isInCurrentBlacklist || !canTranslatePage;
  const fieldLabels = {
    fromLang: i18n("from_lang"),
    toLang: i18n("to_lang"),
    apiSlug: i18n("translate_service"),
    textStyle: i18n("text_style_alt"),
    transOnly: i18n("popup_display_mode"),
    autoScan: i18n("autoscan_alt"),
    scanAll: i18n("scan_all_nodes"),
    hasRichText: i18n("richtext_alt"),
    isPlainText: i18n("plain_text_translate"),
  };
  const pageOptions = ["autoScan", "scanAll", "hasRichText", "isPlainText"];
  const pageShortcut = shortcutMap.page.join("+");
  const translationLabel = isInCurrentBlacklist
    ? i18n("popup_restore_site")
    : !canTranslatePage
      ? i18n("popup_unavailable")
      : !hasEnabledServices
        ? i18n("popup_translate_page")
        : translationError
          ? i18n("rule_toggle_failed")
          : translationBusy
            ? i18n("popup_translating")
            : translationEnabled
              ? i18n("popup_translated")
              : i18n("popup_translate_page");
  const actionLabel = isInCurrentBlacklist
    ? i18n("popup_restore_site")
    : translationEnabled
      ? i18n("popup_show_original")
      : i18n("popup_translate_page");
  // 样式菜单回焦统一调度：清旧定时器、排新定时器，回调内校验组件存活与
  // 入口仍在树后才 scriptFocus——游离节点/已卸载即放弃，不抛错不抢焦。
  const scheduleStyleFocusRestore = (anchor) => {
    window.clearTimeout(styleFocusTimerRef.current);
    styleFocusTimerRef.current = window.setTimeout(() => {
      styleFocusTimerRef.current = null;
      if (activeRef.current && anchor?.isConnected) scriptFocus(anchor);
    }, 0);
  };
  const menuProps = (name) => ({
    anchorEl: openMenu?.name === name ? openMenu.anchor : null,
    open: openMenu?.name === name,
    onClose: (_event, reason) => {
      const anchor = openMenu?.anchor;
      setOpenMenu(null);
      // Escape 关闭才回退 opener；Tab / backdrop 关闭沿用浏览器默认焦点流，
      // 不抢焦。回焦经统一调度：新菜单打开或卸载可取消，回调校验存活与节点
      // 在树，经 scriptFocus 保持指针静默与键盘出环配对。
      if (name === "style" && reason === "escapeKeyDown") {
        scheduleStyleFocusRestore(anchor);
      }
    },
  });
  const showMenu = (name, event) => {
    if (name === "style") {
      setStyleRovingSlug(null);
    }
    // 打开任意新菜单前取消样式菜单在途回焦，避免抢回旧入口
    window.clearTimeout(styleFocusTimerRef.current);
    setOpenMenu({ name, anchor: event.currentTarget });
  };
  const selectTextStyleOption = (styleSlug) => {
    void putRuleValue("textStyle", styleSlug);
    // 关闭回退与 onClose 同轨：键盘选择样式后菜单卸载，焦点必须交回入口
    // 本体（经 scriptFocus：指针模态静默、键盘模态出环），不得掉落 body。
    const anchor = openMenu?.anchor;
    setOpenMenu(null);
    if (anchor) scheduleStyleFocusRestore(anchor);
  };
  const dirtyDot = (name) =>
    isDirty(name) && <span className="kt-popup-dirty-dot" aria-hidden="true" />;
  const saveLabel =
    saveStatus === "saving"
      ? i18n("popup_saving")
      : saveStatus === "error"
        ? i18n("popup_save_failed")
        : dirtyFields.length
          ? i18n("popup_save_changes").replace("{count}", dirtyFields.length)
          : saved
            ? i18n("popup_saved")
            : i18n("popup_save_site");
  const SaveIcon =
    saveStatus === "error"
      ? ErrorOutlineRoundedIcon
      : saved
        ? CheckRoundedIcon
        : BookmarkAddRoundedIcon;

  return (
    <section className="kt-popup-content">
      <div
        className={`kt-popup-hero${translationEnabled ? " kt-popup-hero--translated" : ""}${isInCurrentBlacklist ? " kt-popup-hero--blocked" : ""}${translationBusy && hasEnabledServices ? " kt-popup-hero--busy" : ""}${translationUnavailable ? " kt-popup-hero--no-service" : ""}`}
        aria-busy={translationInProgress}
      >
        <div className="kt-popup-hero__main">
          <div className="kt-popup-site-row">
            <span className="kt-popup-favicon" aria-hidden="true">
              {favicon ? (
                <img src={favicon} alt="" onError={() => setFavicon("")} />
              ) : (
                <LanguageRoundedIcon />
              )}
            </span>
            <button
              type="button"
              className="kt-popup-pattern-button"
              title={selectedDomain}
              aria-label={i18n("popup_match_scope")}
              aria-haspopup="menu"
              aria-expanded={openMenu?.name === "pattern"}
              disabled={!domainOptions.length}
              onClick={(event) => showMenu("pattern", event)}
            >
              <span>{selectedDomain || i18n("popup_unavailable")}</span>
              <ArrowDropDownRoundedIcon aria-hidden="true" />
            </button>
            {isInCurrentBlacklist && (
              <span className="kt-popup-blocked-badge">
                <DoNotDisturbOnRoundedIcon aria-hidden="true" />
                {i18n("popup_site_disabled")}
              </span>
            )}
          </div>
          <div
            className="kt-popup-language-row"
            aria-disabled={blockedControls}
          >
            <div className="kt-popup-language">
              <CompactLanguageSelect
                value={fromLang}
                ariaLabel={i18n("from_lang")}
                options={OPT_LANGS_FROM}
                disabled={blockedControls}
                changed={isDirty("fromLang")}
                onChange={(event) =>
                  void putRuleValue("fromLang", event.target.value)
                }
              />
            </div>
            <IconButton
              className="kt-popup-swap"
              disabled={blockedControls || isAutoSource}
              title={i18n("swap_languages")}
              aria-label={i18n("swap_languages")}
              onClick={handleSwapLanguages}
            >
              <SwapHorizRoundedIcon />
            </IconButton>
            <div className="kt-popup-language">
              <CompactLanguageSelect
                value={toLang}
                ariaLabel={i18n("to_lang")}
                options={OPT_LANGS_TO}
                disabled={blockedControls}
                changed={isDirty("toLang")}
                onChange={(event) =>
                  void putRuleValue("toLang", event.target.value)
                }
              />
            </div>
          </div>
        </div>
        <div className="kt-popup-translate-action">
          <button
            type="button"
            className="kt-popup-translate-button"
            aria-label={actionLabel}
            aria-pressed={translationEnabled}
            aria-busy={translationInProgress}
            title={
              isInCurrentBlacklist
                ? i18n("popup_restore_scope_hint").replace(
                    "{domain}",
                    restorePattern || selectedDomain
                  )
                : translationUnavailable
                  ? i18n("popup_no_services")
                  : `${actionLabel}${pageShortcut ? ` (${pageShortcut})` : ""}`
            }
            disabled={
              (!canTranslatePage && !isInCurrentBlacklist) ||
              translationUnavailable ||
              translationTogglePending ||
              blacklistPending
            }
            onClick={() =>
              void (isInCurrentBlacklist
                ? handleRemoveFromBlacklist()
                : handleTransToggle(!translationEnabled))
            }
          >
            <span className="kt-popup-translate-icon">
              {isInCurrentBlacklist ? (
                <RestartAltRoundedIcon />
              ) : (
                <TranslateRoundedIcon />
              )}
            </span>
            {translationEnabled && !isInCurrentBlacklist && (
              <>
                <span className="kt-popup-undo-icon">
                  <UndoRoundedIcon />
                </span>
                <span className="kt-popup-translate-check">
                  <CheckRoundedIcon />
                </span>
              </>
            )}
          </button>
          <span
            className={`kt-popup-translate-label${translationError && hasEnabledServices ? " kt-popup-translate-label--error" : ""}`}
            role="status"
          >
            <span>{translationLabel}</span>
            {translationEnabled &&
              !translationBusy &&
              !isInCurrentBlacklist &&
              !translationError && (
                <span className="kt-popup-translate-hover-label">
                  {i18n("popup_show_original")}
                </span>
              )}
          </span>
        </div>
      </div>
      <div className="kt-popup-settings-grid" aria-disabled={blockedControls}>
        <div className="kt-popup-services-block">
          {hasEnabledServices ? (
            <>
              <div
                className="kt-popup-services"
                role="radiogroup"
                aria-label={i18n("translate_service")}
                onKeyDown={handleRadioKeyDown}
                style={{
                  gridTemplateColumns: `repeat(${Math.max(1, visibleServices.length)}, minmax(0, 1fr))`,
                }}
              >
                {serviceIndex >= 0 && (
                  <span
                    className="kt-popup-segment-indicator"
                    aria-hidden="true"
                    style={{
                      width: `${100 / visibleServices.length}%`,
                      transform: `translateX(${serviceIndex * 100}%)`,
                    }}
                  />
                )}
                {visibleServices.map((service) => (
                  <button
                    type="button"
                    className="kt-popup-service"
                    role="radio"
                    aria-checked={service.key === apiSlug}
                    key={service.key}
                    title={service.name}
                    disabled={blockedControls}
                    onClick={() => void putRuleValue("apiSlug", service.key)}
                  >
                    <ApiProviderIcon
                      apiType={service.type}
                      className="kt-service-logo"
                      lightSurface
                    />
                    <span className="kt-popup-service__name">
                      {service.name}
                    </span>
                  </button>
                ))}
              </div>
              {services.length > COLLAPSED_SERVICE_LIMIT && (
                <button
                  type="button"
                  className="kt-popup-more-service"
                  aria-label={i18n("popup_more_services")}
                  aria-haspopup="listbox"
                  aria-expanded={openMenu?.name === "service"}
                  disabled={blockedControls}
                  onClick={(event) => showMenu("service", event)}
                >
                  +{hiddenServiceCount}
                  <ExpandMoreRoundedIcon aria-hidden="true" />
                </button>
              )}
              {dirtyDot("apiSlug")}
            </>
          ) : (
            <div className="kt-popup-services-empty" role="status">
              <LanguageRoundedIcon aria-hidden="true" />
              <span>{i18n("popup_no_services")}</span>
            </div>
          )}
        </div>
        <button
          type="button"
          className="kt-popup-style-select"
          aria-label={
            activeStyle
              ? `${i18n("text_style_alt")}: ${activeStyle.styleName}`
              : i18n("text_style_alt")
          }
          aria-haspopup="listbox"
          aria-expanded={openMenu?.name === "style"}
          aria-controls={
            openMenu?.name === "style" ? "kt-popup-style-list" : undefined
          }
          aria-describedby={
            activeStyleStatus ? "kt-popup-style-status-hint" : undefined
          }
          disabled={blockedControls}
          onClick={(event) => showMenu("style", event)}
        >
          <span className="kt-popup-style-label">{i18n("popup_style")}</span>
          <span className="kt-popup-style-value">
            {activeStyle ? (
              textStyleEntryPreview(
                activeStyle,
                i18n,
                activeStyleStatus ? "kt-popup-style-status-hint" : undefined
              )
            ) : (
              <span>{i18n("style_none")}</span>
            )}
          </span>
          <ExpandMoreRoundedIcon aria-hidden="true" />
          {dirtyDot("textStyle")}
        </button>
        <div
          className="kt-popup-display-mode"
          role="radiogroup"
          aria-label={i18n("popup_display_mode")}
          onKeyDown={handleRadioKeyDown}
        >
          <span
            className="kt-popup-segment-indicator"
            aria-hidden="true"
            style={{
              transform: `translateX(${enabledValue(transOnly) ? 100 : 0}%)`,
            }}
          />
          {/* NARROW_SEGMENT_CHECKMARK_EXEMPTION: popup 弹层 40px 高微型分段、
              选项文案 ≤4 字，按 M3 分段规范特别豁免移除 Checkmark，
              纯 secondaryContainer 呈现。 */}
          {[false, true].map((only) => (
            <button
              type="button"
              role="radio"
              key={String(only)}
              aria-checked={enabledValue(transOnly) === only}
              disabled={blockedControls}
              onClick={() => void putRuleValue("transOnly", String(only))}
            >
              {i18n(only ? "popup_translation_only" : "popup_bilingual")}
            </button>
          ))}
          {dirtyDot("transOnly")}
        </div>
        {pageOptions.map((name) => (
          <button
            type="button"
            className="kt-popup-option-row"
            role="switch"
            aria-label={fieldLabels[name]}
            aria-checked={enabledValue(rule?.[name])}
            key={name}
            disabled={blockedControls}
            onClick={() =>
              void putRuleValue(
                name,
                name === "isPlainText"
                  ? !enabledValue(rule?.[name])
                  : String(!enabledValue(rule?.[name]))
              )
            }
          >
            <span>
              <span>{fieldLabels[name]}</span>
              {isDirty(name) && (
                <span
                  className="kt-popup-dirty-dot kt-popup-dirty-dot--inline"
                  aria-hidden="true"
                />
              )}
            </span>
            <span
              className="kt-popup-switch"
              data-checked={enabledValue(rule?.[name])}
              aria-hidden="true"
            />
          </button>
        ))}
        <div
          className={`kt-popup-rule-actions${supportsTouch() && !blockedControls ? " kt-popup-rule-actions--touch" : ""}`}
        >
          {canEditRule || isDisabledPage ? (
            <button
              type="button"
              className="kt-popup-editor-button"
              title={i18n(
                editorOpening
                  ? "popup_editor_opening"
                  : editorError
                    ? "popup_editor_failed"
                    : "popup_edit_rule"
              )}
              aria-busy={editorOpening}
              data-error={editorError}
              disabled={blockedControls || editorOpening}
              onClick={() => void handleOpenRuleEditor()}
            >
              <span>
                {i18n(
                  editorOpening
                    ? "popup_editor_opening"
                    : editorError
                      ? "popup_editor_failed"
                      : "popup_edit_rule"
                )}
              </span>
              {editorOpening ? (
                <OpenInNewRoundedIcon aria-hidden="true" />
              ) : (
                <HighlightAltRoundedIcon aria-hidden="true" />
              )}
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            className={`kt-popup-save-button${saveStatus === "error" ? " kt-popup-save-button--error" : dirtyFields.length ? " kt-popup-save-button--dirty" : saved ? " kt-popup-save-button--saved" : ""}`}
            disabled={
              blockedControls ||
              !selectedDomain ||
              saveStatus === "saving" ||
              Boolean(ruleUpdatePending) ||
              translationTogglePending ||
              (saved && saveStatus !== "error")
            }
            aria-busy={saveStatus === "saving"}
            data-dirty-count={dirtyFields.length}
            data-save-status={saveStatus}
            title={(dirtyFields.length
              ? i18n("popup_save_changes_hint").replace(
                  "{fields}",
                  dirtyFields
                    .map((name) => fieldLabels[name])
                    .join(i18n("popup_list_separator"))
                )
              : i18n("popup_save_site_hint")
            ).replace("{domain}", selectedDomain)}
            onClick={() => void handleSaveRule()}
          >
            <SaveIcon aria-hidden="true" />
            <span>{saveLabel}</span>
          </button>
          {!blockedControls && (
            <TouchTranslateControl
              processActions={dispatchTouchAction}
              inlineFeedback
              compact
            />
          )}
        </div>
      </div>
      <GlobalFeatures
        setting={setting}
        capabilities={capabilities}
        processActions={processActions}
        targetTab={targetTab}
        documentInfo={documentInfo}
        isDisabledPage={isDisabledPage}
        isVisible={isVisible}
        onPageUnavailable={onPageUnavailable}
      />
      <BottomActions>
        {!isInCurrentBlacklist && (
          <button
            type="button"
            className="kt-popup-disable-button"
            disabled={!selectedDomain || blacklistPending}
            onClick={() => void handleAddToBlacklist()}
          >
            <BlockRoundedIcon aria-hidden="true" />
            {i18n("popup_disable_site")}
          </button>
        )}
      </BottomActions>
      {actionError && (
        <span className="kt-popup-action-error" role="status">
          {actionError}
        </span>
      )}
      <PopupMenu
        {...menuProps("pattern")}
        className="kt-popup-pattern-menu"
        ariaLabel={i18n("popup_match_scope")}
        estimatedHeight={domainOptions.length * 48 + 32}
      >
        <div className="kt-popup-menu-title">
          {i18n("popup_match_scope_hint")}
        </div>
        {domainOptions.map((domain) => (
          <MenuItem
            className="kt-popup-pattern-option"
            selected={domain === selectedDomain}
            key={domain}
            onClick={() => {
              setSelectedDomain(domain);
              setSaveStatus("idle");
              setOpenMenu(null);
            }}
          >
            {domain === selectedDomain ? (
              <RadioButtonCheckedIcon />
            ) : (
              <RadioButtonUncheckedIcon />
            )}
            <span className="kt-popup-pattern-copy">
              <span>{domain}</span>
              <small>
                {i18n(
                  domain.includes("*")
                    ? "popup_scope_subdomains"
                    : "popup_scope_exact"
                )}
              </small>
            </span>
          </MenuItem>
        ))}
      </PopupMenu>
      <PopupMenu
        {...menuProps("service")}
        className="kt-popup-service-menu"
        ariaLabel={i18n("popup_more_services")}
        menuRole="listbox"
        estimatedHeight={services.length * 48 + 16}
      >
        {services.map((service) => (
          <MenuItem
            className="kt-popup-service-option"
            key={service.key}
            role="option"
            aria-selected={service.key === apiSlug}
            selected={service.key === apiSlug}
            onClick={() => {
              void putRuleValue("apiSlug", service.key);
              setOpenMenu(null);
            }}
          >
            {service.key === apiSlug ? (
              <RadioButtonCheckedIcon />
            ) : (
              <RadioButtonUncheckedIcon />
            )}
            <ApiProviderIcon
              apiType={service.type}
              className="kt-service-logo"
              lightSurface
            />
            <span>{service.name}</span>
          </MenuItem>
        ))}
      </PopupMenu>
      <PopupMenu
        {...menuProps("style")}
        className="kt-popup-style-menu"
        direction={isContent ? "auto" : "down"}
        ariaLabel={i18n("text_style_alt")}
        menuRole="listbox"
        id="kt-popup-style-list"
        paperMaxWidth="min(280px, calc(100vw - 24px))"
        estimatedHeight={allTextStyles.length * 48 + 16}
      >
        {allTextStyles.map((style) => (
          <div
            role="option"
            aria-selected={style.styleSlug === textStyle}
            tabIndex={style.styleSlug === styleRovingActive ? 0 : -1}
            key={style.styleSlug}
            className={`kt-popup-style-option${
              style.styleSlug === textStyle
                ? " kt-popup-style-option--selected"
                : ""
            }`}
            onClick={() => selectTextStyleOption(style.styleSlug)}
            onFocus={() => setStyleRovingSlug(style.styleSlug)}
            onKeyDown={(event) => {
              // div[role=option] 无原生键盘激活；方向键导航由 PopupMenu 挂到
              // MenuListProps.onKeyDownCapture 的 libs/menuFocus 共享处理器接管
              // （它不动 Enter/Space，让它们冒泡到此），此处仅接激活复用点击路径。
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              event.stopPropagation();
              selectTextStyleOption(style.styleSlug);
            }}
          >
            {textStyleOptionLabel(style, i18n)}
          </div>
        ))}
      </PopupMenu>
    </section>
  );
}
