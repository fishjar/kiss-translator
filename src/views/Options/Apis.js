import TerminologySelect from "./TerminologySelect";
import { localizeServiceName } from "../../providers/localization";
import { useProviderI18n } from "../../hooks/ProviderI18n";
import SensitiveTextField from "./SensitiveTextField";
import QuickTranslationTest from "./QuickTranslationTest";
import ThinkingOptions from "./ThinkingOptions";
import useServiceFeedback, {
  describeConfigurationError,
} from "./ServiceFeedback";
import CapabilityOptions from "./CapabilityOptions";
import localModelTasks from "../../config/localModelTasks.json";
import {
  ServiceFormHeader,
  BooleanServiceOption,
  serviceTransportFeatures,
  AsrDurationSetting,
  ServiceTimeoutSetting,
  serviceFieldsGridSx,
} from "./ServiceForm";
import { asrMaxDurationSeconds } from "../../providers/asrLimits";
import {
  supportedApiCapabilities,
  enabledApiCapabilities,
  projectApiCapabilities,
} from "../../config/serviceSelection";
import {
  validateEnabledCapabilities,
  reconcileEnabledCapabilities,
} from "../../providers/capabilities";
import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useLayoutEffect,
  useRef,
} from "react";
import PluginInstanceFields from "./PluginInstanceFields";
import NativeCapabilityTest from "./NativeCapabilityTest";
import {
  builtinFieldBounds,
  builtinSettingFields,
  validateBuiltinSettingChanges,
} from "../../builtin-plugins/fields";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import CodeField from "./CodeField";
import Button from "@mui/material/Button";
import MenuItem from "@mui/material/MenuItem";
import { useI18n } from "../../hooks/I18n";
import { registerI18n } from "../../config/i18n";
import { CUSTOM_API_HELP_I18N } from "../../config/locales/customApiHelp";
import Typography from "@mui/material/Typography";
import AddServiceMenu from "./AddServiceMenu";
import {
  AddIcon,
  BlockIcon,
  CheckBoxRoundedIcon,
  CheckBoxOutlineBlankRoundedIcon,
  CheckCircleOutlineIcon,
  DeleteIcon,
  DragIndicatorIcon,
  KeyboardArrowDownIcon,
  PushPinIcon,
  SwapVertIcon,
} from "../../components/icons";
import Alert from "@mui/material/Alert";
import { useAlert } from "../../hooks/Alert";
import Menu from "@mui/material/Menu";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import Tooltip from "@mui/material/Tooltip";
import Link from "@mui/material/Link";
import {
  API_SORT_MODES,
  getApiDisplayName,
  getApiSortMode,
  useApiList,
  useApiItem,
} from "../../hooks/Api";
import { useConfirm } from "../../hooks/Confirm";
import { fetchModelCatalog } from "../../libs/modelList";
import Box from "@mui/material/Box";
import ReusableAutocomplete from "./ReusableAutocomplete";
import TtsVoiceSelect from "./TtsVoiceSelect";
import { OPT_TRANS_SYSTEM_TTS } from "../../config/apiConstants";
import ShowMoreButton from "./ShowMoreButton";
import {
  OPT_TRANS_DEEPLX,
  // OPT_TRANS_OLLAMA,
  OPT_TRANS_CUSTOMIZE,
  OPT_TRANS_EPHONEAI,
  OPT_TRANS_APIMART,
  OPT_TRANS_BUILTINAI,
  OPT_TRANS_QWENMT,
  OPT_TRANS_YANDEX,
  OPT_TRANS_OPENROUTER,
  OPT_TRANS_GEMINI,
  OPT_TRANS_GEMINI_2,
  DEFAULT_FETCH_LIMIT,
  DEFAULT_FETCH_INTERVAL,
  DEFAULT_HTTP_TIMEOUT,
  DEFAULT_BATCH_INTERVAL,
  DEFAULT_BATCH_SIZE,
  DEFAULT_BATCH_LENGTH,
  DEFAULT_BATCH_CONCURRENCY,
  DEFAULT_CONTEXT_SIZE,
  API_SPE_TYPES,
  BUILTIN_STONES,
  BUILTIN_PLACEHOLDERS,
  BUILTIN_PLACETAGS,
  OPT_TRANS_AZUREAI,
  THINKING_API_REGISTRY,
  getOpenRouterThinkingCapability,
  getThinkingCapability,
  isThinkingMinimumFallback,
  normalizeThinkingSettings,
  DEFAULT_NOBATCH_PROMPT_SLUG,
  DEFAULT_BATCH_PROMPT_SLUG,
  DEFAULT_SUBTITLE_PROMPT_SLUG,
  DEFAULT_DICTIONARY_PROMPT_SLUG,
  PROMPT_CATEGORY_BATCH_SYSTEM,
  getAllTranslationPromptOptions,
  getTranslationPromptDisplayName,
  getDictionaryPromptOptions,
  getPromptDisplayName,
  getSubtitlePromptOptions,
} from "../../config";
import ValidationInput from "../../hooks/ValidationInput";
import { supportsApiCapability } from "../../config/serviceSelection";
import {
  DEFAULT_VLM_PROMPT_SLUG,
  getVlmPromptOptions,
} from "../../config/prompt";
import { usePromptList } from "../../hooks/Prompt";
import ApiProviderIcon from "../../components/ApiProviderIcon";
import {
  useRevealSearchTarget,
  useSettingsSearchTarget,
  useSettingsSearchNavigation,
} from "./SettingsSearchTarget";
import { supportsApiSearchTarget } from "./apiSearch";

registerI18n(CUSTOM_API_HELP_I18N);

const API_LIST_CONTROL_SIZE = 24;
const API_LIST_CONTROL_GAP = 0.5;

const apiListControlSx = {
  width: API_LIST_CONTROL_SIZE,
  height: API_LIST_CONTROL_SIZE,
  flex: `0 0 ${API_LIST_CONTROL_SIZE}px`,
};

const EPHONEAI_MODELS = [
  "gpt-6-luna",
  "gpt-5.4-mini",
  "gpt-5.4-nano",
  "grok-4.20-beta-0309-non-reasoning",
];

const APIMART_MODELS = ["gpt-5.6-luna", "gpt-5.4-mini"];

const QWEN_MT_MODELS = [
  "qwen-mt-flash",
  "qwen-mt-plus",
  "qwen-mt-lite",
  "qwen-mt-turbo",
];

function ApiFields({ apiSlug, deleteApi, copyApi, onCollapse, onDirtyChange }) {
  const { api } = useApiItem(apiSlug);
  if (api?.provider && api.provider.implementation.kind !== "native")
    return (
      <PluginInstanceFields
        key={apiSlug}
        api={api}
        deleteApi={deleteApi}
        copyApi={copyApi}
        onCollapse={onCollapse}
        onDirtyChange={onDirtyChange}
      />
    );
  return (
    <LegacyApiFields
      apiSlug={apiSlug}
      deleteApi={deleteApi}
      copyApi={copyApi}
      onCollapse={onCollapse}
      onDirtyChange={onDirtyChange}
    />
  );
}

function LegacyApiFields({
  apiSlug,
  deleteApi,
  copyApi,
  onCollapse,
  onDirtyChange,
}) {
  const { api, update, reset } = useApiItem(apiSlug);
  const { prompts } = usePromptList();
  const i18n = useI18n();
  const [formData, setFormData] = useState(() => api || {});
  const [showMore, setShowMore] = useState(false);
  const { showFeedback, feedbackDialog } = useServiceFeedback();
  const [saving, setSaving] = useState(false);
  const pendingSave = useRef(false);
  const alert = useAlert();
  useRevealSearchTarget(setShowMore);
  const searchTarget = useSettingsSearchTarget();
  const [modelOptions, setModelOptions] = useState([]);
  const [modelThinkingCapabilities, setModelThinkingCapabilities] = useState(
    {}
  );
  const modelThinkingCapabilitiesRef = useRef({});
  const [modelListStatus, setModelListStatus] = useState("idle");
  const [modelListError, setModelListError] = useState("");
  const requestedModelListKeyRef = useRef("");
  const lastSyncedApiRef = useRef(api);
  const pendingOpenRouterResolutionRef = useRef(false);
  const confirm = useConfirm();
  const [actionsAnchorEl, setActionsAnchorEl] = useState(null);
  const actionsMenuOpen = Boolean(actionsAnchorEl);

  useLayoutEffect(() => {
    // Capture the baseline before React processes the queued state update.
    // Keep edits relative to the committed baseline during an optimistic write.
    // A failed write may publish the old API again before its promise rejects.
    const previousApi = pendingSave.current || lastSyncedApiRef.current;
    setFormData((currentFormData) => {
      if (
        !api ||
        currentFormData?.apiSlug !== apiSlug ||
        previousApi?.apiSlug !== apiSlug
      ) {
        return api || {};
      }

      // Rebase only edited fields so newer persisted values are not rolled back.
      const draftChanges = Object.fromEntries(
        Object.entries(currentFormData).filter(
          ([key, value]) =>
            JSON.stringify(value) !== JSON.stringify(previousApi[key])
        )
      );
      const nextFormData = { ...api, ...draftChanges };
      if (
        Boolean(nextFormData.isDisabled) !== Boolean(currentFormData.isDisabled)
      ) {
        // A synced status change also owns its dependent pin/disabled order.
        nextFormData.sortOrder = api.sortOrder;
      }
      return nextFormData;
    });
    lastSyncedApiRef.current = api;
  }, [api, apiSlug]);

  useLayoutEffect(() => {
    setShowMore(false);
    setModelOptions([]);
    setModelThinkingCapabilities({});
    modelThinkingCapabilitiesRef.current = {};
    setModelListStatus("idle");
    setModelListError("");
    setActionsAnchorEl(null);
    requestedModelListKeyRef.current = "";
    pendingOpenRouterResolutionRef.current = false;
  }, [apiSlug]);

  const activeFormData = useMemo(
    () => (formData?.apiSlug === apiSlug ? formData : api || {}),
    [api, apiSlug, formData]
  );

  const isModified = useMemo(() => {
    if (!api || activeFormData?.apiSlug !== apiSlug) {
      return false;
    }

    return JSON.stringify(api) !== JSON.stringify(activeFormData);
  }, [api, apiSlug, activeFormData]);

  useEffect(() => {
    onDirtyChange?.(isModified);
  }, [isModified, onDirtyChange]);

  const handleChange = (e) => {
    let { name, value, type, checked } = e.target;

    if (type === "checkbox" || type === "switch") {
      value = checked;
    }
    const backends =
      name === "modelRef" ? localModelTasks.backends[value] : null;
    // 切换模型时先选定支持的设备，避免按旧设备计算能力导致服务失效。
    const nextDevice =
      backends && !backends.includes(device || "webgpu") ? backends[0] : null;

    const shouldNormalizeThinking = [
      "model",
      "url",
      "thinkingMode",
      "thinkingEffort",
    ].includes(name);
    let cachedOpenRouterMetadata;
    let nextOpenRouterMode = thinkingMode;
    if (api?.apiType === OPT_TRANS_OPENROUTER && shouldNormalizeThinking) {
      const nextModel = name === "model" ? value : model;
      nextOpenRouterMode = name === "thinkingMode" ? value : thinkingMode;
      cachedOpenRouterMetadata =
        modelThinkingCapabilitiesRef.current[nextModel];
      const cachedOpenRouterCapability = getOpenRouterThinkingCapability(
        nextModel,
        cachedOpenRouterMetadata
      );
      pendingOpenRouterResolutionRef.current =
        nextOpenRouterMode !== "auto" && !cachedOpenRouterCapability;
      if (
        pendingOpenRouterResolutionRef.current &&
        modelListStatus === "error"
      ) {
        // Reopen the request path on the next user action without retrying in a loop.
        setModelListStatus("idle");
        setModelListError("");
      }
    }

    if (["model", "modelRef"].includes(name)) {
      const baseData = formData?.apiSlug === apiSlug ? formData : api || {};
      const supported = supportedApiCapabilities({
        ...baseData,
        [name]: value,
        ...(nextDevice && { device: nextDevice }),
      });
      const previous = enabledApiCapabilities(baseData);
      if (
        supported.length &&
        !previous.some((item) => supported.includes(item))
      )
        alert.info(
          i18n(
            "plugin_model_switched_capabilities_supported_by_the_new_model_are_enabled_che"
          )
        );
    }

    setFormData((prevData) => {
      const baseData = prevData?.apiSlug === apiSlug ? prevData : api || {};
      const newData = {
        ...baseData,
        [name]: value,
        ...(nextDevice && { device: nextDevice }),
      };

      if (process.env.REACT_APP_LITE !== "true" && name === "modelRef") {
        const {
          localTtsVoiceOptions,
          defaultLocalTtsVoice,
        } = require("../../localAi/core/ttsVoices");
        if (
          !localTtsVoiceOptions(value).some(
            (voice) => voice.value === baseData.voice
          )
        )
          newData.voice = defaultLocalTtsVoice(value);
      }

      if (["model", "modelRef", "device", "url"].includes(name)) {
        const supported = supportedApiCapabilities(newData);
        const previous = enabledApiCapabilities(baseData);
        const enabled = ["model", "modelRef"].includes(name)
          ? reconcileEnabledCapabilities(previous, supported)
          : previous.filter((item) => supported.includes(item));
        if (JSON.stringify(enabled) !== JSON.stringify(previous))
          newData.enabledCapabilities = enabled;
      }
      if (name === "useStream" && value === false) {
        newData.streamRenderMode = "disabled";
      }

      if (name === "isDisabled") {
        newData.sortOrder = value ? 999 : 0;
      }

      if (shouldNormalizeThinking && THINKING_API_REGISTRY[baseData.apiType]) {
        // Clear stale effort when the model, URL, or mode changes.
        if (["model", "url", "thinkingMode"].includes(name)) {
          newData.thinkingEffort = "_default";
        }
        Object.assign(
          newData,
          normalizeThinkingSettings({
            ...newData,
            openRouterMetadata: cachedOpenRouterMetadata,
          })
        );
      }

      return newData;
    });
  };

  const handlePromptChange = (e) => {
    e?.preventDefault();
    const { name, value } = e.target;
    const prompt = prompts.find((item) => item.slug === value);

    setFormData((prevData) => {
      const baseData = prevData?.apiSlug === apiSlug ? prevData : api || {};
      const newData = {
        ...baseData,
        [name]: value,
      };

      if (name === "batchPromptSlug" && prompt) {
        newData.systemPrompt = prompt.systemPrompt;
      }

      if (name === "nobatchPromptSlug" && prompt) {
        newData.nobatchPrompt = prompt.systemPrompt;
        newData.nobatchUserPrompt = prompt.userPrompt;
      }

      if (name === "subtitlePromptSlug" && prompt) {
        newData.subtitlePrompt = prompt.systemPrompt;
      }

      if (name === "dictPromptSlug" && prompt) {
        newData.dictPrompt = prompt.systemPrompt;
        newData.dictUserPrompt = prompt.userPrompt;
      }

      return newData;
    });
  };

  const handleTranslationPromptChange = (e) => {
    e?.preventDefault();
    const { value } = e.target;
    const prompt = translationPromptOptions.find((item) => item.slug === value);
    if (!prompt) return;

    setFormData((prevData) => {
      const baseData = prevData?.apiSlug === apiSlug ? prevData : api || {};
      const isBatch =
        prompt.isBatch !== undefined
          ? Boolean(prompt.isBatch)
          : prompt.category === PROMPT_CATEGORY_BATCH_SYSTEM;

      const newData = {
        ...baseData,
      };

      if (isBatch) {
        newData.useBatchFetch = true;
        newData.batchPromptSlug = prompt.slug;
        newData.systemPrompt = prompt.systemPrompt;
        newData.batchUserPrompt = prompt.userPrompt;
        if (prompt.protocol) {
          newData.batchProtocol = prompt.protocol;
        } else {
          delete newData.batchProtocol;
        }
      } else {
        newData.useBatchFetch = false;
        newData.nobatchPromptSlug = prompt.slug;
        newData.nobatchPrompt = prompt.systemPrompt;
        newData.nobatchUserPrompt = prompt.userPrompt;
      }

      return newData;
    });
  };

  const handleSave = async () => {
    if (pendingSave.current) return;
    if (enabledApiCapabilities(activeFormData).includes("transcribe")) {
      try {
        asrMaxDurationSeconds(activeFormData.asrMaxDurationSeconds);
      } catch {
        showFeedback({
          title: i18n("plugin_save_failed"),
          severity: "error",
          message: i18n("service_asr_max_duration_hint"),
        });
        return;
      }
    }
    const nextFormData = { ...activeFormData };
    delete nextFormData.capabilities;
    const warnings = [];
    for (const validate of [
      () =>
        validateEnabledCapabilities(
          projectApiCapabilities(nextFormData),
          nextFormData.enabledCapabilities ??
            enabledApiCapabilities(nextFormData)
        ),
      () =>
        validateBuiltinSettingChanges(lastSyncedApiRef.current, nextFormData),
    ]) {
      try {
        validate();
      } catch (error) {
        warnings.push(
          describeConfigurationError(error, builtinSettingFields, i18n)
        );
      }
    }
    if (thinkingParam) {
      // Revalidate the final fields so test requests and saved settings stay aligned.
      Object.assign(
        nextFormData,
        normalizeThinkingSettings({
          ...nextFormData,
          openRouterMetadata:
            nextFormData.apiType === OPT_TRANS_OPENROUTER
              ? modelThinkingCapabilitiesRef.current[nextFormData.model]
              : undefined,
        })
      );
    }
    setFormData(nextFormData);
    pendingSave.current = lastSyncedApiRef.current;
    setSaving(true);
    try {
      await update(nextFormData);
      if (warnings.length) {
        showFeedback({
          title: i18n("plugin_configuration_saved"),
          message: i18n(
            "plugin_configuration_saved_check_the_following_issues_before_using_this_servi"
          ).replace("{0}", () => warnings.join("\n")),
        });
      } else if (nextFormData.isDisabled || nextFormData.sortOrder === -1) {
        onCollapse?.();
      }
    } catch (error) {
      showFeedback({
        title: i18n("plugin_save_failed"),
        severity: "error",
        message: error.message,
      });
    } finally {
      pendingSave.current = false;
      setSaving(false);
    }
  };

  const handleReset = () => {
    setActionsAnchorEl(null);
    // Drop the draft so the form follows the API produced by reset.
    setFormData(null);
    reset();
  };

  const handleCopy = () => {
    setActionsAnchorEl(null);
    try {
      copyApi(activeFormData);
    } catch (error) {
      showFeedback({
        title: i18n("plugin_operation_failed"),
        severity: "error",
        message: error.message,
      });
    }
  };

  const handleDelete = async () => {
    setActionsAnchorEl(null);
    const isConfirmed = await confirm({
      confirmText: i18n("delete"),
      cancelText: i18n("cancel"),
    });

    if (isConfirmed) {
      deleteApi(apiSlug);
    }
  };

  const {
    url = "",
    key = "",
    model = "",
    modelListUrl = "",
    apiType,
    // userPrompt = "",
    customHeader = "",
    customBody = "",
    // think = false,
    // thinkIgnore = "",
    fetchLimit = DEFAULT_FETCH_LIMIT,
    fetchInterval = DEFAULT_FETCH_INTERVAL,
    httpTimeout = DEFAULT_HTTP_TIMEOUT,
    reqHook = "",
    resHook = "",
    temperature = 0,
    maxTokens = 20480,
    apiName = "",
    sourceType = apiType === OPT_TRANS_BUILTINAI ? "builtin" : "network",
    modelRef = "",
    device = "webgpu",
    useBatchFetch = false,
    useStream = true,
    streamRenderMode = "disabled",
    transAllnow = false,
    rootMargin = 500,
    batchInterval = DEFAULT_BATCH_INTERVAL,
    batchSize = DEFAULT_BATCH_SIZE,
    batchLength = DEFAULT_BATCH_LENGTH,
    batchConcurrency = DEFAULT_BATCH_CONCURRENCY,
    useContext = false,
    contextSize = DEFAULT_CONTEXT_SIZE,
    tone = "neutral",
    placeholder = BUILTIN_PLACEHOLDERS[0],
    placetag = BUILTIN_PLACETAGS[0],
    placetagFormat = "compact",
    region = "",
    folderId = "",
    aiTerms = "",
    thinkingMode = "disabled",
    thinkingEffort = "_default",
    batchPromptSlug = "",
    nobatchPromptSlug = "",
    subtitlePromptSlug = "",
    dictPromptSlug = "",
  } = activeFormData;
  const LocalModelSelect =
    process.env.REACT_APP_LITE !== "true"
      ? require("./LocalModelSelect").default
      : null;
  const hasCapability = (cap) => supportsApiCapability(activeFormData, cap);
  const { batch: hasBatch, stream: hasStreaming } =
    serviceTransportFeatures(activeFormData);
  const hasModelSelector =
    sourceType === "local" ||
    (sourceType === "network" &&
      (API_SPE_TYPES.ai.has(apiType) || apiType === OPT_TRANS_QWENMT));
  const hasTranslation = hasCapability("translate");
  const hasAiTranslation = hasTranslation && API_SPE_TYPES.ai.has(apiType);
  const hasSegmentation = hasCapability("segmentSubtitle");
  const hasDictionary = hasCapability("dictionary");
  const hasVlm = hasCapability("parseImage");
  const hasLanguageModel =
    API_SPE_TYPES.ai.has(apiType) &&
    (["translate", "segmentSubtitle", "dictionary", "summarize", "chat"].some(
      hasCapability
    ) ||
      hasVlm);
  const hasTextRuntime = hasAiTranslation || hasDictionary || hasSegmentation;
  const vlmPromptOptions = getVlmPromptOptions(prompts);
  const selectedVlmPromptSlug =
    sourceType === "local" && !activeFormData.vlmPromptSlug
      ? ""
      : vlmPromptOptions.some((p) => p.slug === activeFormData.vlmPromptSlug)
        ? activeFormData.vlmPromptSlug
        : DEFAULT_VLM_PROMPT_SLUG;
  const contextForcesSerialBatch =
    useContext && API_SPE_TYPES.context.has(apiType);

  useEffect(() => {
    setModelListStatus("idle");
    setModelListError("");
    setModelThinkingCapabilities({});
    modelThinkingCapabilitiesRef.current = {};
    requestedModelListKeyRef.current = "";
    pendingOpenRouterResolutionRef.current = false;
  }, [modelListUrl, key]);

  const thinkingCapability =
    apiType === OPT_TRANS_OPENROUTER
      ? getOpenRouterThinkingCapability(model, modelThinkingCapabilities[model])
      : getThinkingCapability({ apiType, url, model });
  // Keep the mode selector visible for unknown models so the fallback is explicit.
  const thinkingParam = Boolean(THINKING_API_REGISTRY[apiType]);
  const hasResolvedOpenRouterThinking =
    apiType === OPT_TRANS_OPENROUTER &&
    thinkingEffort !== undefined &&
    thinkingEffort !== "_default";
  // A persisted OpenRouter effort was already normalized by the settings page.
  const isUnknownThinkingModel =
    thinkingParam && !thinkingCapability && !hasResolvedOpenRouterThinking;
  const thinkingEfforts = thinkingCapability?.efforts;
  const selectedThinkingEffort = thinkingEfforts?.some(
    (effort) => effort.value === thinkingEffort
  )
    ? thinkingEffort
    : "_default";
  const hasRuntimeOptions =
    hasStreaming || (hasTextRuntime && API_SPE_TYPES.context.has(apiType));
  const hasMoreFields =
    sourceType === "network" || hasTextRuntime || hasTranslation;
  const showUnknownThinkingWarning =
    isUnknownThinkingModel && thinkingMode !== "auto";
  const showMinimumThinkingHelper = isThinkingMinimumFallback({
    capability: thinkingCapability,
    thinkingMode,
  });
  const selectedBatchPromptSlug = Object.prototype.hasOwnProperty.call(
    activeFormData,
    "batchPromptSlug"
  )
    ? batchPromptSlug
    : DEFAULT_BATCH_PROMPT_SLUG;
  const selectedNobatchPromptSlug = Object.prototype.hasOwnProperty.call(
    activeFormData,
    "nobatchPromptSlug"
  )
    ? nobatchPromptSlug
    : DEFAULT_NOBATCH_PROMPT_SLUG;
  const selectedSubtitlePromptSlug = Object.prototype.hasOwnProperty.call(
    activeFormData,
    "subtitlePromptSlug"
  )
    ? subtitlePromptSlug
    : DEFAULT_SUBTITLE_PROMPT_SLUG;
  const selectedDictPromptSlug = Object.prototype.hasOwnProperty.call(
    activeFormData,
    "dictPromptSlug"
  )
    ? dictPromptSlug
    : DEFAULT_DICTIONARY_PROMPT_SLUG;
  const translationPromptOptions = useMemo(
    () => getAllTranslationPromptOptions(prompts),
    [prompts]
  );
  const selectedTranslationPromptSlug = useBatchFetch
    ? selectedBatchPromptSlug
    : selectedNobatchPromptSlug;
  const effectiveTranslationPromptSlug = translationPromptOptions.some(
    (p) => p.slug === selectedTranslationPromptSlug
  )
    ? selectedTranslationPromptSlug
    : translationPromptOptions[0]?.slug || "";
  const subtitlePromptOptions = useMemo(
    () => getSubtitlePromptOptions(prompts),
    [prompts]
  );
  const dictionaryPromptOptions = useMemo(
    () => getDictionaryPromptOptions(prompts),
    [prompts]
  );

  const keyHelper = useMemo(
    () => (API_SPE_TYPES.mulkeys.has(apiType) ? i18n("mulkeys_help") : ""),
    [apiType, i18n]
  );

  const allModelOptions = useMemo(() => {
    const baseOptions =
      apiType === OPT_TRANS_EPHONEAI
        ? EPHONEAI_MODELS
        : apiType === OPT_TRANS_APIMART
          ? APIMART_MODELS
          : apiType === OPT_TRANS_QWENMT
            ? QWEN_MT_MODELS
            : [];
    return Array.from(new Set([...baseOptions, ...modelOptions]));
  }, [apiType, modelOptions]);

  const modelListHelperText = useMemo(() => {
    if (modelListStatus === "loading") {
      return i18n("model_list_loading");
    }

    if (modelListStatus === "empty") {
      return i18n("model_list_empty");
    }

    if (modelListStatus === "error") {
      return `${i18n("model_list_fetch_failed")}: ${modelListError}`;
    }

    return "";
  }, [i18n, modelListError, modelListStatus]);

  const handleLoadModelList = useCallback(async () => {
    if (apiType === OPT_TRANS_OPENROUTER && thinkingMode !== "auto") {
      // The model catalog includes OpenRouter capabilities used for normalization.
      pendingOpenRouterResolutionRef.current = true;
    }
    const requestKey = `${apiSlug}|${modelListUrl}|${key}`;
    if (
      !modelListUrl?.trim() ||
      !key?.trim() ||
      requestedModelListKeyRef.current === requestKey ||
      modelListStatus === "loading"
    ) {
      return;
    }

    requestedModelListKeyRef.current = requestKey;
    setModelListStatus("loading");
    setModelListError("");

    try {
      const catalog = await fetchModelCatalog({
        apiType,
        modelListUrl,
        key,
        httpTimeout,
      });
      // Ignore stale successes after the URL or key changes.
      if (requestedModelListKeyRef.current !== requestKey) return;
      const nextModelOptions = catalog.models;
      setModelOptions(nextModelOptions);
      modelThinkingCapabilitiesRef.current = catalog.thinkingCapabilities;
      setModelThinkingCapabilities(catalog.thinkingCapabilities);
      setModelListStatus(nextModelOptions.length > 0 ? "success" : "empty");
    } catch (err) {
      // Ignore stale failures after the URL or key changes.
      if (requestedModelListKeyRef.current !== requestKey) return;
      requestedModelListKeyRef.current = "";
      pendingOpenRouterResolutionRef.current = false;
      setModelListStatus("error");
      setModelListError(err?.message || String(err));
    }
  }, [
    apiSlug,
    apiType,
    httpTimeout,
    key,
    modelListStatus,
    modelListUrl,
    thinkingMode,
  ]);

  useEffect(() => {
    if (
      apiType !== OPT_TRANS_OPENROUTER ||
      !pendingOpenRouterResolutionRef.current ||
      thinkingMode === "auto"
    ) {
      return;
    }

    const capability = getOpenRouterThinkingCapability(
      model,
      modelThinkingCapabilities[model]
    );
    if (!capability) {
      if (modelListStatus === "idle") void handleLoadModelList();
      if (["success", "empty", "error"].includes(modelListStatus)) {
        pendingOpenRouterResolutionRef.current = false;
      }
      return;
    }

    const resolved = normalizeThinkingSettings({
      apiType,
      url,
      model,
      thinkingMode,
      thinkingEffort,
      openRouterMetadata: modelThinkingCapabilities[model],
    });
    setFormData((prevData) => {
      const baseData = prevData?.apiSlug === apiSlug ? prevData : api || {};
      // Apply async results only while the form still targets the same model and mode.
      if (baseData.model !== model || baseData.thinkingMode !== thinkingMode) {
        return baseData;
      }
      return {
        ...baseData,
        thinkingEffort: resolved.thinkingEffort,
      };
    });
    pendingOpenRouterResolutionRef.current = false;
  }, [
    api,
    apiSlug,
    apiType,
    handleLoadModelList,
    model,
    modelListStatus,
    modelThinkingCapabilities,
    thinkingEffort,
    thinkingMode,
    url,
  ]);

  return (
    <Stack spacing={3} useFlexGap>
      <Stack className="kt-service-card kt-service-configuration" spacing={3}>
        <ServiceFormHeader
          api={activeFormData}
          onChange={(name, value) => handleChange({ target: { name, value } })}
        />
        <Box sx={serviceFieldsGridSx}>
          <Box sx={{ gridColumn: "1 / -1" }}>
            <TextField
              size="small"
              fullWidth
              label={i18n("api_name")}
              name="apiName"
              value={apiName}
              onChange={handleChange}
            />
          </Box>

          {process.env.REACT_APP_LITE !== "true" && sourceType === "local" && (
            <>
              <Stack spacing={2} sx={{ gridColumn: "1 / -1" }}>
                <LocalModelSelect
                  value={modelRef}
                  onChange={(value) =>
                    handleChange({ target: { name: "modelRef", value } })
                  }
                />
              </Stack>
              <TextField
                select
                fullWidth
                size="small"
                label={i18n("compute_device", "计算设备")}
                name="device"
                value={device || "webgpu"}
                onChange={handleChange}
                helperText={i18n(
                  "compute_device_helper",
                  "WebGPU（推荐，硬件 GPU 加速）；WASM（CPU 模式，高兼容）"
                )}
              >
                <MenuItem
                  value="webgpu"
                  disabled={
                    localModelTasks.backends[modelRef]?.includes("webgpu") ===
                    false
                  }
                >
                  {i18n("compute_device_webgpu", "WebGPU（GPU 加速，推荐）")}
                </MenuItem>
                <MenuItem
                  value="wasm"
                  disabled={
                    localModelTasks.backends[modelRef]?.includes("wasm") ===
                    false
                  }
                >
                  {i18n("compute_device_wasm", "WASM（CPU 模式，高兼容）")}
                </MenuItem>
              </TextField>
            </>
          )}

          {((sourceType === "local" && hasCapability("synthesizeSpeech")) ||
            (apiType === OPT_TRANS_SYSTEM_TTS && hasCapability("speak"))) && (
            <TtsVoiceSelect
              api={activeFormData}
              onChange={(value) =>
                handleChange({ target: { name: "voice", value } })
              }
            />
          )}

          {sourceType === "local" && (
            <CapabilityOptions
              api={activeFormData}
              onChange={(value) =>
                handleChange({ target: { name: "enabledCapabilities", value } })
              }
            />
          )}

          {sourceType === "network" &&
            (!API_SPE_TYPES.machine.has(apiType) ||
              apiType === OPT_TRANS_QWENMT) &&
            apiType !== OPT_TRANS_BUILTINAI && (
              <>
                <TextField
                  size="small"
                  sx={{ gridColumn: "1 / -1" }}
                  fullWidth
                  label={"URL"}
                  name="url"
                  value={url}
                  onChange={handleChange}
                  multiline={apiType === OPT_TRANS_DEEPLX}
                  maxRows={10}
                  helperText={
                    apiType === OPT_TRANS_DEEPLX ? i18n("mulkeys_help") : ""
                  }
                />
                <SensitiveTextField
                  size="small"
                  sx={{ gridColumn: "1 / -1" }}
                  fullWidth
                  label={"Key"}
                  name="key"
                  value={key}
                  onChange={handleChange}
                  multiline={API_SPE_TYPES.mulkeys.has(apiType)}
                  maxRows={10}
                  helperText={keyHelper}
                />
              </>
            )}

          {apiType === OPT_TRANS_AZUREAI && (
            <TextField
              size="small"
              label={"Region"}
              name="region"
              value={region}
              onChange={handleChange}
            />
          )}

          {apiType === OPT_TRANS_YANDEX && (
            <TextField
              size="small"
              label={"Folder ID"}
              name="folderId"
              value={folderId}
              onChange={handleChange}
            />
          )}

          {!hasModelSelector && (
            <CapabilityOptions
              api={activeFormData}
              onChange={(value) =>
                handleChange({ target: { name: "enabledCapabilities", value } })
              }
            />
          )}

          {(hasLanguageModel ||
            (sourceType === "network" &&
              (API_SPE_TYPES.ai.has(apiType) ||
                apiType === OPT_TRANS_QWENMT))) && (
            <>
              {sourceType === "network" && apiType !== OPT_TRANS_QWENMT && (
                <TextField
                  size="small"
                  fullWidth
                  sx={{ gridColumn: "1 / -1" }}
                  label={i18n("model_list_url")}
                  name="modelListUrl"
                  value={modelListUrl}
                  onChange={handleChange}
                />
              )}
              <>
                {sourceType === "network" && (
                  <Box>
                    <ReusableAutocomplete
                      freeSolo
                      size="small"
                      fullWidth
                      options={allModelOptions}
                      name="model"
                      label={"Model"}
                      value={model}
                      onChange={handleChange}
                      onFocus={handleLoadModelList}
                      loading={modelListStatus === "loading"}
                      loadingText={i18n("model_list_loading")}
                      noOptionsText={i18n("model_list_empty")}
                      textFieldProps={{
                        helperText: modelListHelperText,
                        error: modelListStatus === "error",
                      }}
                    />
                  </Box>
                )}
                {sourceType === "network" && (
                  <Box>
                    <CapabilityOptions
                      api={activeFormData}
                      onChange={(value) =>
                        handleChange({
                          target: { name: "enabledCapabilities", value },
                        })
                      }
                    />
                  </Box>
                )}
                {hasTranslation && (
                  <Box>
                    <ReusableAutocomplete
                      freeSolo
                      size="small"
                      fullWidth
                      options={BUILTIN_STONES}
                      name="tone"
                      label={i18n("translation_style")}
                      value={tone}
                      onChange={handleChange}
                    />
                  </Box>
                )}
                {hasLanguageModel &&
                  apiType !== OPT_TRANS_QWENMT &&
                  apiType !== OPT_TRANS_GEMINI &&
                  apiType !== OPT_TRANS_GEMINI_2 && (
                    <Box>
                      <ValidationInput
                        validateOnBlur={false}
                        size="small"
                        fullWidth
                        label={"Temperature (0.0-2.0)"}
                        type="number"
                        name="temperature"
                        value={temperature}
                        onChange={handleChange}
                        {...builtinFieldBounds.temperature}
                        isFloat={true}
                        inputProps={{
                          step: 0.1,
                        }}
                      />
                    </Box>
                  )}
                {hasLanguageModel && apiType !== OPT_TRANS_QWENMT && (
                  <Box>
                    <ValidationInput
                      validateOnBlur={false}
                      size="small"
                      fullWidth
                      label={"Max Tokens (0-1000000)"}
                      type="number"
                      name="maxTokens"
                      value={maxTokens}
                      onChange={handleChange}
                      {...builtinFieldBounds.maxTokens}
                    />
                  </Box>
                )}
              </>
            </>
          )}

          {/* {apiType === OPT_TRANS_OLLAMA && (
        <>
          <TextField
            select
            size="small"
            name="think"
            value={think}
            label={i18n("if_think")}
            onChange={handleChange}
          >
            <MenuItem value={false}>{i18n("nothink")}</MenuItem>
            <MenuItem value={true}>{i18n("think")}</MenuItem>
          </TextField>
          <TextField
            size="small"
            label={i18n("think_ignore")}
            name="thinkIgnore"
            value={thinkIgnore}
            onChange={handleChange}
          />
        </>
      )} */}

          {apiType === OPT_TRANS_CUSTOMIZE && (
            <>
              <CodeField
                size="small"
                sx={{ gridColumn: "1 / -1" }}
                label={"Request Hook"}
                name="reqHook"
                value={reqHook}
                onChange={handleChange}
                maxRows={10}
                FormHelperTextProps={{
                  component: "div",
                }}
                helperText={
                  <Box component="pre" sx={{ overflowX: "auto" }}>
                    {i18n("request_hook_helper")}
                  </Box>
                }
              />
              <CodeField
                size="small"
                sx={{ gridColumn: "1 / -1" }}
                label={"Response Hook"}
                name="resHook"
                value={resHook}
                onChange={handleChange}
                maxRows={10}
                FormHelperTextProps={{
                  component: "div",
                }}
                helperText={
                  <Box component="pre" sx={{ overflowX: "auto" }}>
                    {i18n("response_hook_helper")}
                  </Box>
                }
              />
            </>
          )}

          {hasBatch && (
            <>
              <Box>
                <BooleanServiceOption
                  name="useBatchFetch"
                  label={i18n("use_batch_fetch")}
                  value={useBatchFetch}
                  onChange={(value) =>
                    handleChange({ target: { name: "useBatchFetch", value } })
                  }
                />
              </Box>
            </>
          )}

          {hasRuntimeOptions && (
            <Box
              className="kt-api-runtime-options"
              sx={{ display: "contents" }}
            >
              {hasStreaming && (
                <Box>
                  <BooleanServiceOption
                    name="useStream"
                    label={i18n("use_stream")}
                    value={useStream}
                    onChange={(value) =>
                      handleChange({ target: { name: "useStream", value } })
                    }
                  />
                </Box>
              )}

              {hasStreaming &&
                (useStream || searchTarget === "stream_render_mode") && (
                  <Box>
                    <TextField
                      select
                      fullWidth
                      size="small"
                      name="streamRenderMode"
                      value={streamRenderMode}
                      label={i18n("stream_render_mode")}
                      onChange={handleChange}
                    >
                      <MenuItem value="disabled">{i18n("disable")}</MenuItem>
                      <MenuItem value="realtime">
                        {i18n("stream_render_realtime")}
                      </MenuItem>
                      <MenuItem value="segment">
                        {i18n("stream_render_segment")}
                      </MenuItem>
                    </TextField>
                  </Box>
                )}

              {hasAiTranslation && API_SPE_TYPES.context.has(apiType) && (
                <>
                  <Box>
                    {" "}
                    <TextField
                      select
                      size="small"
                      fullWidth
                      name="useContext"
                      value={useContext}
                      label={i18n("use_context")}
                      onChange={handleChange}
                    >
                      <MenuItem value={false}>{i18n("disable")}</MenuItem>
                      <MenuItem value={true}>{i18n("enable")}</MenuItem>
                    </TextField>
                  </Box>
                  <Box>
                    {" "}
                    <ValidationInput
                      validateOnBlur={false}
                      size="small"
                      fullWidth
                      label={i18n("context_size")}
                      name="contextSize"
                      value={contextSize}
                      onChange={handleChange}
                      {...builtinFieldBounds.contextSize}
                    />
                  </Box>
                </>
              )}
            </Box>
          )}

          {(hasAiTranslation || hasSegmentation || hasDictionary || hasVlm) && (
            <>
              {hasAiTranslation && (
                <Box>
                  <TextField
                    select
                    fullWidth
                    size="small"
                    name="translationPromptSlug"
                    value={effectiveTranslationPromptSlug}
                    label={i18n("translation_prompt", "翻译提示词")}
                    onChange={handleTranslationPromptChange}
                  >
                    {translationPromptOptions.map((prompt) => (
                      <MenuItem key={prompt.slug} value={prompt.slug}>
                        {getTranslationPromptDisplayName(prompt, i18n)}
                      </MenuItem>
                    ))}
                  </TextField>
                </Box>
              )}
              {hasSegmentation && (
                <Box>
                  <TextField
                    select
                    fullWidth
                    size="small"
                    name="subtitlePromptSlug"
                    value={selectedSubtitlePromptSlug}
                    label={i18n("subtitle_prompt", "AI断句提示词")}
                    onChange={handlePromptChange}
                  >
                    {subtitlePromptOptions.map((prompt) => (
                      <MenuItem key={prompt.slug} value={prompt.slug}>
                        {getPromptDisplayName(prompt, i18n)}
                      </MenuItem>
                    ))}
                  </TextField>
                </Box>
              )}
              {hasDictionary && (
                <Box>
                  {/* AI 词典使用独立提示词，避免复用普通翻译提示词时输出格式不可控。 */}
                  <TextField
                    select
                    fullWidth
                    size="small"
                    name="dictPromptSlug"
                    value={selectedDictPromptSlug}
                    label={i18n("ai_dict_prompt", "AI词典提示词")}
                    onChange={handlePromptChange}
                  >
                    {dictionaryPromptOptions.map((prompt) => (
                      <MenuItem key={prompt.slug} value={prompt.slug}>
                        {getPromptDisplayName(prompt, i18n)}
                      </MenuItem>
                    ))}
                  </TextField>
                </Box>
              )}
              {hasVlm && (
                <Box>
                  <TextField
                    select
                    fullWidth
                    size="small"
                    name="vlmPromptSlug"
                    value={selectedVlmPromptSlug}
                    SelectProps={{ displayEmpty: sourceType === "local" }}
                    InputLabelProps={{
                      shrink: sourceType === "local" || undefined,
                    }}
                    label={i18n("vlm_prompt", "视觉解析提示词")}
                    onChange={handleChange}
                  >
                    {sourceType === "local" && (
                      <MenuItem value="">
                        {i18n("service_model_default_prompt")}
                      </MenuItem>
                    )}
                    {vlmPromptOptions.map((prompt) => (
                      <MenuItem key={prompt.slug} value={prompt.slug}>
                        {getPromptDisplayName(prompt, i18n)}
                      </MenuItem>
                    ))}
                  </TextField>
                </Box>
              )}
            </>
          )}

          {hasLanguageModel && thinkingParam && (
            <ThinkingOptions
              inline
              mode={thinkingMode}
              effort={selectedThinkingEffort}
              efforts={thinkingEfforts}
              onChange={(name, value) =>
                handleChange({ target: { name, value } })
              }
              error={showUnknownThinkingWarning}
              helperText={
                showUnknownThinkingWarning
                  ? i18n("thinking_unknown_model_helper")
                  : showMinimumThinkingHelper
                    ? i18n("gemini_thinking_minimum_helper")
                    : thinkingMode === "disabled" &&
                        thinkingCapability?.disable === null
                      ? i18n("thinking_required_helper")
                      : thinkingMode === "disabled" &&
                          thinkingCapability?.disable === "between_tools"
                        ? i18n("thinking_between_tools_helper")
                        : i18n("thinking_mode_helper")
              }
              showEffort={searchTarget === "thinking_effort"}
              allowDefaultEffort={
                apiType !== OPT_TRANS_OPENROUTER || thinkingEffort === null
              }
            />
          )}

          <ServiceTimeoutSetting
            api={activeFormData}
            onChange={(value) =>
              handleChange({ target: { name: "httpTimeout", value } })
            }
          />
          <AsrDurationSetting
            inline
            api={activeFormData}
            onTimestampChange={(value) =>
              handleChange({ target: { name: "asrTimestampSupport", value } })
            }
            onChange={(value) =>
              handleChange({ target: { name: "asrMaxDurationSeconds", value } })
            }
          />

          {showMore && hasMoreFields && (
            <>
              {hasBatch && (
                <>
                  <Box>
                    <ValidationInput
                      validateOnBlur={false}
                      size="small"
                      fullWidth
                      label={i18n("batch_interval")}
                      type="number"
                      name="batchInterval"
                      value={batchInterval}
                      onChange={handleChange}
                      {...builtinFieldBounds.batchInterval}
                    />
                  </Box>
                  <Box>
                    <ValidationInput
                      validateOnBlur={false}
                      size="small"
                      fullWidth
                      label={i18n("batch_size")}
                      type="number"
                      name="batchSize"
                      value={batchSize}
                      onChange={handleChange}
                      {...builtinFieldBounds.batchSize}
                    />
                  </Box>
                  <Box>
                    <ValidationInput
                      validateOnBlur={false}
                      size="small"
                      fullWidth
                      label={i18n("batch_length")}
                      type="number"
                      name="batchLength"
                      value={batchLength}
                      onChange={handleChange}
                      {...builtinFieldBounds.batchLength}
                    />
                  </Box>
                  <Box>
                    <ValidationInput
                      validateOnBlur={false}
                      size="small"
                      fullWidth
                      label={i18n("batch_concurrency")}
                      type="number"
                      name="batchConcurrency"
                      value={contextForcesSerialBatch ? 1 : batchConcurrency}
                      onChange={handleChange}
                      {...builtinFieldBounds.batchConcurrency}
                      disabled={contextForcesSerialBatch}
                      helperText={
                        contextForcesSerialBatch
                          ? i18n("batch_concurrency_context_hint")
                          : ""
                      }
                    />
                  </Box>
                </>
              )}
              <>
                <Box>
                  <ValidationInput
                    validateOnBlur={false}
                    size="small"
                    fullWidth
                    label={i18n("fetch_limit")}
                    type="number"
                    name="fetchLimit"
                    value={fetchLimit}
                    onChange={handleChange}
                    {...builtinFieldBounds.fetchLimit}
                  />
                </Box>
                <Box>
                  <ValidationInput
                    validateOnBlur={false}
                    size="small"
                    fullWidth
                    label={i18n("fetch_interval")}
                    type="number"
                    name="fetchInterval"
                    value={fetchInterval}
                    onChange={handleChange}
                    {...builtinFieldBounds.fetchInterval}
                  />
                </Box>
              </>
              {hasTranslation && (
                <>
                  <>
                    <Box>
                      <TextField
                        select
                        fullWidth
                        size="small"
                        name="transAllnow"
                        value={transAllnow}
                        label={i18n("trigger_mode")}
                        onChange={handleChange}
                      >
                        <MenuItem value={false}>
                          {i18n("mk_pagescroll")}
                        </MenuItem>
                        <MenuItem value={true}>{i18n("mk_pageopen")}</MenuItem>
                      </TextField>
                    </Box>
                    <Box>
                      <ValidationInput
                        validateOnBlur={false}
                        fullWidth
                        size="small"
                        label={i18n("pagescroll_root_margin")}
                        type="number"
                        name="rootMargin"
                        value={rootMargin}
                        onChange={handleChange}
                        {...builtinFieldBounds.rootMargin}
                      />
                    </Box>
                  </>
                  <>
                    <Box>
                      <TextField
                        select
                        fullWidth
                        size="small"
                        name="placeholder"
                        value={placeholder}
                        label={i18n("api_placeholder")}
                        onChange={handleChange}
                      >
                        {BUILTIN_PLACEHOLDERS.map((item) => (
                          <MenuItem key={item} value={item}>
                            {item}
                          </MenuItem>
                        ))}
                      </TextField>
                    </Box>
                    <Box>
                      <TextField
                        select
                        fullWidth
                        size="small"
                        name="placetag"
                        value={placetag}
                        label={i18n("api_placetag")}
                        onChange={handleChange}
                      >
                        {BUILTIN_PLACETAGS.map((item) => (
                          <MenuItem key={item} value={item}>
                            {`<${item}>`}
                          </MenuItem>
                        ))}
                      </TextField>
                    </Box>
                    <Box>
                      <TextField
                        select
                        fullWidth
                        size="small"
                        name="placetagFormat"
                        value={placetagFormat}
                        label={i18n("placetag_format", "占位符格式")}
                        onChange={handleChange}
                      >
                        <MenuItem value="compact">
                          {i18n("format_compact", "简洁格式 <a1>")}
                        </MenuItem>
                        <MenuItem value="attribute">
                          {i18n("format_attribute", "属性格式 <a i=1>")}
                        </MenuItem>
                      </TextField>
                    </Box>
                  </>
                </>
              )}
              {hasTranslation && (
                <TerminologySelect
                  sx={{ gridColumn: "1 / -1" }}
                  value={activeFormData.termsList || []}
                  onChange={(termsList) =>
                    handleChange({
                      preventDefault() {},
                      target: { name: "termsList", value: termsList },
                    })
                  }
                />
              )}
              {hasTranslation &&
                (API_SPE_TYPES.ai.has(apiType) ||
                  apiType === OPT_TRANS_QWENMT) && (
                  <TextField
                    size="small"
                    sx={{ gridColumn: "1 / -1" }}
                    label={i18n("ai_terms")}
                    helperText={i18n("ai_terms_helper")}
                    name="aiTerms"
                    value={aiTerms}
                    onChange={handleChange}
                    multiline
                    maxRows={10}
                  />
                )}

              {sourceType === "network" && apiType !== OPT_TRANS_BUILTINAI && (
                <>
                  {" "}
                  <CodeField
                    size="small"
                    sx={{ gridColumn: "1 / -1" }}
                    label={i18n("custom_header")}
                    name="customHeader"
                    value={customHeader}
                    onChange={handleChange}
                    maxRows={10}
                    helperText={i18n("custom_header_help")}
                  />
                  <CodeField
                    size="small"
                    sx={{ gridColumn: "1 / -1" }}
                    label={i18n("custom_body")}
                    name="customBody"
                    value={customBody}
                    onChange={handleChange}
                    maxRows={10}
                    helperText={i18n(
                      apiType === OPT_TRANS_GEMINI
                        ? "gemini_interactions_custom_body_help"
                        : "custom_body_help"
                    )}
                  />
                </>
              )}

              {sourceType === "network" &&
                hasTranslation &&
                apiType !== OPT_TRANS_CUSTOMIZE &&
                apiType !== OPT_TRANS_BUILTINAI && (
                  <>
                    <CodeField
                      size="small"
                      sx={{ gridColumn: "1 / -1" }}
                      label={"Request Hook"}
                      name="reqHook"
                      value={reqHook}
                      onChange={handleChange}
                      maxRows={10}
                      FormHelperTextProps={{
                        component: "div",
                      }}
                      helperText={
                        <Box component="pre" sx={{ overflowX: "auto" }}>
                          {i18n("request_hook_helper")}
                        </Box>
                      }
                    />
                    <CodeField
                      size="small"
                      sx={{ gridColumn: "1 / -1" }}
                      label={"Response Hook"}
                      name="resHook"
                      value={resHook}
                      onChange={handleChange}
                      maxRows={10}
                      FormHelperTextProps={{
                        component: "div",
                      }}
                      helperText={
                        <Box component="pre" sx={{ overflowX: "auto" }}>
                          {i18n("response_hook_helper")}
                        </Box>
                      }
                    />
                  </>
                )}
            </>
          )}
        </Box>
        <Stack
          className="kt-api-detail__footer"
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          spacing={2}
          useFlexGap
          flexWrap="wrap"
        >
          <Stack
            className="kt-api-detail__primary-actions"
            direction="row"
            alignItems="center"
            spacing={1}
          >
            <Button
              size="small"
              variant="contained"
              onClick={handleSave}
              disabled={!isModified || saving}
            >
              {i18n("save")}
            </Button>
          </Stack>
          <Stack
            className="kt-api-detail__secondary-actions"
            direction="row"
            alignItems="center"
            spacing={1}
          >
            {hasMoreFields && (
              <ShowMoreButton showMore={showMore} onChange={setShowMore} />
            )}
            <Button
              id={`api-detail-actions-button-${apiSlug}`}
              size="small"
              variant="outlined"
              aria-controls={
                actionsMenuOpen
                  ? `api-detail-actions-menu-${apiSlug}`
                  : undefined
              }
              aria-haspopup="menu"
              aria-expanded={actionsMenuOpen ? "true" : undefined}
              endIcon={<KeyboardArrowDownIcon />}
              onClick={(event) => setActionsAnchorEl(event.currentTarget)}
            >
              {i18n("api_actions")}
            </Button>
          </Stack>
          <Menu
            id={`api-detail-actions-menu-${apiSlug}`}
            anchorEl={actionsAnchorEl}
            open={actionsMenuOpen}
            onClose={() => setActionsAnchorEl(null)}
            MenuListProps={{
              "aria-labelledby": `api-detail-actions-button-${apiSlug}`,
            }}
          >
            <MenuItem onClick={handleReset}>{i18n("restore_default")}</MenuItem>
            <MenuItem onClick={handleCopy}>{i18n("copy_api")}</MenuItem>
            <MenuItem onClick={handleDelete} sx={{ color: "error.main" }}>
              {i18n("delete")}
            </MenuItem>
          </Menu>
        </Stack>

        {/* {apiType === OPT_TRANS_CUSTOMIZE && <pre>{i18n("custom_api_help")}</pre>} */}
      </Stack>
      <NativeCapabilityTest
        key={apiSlug}
        api={activeFormData}
        translationTest={
          hasTranslation ? <QuickTranslationTest api={activeFormData} /> : null
        }
      />
      {feedbackDialog}
    </Stack>
  );
}

function ApiListItem({
  api,
  selected,
  bulkMode,
  checked,
  dragging,
  dragOver,
  onSelect,
  onCheck,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onMove,
}) {
  const providerText = useProviderI18n();
  const handleContentClick = (event) => {
    if (bulkMode) {
      onCheck(event, api.apiSlug);
      return;
    }

    onSelect();
  };

  const displayName =
    localizeServiceName(api, providerText) || getApiDisplayName(api);
  const singleSelected = !bulkMode && selected;
  const cardRef = useRef(null);

  useEffect(() => {
    if (selected && !bulkMode) {
      cardRef.current?.scrollIntoView?.({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [selected, bulkMode]);

  const handleCardKeyDown = (event) => {
    if (!event.altKey) return;
    const direction =
      event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    onMove(direction);
  };

  return (
    <ListItem
      disablePadding
      className="kt-api-list__item"
      onDragOver={onDragOver}
      onDragEnter={onDragOver}
      onDrop={onDrop}
      sx={{
        display: "block",
        opacity: dragging ? 0.45 : 1,
      }}
    >
      <ListItemButton
        ref={cardRef}
        className="kt-api-list__card"
        selected={singleSelected}
        onClick={handleContentClick}
        aria-current={!bulkMode && selected ? "true" : undefined}
        role={bulkMode ? "checkbox" : undefined}
        aria-checked={bulkMode ? checked : undefined}
        aria-label={displayName}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        onKeyDown={handleCardKeyDown}
        sx={(theme) => ({
          gap: API_LIST_CONTROL_GAP,
          minWidth: 0,
          minHeight: 68,
          py: 1,
          px: 1,
          border: "1px solid",
          borderColor: dragOver
            ? theme.palette.primary.main
            : theme.palette.divider,
          borderRadius: "12px",
          backgroundColor: theme.palette.background.paper,
          boxShadow: dragOver
            ? `0 0 0 2px ${theme.palette.primary.main}`
            : "none",
          transition: theme.transitions.create([
            "background-color",
            "border-color",
            "box-shadow",
            "color",
          ]),
          "&.Mui-selected": {
            // 选中标记必须独立于填充可辨：填充色即描边色会吞掉边框，
            // 选中边界改走 onSecondaryContainer（与相邻填充对比度远超 3:1），
            // 填充与文字仍走 secondaryContainer 配对令牌。
            borderColor: theme.palette.secondary.contrastText,
            backgroundColor: theme.palette.secondary.main,
            color: theme.palette.secondary.contrastText,
          },
          "&.Mui-selected:hover": {
            backgroundColor: `color-mix(in srgb, ${theme.palette.secondary.contrastText} 12%, ${theme.palette.secondary.main})`,
          },
          "&.Mui-selected .kt-api-list__secondary": {
            color: "inherit",
          },
        })}
      >
        {bulkMode && (
          <Box
            className="kt-api-list__check"
            aria-hidden="true"
            sx={{
              ...apiListControlSx,
              display: "inline-flex",
              alignSelf: "center",
              // 批量卡已无整卡持续染色，勾选字形不得继承"已选墨色"（该墨色已移除）；
              // 钉稳定 token text.secondary，选中态由图标交换（filled vs outline）＋
              // aria-checked 单通道承载，与同行拖动指示同源。
              color: "text.secondary",
            }}
          >
            {checked ? (
              <CheckBoxRoundedIcon fontSize="small" />
            ) : (
              <CheckBoxOutlineBlankRoundedIcon fontSize="small" />
            )}
          </Box>
        )}
        <Tooltip title="Drag to reorder">
          <Box
            draggable
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onClick={(e) => e.stopPropagation()}
            sx={{
              ...apiListControlSx,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: singleSelected ? "inherit" : "text.secondary",
              cursor: "grab",
              "&:active": {
                cursor: "grabbing",
              },
            }}
          >
            <DragIndicatorIcon fontSize="small" />
          </Box>
        </Tooltip>
        <ApiProviderIcon
          className="kt-api-provider-icon"
          apiType={api.apiType}
          provider={api.provider}
          size={38}
          imageSize={22}
          disabled={api.isDisabled}
          lightSurface
        />
        <Box
          sx={{
            minWidth: 0,
            flex: 1,
            opacity: api.isDisabled ? 0.5 : 1,
          }}
        >
          <Typography
            sx={{
              fontSize: 14,
              fontWeight: 650,
              overflowWrap: "anywhere",
            }}
          >
            {displayName}
          </Typography>
          <Typography
            className="kt-api-list__secondary"
            color="text.secondary"
            sx={(theme) => ({
              mt: 0.25,
              fontSize: 11,
              transition: theme.transitions.create(["color", "opacity"]),
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            })}
          >
            {api.pluginConfig?.[api.provider?.modelField || "model"] ||
              api.model ||
              api.apiType}
          </Typography>
        </Box>
      </ListItemButton>
    </ListItem>
  );
}

export default function Apis() {
  const i18n = useI18n();
  const {
    transApis,
    addApi,
    deleteApi,
    deleteApis,
    pinApis,
    disableApis,
    enableApis,
    copyApi,
    alphaSortApis,
    reorderApis,
  } = useApiList();
  const confirm = useConfirm();

  const [detailKey, setDetailKey] = useState(0);
  const [detailDirty, setDetailDirty] = useState(false);
  const [selectedApiSlug, setSelectedApiSlug] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [checkedApiSlugs, setCheckedApiSlugs] = useState([]);
  const [draggingApiSlug, setDraggingApiSlug] = useState("");
  const [dragOverApiSlug, setDragOverApiSlug] = useState("");
  const detailPanelRef = useRef(null);

  const apiItems = useMemo(
    () =>
      transApis
        .filter(
          (api) =>
            process.env.REACT_APP_LITE !== "true" || api.apiType !== "LocalAI"
        )
        .map((api) => ({ api })),
    [transApis]
  );

  const apiSortMode = useMemo(() => getApiSortMode(transApis), [transApis]);
  const canAlphabeticallySort = useMemo(
    () =>
      transApis.filter((api) => api.sortOrder !== -1 && !api.isDisabled)
        .length > 1,
    [transApis]
  );
  const apiSortModeLabel =
    apiSortMode === API_SORT_MODES.ASC
      ? "A–Z"
      : apiSortMode === API_SORT_MODES.DESC
        ? "Z–A"
        : i18n("custom_option", "Custom");

  const apiSlugList = useMemo(
    () => apiItems.map(({ api }) => api.apiSlug),
    [apiItems]
  );

  const checkedApiSlugSet = useMemo(
    () => new Set(checkedApiSlugs),
    [checkedApiSlugs]
  );

  const checkedApiCount = checkedApiSlugs.length;
  const hasCheckedApis = checkedApiCount > 0;
  const allApisChecked =
    apiItems.length > 0 && checkedApiCount === apiItems.length;

  useEffect(() => {
    if (apiItems.length === 0) {
      setSelectedApiSlug("");
      return;
    }

    const selectedApiExists = apiItems.some(
      ({ api }) => api.apiSlug === selectedApiSlug
    );

    if (!selectedApiExists) {
      setSelectedApiSlug(apiItems[0].api.apiSlug);
    }
  }, [apiItems, selectedApiSlug]);

  useEffect(() => {
    setCheckedApiSlugs((prev) => {
      if (prev.length === 0) {
        return prev;
      }

      const apiSlugSet = new Set(apiSlugList);
      const next = prev.filter((apiSlug) => apiSlugSet.has(apiSlug));

      return next.length === prev.length ? prev : next;
    });
  }, [apiSlugList]);

  const selectedApiItem = useMemo(
    () => apiItems.find(({ api }) => api.apiSlug === selectedApiSlug),
    [apiItems, selectedApiSlug]
  );

  useLayoutEffect(() => {
    detailPanelRef.current?.scrollTo({ top: 0 });
  }, [selectedApiSlug]);

  const addApiButtonRef = useRef(null);
  const [anchorEl, setAnchorEl] = useState(null);
  const open = Boolean(anchorEl);
  const [sortAnchorEl, setSortAnchorEl] = useState(null);
  const sortMenuOpen = Boolean(sortAnchorEl);

  const handleClick = (event) => {
    setAnchorEl(event.currentTarget);
  };

  const handleClose = () => {
    setAnchorEl(null);
  };

  const handleSortMenuClose = () => {
    setSortAnchorEl(null);
  };

  const confirmDiscardDetailChanges = useCallback(async () => {
    if (!detailDirty) return true;

    return confirm({
      message: i18n(
        "discard_api_changes_confirm",
        "This API has unsaved changes. Discard them?"
      ),
      confirmText: i18n("discard_changes"),
      cancelText: i18n("cancel"),
    });
  }, [confirm, detailDirty, i18n]);

  const handleMenuItemClick = async (apiType) => {
    if (!(await confirmDiscardDetailChanges())) {
      handleClose();
      return;
    }
    const newApiSlug = addApi(apiType);
    setDetailDirty(false);
    setDetailKey((key) => key + 1);
    if (newApiSlug) {
      setSelectedApiSlug(newApiSlug);
    }
    handleClose();
  };

  const handleCopyApi = useCallback(
    (sourceApi) => {
      const newApiSlug = copyApi(sourceApi);
      setDetailDirty(false);
      setDetailKey((key) => key + 1);
      if (newApiSlug) {
        setSelectedApiSlug(newApiSlug);
      }
    },
    [copyApi]
  );

  const prepareListMutation = useCallback(async () => {
    if (!(await confirmDiscardDetailChanges())) return false;

    setDetailDirty(false);
    setDetailKey((key) => key + 1);
    return true;
  }, [confirmDiscardDetailChanges]);

  const handleSelectApi = useCallback(
    async (apiSlug) => {
      if (apiSlug === selectedApiSlug) return;

      if (!(await confirmDiscardDetailChanges())) return;

      setDetailDirty(false);
      setSelectedApiSlug(apiSlug);
    },
    [confirmDiscardDetailChanges, selectedApiSlug]
  );

  const { target: searchTarget, navigationKey } = useSettingsSearchNavigation();
  const handledSearchTarget = useRef(null);
  useEffect(() => {
    if (!searchTarget) {
      handledSearchTarget.current = null;
      return;
    }
    if (
      (handledSearchTarget.current?.target === searchTarget &&
        handledSearchTarget.current?.navigationKey === navigationKey) ||
      !selectedApiItem
    )
      return;
    handledSearchTarget.current = { target: searchTarget, navigationKey };
    if (supportsApiSearchTarget(selectedApiItem.api, searchTarget)) return;
    const match = apiItems.find(({ api }) =>
      supportsApiSearchTarget(api, searchTarget)
    );
    // Reuse the editor's discard confirmation when searching from a dirty form.
    if (match) void handleSelectApi(match.api.apiSlug);
  }, [searchTarget, navigationKey, selectedApiItem, apiItems, handleSelectApi]);

  const handleCheckApi = useCallback((event, apiSlug) => {
    event.stopPropagation();
    setCheckedApiSlugs((prev) =>
      prev.includes(apiSlug)
        ? prev.filter((item) => item !== apiSlug)
        : [...prev, apiSlug]
    );
  }, []);

  const handleToggleAllApis = useCallback(() => {
    setCheckedApiSlugs((prev) =>
      apiSlugList.length > 0 && prev.length === apiSlugList.length
        ? []
        : apiSlugList
    );
  }, [apiSlugList]);

  const handleToggleBulkMode = useCallback(() => {
    setBulkMode((prev) => {
      if (prev) {
        setCheckedApiSlugs([]);
      }

      return !prev;
    });
  }, []);

  const handlePinCheckedApis = useCallback(async () => {
    if (!(await prepareListMutation())) return;
    pinApis(checkedApiSlugs);
  }, [checkedApiSlugs, pinApis, prepareListMutation]);

  const handleEnableCheckedApis = useCallback(async () => {
    if (!(await prepareListMutation())) return;
    enableApis(checkedApiSlugs);
  }, [checkedApiSlugs, enableApis, prepareListMutation]);

  const handleDisableCheckedApis = useCallback(async () => {
    if (!(await prepareListMutation())) return;
    disableApis(checkedApiSlugs);
  }, [checkedApiSlugs, disableApis, prepareListMutation]);

  const handleAlphaSortApis = useCallback(
    async (direction) => {
      if (direction === apiSortMode) {
        setSortAnchorEl(null);
        return;
      }
      setSortAnchorEl(null);
      if (!(await prepareListMutation())) return;
      alphaSortApis(direction);
    },
    [alphaSortApis, apiSortMode, prepareListMutation]
  );

  const handleDeleteCheckedApis = useCallback(async () => {
    const isConfirmed = await confirm({
      message: i18n(
        "delete_selected_apis_confirm",
        "Delete {count} selected interfaces?"
      ).replace("{count}", checkedApiCount),
      confirmText: i18n("delete"),
      cancelText: i18n("cancel"),
    });

    if (!isConfirmed) return;
    if (
      checkedApiSlugs.includes(selectedApiSlug) &&
      !(await prepareListMutation())
    ) {
      return;
    }

    deleteApis(checkedApiSlugs);
    setCheckedApiSlugs([]);
  }, [
    checkedApiCount,
    checkedApiSlugs,
    confirm,
    deleteApis,
    i18n,
    prepareListMutation,
    selectedApiSlug,
  ]);

  const handleDragStart = useCallback((event, apiSlug) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", apiSlug);
    setDraggingApiSlug(apiSlug);
  }, []);

  const handleDragOver = useCallback(
    (event, apiSlug) => {
      if (!draggingApiSlug || draggingApiSlug === apiSlug) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setDragOverApiSlug(apiSlug);
    },
    [draggingApiSlug]
  );

  const handleDrop = useCallback(
    async (event, apiSlug) => {
      event.preventDefault();
      const activeSlug =
        draggingApiSlug || event.dataTransfer.getData("text/plain");

      if (activeSlug && activeSlug !== apiSlug) {
        if (!(await prepareListMutation())) {
          setDraggingApiSlug("");
          setDragOverApiSlug("");
          return;
        }
        reorderApis(activeSlug, apiSlug);
      }

      setDraggingApiSlug("");
      setDragOverApiSlug("");
    },
    [draggingApiSlug, prepareListMutation, reorderApis]
  );

  const handleDragEnd = useCallback(() => {
    setDraggingApiSlug("");
    setDragOverApiSlug("");
  }, []);

  const handleMoveApi = useCallback(
    async (apiSlug, direction) => {
      const currentIndex = apiItems.findIndex(
        ({ api }) => api.apiSlug === apiSlug
      );
      const targetItem = apiItems[currentIndex + direction];
      if (currentIndex < 0 || !targetItem) return;
      if (!(await prepareListMutation())) return;
      reorderApis(apiSlug, targetItem.api.apiSlug);
    },
    [apiItems, prepareListMutation, reorderApis]
  );

  return (
    <Box>
      <Stack spacing={3}>
        <Alert severity="info">
          {i18n("about_api")}
          <br />
          {i18n("about_api_2")}
          <br />
          {i18n("about_api_3")}
          <br />
          {i18n("about_api_4")}
          <Link
            href="https://github.com/fishjar/kiss-translator/blob/master/custom-api_v2.md"
            target="_blank"
          >
            {i18n("goto_custom_api_example")}
          </Link>
        </Alert>

        <Box>
          <Stack
            direction="row"
            alignItems="center"
            spacing={2}
            useFlexGap
            flexWrap="wrap"
          >
            <Button
              size="small"
              id="add-api-button"
              ref={addApiButtonRef}
              variant="contained"
              onClick={handleClick}
              aria-controls={open ? "add-api-menu" : undefined}
              aria-haspopup="true"
              aria-expanded={open ? "true" : undefined}
              endIcon={<KeyboardArrowDownIcon />}
              startIcon={<AddIcon />}
            >
              {i18n("add")}
            </Button>
            <Button
              id="api-sort-button"
              size="small"
              variant="outlined"
              disabled={!canAlphabeticallySort}
              onClick={(event) => setSortAnchorEl(event.currentTarget)}
              aria-controls={sortMenuOpen ? "api-sort-menu" : undefined}
              aria-haspopup="menu"
              aria-expanded={sortMenuOpen ? "true" : undefined}
              aria-label={`${i18n("sort_alphabetically")}: ${apiSortModeLabel}`}
              startIcon={<SwapVertIcon />}
              endIcon={<KeyboardArrowDownIcon />}
            >
              {i18n("sort_alphabetically")} · {apiSortModeLabel}
            </Button>
            <Menu
              id="api-sort-menu"
              anchorEl={sortAnchorEl}
              open={sortMenuOpen}
              onClose={handleSortMenuClose}
              MenuListProps={{
                "aria-labelledby": "api-sort-button",
              }}
            >
              <MenuItem
                role="menuitemradio"
                aria-checked={apiSortMode === API_SORT_MODES.ASC}
                selected={apiSortMode === API_SORT_MODES.ASC}
                onClick={() => handleAlphaSortApis(API_SORT_MODES.ASC)}
              >
                A–Z
              </MenuItem>
              <MenuItem
                role="menuitemradio"
                aria-checked={apiSortMode === API_SORT_MODES.DESC}
                selected={apiSortMode === API_SORT_MODES.DESC}
                onClick={() => handleAlphaSortApis(API_SORT_MODES.DESC)}
              >
                Z–A
              </MenuItem>
            </Menu>
            <Button
              size="small"
              variant={bulkMode ? "contained" : "outlined"}
              aria-pressed={bulkMode}
              onClick={handleToggleBulkMode}
            >
              {i18n("bulk_actions")}
            </Button>
            {bulkMode && (
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                <Button
                  size="small"
                  variant="outlined"
                  disabled={apiItems.length === 0}
                  onClick={handleToggleAllApis}
                >
                  {allApisChecked ? i18n("deselect_all") : i18n("select_all")}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={!hasCheckedApis}
                  onClick={handlePinCheckedApis}
                  startIcon={<PushPinIcon />}
                >
                  {i18n("pin_to_top")}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={!hasCheckedApis}
                  onClick={handleEnableCheckedApis}
                  startIcon={<CheckCircleOutlineIcon />}
                >
                  {i18n("enable")}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={!hasCheckedApis}
                  onClick={handleDisableCheckedApis}
                  startIcon={<BlockIcon />}
                >
                  {i18n("disable")}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  color="error"
                  disabled={!hasCheckedApis}
                  onClick={handleDeleteCheckedApis}
                  startIcon={<DeleteIcon />}
                >
                  {i18n("delete")}
                </Button>
              </Stack>
            )}
          </Stack>
          <AddServiceMenu
            anchorEl={anchorEl}
            onClose={handleClose}
            onSelect={handleMenuItemClick}
          />
        </Box>

        <Box
          className="kt-api-master-detail"
          sx={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)",
            gap: 2,
            alignItems: "start",
            "@container options-main (min-width: 760px)": {
              gridTemplateColumns: "minmax(230px, 0.72fr) minmax(0, 1.28fr)",
            },
          }}
        >
          <List
            disablePadding
            className="kt-api-list"
            aria-label={i18n("apis_setting")}
            sx={{
              minWidth: 0,
              maxHeight: "min(48vh, 420px)",
              display: "flex !important",
              flexDirection: "column",
              gap: 1,
              overflowX: "hidden",
              overflowY: "auto",
              pl: "0 !important",
              pr: 0.5,
              "@container options-main (min-width: 760px)": {
                maxHeight: "calc(100vh - 420px)",
                minHeight: 420,
              },
            }}
          >
            {apiItems.map(({ api }) => (
              <ApiListItem
                key={api.apiSlug}
                api={api}
                selected={api.apiSlug === selectedApiSlug}
                bulkMode={bulkMode}
                checked={checkedApiSlugSet.has(api.apiSlug)}
                dragging={api.apiSlug === draggingApiSlug}
                dragOver={api.apiSlug === dragOverApiSlug}
                onSelect={() => handleSelectApi(api.apiSlug)}
                onCheck={handleCheckApi}
                onDragStart={(event) => handleDragStart(event, api.apiSlug)}
                onDragOver={(event) => handleDragOver(event, api.apiSlug)}
                onDrop={(event) => handleDrop(event, api.apiSlug)}
                onDragEnd={handleDragEnd}
                onMove={(direction) => handleMoveApi(api.apiSlug, direction)}
              />
            ))}
          </List>
          {selectedApiItem && (
            <Box
              className="kt-api-detail"
              ref={detailPanelRef}
              sx={{
                minWidth: 0,
                mt: "0 !important",
                containerName: "api-detail",
                containerType: "inline-size",
              }}
            >
              <ApiFields
                key={detailKey}
                apiSlug={selectedApiItem.api.apiSlug}
                deleteApi={deleteApi}
                copyApi={handleCopyApi}
                onDirtyChange={setDetailDirty}
              />
            </Box>
          )}
        </Box>
      </Stack>
    </Box>
  );
}
