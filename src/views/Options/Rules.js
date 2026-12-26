import TerminologySelect from "./TerminologySelect";
import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ServiceSelect from "./ServiceSelect";
import ScenePromptSelect from "./ScenePromptSelect";
import InputAdornment from "@mui/material/InputAdornment";
import {
  AddIcon,
  CancelIcon,
  ClearAllIcon,
  DeleteIcon,
  ExpandMoreIcon,
  LockOutlinedIcon,
  SaveIcon,
  ShareIcon,
  SyncIcon,
} from "../../components/icons";
import CodeField from "./CodeField";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Alert from "@mui/material/Alert";
import {
  GLOBAL_KEY,
  DEFAULT_RULE,
  GLOBLA_RULE,
  OPT_LANGS_FROM_REVERSED as OPT_LANGS_FROM,
  OPT_LANGS_TO_REVERSED as OPT_LANGS_TO,
  URL_KISS_RULES_NEW_ISSUE,
  OPT_SYNCTYPE_WORKER,
  DEFAULT_TRANS_TAG,
  OPT_SPLIT_PARAGRAPH_DISABLE,
  OPT_HIGHLIGHT_WORDS_DISABLE,
  OPT_SPLIT_PARAGRAPH_ALL,
  OPT_HIGHLIGHT_WORDS_ALL,
} from "../../config";
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useI18n } from "../../hooks/I18n";
import Typography from "@mui/material/Typography";
import Accordion from "@mui/material/Accordion";
import AccordionSummary from "@mui/material/AccordionSummary";
import AccordionDetails from "@mui/material/AccordionDetails";
import { useRules } from "../../hooks/Rules";
import MenuItem from "@mui/material/MenuItem";
import Grid from "@mui/material/Grid";
import { useSetting } from "../../hooks/Setting";
import FormControlLabel from "@mui/material/FormControlLabel";
import Switch from "@mui/material/Switch";
import Tabs from "@mui/material/Tabs";
import Tab from "@mui/material/Tab";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import IconButton from "@mui/material/IconButton";
import LoadingButton from "@mui/lab/LoadingButton";
import { useSubRules } from "../../hooks/SubRules";
import { loadOrFetchSubRules, syncSubRules } from "../../libs/subRules";
import { useAlert } from "../../hooks/Alert";
import { syncShareRules } from "../../libs/sync";
import { debounce } from "../../libs/utils";
import {
  delSubRules,
  getSyncWithDefault,
  getDisabledSubRules,
  setDisabledSubRules,
  removeDisabledSubRules,
} from "../../libs/storage";
import HelpButton from "./HelpButton";
import { useSyncCaches } from "../../hooks/Sync";
import DownloadButton from "./DownloadButton";
import UploadButton from "./UploadButton";
import ValidationInput from "../../hooks/ValidationInput";
import { logger } from "../../libs/log";
import { useApiList } from "../../hooks/Api";
import ShowMoreButton from "./ShowMoreButton";
import { useConfirm } from "../../hooks/Confirm";
import { useAllTextStyles } from "../../hooks/CustomStyles";
import {
  highlightSettingsTarget,
  useRevealSearchTarget,
  useSettingsSearchNavigation,
} from "./SettingsSearchTarget";
import { RuleDraftProvider, useRuleDraft, useRuleDrafts } from "./RuleDrafts";
import { isSameStorageValue } from "../../libs/storageEquality";
import { normalizeSiteAutoTranslateOverrides } from "../../libs/ruleValidation";

let disabledSubRuleWriteQueue = Promise.resolve();

function queueDisabledSubRuleTask(task) {
  const queuedTask = disabledSubRuleWriteQueue
    .catch(() => undefined)
    .then(task);
  disabledSubRuleWriteQueue = queuedTask;
  return queuedTask;
}

export function queueDisabledSubRuleUpdate(
  sourceUrl,
  pattern,
  disabled,
  {
    readDisabled = getDisabledSubRules,
    writeDisabled = setDisabledSubRules,
  } = {}
) {
  return queueDisabledSubRuleTask(async () => {
    const list = await readDisabled(sourceUrl);
    const patterns = new Set(Array.isArray(list) ? list : []);
    if (disabled) patterns.add(pattern);
    else patterns.delete(pattern);
    const next = [...patterns];
    await writeDisabled(sourceUrl, next);
    return next;
  });
}

export function queueDisabledSubRuleRead(
  sourceUrl,
  readDisabled = getDisabledSubRules
) {
  const pendingWrites = disabledSubRuleWriteQueue;
  return pendingWrites
    .catch(() => undefined)
    .then(() => readDisabled(sourceUrl));
}

export function queueDisabledSubRuleRemoval(
  sourceUrl,
  removeDisabled = removeDisabledSubRules
) {
  return queueDisabledSubRuleTask(() => removeDisabled(sourceUrl));
}

// 计算规则的初始表单值
const calculateInitialValues = (rule) => {
  // REVIEW: GLOBLA_RULE 存在拼写错误，疑似应为 GLOBAL_RULE。此处为兼容底层导出的拼写而沿用。
  const base = rule?.pattern === "*" ? GLOBLA_RULE : DEFAULT_RULE;
  const merged = { ...base, ...(rule || {}) };
  // 启动例外由弹窗管理，不属于普通规则表单的编辑字段。
  delete merged.siteAutoTranslateOverrides;
  return merged;
};

const getComparableFormValues = (values) => {
  const comparable = { injectCss: "", ...values };
  // Both an empty delay and "*" inherit the global delay for personal rules.
  if (
    comparable.pattern !== GLOBAL_KEY &&
    comparable.transOnlyRevertDelay === ""
  ) {
    comparable.transOnlyRevertDelay = GLOBAL_KEY;
  }
  // Number inputs and older saved rules can represent the same value differently.
  for (const name of [
    "splitLength",
    "transOnlyRevertDelay",
    "imageMinWidth",
    "imageMinHeight",
  ]) {
    const value = comparable[name];
    // Personal numeric zero inherits; a string zero overrides the global value.
    if (comparable.pattern !== GLOBAL_KEY && value === 0) continue;
    if (
      (typeof value === "number" ||
        (typeof value === "string" && value.trim() !== "")) &&
      Number.isFinite(Number(value))
    ) {
      comparable[name] =
        comparable.pattern !== GLOBAL_KEY && Number(value) === 0
          ? "0"
          : Number(value);
    }
  }
  return comparable;
};

const isSameFormValue = (first, second) =>
  isSameStorageValue(
    getComparableFormValues(first),
    getComparableFormValues(second)
  );

// 规则编辑/添加表单字段组件
function RuleFields({ rule, rules, setShow, setKeyword, draftId }) {
  // 判断当前是编辑已有规则模式还是添加新规则模式
  const editMode = useMemo(() => !!rule, [rule]);

  const i18n = useI18n();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const disabled = !rules || saving;
  const alert = useAlert();
  const { confirmDiscard } = useRuleDrafts();
  // 表单错误信息状态
  const [errors, setErrors] = useState({});
  // 记录表单的初始值，以便在取消编辑时恢复
  const [initialFormValues, setInitialFormValues] = useState(() =>
    calculateInitialValues(rule)
  );
  // 当前表单输入值的状态
  const [formValues, setFormValues] = useState(initialFormValues);
  const lastSyncedValuesRef = useRef(initialFormValues);
  // 是否展示高级选项（订阅规则查看时不显示 rules，默认展示高级；自定义规则默认折叠高级选项）
  const [showMore, setShowMore] = useState(!rules);
  useRevealSearchTarget(setShowMore);
  // 获取当前已启用的翻译服务 API 列表
  const { enabledApis } = useApiList();
  // 获取自定义文本样式列表
  const { allTextStyles } = useAllTextStyles();
  const autoScanRef = useRef(null);
  const highlightCleanupRef = useRef(null);
  useEffect(() => () => highlightCleanupRef.current?.(), []);

  const handleLocateAutoScan = () => {
    if (!autoScanRef.current || disabled) return;
    highlightCleanupRef.current?.();
    const reducedMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    const bounds = autoScanRef.current.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const header = document
      .querySelector(".kt-options-mobile-header")
      ?.getBoundingClientRect();
    // The fixed mobile header can cover a target that is inside the viewport.
    const visible =
      bounds.height > 0 &&
      bounds.top >= Math.max(viewportTop, header?.bottom ?? 0) &&
      bounds.bottom <= viewportTop + (viewport?.height ?? window.innerHeight);
    const clearHighlight = highlightSettingsTarget(
      autoScanRef.current,
      "auto_scan_page",
      visible ? null : reducedMotion ? "instant" : "smooth"
    );
    const timeout = setTimeout(clearHighlight, 6000);
    highlightCleanupRef.current = () => {
      clearTimeout(timeout);
      clearHighlight();
    };
  };

  // Preserve drafts when another rule changes or this rule's switch is toggled.
  useLayoutEffect(() => {
    const newInitialValues = calculateInitialValues(rule);
    const previous = lastSyncedValuesRef.current;
    if (savingRef.current || isSameFormValue(previous, newInitialValues))
      return;
    lastSyncedValuesRef.current = newInitialValues;
    setInitialFormValues(newInitialValues);
    setFormValues((draft) => {
      const next = { ...newInitialValues };
      const comparableDraft = getComparableFormValues(draft);
      const comparablePrevious = getComparableFormValues(previous);
      for (const name of Object.keys(draft)) {
        if (
          !isSameStorageValue(comparableDraft[name], comparablePrevious[name])
        ) {
          next[name] = draft[name];
        }
      }
      return next;
    });
  }, [rule]);

  // 从当前表单状态中解构各个字段，提供默认值
  const {
    pattern, // 匹配的域名或 URL 规则
    selector, // 翻译的目标 CSS 选择器
    keepSelector = "", // 保留不翻译的 CSS 选择器
    blockSelector = "", // 自定义块级元素 CSS 选择器
    rootsSelector = "", // 翻译的根容器 CSS 选择器
    ignoreSelector = "", // 忽略不翻译的 CSS 选择器
    terms, // 专有名词对照表（普通）
    aiTerms, // AI 专有名词对照表
    termsStyle = "", // 专有名词样式
    highlightStyle = "color: red;", // 高亮单词样式
    textExtStyle = "", // 译文额外 CSS 样式
    selectStyle = "", // 针对特定选择器的样式
    parentStyle = "", // 针对选择器父元素的样式
    grandStyle = "", // 针对选择器祖父元素的样式
    injectCss = "", // 页面注入 CSS 样式
    fromLang, // 源语言
    toLang, // 目标语言
    textStyle, // 预设译文样式 slug
    wrapOriginal = "false", // 是否为原文节点增加包裹元素
    originalTextStyle = "style_none", // 原文样式 slug
    transOpen, // 是否开启翻译
    // bgColor,
    // textDiyStyle,
    transOnly = "false", // 是否仅显示译文
    transOnlyRevert = "false", // 是否在鼠标悬停时恢复原文
    transOnlyRevertDelay = "0.5", // 鼠标悬停恢复原文的延迟时间（秒）
    autoScan = "true", // 是否自动扫描页面
    hasRichText = "true", // 是否包含富文本
    hasShadowroot = "false", // 是否包含 Shadow Root
    scanAll = "false", // 是否扫描所有节点
    isPlainText = "false", // 是否启用 <pre> 纯文本翻译
    // transTiming = OPT_TIMING_PAGESCROLL,
    transTag = DEFAULT_TRANS_TAG, // 翻译结果容器标签 (span / font)
    transTitle = "false", // 是否翻译网页标题
    // detectRemote = "true",
    // skipLangs = [],
    // fixerSelector = "",
    // fixerFunc = "-",
    // transRemoveHook = "",
    splitParagraph = OPT_SPLIT_PARAGRAPH_DISABLE, // 段落切分策略
    splitLength = 0, // 段落切分最大长度
    highlightWords = OPT_HIGHLIGHT_WORDS_DISABLE, // 单词高亮策略
    transOrder, // 文本顺序：由 DEFAULT_RULE / GLOBLA_RULE 提供初始值
    imageTransOpen = "true", // 是否开启图片翻译悬停
    imageSelector = "", // 图片翻译目标选择器
    imageIgnoreSelector = "", // 图片翻译排除选择器
    imageMinWidth = 120, // 图片最小宽度
    imageMinHeight = 80, // 图片最小高度
  } = formValues;

  const globalRule = rules?.list?.find((item) => item.pattern === GLOBAL_KEY);
  const effectiveWrapOriginal =
    wrapOriginal === GLOBAL_KEY
      ? globalRule?.wrapOriginal === "true"
      : wrapOriginal === "true";

  // 判断当前表单值是否与初始值不同，决定是否激活“保存”按钮
  const isModified = useMemo(() => {
    return !isSameFormValue(initialFormValues, formValues);
  }, [initialFormValues, formValues]);
  useRuleDraft(draftId, !!rules && isModified);

  // 校验当前输入的 pattern 是否与已有的其他规则冲突（重复的域名规则）
  const hasSamePattern = (str) => {
    for (const item of rules.list) {
      if (item.pattern === str && rule?.pattern !== str) {
        return true;
      }
    }
    return false;
  };

  // 输入框聚焦事件：清空对应输入框的错误提示
  const handleFocus = (e) => {
    e.preventDefault();
    const { name } = e.target;
    setErrors((pre) => ({ ...pre, [name]: "" }));
  };

  // 防抖处理：在新增规则时，随着用户输入 pattern，自动将其作为过滤关键字同步给父组件进行列表过滤显示
  const handlePatternChange = useMemo(
    () =>
      debounce(async (patterns) => {
        setKeyword(patterns.trim());
      }, 500),
    [setKeyword]
  );

  const updateFormValue = (name, value) => {
    setFormValues((pre) => ({ ...pre, [name]: value }));
    if (name === "pattern" && !editMode) {
      handlePatternChange(value);
    }
  };

  // Update the draft when a form field changes.
  const handleChange = (e) => {
    e.preventDefault();
    updateFormValue(e.target.name, e.target.value);
  };

  // Reset existing drafts without leaving the editable state.
  const handleCancel = (e) => {
    e.preventDefault();
    if (!editMode) {
      setShow(false);
    }
    setErrors({});
    setFormValues(initialFormValues);
  };

  // 恢复默认设置处理器：将当前规则配置内容还原为系统预置规则
  const handleRestore = (e) => {
    e.preventDefault();
    setFormValues(({ pattern }) => ({
      // REVIEW: GLOBLA_RULE 存在拼写错误。此处继续沿用。
      ...(pattern === "*" ? GLOBLA_RULE : DEFAULT_RULE),
      pattern,
    }));
  };

  // 规则表单保存/新增提交处理器
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (disabled || savingRef.current || (editMode && !isModified)) return;
    const errors = {};
    // 校验 pattern 不能为空
    if (!pattern.trim()) {
      errors.pattern = i18n("error_cant_be_blank");
    }
    // 校验 pattern 不能重复
    if (hasSamePattern(pattern)) {
      errors.pattern = i18n("error_duplicate_values");
    }
    // 全局规则模式下，目标选择器 selector 不能为空
    if (pattern === "*" && !errors.pattern && !selector.trim()) {
      errors.selector = i18n("error_cant_be_blank");
    }
    if (Object.keys(errors).length > 0) {
      setErrors(errors);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      if (editMode) {
        await rules.put(rule.pattern, formValues);
        lastSyncedValuesRef.current = formValues;
        setInitialFormValues(formValues);
      } else {
        await rules.add(formValues);
        setShow(false);
      }
      setErrors({});
    } catch (error) {
      logger.child("options").error("save rule", error);
      alert.error(error?.message || String(error));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // 全局继承选项（仅在非全局配置项本身编辑时展示，用于子配置继承全局配置值）
  const GlobalItem = rule?.pattern !== "*" && (
    <MenuItem key={GLOBAL_KEY} value={GLOBAL_KEY}>
      {GLOBAL_KEY}
    </MenuItem>
  );
  const lockedFieldProps = {
    className: "kt-rule-field--locked",
    InputProps: {
      endAdornment: (
        <InputAdornment position="end">
          <LockOutlinedIcon sx={{ fontSize: 17, color: "var(--kt-onv)" }} />
        </InputAdornment>
      ),
    },
  };
  const hasBlockingLegacyHook = Boolean(
    typeof formValues.transStartHook === "string" &&
      formValues.transStartHook.trim()
  );
  const hasIgnoredLegacyHooks = Boolean(
    (typeof formValues.transEndHook === "string" &&
      formValues.transEndHook.trim()) ||
      (typeof formValues.injectJs === "string" && formValues.injectJs.trim())
  );
  const hasLegacyHooks = hasBlockingLegacyHook || hasIgnoredLegacyHooks;

  const handleClearLegacyHooks = async () => {
    if (disabled || savingRef.current) return;
    const clearedHooks = {
      transStartHook: "",
      transEndHook: "",
      injectJs: "",
    };
    if (!editMode) {
      setFormValues((prev) => ({ ...prev, ...clearedHooks }));
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      // 仅清理并写入三个旧 Hook 字段，避免绕过正常表单校验将未保存的非法草稿写入存储
      await rules.put(rule.pattern, clearedHooks);
      lastSyncedValuesRef.current = {
        ...lastSyncedValuesRef.current,
        ...clearedHooks,
      };
      setInitialFormValues((prev) => ({ ...prev, ...clearedHooks }));
      setFormValues((prev) => ({ ...prev, ...clearedHooks }));
    } catch (error) {
      logger.child("options").error("clear legacy rule hooks", error);
      alert.error(error?.message || String(error));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <Stack spacing={2}>
        {hasLegacyHooks && (
          <Alert
            severity={hasBlockingLegacyHook ? "warning" : "info"}
            action={
              <Button
                color="inherit"
                size="small"
                disabled={disabled}
                onClick={handleClearLegacyHooks}
              >
                {i18n("clear_legacy_hooks", "清理旧 Hook 并保存")}
              </Button>
            }
          >
            {hasBlockingLegacyHook
              ? i18n(
                  "legacy_rule_hooks_disabled_notice",
                  "该规则仍包含已停用的自定义脚本 Hook（transStartHook）。为防止误发至非预期服务，系统已暂停该规则翻译，请核对翻译服务并清理旧 Hook。"
                )
              : i18n(
                  "legacy_rule_hooks_ignored_notice",
                  "该规则仍包含已停用的自定义脚本 Hook（transEndHook / injectJs）。运行时已忽略这些旧脚本（不影响当前翻译），建议点击右侧按钮清理。"
                )}
          </Alert>
        )}
        {/* 规则匹配模式输入框（如域名或通配符 '*'） */}
        <CodeField
          {...(rule?.pattern === "*" ? lockedFieldProps : {})}
          size="small"
          label={i18n("pattern")}
          error={!!errors.pattern}
          helperText={
            errors.pattern ||
            i18n(
              rule?.pattern === "*"
                ? "global_pattern_fixed_helper"
                : "pattern_helper"
            )
          }
          name="pattern"
          value={pattern}
          disabled={rule?.pattern === "*" || disabled}
          onChange={handleChange}
          onFocus={handleFocus}
        />
        {/* 翻译根容器选择器配置 */}
        <CodeField
          size="small"
          label={i18n("root_selector")}
          helperText={i18n("root_selector_helper")}
          name="rootsSelector"
          value={rootsSelector}
          disabled={disabled}
          onChange={handleChange}
        />
        {/* 忽略翻译的元素选择器配置 */}
        <CodeField
          size="small"
          label={i18n("ignore_selector")}
          helperText={i18n("ignore_selector_helper")}
          name="ignoreSelector"
          value={ignoreSelector}
          disabled={disabled}
          onChange={handleChange}
        />
        {/* 目标翻译元素选择器配置 */}
        <CodeField
          {...(autoScan === "true" ? lockedFieldProps : {})}
          {...(autoScan === "true" && !disabled
            ? {
                className: "kt-rule-field--locked kt-rule-field--jump",
                InputProps: {
                  onClick: handleLocateAutoScan,
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton
                        size="small"
                        sx={{ padding: 0 }}
                        aria-label={i18n("go_to_auto_scan_page")}
                        title={i18n("go_to_auto_scan_page")}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleLocateAutoScan();
                        }}
                      >
                        <LockOutlinedIcon
                          sx={{ fontSize: 17, color: "var(--kt-onv)" }}
                        />
                      </IconButton>
                    </InputAdornment>
                  ),
                },
              }
            : {})}
          size="small"
          label={i18n("target_selector")}
          error={!!errors.selector}
          helperText={
            errors.selector ||
            i18n(
              autoScan === "true"
                ? "selector_auto_scan_helper"
                : "selector_helper"
            )
          }
          name="selector"
          value={selector}
          disabled={autoScan === "true" || disabled}
          onChange={handleChange}
          onFocus={handleFocus}
        />
        {/* 保持不翻译元素选择器配置 */}
        <CodeField
          size="small"
          label={i18n("keep_selector")}
          helperText={i18n("keep_selector_helper")}
          name="keepSelector"
          value={keepSelector}
          disabled={disabled}
          onChange={handleChange}
        />
        {/* 自定义块级元素选择器配置 */}
        <CodeField
          size="small"
          label={i18n("block_selector")}
          helperText={i18n("block_selector_helper")}
          name="blockSelector"
          value={blockSelector}
          disabled={disabled}
          onChange={handleChange}
        />

        <Box>
          <Grid container spacing={2} columns={12}>
            {/* 翻译开关设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="transOpen"
                value={transOpen}
                label={i18n("translate_alt")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"true"}>{i18n("default_enabled")}</MenuItem>
                <MenuItem value={"false"}>{i18n("default_disabled")}</MenuItem>
              </TextField>
            </Grid>
            {/* 翻译引擎服务设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <ServiceSelect
                fullWidth
                scene={formValues}
                apis={
                  rule?.pattern === "*"
                    ? enabledApis
                    : [
                        { apiSlug: GLOBAL_KEY, apiName: i18n("follow_global") },
                        ...enabledApis,
                      ]
                }
                label={i18n("translate_service")}
                disabled={disabled}
                onChange={(apiSlug) =>
                  setFormValues((previous) => ({
                    ...previous,
                    apiSlug: apiSlug || GLOBAL_KEY,
                  }))
                }
              />
            </Grid>
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <ScenePromptSelect
                scene={{
                  ...formValues,
                  apiSlug:
                    formValues.apiSlug === GLOBAL_KEY
                      ? globalRule?.apiSlug
                      : formValues.apiSlug,
                }}
                apis={enabledApis}
                fullWidth
                label={i18n("translation_prompt", "翻译提示词")}
                value={formValues.promptSlug}
                disabled={disabled}
                onChange={(promptSlug) =>
                  updateFormValue("promptSlug", promptSlug)
                }
              />
            </Grid>
            {/* 源语言设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="fromLang"
                value={fromLang}
                label={i18n("from_lang")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                {OPT_LANGS_FROM.map(([lang, name]) => (
                  <MenuItem key={lang} value={lang}>
                    {name}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            {/* 目标语言设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="toLang"
                value={toLang}
                label={i18n("to_lang")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                {OPT_LANGS_TO.map(([lang, name]) => (
                  <MenuItem key={lang} value={lang}>
                    {name}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>

            {/* 自动扫描页面设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="autoScan"
                ref={autoScanRef}
                value={autoScan}
                label={i18n("auto_scan_page")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"false"}>{i18n("disable")}</MenuItem>
                <MenuItem value={"true"}>{i18n("enable")}</MenuItem>
              </TextField>
            </Grid>
            {/* 是否翻译富文本设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="hasRichText"
                value={hasRichText}
                label={i18n("has_rich_text")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"false"}>{i18n("disable")}</MenuItem>
                <MenuItem value={"true"}>{i18n("enable")}</MenuItem>
              </TextField>
            </Grid>
            {/* 是否支持 Shadow Root 内部文本翻译设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="hasShadowroot"
                value={hasShadowroot}
                label={i18n("has_shadowroot")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"false"}>{i18n("disable")}</MenuItem>
                <MenuItem value={"true"}>{i18n("enable")}</MenuItem>
              </TextField>
            </Grid>
            {/* 是否扫描处理页面中所有的节点设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="scanAll"
                value={scanAll}
                label={i18n("scan_all_nodes")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"false"}>{i18n("disable")}</MenuItem>
                <MenuItem value={"true"}>{i18n("enable")}</MenuItem>
              </TextField>
            </Grid>

            {/* 是否以纯文本模式翻译 <pre> 内容 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="isPlainText"
                value={isPlainText}
                label={i18n("plain_text_translate")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"false"}>{i18n("disable")}</MenuItem>
                <MenuItem value={"true"}>{i18n("enable")}</MenuItem>
              </TextField>
            </Grid>

            {/* 仅显示译文设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="transOnly"
                value={transOnly}
                label={i18n("show_only_translations")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"false"}>{i18n("disable")}</MenuItem>
                <MenuItem value={"true"}>{i18n("enable")}</MenuItem>
              </TextField>
            </Grid>

            {/* 文本顺序设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="transOrder"
                value={transOrder}
                label={i18n("trans_order")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value="original-first">
                  {i18n("original_first")}
                </MenuItem>
                <MenuItem value="translation-first">
                  {i18n("translation_first")}
                </MenuItem>
              </TextField>
            </Grid>

            {/* 悬停恢复原文设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="transOnlyRevert"
                value={transOnlyRevert}
                label={i18n("transonly_revert")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"false"}>{i18n("disable")}</MenuItem>
                <MenuItem value={"true"}>{i18n("enable")}</MenuItem>
              </TextField>
            </Grid>

            {/* 悬停恢复原文延迟时长配置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                size="small"
                fullWidth
                name="transOnlyRevertDelay"
                value={transOnlyRevertDelay}
                label={i18n("transonly_revert_delay")}
                disabled={disabled}
                onChange={handleChange}
                type="number"
                inputProps={{ min: 0, step: 0.1 }}
              />
            </Grid>

            {/* 长段落切分翻译配置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="splitParagraph"
                value={splitParagraph}
                label={i18n("split_paragraph")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                {OPT_SPLIT_PARAGRAPH_ALL.map((item) => (
                  <MenuItem key={item} value={item}>
                    {i18n(item)}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            {/* 长段落切分翻译的触发长度阈值 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <ValidationInput
                fullWidth
                size="small"
                label={i18n("split_length")}
                type="number"
                name="splitLength"
                value={splitLength}
                disabled={disabled}
                onChange={handleChange}
                min={0}
                max={1000}
              />
            </Grid>
            {/* 单词高亮标记设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="highlightWords"
                value={highlightWords}
                label={i18n("highlight_words")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                {OPT_HIGHLIGHT_WORDS_ALL.map((item) => (
                  <MenuItem key={item} value={item}>
                    {i18n(item)}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>

            {/* 是否翻译网页 title 标签配置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="transTitle"
                value={transTitle}
                label={i18n("translate_page_title")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"false"}>{i18n("disable")}</MenuItem>
                <MenuItem value={"true"}>{i18n("enable")}</MenuItem>
              </TextField>
            </Grid>
            {/* 插入译文所用的 HTML 标签设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="transTag"
                value={transTag}
                label={i18n("translation_element_tag")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value={"span"}>{`<span>`}</MenuItem>
                <MenuItem value={"font"}>{`<font>`}</MenuItem>
              </TextField>
            </Grid>

            {/* 自定义译文样式模板设置 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="textStyle"
                value={textStyle}
                label={i18n("text_style")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                {allTextStyles.map((item) => (
                  <MenuItem key={item.styleSlug} value={item.styleSlug}>
                    {item.styleName}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>

            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                size="small"
                fullWidth
                name="wrapOriginal"
                value={wrapOriginal}
                label={i18n("wrap_original")}
                disabled={disabled}
                onChange={handleChange}
              >
                {GlobalItem}
                <MenuItem value="false">{i18n("disable")}</MenuItem>
                <MenuItem value="true">{i18n("enable")}</MenuItem>
              </TextField>
            </Grid>

            {effectiveWrapOriginal && (
              <Grid item xs={12} sm={12} md={6} lg={6}>
                <TextField
                  select
                  size="small"
                  fullWidth
                  name="originalTextStyle"
                  value={originalTextStyle}
                  label={i18n("original_text_style")}
                  disabled={disabled}
                  onChange={handleChange}
                >
                  {GlobalItem}
                  {allTextStyles.map((item) => (
                    <MenuItem key={item.styleSlug} value={item.styleSlug}>
                      {item.styleName}
                    </MenuItem>
                  ))}
                </TextField>
              </Grid>
            )}
          </Grid>
        </Box>

        {/* 高级选项面板 */}
        {showMore && (
          <>
            <TerminologySelect
              value={formValues.termsList || []}
              disabled={disabled}
              onChange={(termsList) =>
                handleChange({
                  preventDefault() {},
                  target: { name: "termsList", value: termsList },
                })
              }
            />
            {/* 专有名词对照翻译设置 */}
            <TextField
              size="small"
              label={i18n("terms")}
              helperText={i18n("terms_helper")}
              name="terms"
              value={terms}
              disabled={disabled}
              onChange={handleChange}
              multiline
              maxRows={10}
            />
            {/* AI 翻译专有名词对照翻译设置 */}
            <TextField
              size="small"
              label={i18n("ai_terms")}
              helperText={i18n("ai_terms_helper")}
              name="aiTerms"
              value={aiTerms}
              disabled={disabled}
              onChange={handleChange}
              multiline
              maxRows={10}
            />

            {/* 术语高亮 CSS 样式定义 */}
            <CodeField
              size="small"
              label={i18n("terms_style")}
              name="termsStyle"
              value={termsStyle}
              disabled={disabled}
              onChange={handleChange}
              maxRows={10}
            />
            {/* 重点词高亮 CSS 样式定义 */}
            <CodeField
              size="small"
              label={i18n("highlight_style")}
              name="highlightStyle"
              value={highlightStyle}
              disabled={disabled}
              onChange={handleChange}
              maxRows={10}
            />
            {/* 译文额外 CSS 样式定义 */}
            <CodeField
              size="small"
              label={i18n("text_ext_style")}
              name="textExtStyle"
              value={textExtStyle}
              disabled={disabled}
              onChange={handleChange}
              maxRows={10}
            />
            {/* 针对翻译元素自身的 CSS 样式定义 */}
            <CodeField
              size="small"
              label={i18n("selector_style")}
              name="selectStyle"
              value={selectStyle}
              disabled={disabled}
              onChange={handleChange}
              maxRows={10}
            />
            {/* 针对翻译元素直接父级的 CSS 样式定义 */}
            <CodeField
              size="small"
              label={i18n("selector_parent_style")}
              name="parentStyle"
              value={parentStyle}
              disabled={disabled}
              onChange={handleChange}
              maxRows={10}
            />
            {/* 针对翻译元素祖父级的 CSS 样式定义 */}
            <CodeField
              size="small"
              label={i18n("selector_grand_style")}
              name="grandStyle"
              value={grandStyle}
              disabled={disabled}
              onChange={handleChange}
              maxRows={10}
            />

            {/* 页面注入的 CSS 样式代码 */}
            <CodeField
              size="small"
              label={i18n("inject_css")}
              helperText={i18n("inject_css_helper")}
              name="injectCss"
              value={injectCss}
              disabled={disabled}
              onChange={handleChange}
              maxRows={10}
            />

            {/* 图片翻译悬停开关 */}
            <TextField
              select
              size="small"
              fullWidth
              name="imageTransOpen"
              value={imageTransOpen}
              label={i18n("image_hover_enable", "网页图片悬停识别")}
              disabled={disabled}
              onChange={handleChange}
            >
              {GlobalItem}
              <MenuItem value={"true"}>
                {i18n("default_enabled", "开启")}
              </MenuItem>
              <MenuItem value={"false"}>
                {i18n("default_disabled", "关闭")}
              </MenuItem>
            </TextField>

            {/* 图片目标 CSS 选择器 */}
            <CodeField
              size="small"
              label={i18n("image_selector", "图片选择器")}
              helperText={i18n(
                "image_selector_helper",
                "自定义匹配需要识别的图片 CSS 选择器，留空则匹配默认图片"
              )}
              name="imageSelector"
              value={imageSelector}
              disabled={disabled}
              onChange={handleChange}
            />

            {/* 图片排除 CSS 选择器 */}
            <CodeField
              size="small"
              label={i18n("image_ignore_selector", "图片排除选择器")}
              helperText={i18n(
                "image_ignore_selector_helper",
                "自定义排除不进行悬停翻译的图片 CSS 选择器"
              )}
              name="imageIgnoreSelector"
              value={imageIgnoreSelector}
              disabled={disabled}
              onChange={handleChange}
            />

            {/* 图片最小宽高 */}
            <Grid container spacing={2} columns={12}>
              <Grid item xs={12} sm={6}>
                <TextField
                  type="number"
                  size="small"
                  fullWidth
                  name="imageMinWidth"
                  value={imageMinWidth}
                  label={i18n("image_min_width", "最小图片宽度 (px)")}
                  disabled={disabled}
                  onChange={handleChange}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  type="number"
                  size="small"
                  fullWidth
                  name="imageMinHeight"
                  value={imageMinHeight}
                  label={i18n("image_min_height", "最小图片高度 (px)")}
                  disabled={disabled}
                  onChange={handleChange}
                />
              </Grid>
            </Grid>
          </>
        )}

        {/* Rule actions */}
        {rules &&
          (editMode ? (
            // 编辑已有规则模式
            <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap">
              <LoadingButton
                size="small"
                variant="contained"
                type="submit"
                startIcon={<SaveIcon />}
                loading={saving}
                disabled={!isModified || saving}
              >
                {i18n("save")}
              </LoadingButton>
              {isModified && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={handleCancel}
                  startIcon={<CancelIcon />}
                  disabled={saving}
                >
                  {i18n("cancel")}
                </Button>
              )}
              <Button
                size="small"
                variant="outlined"
                onClick={handleRestore}
                disabled={saving}
              >
                {i18n("restore_default")}
              </Button>
              {rule?.pattern !== "*" && (
                <Button
                  size="small"
                  variant="outlined"
                  disabled={saving}
                  onClick={async (e) => {
                    e.preventDefault();
                    if (await confirmDiscard(draftId)) rules.del(rule.pattern);
                  }}
                  startIcon={<DeleteIcon />}
                >
                  {i18n("delete")}
                </Button>
              )}
              {/* 高级选项折叠展示开关 */}
              <ShowMoreButton showMore={showMore} onChange={setShowMore} />
            </Stack>
          ) : (
            // 新建添加规则模式
            <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap">
              {/* 新增规则保存 */}
              <LoadingButton
                size="small"
                variant="contained"
                type="submit"
                startIcon={<SaveIcon />}
                loading={saving}
                disabled={saving}
              >
                {i18n("save")}
              </LoadingButton>
              {/* 新增规则取消 */}
              <Button
                size="small"
                variant="outlined"
                onClick={handleCancel}
                startIcon={<CancelIcon />}
                disabled={saving}
              >
                {i18n("cancel")}
              </Button>
              {/* 高级选项折叠展示开关 */}
              <ShowMoreButton showMore={showMore} onChange={setShowMore} />
            </Stack>
          ))}
      </Stack>
    </form>
  );
}

// 规则折叠面板组件，用于展示和启用/禁用单个规则
function RuleAccordion({
  rule,
  rules,
  sourceUrl,
  isExpanded = false,
  draftId: suppliedDraftId,
}) {
  const i18n = useI18n();
  const { confirmDiscard } = useRuleDrafts();
  const draftId =
    suppliedDraftId ??
    (rules
      ? `rule:${rule.pattern}`
      : `subscription:${sourceUrl}:${rule.pattern}`);
  // 面板展开状态
  const [expanded, setExpanded] = useState(isExpanded);
  const isPersonalRule = !!rules && rule.pattern !== GLOBAL_KEY;
  const isSubRule = !rules;
  const isRuleEnabled = isPersonalRule ? rule.enabled !== false : true;

  // 用户是否手动禁用了该订阅规则
  const [disabledByUser, setDisabledByUser] = useState(
    isSubRule ? null : false
  );
  const [subRulePending, setSubRulePending] = useState(isSubRule);
  const subRuleRequestRef = useRef(0);
  const alert = useAlert();

  // 若为订阅规则（rules 不存在且 sourceUrl 存在），则在初始化时从存储中读取该 pattern 的启用/禁用状态
  useEffect(() => {
    if (!isSubRule || !sourceUrl) {
      setDisabledByUser(false);
      setSubRulePending(false);
      return undefined;
    }

    const requestId = ++subRuleRequestRef.current;
    let active = true;
    setDisabledByUser(null);
    setSubRulePending(true);

    void queueDisabledSubRuleRead(sourceUrl)
      .then((list) => {
        if (!active || requestId !== subRuleRequestRef.current) return;
        setDisabledByUser(Array.isArray(list) && list.includes(rule.pattern));
      })
      .catch((err) => {
        if (active && requestId === subRuleRequestRef.current) {
          setDisabledByUser(false);
          logger.child("options").info("getDisabledSubRules", err);
        }
      })
      .finally(() => {
        if (active && requestId === subRuleRequestRef.current) {
          setSubRulePending(false);
        }
      });

    return () => {
      active = false;
    };
  }, [isSubRule, rule.pattern, sourceUrl]);

  // 面板展开/折叠切换
  const handleChange = async (e, nextExpanded) => {
    if (!nextExpanded && !(await confirmDiscard(draftId))) return;
    setExpanded(nextExpanded);
  };

  const titleOpacity = isPersonalRule
    ? isRuleEnabled
      ? 1
      : 0.5
    : rules
      ? 1
      : 0.5;

  const handleSubRuleToggle = async (event) => {
    if (subRulePending) return;
    const enabled = event.target.checked;
    const toDisable = !enabled;
    const previousDisabled = disabledByUser;
    const requestId = ++subRuleRequestRef.current;
    setDisabledByUser(toDisable);
    setSubRulePending(true);
    try {
      await queueDisabledSubRuleUpdate(sourceUrl, rule.pattern, toDisable);
      if (requestId !== subRuleRequestRef.current) return;
      setDisabledByUser(toDisable);
      alert.success(i18n(toDisable ? "rule_disabled" : "rule_enabled"));
    } catch (err) {
      if (requestId !== subRuleRequestRef.current) return;
      setDisabledByUser(previousDisabled);
      logger.child("options").info("toggle disabled sub rule", err);
      alert.error(i18n("rule_toggle_failed"));
    } finally {
      if (requestId === subRuleRequestRef.current) {
        setSubRulePending(false);
      }
    }
  };

  const ruleSwitch = isPersonalRule ? (
    <Switch
      size="small"
      checked={isRuleEnabled}
      inputProps={{
        "aria-label": `Toggle personal rule ${rule.pattern}`,
      }}
      onChange={(event) => {
        const enabled = event.target.checked;
        rules.put(rule.pattern, { enabled });
        alert.success(i18n(enabled ? "rule_enabled" : "rule_disabled"));
      }}
    />
  ) : isSubRule ? (
    <Switch
      size="small"
      checked={disabledByUser === false}
      disabled={subRulePending}
      inputProps={{
        "aria-label": `Toggle subscription rule ${rule.pattern}`,
        "aria-busy": subRulePending,
      }}
      onChange={handleSubRuleToggle}
    />
  ) : null;

  return (
    <Box className="kt-rule-accordion" sx={{ position: "relative" }}>
      {ruleSwitch && (
        <Box
          className="kt-rule-enable-control"
          sx={{
            position: "absolute",
            top: 13,
            insetInlineStart: 14,
            zIndex: 2,
          }}
        >
          {ruleSwitch}
        </Box>
      )}
      <Accordion expanded={expanded} onChange={handleChange}>
        <AccordionSummary
          expandIcon={<ExpandMoreIcon />}
          className={ruleSwitch ? "kt-rule-summary--with-switch" : undefined}
        >
          <Typography
            sx={{
              opacity: titleOpacity,
              overflowWrap: "anywhere",
              flex: 1,
            }}
          >
            {rule.pattern === GLOBAL_KEY
              ? `[${i18n("global_rule")}] ${rule.pattern}`
              : rule.pattern}
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          {expanded && (
            <RuleFields rule={rule} rules={rules} draftId={draftId} />
          )}
        </AccordionDetails>
      </Accordion>
    </Box>
  );
}

// 规则分享按钮组件，允许将用户规则同步上传至 WebDAV 或云服务并生成分享链接
function ShareButton({ rules, injectRules, selectedUrl }) {
  const alert = useAlert();
  const i18n = useI18n();
  const [sharing, setSharing] = useState(false);
  const sharingRef = useRef(false);

  // 处理分享点击逻辑
  const handleClick = async () => {
    if (sharingRef.current) return;
    sharingRef.current = true;
    setSharing(true);
    try {
      // 获取同步配置
      const { syncType, syncUrl, syncKey } = await getSyncWithDefault();
      // 只有启用了 WebDAV 等云同步方式时，才支持生成分享
      if (syncType !== OPT_SYNCTYPE_WORKER || !syncUrl || !syncKey) {
        alert.warning(i18n("error_sync_setting"));
        return;
      }

      // 启动例外是个人偏好，不属于分享的订阅规则。
      const shareRules = rules.list.map((rule) => {
        const shared = { ...rule };
        delete shared.siteAutoTranslateOverrides;
        return shared;
      });
      // 如果启用了订阅规则注入，则一并合并当前选中的订阅规则以分享整个规则集
      if (injectRules) {
        const subRules = await loadOrFetchSubRules(selectedUrl);
        shareRules.splice(-1, 0, ...subRules);
      }

      // 将规则同步并生成唯一的云存储分享 URL
      const url = await syncShareRules({
        rules: shareRules,
        syncUrl,
        syncKey,
      });

      // 在新标签页中打开规则分享页面
      window.open(url, "_blank");
    } catch (err) {
      alert.warning(i18n("error_got_some_wrong"));
      logger.child("options").error("share rules", err);
    } finally {
      sharingRef.current = false;
      setSharing(false);
    }
  };

  return (
    <LoadingButton
      size="small"
      variant="outlined"
      onClick={handleClick}
      loading={sharing}
      aria-busy={sharing}
      startIcon={<ShareIcon />}
    >
      {i18n("share")}
    </LoadingButton>
  );
}

// 个人自定义规则面板组件
function UserRules({ subRules, rules }) {
  const i18n = useI18n();
  const { drafts } = useRuleDrafts();
  const ruleKeysRef = useRef({ keys: new Map(), nextKey: 0 });
  const getRuleKey = (pattern) => {
    const state = ruleKeysRef.current;
    if (!state.keys.has(pattern)) state.keys.set(pattern, ++state.nextKey);
    return state.keys.get(pattern);
  };
  const editableRules = {
    ...rules,
    put: async (pattern, values) => {
      const nextPattern = values.pattern;
      if (!nextPattern || nextPattern === pattern)
        return rules.put(pattern, values);

      // The optimistic rename and any rollback must keep the draft mounted.
      const keys = ruleKeysRef.current.keys;
      keys.set(nextPattern, getRuleKey(pattern));
      try {
        const result = await rules.put(pattern, values);
        keys.delete(pattern);
        return result;
      } catch (error) {
        keys.delete(nextPattern);
        throw error;
      }
    },
  };
  // 控制是否显示“添加新规则”的表单面板
  const [showAdd, setShowAdd] = useState(false);
  // 获取当前偏好设置并更新设置方法
  const { setting, updateSetting } = useSetting();
  // 匹配关键字状态，用于在添加规则时辅助输入或做本地规则检索
  const [keyword, setKeyword] = useState("");
  // 全局确认弹框
  const confirm = useConfirm();

  // 是否注入订阅的翻译规则
  const injectRules = !!setting?.injectRules;
  // 获取订阅的 URL 和当前订阅下的具体规则列表
  const { selectedUrl, selectedRules } = subRules;

  const autoTranslateOverrides = normalizeSiteAutoTranslateOverrides(
    rules.list.find((rule) => rule.pattern === GLOBAL_KEY)
      ?.siteAutoTranslateOverrides
  ).filter((entry) => !keyword || entry.pattern.includes(keyword));

  // 规则备份文件导入
  const handleImport = async (data) => {
    try {
      await rules.merge(JSON.parse(data));
    } catch (err) {
      logger.child("options").error("import rules", err);
    }
  };

  // 切换是否将自定义规则集注入到运行上下文的设置
  const handleInject = () => {
    updateSetting({
      injectRules: !injectRules,
    });
  };

  // 清空所有自定义规则
  const handleClearAll = async () => {
    const isConfirmed = await confirm({
      confirmText: i18n("confirm_title"),
      cancelText: i18n("cancel"),
    });
    if (isConfirmed) {
      rules.clear();
    }
  };

  // 若关闭了“添加新规则”面板，重置本地过滤关键字
  useEffect(() => {
    if (!showAdd) {
      setKeyword("");
    }
  }, [showAdd]);

  // 规则列表未加载完成时暂不渲染
  if (!rules.list) {
    return;
  }

  return (
    <Stack spacing={3}>
      {/* 规则操作按钮栏 */}
      <Stack
        direction="row"
        alignItems="center"
        spacing={2}
        useFlexGap
        flexWrap="wrap"
      >
        {/* 点击展开添加规则面板 */}
        <Button
          size="small"
          variant="contained"
          disabled={showAdd}
          onClick={(e) => {
            e.preventDefault();
            setShowAdd(true);
          }}
          startIcon={<AddIcon />}
        >
          {i18n("add")}
        </Button>

        {/* 导入、导出、分享、清空、帮助与注入配置切换 */}
        <UploadButton text={i18n("import")} handleImport={handleImport} />
        <DownloadButton
          handleData={() => JSON.stringify([...rules.list], null, 2)}
          text={i18n("export")}
          fileName={`kiss-rules_v2_${Date.now()}.json`}
        />

        <ShareButton
          rules={rules}
          injectRules={injectRules}
          selectedUrl={selectedUrl}
        />

        <Button
          size="small"
          variant="outlined"
          onClick={handleClearAll}
          startIcon={<ClearAllIcon />}
        >
          {i18n("clear_all")}
        </Button>

        <HelpButton url={URL_KISS_RULES_NEW_ISSUE} />

        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={injectRules}
              onChange={handleInject}
            />
          }
          label={i18n("inject_rules")}
        />
      </Stack>

      {/* 新增规则的表单录入面板 */}
      {showAdd && (
        <RuleFields
          rules={rules}
          setShow={setShowAdd}
          setKeyword={setKeyword}
          draftId="new-rule"
        />
      )}

      {/* 独立展示启动例外，允许恢复继承而不删除普通站点规则。 */}
      {autoTranslateOverrides.length > 0 && (
        <Stack
          spacing={1}
          role="group"
          aria-label={i18n("site_auto_exceptions")}
        >
          <Typography variant="subtitle2">
            {i18n("site_auto_exceptions")}
          </Typography>
          {autoTranslateOverrides.map(({ pattern, transOpen }) => (
            <Stack
              key={pattern}
              direction="row"
              spacing={1}
              alignItems="center"
              flexWrap="wrap"
            >
              <Typography sx={{ overflowWrap: "anywhere" }}>
                {pattern.replace(/^hostname:/, "")}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {i18n(
                  transOpen === "true" ? "default_enabled" : "default_disabled"
                )}
              </Typography>
              <Button
                size="small"
                aria-label={`${i18n("site_auto_restore_inheritance")} ${pattern.replace(/^hostname:/, "")}`}
                onClick={() => rules.removeSiteAutoTranslateOverride(pattern)}
              >
                {i18n("site_auto_restore_inheritance")}
              </Button>
            </Stack>
          ))}
        </Stack>
      )}

      {/* 用户自定义的域名/网址规则列表（支持输入匹配过滤，排除 '*' 全局配置） */}
      <Box>
        {rules.list
          .filter(
            (rule) =>
              rule.pattern !== "*" &&
              (drafts.has(`rule:${getRuleKey(rule.pattern)}`) ||
                rule.pattern.includes(keyword) ||
                keyword.includes(rule.pattern))
          )
          .map((rule) => (
            <RuleAccordion
              key={getRuleKey(rule.pattern)}
              rule={rule}
              rules={editableRules}
              draftId={`rule:${getRuleKey(rule.pattern)}`}
            />
          ))}
      </Box>

      {/* 如果勾选了注入订阅规则，则在此处以只读或独立开关形式展示当前选中的外部订阅规则集 */}
      {injectRules && (
        <Box>
          {selectedRules
            .filter(
              (rule) =>
                rule.pattern.includes(keyword) || keyword.includes(rule.pattern)
            )
            .map((rule) => (
              <RuleAccordion
                key={rule.pattern}
                rule={rule}
                sourceUrl={selectedUrl}
              />
            ))}
        </Box>
      )}
    </Stack>
  );
}

// 单个订阅规则项组件，用于显示规则源地址、最近同步时间以及删除和手动同步操作
function SubRulesItem({
  index,
  url,
  syncAt,
  selectedUrl,
  delSub,
  setSelectedRulesForUrl,
  updateDataCache,
  deleteDataCache,
}) {
  const [loading, setLoading] = useState(false);
  const alert = useAlert();

  // 删除订阅规则源
  const handleDel = async () => {
    try {
      await delSub(url); // 从订阅列表中移除 URL
      await delSubRules(url); // 删除本地缓存的对应规则集数据
      await deleteDataCache(url); // 删除本地同步的时间戳缓存
      // 移除针对该订阅源下单独定制的规则禁用状态
      try {
        await queueDisabledSubRuleRemoval(url);
      } catch (err) {
        logger.child("options").info("removeDisabledSubRules", err);
      }
    } catch (err) {
      logger.child("options").info("del subrules", err);
    }
  };

  // 手动同步/更新当前订阅源的规则
  const handleSync = async () => {
    try {
      setLoading(true);
      const rules = await syncSubRules(url); // 发起网络请求获取最新的订阅规则
      // 如果当前正处于选中查看状态，则立刻更新 UI 中正在展示的规则列表
      if (rules.length > 0) {
        setSelectedRulesForUrl(url, rules);
      }
      await updateDataCache(url); // 更新最近同步时间戳
    } catch (err) {
      logger.child("options").warn("sync sub rules", err);
      alert.error(
        <>
          <p>Sync Error:</p>
          <pre>{err.message}</pre>
        </>
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={2}
      useFlexGap
      flexWrap="wrap"
    >
      {/* 规则源单选框 */}
      <FormControlLabel
        value={url}
        control={<Radio />}
        sx={{
          overflowWrap: "anywhere",
        }}
        label={url}
      />

      {/* 显示最近同步时间 */}
      {syncAt && (
        <span style={{ marginLeft: "0.5em", opacity: 0.5 }}>
          [{new Date(syncAt).toLocaleString()}]
        </span>
      )}

      <IconButton
        size="small"
        onClick={handleSync}
        disabled={loading}
        aria-label={`Sync subscription ${url}`}
        aria-disabled={loading}
        aria-busy={loading}
      >
        {loading ? (
          <CircularProgress size={20} />
        ) : (
          <SyncIcon fontSize="small" />
        )}
      </IconButton>

      {/* 首个默认订阅源，以及当前正在选中的订阅源不允许删除 */}
      {index !== 0 && selectedUrl !== url && (
        <IconButton
          size="small"
          onClick={handleDel}
          aria-label={`Delete subscription ${url}`}
        >
          <DeleteIcon fontSize="small" />
        </IconButton>
      )}
    </Stack>
  );
}

// 订阅规则源新增组件
function SubRulesEdit({ subList, beginSubAdd, addSub, updateDataCache }) {
  const i18n = useI18n();
  // 输入的订阅 URL
  const [inputText, setInputText] = useState("");
  // 输入校验错误提示
  const [inputError, setInputError] = useState("");
  // 控制是否展示 URL 输入栏
  const [showInput, setShowInput] = useState(false);
  useRevealSearchTarget(setShowInput, ["subscribe_url"]);
  const [loading, setLoading] = useState(false);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 取消并隐藏输入栏
  const handleCancel = (e) => {
    e.preventDefault();
    requestIdRef.current += 1;
    setLoading(false);
    setShowInput(false);
    setInputText("");
    setInputError("");
  };

  // 保存新增的订阅源
  const handleSave = async (e) => {
    e.preventDefault();
    const url = inputText.trim();

    if (!url) {
      setInputError(i18n("error_cant_be_blank"));
      return;
    }

    // 避免重复订阅同一个 URL
    if (subList.some((item) => item.url === url)) {
      setInputError(i18n("error_duplicate_values"));
      return;
    }

    const requestId = ++requestIdRef.current;
    const operation = beginSubAdd(url);
    const isCurrent = () =>
      requestId === requestIdRef.current && operation.isCurrent();
    try {
      setLoading(true);
      const rules = await syncSubRules(url, { shouldCommit: isCurrent });
      if (!isCurrent()) return;
      // REVIEW: 若获取成功但返回的规则数刚好为 0（如合法的空订阅源），直接抛错并提示“获取 URL 失败 (error_fetch_url)”不够精确
      if (rules.length === 0) {
        throw new Error("empty rules");
      }
      await addSub(url); // 将新订阅源添加到列表
      if (!isCurrent()) return;
      await updateDataCache(url); // 记录首次同步的时间戳
      if (!mountedRef.current || !isCurrent()) return;
      setShowInput(false);
      setInputText("");
    } catch (err) {
      if (!isCurrent()) return;
      logger.child("options").error("fetch rules", err);
      if (mountedRef.current) setInputError(i18n("error_fetch_url"));
    } finally {
      operation.finish();
      if (mountedRef.current && requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  };

  const handleInput = (e) => {
    e.preventDefault();
    setInputText(e.target.value);
  };

  const handleFocus = (e) => {
    e.preventDefault();
    setInputError("");
  };

  return (
    <>
      <Stack
        direction="row"
        alignItems="center"
        spacing={2}
        useFlexGap
        flexWrap="wrap"
      >
        {/* 点击展开新增订阅 URL 输入框 */}
        <Button
          size="small"
          variant="contained"
          disabled={showInput}
          onClick={(e) => {
            e.preventDefault();
            setShowInput(true);
          }}
          startIcon={<AddIcon />}
        >
          {i18n("add")}
        </Button>
        <HelpButton url={URL_KISS_RULES_NEW_ISSUE} />
      </Stack>

      {showInput && (
        <>
          <TextField
            size="small"
            value={inputText}
            error={!!inputError}
            helperText={inputError}
            onChange={handleInput}
            onFocus={handleFocus}
            label={i18n("subscribe_url")}
          />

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
              disabled={loading}
              startIcon={<SaveIcon />}
            >
              {i18n("save")}
            </Button>
            <Button
              size="small"
              variant="outlined"
              onClick={handleCancel}
              startIcon={<CancelIcon />}
            >
              {i18n("cancel")}
            </Button>
          </Stack>
        </>
      )}
    </>
  );
}

// 订阅规则配置主面板组件
function SubRules({ subRules, syncCaches }) {
  const i18n = useI18n();
  const rulesListRef = useRef(null);
  const [rulesListHeight, setRulesListHeight] = useState(0);
  const {
    subList, // 订阅源列表
    selectSub, // 选择订阅源方法
    beginSubAdd,
    addSub, // 添加订阅源方法
    delSub, // 删除订阅源方法
    selectedUrl, // 当前选中的订阅 URL
    selectedRules, // 当前选中订阅源下的规则集列表
    setSelectedRulesForUrl, // Update the rules for the currently selected subscription.
    loading, // 是否正在同步/加载
  } = subRules;

  const { dataCaches, updateDataCache, deleteDataCache, reloadSync } =
    syncCaches;

  useEffect(() => {
    if (loading) return;
    // Automatic downloads write timestamps outside this view's cache state.
    // Refresh when opening the tab or finishing a subscription load.
    reloadSync().catch((error) =>
      logger.child("options").warn("load sync caches", error)
    );
  }, [loading, selectedUrl, reloadSync]);

  useLayoutEffect(() => {
    const listElement = rulesListRef.current;
    if (loading || !listElement) return undefined;

    const measure = () => {
      const nextHeight = Math.ceil(listElement.getBoundingClientRect().height);
      setRulesListHeight((current) =>
        current === nextHeight ? current : nextHeight
      );
    };
    measure();

    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(listElement);
    return () => observer.disconnect();
  }, [loading, selectedRules.length]);

  // 切换选中的订阅规则源
  const handleSelect = (e) => {
    const url = e.target.value;
    selectSub(url);
  };

  return (
    <Stack spacing={3}>
      {/* 新增订阅源按钮及输入框 */}
      <SubRulesEdit
        subList={subList}
        beginSubAdd={beginSubAdd}
        addSub={addSub}
        updateDataCache={updateDataCache}
      />

      {/* 订阅源单选列表 */}
      <RadioGroup
        value={selectedUrl}
        onChange={handleSelect}
        aria-label={i18n("subscribe_rules")}
      >
        {subList.map((item, index) => (
          <SubRulesItem
            key={item.url}
            url={item.url}
            syncAt={dataCaches[item.url]}
            index={index}
            selectedUrl={selectedUrl}
            delSub={delSub}
            setSelectedRulesForUrl={setSelectedRulesForUrl}
            updateDataCache={updateDataCache}
            deleteDataCache={deleteDataCache}
          />
        ))}
      </RadioGroup>

      {/* 显示当前选中订阅源下的具体规则集折叠面板 */}
      <Box
        ref={rulesListRef}
        aria-busy={loading}
        sx={{
          minHeight: loading ? Math.max(80, rulesListHeight) : undefined,
        }}
      >
        {loading ? (
          <Box
            sx={{
              display: "grid",
              minHeight: 80,
              placeItems: "center",
            }}
          >
            <CircularProgress />
          </Box>
        ) : (
          selectedRules.map((rule) => (
            <RuleAccordion
              key={rule.pattern}
              rule={rule}
              sourceUrl={selectedUrl}
            />
          ))
        )}
      </Box>
    </Stack>
  );
}

// 全局默认规则面板组件（单独将 pattern 为 "*" 的规则抽出来，作为第一标签页展示）
function GlobalRule({ rules }) {
  // 从自定义规则列表的末尾提取全局默认规则 '*'
  const globalRule = useMemo(
    () => rules.list[rules.list.length - 1],
    [rules.list]
  );

  // 未加载到全局规则时暂不渲染
  if (!globalRule) {
    return;
  }

  return (
    <Stack spacing={3}>
      <RuleAccordion
        key={globalRule.pattern}
        rule={globalRule}
        rules={rules}
        isExpanded={true} // 默认展开全局规则面板
      />
    </Stack>
  );
}

// 规则设置中心主入口组件，负责全局规则、自定义规则、订阅规则的三栏式标签切换展示
function RulesContent() {
  const i18n = useI18n();
  // 当前处于激活状态的标签页索引 (0: 全局规则, 1: 自定义规则, 2: 订阅规则)
  const [activeTab, setActiveTab] = useState(0);
  const { hasDrafts, confirmDiscard } = useRuleDrafts();
  const { target: searchTarget, navigationKey } = useSettingsSearchNavigation();
  useEffect(() => {
    if (searchTarget) {
      const nextTab = ["subscribe_rules", "subscribe_url"].includes(
        searchTarget
      )
        ? 2
        : searchTarget === "inject_rules"
          ? 1
          : 0;
      if (nextTab === activeTab) return undefined;
      if (!hasDrafts) {
        setActiveTab(nextTab);
        return undefined;
      }
      let active = true;
      confirmDiscard().then((discard) => {
        if (active && discard) setActiveTab(nextTab);
      });
      return () => {
        active = false;
      };
    }
    // Only explicit search navigation should switch tabs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchTarget, navigationKey]);
  const subRules = useSubRules();
  const rules = useRules();
  // Keep cache writes alive when a subscription action outlasts its tab.
  const syncCaches = useSyncCaches();

  // 标签页切换处理器
  const handleTabChange = async (e, newValue) => {
    if (newValue !== activeTab && (await confirmDiscard()))
      setActiveTab(newValue);
  };

  return (
    <Box>
      <Stack spacing={3}>
        {/* 顶部规则警示/说明提示框 */}
        <Alert severity="info">
          {i18n("rules_warn_1")}
          <br />
          {i18n("rules_warn_2")}
          <br />
          {i18n("rules_warn_3")}
        </Alert>

        {/* 规则分类选项卡导航 */}
        <Tabs
          value={activeTab}
          onChange={handleTabChange}
          aria-label={i18n("rules_setting")}
        >
          <Tab
            id="kt-rules-global-tab"
            aria-controls="kt-rules-global-panel"
            label={i18n("global_rule")}
          />
          <Tab
            id="kt-rules-personal-tab"
            aria-controls="kt-rules-personal-panel"
            label={i18n("personal_rules")}
          />
          <Tab
            id="kt-rules-subscribe-tab"
            aria-controls="kt-rules-subscribe-panel"
            label={i18n("subscribe_rules")}
          />
          {/* <Tab label={i18n("overwrite_subscribe_rules")} /> */}
        </Tabs>
        {/* 全局默认规则视图 (Tab 0) */}
        <div
          id="kt-rules-global-panel"
          role="tabpanel"
          aria-labelledby="kt-rules-global-tab"
          hidden={activeTab !== 0}
        >
          {activeTab === 0 && <GlobalRule rules={rules} />}
        </div>
        {/* 个人自定义规则视图 (Tab 1) */}
        <div
          id="kt-rules-personal-panel"
          role="tabpanel"
          aria-labelledby="kt-rules-personal-tab"
          hidden={activeTab !== 1}
        >
          {activeTab === 1 && <UserRules subRules={subRules} rules={rules} />}
        </div>
        {/* 外部规则订阅视图 (Tab 2) */}
        <div
          id="kt-rules-subscribe-panel"
          role="tabpanel"
          aria-labelledby="kt-rules-subscribe-tab"
          hidden={activeTab !== 2}
        >
          {activeTab === 2 && (
            <SubRules subRules={subRules} syncCaches={syncCaches} />
          )}
        </div>
        {/* <div hidden={activeTab !== 3}>{activeTab === 3 && <OwSubRule />}</div> */}
      </Stack>
    </Box>
  );
}

export default function Rules({ guardNavigation = false }) {
  return (
    <RuleDraftProvider guardNavigation={guardNavigation}>
      <RulesContent />
    </RuleDraftProvider>
  );
}
